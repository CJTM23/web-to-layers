/**
 * UI del plugin (iframe).
 *
 * Aqui vive lo que el hilo principal de Figma no puede hacer: leer archivos y
 * escuchar el portapapeles. Cuando hay un documento valido se manda al hilo
 * principal para construirlo.
 */

import {
  CodedError,
  groupWarnings,
  isCode,
  IR_VERSION,
  toFailure,
  versionError,
  type ErrorAction,
  type ImportOptions,
  type IRDocument,
  type MessageCode,
} from '@h2f/ir';
import { hydrateIcons } from '../../ui/src/icons';
import { clearNotice, renderNotice, renderWarnings } from '../../ui/src/notice';
import { startOnboarding } from '../../ui/src/onboarding';
import { SAMPLE_DOCUMENT } from './sample';

hydrateIcons();

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const els = {
  drop: $<HTMLDivElement>('drop'),
  file: $<HTMLInputElement>('file'),
  paste: $<HTMLTextAreaElement>('paste'),
  importBtn: $<HTMLButtonElement>('import'),
  clearBtn: $<HTMLButtonElement>('clear'),
  bar: $<HTMLDivElement>('bar'),
  status: $<HTMLDivElement>('status'),
  notice: $<HTMLDivElement>('notice'),
  done: $<HTMLDivElement>('done'),
  doneHead: $<HTMLElement>('done-head'),
  doneText: $<HTMLParagraphElement>('done-text'),
  stats: $<HTMLDivElement>('stats'),
  warnings: $<HTMLDivElement>('warnings'),
  viewport: $<HTMLInputElement>('opt-viewport'),
  autolayout: $<HTMLInputElement>('opt-autolayout'),
  components: $<HTMLInputElement>('opt-components'),
  styles: $<HTMLInputElement>('opt-styles'),
  images: $<HTMLInputElement>('opt-images'),
  links: $<HTMLInputElement>('opt-links'),
  repeats: $<HTMLInputElement>('opt-repeats'),
  uses: $<HTMLInputElement>('opt-uses'),
  font: $<HTMLInputElement>('opt-font'),
  onboarding: $<HTMLElement>('onboarding'),
  guide: $<HTMLButtonElement>('guide'),
  build: $<HTMLParagraphElement>('build'),
};

/** Los inyecta esbuild en cada compilacion. */
declare const __H2F_VERSION__: string;
declare const __H2F_BUILD__: string;

els.build.textContent = `v${__H2F_VERSION__} · build ${__H2F_BUILD__.slice(5, 16).replace('T', ' ')}`;

let doc: IRDocument | null = null;

/* ------------------------------------------------------------------ */
/* Estado visible                                                      */
/* ------------------------------------------------------------------ */

function status(text: string, kind: 'info' | 'ok' = 'info'): void {
  els.status.textContent = text;
  els.status.className = kind === 'info' ? '' : kind;
}

function run(action: ErrorAction): void {
  if (action === 'clear') return clearAll();
  if (action === 'file') return els.file.click();
  if (action === 'retry') return runImport();
}

/** El iframe del plugin no tiene permiso de portapapeles: queda el camino antiguo. */
async function copyText(text: string): Promise<boolean> {
  const field = document.createElement('textarea');
  field.value = text;
  field.style.cssText = 'position:fixed;opacity:0';
  document.body.append(field);
  field.select();
  const copied = document.execCommand('copy');
  field.remove();
  return copied;
}

/** Quita cualquier resultado anterior: solo se ve lo ultimo que paso. */
function resetResult(): void {
  els.stats.replaceChildren();
  els.warnings.replaceChildren();
  els.done.hidden = true;
  document.body.dataset.state = 'idle';
  clearNotice(els.notice);
  setProgress(null);
  status('');
}

function fail(code: MessageCode, detail = ''): void {
  resetResult();
  if (code[1] === '4') document.body.dataset.state = 'blocked';
  renderNotice(els.notice, code, { detail, version: __H2F_VERSION__, run, copy: copyText });
}

