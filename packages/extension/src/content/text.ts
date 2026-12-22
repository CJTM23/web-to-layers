/**
 * Extraccion de texto con formato en linea.
 *
 * Un parrafo como `<p>Hola <b>mundo</b> <a href="#">!</a></p>` debe llegar a
 * Figma como UN solo nodo de texto con tres rangos de estilo, no como tres
 * capas sueltas: eso es lo que hace que el resultado sea editable de verdad.
 *
 * El modulo agrupa los hijos en linea contiguos, mide cada grupo con un
 * `Range` real y devuelve `TextSpec` + caja absoluta.
 */

import type { FontRef, Paint, Rect, TextSegment, TextSpec } from '@h2f/ir';
import { parseColor, parseFontFamilies, parseFontWeight, px, toSolidPaint } from './css';

/** Etiquetas que solo aportan formato y nunca generan una capa propia. */
const FORMATTING_TAGS = new Set([
  'b',
  'strong',
  'i',
  'em',
  'u',
  'ins',
  's',
  'del',
  'strike',
  'small',
  'mark',
  'sub',
  'sup',
  'code',
  'kbd',
  'samp',
  'var',
  'abbr',
  'cite',
  'q',
  'time',
  'span',
  'a',
  'label',
  'font',
  'bdi',
  'bdo',
  'wbr',
]);

export interface TextGroup {
  spec: TextSpec;
  rect: Rect;
  /** Nodos DOM que consumio el grupo (para no volver a visitarlos). */
  consumed: Set<ChildNode>;
}

interface ScrollOffset {
  x: number;
  y: number;
}

/* ------------------------------------------------------------------ */
/* Estilo de un run                                                    */
/* ------------------------------------------------------------------ */

function fontRef(style: CSSStyleDeclaration): FontRef {
  const families = parseFontFamilies(style.fontFamily);
  return {
    family: families[0] ?? 'Inter',
    weight: parseFontWeight(style.fontWeight),
    italic: style.fontStyle === 'italic' || style.fontStyle === 'oblique',
  };
}

function textFills(style: CSSStyleDeclaration): Paint[] {
  // `background-clip: text` pinta el texto con el fondo; lo aproximamos con
  // el primer color del degradado para no perder legibilidad.
  const color = parseColor(style.color);
  if (!color) return [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 1 }];
  if (color.a === 0) return [];
  return [toSolidPaint(color)];
}

function decorationOf(style: CSSStyleDeclaration): TextSegment['textDecoration'] {
  const line = style.textDecorationLine || style.textDecoration || '';
  if (line.includes('underline')) return 'UNDERLINE';
  if (line.includes('line-through')) return 'STRIKETHROUGH';
  return 'NONE';
}

function caseOf(style: CSSStyleDeclaration): TextSegment['textCase'] {
  switch (style.textTransform) {
    case 'uppercase':
      return 'UPPER';
    case 'lowercase':
      return 'LOWER';
    case 'capitalize':
      return 'TITLE';
    default:
      return 'ORIGINAL';
  }
}

function lineHeightOf(style: CSSStyleDeclaration): TextSegment['lineHeight'] {
  const raw = style.lineHeight;
  if (!raw || raw === 'normal') return { unit: 'AUTO' };
  const value = px(raw, 0);
  return value > 0 ? { unit: 'PIXELS', value } : { unit: 'AUTO' };
}

