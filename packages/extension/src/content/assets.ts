/**
 * Recoleccion de assets (imagenes y SVG) para incrustarlos en el IR.
 *
 * Estrategia de descarga, en orden:
 *   1. `fetch` desde el content script (funciona same-origin y con CORS).
 *   2. Reintento a traves del service worker, que tiene host_permissions y
 *      no esta sujeto a CORS.
 *   3. Ultimo recurso: dibujar la imagen ya cargada en un canvas (falla si el
 *      canvas queda "tainted").
 */

import { imageType } from '../image-type';
import { redactUrl } from '../redact';
import { warn } from '@h2f/ir';
import type { Asset } from '@h2f/ir';

export interface AssetCollectorOptions {
  embedImages: boolean;
  maxAssetBytes: number;
}

export class AssetCollector {
  readonly assets: Record<string, Asset> = {};
  readonly warnings: string[] = [];
  private byKey = new Map<string, string>();
  private counter = 0;
  private pending: Promise<void>[] = [];
  /** id de asset -> color con el que hay que repintarlo (mascaras CSS). */
  private tints = new Map<string, string>();

  constructor(private options: AssetCollectorOptions) {}

  private nextId(prefix: string): string {
    return `${prefix}_${++this.counter}`;
  }

  /** Espera a que terminen todas las descargas en vuelo. */
  async settle(): Promise<void> {
    while (this.pending.length) {
      const batch = this.pending;
      this.pending = [];
      await Promise.all(batch);
    }
    // El repintado va aqui y no en la descarga porque un asset puede llegar por
    // tres caminos distintos; cuando `settle` vuelve, el markup ya esta.
    for (const [id, color] of this.tints) {
      const asset = this.assets[id];
      if (asset?.kind === 'svg' && asset.svg) asset.svg = tintSvg(asset.svg, color);
    }
    this.tints.clear();
  }

  /** Registra un SVG inline. Devuelve el id del asset. */
  addSvg(element: SVGElement, width: number, height: number): string {
    const markup = serializeSvg(element, width, height);
    const key = `svg:${markup.length}:${markup.slice(0, 512)}`;
    const existing = this.byKey.get(key);
    if (existing) return existing;
    const id = this.nextId('svg');
    this.byKey.set(key, id);
    this.assets[id] = { id, kind: 'svg', svg: markup, width, height };
    return id;
  }

  /**
   * Registra una imagen por URL; la descarga ocurre en segundo plano.
   *
   * `rasterize` sirve para los SVG que se usan como relleno (un
   * `background-image`): Figma no admite vectores dentro de un fill, asi que
   * hay que convertirlos a PNG o se pierden. Un `<img src="x.svg">` en cambio
   * se deja en vectores, que es mucho mas util.
   */
  addImage(
    url: string,
    hints?: {
      width?: number;
      height?: number;
      element?: HTMLImageElement;
      rasterize?: boolean;
      /**
       * Repinta el dibujo de este color al terminar. Es para las mascaras CSS:
       * `mask-image` solo recorta, y el color lo pone el elemento.
       */
      tint?: string;
    },
  ): string {
    // La clave incluye el destino: la misma URL usada como <img> y como fondo
    // CSS necesita dos assets distintos, porque uno se queda en vectores y el
    // otro tiene que acabar rasterizado. Y el color, porque el mismo icono
    // enmascarado sale gris en la barra y blanco sobre el boton azul. Sin esto,
    // el primero que llegue decide por los demas.
    const key = `img:${hints?.rasterize ? 'raster' : 'auto'}:${hints?.tint ?? ''}:${url}`;
    const existing = this.byKey.get(key);
    if (existing) return existing;
    const id = this.nextId('img');
    if (hints?.tint) this.tints.set(id, hints.tint);
    this.byKey.set(key, id);
    const asset: Asset = {
      id,
      kind: 'image',
      src: url,
      width: hints?.width,
      height: hints?.height,
    };
    this.assets[id] = asset;

    if (url.startsWith('data:')) {
      const parsed = parseDataUrl(url);
      if (!parsed) {
        asset.error = 'data: URL no reconocida';
        return id;
      }
      asset.mime = parsed.mime;
      if (parsed.mime === 'image/svg+xml') {
        let markup = '';
        try {
          markup = decodeURIComponent(escape(atob(parsed.data)));
        } catch {
          asset.data = parsed.data;
          return id;
        }
        if (hints?.rasterize) {
          this.pending.push(
            rasterizeSvg(markup, this.warnings).then((png) => {
              if (png) applyPayload(asset, png);
              else {
                asset.kind = 'svg';
                asset.svg = markup;
              }
            }),
          );
        } else {
          asset.kind = 'svg';
          asset.svg = markup;
        }
        return id;
      }
      asset.data = parsed.data;
      // Una data: URL puede venir igualmente en WebP o AVIF, asi que pasa por
      // la misma conversion que las descargadas.
      this.pending.push(
        this.normalize({ mime: parsed.mime, data: parsed.data }, hints?.rasterize).then((payload) =>
          applyPayload(asset, payload),
        ),
      );
      return id;
    }

    if (!this.options.embedImages) {
      asset.error = 'incrustacion de imagenes desactivada';
      return id;
    }

    this.pending.push(this.download(asset, hints?.element, hints?.rasterize));
    return id;
  }

