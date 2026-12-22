/**
 * Selector visual de elementos: resalta lo que hay bajo el cursor y devuelve
 * el elemento en el que se hace clic. Con las flechas arriba/abajo se sube o
 * baja por el arbol antes de confirmar, que es lo que hace falta para agarrar
 * "la tarjeta entera" y no solo el titulo.
 *
 * Corre en cada marco por separado, porque los eventos de raton de un <iframe>
 * los recibe el documento de dentro y no el de fuera. Sin esto, al pasar el
 * cursor sobre un marco el recuadro se quedaba congelado sobre el <iframe> y el
 * clic se lo llevaba la pagina de dentro.
 */

const OVERLAY_ATTR = 'data-h2f-overlay';

export interface PickResult {
  element: Element;
}

let active: (() => void) | null = null;

export function isPicking(): boolean {
  return active !== null;
}

export function cancelPick(): void {
  active?.();
}

export function pickElement(showHint = true): Promise<Element | null> {
  cancelPick();

  return new Promise((resolve) => {
    const box = document.createElement('div');
    box.setAttribute(OVERLAY_ATTR, '');
    Object.assign(box.style, {
      position: 'fixed',
      zIndex: '2147483647',
      pointerEvents: 'none',
      border: '2px solid #0d99ff',
      background: 'rgba(13, 153, 255, 0.12)',
      borderRadius: '2px',
      transition: 'all 60ms ease-out',
      boxSizing: 'border-box',
    } as Partial<CSSStyleDeclaration>);

    const label = document.createElement('div');
    label.setAttribute(OVERLAY_ATTR, '');
    Object.assign(label.style, {
      position: 'fixed',
      zIndex: '2147483647',
      pointerEvents: 'none',
      background: '#0d99ff',
      color: '#fff',
      font: '500 11px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace',
      padding: '2px 6px',
      borderRadius: '3px',
      whiteSpace: 'nowrap',
      boxShadow: '0 2px 8px rgba(0,0,0,.25)',
    } as Partial<CSSStyleDeclaration>);

    const hint = document.createElement('div');
    hint.setAttribute(OVERLAY_ATTR, '');
    hint.textContent = 'Click to capture · ↑↓ adjust selection · Esc to cancel';
    Object.assign(hint.style, {
      position: 'fixed',
      left: '50%',
      bottom: '24px',
      transform: 'translateX(-50%)',
      zIndex: '2147483647',
      pointerEvents: 'none',
      background: 'rgba(17,17,17,.92)',
      color: '#fff',
      font: '500 12px/1.6 system-ui, sans-serif',
      padding: '8px 14px',
      borderRadius: '999px',
      boxShadow: '0 4px 16px rgba(0,0,0,.3)',
    } as Partial<CSSStyleDeclaration>);

    // La pista solo la pinta el marco principal: una por marco llenaria la
    // pantalla de banderolas repetidas.
    document.documentElement.append(box, label);
    if (showHint) document.documentElement.append(hint);

    let current: Element | null = null;

    const paint = (element: Element | null) => {
      current = element;
      if (!element) {
        box.style.display = 'none';
        label.style.display = 'none';
        return;
      }
      const rect = element.getBoundingClientRect();
      box.style.display = 'block';
      box.style.left = `${rect.left}px`;
      box.style.top = `${rect.top}px`;
      box.style.width = `${rect.width}px`;
      box.style.height = `${rect.height}px`;

      const tag = element.tagName.toLowerCase();
      const className =
        typeof element.className === 'string' ? element.className.trim().split(/\s+/)[0] : '';
      label.style.display = 'block';
      label.textContent = `${tag}${className ? `.${className}` : ''} · ${Math.round(rect.width)}×${Math.round(rect.height)}`;
      const above = rect.top > 24;
      label.style.left = `${Math.max(4, rect.left)}px`;
      label.style.top = above ? `${rect.top - 22}px` : `${rect.bottom + 4}px`;
    };

    const onMove = (event: MouseEvent) => {
      const element = document.elementFromPoint(event.clientX, event.clientY);
      if (!element || element.hasAttribute(OVERLAY_ATTR)) return;
      // Sobre un marco manda el selector de dentro, que si recibe el raton.
      // Marcar el <iframe> desde fuera solo tapa lo que el otro esta pintando.
      const tag = element.tagName.toLowerCase();
      if (tag === 'iframe' || tag === 'frame') {
        paint(null);
        return;
      }
      paint(element);
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finish(null);
        return;
      }
      if (event.key === 'ArrowUp' && current?.parentElement) {
        event.preventDefault();
        paint(current.parentElement);
      }
      if (event.key === 'ArrowDown' && current?.firstElementChild) {
        event.preventDefault();
        paint(current.firstElementChild);
      }
      if (event.key === 'Enter' && current) {
        event.preventDefault();
        finish(current);
      }
    };

    const onClick = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const element = document.elementFromPoint(event.clientX, event.clientY);
      finish(element && !element.hasAttribute(OVERLAY_ATTR) ? element : current);
    };

    const cleanup = () => {
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKey, true);
      box.remove();
      label.remove();
      hint.remove();
      active = null;
    };

    const finish = (element: Element | null) => {
      cleanup();
      resolve(element);
    };

    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
    active = () => finish(null);
  });
}
