/**
 * Walker del DOM -> IRDocument.
 *
 * Recorre el arbol renderizado (no el HTML fuente) usando `getComputedStyle` y
 * `getBoundingClientRect`, de modo que lo que se captura es exactamente lo que
 * el navegador esta pintando: CSS-in-JS, media queries y tema oscuro incluidos.
 */

import { CodedError, warn } from '@h2f/ir';
import {
  DEFAULT_CAPTURE_OPTIONS,
  IR_VERSION,
  walk,
  type Asset,
  type CaptureOptions,
  type Effect,
  type FontRef,
  type IRDocument,
  type IRNode,
  type LayoutSpec,
  type NodeMeta,
  type Paint,
  type Quad,
  type Rect,
  type ShadowEffect,
  type StrokeSpec,
  type StyleSpec,
  type TextSpec,
} from '@h2f/ir';
import { AssetCollector, colorFilter } from './assets';
import {
  dashPatternFor,
  disposeProbe,
  parseBoxShadow,
  parseColor,
  parseCornerRadius,
  parseFilterEffects,
  parseGradient,
  parseTransform,
  parseUrl,
  px,
  readBackgroundLayers,
  readBorders,
  scaleModeFor,
  splitTopLevel,
  toSolidPaint,
} from './css';
import {
  contentBox,
  paddingWithBorders,
  resolveConstraints,
  resolveLayout,
  resolveSizing,
  type LayoutChild,
} from './layout';
import { inPaintOrder } from './paint';
import { preparePage } from './prepare';
import { pageUrl, redactNode, redactUrl } from '../redact';
import { collectTextGroups, formControlText, segmentStyle, type TextGroup } from './text';

/** Elementos que nunca producen pixeles. */
const SKIP_TAGS = new Set([
  'script',
  'style',
  'link',
  'meta',
  'title',
  'head',
  'noscript',
  'template',
  'base',
  'param',
  'source',
  'track',
  'option',
  'optgroup',
  'datalist',
  'map',
  'area',
]);

/** Puntos por defecto de la extension (marcadores, overlays propios). */
const SELF_MARKERS = '[data-h2f-probe], [data-h2f-overlay]';

interface Point {
  x: number;
  y: number;
}

interface WalkContext {
  depth: number;
  /** Convierte un punto de viewport al espacio local del padre. */
  toLocal: (point: Point) => Point;
  /** Rotacion acumulada de los ancestros, en grados CSS. */
  inheritedRotation: number;
}

interface CaptureState {
  options: CaptureOptions;
  assets: AssetCollector;
  scroll: Point;
  warnings: string[];
  fonts: Map<string, FontRef>;
  counter: number;
  stats: { nodes: number; texts: number; images: number; skipped: number };
  /** URLs de los <iframe> de otro origen que quedan por recomponer. */
  pendingFrames: string[];
  /**
   * Estilo calculado de cada nodo ya construido. El padre lo necesita para
   * decidir el dimensionado (flex-grow, align-self) de sus hijos, y en ese
   * momento el elemento DOM ya quedo atras.
   */
  styles: Map<string, CSSStyleDeclaration>;
  /**
   * Nodos que eran un icono hecho con `mask-image` y el relleno que tenian
   * antes. Si el dibujo no llega a descargarse se les devuelve: mejor la
   * mancha del color original que un hueco vacio.
   */
  masks: Map<string, { node: IRNode; fallback: Paint[] }>;
}

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

function rotatePoint(point: Point, center: Point, degrees: number): Point {
  if (!degrees) return point;
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return { x: center.x + dx * cos - dy * sin, y: center.y + dx * sin + dy * cos };
}

function nameFor(element: Element, kind: string, text?: string): string {
  const tag = element.tagName.toLowerCase();
  if (kind === 'text' && text) {
    const preview = text.replace(/\s+/g, ' ').trim().slice(0, 40);
    return preview || tag;
  }
  const className = typeof element.className === 'string' ? element.className.trim() : '';
  const first = className.split(/\s+/).filter(Boolean)[0];
  const id = element.id ? `#${element.id}` : '';
  if (id) return `${tag}${id}`;
  if (first && first.length < 30) return `${tag}.${first}`;
  const aria = element.getAttribute('aria-label');
  if (aria) return `${tag} — ${aria.slice(0, 30)}`;
  return tag;
}

function selectorFor(element: Element): string {
  const parts: string[] = [];
  let current: Element | null = element;
  let hops = 0;
  while (current && hops < 4) {
    const tag = current.tagName.toLowerCase();
    if (current.id) {
      parts.unshift(`${tag}#${current.id}`);
      break;
    }
    const className = typeof current.className === 'string' ? current.className.trim().split(/\s+/)[0] : '';
    parts.unshift(className ? `${tag}.${className}` : tag);
    current = current.parentElement;
    hops++;
  }
  return parts.join(' > ');
}

function emptyLayout(): LayoutSpec {
  return {
    mode: 'NONE',
    wrap: false,
    itemSpacing: 0,
    counterAxisSpacing: 0,
    padding: [0, 0, 0, 0],
    primaryAxisAlign: 'MIN',
    counterAxisAlign: 'MIN',
    sizingHorizontal: 'FIXED',
    sizingVertical: 'FIXED',
    absolute: false,
    clip: false,
    constraints: { h: 'MIN', v: 'MIN' },
    origin: 'none',
  };
}

function emptyStyle(): StyleSpec {
  return {
    opacity: 1,
    visible: true,
    fills: [],
    cornerRadius: [0, 0, 0, 0],
    effects: [],
    rotation: 0,
  };
}

/* ------------------------------------------------------------------ */
/* Pintura                                                             */
/* ------------------------------------------------------------------ */

function buildFills(element: Element, style: CSSStyleDeclaration, rect: Rect, state: CaptureState): Paint[] {
  const fills: Paint[] = [];
  const background = parseColor(style.backgroundColor);
  if (background && background.a > 0.001) fills.push(toSolidPaint(background));

  const layers = readBackgroundLayers(style);
  // CSS pinta la primera capa arriba; Figma pinta el ultimo fill arriba.
  for (const layer of [...layers].reverse()) {
    const url = parseUrl(layer.image);
    if (url) {
      if (!state.options.embedImages) continue;
      const assetId = state.assets.addImage(url, { rasterize: true });
      fills.push({
        type: 'IMAGE',
        assetId,
        scaleMode: scaleModeFor(layer.size, layer.repeat),
        opacity: 1,
      });
      state.stats.images++;
      continue;
    }
    const gradient = parseGradient(layer.image, rect);
    if (gradient) fills.push(gradient);
  }
  return fills;
}

