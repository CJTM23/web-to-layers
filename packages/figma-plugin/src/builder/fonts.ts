/**
 * Resolucion de fuentes CSS -> fuentes de Figma.
 *
 * En Figma no se puede escribir una sola letra sin haber cargado antes la
 * fuente exacta, y la web usa nombres que muchas veces no existen en el
 * catalogo local ("system-ui", "-apple-system", "Helvetica Neue"). Este modulo
 * hace el emparejamiento: familia mas parecida, y dentro de ella el estilo
 * cuyo peso queda mas cerca del que pedia el CSS.
 */

import type { FontRef } from '@h2f/ir';

/** Nombres de estilo habituales por peso, en orden de preferencia. */
const WEIGHT_NAMES: Record<number, string[]> = {
  100: ['Thin', 'Hairline'],
  200: ['ExtraLight', 'Extra Light', 'UltraLight', 'Ultra Light'],
  300: ['Light'],
  400: ['Regular', 'Normal', 'Book', 'Roman'],
  500: ['Medium'],
  600: ['SemiBold', 'Semi Bold', 'DemiBold', 'Demi Bold'],
  700: ['Bold'],
  800: ['ExtraBold', 'Extra Bold', 'UltraBold', 'Ultra Bold'],
  900: ['Black', 'Heavy', 'Ultra'],
};

/** Familias genericas de CSS y su equivalente razonable en Figma. */
const GENERIC_FAMILIES: Record<string, string[]> = {
  'system-ui': ['Inter', 'Roboto', 'Helvetica Neue', 'Arial'],
  '-apple-system': ['SF Pro Text', 'SF Pro', 'Inter', 'Helvetica Neue'],
  blinkmacsystemfont: ['SF Pro Text', 'Inter', 'Helvetica Neue'],
  'sans-serif': ['Inter', 'Roboto', 'Helvetica Neue', 'Arial'],
  serif: ['Georgia', 'Times New Roman', 'Noto Serif', 'Source Serif Pro'],
  monospace: ['Roboto Mono', 'Source Code Pro', 'Courier New', 'IBM Plex Mono'],
  cursive: ['Comic Sans MS', 'Inter'],
  fantasy: ['Impact', 'Inter'],
  'ui-monospace': ['Roboto Mono', 'Source Code Pro', 'Courier New'],
  'ui-sans-serif': ['Inter', 'Roboto', 'Arial'],
  'ui-serif': ['Georgia', 'Times New Roman'],
};

/**
 * Sufijos con los que las fundiciones marcan el peso dentro del nombre de la
 * familia. Se comparan como palabra suelta, no como trozo: "Bodoni" no es
 * "Bd", y "Blackout" no es "Black".
 */
const STYLE_TOKENS: Record<string, number> = {
  th: 100, thin: 100, hairline: 100,
  xlt: 200, extralight: 200, ultralight: 200,
  lt: 300, light: 300,
  rg: 400, roman: 400, book: 400, regular: 400, normal: 400,
  md: 500, medium: 500,
  sb: 600, semibold: 600, demi: 600, demibold: 600,
  bd: 700, bold: 700,
  xbd: 800, extrabold: 800, ultrabold: 800,
  hv: 900, heavy: 900, black: 900, blk: 900, ultra: 900,
};

const ITALIC_TOKENS = new Set(['it', 'italic', 'oblique', 'obl']);

/** Categorias por nombre, para no convertir una serif en un palo seco. */
const SERIF_HINTS = /serif|times|georgia|garamond|palatino|cambria|baskerville|merriweather|playfair|didot|bodoni|caslon|minion|freight/;
const MONO_HINTS = /mono|courier|consolas|menlo|code|typewriter/;

/**
 * Saca la familia de verdad —y el peso, si viene en el nombre— de lo que
 * declara el CSS.
 *
 * Las plataformas que autoalojan tipografias reescriben el nombre de la familia
 * con un identificador propio: `customhl-68c31afb129a84b035f3d6db-
 * HelveticaNeueLTStd-Md`. Sin limpiarlo no se parece a nada del catalogo y todo
 * el texto cae en la fuente de reserva. Peor: el peso vive en el nombre —`Md`,
 * `Hv`, `Roman`— y no en `font-weight`, que se queda en 400, asi que un titular
 * pensado en Heavy acababa en Regular. Aparte de verse mal, cambia el ancho del
 * texto y descuadra el ajuste de lineas.
 */
