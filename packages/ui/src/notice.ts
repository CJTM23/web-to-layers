/** El aviso que usan la extension y el plugin: misma forma, mismos codigos. */
import { severityOf, specOf, type ErrorAction, type MessageCode, type Severity, type WarningGroup } from '../../ir/src/errors';
import { icon } from './icons';

const ACTION_LABELS: Record<ErrorAction, string> = {
  retry: 'Try again',
  reload: 'Reload the page',
  pick: 'Pick another element',
  copy: 'Copy again',
  save: 'Save as a file',
  file: 'Choose a file',
  clear: 'Clear',
};

function el(tag: string, className: string, text = ''): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

const tone = (severity: Severity): string => (severity === 'notice' ? 'info' : severity);

export interface NoticeOptions {
  /** Texto tecnico original. No se ensena: se copia. */
  detail?: string;
  help?: string;
  title?: string;
  version: string;
  run: (action: ErrorAction) => void;
  copy: (text: string) => Promise<boolean>;
}

/**
 * Un solo aviso bloqueante a la vez, y siempre en el mismo orden: que paso, que
 * hacer, el boton para hacerlo y, al final, el codigo para quien pida ayuda.
 */
export function renderNotice(host: HTMLElement, code: MessageCode, options: NoticeOptions): void {
  const spec = specOf(code);
  const severity = severityOf(code);
  host.className = `notice ${tone(severity)}`;
  host.setAttribute('role', severity === 'error' ? 'alert' : 'status');

  const body = el('div', 'notice-body');
  body.append(el('b', 'notice-title', options.title ?? spec.title), el('p', 'notice-help', options.help ?? spec.help));

  if (spec.actions?.length) {
    const row = el('div', 'notice-actions');
    spec.actions.forEach((action, index) => {
      const button = el('button', index ? '' : 'strong', ACTION_LABELS[action]) as HTMLButtonElement;
      button.type = 'button';
      button.addEventListener('click', () => options.run(action));
      row.append(button);
    });
    body.append(row);
  }

  const foot = el('div', 'notice-foot');
  foot.append(el('span', 'code', code));
  if (severity === 'error') {
    const copy = el('button', 'link', 'Copy details') as HTMLButtonElement;
    copy.type = 'button';
    copy.addEventListener('click', async () => {
      const text = `Web to Layers ${options.version}\n${code}: ${spec.title}\n${options.detail ?? ''}`.trim();
      copy.textContent = (await options.copy(text)) ? 'Copied' : 'Could not copy';
      setTimeout(() => { copy.textContent = 'Copy details'; }, 1600);
    });
    foot.append(copy);
  }
  body.append(foot);
  host.replaceChildren(icon(severity, 20), body);
  host.hidden = false;
}

export function clearNotice(host: HTMLElement): void {
  host.hidden = true;
  host.replaceChildren();
}

/** Los avisos del resultado, agrupados: una linea por causa, y el detalle al abrirla. */
export function renderWarnings(host: HTMLElement, groups: WarningGroup[]): void {
  host.replaceChildren(
    ...groups.map((group) => {
      const row = document.createElement('details');
      row.className = `finding ${tone(group.severity)}`;
      const head = document.createElement('summary');
      head.append(icon(group.severity, 16), el('span', 'finding-title', group.title), el('span', 'code', group.code), icon('chevron', 14));
      const list = el('ul', '');
      for (const detail of group.details.slice(0, 5)) if (detail) list.append(el('li', '', detail));
      if (group.details.length > 5) list.append(el('li', '', `and ${group.details.length - 5} more`));
      row.append(head, el('p', '', group.help));
      if (list.childElementCount) row.append(list);
      return row;
    }),
  );
}