function succeed(title: string, help: string): void {
  clearNotice(els.notice);
  document.body.dataset.state = 'idle';
  status('');
  els.doneHead.textContent = title;
  els.doneText.textContent = help;
  els.done.hidden = false;
}

function setProgress(value: number | null): void {
  const bar = els.bar.firstElementChild as HTMLElement;
  if (value === null) {
    els.bar.classList.remove('on');
    return;
  }
  els.bar.classList.add('on');
  bar.style.width = `${Math.max(2, Math.min(100, value * 100))}%`;
}

/**
 * Todo lo que se pinta aqui sale de un JSON que puede venir de cualquier sitio
 * —lo pega o lo arrastra el usuario, y bien puede habérselo pasado alguien—,
 * asi que se construye el DOM en lugar de concatenar HTML. Con plantillas, un
 * `source.url` como `<img src=x onerror=…>` se ejecutaba dentro del iframe del
 * plugin.
 */
function part(className: string, text: string): HTMLElement {
  const node = document.createElement('span');
  node.className = className;
  node.textContent = text;
  return node;
}

/**
 * Cifra arriba, etiqueta debajo: el dato manda y la etiqueta lo explica.
 * `wide` ocupa la fila entera, que es lo que necesita el origen: un dominio no
 * cabe en una columna de 87px y truncarlo lo deja inservible.
 */
function chip(value: string, label: string, opts: { wide?: boolean; unit?: string } = {}): HTMLElement {
  const stat = document.createElement('div');
  stat.className = opts.wide ? 'stat wide' : 'stat';
  const v = part('v', value);
  // La unidad, fuera de la monoespaciada: con cifras tabulares el espacio antes
  // de "s" sale del ancho de un digito y abre un hueco raro.
  if (opts.unit) v.append(part('u', opts.unit));
  stat.append(v, part('k', label));
  return stat;
}

/** El JSON no esta tipado en tiempo de ejecucion: un contador puede llegar como texto. */
function count(value: unknown): string {
  return Number.isFinite(Number(value)) ? String(Number(value)) : '?';
}

function describe(captured: IRDocument): void {
  const assets = Object.keys(captured.assets).length;
  let host = String(captured.source?.url ?? '');
  try {
    host = new URL(host).hostname.replace(/^www\./, '');
  } catch {
    /* url no estandar: se muestra tal cual, ya como texto */
  }
  els.stats.replaceChildren(
    chip(host, 'source', { wide: true }),
    chip(count(captured.stats?.nodes), 'layers'),
    chip(count(captured.stats?.texts), 'text'),
    chip(String(assets), 'assets'),
  );
  renderWarnings(els.warnings, groupWarnings(captured.warnings ?? []));
}

/* ------------------------------------------------------------------ */
/* Carga de documentos                                                 */
/* ------------------------------------------------------------------ */

function accept(candidate: unknown, source: string): void {
  try {
    const parsed = candidate as IRDocument;
    if (!parsed || typeof parsed !== 'object') throw new CodedError('E401', 'Not a JSON object.');
    if (parsed.version !== IR_VERSION) {
      throw versionError(parsed.version);
    }
    if (!parsed.root) throw new CodedError('E402', 'The root node is missing.');
    doc = parsed;
    els.importBtn.disabled = false;
    describe(parsed);
    succeed('Ready to import', `Read from ${source}.`);
  } catch (error) {
    doc = null;
    els.importBtn.disabled = true;
    const failure = toFailure(error, 'E402');
    fail(failure.code, failure.error);
  }
}

function acceptText(text: string, source: string): void {
  if (!text.trim()) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    doc = null;
    els.importBtn.disabled = true;
    // Empieza como una captura pero no cierra: se corto por el camino. Decir
    // "no es una captura" mandaria a buscar el problema donde no esta.
    const cut = /^\s*\{\s*"version"\s*:/.test(text);
    return fail(cut ? 'E406' : 'E401', error instanceof Error ? error.message : '');
  }
  accept(parsed, source);
}