function readFamilyName(family: string): { family: string; weight?: number; italic?: boolean } {
  // El prefijo del alojador: un identificador largo entre guiones.
  let name = family.replace(/^[a-z]+-[0-9a-f]{8,}-/i, '').trim();

  // Los sufijos de estilo se van comiendo desde el final mientras lo sean.
  const parts = name.split(/[-_\s]+/).filter(Boolean);
  let weight: number | undefined;
  let italic: boolean | undefined;
  while (parts.length > 1) {
    const token = parts[parts.length - 1].toLowerCase();
    if (ITALIC_TOKENS.has(token)) {
      italic = true;
    } else if (STYLE_TOKENS[token] !== undefined) {
      // El primero que aparece manda: en "HelveticaNeueLTStd-Bd-It" el peso es
      // el de "Bd", y "It" ya se recogio arriba.
      if (weight === undefined) weight = STYLE_TOKENS[token];
    } else {
      break;
    }
    parts.pop();
  }
  name = parts.join(' ');

  // "HelveticaNeueLTStd" es una sola palabra pegada; separarla por mayusculas
  // la acerca a "Helvetica Neue", que si esta en el catalogo.
  const spaced = name.replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  return { family: spaced || family, weight, italic };
}

/** Lista de reserva segun a que se parece la familia pedida. */
function categoryOf(family: string): keyof typeof GENERIC_FAMILIES {
  const lowered = family.toLowerCase();
  if (MONO_HINTS.test(lowered)) return 'monospace';
  if (SERIF_HINTS.test(lowered) && !/sans/.test(lowered)) return 'serif';
  return 'sans-serif';
}

