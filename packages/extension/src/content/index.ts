/**
 * Punto de entrada del content script.
 *
 * Se inyecta bajo demanda desde el popup (`chrome.scripting.executeScript`),
 * asi que puede ejecutarse varias veces en la misma pestana: por eso todo
 * cuelga de un singleton en `window`.
 */

import { CodedError, toFailure } from '@h2f/ir';
import type { CaptureOptions, IRDocument } from '@h2f/ir';
import { captureDocument } from './capture';
import { pack, partOf, type PartRequest } from '../transfer';
import { cancelPick, pickElement } from './picker';

export interface CaptureRequest {
  type: 'h2f:capture';
  target: 'page' | 'pick' | 'selector';
  selector?: string;
  options?: Partial<CaptureOptions>;
  /** Agrupa lo que capturan los marcos de una misma pasada. */
  captureId?: string;
}

export interface CaptureResponse {
  ok: boolean;
  doc?: IRDocument;
  code?: string;
  error?: string;
  cancelled?: boolean;
}

declare global {
  interface Window {
    __H2F__?: {
      capture: (target?: 'page' | 'pick', options?: Partial<CaptureOptions>) => Promise<IRDocument | null>;
      cancel: () => void;
      version: string;
      /** Sello del build, para detectar codigo de una version anterior. */
      build: string;
    };
  }
}

/** Los inyecta esbuild en cada compilacion. */
declare const __H2F_BUILD__: string;
declare const __H2F_VERSION__: string;

/**
 * El bundle tambien se puede inyectar sin extension (bookmarklet, Playwright,
 * consola) para depurar la captura; en ese caso no hay API de `chrome`.
 */
function hasRuntime(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);
}

/**
 * Si se puede leer el documento del padre es que comparten origen, y entonces
 * el padre ya pudo recorrer este marco por dentro.
 */
function isCrossOriginFrame(): boolean {
  try {
    return !window.parent.document;
  } catch {
    return true;
  }
}

async function resolveRoot(request: CaptureRequest): Promise<Element | null> {
  if (request.target === 'pick') return pickElement(window.top === window);
  if (request.target === 'selector' && request.selector) {
    return document.querySelector(request.selector);
  }
  return document.body ?? document.documentElement;
}

async function handle(request: CaptureRequest): Promise<CaptureResponse> {
  try {
    const root = await resolveRoot(request);
    if (!root) {
      return request.target === 'pick'
        ? { ok: false, cancelled: true, error: 'Selection cancelled.' }
        : toFailure(new CodedError('E202'));
    }
    const doc = await captureDocument(root, request.options ?? {});
    if (request.target === 'pick' && hasRuntime()) {
      // El popup ya se cerro al hacer clic en la pagina, asi que el resultado
      // se entrega al service worker en lugar de devolverlo.
      chrome.runtime.sendMessage({ type: 'h2f:captured', packed: pack(doc) }).catch(() => undefined);
    }
    return { ok: true, doc };
  } catch (error) {
    const failure = toFailure(error);
    if (request.target === 'pick' && hasRuntime()) {
      // Sin popup delante nadie veria el fallo: se entrega como se entrega la captura.
      chrome.runtime.sendMessage({ type: 'h2f:failed', failure }).catch(() => undefined);
    }
    return failure;
  }
}

/**
 * Al recargar la extension, el content script que ya estaba en la pestana queda
 * huerfano: sigue en memoria pero su canal con la extension esta muerto, asi
 * que no responde a nada. Si nos limitaramos a comprobar si `__H2F__` existe,
 * el codigo nuevo se inyectaria y no haria nada, y capturar fallaria con un
 * "no hay receptor" hasta recargar la pagina a mano.
 *
 * Comparando el sello del build sabemos que lo que hay es de otra version y lo
 * relevamos. El listener antiguo, si aun respira, se retira solo al ver que el
 * sello ya no es el suyo.
 */
if (window.__H2F__?.build !== __H2F_BUILD__) {
  window.__H2F__ = {
    build: __H2F_BUILD__,
    capture: async (target = 'page', options = {}) => {
      const response = await handle({ type: 'h2f:capture', target, options });
      if (!response.ok) throw new Error(response.error ?? 'capture failed');
      return response.doc ?? null;
    },
    cancel: cancelPick,
    version: __H2F_VERSION__,
  };


  if (hasRuntime()) {
    /*
     * El script se inyecta en todos los marcos, asi que este listener corre
     * tantas veces como marcos tenga la pestana. Solo el principal contesta por
     * `sendResponse`: si contestaran varios, el navegador se queda con una
     * respuesta cualquiera y no se sabe de cual marco vino.
     *
     * Los marcos hijos mandan lo suyo al service worker con su propia URL, que
     * es como el padre los reconoce despues.
     */
    const isTopFrame = window.top === window;

    chrome.runtime.onMessage.addListener((message: CaptureRequest, _sender, sendResponse) => {
      // Otro marco se quedo con el clic: este deja de resaltar.
      if ((message as { type?: string })?.type === 'h2f:cancel-pick') {
        cancelPick();
        return undefined;
      }
      if ((message as { type?: string })?.type === 'h2f:part') {
        // Solo contesta el script que guarda esa captura.
        const part = partOf(message as unknown as PartRequest);
        if (part !== null) sendResponse(part);
        return undefined;
      }
      if (message?.type !== 'h2f:capture') return undefined;
      // Un listener de un build anterior deja pasar el mensaje al vigente.
      if (window.__H2F__?.build !== __H2F_BUILD__) return undefined;

      if (message.target === 'pick') {
        /*
         * El selector corre en todos los marcos a la vez, porque el raton solo
         * lo ve aquel sobre el que esta el cursor. Gana el que reciba el clic:
         * captura, lo entrega, y avisa para que los demas se retiren.
         */
        void handle(message).then((response) => {
          if (!response.ok) return;
          chrome.runtime.sendMessage({ type: 'h2f:pick-done' }).catch(() => undefined);
        });
        return undefined;
      }

      if (!isTopFrame) {
        // Un marco hijo captura su documento entero: el recorrido de la pagina
        // es cosa del principal.
        if (message.target !== 'page') return undefined;
        // Si el padre comparte origen, ya nos ha leido el mismo: capturarnos
        // otra vez seria repetir el trabajo para que luego se descarte.
        if (!isCrossOriginFrame()) return undefined;
        void handle({ type: 'h2f:capture', target: 'page', options: message.options })
          .then((response) => {
            if (!response.ok || !response.doc) return;
            chrome.runtime
              .sendMessage({
                type: 'h2f:frame-capture',
                captureId: message.captureId,
                url: location.href,
                packed: pack(response.doc),
              })
              .catch(() => undefined);
          });
        return undefined;
      }

      void handle(message)
        .then(({ doc, ...rest }) => (doc ? { ...rest, packed: pack(doc) } : rest))
        .catch((error) => toFailure(error))
        .then(sendResponse);
      return true; // respuesta asincrona
    });
  }
}