async function acceptFile(file: File): Promise<void> {
  status(`Reading ${file.name}…`);
  try {
    acceptText(await file.text(), file.name);
  } catch (error) {
    fail('E405', error instanceof Error ? error.message : '');
  }
}

/* ------------------------------------------------------------------ */
/* Opciones                                                            */
/* ------------------------------------------------------------------ */

function readOptions(): Partial<ImportOptions> {
  return {
    clipToViewport: els.viewport.checked,
    useAutoLayout: els.autolayout.checked,
    createComponents: els.components.checked,
    createStyles: els.styles.checked,
    importImages: els.images.checked,
    importLinks: els.links.checked,
    componentMinRepeats: Math.max(2, Number(els.repeats.value) || 2),
    styleMinUses: Math.max(2, Number(els.uses.value) || 3),
    fallbackFont: els.font.value.trim() || 'Inter',
  };
}

function applyOptions(options: Partial<ImportOptions>): void {
  els.viewport.checked = options.clipToViewport ?? false;
  els.autolayout.checked = options.useAutoLayout ?? true;
  els.components.checked = options.createComponents ?? true;
  els.styles.checked = options.createStyles ?? true;
  els.images.checked = options.importImages ?? true;
  els.links.checked = options.importLinks ?? true;
  els.repeats.value = String(options.componentMinRepeats ?? 2);
  els.uses.value = String(options.styleMinUses ?? 3);
  els.font.value = options.fallbackFont ?? 'Inter';
}

function saveSettings(): void {
  parent.postMessage(
    {
      pluginMessage: {
        type: 'save-settings',
        options: readOptions(),
      },
    },
    '*',
  );
}

/* ------------------------------------------------------------------ */
/* Importacion                                                         */
/* ------------------------------------------------------------------ */

function runImport(): void {
  if (!doc) return;
  els.importBtn.disabled = true;
  resetResult();
  setProgress(0.02);
  status('Importing…');
  saveSettings();
  parent.postMessage(
    { pluginMessage: { type: 'import', doc, options: readOptions() } },
    '*',
  );
}

/* ------------------------------------------------------------------ */
/* Eventos                                                             */
/* ------------------------------------------------------------------ */

/**
 * El "ya lo tengo" se guarda en el hilo principal, que es quien tiene
 * `clientStorage`; aqui solo se pide.
 */
function dismissIntro(): void {
  parent.postMessage({ pluginMessage: { type: 'intro-seen' } }, '*');
}

function openGuide(): void {
  startOnboarding(els.onboarding, {
    sample: () => accept(SAMPLE_DOCUMENT, 'the sample'),
    done: dismissIntro,
    copy: copyText,
  });
}
els.guide.addEventListener('click', openGuide);

els.drop.addEventListener('click', () => els.file.click());
// Es un div con un click, no un boton, asi que el teclado no llegaba a la
// accion principal del plugin. Con role/tabindex en el marcado, aqui solo
// falta responder a las teclas que activan un boton.
els.drop.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  els.file.click();
});
els.file.addEventListener('change', () => {
  const file = els.file.files?.[0];
  if (file) void acceptFile(file);
});

for (const event of ['dragenter', 'dragover'] as const) {
  els.drop.addEventListener(event, (e) => {
    e.preventDefault();
    els.drop.classList.add('hot');
  });
}
for (const event of ['dragleave', 'drop'] as const) {
  els.drop.addEventListener(event, () => els.drop.classList.remove('hot'));
}
els.drop.addEventListener('drop', (event) => {
  event.preventDefault();
  const file = event.dataTransfer?.files?.[0];
  if (file) void acceptFile(file);
});

