/**
 * Cambio de ancho de la ventana para capturar a varios tamanos.
 *
 * Un responsive no se puede falsear estrechando la pagina con CSS: las media
 * queries responden al ancho del *viewport*, no al de un contenedor, asi que
 * una pagina metida a la fuerza en 480px sigue sirviendo el diseno de
 * escritorio. La unica forma de que el navegador se lo crea es que el viewport
 * mida de verdad lo que decimos.
 *
 * Se hace redimensionando la ventana, que no pide ningun permiso extra. La
 * alternativa —`chrome.debugger` y `Emulation.setDeviceMetricsOverride`— es mas
 * precisa y no mueve nada por pantalla, pero deja una barra amarilla de "esta
 * depurando este navegador" durante toda la captura y es un permiso que la
 * tienda mira con lupa. Para lo que hace esto no compensa.
 */

/** Anchos que ofrece el popup. El primero es el que ya tiene la ventana. */
export const VIEWPORT_PRESETS = [1920, 1440, 1024, 768, 480];

export interface WindowBounds {
  width?: number;
  height?: number;
  left?: number;
  top?: number;
  state?: chrome.windows.windowStateEnum;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Mide el viewport del contenido y el hueco que se lleva el marco del navegador. */
async function measure(tabId: number): Promise<{ inner: number; frame: number } | null> {
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => ({ inner: window.innerWidth, frame: window.outerWidth - window.innerWidth }),
    });
    return (result?.result as { inner: number; frame: number }) ?? null;
  } catch {
    return null;
  }
}

/**
 * Deja la ventana con `width` pixeles de viewport y devuelve el ancho que se
 * consiguio de verdad.
 *
 * Puede no ser el pedido: una ventana no baja del ancho minimo del sistema ni
 * pasa del de la pantalla. Se devuelve el real para que la mesa de trabajo se
 * llame como lo que se capturo y no como lo que se queria capturar.
 */
export async function setViewportWidth(
  tabId: number,
  windowId: number,
  width: number,
): Promise<number> {
  const before = await measure(tabId);
  if (!before) return width;

  // Una ventana maximizada ignora `width`; hay que sacarla de ese estado antes.
  await update(windowId, { state: 'normal' });
  await wait(120);

  let frame = before.frame;
  // Dos pasadas: la primera coloca, la segunda corrige el marco cuando el
  // sistema no da exactamente lo pedido (barras, escalado, bordes).
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!(await update(windowId, { width: Math.round(width + frame) }))) break;
    await wait(180);
    const now = await measure(tabId);
    if (!now) break;
    if (Math.abs(now.inner - width) <= 1) return now.inner;
    frame = now.frame;
    if (attempt === 1) return now.inner;
  }

  const final = await measure(tabId);
  return final?.inner ?? before.inner;
}

/**
 * Mueve la ventana y dice si el navegador lo acepto.
 *
 * Chrome rechaza cualquier caja que se salga de la pantalla —"bounds must be at
 * least 50% within visible screen space"— y lo hace lanzando. Pedir 1920 en un
 * portatil de 1440 es de lo mas normal, asi que esto no puede ser una
 * excepcion que tumbe la captura entera: se anota que no se pudo y se sigue con
 * el ancho que haya.
 */
async function update(windowId: number, bounds: WindowBounds): Promise<boolean> {
  try {
    await chrome.windows.update(windowId, bounds);
    return true;
  } catch {
    return false;
  }
}

/** Devuelve la ventana a como estaba antes de la captura. */
export async function restoreWindow(windowId: number, bounds: WindowBounds): Promise<void> {
  try {
    if (bounds.state && bounds.state !== 'normal') {
      await chrome.windows.update(windowId, { state: bounds.state });
      return;
    }
    await chrome.windows.update(windowId, {
      width: bounds.width,
      height: bounds.height,
      left: bounds.left,
      top: bounds.top,
    });
  } catch {
    /* la ventana se cerro durante la captura */
  }
}
