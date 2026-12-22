/**
 * Traduccion de layout CSS -> auto-layout de Figma.
 *
 * Dos caminos:
 *   1. El elemento es `display: flex` -> mapeo directo (direccion, gap,
 *      justify/align, wrap).
 *   2. No lo es -> inferencia geometrica: si los hijos forman una columna o
 *      una fila limpia con separaciones uniformes, se convierte igualmente a
 *      auto-layout. Si la geometria no es consistente se deja en absoluto,
 *      que es preferible a un auto-layout que descoloca el diseno.
 */

import type { AxisAlign, CounterAlign, LayoutMode, Quad, Rect, Sizing } from '@h2f/ir';
import { px } from './css';

export interface LayoutChild {
  rect: Rect;
  style: CSSStyleDeclaration;
  absolute: boolean;
  /** Los nodos de texto se miden por su caja de linea, no por su contenido. */
  isText?: boolean;
  textAlign?: 'LEFT' | 'CENTER' | 'RIGHT' | 'JUSTIFIED';
}

export interface ResolvedLayout {
  mode: LayoutMode;
  wrap: boolean;
  itemSpacing: number;
  counterAxisSpacing: number;
  padding: Quad;
  primaryAxisAlign: AxisAlign;
  counterAxisAlign: CounterAlign;
  origin: 'css-flex' | 'css-grid' | 'inferred' | 'none';
  /** El orden visual esta invertido respecto al DOM (row-reverse, etc.). */
  reverse: boolean;
  /** El unico hijo es un parrafo y debe ocupar todo el ancho disponible. */
  stretchText: boolean;
}

export interface LayoutInput {
  rect: Rect;
  style: CSSStyleDeclaration;
  children: LayoutChild[];
  tolerance: number;
  infer: boolean;
}

const NO_LAYOUT: ResolvedLayout = {
  mode: 'NONE',
  wrap: false,
  itemSpacing: 0,
  counterAxisSpacing: 0,
  padding: [0, 0, 0, 0],
  primaryAxisAlign: 'MIN',
  counterAxisAlign: 'MIN',
  origin: 'none',
  reverse: false,
  stretchText: false,
};

/** Padding CSS + grosor de borde (en Figma el stroke no ocupa espacio). */
export function paddingWithBorders(style: CSSStyleDeclaration): Quad {
  return [
    px(style.paddingTop) + px(style.borderTopWidth),
    px(style.paddingRight) + px(style.borderRightWidth),
    px(style.paddingBottom) + px(style.borderBottomWidth),
    px(style.paddingLeft) + px(style.borderLeftWidth),
  ];
}

export function contentBox(rect: Rect, padding: Quad): Rect {
  return {
    x: rect.x + padding[3],
    y: rect.y + padding[0],
    width: Math.max(0, rect.width - padding[1] - padding[3]),
    height: Math.max(0, rect.height - padding[0] - padding[2]),
  };
}

function gapValue(raw: string): number {
  return raw === 'normal' || !raw ? 0 : px(raw, 0);
}

function primaryFromJustify(value: string): AxisAlign {
  switch (value) {
    case 'center':
      return 'CENTER';
    case 'flex-end':
    case 'end':
    case 'right':
      return 'MAX';
    case 'space-between':
    case 'space-around':
    case 'space-evenly':
      return 'SPACE_BETWEEN';
    default:
      return 'MIN';
  }
}

function counterFromAlign(value: string): CounterAlign {
  switch (value) {
    case 'center':
      return 'CENTER';
    case 'flex-end':
    case 'end':
      return 'MAX';
    case 'baseline':
    case 'first baseline':
      return 'BASELINE';
    default:
      return 'MIN';
  }
}

/* ------------------------------------------------------------------ */
/* Flexbox                                                             */
/* ------------------------------------------------------------------ */