function buildStroke(style: CSSStyleDeclaration): StrokeSpec | undefined {
  const borders = readBorders(style);
  const sides = [borders.top, borders.right, borders.bottom, borders.left];
  const visible = sides.filter((s) => s.width > 0 && s.style !== 'none' && s.style !== 'hidden' && s.color.a > 0.001);
  if (!visible.length) return ringStroke(style);

  // Figma admite un solo color de trazo por nodo: usamos el del lado mas
  // grueso, que es el que domina visualmente.
  const dominant = visible.reduce((a, b) => (b.width > a.width ? b : a));
  const weights: Quad = [
    borders.top.style !== 'none' && borders.top.color.a > 0.001 ? borders.top.width : 0,
    borders.right.style !== 'none' && borders.right.color.a > 0.001 ? borders.right.width : 0,
    borders.bottom.style !== 'none' && borders.bottom.color.a > 0.001 ? borders.bottom.width : 0,
    borders.left.style !== 'none' && borders.left.color.a > 0.001 ? borders.left.width : 0,
  ];
  return {
    paint: toSolidPaint(dominant.color),
    weights,
    align: 'INSIDE',
    dash: dashPatternFor(dominant.style, dominant.width),
  };
}

/**
 * `box-shadow: inset 0 0 0 1.5px` es un borde escrito de otra manera. Como
 * sombra interior Figma no lo pinta en un marco sin relleno, y el boton se
 * quedaba sin contorno.
 */
function insetRing(style: CSSStyleDeclaration): ShadowEffect | undefined {
  return parseBoxShadow(style.boxShadow).find(isInsetRing);
}

function isInsetRing(shadow: ShadowEffect): boolean {
  return (
    shadow.type === 'INNER_SHADOW' &&
    shadow.offset.x === 0 &&
    shadow.offset.y === 0 &&
    shadow.radius === 0 &&
    shadow.spread > 0 &&
    shadow.color.a > 0.001
  );
}

function ringStroke(style: CSSStyleDeclaration): StrokeSpec | undefined {
  const ring = insetRing(style);
  if (!ring) return undefined;
  const { spread } = ring;
  return { paint: toSolidPaint(ring.color), weights: [spread, spread, spread, spread], align: 'INSIDE' };
}

function buildEffects(style: CSSStyleDeclaration, stroke: StrokeSpec | undefined): Effect[] {
  const shadows = parseBoxShadow(style.boxShadow);
  // Sin borde propio, el anillo ya ha salido como trazo.
  const borders = readBorders(style);
  const bordered = [borders.top, borders.right, borders.bottom, borders.left].some(
    (s) => s.width > 0 && s.style !== 'none' && s.style !== 'hidden' && s.color.a > 0.001,
  );
  const asStroke = stroke && !bordered ? shadows.findIndex(isInsetRing) : -1;
  return [...shadows.filter((_, i) => i !== asStroke), ...parseFilterEffects(style)];
}

function buildStyle(element: Element, style: CSSStyleDeclaration, rect: Rect, state: CaptureState): StyleSpec {
  const opacity = parseFloat(style.opacity);
  const stroke = buildStroke(style);
  return {
    opacity: Number.isFinite(opacity) ? opacity : 1,
    visible: style.visibility !== 'hidden' && style.visibility !== 'collapse',
    blendMode: style.mixBlendMode && style.mixBlendMode !== 'normal' ? style.mixBlendMode : undefined,
    fills: buildFills(element, style, rect, state),
    stroke,
    cornerRadius: parseCornerRadius(style, rect),
    effects: buildEffects(style, stroke),
    rotation: 0,
  };
}

/* ------------------------------------------------------------------ */
/* Nodos especiales                                                    */
/* ------------------------------------------------------------------ */

function objectFitScale(style: CSSStyleDeclaration): 'FILL' | 'FIT' | 'CROP' {
  switch (style.objectFit) {
    case 'contain':
    case 'scale-down':
      return 'FIT';
    case 'none':
      return 'CROP';
    default:
      return 'FILL';
  }
}

function buildImageNode(
  element: HTMLImageElement,
  style: CSSStyleDeclaration,
  rect: Rect,
  state: CaptureState,
): IRNode | null {
  const src = element.currentSrc || element.src;
  if (!src) return null;
  const assetId = state.assets.addImage(src, {
    width: element.naturalWidth,
    height: element.naturalHeight,
    element,
    filter: colorFilter(style.filter),
  });
  state.stats.images++;
  const base = buildStyle(element, style, rect, state);
  base.fills = [
    ...base.fills,
    { type: 'IMAGE', assetId, scaleMode: objectFitScale(style), opacity: 1 },
  ];
  return {
    id: `n${++state.counter}`,
    name: element.alt ? `img — ${element.alt.slice(0, 30)}` : nameFor(element, 'image'),
    tag: 'img',
    kind: 'image',
    rect,
    layout: emptyLayout(),
    style: base,
    assetId,
    children: [],
    meta: { selector: selectorFor(element) },
  };
}

/* ------------------------------------------------------------------ */
/* Marcadores de lista y pseudo-elementos                              */
/* ------------------------------------------------------------------ */

const MARKER_GLYPH: Record<string, string> = {
  disc: '•',
  circle: '◦',
  square: '▪',
};

function buildListMarker(element: Element, style: CSSStyleDeclaration, rect: Rect, state: CaptureState): IRNode | null {
  if (element.tagName.toLowerCase() !== 'li') return null;
  const type = style.listStyleType;
  const glyph = MARKER_GLYPH[type];
  if (!glyph || style.listStylePosition === 'inside') return null;
  const fontSize = px(style.fontSize, 16);
  const characters = glyph;
  const spec: TextSpec = {
    characters,
    segments: [{ start: 0, end: characters.length, ...segmentStyle(style) }],
    textAlignHorizontal: 'RIGHT',
    textAlignVertical: 'TOP',
    autoResize: 'NONE',
    paragraphSpacing: 0,
  };
  registerFonts(spec, state);
  state.stats.texts++;
  const width = fontSize;
  return {
    id: `n${++state.counter}`,
    name: '::marker',
    tag: '::marker',
    kind: 'text',
    rect: {
      x: rect.x - width - fontSize * 0.25,
      y: rect.y,
      width,
      height: Math.max(fontSize * 1.2, 1),
    },
    layout: { ...emptyLayout(), absolute: true },
    style: { ...emptyStyle() },
    text: spec,
    children: [],
    meta: { pseudo: '::before' },
  };
}

/**
 * ::before / ::after. No se pueden medir con getBoundingClientRect, pero
 * `getComputedStyle(el, '::before')` si devuelve el tamano usado en px, que
 * basta para reconstruir iconos y adornos. Solo capturamos los casos en los
 * que la posicion es deducible sin ambiguedad.
 */
