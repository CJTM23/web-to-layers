/**
 * Service worker (MV3).
 *
 * Hace dos cosas que el content script no puede hacer solo: descargar imagenes
 * de otros origenes —donde si valen las host_permissions y no hay CORS de por
 * medio— y coordinar la captura entre los marcos de la pestana.
 */

import { imageType } from './image-type';
import { CodedError, toFailure, warn, type Asset, type Failure, type IRDocument } from '@h2f/ir';
import { composeViewports, shareAssets, type ViewportCapture } from './compose';
import { Emulator, type Theme } from './emulation';
import { countFrameSlots, stitchFrames, type FrameCapture } from './stitch';
import { pack, partOf, unpack, type Packed, type PartRequest } from './transfer';
import { restoreWindow, setViewportWidth, type WindowBounds } from './viewport';

interface FetchAssetMessage {
  type: 'h2f:fetch-asset';
  url: string;
  maxBytes: number;
}

interface EnsureScriptMessage {
  type: 'h2f:ensure-script';
  tabId: number;
}

interface CaptureTabMessage {
  type: 'h2f:capture-tab';
  tabId: number;
  options?: unknown;
  /** Anchos de viewport a capturar. Uno solo (o ninguno) = la ventana tal cual. */
  viewports?: number[];
  /** Temas a capturar. Uno solo (o ninguno) = el del navegador. */
  themes?: Theme[];
}

interface PickDoneMessage {
  type: 'h2f:pick-done';
}

interface LastDocMessage {
  type: 'h2f:last-doc';
}

interface FailedMessage {
  type: 'h2f:failed';
  failure: Failure;
}

interface FrameCaptureMessage {
  type: 'h2f:frame-capture';
  captureId: string;
  url: string;
  packed: Packed;
}

interface CapturedMessage {
  type: 'h2f:captured';
  packed: Packed;
}

type Message =
  | FetchAssetMessage
  | EnsureScriptMessage
  | CapturedMessage
  | CaptureTabMessage
  | FailedMessage
  | FrameCaptureMessage
  | LastDocMessage
  | { type: 'h2f:forget' }
  | PartRequest
  | PickDoneMessage;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Aqui se descarga lo que la pagina capturada diga que son sus imagenes, con
 * las host_permissions puestas, asi que conviene acotar por donde puede tirar.
 *
 * Solo http y https: sin esto, una pagina con `<img src="file:///…">` estaria
 * pidiendo al service worker que leyera del disco. Las direcciones privadas si
 * se permiten a proposito —capturar tu propio servidor de desarrollo en
 * localhost es de los usos mas normales de esto— y por eso se va con
 * `credentials: 'omit'`: nada de reutilizar la sesion del usuario.
 */
function isFetchable(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

async function fetchAsset(message: FetchAssetMessage) {
  if (!isFetchable(message.url)) return { ok: false, error: 'scheme not allowed' };
  try {
    const response = await fetch(message.url, { credentials: 'omit' });
    if (!response.ok) return { ok: false, error: `HTTP ${response.status}` };
    const blob = await response.blob();
    if (blob.size > message.maxBytes) {
      return { ok: false, error: `asset of ${Math.round(blob.size / 1024)} KB exceeds the limit` };
    }
    const mime = imageType(blob.type, new Uint8Array(await blob.slice(0, 12).arrayBuffer()));
    if (!mime) return { ok: false, error: 'not an image' };
    if (mime.includes('svg')) {
      return { ok: true, mime, svg: await blob.text() };
    }
    const buffer = await blob.arrayBuffer();
    return { ok: true, mime, data: bytesToBase64(new Uint8Array(buffer)) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Se inyecta en todos los marcos, no solo en el principal. Es lo que permite
 * capturar dentro de un <iframe> de otro origen: la politica de mismo origen
 * impide que la pagina lea el marco, pero no que la extension se meta dentro.
 */
async function ensureScript(tabId: number) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      files: ['content.js'],
    });
    return { ok: true };
  } catch (error) {
    return toFailure(error, 'E103');
  }
}