function segmentStyle(style: CSSStyleDeclaration, link?: string): Omit<TextSegment, 'start' | 'end'> {
  return {
    font: fontRef(style),
    fontSize: px(style.fontSize, 16),
    fills: textFills(style),
    letterSpacing: style.letterSpacing === 'normal' ? 0 : px(style.letterSpacing, 0),
    lineHeight: lineHeightOf(style),
    textCase: caseOf(style),
    textDecoration: decorationOf(style),
    ...(link ? { link } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Normalizacion de espacios                                           */
/* ------------------------------------------------------------------ */

class CharacterBuilder {
  private chars = '';
  private endsWithSpace = true; // true al inicio para comerse el espacio inicial

  get value(): string {
    return this.chars;
  }

  get length(): number {
    return this.chars.length;
  }

  append(raw: string, whiteSpace: string): void {
    if (!raw) return;
    const preserveAll = whiteSpace === 'pre' || whiteSpace === 'pre-wrap' || whiteSpace === 'break-spaces';
    if (preserveAll) {
      this.chars += raw;
      this.endsWithSpace = /\s$/.test(raw);
      return;
    }
    const text = whiteSpace === 'pre-line' ? raw.replace(/[ \t]+/g, ' ') : raw.replace(/\s+/g, ' ');
    let out = text;
    if (this.endsWithSpace && out.startsWith(' ')) out = out.slice(1);
    if (!out) return;
    this.chars += out;
    this.endsWithSpace = out.endsWith(' ') || out.endsWith('\n');
  }

  newline(): void {
    this.chars += '\n';
    this.endsWithSpace = true;
  }

  trimEnd(): void {
    const trimmed = this.chars.replace(/[ \t]+$/, '');
    this.chars = trimmed;
  }
}

/* ------------------------------------------------------------------ */
/* Clasificacion de hijos                                              */
/* ------------------------------------------------------------------ */

/** Un elemento se funde en el texto del padre en lugar de ser su propia capa. */
export function isInlineFormatting(element: Element): boolean {
  const tag = element.tagName.toLowerCase();
  if (tag === 'br') return true;
  if (!FORMATTING_TAGS.has(tag)) return false;
  const style = getComputedStyle(element);
  if (!['inline', 'inline-block', 'contents'].includes(style.display)) return false;
  if (style.position === 'absolute' || style.position === 'fixed') return false;
  // Si tiene pintura propia (chip, badge, boton en linea) merece una capa.
  const bg = parseColor(style.backgroundColor);
  if (bg && bg.a > 0.01) return false;
  if (style.backgroundImage && style.backgroundImage !== 'none') return false;
  if (style.boxShadow && style.boxShadow !== 'none') return false;
  const borderWidth =
    px(style.borderTopWidth) + px(style.borderRightWidth) + px(style.borderBottomWidth) + px(style.borderLeftWidth);
  if (borderWidth > 0) return false;
  // Contenido no textual dentro: mejor tratarlo como contenedor.
  if (element.querySelector('img, svg, canvas, video, iframe, input, button, select')) return false;
  return true;
}

function isSignificantText(node: Text, style: CSSStyleDeclaration): boolean {
  if (style.whiteSpace.startsWith('pre')) return node.data.length > 0;
  return /\S/.test(node.data);
}

/* ------------------------------------------------------------------ */
/* Recoleccion de grupos                                               */
/* ------------------------------------------------------------------ */

interface Collector {
  builder: CharacterBuilder;
  segments: TextSegment[];
  nodes: ChildNode[];
  consumed: Set<ChildNode>;
}

function pushSegment(collector: Collector, start: number, end: number, style: Omit<TextSegment, 'start' | 'end'>): void {
  if (end <= start) return;
  const previous = collector.segments[collector.segments.length - 1];
  if (previous && previous.end === start && sameStyle(previous, style)) {
    previous.end = end;
    return;
  }
  collector.segments.push({ start, end, ...style });
}

function sameStyle(a: TextSegment, b: Omit<TextSegment, 'start' | 'end'>): boolean {
  return (
    a.font.family === b.font.family &&
    a.font.weight === b.font.weight &&
    a.font.italic === b.font.italic &&
    a.fontSize === b.fontSize &&
    a.letterSpacing === b.letterSpacing &&
    a.textCase === b.textCase &&
    a.textDecoration === b.textDecoration &&
    a.link === b.link &&
    a.lineHeight.unit === b.lineHeight.unit &&
    a.lineHeight.value === b.lineHeight.value &&
    JSON.stringify(a.fills) === JSON.stringify(b.fills)
  );
}

function absorb(node: Node, collector: Collector, style: CSSStyleDeclaration, link: string | undefined): void {
  const runStyle = segmentStyle(style, link);
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = child as Text;
      const start = collector.builder.length;
      collector.builder.append(text.data, style.whiteSpace);
      pushSegment(collector, start, collector.builder.length, runStyle);
      collector.consumed.add(child);
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) {
      collector.consumed.add(child);
      continue;
    }
    const element = child as Element;
    const tag = element.tagName.toLowerCase();
    if (tag === 'br') {
      // El salto de linea tambien necesita estilo: si queda fuera de todo
      // rango, Figma no puede fundir los tramos de antes y de despues.
      const start = collector.builder.length;
      collector.builder.newline();
      pushSegment(collector, start, collector.builder.length, runStyle);
      collector.consumed.add(child);
      continue;
    }
    const childStyle = getComputedStyle(element);
    if (childStyle.display === 'none') {
      collector.consumed.add(child);
      continue;
    }
    const childLink = tag === 'a' ? (element as HTMLAnchorElement).href || link : link;
    absorb(element, collector, childStyle, childLink);
    collector.consumed.add(child);
  }
}

function measure(nodes: ChildNode[], scroll: ScrollOffset): Rect | null {
  if (!nodes.length) return null;
  try {
    // El nodo puede vivir dentro de un iframe: el rango tiene que crearse en
    // SU documento o el navegador lo rechaza.
    const range = (nodes[0].ownerDocument ?? document).createRange();
    range.setStartBefore(nodes[0]);
    range.setEndAfter(nodes[nodes.length - 1]);
    const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 || r.height > 0);
    const box = rects.length
      ? rects.reduce(
          (acc, r) => ({
            left: Math.min(acc.left, r.left),
            top: Math.min(acc.top, r.top),
            right: Math.max(acc.right, r.right),
            bottom: Math.max(acc.bottom, r.bottom),
          }),
          { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
        )
      : (() => {
          const r = range.getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        })();
    range.detach?.();
    if (!Number.isFinite(box.left) || box.right <= box.left) return null;
    return {
      x: box.left + scroll.x,
      y: box.top + scroll.y,
      width: box.right - box.left,
      height: box.bottom - box.top,
    };
  } catch {
    return null;
  }
}

/**
 * Renglones que ocupaba el texto en pantalla. Se cuentan aqui porque despues no
 * se pueden deducir: un enlace de menu de una linea puede vivir en una caja de
 * noventa pixeles de alto.
 */
function countLines(nodes: ChildNode[]): number {
  const boxes: DOMRect[] = [];
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (!/\S/.test((node as Text).data)) return;
      const range = (node.ownerDocument ?? document).createRange();
      range.selectNodeContents(node);
      boxes.push(...Array.from(range.getClientRects()).filter((box) => box.width > 0 && box.height > 0));
      return;
    }
    node.childNodes.forEach(visit);
  };
  nodes.forEach(visit);
  boxes.sort((a, b) => a.top + a.height / 2 - (b.top + b.height / 2));
  let lines = 0;
  let middle = -Infinity;
  for (const box of boxes) {
    const center = box.top + box.height / 2;
    if (center - middle > box.height / 2) {
      lines++;
      middle = center;
    }
  }
  return lines;
}

