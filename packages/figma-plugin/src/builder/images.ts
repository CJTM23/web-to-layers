/**
 * Registro de imagenes: base64 del IR -> hashes de imagen de Figma.
 *
 * `figma.createImage` solo acepta bytes, y el sandbox del plugin no tiene
 * `atob`, asi que se usa `figma.base64Decode` cuando existe y un decodificador
 * propio como respaldo.
 */

import type { Asset } from '@h2f/ir';
import { breathe } from '../breathe';

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Formatos que `figma.createImage` sabe leer. */
const SUPPORTED = /^image\/(png|jpe?g|gif)$/i;

let lookup: Uint8Array | null = null;

function decodeBase64(input: string): Uint8Array {
  const api = (figma as unknown as { base64Decode?: (value: string) => Uint8Array }).base64Decode;
  if (typeof api === 'function') return api(input);

  if (!lookup) {
    lookup = new Uint8Array(256);
    for (let i = 0; i < BASE64_ALPHABET.length; i++) lookup[BASE64_ALPHABET.charCodeAt(i)] = i;
  }
  const clean = input.replace(/[^A-Za-z0-9+/]/g, '');
  const padding = input.endsWith('==') ? 2 : input.endsWith('=') ? 1 : 0;
  const length = Math.floor((clean.length * 3) / 4) - padding;
  const bytes = new Uint8Array(length);

  let byteIndex = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = lookup[clean.charCodeAt(i)];
    const b = lookup[clean.charCodeAt(i + 1)];
    const c = lookup[clean.charCodeAt(i + 2)];
    const d = lookup[clean.charCodeAt(i + 3)];
    if (byteIndex < length) bytes[byteIndex++] = (a << 2) | (b >> 4);
    if (byteIndex < length) bytes[byteIndex++] = ((b & 15) << 4) | (c >> 2);
    if (byteIndex < length) bytes[byteIndex++] = ((c & 3) << 6) | d;
  }
  return bytes;
}

export class ImageBank {
  private hashes = new Map<string, string>();
  readonly failures: string[] = [];

  /** Crea las imagenes de Figma para todos los assets rasterizados. */
  async load(
    assets: Record<string, Asset>,
    enabled: boolean,
    onProgress?: (done: number, total: number) => void,
  ): Promise<{ created: number }> {
    if (!enabled) return { created: 0 };
    let created = 0;
    let seen = 0;
    const entries = Object.entries(assets);
    for (const [key, asset] of entries) {
      onProgress?.(seen++, entries.length);
      await breathe();
      if (asset.kind !== 'image' || !asset.data) continue;
      // Figma solo crea imagenes PNG, JPEG y GIF. La extension ya reconvierte
      // WebP y AVIF, asi que llegar aqui con otro formato significa que la
      // captura es de una version anterior.
      if (asset.mime && !SUPPORTED.test(asset.mime)) {
        this.failures.push(
          `${asset.src ?? asset.id}: Figma does not support ${asset.mime}`,
        );
        continue;
      }
      try {
        const image = figma.createImage(decodeBase64(asset.data));
        this.hashes.set(key, image.hash);
        this.hashes.set(asset.id, image.hash);
        created++;
      } catch (error) {
        this.failures.push(`${asset.src ?? asset.id}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return { created };
  }

  hashFor(assetId: string): string | null {
    return this.hashes.get(assetId) ?? null;
  }
}