/* ------------------------------------------------------------------ */
/* Captura repartida entre marcos                                      */
/* ------------------------------------------------------------------ */

/** Lo que van mandando los marcos hijos mientras dura una captura. */
const framesInFlight = new Map<string, Array<Promise<FrameCapture | null>>>();

/** Un content script solo entrega lo suyo; mandar es cosa del popup. */
const POPUP_ONLY = new Set(['h2f:ensure-script', 'h2f:capture-tab', 'h2f:last-doc', 'h2f:forget', 'h2f:part']);

/**
 * Un content script comparte proceso con la pagina. Si alguien toma ese
 * proceso, puede hablar por el: que no le sirva para capturar otra pestana.
 */
function isOwnPage(sender: chrome.runtime.MessageSender): boolean {
  return Boolean(sender.url?.startsWith(chrome.runtime.getURL('')));
}

// Por la misma razon, la ultima captura no se puede leer desde una pagina.
void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => undefined);

const FRAME_GRACE_MS = 2500;

/** Pide a un marco concreto lo que le falte por mandar de su captura. */
function collect(packed: Packed, tabId: number, frameId = 0): Promise<IRDocument | undefined> {
  return unpack(packed, (request) => chrome.tabs.sendMessage(tabId, request, { frameId }));
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Lanza la captura en toda la pestana y devuelve el documento ya recompuesto.
 *
 * El mensaje llega a todos los marcos a la vez; solo el principal contesta, y
 * los hijos van dejando lo suyo en `framesInFlight`. Como no hay forma de saber
 * de antemano cuantos marcos responderan —los hay vacios, en sandbox o que
 * nunca terminan de cargar—, se espera a tener tantos como huecos dejo el
 * principal, con un limite de tiempo para no bloquear la captura por uno que no
 * va a llegar nunca.
 */
async function captureTab(message: CaptureTabMessage) {
  const captureId = `${message.tabId}-${crypto.randomUUID()}`;
  framesInFlight.set(captureId, []);
  try {
    const response = (await chrome.tabs.sendMessage(message.tabId, {
      type: 'h2f:capture',
      target: 'page',
      options: message.options,
      captureId,
    })) as { ok: boolean; packed?: Packed; code?: string; error?: string };

    const doc = response?.ok && response.packed ? await collect(response.packed, message.tabId) : undefined;
    if (!doc) return toFailure(response ?? 'No answer from the page.', 'E104');

    const expected = countFrameSlots(doc);
    if (expected > 0) {
      const deadline = Date.now() + FRAME_GRACE_MS;
      while ((framesInFlight.get(captureId)?.length ?? 0) < expected && Date.now() < deadline) {
        await wait(100);
      }
      const collected = await Promise.all(framesInFlight.get(captureId) ?? []);
      const missing = stitchFrames(doc, collected.filter((frame) => frame !== null));
      if (missing > 0) {
        for (let i = 0; i < missing; i++) doc.warnings.push(warn('W211', ''));
      }
    }
    return { ok: true, doc };
  } catch (error) {
    return toFailure(error, 'E104');
  } finally {
    framesInFlight.delete(captureId);
  }
}

/**
 * Cambia el 0 —"la ventana tal cual"— por el ancho que tiene ahora mismo.
 *
 * El popup guarda la eleccion, no la medida: el atajo puede dispararse manana
 * con la ventana de otro tamano y "esta ventana" tiene que seguir significando
 * esta ventana.
 */
async function resolvePicks(picks: number[], tabId: number): Promise<number[]> {
  if (!picks.includes(0)) {
    return [...new Set(picks.filter((width) => width > 0))].sort((a, b) => b - a);
  }
  let live = 0;
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => window.innerWidth,
    });
    live = Number(result?.result) || 0;
  } catch {
    /* no se pudo medir: se queda fuera */
  }
  const widths = picks.map((pick) => (pick === 0 ? live : pick)).filter((width) => width > 0);
  return [...new Set(widths)].sort((a, b) => b - a);
}

/** Aviso de por donde va la captura. Si el popup ya no esta, no importa. */
function announce(text: string): void {
  chrome.runtime.sendMessage({ type: 'h2f:progress', text }).catch(() => undefined);
}

