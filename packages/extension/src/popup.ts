/**
 * Logica del popup: dispara la captura, muestra el resultado y ofrece las dos
 * vias de entrega, ambas manuales: portapapeles y archivo.
 */

import {
  CodedError,
  groupWarnings,
  isCode,
  toFailure,
  type CaptureOptions,
  type ErrorAction,
  type IRDocument,
  type MessageCode,
} from '@h2f/ir';
import { unpack, type Packed } from './transfer';
import { hydrateIcons, icon, type IconName } from '../../ui/src/icons';
import { clearNotice, renderNotice, renderWarnings } from '../../ui/src/notice';
import { artOf } from '../../ui/src/routes';
import captureArt from '../../ui/art/capture.svg';

hydrateIcons();

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const els = {
  capturePage: $<HTMLButtonElement>('capture-page'),
  capturePick: $<HTMLButtonElement>('capture-pick'),
  copy: $<HTMLButtonElement>('copy'),
  download: $<HTMLButtonElement>('download'),
  status: $<HTMLDivElement>('status'),
  notice: $<HTMLDivElement>('notice'),
  host: $<HTMLSpanElement>('host'),
  intro: $<HTMLElement>('intro'),
  introDismiss: $<HTMLButtonElement>('intro-dismiss'),
  nextHead: $<HTMLElement>('next-head'),
  nextText: $<HTMLSpanElement>('next-text'),
  keyPage: $<HTMLSpanElement>('key-page'),
  keyPick: $<HTMLSpanElement>('key-pick'),
  result: $<HTMLDivElement>('result'),
  stats: $<HTMLDivElement>('stats'),
  warnings: $<HTMLDivElement>('warnings'),
  autoscroll: $<HTMLInputElement>('opt-autoscroll'),
  freeze: $<HTMLInputElement>('opt-freeze'),
  autolayout: $<HTMLInputElement>('opt-autolayout'),
  images: $<HTMLInputElement>('opt-images'),
  pseudo: $<HTMLInputElement>('opt-pseudo'),
  tolerance: $<HTMLInputElement>('opt-tolerance'),
  ignore: $<HTMLInputElement>('opt-ignore'),
  mobile: $<HTMLInputElement>('opt-mobile'),
  viewports: $<HTMLDivElement>('viewports'),
  themes: $<HTMLDivElement>('themes'),
  viewportsNote: $<HTMLParagraphElement>('viewports-note'),
  build: $<HTMLParagraphElement>('build'),
};

/** Anchos que se ofrecen, ademas del que ya tiene la ventana. */
const VIEWPORT_PRESETS = [1920, 1440, 1024, 768, 480];
const MOBILE_MAX_WIDTH = 600;
const MOBILE_DEFAULT_WIDTH = 480;

/** Los inyecta esbuild en cada compilacion. */
declare const __H2F_VERSION__: string;
declare const __H2F_BUILD__: string;

let current: IRDocument | null = null;
/**
 * La captura ya serializada. Se guarda porque se necesita tres veces —medirla,
 * copiarla y guardarla— y a 37 MB cada `JSON.stringify` son cientos de
 * milisegundos que no hay por que pagar tres veces.
 */
let serialized = '';

/**
 * A partir de aqui se recomienda el archivo en lugar del portapapeles.
 *
 * El plugin ya no dibuja lo pegado, que era lo que congelaba el panel. Aun asi,
 * por el portapapeles se pueden perder trozos de algo muy grande, y por el
 * archivo no.
 */
const HEAVY_BYTES = 20 * 1024 * 1024;
/** Ancho del viewport de la pestana activa; lo rellena `readCurrentWidth`. */
let currentWidth = 0;

/**
 * El popup se abre y se cierra constantemente, asi que "primera vez" tiene que
 * sobrevivir a eso: se guarda en `chrome.storage.local` y no en memoria.
 */
async function hideIntroIfSeen(): Promise<void> {
  const { introSeen } = await chrome.storage.local.get('introSeen');
  if (introSeen) document.body.dataset.seen = '1';
}

