/**
 * Tipo de imagen de una respuesta, o null si no lo es.
 *
 * La pagina elige las direcciones, y la extension llega a sitios a los que la
 * pagina no: un `<img>` que apunte al router traeria su respuesta a la captura.
 */
export function imageType(contentType: string, bytes: Uint8Array): string | null {
  const mime = contentType.split(';')[0]!.trim().toLowerCase();
  if (mime.startsWith('image/')) return mime;
  if (mime && mime !== 'application/octet-stream' && mime !== 'binary/octet-stream') return null;
  // Sin tipo declarado, mandan los primeros bytes.
  const head = String.fromCharCode(...bytes.subarray(0, 12));
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (head.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (/^GIF8[79]a/.test(head)) return 'image/gif';
  if (/^RIFF[\s\S]{4}WEBP/.test(head)) return 'image/webp';
  if (/^[\s\S]{4}ftypavi[fs]/.test(head)) return 'image/avif';
  return null;
}