  /** Registra un <canvas> exportandolo a PNG. */
  addCanvas(canvas: HTMLCanvasElement): string | null {
    try {
      const dataUrl = canvas.toDataURL('image/png');
      if (!dataUrl.startsWith('data:image')) return null;
      return this.addImage(dataUrl, { width: canvas.width, height: canvas.height });
    } catch (error) {
      this.warnings.push(warn('W213', `canvas: ${describe(error)}`));
      return null;
    }
  }

  private async download(asset: Asset, element?: HTMLImageElement, rasterize = false): Promise<void> {
    const url = asset.src!;
    try {
      const direct = await fetchAsBase64(url, this.options.maxAssetBytes);
      if (direct) {
        applyPayload(asset, await this.normalize(direct, rasterize));
        return;
      }
    } catch {
      /* seguimos con el service worker */
    }

    try {
      const viaWorker = await requestFromBackground(url, this.options.maxAssetBytes);
      if (viaWorker) {
        applyPayload(asset, await this.normalize(viaWorker, rasterize));
        return;
      }
    } catch {
      /* seguimos con el canvas */
    }

    if (element) {
      const drawn = drawImageToDataUrl(element);
      if (drawn) {
        applyPayload(asset, drawn);
        return;
      }
    }

    asset.error = 'could not be downloaded';
    this.warnings.push(warn('W210', shorten(url)));
  }

  /** Deja el payload en un formato que Figma pueda crear. */
  private async normalize(payload: Payload, rasterize = false): Promise<Payload> {
    if (payload.svg) {
      if (!rasterize) return payload;
      const png = await rasterizeSvg(payload.svg, this.warnings);
      return png ?? payload;
    }
    if (!payload.data || FIGMA_FORMATS.test(payload.mime)) return payload;
    const original = base64ToBlob(payload.data, payload.mime);
    const converted = await toFigmaFormat(original, this.warnings);
    if (converted === original) return payload;
    return blobToPayload(converted);
  }
}

/* ------------------------------------------------------------------ */

interface Payload {
  mime: string;
  data: string;
  svg?: string;
}

/**
 * `figma.createImage` solo entiende PNG, JPEG y GIF. La web moderna sirve
 * WebP y AVIF por defecto — todas las miniaturas de YouTube, por ejemplo — asi
 * que hay que reconvertirlas antes de mandarlas. El navegador ya sabe
 * decodificarlas, asi que basta con volcarlas a un canvas y sacarlas en PNG.
 */
const FIGMA_FORMATS = /^image\/(png|jpe?g|gif)$/i;

async function toFigmaFormat(blob: Blob, warnings: string[]): Promise<Blob> {
  const mime = blob.type || '';
  if (!mime || FIGMA_FORMATS.test(mime) || mime.includes('svg')) return blob;
  try {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('no 2d context');
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const converted = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/png'),
    );
    if (!converted) throw new Error('the canvas returned nothing');
    return converted;
  } catch (error) {
    warnings.push(warn('W213', `${mime} image: ${describe(error)}`));
    return blob;
  }
}

function applyPayload(asset: Asset, payload: Payload): void {
  asset.mime = payload.mime;
  if (payload.svg) {
    asset.kind = 'svg';
    asset.svg = payload.svg;
  } else {
    asset.data = payload.data;
  }
}

/**
 * Repinta un SVG entero de un color.
 *
 * Una mascara CSS no aporta color: `mask-image` solo recorta, y lo que se ve es
 * el `background-color` del elemento con la forma del dibujo. Al traernos el
 * dibujo tal cual nos traemos tambien sus colores originales —negro, o el
 * blanco de un sprite pensado para recortar—, que no son los que habia en
 * pantalla. Asi que se sustituyen todos por la tinta real.
 *
 * `fill="none"` se respeta: distingue el hueco de la figura, y pintarlo
 * convertiria un icono de contorno en una mancha.
 */