function buildPseudoNode(
  element: Element,
  pseudo: '::before' | '::after',
  hostRect: Rect,
  state: CaptureState,
): IRNode | null {
  let style: CSSStyleDeclaration;
  try {
    style = getComputedStyle(element, pseudo);
  } catch {
    return null;
  }
  const content = style.content;
  if (!content || content === 'none' || content === 'normal') return null;
  if (style.display === 'none' || style.visibility === 'hidden') return null;

  const width = px(style.width);
  const height = px(style.height);
  const textMatch = /^["'](.*)["']$/s.exec(content);
  const characters = textMatch ? textMatch[1].replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_m, hex) =>
    String.fromCodePoint(parseInt(hex, 16)),
  ) : '';

  const isAbsolute = style.position === 'absolute' || style.position === 'fixed';
  const background = parseColor(style.backgroundColor);
  const hasPaint =
    (background && background.a > 0.01) || (style.backgroundImage && style.backgroundImage !== 'none');

  if (!characters && !hasPaint) return null;
  if (!isAbsolute && !characters) return null;
  if (width <= 0 && height <= 0 && !characters) return null;

  const fontSize = px(style.fontSize, 16);
  const boxWidth = width > 0 ? width : Math.max(fontSize * characters.length * 0.7, fontSize);
  const boxHeight = height > 0 ? height : fontSize * 1.3;

  let x = hostRect.x;
  let y = hostRect.y;
  if (isAbsolute) {
    const left = style.left;
    const top = style.top;
    const right = style.right;
    const bottom = style.bottom;
    x = left !== 'auto' ? hostRect.x + px(left) : right !== 'auto' ? hostRect.x + hostRect.width - px(right) - boxWidth : hostRect.x;
    y = top !== 'auto' ? hostRect.y + px(top) : bottom !== 'auto' ? hostRect.y + hostRect.height - px(bottom) - boxHeight : hostRect.y;
  } else if (pseudo === '::after') {
    x = hostRect.x + hostRect.width - boxWidth;
  }

  const rect: Rect = { x, y, width: boxWidth, height: boxHeight };
  const nodeStyle = buildStyle(element, style, rect, state);
  // Font Awesome y companeras dibujan sus iconos desde `content` en un
  // ::before. Se convierten en imagen aqui, con la fuente todavia disponible.
  if (characters && isIconGlyph(characters, style.fontFamily)) {
    const icon = buildIconNode(characters, style, rect, state, `icono ${pseudo}`, {
      pseudo,
      selector: selectorFor(element),
    });
    if (icon) {
      icon.layout.absolute = true;
      return icon;
    }
  }

  const node: IRNode = {
    id: `n${++state.counter}`,
    name: pseudo,
    tag: pseudo,
    kind: characters ? 'text' : 'frame',
    rect,
    layout: { ...emptyLayout(), absolute: true },
    style: nodeStyle,
    children: [],
    meta: { pseudo, selector: selectorFor(element) },
  };
  if (characters) {
    node.text = {
      characters,
      segments: [{ start: 0, end: characters.length, ...segmentStyle(style) }],
      textAlignHorizontal: 'LEFT',
      textAlignVertical: 'TOP',
      autoResize: 'WIDTH_AND_HEIGHT',
      paragraphSpacing: 0,
    };
    registerFonts(node.text, state);
    state.stats.texts++;
  }
  return node;
}

/* ------------------------------------------------------------------ */
/* Fuentes de iconos                                                   */
/* ------------------------------------------------------------------ */

const ICON_FONTS =
  /font\s?awesome|material\s?(icons|symbols)|icomoon|fontello|glyphicons|ionicons|feather|bootstrap-?icons|remixicon|phosphor|typicons|octicons/i;

/**
 * Un icono de fuente no es texto: es un dibujo disfrazado de caracter.
 *
 * Font Awesome y compania colocan sus simbolos en el area de uso privado de
 * Unicode (U+E000–U+F8FF), donde cada tipografia pone lo que quiere. Si eso
 * llega a Figma como texto y la fuente no esta instalada, el glifo se sustituye
 * por otra que en ese hueco no tiene nada: el icono desaparece sin dejar ni un
 * aviso. La unica salida fiable es dibujarlo aqui, mientras la fuente todavia
 * existe, y mandarlo como imagen.
 */
function isIconGlyph(characters: string, family: string): boolean {
  if (!characters.trim()) return false;
  if (ICON_FONTS.test(family)) return true;
  // Todo el contenido en el area de uso privado: no es prosa, es un simbolo.
  return /^[\uE000-\uF8FF\s]+$/.test(characters);
}

/** Dibuja el glifo con su propia tipografia y devuelve el id del asset PNG. */
function rasterizeGlyph(
  characters: string,
  style: CSSStyleDeclaration,
  rect: Rect,
  state: CaptureState,
): { id: string; width: number; height: number } | null {
  try {
    const text = characters.trim();
    const size = px(style.fontSize, 16);
    const font = `${style.fontStyle} ${style.fontWeight} ${size}px ${style.fontFamily}`;

    // Cuanto ocupa el dibujo de verdad. Un glifo de icono casi nunca cabe en su
    // caja: la caja es la del texto en linea y el icono desborda por arriba y
    // por los lados a proposito. Dibujarlo en un lienzo del tamano de la caja
    // lo recortaba, y de ahi salian esos bloques cuadrados a medias.
    const regla = document.createElement('canvas').getContext('2d');
    let ancho = Math.max(1, Math.ceil(rect.width));
    let alto = Math.max(1, Math.ceil(rect.height));
    if (regla) {
      regla.font = font;
      const m = regla.measureText(text);
      const tinta = {
        w: (m.actualBoundingBoxLeft ?? 0) + (m.actualBoundingBoxRight ?? 0),
        h: (m.actualBoundingBoxAscent ?? 0) + (m.actualBoundingBoxDescent ?? 0),
      };
      // Un pixel de margen: el antialias del borde se sale del rectangulo que
      // reporta la metrica.
      if (tinta.w > 0) ancho = Math.max(ancho, Math.ceil(tinta.w) + 2);
      if (tinta.h > 0) alto = Math.max(alto, Math.ceil(tinta.h) + 2);
    }

    // Los iconos se reescalan en Figma; 3x deja margen para que no pixelen.
    const scale = 3;
    const canvas = document.createElement('canvas');
    canvas.width = ancho * scale;
    canvas.height = alto * scale;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.scale(scale, scale);
    context.font = font;
    context.fillStyle = style.color || '#000';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(text, ancho / 2, alto / 2);

    // Si la fuente de iconos no llego a cargarse, `fillText` no pinta nada y el
    // lienzo queda transparente. Mandar eso a Figma seria cambiar un icono
    // invisible por otro: mejor detectarlo y dejar el texto, que al menos deja
    // rastro de que ahi habia algo.
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let pintado = false;
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i] > 8) {
        pintado = true;
        break;
      }
    }
    if (!pintado) return null;

    const id = state.assets.addImage(canvas.toDataURL('image/png'), {
      width: canvas.width,
      height: canvas.height,
    });
    return { id, width: ancho, height: alto };
  } catch {
    return null;
  }
}

