/** Bienvenida: elegir camino y recorrerlo. La direccion guarda el camino (#claude, #chrome, #figma). */
import { artOf, ROUTES, type Route } from './routes';

const $ = (id: string): HTMLElement => document.getElementById(id)!;

function el(tag: string, className = '', text = ''): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

let current: Route | null = null;
let step = 0;

for (const route of ROUTES) {
  const tab = el('a', '', route.name) as HTMLAnchorElement;
  tab.href = `#${route.id}`;
  $('tabs').append(tab);

  const door = el('a', 'door') as HTMLAnchorElement;
  door.href = `#${route.id}`;
  door.dataset.route = route.id;
  const copy = el('div');
  copy.append(el('b', '', route.title), el('p', '', route.lead));
  // La escena que mejor cuenta cada camino, no siempre la primera.
  const scene = { claude: 1, chrome: 1, figma: 2 }[route.id];
  door.append(artOf(route.steps[scene]!.art), copy, el('span', 'go', `Start with ${route.name}`));
  $('doors').append(door);
}

async function copyText(button: HTMLElement, text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Select it';
  }
  setTimeout(() => { button.textContent = 'Copy'; }, 1600);
}

function show(): void {
  if (!current) return;
  const route = current;
  const last = step === route.steps.length - 1;
  $('scene').replaceChildren(artOf(route.steps[step]!.art));
  $('steps').replaceChildren(
    ...route.steps.map((item, index) => {
      const row = el('li');
      const head = el('button', 'pick') as HTMLButtonElement;
      head.type = 'button';
      head.append(el('i', '', String(index + 1)), el('span', '', item.title));
      head.setAttribute('aria-expanded', String(index === step));
      head.addEventListener('click', () => { step = index; show(); });
      const more = el('div', 'more');
      more.append(el('p', '', item.text));
      if (item.code) {
        const box = el('div', 'cmd');
        const button = el('button', '', 'Copy') as HTMLButtonElement;
        button.type = 'button';
        button.addEventListener('click', () => void copyText(button, item.code!));
        box.append(el('span', '', item.code), button);
        more.append(box);
      }
      if (!last) {
        const next = el('button', 'next', 'Next step') as HTMLButtonElement;
        next.type = 'button';
        next.addEventListener('click', () => { step++; show(); });
        more.append(next);
      }
      if (index === step) row.dataset.on = '';
      row.append(head, more);
      return row;
    }),
  );
}

function route(): void {
  current = ROUTES.find(({ id }) => `#${id}` === location.hash) ?? null;
  step = 0;
  $('choose').hidden = Boolean(current);
  $('walk').hidden = !current;
  if (current) document.body.dataset.route = current.id;
  else delete document.body.dataset.route;
  $('tabs').querySelectorAll('a').forEach((tab, index) => {
    if (ROUTES[index] === current) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
  if (!current) return;
  $('title').textContent = current.title;
  $('lead').textContent = current.lead;
  show();
}

addEventListener('hashchange', route);
route();