function fromFlex(input: LayoutInput): ResolvedLayout {
  const { style } = input;
  const direction = style.flexDirection || 'row';
  const horizontal = direction.startsWith('row');
  const reverse = direction.endsWith('reverse');
  const wrap = (style.flexWrap || 'nowrap').startsWith('wrap');

  let itemSpacing = gapValue(horizontal ? style.columnGap : style.rowGap);
  const counterAxisSpacing = gapValue(horizontal ? style.rowGap : style.columnGap);
  const primaryAxisAlign = primaryFromJustify(style.justifyContent);

  const flow = input.children.filter((c) => !c.absolute);
  // Sin `gap` explicito los margenes de los hijos siguen produciendo huecos
  // reales; los recuperamos midiendo si son uniformes. Con `space-between` el
  // hueco lo reparte Figma, y medirlo daria un numero enorme y sin sentido.
  if (itemSpacing === 0 && flow.length > 1 && primaryAxisAlign !== 'SPACE_BETWEEN') {
    const measured = measureGap(flow, horizontal, input.tolerance, reverse);
    if (measured !== null) itemSpacing = measured;
  }

  return {
    mode: horizontal ? 'HORIZONTAL' : 'VERTICAL',
    wrap,
    itemSpacing,
    counterAxisSpacing,
    padding: paddingWithBorders(style),
    primaryAxisAlign,
    counterAxisAlign: counterFromAlign(style.alignItems),
    origin: 'css-flex',
    reverse,
    stretchText: false,
  };
}

/**
 * Separacion entre hermanos consecutivos.
 *
 * Si todas coinciden, el auto-layout es exacto. Si difieren poco se usa la
 * mediana: el diseno se mueve unos pocos pixeles, pero a cambio el contenedor
 * queda editable y el contenido se recoloca solo cuando alguien cambia un
 * texto — que es justo lo que evita que las cosas se monten unas sobre otras.
 * Si difieren mucho, no hay auto-layout honesto posible y se devuelve null.
 */