/** Nodo de imagen a partir de un glifo de fuente de iconos. */
function buildIconNode(
  characters: string,
  style: CSSStyleDeclaration,
  rect: Rect,
  state: CaptureState,
  name: string,
  meta?: NodeMeta,
): IRNode | null {
  const dibujo = rasterizeGlyph(characters, style, rect, state);
  if (!dibujo) return null;
  const assetId = dibujo.id;
  state.stats.images++;
  // La caja NO se toca.
  //
  // El dibujo ahora sale entero —antes se recortaba contra el lienzo— pero
  // entra en la caja que midio el navegador, escalado con `FIT`. Se probo a
  // agrandar la caja hasta el dibujo, que es mas fiel a lo que pinta el
  // navegador porque un icono desborda su caja a proposito; el problema es que
  // esa caja alimenta la inferencia de auto-layout del padre, asi que un icono
  // que pasa de 24x24 a 65x80 recoloca a sus hermanos. Un icono un poco mas
  // pequeno no lo nota nadie; una fila descuadrada, si.
  return {
    id: `n${++state.counter}`,
    name,
    tag: 'icon',
    kind: 'image',
    rect,
    layout: { ...emptyLayout() },
    style: {
      ...emptyStyle(),
      fills: [{ type: 'IMAGE', assetId, scaleMode: 'FIT', opacity: 1 }],
    },
    assetId,
    children: [],
    meta,
  };
}

/* ------------------------------------------------------------------ */
/* Fuentes                                                             */
/* ------------------------------------------------------------------ */

function registerFonts(spec: TextSpec, state: CaptureState): void {
  for (const segment of spec.segments) {
    const key = `${segment.font.family}|${segment.font.weight}|${segment.font.italic}`;
    if (!state.fonts.has(key)) state.fonts.set(key, segment.font);
  }
}

/* ------------------------------------------------------------------ */
/* Walker                                                              */
/* ------------------------------------------------------------------ */

/**
 * Recorre el interior de un <iframe> del mismo origen.
 *
 * Muchas aplicaciones renderizan su parte principal dentro de un iframe —
 * previsualizaciones de correo, editores, incrustaciones — y sin esto la mitad
 * del diseno llega como un rectangulo gris. El navegador solo deja leerlo si
 * comparte origen; en caso contrario no hay nada que hacer y se avisa.
 *
 * Las cajas de los elementos de dentro se miden respecto al viewport del
 * iframe, asi que hay que trasladarlas al del documento principal.
 */
function captureIframe(
  frame: HTMLIFrameElement,
  style: CSSStyleDeclaration,
  ctx: WalkContext,
  state: CaptureState,
): IRNode | null {
  let inner: Document | null = null;
  try {
    inner = frame.contentDocument;
  } catch {
    inner = null;
  }
  const body = inner?.body;
  if (!body) return null;

  const box = frame.getBoundingClientRect();
  const originX = box.left + px(style.borderLeftWidth) - (frame.contentWindow?.scrollX ?? 0);
  const originY = box.top + px(style.borderTopWidth) - (frame.contentWindow?.scrollY ?? 0);

  const innerCtx: WalkContext = {
    depth: ctx.depth,
    inheritedRotation: ctx.inheritedRotation,
    toLocal: (point) => ctx.toLocal({ x: point.x + originX, y: point.y + originY }),
  };

  try {
    return buildNode(body, innerCtx, state);
  } catch (error) {
    state.warnings.push(warn('W211', error instanceof Error ? error.message : String(error)));
    return null;
  }
}

function shouldSkip(element: Element, state: CaptureState): boolean {
  const tag = element.tagName.toLowerCase();
  if (SKIP_TAGS.has(tag)) return true;
  if (element.matches(SELF_MARKERS)) return true;
  for (const selector of state.options.ignoreSelectors) {
    try {
      if (selector && element.matches(selector)) return true;
    } catch {
      /* selector invalido: se ignora */
    }
  }
  return false;
}

function clippedRectArea(style: CSSStyleDeclaration): number | null {
  const clip = style.clip?.trim().toLowerCase();
  if (!clip || clip === 'auto') return null;
  const match = /^rect\((.*)\)$/.exec(clip);
  if (!match) return null;
  const values = match[1]
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => px(part, Number.NaN));
  if (values.length < 4 || values.some((value) => !Number.isFinite(value))) return null;
  const [top, right, bottom, left] = values;
  return Math.max(0, right - left) * Math.max(0, bottom - top);
}

function isZeroInsetClipPath(style: CSSStyleDeclaration): boolean {
  const clipPath = style.clipPath?.trim().toLowerCase();
  if (!clipPath || clipPath === 'none') return false;
  const inset = /^inset\((.*)\)$/.exec(clipPath);
  if (!inset) return /^circle\(0(?:px|%)?\b/.test(clipPath);
  const parts = inset[1]
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) return false;
  const [top, right = top, bottom = top, left = right] = parts;
  const vertical = top.endsWith('%') && bottom.endsWith('%') && px(top) + px(bottom) >= 99;
  const horizontal = right.endsWith('%') && left.endsWith('%') && px(right) + px(left) >= 99;
  return vertical || horizontal;
}

function isVisuallyClipped(style: CSSStyleDeclaration): boolean {
  const clippedArea = clippedRectArea(style);
  if (clippedArea !== null && clippedArea <= 1) return true;
  if (isZeroInsetClipPath(style)) return true;

  const overflow = `${style.overflow} ${style.overflowX} ${style.overflowY}`;
  return (
    style.position === 'absolute' &&
    px(style.width) <= 1 &&
    px(style.height) <= 1 &&
    /\b(hidden|clip)\b/.test(overflow)
  );
}

/**
 * Un panel plegado: sin alto (o sin ancho) y recortando. El navegador no pinta
 * nada de lo que lleva dentro, pero todo sigue ahi y medido, asi que un
 * acordeon cerrado llegaba con sus respuestas encima de las preguntas.
 */
