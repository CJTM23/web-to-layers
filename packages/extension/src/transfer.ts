/**
 * Pasa capturas grandes entre las partes de la extension.
 *
 * Chrome rechaza cualquier mensaje interno de mas de 64 MB, y una pagina con
 * fotos lo pasa. Lo grande se queda en quien lo tiene, y quien lo recibe lo va
 * pidiendo por trozos.
 */
import type { IRDocument } from '@h2f/ir';

export interface Packed {
  doc?: IRDocument;
  /** Cuando no cabe: con que clave pedir los trozos, y cuantos son. */
  key?: string;
  parts?: number;
}

export interface PartRequest {
  type: 'h2f:part';
  key: string;
  index: number;
}

/** Con margen: al viajar, las comillas y los acentos ocupan varios bytes. */
const WHOLE_LIMIT = 16 * 1024 * 1024;
const PART_CHARS = 8 * 1024 * 1024;
/** Si nadie viene a por ella, no se guarda para siempre. */
const KEEP_MS = 120_000;

const waiting = new Map<string, { json: string; timer: ReturnType<typeof setTimeout> }>();

function drop(key: string): void {
  clearTimeout(waiting.get(key)?.timer);
  waiting.delete(key);
}

/** Lo que pesa de una captura son sus imagenes; no hace falta serializarla para saberlo. */
function weigh(doc: IRDocument): number {
  let total = doc.stats.nodes * 1500;
  for (const asset of Object.values(doc.assets)) total += (asset.data?.length ?? 0) + (asset.svg?.length ?? 0);
  return total;
}

export function pack(doc: IRDocument): Packed {
  if (weigh(doc) < WHOLE_LIMIT) return { doc };
  const json = JSON.stringify(doc);
  const key = crypto.getRandomValues(new Uint32Array(4)).join('-');
  waiting.set(key, { json, timer: setTimeout(() => drop(key), KEEP_MS) });
  return { key, parts: Math.ceil(json.length / PART_CHARS) };
}

/** Responde a una peticion de trozo. Al dar el ultimo, suelta la captura. */
export function partOf({ key, index }: PartRequest): string | null {
  const held = waiting.get(key);
  if (!held) return null;
  const text = held.json.slice(index * PART_CHARS, (index + 1) * PART_CHARS);
  if ((index + 1) * PART_CHARS >= held.json.length) drop(key);
  return text;
}

export async function unpack(
  packed: Packed,
  ask: (request: PartRequest) => Promise<unknown>,
): Promise<IRDocument | undefined> {
  if (packed.doc || !packed.key) return packed.doc;
  const texts: string[] = [];
  for (let index = 0; index < (packed.parts ?? 0); index++) {
    const text = await ask({ type: 'h2f:part', key: packed.key, index });
    if (typeof text !== 'string') throw new Error('A part of the capture was lost.');
    texts.push(text);
  }
  return JSON.parse(texts.join('')) as IRDocument;
}
