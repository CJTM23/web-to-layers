/**
 * Catalogo de mensajes: un solo sitio para todo lo que puede salir mal.
 *
 * El codigo dice dos cosas sin tener que buscarlo:
 *
 *   letra   gravedad   E = error, no hay resultado
 *                      W = aviso, hay resultado pero falta algo
 *                      N = nota, no se perdio nada
 *   centena etapa      1 acceso · 2 captura · 3 entrega · 4 lectura · 5 importacion · 9 otros
 *
 * Los numeros no se reutilizan: aparecen en incidencias y en capturas de
 * pantalla, y un codigo que cambia de significado es peor que no tenerlo.
 */

export type Severity = 'error' | 'warning' | 'notice';

/** Lo que la interfaz ofrece para salir del atasco. */
export type ErrorAction = 'retry' | 'reload' | 'pick' | 'copy' | 'save' | 'file' | 'clear';

export interface MessageSpec {
  /** Que paso. En avisos agrupados, `{n}` es cuantas veces. */
  title: string;
  /** El mismo titulo cuando solo paso una vez. */
  one?: string;
  /** Que hacer ahora. */
  help: string;
  actions?: ErrorAction[];
}

export const MESSAGES = {
  /* 1xx: llegar a la pagina */
  E101: { title: 'There is no page to capture', help: 'Open a website in this window, then try again.' },
  E102: {
    title: 'Chrome keeps extensions off this page',
    help: 'Browser settings, new tabs and the Chrome Web Store cannot be captured. Open a regular website and try again.',
  },
  E103: {
    title: 'This page did not let the capture start',
    help: 'Reload the page and capture it again.',
    actions: ['reload'],
  },
  E104: {
    title: 'The page changed during the capture',
    help: 'It was closed, reloaded or sent to another address. Wait until it finishes loading and try again.',
    actions: ['retry'],
  },
  E105: {
    title: 'Chrome needs your permission to read local files',
    help: 'Open the extension details in Chrome, turn on “Allow access to file URLs” and try again.',
    actions: ['retry'],
  },
  E106: {
    title: 'This page did not load',
    help: 'Chrome is showing an error in its place. Check the address or your connection, then reload.',
    actions: ['reload'],
  },
  E107: {
    title: 'Your organization blocks extensions on this site',
    help: 'Ask the person who manages your browser to allow Web to Layers here.',
  },

  /* 2xx: capturar */
  E201: {
    title: 'There is nothing visible to capture here',
    help: 'The element is empty or hidden. Pick a larger one, or capture the whole page.',
    actions: ['pick'],
  },
  E202: { title: 'That element is no longer on the page', help: 'Pick it again.', actions: ['pick'] },
  E203: {
    title: 'None of the widths could be captured',
    help: 'Capture the current width on its own, then add the others one at a time.',
    actions: ['retry'],
  },
  E204: {
    title: 'This capture is too large',
    help: 'Choose fewer widths or themes, or capture one section with Pick element.',
    actions: ['retry'],
  },
  W210: { title: '{n} images were skipped', one: '1 image was skipped', help: 'The site did not let them be downloaded. Their space is kept in the layout.' },
  W211: { title: '{n} embedded frames are missing', one: '1 embedded frame is missing', help: 'They did not answer in time, or the site isolates them.' },
  W212: { title: '{n} transforms were simplified', one: '1 transform was simplified', help: 'Figma has no skew or 3D here, so only the position was kept.' },
  W213: { title: '{n} graphics could not be converted', one: '1 graphic could not be converted', help: 'Export them from the site and place them by hand.' },
  W214: { title: 'Light and dark could not be forced', help: 'Close DevTools on this tab and capture again.' },
  W215: { title: '{n} widths came out different', one: '1 width came out different', help: 'The window could not reach the size you asked for.' },
  N216: { title: '{n} repeated widths were left out', one: '1 repeated width was left out', help: 'They matched a board that was already captured.' },
  W217: { title: 'The end of the page may be missing', help: 'The page kept growing or did not scroll. Capture the last section with Pick element.' },
  W290: { title: '{n} other details to review', one: '1 other detail to review', help: 'See the list for what changed.' },

  /* 3xx: llevarse la captura */
  W301: {
    title: 'Captured, but not copied',
    help: 'Chrome did not allow the clipboard. Copy it again, or save it as a file.',
    actions: ['copy', 'save'],
  },
  W302: {
    title: 'This capture is large',
    help: 'You can paste it, but saving it as a file and dropping it on the plugin is faster.',
    actions: ['save'],
  },
  N303: { title: 'This capture will not be kept', help: 'It is too large to store. Paste it or save it before you close Chrome.' },
  E304: {
    title: 'The file could not be saved',
    help: 'Check the free space and your download folder, then save it again.',
    actions: ['save', 'copy'],
  },

  /* 4xx: leer la captura en el plugin */
  E401: {
    title: 'That is not a Web to Layers capture',
    help: 'Capture a page with the extension, then paste it here or drop the .h2f.json file.',
    actions: ['clear', 'file'],
  },
  E402: {
    title: 'This capture is damaged',
    help: 'Part of its content is missing. Capture the page again.',
    actions: ['clear', 'file'],
  },
  E403: {
    title: 'This capture needs a newer plugin',
    help: 'It was made with a later version of the extension. Update the plugin and import it again.',
    actions: ['clear'],
  },
  E404: {
    title: 'This capture is from an older version',
    help: 'Update the extension and capture the page again.',
    actions: ['clear'],
  },
  E405: { title: 'The file could not be read', help: 'It may have been moved or be open elsewhere. Choose it again.', actions: ['file'] },
  E406: {
    title: 'The capture arrived incomplete',
    help: 'Large captures can be cut when pasted. In the extension, choose “Save as a file” and drop it here.',
    actions: ['clear', 'file'],
  },

  /* 5xx: construir en Figma */
  E501: { title: 'The capture has no layers to build', help: 'The page was empty when it was captured. Capture it again once it has loaded.', actions: ['clear'] },
  E502: {
    title: 'The import stopped halfway',
    help: 'Undo to remove what was created, then try again. If it repeats, turn off components in the import options.',
    actions: ['retry'],
  },
  W510: { title: '{n} fonts were replaced', one: '1 font was replaced', help: 'Install the original fonts and import again to match the page.' },
  W511: { title: '{n} images could not be placed', one: '1 image could not be placed', help: 'Their format or size is not supported by Figma.' },
  W512: { title: '{n} vectors could not be drawn', one: '1 vector could not be drawn', help: 'Export them from the site as SVG and place them by hand.' },
  W513: { title: '{n} texts were skipped', one: '1 text was skipped', help: 'See the list to add them by hand.' },
  W514: { title: '{n} instances kept the original text', one: '1 instance kept the original text', help: 'Edit the text directly in the instance.' },
  W515: { title: '{n} components stayed as frames', one: '1 component stayed as a frame', help: 'Create the component from the frame if you need it.' },

  /* 9xx */
  E900: {
    title: 'Something unexpected happened',
    help: 'Try again. If it repeats, copy the details and report the problem.',
    actions: ['retry'],
  },
} satisfies Record<string, MessageSpec>;