function isCollapsed(element: Element, style: CSSStyleDeclaration): boolean {
  const html = element as HTMLElement;
  const flat =
    (html.clientHeight < 1 && style.overflowY !== 'visible') ||
    (html.clientWidth < 1 && style.overflowX !== 'visible');
  if (!flat || !element.childNodes.length || style.display === 'inline' || style.display === 'contents') return false;
  if (element === document.body || element === document.documentElement) return false;
  // Lo posicionado se escapa del recorte si quien recorta no es su referencia.
  return !Array.from(element.querySelectorAll('*')).some((child) => {
    const { position } = getComputedStyle(child);
    return position === 'fixed' || (position === 'absolute' && style.position === 'static');
  });
}

/**
 * Lo que guarda un `<details>` cerrado: todo menos su `<summary>`. El navegador
 * lo esconde por dentro, sin que se vea en el estilo de cada hijo.
 */
function isInClosedDetails(element: Element): boolean {
  const parent = element.parentElement;
  if (!parent || parent.tagName !== 'DETAILS' || (parent as HTMLDetailsElement).open) return false;
  return element !== parent.querySelector(':scope > summary');
}

function buildNode(element: Element, ctx: WalkContext, state: CaptureState): IRNode | null {
  if (shouldSkip(element, state)) {
    state.stats.skipped++;
    return null;
  }

  const style = getComputedStyle(element);
  if (
    style.display === 'none' ||
    (style as unknown as Record<string, string>)['contentVisibility'] === 'hidden' ||
    isVisuallyClipped(style) ||
    isCollapsed(element, style) ||
    isInClosedDetails(element)
  ) {
    state.stats.skipped++;
    return null;
  }
  if (state.options.maxDepth && ctx.depth > state.options.maxDepth) {
    state.stats.skipped++;
    return null;
  }

  const raw = element.getBoundingClientRect();
  const transform = parseTransform(style.transform);
  const ownRotation = transform && !transform.complex ? transform.rotation : 0;

  // Centro en coordenadas del viewport -> espacio local del padre.
  const viewportCenter: Point = { x: raw.left + raw.width / 2, y: raw.top + raw.height / 2 };
  const localCenter = ctx.toLocal(viewportCenter);

  // Con rotacion, getBoundingClientRect devuelve la caja envolvente; el tamano
  // real sin rotar es el offset box.
  let width = raw.width;
  let height = raw.height;
  if (ownRotation || ctx.inheritedRotation) {
    const html = element as HTMLElement;
    if (html.offsetWidth || html.offsetHeight) {
      width = html.offsetWidth;
      height = html.offsetHeight;
    }
  }

  const rect: Rect = {
    x: localCenter.x + state.scroll.x - width / 2,
    y: localCenter.y + state.scroll.y - height / 2,
    width,
    height,
  };

  const hasSize = width >= state.options.minSize || height >= state.options.minSize;
  const isReplaced = ['img', 'svg', 'canvas', 'video', 'iframe'].includes(element.tagName.toLowerCase());
  if (!hasSize && (isReplaced || !element.childElementCount)) {
    state.stats.skipped++;
    return null;
  }

  const childCtx: WalkContext = ownRotation
    ? {
        depth: ctx.depth + 1,
        inheritedRotation: ctx.inheritedRotation + ownRotation,
        toLocal: (point) => rotatePoint(ctx.toLocal(point), localCenter, -ownRotation),
      }
    : { depth: ctx.depth + 1, inheritedRotation: ctx.inheritedRotation, toLocal: ctx.toLocal };

  const tag = element.tagName.toLowerCase();
  state.stats.nodes++;

  /* --- Elementos reemplazados ------------------------------------- */

  if (tag === 'img') {
    const node = buildImageNode(element as HTMLImageElement, style, rect, state);
    if (node) return finish(node, element, style, rect, ctx, state);
  }

  // `instanceof` no cruza documentos: dentro de un iframe, SVGElement es otra
  // clase. El espacio de nombres si es fiable en cualquier documento.
  if (tag === 'svg' && element.namespaceURI === 'http://www.w3.org/2000/svg') {
    const assetId = state.assets.addSvg(element as unknown as SVGElement, width, height, colorFilter(style.filter));
    state.stats.images++;
    return finish(
      {
        id: `n${++state.counter}`,
        name: nameFor(element, 'svg'),
        tag: 'svg',
        kind: 'svg',
        rect,
        layout: emptyLayout(),
        style: buildStyle(element, style, rect, state),
        assetId,
        children: [],
        meta: { selector: selectorFor(element) },
      },
      element,
      style,
      rect,
      ctx,
      state,
    );
  }

  if (tag === 'canvas') {
    const assetId = state.assets.addCanvas(element as HTMLCanvasElement);
    const base = buildStyle(element, style, rect, state);
    if (assetId) {
      base.fills = [...base.fills, { type: 'IMAGE', assetId, scaleMode: 'FILL', opacity: 1 }];
      state.stats.images++;
    }
    return finish(
      {
        id: `n${++state.counter}`,
        name: nameFor(element, 'image'),
        tag,
        kind: assetId ? 'image' : 'frame',
        rect,
        layout: emptyLayout(),
        style: base,
        ...(assetId ? { assetId } : {}),
        children: [],
        meta: { selector: selectorFor(element) },
      },
      element,
      style,
      rect,
      ctx,
      state,
    );
  }

  if (tag === 'video') {
    const poster = (element as HTMLVideoElement).poster;
    const base = buildStyle(element, style, rect, state);
    let assetId: string | undefined;
    if (poster) {
      assetId = state.assets.addImage(poster);
      base.fills = [...base.fills, { type: 'IMAGE', assetId, scaleMode: 'FILL', opacity: 1 }];
      state.stats.images++;
    } else if (!base.fills.length) {
      base.fills = [{ type: 'SOLID', color: { r: 0.1, g: 0.1, b: 0.12 }, opacity: 1 }];
    }
    return finish(
      {
        id: `n${++state.counter}`,
        name: nameFor(element, 'frame'),
        tag,
        kind: assetId ? 'image' : 'frame',
        rect,
        layout: emptyLayout(),
        style: base,
        ...(assetId ? { assetId } : {}),
        children: [],
        meta: { selector: selectorFor(element) },
      },
      element,
      style,
      rect,
      ctx,
      state,
    );
  }

  /* --- Contenedor generico ---------------------------------------- */

  const node: IRNode = {
    id: `n${++state.counter}`,
    name: nameFor(element, 'frame'),
    tag,
    kind: 'frame',
    rect,
    layout: emptyLayout(),
    style: buildStyle(element, style, rect, state),
    children: [],
    meta: {
      selector: selectorFor(element),
      className: typeof element.className === 'string' ? element.className || undefined : undefined,
      domId: element.id || undefined,
      role: element.getAttribute('role') || undefined,
      href: tag === 'a' ? (element as HTMLAnchorElement).href || undefined : undefined,
      pinned: style.position === 'fixed' || style.position === 'sticky' || undefined,
    },
  };

  const isIframe = tag === 'iframe';
  const isControl = tag === 'input' || tag === 'textarea' || tag === 'select';

  if (isControl) {
    const spec = formControlText(element, style);
    if (spec) {
      registerFonts(spec, state);
      state.stats.texts++;
      const padding = paddingWithBorders(style);
      const inner = contentBox(rect, padding);
      node.children.push({
        id: `n${++state.counter}`,
        name: nameFor(element, 'text', spec.characters),
        tag: '#text',
        kind: 'text',
        rect: inner.width > 0 ? inner : rect,
        layout: emptyLayout(),
        style: emptyStyle(),
        text: spec,
        children: [],
      });
    }
    return finish(node, element, style, rect, ctx, state);
  }

  if (isIframe) {
    // Un <iframe> es una ventana a un documento que se desplaza por su cuenta.
    // Casi nunca se ve entero: el correo de 1600px que asoma por un hueco de
    // 640 es el caso normal, no la excepcion.
    node.layout.scroll = true;
    const dentro = captureIframe(element as HTMLIFrameElement, style, childCtx, state);
    if (dentro) {
      node.children.push(dentro);
      node.layout.clip = true;
    } else {
      // De otro origen: el navegador no deja leerlo desde aqui, pero la
      // extension si puede inyectarse dentro. Se deja el hueco marcado con su
      // desplazamiento y el propio marco se captura por su cuenta.
      const url = (element as HTMLIFrameElement).src;
      node.meta = {
        ...node.meta,
        frame: {
          url,
          offsetX: rect.x + px(style.borderLeftWidth),
          offsetY: rect.y + px(style.borderTopWidth),
        },
      };
      node.layout.clip = true;
      state.pendingFrames.push(url);
      if (!node.style.fills.length) {
        node.style.fills = [{ type: 'SOLID', color: { r: 0.95, g: 0.95, b: 0.96 }, opacity: 1 }];
      }
    }
    return finish(node, element, style, rect, ctx, state);
  }

  /* --- Hijos: texto en linea + elementos -------------------------- */

  // En un `<details>` cerrado, el texto suelto tampoco se ve.
  const folded = element.tagName === 'DETAILS' && !(element as HTMLDetailsElement).open;
  const childNodes = Array.from(element.childNodes);
  const textGroups: TextGroup[] = folded ? [] : collectTextGroups(element, style, { x: 0, y: 0 });
  const consumed = new Set<ChildNode>();
  for (const group of textGroups) for (const item of group.consumed) consumed.add(item);
  const textClip = clipsText(style)
    ? { x: raw.left, y: raw.top, width: raw.width, height: raw.height }
    : null;

  interface Ordered {
    order: number;
    node: IRNode;
  }
  const ordered: Ordered[] = [];

  for (const group of textGroups) {
    const groupRect = textClip ? clipRect(group.rect, textClip) : group.rect;
    if (!groupRect) continue;

    // Las cajas de texto se miden en viewport: hay que llevarlas al espacio local.
    const topLeft = ctx.toLocal({ x: groupRect.x, y: groupRect.y });
    const rectLocal: Rect = {
      x: topLeft.x + state.scroll.x,
      y: topLeft.y + state.scroll.y,
      width: groupRect.width,
      height: groupRect.height,
    };
    const firstIndex = childNodes.findIndex((child) => group.consumed.has(child));

    if (isIconGlyph(group.spec.characters, group.spec.segments[0].font.family)) {
      const icon = buildIconNode(group.spec.characters, style, rectLocal, state, 'icono');
      if (icon) {
        state.stats.nodes++;
        ordered.push({ order: firstIndex < 0 ? 0 : firstIndex, node: icon });
        continue;
      }
    }

    registerFonts(group.spec, state);
    state.stats.texts++;
    state.stats.nodes++;
    ordered.push({
      order: firstIndex < 0 ? 0 : firstIndex,
      node: {
        id: `n${++state.counter}`,
        name: nameFor(element, 'text', group.spec.characters),
        tag: '#text',
        kind: 'text',
        rect: rectLocal,
        layout: emptyLayout(),
        style: emptyStyle(),
        text: group.spec,
        children: [],
      },
    });
  }

  for (let index = 0; index < childNodes.length; index++) {
    const child = childNodes[index];
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    if (consumed.has(child)) continue;
    const built = buildNode(child as Element, childCtx, state);
    if (built) ordered.push({ order: index, node: built });
  }

  ordered.sort((a, b) => a.order - b.order);
  node.children = ordered.map((entry) => entry.node);

  if (state.options.capturePseudo) {
    const before = buildPseudoNode(element, '::before', rect, state);
    if (before) node.children.unshift(before);
    const after = buildPseudoNode(element, '::after', rect, state);
    if (after) node.children.push(after);
  }

  const marker = buildListMarker(element, style, contentBox(rect, paddingWithBorders(style)), state);
  if (marker) node.children.unshift(marker);

  if (style.display === 'contents') {
    const box = unionRects(node.children.map((child) => child.rect));
    if (!box) {
      state.stats.nodes--;
      state.stats.skipped++;
      return null;
    }
    node.rect = box;
    node.layout = emptyLayout();
    node.style = emptyStyle();
    state.styles.set(node.id, style);
    node.children = inPaintOrder(node.children, 'NONE', (child) => state.styles.get(child.id));
    return node;
  }

  return finish(node, element, style, rect, ctx, state);
}