export function tintSvg(markup: string, color: string): string {
  const painted = markup
    .replace(/\b(fill|stroke)\s*=\s*"([^"]*)"/gi, (whole, property: string, value: string) =>
      value.trim().toLowerCase() === 'none' ? whole : `${property}="${color}"`,
    )
    .replace(/\b(fill|stroke)\s*:\s*([^;"'}]+)/gi, (whole, property: string, value: string) =>
      value.trim().toLowerCase() === 'none' ? whole : `${property}:${color}`,
    );
  // Lo que no declara color lo hereda: basta con ponerlo en la raiz. El
  // `fill` por defecto de SVG es negro, no transparente, asi que sin esto un
  // icono sin atributos sale en negro donde deberia ir gris.
  const openTag = /<svg\b[^>]*>/i.exec(painted);
  if (openTag && /\bfill\s*=/i.test(openTag[0])) return painted;
  return painted.replace(/<svg\b/i, `<svg fill="${color}"`);
}

export function parseDataUrl(url: string): { mime: string; data: string } | null {
  const match = /^data:([^;,]+)?(;charset=[^;,]+)?(;base64)?,(.*)$/s.exec(url);
  if (!match) return null;
  const mime = match[1] || 'image/png';
  const isBase64 = Boolean(match[3]);
  const body = match[4];
  if (isBase64) return { mime, data: body };
  try {
    return { mime, data: btoa(unescape(encodeURIComponent(decodeURIComponent(body)))) };
  } catch {
    return null;
  }
}

async function fetchAsBase64(url: string, maxBytes: number): Promise<Payload | null> {
  const response = await fetch(url, { credentials: 'include', mode: 'cors' });
  if (!response.ok) return null;
  const blob = await response.blob();
  if (blob.size > maxBytes) throw new Error('asset too large');
  const mime = imageType(blob.type, new Uint8Array(await blob.slice(0, 12).arrayBuffer()));
  return mime ? blobToPayload(new Blob([blob], { type: mime })) : null;
}

export async function blobToPayload(blob: Blob): Promise<Payload> {
  const mime = blob.type || 'image/png';
  if (mime.includes('svg')) {
    const svg = await blob.text();
    return { mime, data: '', svg };
  }
  const buffer = await blob.arrayBuffer();
  return { mime, data: bytesToBase64(new Uint8Array(buffer)) };
}

export function base64ToBlob(base64: string, mime: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)) as number[]);
  }
  return btoa(binary);
}

async function requestFromBackground(url: string, maxBytes: number): Promise<Payload | null> {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return null;
  const response = (await chrome.runtime.sendMessage({
    type: 'h2f:fetch-asset',
    url,
    maxBytes,
  })) as { ok: boolean; mime?: string; data?: string; svg?: string; error?: string } | undefined;
  if (!response || !response.ok) return null;
  return { mime: response.mime ?? 'image/png', data: response.data ?? '', svg: response.svg };
}

function drawImageToDataUrl(image: HTMLImageElement): Payload | null {
  try {
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!width || !height) return null;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0);
    const dataUrl = canvas.toDataURL('image/png');
    const parsed = parseDataUrl(dataUrl);
    return parsed ? { mime: parsed.mime, data: parsed.data } : null;
  } catch {
    return null;
  }
}

/**
 * Serializa un <svg> inline en un documento independiente: hay que fijar
 * width/height y xmlns porque Figma parsea el markup en aislamiento.
 */
/** Propiedades de pintura que un SVG puede estar recibiendo desde una hoja CSS. */
const PAINT_PROPS = [
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'opacity',
] as const;

const PAINT_DEFAULTS: Record<string, string> = {
  fill: 'rgb(0, 0, 0)',
  'fill-opacity': '1',
  'fill-rule': 'nonzero',
  stroke: 'none',
  'stroke-width': '1px',
  'stroke-opacity': '1',
  'stroke-linecap': 'butt',
  'stroke-linejoin': 'miter',
  'stroke-dasharray': 'none',
  opacity: '1',
};

/**
 * Fija como atributos el color y el trazo que el SVG estaba recibiendo desde
 * una hoja de estilos. Un icono cuyo relleno vive en `.icon path { fill: ... }`
 * pierde el color al serializarlo por su cuenta, y llega a Figma negro o
 * invisible.
 */
