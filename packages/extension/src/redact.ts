/**
 * Quita de las direcciones lo que da acceso a algo: codigos de inicio de
 * sesion, tokens y firmas. Una captura se comparte, y con ella iban las URL
 * enteras de la pagina, de sus enlaces y de sus imagenes.
 */
import type { IRDocument, IRNode } from '@h2f/ir';

const SECRET_WORD = /^(token|secret|signature|sig|session|sessionid|sid|auth|authorization|password|passwd|pwd|otp|ticket|jwt|apikey|credential|credentials|assertion|nonce|hmac|samlresponse)$/;
/** Solo cuando son el nombre entero: `country_code` no es un secreto. */
const SECRET_PARAM = /^(code|key|state|hash|policy|invite)$/;
const JWT = /^eyJ[\w-]+\.[\w-]+/;

function isSecretParam(name: string, value: string): boolean {
  const plain = name.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
  return SECRET_PARAM.test(plain) || plain.split(/[^a-z]+/).some((word) => SECRET_WORD.test(word)) || JWT.test(value);
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Se trabaja sobre el texto para no reescribir lo que no hay que tocar. */
function cleanParams(text: string): string {
  return text
    .split('&')
    .map((pair) => {
      const at = pair.indexOf('=');
      if (at < 1) return pair;
      return isSecretParam(decode(pair.slice(0, at)), decode(pair.slice(at + 1))) ? `${pair.slice(0, at)}=removed` : pair;
    })
    .join('&');
}

export function redactUrl(url: string): string {
  if (!/^https?:/i.test(url)) return url;
  const [, base, query, hash] = /^([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/s.exec(url) ?? [];
  if (base === undefined) return url;
  let result = base.replace(/^(https?:\/\/)[^/]*@/i, '$1');
  if (query !== undefined) result += `?${cleanParams(query)}`;
  if (hash !== undefined) {
    // Las rutas de una SPA llevan su propia consulta dentro del hash.
    const at = hash.indexOf('?');
    result += `#${at < 0 ? cleanParams(hash) : `${hash.slice(0, at)}?${cleanParams(hash.slice(at + 1))}`}`;
  }
  return result;
}

/** De la pagina capturada basta con saber cual es: sin consulta ni ancla. */
export function pageUrl(url: string): string {
  return redactUrl(url).replace(/[?#].*$/s, '');
}

export function redactNode(node: IRNode): void {
  if (node.meta?.href) node.meta.href = redactUrl(node.meta.href);
  for (const segment of node.text?.segments ?? []) if (segment.link) segment.link = redactUrl(segment.link);
  for (const child of node.children) redactNode(child);
}

/** Los huecos de marco necesitan su URL exacta para emparejarse; se limpian despues. */
export function redactFrames(doc: IRDocument): void {
  const visit = (node: IRNode): void => {
    if (node.meta?.frame) node.meta.frame.url = redactUrl(node.meta.frame.url);
    node.children.forEach(visit);
  };
  visit(doc.root);
}