function measureGap(children: LayoutChild[], horizontal: boolean, tolerance: number, reverse: boolean): number | null {
  const ordered = [...children].sort((a, b) =>
    horizontal ? a.rect.x - b.rect.x : a.rect.y - b.rect.y,
  );
  const gaps: number[] = [];
  for (let i = 1; i < ordered.length; i++) {
    const previous = ordered[i - 1].rect;
    const current = ordered[i].rect;
    gaps.push(
      horizontal ? current.x - (previous.x + previous.width) : current.y - (previous.y + previous.height),
    );
  }
  if (!gaps.length) return reverse ? 0 : null;
  const min = Math.min(...gaps);
  const max = Math.max(...gaps);
  if (max - min <= tolerance) return Math.max(0, Math.round((min + max) / 2));

  if (max - min <= tolerance * 3 && min >= -tolerance) {
    const sorted = [...gaps].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    return Math.max(0, Math.round(median));
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Inferencia geometrica                                               */
/* ------------------------------------------------------------------ */

function isStack(children: LayoutChild[], horizontal: boolean, tolerance: number): boolean {
  for (let i = 1; i < children.length; i++) {
    const previous = children[i - 1].rect;
    const current = children[i].rect;
    const gap = horizontal
      ? current.x - (previous.x + previous.width)
      : current.y - (previous.y + previous.height);
    if (gap < -tolerance) return false;
  }
  return true;
}

function inferred(input: LayoutInput): ResolvedLayout {
  const flow = input.children.filter((c) => !c.absolute);
  if (!flow.length) return { ...NO_LAYOUT };

  const cssPadding = paddingWithBorders(input.style);

  if (flow.length === 1) {
    // Un solo hijo: el padding real explica la posicion sin ambiguedad.
    const child = flow[0];
    let padding = geometricPadding(input.rect, [child.rect]);
    let stretchText = false;

    if (child.isText) {
      // La caja medida de un texto termina donde termina la ultima palabra,
      // asi que el hueco sobrante a la derecha no es padding: es espacio
      // disponible. Si el margen medido coincide con el padding declarado en
      // CSS, ese es el dato bueno, y ademas permite fundir marco y texto en
      // una sola capa.
      const matchesCss =
        Math.abs(padding[0] - cssPadding[0]) <= input.tolerance &&
        Math.abs(padding[2] - cssPadding[2]) <= input.tolerance &&
        Math.abs(padding[3] - cssPadding[3]) <= input.tolerance;
      if (matchesCss) {
        padding = [...cssPadding] as Quad;
        stretchText = true;
      }
    }

    return {
      mode: 'VERTICAL',
      wrap: false,
      itemSpacing: 0,
      counterAxisSpacing: 0,
      padding,
      primaryAxisAlign: 'MIN',
      counterAxisAlign: 'MIN',
      origin: 'inferred',
      reverse: false,
      stretchText,
    };
  }

  const tolerance = input.tolerance;
  const vertical = isStack(flow, false, tolerance);
  const horizontal = isStack(flow, true, tolerance);
  // Cuando ambas caben (una sola fila de un elemento por linea) preferimos
  // vertical, que es como fluye el HTML por defecto.
  const mode: LayoutMode = vertical ? 'VERTICAL' : horizontal ? 'HORIZONTAL' : 'NONE';
  if (mode === 'NONE') return { ...NO_LAYOUT };

  const isHorizontal = mode === 'HORIZONTAL';
  const gap = measureGap(flow, isHorizontal, tolerance, false);
  if (gap === null) return { ...NO_LAYOUT };

  const alignment = counterAlignment(input.rect, cssPadding, flow, isHorizontal, tolerance);
  if (!alignment) return { ...NO_LAYOUT };

  const padding = geometricPadding(input.rect, flow.map((c) => c.rect));
  if (alignment === 'CENTER') {
    // Con alineacion centrada el padding lateral debe ser simetrico.
    if (isHorizontal) {
      const value = Math.min(padding[0], padding[2]);
      padding[0] = value;
      padding[2] = value;
    } else {
      const value = Math.min(padding[1], padding[3]);
      padding[1] = value;
      padding[3] = value;
    }
  }

  return {
    mode,
    wrap: false,
    itemSpacing: gap,
    counterAxisSpacing: 0,
    padding,
    primaryAxisAlign: 'MIN',
    counterAxisAlign: alignment,
    origin: 'inferred',
    reverse: false,
    stretchText: false,
  };
}

function geometricPadding(parent: Rect, children: Rect[]): Quad {
  let top = Infinity;
  let left = Infinity;
  let right = Infinity;
  let bottom = Infinity;
  for (const child of children) {
    top = Math.min(top, child.y - parent.y);
    left = Math.min(left, child.x - parent.x);
    right = Math.min(right, parent.x + parent.width - (child.x + child.width));
    bottom = Math.min(bottom, parent.y + parent.height - (child.y + child.height));
  }
  const clean = (n: number) => Math.max(0, Math.round(Number.isFinite(n) ? n : 0));
  return [clean(top), clean(right), clean(bottom), clean(left)];
}

/**
 * Determina la alineacion en el eje transversal. Devuelve null si los hijos
 * no comparten ninguna alineacion clara (en ese caso el auto-layout mentiria).
 */
function counterAlignment(
  parent: Rect,
  padding: Quad,
  children: LayoutChild[],
  horizontal: boolean,
  tolerance: number,
): CounterAlign | null {
  const starts: number[] = [];
  const ends: number[] = [];
  const centers: number[] = [];
  const parentStart = horizontal ? parent.y : parent.x;
  const parentSize = horizontal ? parent.height : parent.width;
  const padStart = horizontal ? padding[0] : padding[3];
  const padEnd = horizontal ? padding[2] : padding[1];

  for (const child of children) {
    const start = (horizontal ? child.rect.y : child.rect.x) - parentStart;
    const size = horizontal ? child.rect.height : child.rect.width;
    starts.push(start);
    ends.push(parentSize - (start + size));
    centers.push(start + size / 2 - parentSize / 2);
  }

  const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
  const fills = children.every(
    (c) =>
      Math.abs((horizontal ? c.rect.height : c.rect.width) - (parentSize - padStart - padEnd)) <= tolerance,
  );
  if (fills) return 'MIN';
  if (spread(starts) <= tolerance) return 'MIN';
  if (spread(centers) <= tolerance) return 'CENTER';
  if (spread(ends) <= tolerance) return 'MAX';
  return null;
}

/* ------------------------------------------------------------------ */
/* Entrada publica                                                     */
/* ------------------------------------------------------------------ */

/** Donde pondria Figma a cada hijo con ese auto-layout, frente a donde estaba. */
function misplacement(input: LayoutInput, layout: ResolvedLayout): number {
  const horizontal = layout.mode === 'HORIZONTAL';
  const [top, right, bottom, left] = layout.padding.map((value) => Math.max(0, value));
  const from = horizontal ? { main: left, cross: top } : { main: top, cross: left };
  const room = horizontal
    ? { main: input.rect.width - left - right, cross: input.rect.height - top - bottom }
    : { main: input.rect.height - top - bottom, cross: input.rect.width - left - right };
  const items = input.children
    .filter((child) => !child.absolute)
    .map(({ rect }) => {
      const x = rect.x - input.rect.x;
      const y = rect.y - input.rect.y;
      return horizontal
        ? { main: x, cross: y, length: rect.width, depth: rect.height }
        : { main: y, cross: x, length: rect.height, depth: rect.width };
    });

  const wraps = layout.wrap && horizontal;
  if (!wraps) items.sort((a, b) => a.main - b.main);
  const gap = Math.max(0, layout.itemSpacing);
  const rows: Array<typeof items> = [];
  let used = 0;
  for (const item of items) {
    const row = rows[rows.length - 1];
    if (!row || (wraps && used + gap + item.length > room.main + 0.01)) {
      rows.push([item]);
      used = item.length;
    } else {
      row.push(item);
      used += gap + item.length;
    }
  }

  const share = { MIN: 0, CENTER: 0.5, MAX: 1, SPACE_BETWEEN: 0, BASELINE: 0 };
  let worst = 0;
  let cross = from.cross;
  for (const row of rows) {
    const length = row.reduce((sum, item) => sum + item.length, 0);
    const spread = layout.primaryAxisAlign === 'SPACE_BETWEEN' && row.length > 1;
    const space = spread ? Math.max(0, (room.main - length) / (row.length - 1)) : gap;
    const depth = rows.length > 1 ? Math.max(...row.map((item) => item.depth)) : room.cross;
    let main =
      from.main + (room.main - length - space * (row.length - 1)) * share[layout.primaryAxisAlign];
    for (const item of row) {
      worst = Math.max(worst, Math.abs(main - item.main));
      if (layout.counterAxisAlign !== 'BASELINE') {
        worst = Math.max(worst, Math.abs(cross + (depth - item.depth) * share[layout.counterAxisAlign] - item.cross));
      }
      main += item.length + space;
    }
    cross += depth + Math.max(0, layout.counterAxisSpacing);
  }
  return worst;
}

/**
 * Comprueba que el auto-layout deja las cosas donde estaban.
 *
 * El CSS tiene formas de colocar que no pasan por `justify` ni `align`, como un
 * `margin: 0 auto`. Se busca una combinacion que de el mismo resultado, y si no
 * la hay se renuncia: mas vale posicion fija que un bloque centrado que
 * aparece a la izquierda.
 */
function verified(input: LayoutInput, layout: ResolvedLayout): ResolvedLayout {
  if (layout.mode === 'NONE' || layout.stretchText) return layout;
  const flow = input.children.filter((child) => !child.absolute);
  if (!flow.length) return layout;
  const error = misplacement(input, layout);
  if (error <= input.tolerance) return layout;

  const measured = measureGap(flow, layout.mode === 'HORIZONTAL', input.tolerance, false);
  const css = paddingWithBorders(input.style);
  for (const padding of [css, geometricPadding(input.rect, flow.map((child) => child.rect))]) {
    for (const primaryAxisAlign of ['MIN', 'CENTER', 'MAX', 'SPACE_BETWEEN'] as const) {
      if (primaryAxisAlign === 'SPACE_BETWEEN' && flow.length < 2) continue;
      for (const counterAxisAlign of ['MIN', 'CENTER', 'MAX'] as const) {
        const candidate: ResolvedLayout = {
          ...layout,
          padding,
          primaryAxisAlign,
          counterAxisAlign,
          itemSpacing: primaryAxisAlign === 'SPACE_BETWEEN' ? 0 : (measured ?? layout.itemSpacing),
        };
        if (misplacement(input, candidate) <= input.tolerance) return candidate;
      }
    }
  }
  // Unos pocos pixeles se aceptan a cambio de que siga siendo editable.
  if (error <= input.tolerance * 2) return layout;
  return { ...NO_LAYOUT, reverse: layout.reverse };
}

export function resolveLayout(input: LayoutInput): ResolvedLayout {
  return verified(input, declaredLayout(input));
}

function declaredLayout(input: LayoutInput): ResolvedLayout {
  const display = input.style.display;
  const flow = input.children.filter((c) => !c.absolute);

  if (display === 'flex' || display === 'inline-flex') {
    return fromFlex(input);
  }

  if (!flow.length) {
    return {
      ...NO_LAYOUT,
      padding: paddingWithBorders(input.style),
      mode: 'NONE',
    };
  }

  if (!input.infer) return { ...NO_LAYOUT };

  const result = inferred(input);
  if (result.mode !== 'NONE' && (display === 'grid' || display === 'inline-grid')) {
    return { ...result, origin: 'css-grid' };
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* Dimensionado de hijos                                               */
/* ------------------------------------------------------------------ */

export interface SizingInput {
  childRect: Rect;
  childStyle: CSSStyleDeclaration;
  parentContent: Rect;
  parentMode: LayoutMode;
  parentIsFlex: boolean;
  tolerance: number;
}

/**
 * FILL cuando el hijo ocupa todo el eje disponible (o tiene flex-grow),
 * FIXED en el resto. HUG lo decide el que construye el nodo, porque depende
 * de si el contenido puede recalcularse sin mover nada.
 */
export function resolveSizing(input: SizingInput): { horizontal: Sizing; vertical: Sizing } {
  const { childRect, childStyle, parentContent, parentMode, tolerance } = input;
  const grow = parseFloat(childStyle.flexGrow || '0') || 0;
  const alignSelf = childStyle.alignSelf;
  const stretches = alignSelf === 'stretch' || alignSelf === 'auto';

  let horizontal: Sizing = 'FIXED';
  let vertical: Sizing = 'FIXED';

  const fillsWidth = Math.abs(childRect.width - parentContent.width) <= tolerance;
  const fillsHeight = Math.abs(childRect.height - parentContent.height) <= tolerance;

  if (parentMode === 'HORIZONTAL') {
    if (input.parentIsFlex && grow > 0) horizontal = 'FILL';
    if (fillsHeight && (!input.parentIsFlex || stretches)) vertical = 'FILL';
  } else if (parentMode === 'VERTICAL') {
    if (input.parentIsFlex && grow > 0) vertical = 'FILL';
    if (fillsWidth && (!input.parentIsFlex || stretches)) horizontal = 'FILL';
  }

  return { horizontal, vertical };
}

/** Constraints para hijos absolutos, derivadas de las propiedades CSS. */
export function resolveConstraints(style: CSSStyleDeclaration): {
  h: 'MIN' | 'CENTER' | 'MAX' | 'STRETCH' | 'SCALE';
  v: 'MIN' | 'CENTER' | 'MAX' | 'STRETCH' | 'SCALE';
} {
  const has = (value: string) => value !== 'auto' && value !== '';
  const left = has(style.left);
  const right = has(style.right);
  const top = has(style.top);
  const bottom = has(style.bottom);
  return {
    h: left && right ? 'STRETCH' : right ? 'MAX' : 'MIN',
    v: top && bottom ? 'STRETCH' : bottom ? 'MAX' : 'MIN',
  };
}
