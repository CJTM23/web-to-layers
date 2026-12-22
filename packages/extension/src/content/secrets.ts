/**
 * Que campos no pueden salir en una captura.
 *
 * La captura se copia, se guarda y se comparte. No basta con mirar
 * `type="password"`: el boton de "mostrar contrasena" lo convierte en texto, y
 * muchos formularios de pago no ponen `autocomplete`. Se mira tambien como se
 * llama el campo, y si lo escrito es un numero de tarjeta valido.
 */

/** Siempre el mismo largo: el numero de caracteres tambien es informacion. */
export const MASK = '••••••••';

const SECRET_AUTOCOMPLETE = /^(current-password|new-password|one-time-code|cc-(number|csc|exp|exp-month|exp-year))$/;

const SECRET_NAME = new RegExp(
  [
    'password|passwd|passphrase|contrasena',
    '(?:^|[^a-z])(?:pass ?code|pwd|clave|pin|otp|totp|2fa|mfa|cvv2?|cvc2?|csc|ssn|iban' +
      '|one time (?:code|password)|(?:security|verification) code|codigo de (?:seguridad|verificacion)' +
      '|(?:credit |debit )?card ?(?:number|num|no|exp|expiry)|cc ?(?:number|num|no|exp|csc)' +
      '|numero de (?:la )?tarjeta|(?:api|secret|private) ?key|(?:access|auth) ?token)(?:$|[^a-z])',
  ].join('|'),
);

/** `newPassword`, `card-number` y `Número de tarjeta` acaban en palabras sueltas y sin tildes. */
function words(text: string): string {
  return text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s_\-.[\]:]+/g, ' ')
    .toLowerCase();
}

/** Digito de control de las tarjetas: distingue una tarjeta de un numero largo cualquiera. */
export function isCardNumber(value: string): boolean {
  const digits = value.replace(/[\s-]/g, '');
  if (!/^\d{13,19}$/.test(digits) || /^(\d)\1+$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let digit = Number(digits[digits.length - 1 - i]);
    if (i % 2) digit = digit > 4 ? digit * 2 - 9 : digit * 2;
    sum += digit;
  }
  return sum % 10 === 0;
}

export function isSecretField(element: Element): boolean {
  const field = element as HTMLInputElement;
  if (field.type === 'password') return true;
  const hint = (element.getAttribute('autocomplete') ?? '').toLowerCase();
  if (hint.split(/\s+/).some((token) => SECRET_AUTOCOMPLETE.test(token))) return true;
  const names = [field.name, field.id, element.getAttribute('aria-label'), field.placeholder];
  for (const label of Array.from(field.labels ?? [])) names.push(label.textContent?.slice(0, 200));
  if (names.some((name) => typeof name === 'string' && SECRET_NAME.test(words(name)))) return true;
  return typeof field.value === 'string' && isCardNumber(field.value);
}

/** Texto que la pagina ensena como puntos con CSS: en el DOM esta en claro. */
export function isDisguised(style: CSSStyleDeclaration): boolean {
  const security = style.getPropertyValue?.('-webkit-text-security');
  return Boolean(security) && security !== 'none';
}