async function dismissIntro(): Promise<void> {
  document.body.dataset.seen = '1';
  await chrome.storage.local.set({ introSeen: true });
}

function status(message: string, kind: 'info' | 'ok' = 'info'): void {
  els.status.textContent = message;
  els.status.className = kind === 'info' ? '' : kind;
}

let lastTarget: 'page' | 'pick' = 'page';

/** Lo que hace cada boton de un aviso. */
function run(action: ErrorAction): void {
  if (action === 'copy') return void deliver();
  if (action === 'save') return downloadJson();
  if (action === 'pick') return void capture('pick');
  if (action === 'retry') return void capture(lastTarget);
  if (action === 'reload') {
    void chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
      if (tab?.id) void chrome.tabs.reload(tab.id);
      clearNotice(els.notice);
      status('Reloading. Capture again when the page is ready.');
    });
  }
}

/**
 * Un aviso a la vez. Un error tapa a un aviso y un aviso a una nota; nunca al
 * reves, porque lo ultimo en llegar no es lo mas importante.
 */
function tell(code: MessageCode, detail = '', help?: string): void {
  const rank = 'EWN';
  const shown = els.notice.hidden ? '' : els.notice.dataset.code ?? '';
  if (shown && rank.indexOf(shown[0]!) < rank.indexOf(code[0]!)) return;
  els.notice.dataset.code = code;
  status('');
  renderNotice(els.notice, code, { detail, help, version: __H2F_VERSION__, run, copy: writeClipboard });
}

/**
 * Construye la lista de anchos.
 *
 * La primera fila es la ventana tal cual y va marcada por defecto: capturar lo
 * que tienes delante es lo normal, y las demas son un extra que cuesta tiempo
 * —cada una es un recorrido completo de la pagina— y mueve la ventana.
 */
function buildViewports(picks: number[]): void {
  const rows: HTMLElement[] = [];
  const chosen = new Set(picks);

  const row = (
    id: string,
    checked: boolean,
    title: string,
    meta: string,
    field?: HTMLInputElement,
    mobile = false,
  ): HTMLElement => {
    const label = document.createElement('label');
    label.className = 'vp';
    if (mobile) label.dataset.mobile = '1';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.id = id;
    box.checked = checked;
    box.addEventListener('change', () => {
      if (mobile) syncMobileToggleFromRows();
      describeViewports();
      void persistOptions();
    });
    const copy = document.createElement('span');
    copy.className = 'vp-copy';
    copy.append(text('vp-name', title));
    if (meta) copy.append(text('vp-meta', meta));
    label.append(box, copy);
    if (field) label.append(field);
    return label;
  };

  const text = (className: string, value: string): HTMLElement => {
    const span = document.createElement('span');
    span.className = className;
    span.textContent = value;
    return span;
  };

  rows.push(
    row(
      'vp-current',
      chosen.has(0),
      'Current',
      currentWidth ? String(currentWidth) : '',
    ),
  );

  for (const preset of VIEWPORT_PRESETS) {
    const mobile = isMobileWidth(preset);
    const field = document.createElement('input');
    field.type = 'number';
    field.id = `vp-${preset}-value`;
    field.min = '240';
    field.max = '3840';
    field.step = '1';
    field.value = String(preset);
    field.addEventListener('change', () => {
      describeViewports();
      void persistOptions();
    });
    rows.push(
      row(
        `vp-${preset}`,
        chosen.has(preset),
        labelForWidth(preset),
        '',
        field,
        mobile,
      ),
    );
  }

  els.viewports.replaceChildren(...rows);
  syncMobileToggleFromRows();
  describeViewports();
}

function isMobileWidth(width: number): boolean {
  return width > 0 && width <= MOBILE_MAX_WIDTH;
}

function labelForWidth(width: number): string {
  if (width >= 1800) return 'Wide';
  if (width >= 1200) return 'Desktop';
  if (width >= 900) return 'Laptop';
  if (width >= 700) return 'Tablet';
  return 'Mobile';
}

