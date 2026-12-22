/** Mete en cada HTML lo comun: estilos, tipografia, marca y onboarding. */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { iconSvg } from '../../tools/icons/icon.mjs';

const here = dirname(fileURLToPath(import.meta.url));

export async function inlineUi(html, variant) {
  const font = (await readFile(resolve(here, 'fonts/funnel-sans.woff2'))).toString('base64');
  const css = (await readFile(resolve(here, 'src/ui.css'), 'utf8')).replace('@font', `data:font/woff2;base64,${font}`);
  if (!html.includes('/* @ui */')) throw new Error('Falta el marcador /* @ui */ en el HTML');
  return html.replace('/* @ui */', () => css).replace('<!-- @mark -->', () => iconSvg(variant, 128, 28));
}
