/**
 * IR (Intermediate Representation) de Web to Layers.
 *
 * La extension de Chrome produce un `IRDocument` a partir del DOM real y el
 * plugin de Figma lo consume para construir nodos nativos. Todo lo que viaja
 * entre los dos lados esta descrito aqui: si un dato no cabe en este archivo,
 * no llega a Figma.
 *
 * Convenciones:
 *  - Coordenadas: pixeles CSS, absolutas respecto al documento capturado.
 *  - Colores: canales 0..1 (formato Figma), alpha separada cuando aplica.
 *  - Angulos: grados.
 */

export const IR_VERSION = 1 as const;

export * from './errors';
import { CodedError } from './errors';

/** Una captura de otra version puede venir del futuro o del pasado, y no se arreglan igual. */
export function versionError(found: unknown): CodedError {
  const detail = `Capture version ${String(found)}, expected ${IR_VERSION}.`;
  const version = Number(found);
  if (!Number.isFinite(version)) return new CodedError('E401', detail);
  return new CodedError(version > IR_VERSION ? 'E403' : 'E404', detail);
}

/* ------------------------------------------------------------------ */
/* Primitivas                                                          */
/* ------------------------------------------------------------------ */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface RGBA extends RGB {
  a: number;
}

/** [top, right, bottom, left] — igual que en CSS. */
export type Quad = [number, number, number, number];

/* ------------------------------------------------------------------ */
/* Pintura (fills / strokes)                                           */
/* ------------------------------------------------------------------ */

export interface SolidPaint {
  type: 'SOLID';
  color: RGB;
  opacity: number;
}

export interface GradientStop {
  /** 0..1 */
  position: number;
  color: RGBA;
}

export type GradientType =
  | 'GRADIENT_LINEAR'
  | 'GRADIENT_RADIAL'
  | 'GRADIENT_ANGULAR'
  | 'GRADIENT_DIAMOND';

export interface GradientPaint {
  type: GradientType;
  stops: GradientStop[];
  opacity: number;
  /**
   * Angulo CSS del degradado lineal (0deg = hacia arriba, 90deg = hacia la
   * derecha). El plugin lo convierte a `gradientTransform`.
   */
  angle?: number;
  /** Centro normalizado (0..1) para radiales/conicos. */
  center?: [number, number];
  /** Radios normalizados (0..1) para radiales. */
  radius?: [number, number];
  /** `repeating-*-gradient` en CSS: se expande a stops repetidos al capturar. */
  repeating?: boolean;
}

export type PaintScaleMode = 'FILL' | 'FIT' | 'CROP' | 'TILE';

export interface ImagePaint {
  type: 'IMAGE';
  assetId: string;
  scaleMode: PaintScaleMode;
  opacity: number;
  /** Escala del patron cuando `scaleMode === 'TILE'`. */
  scalingFactor?: number;
  /** Rotacion en grados (multiplos de 90 en Figma). */
  rotation?: number;
}

export type Paint = SolidPaint | GradientPaint | ImagePaint;

/* ------------------------------------------------------------------ */
/* Efectos                                                             */
/* ------------------------------------------------------------------ */

export interface ShadowEffect {
  type: 'DROP_SHADOW' | 'INNER_SHADOW';
  color: RGBA;
  offset: { x: number; y: number };
  radius: number;
  spread: number;
}

export interface BlurEffect {
  type: 'LAYER_BLUR' | 'BACKGROUND_BLUR';
  radius: number;
}

export type Effect = ShadowEffect | BlurEffect;

/* ------------------------------------------------------------------ */
/* Bordes                                                              */
/* ------------------------------------------------------------------ */

export interface StrokeSpec {
  paint: Paint;
  /** Grosor por lado [top, right, bottom, left]. */
  weights: Quad;
  align: 'INSIDE' | 'OUTSIDE' | 'CENTER';
  /** Patron de guiones para `dashed` / `dotted`. */
  dash?: number[];
}

/* ------------------------------------------------------------------ */
/* Texto                                                               */
/* ------------------------------------------------------------------ */

export interface FontRef {
  /** Familia CSS tal cual (sin comillas), p.ej. "Inter". */
  family: string;
  /** 100..900 */
  weight: number;
  italic: boolean;
}

export interface LineHeight {
  unit: 'PIXELS' | 'AUTO';
  value?: number;
}

export interface TextSegment {
  /** Indices sobre `TextSpec.characters`. */
  start: number;
  end: number;
  font: FontRef;
  fontSize: number;
  fills: Paint[];
  /** px */
  letterSpacing: number;
  lineHeight: LineHeight;
  textCase: 'ORIGINAL' | 'UPPER' | 'LOWER' | 'TITLE';
  textDecoration: 'NONE' | 'UNDERLINE' | 'STRIKETHROUGH';
  /** href cuando el run viene de un <a>. */
  link?: string;
}