/**
 * Los anchos marcados, con un 0 para "la ventana tal cual".
 *
 * Se guarda el 0 y no el ancho medido porque la eleccion sobrevive a la sesion:
 * si manana la ventana mide otra cosa, "esta ventana" tiene que seguir
 * queriendo decir esta ventana.
 */
function readViewportPicks(): number[] {
  const picks: number[] = [];
  if ($<HTMLInputElement>('vp-current')?.checked) picks.push(0);
  for (const preset of VIEWPORT_PRESETS) {
    const box = document.getElementById(`vp-${preset}`) as HTMLInputElement | null;
    const field = document.getElementById(`vp-${preset}-value`) as HTMLInputElement | null;
    if (!box?.checked) continue;
    if (!els.mobile.checked && isMobileWidth(preset)) continue;
    const value = Math.round(Number(field?.value) || preset);
    if (value >= 240 && value <= 3840) picks.push(value);
  }
  return picks;
}

/**
 * Los tres temas. `browser` es el que ya tiene el sistema y va marcado por
 * defecto: forzar claro y oscuro obliga a abrir una sesion de depuracion, y eso
 * pone una barra amarilla en la pestana mientras dura la captura.
 */
const THEMES: Array<{ id: string; label: string; icon: IconName }> = [
  { id: 'browser', label: 'System', icon: 'monitor' },
  { id: 'light', label: 'Light', icon: 'sun' },
  { id: 'dark', label: 'Dark', icon: 'moon' },
];

function buildThemes(picked: string[]): void {
  const chosen = new Set(picked.length ? picked : ['browser']);
  els.themes.replaceChildren(
    ...THEMES.map(({ id, label, icon: glyph }) => {
      const row = document.createElement('label');
      row.className = 'vp';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.id = `th-${id}`;
      box.checked = chosen.has(id);
      box.addEventListener('change', () => {
        describeViewports();
        void persistOptions();
      });
      const name = document.createElement('span');
      name.textContent = label;
      row.append(box, icon(glyph, 16), name);
      return row;
    }),
  );
}

function readThemes(): string[] {
  const picked = THEMES.map(({ id }) => id).filter(
    (id) => (document.getElementById(`th-${id}`) as HTMLInputElement | null)?.checked,
  );
  return picked.length ? picked : ['browser'];
}

function mobileBoxes(): HTMLInputElement[] {
  return VIEWPORT_PRESETS.filter(isMobileWidth)
    .map((preset) => document.getElementById(`vp-${preset}`) as HTMLInputElement | null)
    .filter((box): box is HTMLInputElement => Boolean(box));
}

function syncMobileToggleFromRows(): void {
  const enabled = mobileBoxes().some((box) => box.checked);
  els.mobile.checked = enabled;
  document.body.dataset.mobile = enabled ? '1' : '0';
}

function setMobileImport(enabled: boolean, persist = true): void {
  els.mobile.checked = enabled;
  document.body.dataset.mobile = enabled ? '1' : '0';
  const boxes = mobileBoxes();
  if (enabled && !boxes.some((box) => box.checked)) {
    const preferred = document.getElementById(`vp-${MOBILE_DEFAULT_WIDTH}`) as HTMLInputElement | null;
    if (preferred) preferred.checked = true;
  }
  if (!enabled) {
    for (const box of boxes) box.checked = false;
  }
  describeViewports();
  if (persist) void persistOptions();
}

/** Cuantas mesas distintas van a salir. El 0 es "esta ventana", y cuenta. */
function boardCount(picks: number[]): number {
  const widths = picks.map((pick) => (pick === 0 ? currentWidth || 'live' : pick));
  return new Set(widths).size;
}