/**
 * Convierte un icono hecho con `mask-image` en el dibujo que se ve.
 *
 * Es un patron muy extendido —lo usa la paleta de modulos de HubSpot— y hasta
 * ahora se perdia entero: el elemento no tiene contenido, solo un
 * `background-color` recortado por la mascara, asi que se capturaba como lo que
 * literalmente dice el CSS, un cuadrado gris de 20x20. Once cuadrados grises en
 * fila donde habia once iconos distintos.
 *
 * El color sale del fondo, que es la tinta real, y el fondo se quita: pintarlo
 * ademas del dibujo devolveria el cuadrado.
 */
function applyMask(node: IRNode, style: CSSStyleDeclaration, state: CaptureState): void {
  // Solo en las hojas: si el elemento tiene contenido propio, la mascara lo
  // esta recortando a el y no es un icono.
  if (node.children.length || node.kind !== 'frame' || node.assetId) return;
  const declared =
    style.maskImage ||
    (style as CSSStyleDeclaration & { webkitMaskImage?: string }).webkitMaskImage ||
    '';
  if (!declared || declared === 'none') return;
  const url = parseUrl(splitTopLevel(declared)[0] ?? '');
  if (!url || !state.options.embedImages) return;

  const ink = parseColor(style.backgroundColor);
  const tint = ink && ink.a > 0.001 ? style.backgroundColor : style.color;
  const assetId = state.assets.addImage(url, { tint });
  // Se registra como imagen; si al descargarlo resulta ser un SVG, la pasada
  // final del capturador lo convierte en vectores.
  state.masks.set(assetId, { node, fallback: node.style.fills });
  node.kind = 'image';
  node.assetId = assetId;
  node.style.fills = [{ type: 'IMAGE', assetId, scaleMode: 'FIT', opacity: 1 }];
  state.stats.images++;
}