/** A partir de aqui, dibujar el texto en la caja congela el panel. */
const DRAW_LIMIT = 100_000;

/** Deja que el navegador pinte antes de ponerse con algo largo. */
const painted = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

// Lo lento de pegar una captura grande no es leerla: es que la caja intente
// dibujar millones de letras. Se recoge el texto y en la caja va un resumen.
els.paste.addEventListener('paste', (event) => {
  const text = event.clipboardData?.getData('text/plain') ?? '';
  if (text.length < DRAW_LIMIT) return;
  event.preventDefault();
  resetResult();
  els.paste.value = `Capture pasted, ${(text.length / 1024 / 1024).toFixed(1)} MB`;
  status('Reading the capture…');
  void painted().then(() => acceptText(text, 'the clipboard'));
});
els.paste.addEventListener('input', () => {
  const text = els.paste.value;
  if (text.length > 40) acceptText(text, 'the clipboard');
});

els.importBtn.addEventListener('click', runImport);
function clearAll(): void {
  doc = null;
  els.paste.value = '';
  els.file.value = '';
  els.importBtn.disabled = true;
  resetResult();
}
els.clearBtn.addEventListener('click', clearAll);
for (const input of [
  els.viewport,
  els.autolayout,
  els.components,
  els.styles,
  els.images,
  els.links,
  els.repeats,
  els.uses,
  els.font,
]) {
  input.addEventListener('change', saveSettings);
}

/* ------------------------------------------------------------------ */
/* Mensajes del hilo principal                                         */
/* ------------------------------------------------------------------ */

interface Summary {
  frames: number;
  texts: number;
  images: number;
  vectors: number;
  components: number;
  instances: number;
  reflowed: number;
  paintStyles: number;
  textStyles: number;
  durationMs: number;
}

window.addEventListener('message', (event: MessageEvent) => {
  const message = event.data?.pluginMessage;
  if (!message) return;

  if (message.type === 'settings') {
    applyOptions(message.options ?? {});
    if (!message.introSeen) openGuide();
    return;
  }

  if (message.type === 'progress') {
    status(message.phase);
    setProgress(message.total ? (message.done ?? 0) / message.total : 0.1);
    return;
  }

  if (message.type === 'done') {
    const summary = message.summary as Summary;
    setProgress(null);
    els.importBtn.disabled = !doc;
    const chips: Array<[string, string]> = [
      [count(summary.frames), 'frames'],
      [count(summary.texts), 'text'],
      [count(summary.images + summary.vectors), 'graphics'],
      [count(summary.components), 'components'],
      [count(summary.instances), 'instances'],
      [count(summary.paintStyles + summary.textStyles), 'styles'],
      // Solo aparece si la fuente sustituta obligo a reajustar cajas de texto:
      // es la senal de que conviene instalar la tipografia original.
      ...(summary.reflowed
        ? ([[count(summary.reflowed), 'reflowed']] as Array<[string, string]>)
        : []),
    ];
    els.stats.replaceChildren(
      ...chips.map(([value, label]) =>
        chip(value, label),
      ),
    );
    const groups = groupWarnings(message.warnings as string[]);
    renderWarnings(els.warnings, groups);
    const review = groups.length === 1 ? 'There is one thing to review below.' : `There are ${groups.length} things to review below.`;
    succeed('Your layers are ready', `They are selected on the canvas.${groups.length ? ` ${review}` : ''}`);
    // El panel mide 580px y la entrada ocupa la mitad de arriba: sin esto, el
    // resumen de lo que acaba de pasar queda fuera de la vista.
    els.done.scrollIntoView({ block: 'nearest' });
    return;
  }

  if (message.type === 'error') {
    setProgress(null);
    els.importBtn.disabled = !doc;
    fail(isCode(message.code) ? message.code : 'E502', String(message.message ?? ''));
  }
});

parent.postMessage({ pluginMessage: { type: 'ui-ready' } }, '*');
