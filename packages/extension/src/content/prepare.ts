/**
 * Preparacion de la pagina antes de medirla.
 *
 * La captura lee el DOM tal como esta en ese instante, asi que lo que la web
 * no ha renderizado todavia sencillamente no existe. Este modulo recorre la
 * pagina hasta el final para forzar la carga diferida, congela las animaciones
 * para no pillar un elemento a medio desvanecerse, y espera a que imagenes y
 * fuentes esten listas. Despues devuelve el scroll a donde estaba.
 *
 * Sobre "apagar el JavaScript": en una web moderna es contraproducente. El DOM
 * que queremos capturar lo construye ese mismo JavaScript — sin el no queda
 * pagina que medir, solo un contenedor vacio. Lo que de verdad hace falta es
 * congelar el movimiento, y eso es lo que hace `freezeAnimations`.
 */

import { warn, type CaptureOptions } from '@h2f/ir';

const MARKER = 'data-h2f-probe';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function scroller(): Element {
  return document.scrollingElement ?? document.documentElement;
}

/**
 * Congela animaciones y transiciones. Tambien desactiva el scroll suave, que
 * si no convierte cada salto en una animacion de medio segundo.
 */
function freezeAnimations(): () => void {
  // Si una captura anterior murio a medias pudo dejar su hoja de estilos
  // puesta, y la pagina se quedaria congelada para siempre.
  for (const stale of document.querySelectorAll(`style[${MARKER}]`)) stale.remove();

  const style = document.createElement('style');
  style.setAttribute(MARKER, '');
  style.textContent = `
    *, *::before, *::after {
      animation-play-state: paused !important;
      animation-delay: 0s !important;
      transition: none !important;
      content-visibility: visible !important;
      contain-intrinsic-size: auto none !important;
    }
    html { scroll-behavior: auto !important; }
  `;
  document.head.appendChild(style);

  // Las animaciones de la Web Animations API no las para el CSS.
  const animations = typeof document.getAnimations === 'function' ? document.getAnimations() : [];
  for (const animation of animations) {
    try {
      animation.pause();
    } catch {
      /* algunas animaciones no admiten pausa */
    }
  }

  return () => style.remove();
}

function primeLazyMedia(): () => void {
  const changed: Array<{ element: HTMLImageElement | HTMLIFrameElement; loading: string | null }> = [];
  for (const element of document.querySelectorAll<HTMLImageElement | HTMLIFrameElement>('img, iframe')) {
    if (element.getAttribute('loading') !== 'lazy') continue;
    changed.push({ element, loading: element.getAttribute('loading') });
    element.setAttribute('loading', 'eager');
  }

  const sources: Array<{ element: HTMLImageElement | HTMLSourceElement; src: string | null; srcset: string | null }> = [];
  for (const element of document.querySelectorAll<HTMLImageElement | HTMLSourceElement>('img, source')) {
    const lazySrc =
      element.getAttribute('data-src') ??
      element.getAttribute('data-lazy-src') ??
      element.getAttribute('data-original');
    const lazySrcset = element.getAttribute('data-srcset') ?? element.getAttribute('data-lazy-srcset');
    if (!lazySrc && !lazySrcset) continue;
    sources.push({
      element,
      src: element.getAttribute('src'),
      srcset: element.getAttribute('srcset'),
    });
    if (lazySrc) element.setAttribute('src', lazySrc);
    if (lazySrcset) element.setAttribute('srcset', lazySrcset);
  }

  return () => {
    for (const { element, loading } of changed) {
      if (loading === null) element.removeAttribute('loading');
      else element.setAttribute('loading', loading);
    }
    for (const { element, src, srcset } of sources) {
      if (src === null) element.removeAttribute('src');
      else element.setAttribute('src', src);
      if (srcset === null) element.removeAttribute('srcset');
      else element.setAttribute('srcset', srcset);
    }
  };
}

/**
 * Recorre la pagina en saltos de casi una pantalla. Para cuando deja de crecer
 * o cuando se agotan los saltos, que es la unica defensa contra el scroll
 * infinito.
 */