/**
 * Si el elemento tiene contenido fuera de su caja visible.
 *
 * `scrollHeight` incluye lo que se sale por abajo aunque no haya barra a la
 * vista, que es justo lo que interesa: no importa si el navegador dibujo el
 * raton o no, importa que hay pixeles que no caben.
 */
function scrollOverflow(element: Element): { x: boolean; y: boolean } {
  return {
    x: element.scrollWidth > element.clientWidth + 1,
    y: element.scrollHeight > element.clientHeight + 1,
  };
}

function shouldUnfoldScroll(element: Element, style: CSSStyleDeclaration): boolean {
  const overflow = scrollOverflow(element);
  if (!overflow.y) return false;

  // Sticky/fixed sidebars and horizontal media rails are part of the current
  // viewport composition. Opening them makes docs pages and carousels explode
  // into layers that were intentionally clipped in the browser.
  if (style.position === 'sticky' || style.position === 'fixed') return false;
  const role = element.getAttribute('role');
  const tag = element.tagName.toLowerCase();
  if (tag === 'nav' || role === 'navigation' || role === 'menu') return false;

  return true;
}

function clipsText(style: CSSStyleDeclaration): boolean {
  const overflow = `${style.overflowX} ${style.overflowY}`;
  return style.textOverflow === 'ellipsis' || /hidden|clip|auto|scroll/.test(overflow);
}

function clipRect(rect: Rect, clip: Rect): Rect | null {
  const left = Math.max(rect.x, clip.x);
  const top = Math.max(rect.y, clip.y);
  const right = Math.min(rect.x + rect.width, clip.x + clip.width);
  const bottom = Math.min(rect.y + rect.height, clip.y + clip.height);
  if (right - left < 0.5 || bottom - top < 0.5) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

function unionRects(rects: Rect[]): Rect | null {
  if (!rects.length) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const rect of rects) {
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.width);
    bottom = Math.max(bottom, rect.y + rect.height);
  }
  if (!Number.isFinite(left) || right <= left || bottom <= top) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Cierra un nodo: resuelve auto-layout, tamanos de los hijos, clipping y
 * rotacion. Se llama para todos los tipos de nodo.
 */
function finish(
  node: IRNode,
  element: Element,
  style: CSSStyleDeclaration,
  rect: Rect,
  ctx: WalkContext,
  state: CaptureState,
): IRNode {
  state.styles.set(node.id, style);
  applyMask(node, style, state);

  const transform = parseTransform(style.transform);
  if (transform && !transform.complex && Math.abs(transform.rotation) > 0.01) {
    // Figma mide la rotacion en sentido antihorario; CSS, horario.
    node.style.rotation = -transform.rotation;
  }
  if (transform?.complex) {
    state.warnings.push(warn('W212', node.name));
  }

  // Los elementos posicionados salen del flujo y por tanto del auto-layout.
  if (style.position === 'absolute' || style.position === 'fixed') {
    node.layout.absolute = true;
  }

  const overflow = `${style.overflowX} ${style.overflowY}`;
  node.layout.clip = /hidden|clip|auto|scroll/.test(overflow) || style.overflow === 'hidden';
  // Solo se despliegan paneles verticales que parecen contenido propio. Un
  // carrusel horizontal o una navegacion sticky tambien son scrollables, pero
  // abrirlos destruye la composicion que el usuario ve en el navegador.
  if (/auto|scroll/.test(overflow) && shouldUnfoldScroll(element, style)) node.layout.scroll = true;
  node.layout.constraints = resolveConstraints(style);

  const layoutChildren: LayoutChild[] = node.children.map((child) => {
    if (child.meta?.pseudo) child.layout.absolute = true;
    return {
      rect: child.rect,
      style: state.styles.get(child.id) ?? style,
      absolute: child.layout.absolute,
      isText: child.kind === 'text',
      textAlign: child.text?.textAlignHorizontal,
    };
  });

  const resolved = resolveLayout({
    rect,
    style,
    children: layoutChildren,
    tolerance: state.options.layoutTolerance,
    infer: state.options.inferAutoLayout && node.kind === 'frame',
  });

  node.layout.mode = resolved.mode;
  node.layout.wrap = resolved.wrap;
  node.layout.itemSpacing = resolved.itemSpacing;
  node.layout.counterAxisSpacing = resolved.counterAxisSpacing;
  node.layout.padding = resolved.padding;
  node.layout.primaryAxisAlign = resolved.primaryAxisAlign;
  node.layout.counterAxisAlign = resolved.counterAxisAlign;
  node.layout.origin = resolved.origin;

  if (resolved.reverse) {
    const flow = node.children.filter((c) => !c.layout.absolute).reverse();
    let cursor = 0;
    node.children = node.children.map((child) => (child.layout.absolute ? child : flow[cursor++]));
  }

  node.children = inPaintOrder(node.children, resolved.mode, (child) => state.styles.get(child.id));

  // Tamano de cada hijo respecto al contenedor ya resuelto.
  const inner = contentBox(rect, resolved.padding);
  const parentIsFlex = resolved.origin === 'css-flex';
  for (const child of node.children) {
    if (child.layout.absolute || resolved.mode === 'NONE') {
      child.layout.sizingHorizontal = 'FIXED';
      child.layout.sizingVertical = 'FIXED';
      continue;
    }
    const sizing = resolveSizing({
      childRect: child.rect,
      childStyle: state.styles.get(child.id) ?? style,
      parentContent: inner,
      parentMode: resolved.mode,
      parentIsFlex,
      tolerance: state.options.layoutTolerance,
    });
    child.layout.sizingHorizontal = sizing.horizontal;
    child.layout.sizingVertical = sizing.vertical;
    if (resolved.stretchText && child.kind === 'text') {
      // Un parrafo suelto dentro de un bloque ocupa el ancho del bloque: es lo
      // que hace que al editar el texto en Figma se recoloque como en la web.
      child.layout.sizingHorizontal = 'FILL';
      child.rect = { ...child.rect, x: inner.x, width: inner.width };
    }
    if (child.kind === 'text' && child.text) {
      // El texto puede recalcular su alto sin descolocar nada; el ancho solo
      // si no estamos estirandolo.
      child.text.autoResize = child.layout.sizingHorizontal === 'FILL' ? 'HEIGHT' : 'NONE';
    }
  }

  return collapsePureText(node, state);
}

