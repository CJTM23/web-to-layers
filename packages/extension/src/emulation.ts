/**
 * Emulacion via protocolo de depuracion.
 *
 * Hay dos cosas que una extension no puede fingir desde la pagina: el ancho del
 * viewport y `prefers-color-scheme`. Las media queries responden al viewport de
 * verdad, y el esquema de color lo decide el sistema operativo — reescribir
 * `matchMedia` engana al JavaScript de la pagina pero no a su CSS, que es
 * justamente lo que se captura.
 *
 * El protocolo de depuracion si puede con las dos, y es lo unico que puede. El
 * precio es visible: mientras dura la sesion, Chrome deja una barra amarilla
 * diciendo que la extension esta depurando el navegador. Por eso se engancha al
 * empezar la captura y se suelta al terminar, y por eso nada de esto se toca si
 * el usuario no pide varios anchos o varios temas.
 *
 * Que no se pueda enganchar es normal y no es un error: basta con que el propio
 * usuario tenga las DevTools abiertas en esa pestana. Ahi se sigue adelante con
 * lo que se pueda —la ventana se puede redimensionar a mano— y se avisa.
 */

export type Theme = 'browser' | 'light' | 'dark';

const PROTOCOL = '1.3';

export class Emulator {
  private attached = false;

  constructor(private tabId: number) {}

  /** Intenta abrir la sesion. Devuelve si se pudo. */
  async attach(): Promise<boolean> {
    if (this.attached) return true;
    try {
      await chrome.debugger.attach({ tabId: this.tabId }, PROTOCOL);
      this.attached = true;
      return true;
    } catch {
      return false;
    }
  }

  get active(): boolean {
    return this.attached;
  }

  private async send(method: string, params: Record<string, unknown>): Promise<boolean> {
    if (!this.attached) return false;
    try {
      await chrome.debugger.sendCommand({ tabId: this.tabId }, method, params);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Fija el ancho del viewport sin tocar la ventana.
   *
   * El alto va a 0 a proposito: el protocolo lo interpreta como "el que ya
   * tenia", y asi no se pierde el alto real de la ventana, que es el que decide
   * cuanto contenido hay que desplazar para que cargue lo diferido.
   */
  async setWidth(width: number): Promise<boolean> {
    return this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height: 0,
      deviceScaleFactor: 0,
      mobile: false,
    });
  }

  async clearWidth(): Promise<void> {
    await this.send('Emulation.clearDeviceMetricsOverride', {});
  }

  /** `browser` deja el tema del sistema, que es lo que ya hacia la captura. */
  async setTheme(theme: Theme): Promise<boolean> {
    const features =
      theme === 'browser' ? [] : [{ name: 'prefers-color-scheme', value: theme }];
    return this.send('Emulation.setEmulatedMedia', { features });
  }

  /**
   * Suelta la pestana. Se llama pase lo que pase: una sesion abierta deja la
   * barra amarilla puesta y el viewport falseado hasta que se recargue.
   */
  async detach(): Promise<void> {
    if (!this.attached) return;
    await this.setTheme('browser');
    await this.clearWidth();
    try {
      await chrome.debugger.detach({ tabId: this.tabId });
    } catch {
      /* la pestana se cerro, o Chrome ya nos habia soltado */
    }
    this.attached = false;
  }
}