function describeViewports(): void {
  const columns = boardCount(readViewportPicks());
  const rows = readThemes();
  const boards = columns * rows.length;
  if (!boards) {
    els.viewportsNote.textContent = 'Pick at least one width, or the capture has nothing to measure.';
    return;
  }
  if (boards === 1) {
    els.viewportsNote.textContent = '';
    return;
  }
  // Se dice lo que va a pasar antes de que pase: una barra amarilla de
  // depuracion apareciendo sola es alarmante si no lo esperabas.
  const forcing = rows.some((theme) => theme !== 'browser');
  els.viewportsNote.textContent =
    `${boards} boards, with widths in columns and themes in rows. Each one takes a few seconds.` +
    (forcing ? ' Chrome shows a “debugging this browser” bar while it switches themes.' : '');
}

function readOptions(): Partial<CaptureOptions> {
  return {
    autoScroll: els.autoscroll.checked,
    freezeAnimations: els.freeze.checked,
    inferAutoLayout: els.autolayout.checked,
    embedImages: els.images.checked,
    capturePseudo: els.pseudo.checked,
    layoutTolerance: Number(els.tolerance.value) || 4,
    ignoreSelectors: els.ignore.value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

async function persistOptions(): Promise<void> {
  await chrome.storage.local.set({
    options: readOptions(),
    viewports: readViewportPicks(),
    themes: readThemes(),
    importMobile: els.mobile.checked,
  });
}

/**
 * Mide el viewport de la pestana para poder ofrecer "esta ventana" con su
 * numero. Si la pestana no admite scripts (una pagina interna del navegador) se
 * queda a 0 y la fila se ofrece igual: el service worker la medira al capturar.
 */
async function readCurrentWidth(): Promise<void> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => window.innerWidth,
    });
    currentWidth = Number(result?.result) || 0;
  } catch {
    /* pagina donde no se puede inyectar */
  }
}

async function restoreOptions(): Promise<void> {
  const stored = await chrome.storage.local.get('options');
  const options = stored.options as Partial<CaptureOptions> | undefined;
  if (options) {
    els.autoscroll.checked = options.autoScroll ?? true;
    els.freeze.checked = options.freezeAnimations ?? true;
    els.autolayout.checked = options.inferAutoLayout ?? true;
    els.images.checked = options.embedImages ?? true;
    els.pseudo.checked = options.capturePseudo ?? true;
    els.tolerance.value = String(options.layoutTolerance ?? 4);
    els.ignore.value = (options.ignoreSelectors ?? []).join(', ');
  }
}

function setBusy(busy: boolean): void {
  els.capturePage.disabled = busy;
  els.capturePick.disabled = busy;
}

/**
 * Se construye el DOM en vez de concatenar HTML. La captura la produce el
 * propio content script, pero tambien se relee de `chrome.storage.local`, y
 * nada de eso esta tipado en tiempo de ejecucion: no merece la pena confiar.
 */