async function scrollThroughPage(options: CaptureOptions, warnings: string[]): Promise<void> {
  const element = scroller();
  const step = Math.max(200, Math.round(window.innerHeight * 0.85));
  let previousHeight = element.scrollHeight;
  let stuck = 0;
  let steps = 0;

  for (; steps < options.maxScrollSteps; steps++) {
    const target = window.scrollY + step;
    window.scrollTo(0, target);
    await wait(options.scrollSettleMs);

    const atBottom = window.scrollY + window.innerHeight >= element.scrollHeight - 4;
    const grew = element.scrollHeight > previousHeight + 4;
    previousHeight = element.scrollHeight;

    if (atBottom && !grew) {
      // Una espera extra por si el contenido infinito tarda en responder.
      await wait(options.scrollSettleMs * 2);
      if (element.scrollHeight <= previousHeight + 4) break;
      previousHeight = element.scrollHeight;
    }
    if (Math.abs(window.scrollY - target) > step / 2) {
      // La pagina no se ha movido lo pedido: contenedor con scroll propio o
      // scroll bloqueado. Insistir no lleva a ningun sitio.
      if (++stuck >= 2) break;
    } else {
      stuck = 0;
    }
  }

  if (steps >= options.maxScrollSteps) {
    warnings.push(warn('W217', `Stopped after ${options.maxScrollSteps} scroll steps.`));
  }
}

/** Espera a que las imagenes visibles terminen de decodificarse. */
async function waitForImages(timeoutMs: number): Promise<void> {
  const pending = Array.from(document.images)
    .filter((image) => !image.complete && image.currentSrc)
    .map((image) => image.decode().catch(() => undefined));
  if (!pending.length) return;
  await Promise.race([Promise.all(pending), wait(timeoutMs)]);
}

async function waitForFonts(timeoutMs: number): Promise<void> {
  if (!document.fonts?.ready) return;
  await Promise.race([document.fonts.ready.catch(() => undefined), wait(timeoutMs)]);
}

export interface PreparedPage {
  /** Devuelve la pagina al estado en que estaba. */
  restore: () => void;
  warnings: string[];
}

/**
 * Sube al origen la ventana y todo contenedor con scroll propio.
 *
 * Se hace en dos pasadas con una espera en medio: subir la ventana puede
 * revelar contenido que a su vez trae mas contenedores desplazados.
 */
async function resetScroll(): Promise<void> {
  for (let vuelta = 0; vuelta < 2; vuelta++) {
    window.scrollTo(0, 0);
    const raiz = scroller();
    raiz.scrollTop = 0;
    raiz.scrollLeft = 0;
    let movidos = 0;
    for (const element of document.querySelectorAll('*')) {
      if (element.scrollTop > 0 || element.scrollLeft > 0) {
        element.scrollTop = 0;
        element.scrollLeft = 0;
        movidos++;
      }
    }
    if (vuelta === 0 || movidos) await wait(120);
    if (!movidos && window.scrollY === 0) break;
  }
}

/**
 * Deja la pagina lista para medir y devuelve como restaurarla.
 *
 * Termina siempre con el scroll en el origen: las coordenadas de los elementos
 * `position: fixed` dependen de donde este la pagina, y capturar una cabecera
 * fija a mitad del documento la colocaria flotando en medio del diseno.
 */
export async function preparePage(
  options: CaptureOptions,
  onPhase?: (phase: string) => void,
): Promise<PreparedPage> {
  const warnings: string[] = [];
  const originalScroll = { x: window.scrollX, y: window.scrollY };

  // Al origen antes que nada, y antes de congelar.
  //
  // Ya se volvia al origen, pero al final: primero se congelaba y se recorria
  // la pagina, y solo despues se subia. Capturar desde la mitad salia mal por
  // dos motivos distintos. Uno, las paginas que reaccionan al scroll —barras
  // que se encogen, secciones que aparecen, elementos que se pegan arriba—
  // estaban en ese estado al congelarlas, y se quedaban congeladas asi. Dos,
  // muchas de estas paginas llevan su propio contenedor con scroll interno, y
  // `window.scrollTo` no lo toca.
  //
  // Asi que primero se sube todo —la ventana y cualquier contenedor que este
  // desplazado—, se le da tiempo a la pagina a rehacerse, se recorre sin
  // congelar para que carguen las secciones lazy, y despues se congela lo que
  // quede en movimiento.
  await resetScroll();
  const restoreLazy = primeLazyMedia();
  let unfreeze: () => void = () => undefined;

  if (options.autoScroll) {
    onPhase?.('Scrolling the page…');
    try {
      await scrollThroughPage(options, warnings);
    } catch (error) {
      warnings.push(warn('W217', error instanceof Error ? error.message : String(error)));
    }
    await resetScroll();
    await wait(options.scrollSettleMs);
  }

  unfreeze = options.freezeAnimations ? freezeAnimations() : () => undefined;

  onPhase?.('Esperando imagenes y fuentes…');
  await waitForImages(3000);
  await waitForFonts(2000);

  return {
    warnings,
    restore: () => {
      unfreeze();
      restoreLazy();
      window.scrollTo(originalScroll.x, originalScroll.y);
    },
  };
}