/**
 * Captura la pestana a cada uno de los anchos pedidos y devuelve un solo
 * documento con una mesa de trabajo por ancho.
 *
 * Entre pasada y pasada hay que mover la ventana de verdad, porque las media
 * queries no se pueden fingir. Eso significa que la pagina remaqueta y que el
 * usuario lo ve; a cambio, lo que se captura a 480px es el diseno de 480px y no
 * el de escritorio estrujado.
 *
 * La ventana se devuelve a su sitio pase lo que pase: dejarla estrecha porque
 * una captura fallo a la mitad seria peor que no tener la funcion.
 */
async function captureViewports(message: CaptureTabMessage) {
  const widths = await resolvePicks(message.viewports ?? [], message.tabId);
  const themes: Theme[] = message.themes?.length ? message.themes : ['browser'];
  if (widths.length < 2 && themes.length < 2) return captureTab(message);

  const notes: string[] = [];
  const emulator = new Emulator(message.tabId);
  const emulating = await emulator.attach();
  if (!emulating) {
    if (themes.some((theme) => theme !== 'browser')) notes.push(warn('W214', 'The debugger could not attach to this tab.'));
  }

  // Sin emulacion los anchos se consiguen moviendo la ventana, que es menos
  // preciso y la limita el tamano de la pantalla, pero funciona.
  const tab = await chrome.tabs.get(message.tabId);
  const windowId = tab.windowId;
  const before = await chrome.windows.get(windowId);
  const bounds: WindowBounds = {
    width: before.width,
    height: before.height,
    left: before.left,
    top: before.top,
    state: before.state,
  };

  const captures: ViewportCapture[] = [];
  const shared = new Map<string, Asset>();
  try {
    for (const theme of themes) {
      if (theme !== 'browser' && !emulating) continue;
      if (emulating) {
        await emulator.setTheme(theme);
        await wait(200);
      }

      const done = new Set<number>();
      for (const width of widths) {
        announce(`Capturing ${width}px${theme === 'browser' ? '' : ` in ${theme}`}…`);

        let real = width;
        if (emulating) {
          // El protocolo da el ancho exacto y no mueve la ventana; solo hay que
          // volver a medir por si la pagina tiene su propia barra de scroll.
          await emulator.setWidth(width);
          await wait(200);
          real = (await measureWidth(message.tabId)) || width;
        } else {
          real = await setViewportWidth(message.tabId, windowId, width);
          if (Math.abs(real - width) > 1) {
            notes.push(warn('W215', `${width}px was captured at ${real}px`));
          }
        }

        if (done.has(real)) {
          notes.push(warn('N216', `${width}px`));
          continue;
        }
        // Un respiro para que la pagina termine de recolocarse antes de medir:
        // el observer de tamano de muchos sitios trabaja en el siguiente frame.
        await wait(350);
        const result = await captureTab(message);
        if (!result.ok || !('doc' in result) || !result.doc) return result;
        done.add(real);
        shareAssets(result.doc, shared);
        captures.push({ width: real, theme, doc: result.doc });
      }
    }
  } finally {
    // Pase lo que pase: una sesion de depuracion abierta deja la barra amarilla
    // y el viewport falseado hasta que se recargue la pestana.
    await emulator.detach();
    if (!emulating) await restoreWindow(windowId, bounds);
  }

  if (!captures.length) return toFailure(new CodedError('E203'));
  const doc = composeViewports(captures);
  doc.warnings.push(...notes);
  return { ok: true, doc };
}

/** Ancho de viewport que tiene la pestana ahora mismo. */
async function measureWidth(tabId: number): Promise<number> {
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => window.innerWidth,
    });
    return Number(result?.result) || 0;
  } catch {
    return 0;
  }
}