function inlinePaint(source: SVGElement, clone: SVGElement): void {
  const originals = [source, ...Array.from(source.querySelectorAll<SVGElement>('*'))];
  const copies = [clone, ...Array.from(clone.querySelectorAll<SVGElement>('*'))];
  const total = Math.min(originals.length, copies.length);

  for (let i = 0; i < total; i++) {
    const original = originals[i];
    const copy = copies[i];
    if (!(original instanceof SVGElement)) continue;
    let computed: CSSStyleDeclaration;
    try {
      computed = getComputedStyle(original);
    } catch {
      continue;
    }
    for (const property of PAINT_PROPS) {
      const value = computed.getPropertyValue(property).trim();
      if (!value || value === PAINT_DEFAULTS[property]) continue;
      // Un atributo propio ya explicito gana: puede llevar una referencia a un
      // degradado que el valor calculado aplanaria.
      if (copy.hasAttribute(property)) continue;
      // Los atributos SVG llevan numeros sin unidad; `2px` viene del valor
      // calculado de CSS y hace tropezar al parser.
      copy.setAttribute(property, value.replace(/(\d)px\b/g, '$1'));
    }
  }
}

/**
 * Trae los simbolos a los que apunta un `<use href="#id">`.
 *
 * Los sets de iconos por sprite definen los dibujos una sola vez en un bloque
 * oculto del documento y los instancian con `<use>`. Al serializar solo el
 * `<svg>`, esa referencia queda colgando y el icono llega vacio — que es la
 * causa mas habitual de "no se importo ningun icono".
 */
function inlineUseTargets(clone: SVGElement, source: Document): void {
  const resolved = new Set<string>();
  let defs: SVGDefsElement | null = null;

  for (let pass = 0; pass < 4; pass++) {
    const uses = Array.from(clone.querySelectorAll('use'));
    let added = 0;

    for (const use of uses) {
      const href = use.getAttribute('href') ?? use.getAttribute('xlink:href') ?? '';
      if (!href.startsWith('#')) continue;
      const id = href.slice(1);
      if (!id || resolved.has(id)) continue;
      resolved.add(id);
      if (clone.querySelector(`#${CSS.escape(id)}`)) continue;

      const target = source.getElementById(id);
      if (!target) continue;
      if (!defs) {
        defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
        clone.insertBefore(defs, clone.firstChild);
      }
      const copy = target.cloneNode(true) as SVGElement;
      if (target instanceof SVGElement) inlinePaint(target, copy);
      defs.appendChild(copy);
      added++;
    }
    if (!added) break;
  }
}

export function serializeSvg(element: SVGElement, width: number, height: number): string {
  const clone = element.cloneNode(true) as SVGElement;
  inlinePaint(element, clone);
  inlineUseTargets(clone, element.ownerDocument ?? document);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  if (!clone.getAttribute('xmlns:xlink') && clone.querySelector('[*|href]')) {
    clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  }
  if (!clone.getAttribute('viewBox')) {
    const w = parseFloat(clone.getAttribute('width') || '') || width;
    const h = parseFloat(clone.getAttribute('height') || '') || height;
    if (w && h) clone.setAttribute('viewBox', `0 0 ${w} ${h}`);
  }
  clone.setAttribute('width', String(Math.max(1, Math.round(width))));
  clone.setAttribute('height', String(Math.max(1, Math.round(height))));

  // `currentColor` no significa nada fuera del documento: lo fijamos al color
  // heredado real para no perder los iconos monocromos.
  const color = getComputedStyle(element).color;
  if (color && clone.outerHTML.includes('currentColor')) {
    return clone.outerHTML.replace(/currentColor/g, color);
  }
  return clone.outerHTML;
}

/**
 * Convierte un SVG a PNG dibujandolo en un canvas. Necesario para los SVG que
 * se usan como relleno: Figma no admite vectores dentro de un fill.
 */
async function rasterizeSvg(markup: string, warnings: string[]): Promise<Payload | null> {
  const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    // Un SVG sin width/height intrinsecos mide 0: se recurre al viewBox.
    let width = image.naturalWidth;
    let height = image.naturalHeight;
    if (!width || !height) {
      const viewBox = /viewBox=["']([^"']+)["']/i.exec(markup)?.[1]?.trim().split(/[\s,]+/);
      width = Number(viewBox?.[2]) || 256;
      height = Number(viewBox?.[3]) || 256;
    }
    // Los iconos se escalan despues en Figma; 2x da margen para que no pixelen.
    const scale = Math.min(4, Math.max(1, 512 / Math.max(width, height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('no 2d context');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const parsed = parseDataUrl(canvas.toDataURL('image/png'));
    return parsed ? { mime: parsed.mime, data: parsed.data } : null;
  } catch (error) {
    warnings.push(warn('W213', `background SVG: ${describe(error)}`));
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function shorten(url: string): string {
  url = redactUrl(url);
  return url.length > 80 ? `${url.slice(0, 77)}...` : url;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