function alignmentOf(style: CSSStyleDeclaration): TextSpec['textAlignHorizontal'] {
  switch (style.textAlign) {
    case 'center':
    case '-webkit-center':
      return 'CENTER';
    case 'right':
      return 'RIGHT';
    case 'justify':
      return 'JUSTIFIED';
    case 'end':
      return style.direction === 'rtl' ? 'LEFT' : 'RIGHT';
    case 'start':
      return style.direction === 'rtl' ? 'RIGHT' : 'LEFT';
    default:
      return 'LEFT';
  }
}

function verticalAlignmentOf(style: CSSStyleDeclaration): TextSpec['textAlignVertical'] {
  if (style.display === 'flex' || style.display === 'inline-flex') {
    if (style.alignItems === 'center') return 'CENTER';
    if (style.alignItems === 'flex-end' || style.alignItems === 'end') return 'BOTTOM';
  }
  return 'TOP';
}

/**
 * Recorre los hijos de `element` y devuelve un grupo de texto por cada bloque
 * contiguo de contenido en linea. Los hijos que generan su propia capa quedan
 * fuera de `consumed` para que el walker los visite normalmente.
 */
export function collectTextGroups(
  element: Element,
  style: CSSStyleDeclaration,
  scroll: ScrollOffset,
): TextGroup[] {
  const groups: TextGroup[] = [];
  let collector: Collector | null = null;

  const flush = () => {
    if (!collector) return;
    collector.builder.trimEnd();
    const characters = collector.builder.value;
    const current = collector;
    collector = null;
    if (!characters.trim()) return;
    const rect = measure(current.nodes, scroll);
    if (!rect || rect.width < 0.5 || rect.height < 0.5) return;

    const segments = current.segments
      .map((s) => ({ ...s, end: Math.min(s.end, characters.length) }))
      .filter((s) => s.end > s.start);
    if (!segments.length) return;

    const lines = countLines(current.nodes);
    const clamp = parseInt(style.webkitLineClamp || '', 10);
    const ellipsis = style.textOverflow === 'ellipsis';
    const maxLines = Number.isFinite(clamp) && clamp > 0 ? clamp : ellipsis ? 1 : undefined;
    groups.push({
      rect,
      consumed: current.consumed,
      spec: {
        characters,
        segments,
        textAlignHorizontal: alignmentOf(style),
        textAlignVertical: verticalAlignmentOf(style),
        autoResize: 'NONE',
        paragraphSpacing: 0,
        ...(lines ? { lines } : {}),
        ...(maxLines ? { maxLines } : {}),
        ...(ellipsis ? { truncate: true } : {}),
      },
    });
  };

  const ensure = (): Collector => {
    if (!collector) {
      collector = { builder: new CharacterBuilder(), segments: [], nodes: [], consumed: new Set() };
    }
    return collector;
  };

  const baseLink =
    element.tagName.toLowerCase() === 'a' ? (element as HTMLAnchorElement).href || undefined : undefined;

  for (const child of Array.from(element.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = child as Text;
      if (!isSignificantText(text, style)) {
        // Espacio suelto entre bloques: no abre grupo, pero si ya hay uno
        // abierto conserva la separacion entre palabras.
        if (collector) {
          const c: Collector = collector;
          const start = c.builder.length;
          c.builder.append(text.data, style.whiteSpace);
          pushSegment(c, start, c.builder.length, segmentStyle(style, baseLink));
          c.nodes.push(child);
          c.consumed.add(child);
        }
        continue;
      }
      const c = ensure();
      const start = c.builder.length;
      c.builder.append(text.data, style.whiteSpace);
      pushSegment(c, start, c.builder.length, segmentStyle(style, baseLink));
      c.nodes.push(child);
      c.consumed.add(child);
      continue;
    }

    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const el = child as Element;
    const tag = el.tagName.toLowerCase();

    if (tag === 'br') {
      if (collector) {
        const c: Collector = collector;
        const start = c.builder.length;
        c.builder.newline();
        pushSegment(c, start, c.builder.length, segmentStyle(style, baseLink));
        c.nodes.push(child);
        c.consumed.add(child);
      }
      continue;
    }

    if (isInlineFormatting(el)) {
      const childStyle = getComputedStyle(el);
      const c = ensure();
      const before = c.builder.length;
      absorb(el, c, childStyle, tag === 'a' ? (el as HTMLAnchorElement).href || baseLink : baseLink);
      if (c.builder.length > before) {
        c.nodes.push(child);
        c.consumed.add(child);
      }
      continue;
    }

    // Elemento con capa propia: cierra el grupo actual.
    flush();
  }

  flush();
  return groups;
}