/**
 * `<p>Hola</p>` no necesita un frame y un texto dentro: si el contenedor no
 * pinta nada y su unico hijo es texto pegado a los bordes, colapsamos ambos en
 * una sola capa de texto. Es la diferencia entre un archivo editable y una
 * cebolla de frames.
 */
function collapsePureText(node: IRNode, state: CaptureState): IRNode {
  if (node.kind !== 'frame' || node.children.length !== 1) return node;
  const child = node.children[0];
  if (child.kind !== 'text' || !child.text) return node;
  if (child.layout.absolute) return node;
  if (node.style.fills.length || node.style.stroke || node.style.effects.length) return node;
  if (node.style.cornerRadius.some((r) => r > 0)) return node;
  if (node.layout.padding.some((p) => p > 1)) return node;
  if (node.style.rotation) return node;

  const merged: IRNode = {
    ...child,
    id: node.id,
    name: node.name === node.tag ? child.name : node.name,
    tag: node.tag,
    rect: node.rect,
    layout: {
      ...node.layout,
      mode: 'NONE',
      padding: [0, 0, 0, 0],
      sizingHorizontal: node.layout.sizingHorizontal,
      sizingVertical: node.layout.sizingVertical,
    },
    style: { ...node.style, opacity: node.style.opacity * child.style.opacity },
    meta: node.meta,
  };
  merged.text = { ...child.text, autoResize: child.text.autoResize };
  state.stats.nodes--;
  return merged;
}

/* ------------------------------------------------------------------ */
/* Entrada publica                                                     */
/* ------------------------------------------------------------------ */

export interface CaptureResult {
  document: IRDocument;
}

export async function captureDocument(
  root: Element,
  partialOptions: Partial<CaptureOptions> = {},
  onPhase?: (phase: string) => void,
): Promise<IRDocument> {
  const started = performance.now();
  const options: CaptureOptions = { ...DEFAULT_CAPTURE_OPTIONS, ...partialOptions };

  // Antes de medir nada: forzar la carga diferida, parar las animaciones y
  // dejar la pagina arriba del todo.
  const prepared = await preparePage(options, onPhase);
  onPhase?.('Measuring…');

  // Desde aqui la pagina esta intervenida —animaciones congeladas y scroll
  // movido—, asi que todo lo que sigue va en un try: si algo revienta a mitad
  // (una imagen que no descarga, un getComputedStyle sobre un nodo que ya no
  // esta) el usuario se quedaba con su pagina sin animaciones hasta recargar.
  try {
    const state: CaptureState = {
      options,
      assets: new AssetCollector({ embedImages: options.embedImages, maxAssetBytes: options.maxAssetBytes }),
      scroll: { x: window.scrollX, y: window.scrollY },
      warnings: [],
      pendingFrames: [],
      fonts: new Map(),
      counter: 0,
      stats: { nodes: 0, texts: 0, images: 0, skipped: 0 },
      styles: new Map(),
      masks: new Map(),
    };

    const isWholePage = root === document.body || root === document.documentElement;
    const ctx: WalkContext = { depth: 0, toLocal: (point) => point, inheritedRotation: 0 };

    let rootNode = buildNode(root, ctx, state);
    if (!rootNode) {
      throw new CodedError('E201');
    }

    if (isWholePage) {
      // El fondo del documento se propaga desde <html>/<body> al canvas.
      const htmlStyle = getComputedStyle(document.documentElement);
      const bodyStyle = getComputedStyle(document.body);
      const pageBackground = parseColor(bodyStyle.backgroundColor) ?? parseColor(htmlStyle.backgroundColor);
      if (pageBackground && pageBackground.a > 0.001 && !rootNode.style.fills.length) {
        rootNode.style.fills = [toSolidPaint(pageBackground)];
      }
      const width = Math.max(
        document.documentElement.clientWidth,
        document.body?.clientWidth ?? 0,
        window.innerWidth,
      );
      const height = Math.max(document.documentElement.scrollHeight, rootNode.rect.height);
      rootNode.rect = { x: 0, y: 0, width, height };
      rootNode.name = document.title || location.hostname;
    } else {
      rootNode.rect = { ...rootNode.rect, x: rootNode.rect.x, y: rootNode.rect.y };
    }
    rootNode.layout.absolute = false;

    onPhase?.('Descargando imagenes…');
    await state.assets.settle();

    // Que un <img src="logo.svg"> sea vectorial no se sabe hasta descargarlo, y
    // para entonces el nodo ya se creo como imagen. Figma no puede pintar un
    // vector dentro de un relleno, asi que aqui se convierte el nodo entero.
    walk(rootNode, (node) => {
      if (!node.assetId || node.kind !== 'image') return;
      const asset = state.assets.assets[node.assetId];
      if (asset?.kind !== 'svg') return;
      node.kind = 'svg';
      node.style.fills = node.style.fills.filter(
        (fill) => !(fill.type === 'IMAGE' && fill.assetId === node.assetId),
      );
    });
    // Un icono enmascarado cuyo dibujo no llego (CORS, red) se queda sin nada
    // que pintar. Se le devuelve el color que tenia: una mancha del tono
    // correcto marca donde iba el icono, un hueco transparente no.
    for (const [assetId, { node, fallback }] of state.masks) {
      const asset = state.assets.assets[assetId];
      if (asset && !asset.error) continue;
      node.kind = 'frame';
      node.assetId = undefined;
      node.style.fills = fallback;
    }
    state.warnings.push(...prepared.warnings, ...state.assets.warnings);

    // Elimina assets que no se pudieron descargar para no inflar el JSON.
    const assets: Record<string, Asset> = {};
    for (const [id, asset] of Object.entries(state.assets.assets)) {
      if (asset.error && !asset.data && !asset.svg) continue;
      if (asset.src) asset.src = redactUrl(asset.src);
      assets[id] = asset;
    }
    redactNode(rootNode);

    return {
      version: IR_VERSION,
      source: {
        url: pageUrl(location.href),
        title: document.title,
        capturedAt: new Date().toISOString(),
        viewport: { width: window.innerWidth, height: window.innerHeight },
        dpr: window.devicePixelRatio,
        selector: isWholePage ? undefined : selectorFor(root),
      },
      options,
      root: rootNode,
      assets,
      fonts: Array.from(state.fonts.values()),
      stats: { ...state.stats, durationMs: Math.round(performance.now() - started) },
      warnings: state.warnings,
    };
  } finally {
    disposeProbe();
    prepared.restore();
  }
}