function el(tag: string, className: string, text: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

/**
 * Cifra arriba, etiqueta debajo: el dato manda y la etiqueta lo explica.
 *
 * La unidad va en su propio span y fuera de la monoespaciada: con cifras
 * tabulares el espacio antes de "KB" sale del ancho de un digito y se abre un
 * hueco raro entre el numero y su unidad.
 */
function chip(value: string, label: string, unit = ''): HTMLElement {
  const stat = document.createElement('div');
  stat.className = 'stat';
  const v = el('span', 'v', value);
  if (unit) v.append(el('span', 'u', unit));
  stat.append(v, el('span', 'k', label));
  return stat;
}

function showResult(doc: IRDocument): void {
  current = doc;
  serialized = JSON.stringify(doc);
  const size = new Blob([serialized]).size;
  const chips: Array<[string, string, string]> = [
    [String(Number(doc.stats?.nodes) || 0), 'layers', ''],
    [String(Number(doc.stats?.texts) || 0), 'text', ''],
    [String(Object.keys(doc.assets ?? {}).length), 'images', ''],
    size < 1024 * 1024 ? [(size / 1024).toFixed(0), 'size', 'KB'] : [(size / 1024 / 1024).toFixed(1), 'size', 'MB'],
    [((Number(doc.stats?.durationMs) || 0) / 1000).toFixed(1), 'time', 's'],
  ];
  els.stats.replaceChildren(...chips.map(([value, label, unit]) => chip(value, label, unit)));

  renderWarnings(els.warnings, groupWarnings(doc.warnings ?? []));
  els.result.classList.add('visible');
  document.body.dataset.state = 'ready';
}

/**
 * Deja la captura guardada para la proxima vez que se abra el popup, sin que un
 * fallo cuente como fallo de la captura: ya esta en el portapapeles y sigue
 * ofreciendose "Save as a file". Lo unico que se pierde es volver a encontrarla
 * aqui manana.
 */
async function remember(doc: IRDocument): Promise<void> {
  try {
    await chrome.storage.local.set({ lastDoc: doc });
  } catch {
    // Y se borra la de antes: una captura buena de otra pagina esperando aqui
    // se copiaria manana como si fuera esta.
    await chrome.storage.local.set({ lastDoc: null }).catch(() => undefined);
    tell('N303');
  }
}

/** Borra la captura de este navegador. Lo ya copiado o guardado en un archivo es del usuario. */
async function forget(): Promise<void> {
  await chrome.storage.local.remove(['lastDoc', 'pendingCopy']);
  await chrome.runtime.sendMessage({ type: 'h2f:forget' }).catch(() => undefined);
  current = null;
  serialized = '';
  clearNotice(els.notice);
  els.result.classList.remove('visible');
  document.body.dataset.state = 'idle';
  status('Capture deleted from this browser.');
}

/** Trae la captura del service worker, entera o por trozos segun lo que pese. */
function receive(packed: Packed | undefined): Promise<IRDocument | undefined> {
  return unpack(packed ?? {}, (request) => chrome.runtime.sendMessage(request));
}

async function activeTab(): Promise<chrome.tabs.Tab> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new CodedError('E101');
  if (/^(chrome|edge|about|chrome-extension|devtools):/.test(tab.url ?? '')) {
    throw new CodedError('E102', tab.url);
  }
  return tab;
}

async function capture(target: 'page' | 'pick'): Promise<void> {
  lastTarget = target;
  setBusy(true);
  clearNotice(els.notice);
  els.result.classList.remove('visible');
  status(
    target === 'pick'
      ? 'Pick an element on the page.'
      : 'Capturing. The page will scroll by itself.',
  );
  try {
    const tab = await activeTab();
    await persistOptions();

    const injected = (await chrome.runtime.sendMessage({
      type: 'h2f:ensure-script',
      tabId: tab.id,
    })) as { ok: boolean; code?: string; error?: string };
    if (!injected?.ok) throw toFailure(injected ?? 'No answer from the extension.', 'E103');

    if (target === 'pick') {
      // El popup se cierra al hacer clic en la pagina; la respuesta llegaria a
      // una ventana muerta. Se lanza la seleccion y se recoge el resultado
      // desde el propio content script en la siguiente apertura.
      chrome.tabs.sendMessage(tab.id!, {
        type: 'h2f:capture',
        target: 'pick',
        options: readOptions(),
      });
      status('Pick the element on the page. This popup will close.');
      setTimeout(() => window.close(), 400);
      return;
    }

    // La captura de la pagina entera la coordina el service worker, que es
    // quien puede hablar con todos los marcos y recomponer lo que devuelvan.
    const response = (await chrome.runtime.sendMessage({
      type: 'h2f:capture-tab',
      tabId: tab.id,
      options: readOptions(),
      // Se manda la eleccion en crudo, con el 0 incluido: quien sabe cuanto
      // mide la pestana es el service worker, que puede medirla siempre.
      viewports: readViewportPicks(),
      themes: readThemes(),
    })) as { ok: boolean; packed?: Packed; code?: string; error?: string };

    const doc = response?.ok ? await receive(response.packed) : undefined;
    if (!doc) throw toFailure(response ?? 'No answer from the extension.');
    showResult(doc);
    // Primero al portapapeles y despues a disco. Al reves, un fallo al guardar
    // —una captura con imagenes pasa el tope de `storage.local` sin
    // despeinarse— se llevaba por delante el copiado, que es lo que el usuario
    // ha venido a hacer: la captura se perdia entera por no poder recordarla.
    await deliver();
    await remember(doc);
    // Ya ha capturado: la explicacion deja de hacer falta.
    await dismissIntro();
  } catch (error) {
    const failure = toFailure(error);
    tell(failure.code, failure.error);
  } finally {
    setBusy(false);
  }
}