export type MessageCode = keyof typeof MESSAGES;

export function isCode(value: unknown): value is MessageCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(MESSAGES, value);
}

export function specOf(code: MessageCode): MessageSpec {
  return MESSAGES[code];
}

export function severityOf(code: MessageCode): Severity {
  return code[0] === 'E' ? 'error' : code[0] === 'W' ? 'warning' : 'notice';
}

/** Un fallo que ya sabe su codigo. El detalle es para quien lo reporte, no para la pantalla. */
export class CodedError extends Error {
  readonly code: MessageCode;
  constructor(code: MessageCode, detail?: string) {
    super(detail ?? MESSAGES[code].title);
    this.name = 'CodedError';
    this.code = code;
  }
}

/**
 * Chrome cuenta por que no se pudo en ingles y en texto libre. Se traduce aqui,
 * y lo que no se reconoce cae en el codigo que diga quien llama.
 */
const CHROME_REASONS: Array<[RegExp, MessageCode]> = [
  [/ExtensionsSettings policy|blocked by (your )?administrator/i, 'E107'],
  [/showing error page/i, 'E106'],
  [/file:\/\//i, 'E105'],
  [/chrome(-extension|-untrusted)?:\/\/|edge:\/\/|about:|devtools:|extensions gallery|webstore/i, 'E102'],
  [/receiving end does not exist|message (port|channel) closed|no tab with id|frame .*(removed|was removed)|tab was closed/i, 'E104'],
  [/cannot access|cannot be scripted/i, 'E103'],
  [/maximum allowed size|invalid string length|array buffer allocation/i, 'E204'],
];

export interface Failure {
  ok: false;
  code: MessageCode;
  error: string;
}

export function toFailure(error: unknown, fallback: MessageCode = 'E900'): Failure {
  // Los fallos cruzan de un contexto a otro como objetos sueltos, sin su clase.
  const loose = (error ?? {}) as { message?: unknown; error?: unknown };
  const detail = String(loose.message ?? loose.error ?? error);
  const own = (error as { code?: unknown } | null)?.code;
  if (isCode(own)) return { ok: false, code: own, error: detail };
  const known = CHROME_REASONS.find(([pattern]) => pattern.test(detail));
  return { ok: false, code: known?.[1] ?? fallback, error: detail };
}

/* ------------------------------------------------------------------ */
/* Avisos                                                              */
/* ------------------------------------------------------------------ */

/**
 * Los avisos viajan como texto dentro de la captura, con el codigo delante. Asi
 * el formato del archivo no cambia y las capturas antiguas se siguen leyendo.
 */
export function warn(code: MessageCode, detail: string): string {
  return `${code}: ${detail}`;
}

export interface WarningGroup {
  code: MessageCode;
  severity: Severity;
  title: string;
  help: string;
  details: string[];
}

export function parseWarning(text: string): { code: MessageCode; detail: string } {
  const match = /^([EWN]\d{3}): ([\s\S]*)$/.exec(text);
  if (match && isCode(match[1])) return { code: match[1], detail: match[2] ?? '' };
  return { code: 'W290', detail: text };
}

/** Cincuenta imagenes perdidas son un aviso, no cincuenta. */
export function groupWarnings(list: readonly unknown[]): WarningGroup[] {
  const groups = new Map<MessageCode, string[]>();
  for (const item of list) {
    const { code, detail } = parseWarning(String(item));
    groups.set(code, [...(groups.get(code) ?? []), detail]);
  }
  const rank: Record<Severity, number> = { error: 0, warning: 1, notice: 2 };
  return [...groups]
    .map(([code, details]) => {
      const spec = specOf(code);
      const title = details.length === 1 && spec.one ? spec.one : spec.title.replace('{n}', String(details.length));
      return { code, severity: severityOf(code), title, help: spec.help, details };
    })
    .sort((a, b) => rank[a.severity] - rank[b.severity] || a.code.localeCompare(b.code));
}