/** Siempre el mismo largo: el numero de caracteres tambien es informacion. */
const MASK = '••••••••';

const SECRET_AUTOCOMPLETE = /^(current-password|new-password|one-time-code|cc-(number|csc|exp|exp-month|exp-year))$/;

/**
 * Contrasenas, codigos de un solo uso y datos de tarjeta. Se mira tambien
 * `autocomplete` porque el boton de "mostrar contrasena" convierte el campo en
 * uno de texto normal.
 */
export function isSecretField(element: Element): boolean {
  if ((element as HTMLInputElement).type === 'password') return true;
  const hint = (element.getAttribute('autocomplete') ?? '').toLowerCase();
  return hint.split(/\s+/).some((token) => SECRET_AUTOCOMPLETE.test(token));
}

/**
 * Texto directo de un control de formulario (value / placeholder).
 *
 * La captura se copia, se guarda y se comparte, asi que un dato secreto no
 * puede salir de la pagina: en su lugar va una mascara, que ademas es lo que se
 * veia en pantalla.
 */
export function formControlText(element: Element, style: CSSStyleDeclaration): TextSpec | null {
  const tag = element.tagName.toLowerCase();
  let characters = '';
  if (tag === 'input') {
    const input = element as HTMLInputElement;
    if (input.type === 'checkbox' || input.type === 'radio' || input.type === 'hidden') return null;
    characters = (input.value && isSecretField(input) ? MASK : input.value) || input.placeholder || '';
  } else if (tag === 'textarea') {
    const area = element as HTMLTextAreaElement;
    characters = (area.value && isSecretField(area) ? MASK : area.value) || area.placeholder || '';
  } else if (tag === 'select') {
    const select = element as HTMLSelectElement;
    characters = isSecretField(select) ? MASK : select.selectedOptions[0]?.text ?? '';
  } else {
    return null;
  }
  if (!characters) return null;
  return {
    characters,
    segments: [{ start: 0, end: characters.length, ...segmentStyle(style) }],
    textAlignHorizontal: alignmentOf(style),
    textAlignVertical: 'CENTER',
    autoResize: 'NONE',
    paragraphSpacing: 0,
  };
}

export { segmentStyle };
