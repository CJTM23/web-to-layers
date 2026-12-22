/**
 * Parsers de valores CSS calculados -> primitivas del IR.
 *
 * Todo lo que entra aqui viene de `getComputedStyle`, es decir, valores ya
 * resueltos por el navegador (colores en rgb()/rgba(), longitudes en px,
 * transform como matrix()). Aun asi cada parser tolera entradas raras y
 * devuelve `null` en lugar de lanzar: una pagina rota no debe abortar la
 * captura entera.
 */

import type {
  Effect,
  GradientPaint,
  GradientStop,
  Paint,
  Quad,
  RGBA,
  ShadowEffect,
} from '@h2f/ir';

/* ------------------------------------------------------------------ */
/* Tokenizado                                                          */
/* ------------------------------------------------------------------ */

/** Divide por separador respetando parentesis y comillas. */
export function splitTopLevel(input: string, separator = ','): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      current += ch;
      if (ch === quote && input[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === separator && depth === 0) {
      out.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/** Separa por espacios de nivel superior (respeta parentesis). */
export function splitWords(input: string): string[] {
  return splitTopLevel(input, ' ').filter(Boolean);
}

/** Extrae `nombre` y argumentos de `nombre(arg1, arg2)`. */
export function parseFunction(input: string): { name: string; args: string[] } | null {
  const match = /^([a-zA-Z-]+)\((.*)\)$/s.exec(input.trim());
  if (!match) return null;
  return { name: match[1].toLowerCase(), args: splitTopLevel(match[2]) };
}

/* ------------------------------------------------------------------ */
/* Colores                                                             */
/* ------------------------------------------------------------------ */

export const TRANSPARENT: RGBA = { r: 0, g: 0, b: 0, a: 0 };

let colorProbe: HTMLElement | null = null;

/** Resuelve colores exoticos (oklch, color-mix, named) via el motor CSS. */
function resolveWithProbe(value: string): string | null {
  try {
    if (!colorProbe) {
      colorProbe = document.createElement('span');
      colorProbe.style.display = 'none';
      colorProbe.setAttribute('data-h2f-probe', '');
      document.documentElement.appendChild(colorProbe);
    }
    colorProbe.style.color = '';
    colorProbe.style.color = value;
    if (!colorProbe.style.color) return null;
    return getComputedStyle(colorProbe).color || null;
  } catch {
    return null;
  }
}

export function disposeProbe(): void {
  colorProbe?.remove();
  colorProbe = null;
}

function clamp01(n: number): number {
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

function channel(token: string): number {
  const t = token.trim();
  if (t.endsWith('%')) return clamp01(parseFloat(t) / 100);
  return clamp01(parseFloat(t) / 255);
}

function alphaChannel(token: string | undefined): number {
  if (token === undefined) return 1;
  const t = token.trim();
  if (t === 'none') return 1;
  if (t.endsWith('%')) return clamp01(parseFloat(t) / 100);
  const n = parseFloat(t);
  return Number.isFinite(n) ? clamp01(n) : 1;
}

/**
 * Parsea cualquier color CSS a RGBA con canales 0..1.
 * Devuelve null si el valor no es un color.
 */
export function parseColor(input: string | null | undefined, depth = 0): RGBA | null {
  if (!input) return null;
  const value = input.trim();
  if (!value) return null;
  if (value === 'transparent') return { ...TRANSPARENT };
  if (value === 'none' || value === 'currentcolor' || value === 'currentColor') return null;

  if (value[0] === '#') {
    const hex = value.slice(1);
    const expand = (h: string) => parseInt(h.length === 1 ? h + h : h, 16) / 255;
    if (hex.length === 3 || hex.length === 4) {
      return {
        r: expand(hex[0]),
        g: expand(hex[1]),
        b: expand(hex[2]),
        a: hex.length === 4 ? expand(hex[3]) : 1,
      };
    }
    if (hex.length === 6 || hex.length === 8) {
      return {
        r: parseInt(hex.slice(0, 2), 16) / 255,
        g: parseInt(hex.slice(2, 4), 16) / 255,
        b: parseInt(hex.slice(4, 6), 16) / 255,
        a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
      };
    }
    return null;
  }

  const fn = parseFunction(value);
  if (fn && (fn.name === 'rgb' || fn.name === 'rgba')) {
    // Soporta tanto "rgb(1, 2, 3)" como la sintaxis moderna "rgb(1 2 3 / 50%)".
    let parts = fn.args;
    if (parts.length === 1) {
      const [rgbPart, alphaPart] = parts[0].split('/');
      parts = splitWords(rgbPart);
      if (alphaPart !== undefined) parts.push(alphaPart);
    } else if (parts.length >= 3 && parts[2].includes('/')) {
      const [b, alphaPart] = parts[2].split('/');
      parts = [parts[0], parts[1], b, alphaPart];
    }
    if (parts.length >= 3) {
      return {
        r: channel(parts[0]),
        g: channel(parts[1]),
        b: channel(parts[2]),
        a: alphaChannel(parts[3]),
      };
    }
  }

  // hsl/oklch/lab/color()/named: dejamos que el navegador lo convierta.
  if (depth === 0) {
    const resolved = resolveWithProbe(value);
    if (resolved && resolved !== value) return parseColor(resolved, 1);
  }
  return null;
}

export function toSolidPaint(color: RGBA): Paint {
  return { type: 'SOLID', color: { r: color.r, g: color.g, b: color.b }, opacity: color.a };
}

/* ------------------------------------------------------------------ */
/* Longitudes                                                          */
/* ------------------------------------------------------------------ */

export function px(value: string | null | undefined, fallback = 0): number {
  if (!value) return fallback;
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
}

/** Resuelve una longitud CSS a px sabiendo el tamano de referencia. */
export function lengthToPx(token: string, reference: number): number | null {
  const t = token.trim();
  if (!t) return null;
  if (t.endsWith('%')) return (parseFloat(t) / 100) * reference;
  const n = parseFloat(t);
  if (!Number.isFinite(n)) return null;
  return n;
}

export function angleToDeg(token: string): number | null {
  const t = token.trim();
  const n = parseFloat(t);
  if (!Number.isFinite(n)) return null;
  if (t.endsWith('turn')) return n * 360;
  if (t.endsWith('rad')) return (n * 180) / Math.PI;
  if (t.endsWith('grad')) return n * 0.9;
  return n; // deg o sin unidad
}

/* ------------------------------------------------------------------ */
/* Degradados                                                          */
/* ------------------------------------------------------------------ */

interface Box {
  width: number;
  height: number;
}

/** Longitud de la linea del degradado CSS para un angulo dado. */
export function gradientLineLength(angleDeg: number, box: Box): number {
  const rad = (angleDeg * Math.PI) / 180;
  return Math.abs(box.width * Math.sin(rad)) + Math.abs(box.height * Math.cos(rad));
}

function keywordAngle(words: string[]): number | null {
  // "to right", "to bottom left", ...
  if (words[0] !== 'to') return null;
  const set = new Set(words.slice(1));
  const has = (w: string) => set.has(w);
  if (set.size === 1) {
    if (has('top')) return 0;
    if (has('right')) return 90;
    if (has('bottom')) return 180;
    if (has('left')) return 270;
  }
  if (has('top') && has('right')) return 45;
  if (has('bottom') && has('right')) return 135;
  if (has('bottom') && has('left')) return 225;
  if (has('top') && has('left')) return 315;
  return null;
}

interface RawStop {
  color: RGBA;
  position: number | null;
}

function parseStops(parts: string[], lineLength: number): GradientStop[] {
  const raw: RawStop[] = [];

  for (const part of parts) {
    const words = splitWords(part);
    if (!words.length) continue;
    // El color puede ocupar varias "palabras" solo si es una funcion; como
    // splitWords respeta parentesis, siempre es words[0].
    const color = parseColor(words[0]);
    if (!color) {
      // Podria ser un "color hint" (una sola posicion): lo ignoramos, Figma
      // no tiene equivalente y la interpolacion lineal es una aproximacion.
      continue;
    }
    if (words.length === 1) {
      raw.push({ color, position: null });
      continue;
    }
    // Una o dos posiciones (sintaxis de doble posicion).
    for (let i = 1; i < words.length && i <= 2; i++) {
      const token = words[i];
      const pos = token.endsWith('%')
        ? parseFloat(token) / 100
        : lineLength > 0
          ? (lengthToPx(token, lineLength) ?? 0) / lineLength
          : 0;
      raw.push({ color, position: Number.isFinite(pos) ? pos : null });
    }
  }

  if (!raw.length) return [];

  // Rellena posiciones ausentes segun las reglas de CSS.
  if (raw[0].position === null) raw[0].position = 0;
  if (raw[raw.length - 1].position === null) raw[raw.length - 1].position = 1;
  let lastKnown = 0;
  for (let i = 1; i < raw.length; i++) {
    if (raw[i].position !== null) {
      const gapCount = i - lastKnown;
      if (gapCount > 1) {
        const start = raw[lastKnown].position!;
        const end = raw[i].position!;
        for (let j = lastKnown + 1; j < i; j++) {
          raw[j].position = start + ((end - start) * (j - lastKnown)) / gapCount;
        }
      }
      lastKnown = i;
    }
  }

  // Monotonia: CSS obliga a que las posiciones nunca decrezcan.
  let max = 0;
  return raw.map((stop) => {
    const position = clamp01(Math.max(max, stop.position ?? 0));
    max = position;
    return { position, color: stop.color };
  });
}

function parseCenter(config: string, box: Box): { center: [number, number]; shape: string; size: string } {
  const words = splitWords(config);
  const atIndex = words.indexOf('at');
  let center: [number, number] = [0.5, 0.5];
  if (atIndex >= 0) {
    const posWords = words.slice(atIndex + 1);
    const axis = (token: string | undefined, reference: number, fallback: number): number => {
      if (!token) return fallback;
      if (token === 'left' || token === 'top') return 0;
      if (token === 'right' || token === 'bottom') return 1;
      if (token === 'center') return 0.5;
      const value = lengthToPx(token, reference);
      return value === null || reference === 0 ? fallback : value / reference;
    };
    center = [axis(posWords[0], box.width, 0.5), axis(posWords[1], box.height, 0.5)];
  }
  const head = atIndex >= 0 ? words.slice(0, atIndex) : words;
  const shape = head.find((w) => w === 'circle' || w === 'ellipse') ?? 'ellipse';
  const size = head.filter((w) => w !== 'circle' && w !== 'ellipse').join(' ');
  return { center, shape, size };
}

/**
 * Convierte una funcion `*-gradient(...)` en un GradientPaint del IR.
 * `box` es el tamano de la caja pintada; se usa para resolver posiciones en px.
 */
export function parseGradient(value: string, box: Box): GradientPaint | null {
  const fn = parseFunction(value);
  if (!fn || !fn.name.endsWith('gradient')) return null;
  const repeating = fn.name.startsWith('repeating-');
  const kind = fn.name.replace('repeating-', '');
  const args = [...fn.args];
  if (!args.length) return null;

  if (kind === 'linear-gradient') {
    let angle = 180; // CSS por defecto: hacia abajo.
    const firstWords = splitWords(args[0]);
    const kw = keywordAngle(firstWords);
    if (kw !== null) {
      angle = kw;
      args.shift();
    } else if (firstWords.length === 1 && /^-?[\d.]+(deg|rad|grad|turn)$/.test(firstWords[0])) {
      angle = angleToDeg(firstWords[0]) ?? 180;
      args.shift();
    }
    const stops = parseStops(args, gradientLineLength(angle, box));
    if (stops.length < 2) return null;
    return { type: 'GRADIENT_LINEAR', stops, opacity: 1, angle, repeating };
  }

  if (kind === 'radial-gradient') {
    let center: [number, number] = [0.5, 0.5];
    let shape = 'ellipse';
    let size = '';
    if (!parseColor(splitWords(args[0])[0] ?? '')) {
      const parsed = parseCenter(args[0], box);
      center = parsed.center;
      shape = parsed.shape;
      size = parsed.size;
      args.shift();
    }
    const cx = center[0] * box.width;
    const cy = center[1] * box.height;
    const dxFar = Math.max(cx, box.width - cx);
    const dyFar = Math.max(cy, box.height - cy);
    const dxNear = Math.min(cx, box.width - cx);
    const dyNear = Math.min(cy, box.height - cy);

    let rx: number;
    let ry: number;
    const explicit = splitWords(size).filter((w) => /[\d.]/.test(w));
    if (explicit.length) {
      rx = lengthToPx(explicit[0], box.width) ?? dxFar;
      ry = lengthToPx(explicit[1] ?? explicit[0], box.height) ?? rx;
    } else if (size.includes('closest-side')) {
      rx = dxNear;
      ry = dyNear;
    } else if (size.includes('closest-corner')) {
      rx = dxNear * Math.SQRT2;
      ry = dyNear * Math.SQRT2;
    } else if (size.includes('farthest-side')) {
      rx = dxFar;
      ry = dyFar;
    } else {
      // farthest-corner (por defecto)
      rx = dxFar * Math.SQRT2;
      ry = dyFar * Math.SQRT2;
    }
    if (shape === 'circle') {
      const r = size.includes('closest-side')
        ? Math.min(dxNear, dyNear)
        : size.includes('farthest-side')
          ? Math.max(dxFar, dyFar)
          : Math.hypot(dxFar, dyFar);
      rx = r;
      ry = r;
    }

    const stops = parseStops(args, Math.max(rx, ry));
    if (stops.length < 2) return null;
    return {
      type: 'GRADIENT_RADIAL',
      stops,
      opacity: 1,
      center,
      radius: [box.width ? rx / box.width : 0.5, box.height ? ry / box.height : 0.5],
      repeating,
    };
  }

  if (kind === 'conic-gradient') {
    let center: [number, number] = [0.5, 0.5];
    let from = 0;
    const firstWords = splitWords(args[0]);
    if (firstWords[0] === 'from' || firstWords.includes('at')) {
      if (firstWords[0] === 'from') from = angleToDeg(firstWords[1] ?? '0') ?? 0;
      center = parseCenter(args[0], box).center;
      args.shift();
    }
    // En conic las posiciones son angulos; normalizamos sobre 360deg.
    const stops = parseStops(
      args.map((a) =>
        a.replace(/(-?[\d.]+)(deg|turn|rad|grad)/g, (_m, n, unit) => {
          const deg = angleToDeg(`${n}${unit}`) ?? 0;
          return `${(deg / 360) * 100}%`;
        }),
      ),
      360,
    );
    if (stops.length < 2) return null;
    return { type: 'GRADIENT_ANGULAR', stops, opacity: 1, angle: from, center, repeating };
  }

  return null;
}

/* ------------------------------------------------------------------ */
/* Sombras                                                             */
/* ------------------------------------------------------------------ */

/** Parsea `box-shadow` calculado (puede traer varias sombras). */
export function parseBoxShadow(value: string | null | undefined): ShadowEffect[] {
  if (!value || value === 'none') return [];
  const shadows: ShadowEffect[] = [];
  for (const part of splitTopLevel(value)) {
    const words = splitWords(part);
    let inset = false;
    let color: RGBA | null = null;
    const numbers: number[] = [];
    for (const word of words) {
      if (word === 'inset') {
        inset = true;
        continue;
      }
      const asColor = /^(#|rgb|rgba|hsl|hsla|color|oklch|oklab|lab|lch)/i.test(word)
        ? parseColor(word)
        : null;
      if (asColor) {
        color = asColor;
        continue;
      }
      const n = parseFloat(word);
      if (Number.isFinite(n)) {
        numbers.push(n);
        continue;
      }
      // Palabra suelta: probablemente un color con nombre.
      const named = parseColor(word);
      if (named) color = named;
    }
    if (numbers.length < 2) continue;
    shadows.push({
      type: inset ? 'INNER_SHADOW' : 'DROP_SHADOW',
      color: color ?? { r: 0, g: 0, b: 0, a: 1 },
      offset: { x: numbers[0], y: numbers[1] },
      radius: Math.max(0, numbers[2] ?? 0),
      spread: numbers[3] ?? 0,
    });
  }
  return shadows;
}

/** Extrae `blur(Npx)` de filter / backdrop-filter. */
export function parseBlur(value: string | null | undefined): number {
  if (!value || value === 'none') return 0;
  const match = /blur\(([^)]+)\)/i.exec(value);
  if (!match) return 0;
  const n = parseFloat(match[1]);
  return Number.isFinite(n) ? n : 0;
}

export function parseFilterEffects(style: CSSStyleDeclaration): Effect[] {
  const effects: Effect[] = [];
  const layerBlur = parseBlur(style.filter);
  if (layerBlur > 0) effects.push({ type: 'LAYER_BLUR', radius: layerBlur });
  const backdrop = parseBlur(
    style.backdropFilter || (style as unknown as Record<string, string>)['webkitBackdropFilter'],
  );
  if (backdrop > 0) effects.push({ type: 'BACKGROUND_BLUR', radius: backdrop });
  return effects;
}

/* ------------------------------------------------------------------ */
/* Transform                                                           */
/* ------------------------------------------------------------------ */

export interface DecomposedTransform {
  rotation: number;
  scaleX: number;
  scaleY: number;
  translateX: number;
  translateY: number;
  /** true si hay skew o una matriz 3D que no podemos representar. */
  complex: boolean;
}

export function parseTransform(value: string | null | undefined): DecomposedTransform | null {
  if (!value || value === 'none') return null;
  const fn = parseFunction(value);
  if (!fn) return null;
  let a: number, b: number, c: number, d: number, e: number, f: number;
  let complex = false;
  if (fn.name === 'matrix' && fn.args.length >= 6) {
    [a, b, c, d, e, f] = fn.args.map(Number);
  } else if (fn.name === 'matrix3d' && fn.args.length >= 16) {
    const m = fn.args.map(Number);
    // Nos quedamos con la sub-matriz 2D; el resto (perspectiva, rotacion en
    // Z distinta de la del plano) no tiene equivalente en Figma.
    a = m[0];
    b = m[1];
    c = m[4];
    d = m[5];
    e = m[12];
    f = m[13];
    complex = m[2] !== 0 || m[6] !== 0 || m[8] !== 0 || m[9] !== 0;
  } else {
    return null;
  }
  if (![a, b, c, d, e, f].every(Number.isFinite)) return null;

  const scaleX = Math.hypot(a, b);
  const scaleY = Math.hypot(c, d);
  const rotation = (Math.atan2(b, a) * 180) / Math.PI;
  const skew = scaleX && scaleY ? (a * c + b * d) / (scaleX * scaleY) : 0;
  return {
    rotation,
    scaleX,
    scaleY,
    translateX: e,
    translateY: f,
    complex: complex || Math.abs(skew) > 0.01,
  };
}

/* ------------------------------------------------------------------ */
/* Bordes y radios                                                     */
/* ------------------------------------------------------------------ */

/**
 * Radios de esquina. CSS admite radios elipticos ("10px 20px"); Figma solo
 * circulares, asi que usamos el menor de los dos ejes.
 */
export function parseCornerRadius(style: CSSStyleDeclaration, box: Box): Quad {
  const read = (value: string, refA: number, refB: number): number => {
    const words = splitWords(value || '0px');
    const rx = lengthToPx(words[0] ?? '0', refA) ?? 0;
    const ry = lengthToPx(words[1] ?? words[0] ?? '0', refB) ?? rx;
    return Math.max(0, Math.min(rx, ry));
  };
  const radius: Quad = [
    read(style.borderTopLeftRadius, box.width, box.height),
    read(style.borderTopRightRadius, box.width, box.height),
    read(style.borderBottomRightRadius, box.width, box.height),
    read(style.borderBottomLeftRadius, box.width, box.height),
  ];
  // CSS reduce los radios proporcionalmente si se solapan.
  const factor = Math.min(
    1,
    box.width / Math.max(1e-6, radius[0] + radius[1]),
    box.width / Math.max(1e-6, radius[3] + radius[2]),
    box.height / Math.max(1e-6, radius[0] + radius[3]),
    box.height / Math.max(1e-6, radius[1] + radius[2]),
  );
  return factor < 1 ? (radius.map((r) => r * factor) as Quad) : radius;
}

export interface BorderSide {
  width: number;
  style: string;
  color: RGBA;
}

export function readBorders(style: CSSStyleDeclaration): {
  top: BorderSide;
  right: BorderSide;
  bottom: BorderSide;
  left: BorderSide;
} {
  const side = (w: string, s: string, c: string): BorderSide => ({
    width: px(w),
    style: s || 'none',
    color: parseColor(c) ?? { ...TRANSPARENT },
  });
  return {
    top: side(style.borderTopWidth, style.borderTopStyle, style.borderTopColor),
    right: side(style.borderRightWidth, style.borderRightStyle, style.borderRightColor),
    bottom: side(style.borderBottomWidth, style.borderBottomStyle, style.borderBottomColor),
    left: side(style.borderLeftWidth, style.borderLeftStyle, style.borderLeftColor),
  };
}

export function dashPatternFor(borderStyle: string, width: number): number[] | undefined {
  if (borderStyle === 'dashed') return [Math.max(2, width * 3), Math.max(2, width * 2)];
  if (borderStyle === 'dotted') return [Math.max(1, width), Math.max(1, width * 2)];
  return undefined;
}

/* ------------------------------------------------------------------ */
/* Tipografia                                                          */
/* ------------------------------------------------------------------ */

export function parseFontFamilies(value: string | null | undefined): string[] {
  if (!value) return [];
  return splitTopLevel(value)
    .map((f) => f.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);
}

export function parseFontWeight(value: string | null | undefined): number {
  if (!value) return 400;
  const named: Record<string, number> = { normal: 400, bold: 700, lighter: 300, bolder: 700 };
  if (named[value]) return named[value];
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : 400;
}

/* ------------------------------------------------------------------ */
/* Fondos                                                              */
/* ------------------------------------------------------------------ */

export interface BackgroundLayer {
  image: string;
  size: string;
  position: string;
  repeat: string;
}

/** Descompone `background-image` y sus propiedades hermanas en capas. */
export function readBackgroundLayers(style: CSSStyleDeclaration): BackgroundLayer[] {
  const images = splitTopLevel(style.backgroundImage || 'none').filter((v) => v && v !== 'none');
  if (!images.length) return [];
  const sizes = splitTopLevel(style.backgroundSize || 'auto');
  const positions = splitTopLevel(style.backgroundPosition || '0% 0%');
  const repeats = splitTopLevel(style.backgroundRepeat || 'repeat');
  const at = (list: string[], index: number, fallback: string) =>
    list.length ? list[index % list.length] : fallback;
  return images.map((image, index) => ({
    image,
    size: at(sizes, index, 'auto'),
    position: at(positions, index, '0% 0%'),
    repeat: at(repeats, index, 'repeat'),
  }));
}

/** Extrae la URL de `url("...")`. */
export function parseUrl(value: string): string | null {
  const match = /^url\((["']?)(.*?)\1\)$/s.exec(value.trim());
  return match ? match[2] : null;
}

export function scaleModeFor(size: string, repeat: string): 'FILL' | 'FIT' | 'TILE' | 'CROP' {
  const s = size.trim();
  if (repeat.startsWith('repeat') && s !== 'cover' && s !== 'contain') return 'TILE';
  if (s === 'cover') return 'FILL';
  if (s === 'contain') return 'FIT';
  if (s === 'auto' || s === 'auto auto') return 'TILE';
  return 'FILL';
}