export interface TextSpec {
  characters: string;
  /** Al menos un segmento; varios cuando hay <strong>, <a>, <em>, etc. */
  segments: TextSegment[];
  textAlignHorizontal: 'LEFT' | 'CENTER' | 'RIGHT' | 'JUSTIFIED';
  textAlignVertical: 'TOP' | 'CENTER' | 'BOTTOM';
  autoResize: 'NONE' | 'HEIGHT' | 'WIDTH_AND_HEIGHT';
  paragraphSpacing: number;
  /** Renglones que ocupaba en pantalla. Las capturas antiguas no lo traen. */
  lines?: number;
  /** `-webkit-line-clamp` */
  maxLines?: number;
  /** `text-overflow: ellipsis` con una sola linea. */
  truncate?: boolean;
}

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */

export type LayoutMode = 'NONE' | 'HORIZONTAL' | 'VERTICAL';
export type AxisAlign = 'MIN' | 'CENTER' | 'MAX' | 'SPACE_BETWEEN';
export type CounterAlign = 'MIN' | 'CENTER' | 'MAX' | 'BASELINE';
export type Sizing = 'FIXED' | 'HUG' | 'FILL';
export type ConstraintType = 'MIN' | 'CENTER' | 'MAX' | 'STRETCH' | 'SCALE';

export interface LayoutSpec {
  mode: LayoutMode;
  wrap: boolean;
  itemSpacing: number;
  counterAxisSpacing: number;
  padding: Quad;
  primaryAxisAlign: AxisAlign;
  counterAxisAlign: CounterAlign;
  sizingHorizontal: Sizing;
  sizingVertical: Sizing;
  /** El nodo se posiciona en coordenadas absolutas dentro del padre. */
  absolute: boolean;
  clip: boolean;
  /**
   * El elemento se podia desplazar en el navegador y tenia contenido fuera de
   * su caja: un panel con `overflow: auto`, un `<iframe>`. En Figma no hay
   * scroll, asi que recortar por la caja visible no esconde el contenido — lo
   * borra. Quien importe esto tiene que dejarlo crecer.
   */
  scroll?: boolean;
  constraints: { h: ConstraintType; v: ConstraintType };
  /** De donde salio el auto-layout: util para depurar la conversion. */
  origin: 'css-flex' | 'css-grid' | 'inferred' | 'none';
}

/* ------------------------------------------------------------------ */
/* Nodos                                                               */
/* ------------------------------------------------------------------ */

export interface StyleSpec {
  opacity: number;
  visible: boolean;
  blendMode?: string;
  fills: Paint[];
  stroke?: StrokeSpec;
  /** [tl, tr, br, bl] */
  cornerRadius: Quad;
  effects: Effect[];
  /** Rotacion en grados extraida de `transform`. */
  rotation: number;
}

export interface NodeMeta {
  /** Selector CSS aproximado del elemento original. */
  selector?: string;
  className?: string;
  domId?: string;
  role?: string;
  href?: string;
  /** true para ::before / ::after. */
  pseudo?: '::before' | '::after';
  /** Elemento con `position: sticky` o `fixed` en el momento de capturar. */
  pinned?: boolean;
  /**
   * Hueco de un <iframe> de otro origen, a la espera de que el marco se
   * capture a si mismo. El desplazamiento situa el contenido del marco dentro
   * de este nodo; quien recompone lo suma a las cajas que lleguen.
   */
  frame?: { url: string; offsetX: number; offsetY: number };
}

export type NodeKind = 'frame' | 'text' | 'image' | 'svg';

export interface IRNode {
  id: string;
  name: string;
  /** Tag HTML original en minusculas ("div", "h1", "::before"...). */
  tag: string;
  kind: NodeKind;
  /** Caja absoluta en coordenadas del documento. */
  rect: Rect;
  layout: LayoutSpec;
  style: StyleSpec;
  text?: TextSpec;
  /** Referencia a `IRDocument.assets` para kind image/svg. */
  assetId?: string;
  children: IRNode[];
  meta?: NodeMeta;
}

/* ------------------------------------------------------------------ */
/* Assets                                                              */
/* ------------------------------------------------------------------ */

export interface Asset {
  id: string;
  kind: 'image' | 'svg';
  /** URL original (para depurar o recargar). */
  src?: string;
  mime?: string;
  /** base64 sin prefijo data: (solo kind === 'image'). */
  data?: string;
  /** Markup completo (solo kind === 'svg'). */
  svg?: string;
  width?: number;
  height?: number;
  /** Motivo por el que no se pudo incrustar (canvas tainted, CORS, tamano...). */
  error?: string;
}

/* ------------------------------------------------------------------ */
/* Documento                                                           */
/* ------------------------------------------------------------------ */

export interface CaptureOptions {
  /**
   * Recorrer la pagina hasta el final antes de capturar, para que se rendericen
   * las imagenes y secciones que solo aparecen al desplazarse.
   */
  autoScroll: boolean;
  /** Espera tras cada salto de scroll, en ms. */
  scrollSettleMs: number;
  /** Tope de saltos, para no quedarse atrapado en un scroll infinito. */
  maxScrollSteps: number;
  /** Congelar animaciones y transiciones mientras se captura. */
  freezeAnimations: boolean;
  /** Inferir auto-layout a partir de la geometria de bloques no-flex. */
  inferAutoLayout: boolean;
  /** Tolerancia en px para considerar uniformes gaps y alineaciones. */
  layoutTolerance: number;
  /** Incrustar imagenes como base64. */
  embedImages: boolean;
  /** Tamano maximo por asset en bytes (se omite si lo supera). */
  maxAssetBytes: number;
  /** Capturar ::before / ::after con pintura o contenido visible. */
  capturePseudo: boolean;
  /** Profundidad maxima del arbol (0 = sin limite). */
  maxDepth: number;
  /** Ignorar elementos mas pequenos que esto en ambos ejes. */
  minSize: number;
  /** Selectores a excluir por completo. */
  ignoreSelectors: string[];
}