/**
 * `navigator.clipboard` es lo bueno, pero se niega si el documento no tiene el
 * foco — y justo eso pasa en el caso que mas importa: el popup lo reabre Chrome
 * solo, sin que el usuario lo haya pulsado. El textarea oculto con
 * `execCommand` esta deprecado y sigue siendo lo unico que funciona ahi, que es
 * para lo que la extension pide `clipboardWrite`.
 */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* se prueba por las malas */
  }
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.append(field);
  field.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  field.remove();
  return copied;
}

/**
 * Deja la captura en el portapapeles y lo cuenta.
 *
 * Copiar ya no es algo que el usuario tenga que pedir: capturar y copiar son la
 * misma accion, y lo unico que queda por hacer despues esta en Figma. El boton
 * sigue existiendo para reintentar, porque cuando el portapapeles falla es lo
 * unico que evita perder la captura.
 */
async function deliver(): Promise<void> {
  if (!current) return;
  const copied = await writeClipboard(serialized);
  const bytes = serialized.length;
  const heavy = copied && bytes > HEAVY_BYTES;
  els.result.classList.remove('pending');
  // Si hay que hacer algo mas, el aviso ocupa el sitio del acuse: dos cajas
  // diciendo cosas distintas sobre la misma captura no se leen.
  els.result.classList.toggle('told', !copied || heavy);
  clearNotice(els.notice);

  if (!copied) return tell('W301');
  if (heavy) {
    const mb = bytes / 1024 / 1024;
    return tell(
      'W302',
      '',
      `It is ${mb.toFixed(1)} MB. You can paste it, but saving it as a file and dropping it on the plugin is faster.`,
    );
  }
  els.nextHead.textContent = 'Copied to your clipboard';
  els.nextText.textContent = 'Now paste it into the plugin in Figma.';
  status('');
}

function downloadJson(): void {
  if (!current) return;
  const blob = new Blob([serialized], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const host = (() => {
    try {
      return new URL(current.source.url).hostname.replace(/^www\./, '');
    } catch {
      return 'capture';
    }
  })();
  const stamp = current.source.capturedAt.slice(0, 19).replace(/[:T]/g, '-');
  chrome.downloads.download({ url, filename: `${host}-${stamp}.h2f.json`, saveAs: true }, () => {
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    const problem = chrome.runtime.lastError?.message;
    // Cerrar el dialogo sin guardar es una decision, no un fallo.
    if (problem && /cancel/i.test(problem)) return;
    if (problem) return tell('E304', problem);
    clearNotice(els.notice);
    status('File saved. Drop it on the plugin window in Figma.', 'ok');
  });
}

$('intro-art').append(artOf(captureArt));
for (const id of ['guide', 'open-guide']) {
  $(id).addEventListener('click', () => void chrome.tabs.create({ url: chrome.runtime.getURL('welcome.html#chrome') }));
}
els.capturePage.addEventListener('click', () => capture('page'));
els.capturePick.addEventListener('click', () => capture('pick'));
els.copy.addEventListener('click', () => void deliver());
els.introDismiss.addEventListener('click', () => void dismissIntro());
els.download.addEventListener('click', downloadJson);
$('forget').addEventListener('click', () => void forget());
els.mobile.addEventListener('change', () => setMobileImport(els.mobile.checked));
for (const input of [
  els.autoscroll,
  els.freeze,
  els.autolayout,
  els.images,
  els.pseudo,
  els.tolerance,
  els.ignore,
]) {
  input.addEventListener('change', persistOptions);
}

// Sello de la compilacion cargada, para poder descartar de un vistazo que el
// problema sea codigo viejo sin recargar.
els.build.textContent = `v${__H2F_VERSION__} · build ${__H2F_BUILD__.slice(5, 16).replace('T', ' ')}`;

/**
 * Los atajos que el usuario tiene puestos de verdad, no los que sugiere el
 * manifiesto: se pueden cambiar desde chrome://extensions/shortcuts, y una
 * etiqueta que promete una tecla que no hace nada es peor que no ponerla.
 */
async function showShortcuts(): Promise<void> {
  const commands = (await chrome.commands?.getAll?.()) ?? [];
  const keyOf = (name: string) => commands.find((command) => command.name === name)?.shortcut ?? '';
  els.keyPage.textContent = keyOf('capture-page');
  els.keyPick.textContent = keyOf('capture-pick');
}

/*
 * Capturar a varios anchos tarda varios segundos por ancho, asi que el service
 * worker va diciendo por donde va. El popup puede haberse cerrado; ahi el aviso
 * se pierde y no pasa nada.
 */
chrome.runtime.onMessage.addListener((message: { type?: string; text?: string }) => {
  if (message?.type === 'h2f:progress' && message.text) status(message.text);
  return undefined;
});

/** De que pagina es la captura que vas a hacer. */
async function showHost(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const url = new URL(tab?.url ?? '');
    if (/^https?:$/.test(url.protocol)) els.host.textContent = url.hostname.replace(/^www\./, '');
  } catch {
    /* sin direccion legible no se ensena nada */
  }
}

