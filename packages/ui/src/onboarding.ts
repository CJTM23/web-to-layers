/** El recorrido dentro del panel del plugin: elegir de donde viene la pagina y tres pasos. */
import { icon } from './icons';
import { artOf, ROUTES, type Route } from './routes';

function el(tag: string, className = '', text = ''): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(className: string, text: string, run: () => void): HTMLButtonElement {
  const node = el('button', className, text) as HTMLButtonElement;
  node.type = 'button';
  node.addEventListener('click', run);
  return node;
}

export interface OnboardingOptions {
  sample: () => void;
  done: () => void;
  copy: (text: string) => Promise<boolean>;
}

export function startOnboarding(host: HTMLElement, options: OnboardingOptions): void {
  const finish = (): void => { host.hidden = true; options.done(); };

  const choose = (): void => {
    host.dataset.route = 'figma';
    const figma = ROUTES.find(({ id }) => id === 'figma')!;
    const scene = el('div', 'onb-scene');
    scene.append(artOf(figma.steps[2]!.art));
    const body = el('div', 'onb-body');
    body.append(el('h1', '', 'Bring a web page into this file'), el('p', 'sub', 'Where will your pages come from?'));
    const list = el('div', 'onb-list');
    for (const id of ['chrome', 'claude'] as const) {
      const route = ROUTES.find((item) => item.id === id)!;
      const row = button('onb-pick', '', () => walk(route, 0));
      row.dataset.route = id;
      const words = el('span');
      words.append(el('b', '', id === 'chrome' ? 'From Chrome' : 'From Claude'), el('span', 'sub', route.lead));
      const badge = el('i');
      badge.append(icon(id === 'chrome' ? 'capture' : 'file', 20));
      row.append(badge, words);
      list.append(row);
    }
    const foot = el('div', 'onb-foot');
    foot.append(button('', 'Try a sample', () => { finish(); options.sample(); }), button('link', 'I already have a capture', finish));
    body.append(list, foot);
    host.replaceChildren(scene, body);
  };

  const walk = (route: Route, index: number): void => {
    host.dataset.route = route.id;
    const step = route.steps[index]!;
    const last = index === route.steps.length - 1;
    const scene = el('div', 'onb-scene');
    scene.append(artOf(step.art));
    const body = el('div', 'onb-body');
    body.append(el('p', 'sub', `Step ${index + 1} of ${route.steps.length}`), el('h1', '', step.title), el('p', 'onb-text', step.text));
    if (step.code) {
      const code = step.code;
      const box = el('div', 'onb-code');
      const copy = button('', 'Copy', async () => {
        copy.textContent = (await options.copy(code)) ? 'Copied' : 'Select it';
        setTimeout(() => { copy.textContent = 'Copy'; }, 1600);
      });
      box.append(el('span', '', code), copy);
      body.append(box);
    }
    const foot = el('div', 'onb-foot row');
    foot.append(
      button('', 'Back', () => (index ? walk(route, index - 1) : choose())),
      button('primary', last ? 'Import a capture' : 'Next', () => (last ? finish() : walk(route, index + 1))),
    );
    body.append(foot);
    host.replaceChildren(scene, body);
  };

  host.hidden = false;
  choose();
}
