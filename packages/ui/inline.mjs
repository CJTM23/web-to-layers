/** Mete en cada HTML lo comun: estilos, tipografia, marca y onboarding. */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { iconSvg } from '../../tools/icons/icon.mjs';

const here = dirname(fileURLToPath(import.meta.url));

export async function inlineUi(html, variant) {
  const font = (await readFile(resolve(here, 'fonts/funnel-sans.woff2'))).toString('base64');
  // Con `url("@font")` entero: un '@font' suelto acierta antes en '@font-face' y rompe la regla.
  const css = (await readFile(resolve(here, 'src/ui.css'), 'utf8')).replace('url("@font")', `url("data:font/woff2;base64,${font}")`);
  if (!css.includes('@font-face') || !css.includes('data:font/woff2')) throw new Error('La tipografia no llego al CSS');
  if (!html.includes('/* @ui */')) throw new Error('Falta el marcador /* @ui */ en el HTML');
  return html.replace('/* @ui */', () => css).replace('<!-- @mark -->', () => iconSvg(variant, 128, 28));
}