export const DEFAULT_CAPTURE_OPTIONS: CaptureOptions = {
  autoScroll: true,
  scrollSettleMs: 250,
  maxScrollSteps: 60,
  freezeAnimations: true,
  inferAutoLayout: true,
  layoutTolerance: 4,
  embedImages: true,
  maxAssetBytes: 4 * 1024 * 1024,
  capturePseudo: true,
  maxDepth: 0,
  minSize: 1,
  ignoreSelectors: [],
};

export interface IRDocument {
  version: typeof IR_VERSION;
  source: {
    url: string;
    title: string;
    capturedAt: string;
    viewport: { width: number; height: number };
    dpr: number;
    /** Selector del elemento raiz cuando se capturo una seleccion. */
    selector?: string;
  };
  options: CaptureOptions;
  root: IRNode;
  assets: Record<string, Asset>;
  /** Fuentes usadas, para precargarlas en Figma antes de crear texto. */
  fonts: FontRef[];
  stats: {
    nodes: number;
    texts: number;
    images: number;
    skipped: number;
    durationMs: number;
  };
  /** Avisos no fatales generados durante la captura. */
  warnings: string[];
}

/* ------------------------------------------------------------------ */
/* Opciones de importacion (lado Figma)                                */
/* ------------------------------------------------------------------ */

export interface ImportOptions {
  /** Importar solo lo que cae dentro del viewport capturado. */
  clipToViewport: boolean;
  /** Detectar subarboles repetidos y crear componentes + instancias. */
  createComponents: boolean;
  /** Minimo de repeticiones para considerar un subarbol como componente. */
  componentMinRepeats: number;
  /** Minimo de nodos del subarbol para considerarlo componente. */
  componentMinNodes: number;
  /** Crear estilos de color y de texto locales. */
  createStyles: boolean;
  /** Minimo de usos para promover un color/tipografia a estilo. */
  styleMinUses: number;
  /** Respetar auto-layout del IR (si no, todo absoluto). */
  useAutoLayout: boolean;
  /** Importar imagenes incrustadas. */
  importImages: boolean;
  /** Conservar los enlaces de la pagina como hipervinculos del texto. */
  importLinks: boolean;
  /** Fuente de reemplazo cuando la familia original no existe en Figma. */
  fallbackFont: string;
  /** Prefijo para nombrar las capas. */
  namePrefix: string;
}

export const DEFAULT_IMPORT_OPTIONS: ImportOptions = {
  clipToViewport: false,
  createComponents: true,
  componentMinRepeats: 2,
  componentMinNodes: 3,
  createStyles: true,
  styleMinUses: 3,
  useAutoLayout: true,
  importImages: true,
  importLinks: true,
  fallbackFont: 'Inter',
  namePrefix: '',
};

/* ------------------------------------------------------------------ */
/* Utilidades compartidas                                              */
/* ------------------------------------------------------------------ */

export function isGradient(p: Paint): p is GradientPaint {
  return p.type.startsWith('GRADIENT_');
}

export function isSolid(p: Paint): p is SolidPaint {
  return p.type === 'SOLID';
}

export function isImage(p: Paint): p is ImagePaint {
  return p.type === 'IMAGE';
}

export function walk(node: IRNode, fn: (n: IRNode, depth: number, parent?: IRNode) => void): void {
  const stack: Array<{ n: IRNode; d: number; p?: IRNode }> = [{ n: node, d: 0 }];
  while (stack.length) {
    const { n, d, p } = stack.pop()!;
    fn(n, d, p);
    for (let i = n.children.length - 1; i >= 0; i--) {
      stack.push({ n: n.children[i], d: d + 1, p: n });
    }
  }
}

export function countNodes(node: IRNode): number {
  let total = 0;
  walk(node, () => total++);
  return total;
}

export function rgbToHex(c: RGB): string {
  const to = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${to(c.r)}${to(c.g)}${to(c.b)}`;
}

/** Valida la forma minima de un documento antes de procesarlo. */
export function validateDocument(doc: unknown): asserts doc is IRDocument {
  if (!doc || typeof doc !== 'object') throw new CodedError('E402', 'The document is not a JSON object.');
  const d = doc as Partial<IRDocument>;
  if (d.version !== IR_VERSION) {
    throw versionError(d.version);
  }
  if (!d.root || typeof d.root !== 'object') throw new CodedError('E402', 'The root node is missing.');
  if (!d.assets || typeof d.assets !== 'object') throw new CodedError('E402', 'The asset map is missing.');
}