void (async () => {
  await hideIntroIfSeen();
  await restoreOptions();
  void showShortcuts();

  void showHost();
  await readCurrentWidth();
  const saved = await chrome.storage.local.get(['viewports', 'themes', 'importMobile']);
  const savedViewports = (saved.viewports as number[]) ?? [0];
  buildThemes((saved.themes as string[]) ?? ['browser']);
  buildViewports(savedViewports);
  const mobileEnabled =
    typeof saved.importMobile === 'boolean'
      ? saved.importMobile
      : savedViewports.some((width) => isMobileWidth(width));
  setMobileImport(mobileEnabled, false);

  // Un fallo del atajo o del selector, que ocurrio sin popup delante.
  const { lastFailure } = await chrome.storage.local.get('lastFailure');
  if (lastFailure) {
    await chrome.storage.local.remove('lastFailure');
    await chrome.action.setBadgeText({ text: '' });
    const failure = lastFailure as { code?: unknown; error?: string };
    return tell(isCode(failure.code) ? failure.code : 'E900', failure.error);
  }

  const stored = await chrome.storage.local.get(['lastDoc', 'pendingCopy']);
  let doc = stored.lastDoc as IRDocument | undefined;
  if (!doc && stored.pendingCopy) {
    // Termino una captura pero el disco no pudo con ella. El service worker la
    // tiene en memoria y sigue vivo: acaba de abrir este popup.
    const held = (await chrome.runtime.sendMessage({ type: 'h2f:last-doc' }).catch(() => null)) as
      | { ok: boolean; packed?: Packed }
      | null;
    doc = await receive(held?.packed).catch(() => undefined);
  }
  if (!doc) return;

  showResult(doc);
  void dismissIntro();

  if (stored.pendingCopy) {
    // Viene del selector o del atajo: la captura termino sin popup delante y
    // quedo esperando a que hubiera uno para pasar por el portapapeles.
    await chrome.storage.local.remove('pendingCopy');
    await chrome.action.setBadgeText({ text: '' });
    await deliver();
    if (!stored.lastDoc) {
      tell('N303');
    }
    return;
  }

  // Una captura de antes: se muestra, pero no se toca el portapapeles sin que
  // nadie lo haya pedido.
  const age = Date.now() - new Date(doc.source.capturedAt).getTime();
  els.nextHead.textContent = age < 60_000 ? 'Capture ready' : 'Earlier capture';
  els.nextText.textContent = 'Use “Copy again” and paste it into the plugin in Figma.';
  els.result.classList.add('pending');
})();