/**
 * Guarda la ultima captura sin que un fallo al guardarla se lleve la captura
 * por delante.
 *
 * `chrome.storage.local` tiene un tope, y una pagina con imagenes incrustadas
 * lo pasa sin despeinarse: capturar una landing con fotos son decenas de megas.
 * Antes ese error subia y abortaba el flujo entero, asi que la captura no
 * llegaba ni al portapapeles — se perdia el trabajo por no poder hacer el
 * recuerdo, que es lo prescindible de los dos.
 *
 * Ahora recordarla es lo ultimo y lo opcional. Y aunque el disco la rechace,
 * queda en memoria: el popup se abre un segundo despues y de ahi la saca.
 */
let lastCapture: IRDocument | null = null;

/** Por encima de esto no se intenta ni guardar: son segundos de escritura. */
const REMEMBER_LIMIT = 32 * 1024 * 1024;

async function remember(doc: IRDocument, extra: Record<string, unknown> = {}): Promise<boolean> {
  lastCapture = doc;
  try {
    // `unlimitedStorage` quita el tope, pero escribir cientos de megas en cada
    // captura no es gratis; a partir de cierto tamano la captura vive solo en
    // esta sesion y se dice.
    if (JSON.stringify(doc).length > REMEMBER_LIMIT) {
      await chrome.storage.local.set({ ...extra, lastDoc: null });
      return false;
    }
    await chrome.storage.local.set({ ...extra, lastDoc: doc });
    return true;
  } catch {
    try {
      // Se limpia la anterior a proposito. Dejarla seria peor que no tener
      // ninguna: el popup encontraria una captura buena de otra pagina y la
      // copiaria como si fuera esta.
      await chrome.storage.local.set({ ...extra, lastDoc: null });
    } catch {
      /* ni eso: se queda todo en memoria */
    }
    return false;
  }
}

/**
 * Recoge una captura que termino sin popup delante: la del selector visual —el
 * popup se cierra al hacer clic en la pagina— y la del atajo de teclado.
 *
 * Copiar al portapapeles no se puede hacer aqui: un service worker no tiene
 * documento, y sin documento no hay portapapeles. Asi que se deja marcada y se
 * vuelve a abrir el popup, que si lo tiene y ademas es donde el usuario espera
 * ver la confirmacion.
 */
async function storeCapture(doc: IRDocument) {
  const kept = await remember(doc, { pendingCopy: true });
  // El badge queda como aviso de reserva: si el popup no se puede abrir solo
  // —Chrome no siempre deja—, es lo unico que dice que la captura termino.
  const badge = String(doc.stats?.nodes ?? '');
  await chrome.action.setBadgeText({ text: badge.slice(0, 4) });
  await chrome.action.setBadgeBackgroundColor({ color: '#4f2fea' });
  setTimeout(() => void chrome.action.setBadgeText({ text: '' }), 15_000);
  await reopenPopup();
  return { ok: true, kept };
}

async function receivePick(packed: Packed, tabId: number, frameId?: number) {
  try {
    const doc = await collect(packed, tabId, frameId);
    if (!doc) throw new Error('The capture did not arrive.');
    return await storeCapture(doc);
  } catch (error) {
    return storeFailure(toFailure(error));
  }
}

/**
 * El atajo y el selector trabajan sin popup delante, y ahi un fallo no se veia:
 * no pasaba nada y ya. Se guarda, se marca el icono y se abre el popup.
 */
async function storeFailure(failure: Failure): Promise<{ ok: true }> {
  await chrome.storage.local.set({ lastFailure: { code: failure.code, error: failure.error } });
  await chrome.action.setBadgeText({ text: '!' });
  await chrome.action.setBadgeBackgroundColor({ color: '#be1e37' });
  await reopenPopup();
  return { ok: true };
}

/**
 * `openPopup` es de Chrome 127 y falla sin ruido en varios casos legitimos
 * (ventana sin foco, popup ya abierto). No es el camino critico: si no sale, el
 * usuario abre el popup a mano y encuentra la captura igual, copiada al llegar.
 */
async function reopenPopup(): Promise<void> {
  try {
    await chrome.action.openPopup();
  } catch {
    /* se queda el badge */
  }
}

/**
 * Una promesa que se rompe sin contestar deja al popup esperando para siempre:
 * `sendResponse` nunca llega y no hay nada que lo desatasque. Cualquier fallo
 * tiene que volver como respuesta, aunque sea para decir que fallo.
 */