function normalize(value: string): string {
  return value.toLowerCase().replace(/["']/g, '').replace(/\s+/g, ' ').trim();
}

function compact(value: string): string {
  return normalize(value).replace(/[\s-]/g, '');
}

/** Deduce el peso numerico a partir del nombre del estilo de una fuente. */
function weightOfStyle(style: string): number {
  const lowered = compact(style);
  for (const [weight, names] of Object.entries(WEIGHT_NAMES)) {
    if (names.some((name) => lowered.includes(compact(name)))) return Number(weight);
  }
  return 400;
}

function isItalicStyle(style: string): boolean {
  const lowered = normalize(style);
  return lowered.includes('italic') || lowered.includes('oblique');
}

export interface FontResolution {
  font: FontName;
  /** true si hubo que sustituir la familia original. */
  substituted: boolean;
  requested: string;
}

export class FontBook {
  private families = new Map<string, FontName[]>();
  private familyKeys: string[] = [];
  private resolutions = new Map<string, FontResolution>();
  private loaded = new Set<string>();
  private failed = new Set<string>();
  private fallback: FontName = { family: 'Inter', style: 'Regular' };

  constructor(private preferredFallback: string) {}

  async init(): Promise<void> {
    const available = await figma.listAvailableFontsAsync();
    for (const entry of available) {
      const key = normalize(entry.fontName.family);
      const list = this.families.get(key);
      if (list) list.push(entry.fontName);
      else this.families.set(key, [entry.fontName]);
    }
    this.familyKeys = Array.from(this.families.keys());

    const preferred = this.families.get(normalize(this.preferredFallback));
    const inter = this.families.get('inter');
    const roboto = this.families.get('roboto');
    const first = preferred ?? inter ?? roboto ?? this.families.values().next().value;
    if (first && first.length) {
      this.fallback = this.pickStyle(first, 400, false);
    }
  }

  /** Estilo mas parecido dentro de una familia ya localizada. */
  private pickStyle(styles: FontName[], weight: number, italic: boolean): FontName {
    const candidates = styles.filter((font) => isItalicStyle(font.style) === italic);
    const pool = candidates.length ? candidates : styles;

    const wanted = WEIGHT_NAMES[weight] ?? WEIGHT_NAMES[400];
    for (const name of wanted) {
      const target = compact(italic ? `${name} Italic` : name);
      const exact = pool.find((font) => compact(font.style) === target);
      if (exact) return exact;
    }
    if (italic && weight === 400) {
      const plainItalic = pool.find((font) => compact(font.style) === 'italic');
      if (plainItalic) return plainItalic;
    }

    // Sin coincidencia exacta: el peso disponible mas cercano.
    let best = pool[0];
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const font of pool) {
      const distance = Math.abs(weightOfStyle(font.style) - weight);
      if (distance < bestDistance) {
        best = font;
        bestDistance = distance;
      }
    }
    return best;
  }

  /** Busca la familia: exacta, generica, por prefijo, y si no, la de reserva. */
  private findFamily(family: string): { styles: FontName[]; exact: boolean } | null {
    const key = normalize(family);
    const direct = this.families.get(key);
    if (direct) return { styles: direct, exact: true };

    for (const candidate of GENERIC_FAMILIES[key] ?? []) {
      const generic = this.families.get(normalize(candidate));
      if (generic) return { styles: generic, exact: false };
    }

    // "Helvetica Neue LT Std" -> "Helvetica Neue"; tambien al reves.
    const compactKey = compact(family);
    const partial = this.familyKeys.find(
      (available) => compact(available) === compactKey || compact(available).startsWith(compactKey),
    );
    if (partial) return { styles: this.families.get(partial)!, exact: false };

    const contained = this.familyKeys.find((available) => compactKey.startsWith(compact(available)));
    if (contained) return { styles: this.families.get(contained)!, exact: false };

    return null;
  }

  /**
   * Reserva por categoria: una serif que no esta se sustituye por otra serif.
   * Mandarlo todo a Inter cambiaba el caracter del texto mas que el peso.
   */
  private findCategory(family: string): { styles: FontName[]; exact: boolean } | null {
    for (const candidate of GENERIC_FAMILIES[categoryOf(family)]) {
      const styles = this.families.get(normalize(candidate));
      if (styles) return { styles, exact: false };
    }
    return null;
  }

  resolve(ref: FontRef): FontResolution {
    const cacheKey = `${ref.family}|${ref.weight}|${ref.italic}`;
    const cached = this.resolutions.get(cacheKey);
    if (cached) return cached;

    const hint = readFamilyName(ref.family);
    // El peso del nombre solo entra si el CSS no dijo nada distinto de lo
    // normal: si la hoja pide 700, manda ella.
    const weight = ref.weight === 400 && hint.weight !== undefined ? hint.weight : ref.weight;
    const italic = ref.italic || Boolean(hint.italic);

    const found =
      this.findFamily(ref.family) ??
      (hint.family !== ref.family ? this.findFamily(hint.family) : null) ??
      this.findCategory(hint.family);

    const resolution: FontResolution = found
      ? {
          font: this.pickStyle(found.styles, weight, italic),
          substituted: !found.exact,
          requested: ref.family,
        }
      : { font: this.pickStyle([this.fallback], weight, italic), substituted: true, requested: ref.family };

    this.resolutions.set(cacheKey, resolution);
    return resolution;
  }

  /** Carga una fuente ya resuelta. Devuelve la que finalmente puede usarse. */
  async load(font: FontName): Promise<FontName> {
    const key = `${font.family}|${font.style}`;
    if (this.loaded.has(key)) return font;
    if (this.failed.has(key)) return this.ensureFallback();
    try {
      await figma.loadFontAsync(font);
      this.loaded.add(key);
      return font;
    } catch {
      this.failed.add(key);
      return this.ensureFallback();
    }
  }

  private async ensureFallback(): Promise<FontName> {
    const key = `${this.fallback.family}|${this.fallback.style}`;
    if (!this.loaded.has(key)) {
      await figma.loadFontAsync(this.fallback);
      this.loaded.add(key);
    }
    return this.fallback;
  }

  /** Precarga todas las fuentes del documento antes de crear un solo texto. */
  async preload(refs: FontRef[]): Promise<{ substitutions: string[] }> {
    const substitutions = new Set<string>();
    const seen = new Set<string>();
    const jobs: Promise<unknown>[] = [];

    for (const ref of refs) {
      const resolution = this.resolve(ref);
      if (resolution.substituted) {
        substitutions.add(`${resolution.requested} → ${resolution.font.family}`);
      }
      const key = `${resolution.font.family}|${resolution.font.style}`;
      if (seen.has(key)) continue;
      seen.add(key);
      jobs.push(this.load(resolution.font));
    }

    jobs.push(this.ensureFallback());
    await Promise.all(jobs);
    return { substitutions: Array.from(substitutions) };
  }

  get fallbackFont(): FontName {
    return this.fallback;
  }
}
