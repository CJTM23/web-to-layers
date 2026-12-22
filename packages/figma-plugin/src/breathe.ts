/**
 * El hilo del plugin es el mismo que mueve el lienzo: mientras trabaja sin
 * parar, Figma no responde. Devolver el control por tiempo, y no por numero de
 * capas, cuesta poco cuando las capas son ligeras y llega a tiempo cuando no.
 */
const SLICE_MS = 40;
let resumed = Date.now();

export async function breathe(): Promise<void> {
  if (Date.now() - resumed < SLICE_MS) return;
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  resumed = Date.now();
}