function reply(work: Promise<unknown>, sendResponse: (value: unknown) => void): true {
  work
    .then(sendResponse)
    .catch((error) => sendResponse(toFailure(error)));
  return true;
}

chrome.runtime.onMessage.addListener((message: Message, _sender, sendResponse) => {
  if (POPUP_ONLY.has(message?.type) && !isOwnPage(_sender)) return undefined;
  if (message?.type === 'h2f:forget') {
    lastCapture = null;
    return undefined;
  }
  if (message?.type === 'h2f:part') {
    sendResponse(partOf(message));
    return undefined;
  }
  if (message?.type === 'h2f:fetch-asset') {
    return reply(fetchAsset(message), sendResponse);
  }
  if (message?.type === 'h2f:ensure-script') {
    return reply(ensureScript(message.tabId), sendResponse);
  }
  if (message?.type === 'h2f:capture-tab') {
    return reply(
      captureViewports(message).then((result) =>
        'doc' in result && result.doc ? { ok: true, packed: pack(result.doc) } : result,
      ),
      sendResponse,
    );
  }
  if (message?.type === 'h2f:pick-done') {
    // Un marco se llevo el clic: los demas siguen resaltando hasta que se les
    // avise, y solo el service worker puede hablar con todos.
    const tabId = _sender.tab?.id;
    if (tabId !== undefined) {
      chrome.tabs.sendMessage(tabId, { type: 'h2f:cancel-pick' }).catch(() => undefined);
    }
    return undefined;
  }
  if (message?.type === 'h2f:frame-capture') {
    const tabId = _sender.tab?.id;
    if (tabId === undefined) return undefined;
    // Se apunta ya, aunque falten trozos: el plazo de espera es para saber
    // cuantos marcos contestan, no para lo que tarde en llegar cada uno.
    framesInFlight.get(message.captureId)?.push(
      collect(message.packed, tabId, _sender.frameId)
        .then((doc) => (doc ? { url: message.url, doc } : null))
        .catch(() => null),
    );
    return undefined;
  }
  if (message?.type === 'h2f:captured') {
    const tabId = _sender.tab?.id;
    if (tabId === undefined) return undefined;
    return reply(
      receivePick(message.packed, tabId, _sender.frameId),
      sendResponse,
    );
  }
  if (message?.type === 'h2f:failed') {
    return reply(storeFailure(message.failure), sendResponse);
  }
  if (message?.type === 'h2f:last-doc') {
    // Ultimo recurso del popup cuando el disco no pudo con la captura.
    sendResponse({ ok: Boolean(lastCapture), packed: lastCapture ? pack(lastCapture) : undefined });
    return undefined;
  }
  return undefined;
});

// Solo al instalar: en una actualizacion nadie ha pedido que le expliquen nada.
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') void chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html#chrome') });
});

chrome.commands?.onCommand.addListener(async (command) => {
  if (command !== 'capture-page' && command !== 'capture-pick') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  const injected = await ensureScript(tab.id);
  if (!injected.ok) {
    await storeFailure(injected as Failure);
    return;
  }

  if (command === 'capture-pick') {
    // El selector se lanza y ya esta: cuando el usuario haga clic, el content
    // script entregara la captura por `h2f:captured` como si viniera del popup.
    const options = ((await chrome.storage.local.get('options')).options ?? {}) as unknown;
    chrome.tabs.sendMessage(tab.id, { type: 'h2f:capture', target: 'pick', options });
    return;
  }

  const stored = await chrome.storage.local.get(['options', 'viewports', 'themes']);
  const response = await captureViewports({
    type: 'h2f:capture-tab',
    tabId: tab.id,
    options: stored.options ?? {},
    viewports: (stored.viewports as number[]) ?? [0],
    themes: (stored.themes as Theme[]) ?? ['browser'],
  });
  if (!response.ok || !('doc' in response) || !response.doc) {
    await storeFailure(toFailure(response));
    return;
  }
  // Queda guardada y pendiente de copiar; el popup se abre solo y lo remata.
  await storeCapture(response.doc);
});
