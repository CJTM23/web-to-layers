/**
 * Build de la extension.
 *
 *   node build.mjs          -> compila a dist/
 *   node build.mjs --watch  -> recompila al guardar
 *
 * Genera tres bundles independientes (popup, content, background) porque MV3
 * los carga en contextos distintos, copia el manifest y el HTML, y dibuja los
 * iconos PNG a partir de la marca compartida en tools/icons.
 *
 * El manifest de origen vive en src/ junto al popup.html, y no en la raiz del
 * paquete, por una razon practica: Chrome carga carpetas, no archivos, y con un
 * manifest.json a la vista en la raiz es facil senalarle el directorio
 * equivocado. Al hacerlo, encuentra un manifest valido pero ningun script
 * compilado y falla con "no se ha podido cargar el script en segundo plano".
 * Ahora la unica carpeta con un manifest.json es dist/, que es la que hay que
 * cargar.
 */

import { build, context } from 'esbuild';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { makeIcon } from '../../tools/icons/icon.mjs';
import { inlineUi } from '../ui/inline.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(here, 'dist');
const watch = process.argv.includes('--watch');

// Sello unico por compilacion: permite que el content script recien inyectado
// releve al de la version anterior que siga vivo en una pestana abierta.
const buildStamp = new Date().toISOString();

// La version sale del package.json y no de una constante escrita a mano, que es
// como la anterior se quedo en 0.1.0 mientras todo lo demas avanzaba.
const { version } = JSON.parse(await readFile(resolve(here, 'package.json'), 'utf8'));

const shared = {
  bundle: true,
  format: 'iife',
  define: {
    __H2F_BUILD__: JSON.stringify(buildStamp),
    __H2F_VERSION__: JSON.stringify(version),
  },
  target: ['chrome116'],
  platform: 'browser',
  sourcemap: watch ? 'inline' : false,
  minify: !watch,
  logLevel: 'info',
  legalComments: 'none',
  loader: { '.svg': 'text' },
};

const entries = [
  { in: resolve(here, 'src/content/index.ts'), out: resolve(dist, 'content.js') },
  { in: resolve(here, 'src/popup.ts'), out: resolve(dist, 'popup.js') },
  { in: resolve(here, '../ui/src/welcome.ts'), out: resolve(dist, 'welcome.js') },
  { in: resolve(here, 'src/background.ts'), out: resolve(dist, 'background.js'), format: 'esm' },
];

/* ---------------- copia de estaticos ---------------- */

async function copyStatic() {
  await mkdir(resolve(dist, 'icons'), { recursive: true });
  await cp(resolve(here, 'src/manifest.json'), resolve(dist, 'manifest.json'));
  await writeFile(resolve(dist, 'popup.html'), await inlineUi(await readFile(resolve(here, 'src/popup.html'), 'utf8'), 'extension'));
  await writeFile(resolve(dist, 'welcome.html'), await inlineUi(await readFile(resolve(here, '../ui/src/welcome.html'), 'utf8'), 'app'));
  for (const size of [16, 32, 48, 128]) {
    await writeFile(resolve(dist, `icons/icon${size}.png`), makeIcon(size, 'extension'));
  }
  const manifest = JSON.parse(await readFile(resolve(here, 'src/manifest.json'), 'utf8'));
  // Subir el package.json y olvidar el manifest es la forma clasica de subir a
  // la tienda un paquete que dice ser la version que ya estaba publicada.
  if (manifest.version !== version) {
    throw new Error(
      `src/manifest.json dice ${manifest.version} y package.json dice ${version}: tienen que coincidir`,
    );
  }
  console.log(`  manifest ${manifest.version} · ${manifest.permissions.length} permisos`);
}

/* ---------------- run ---------------- */

await mkdir(dist, { recursive: true });
await copyStatic();

for (const entry of entries) {
  const options = {
    ...shared,
    format: entry.format ?? shared.format,
    entryPoints: [entry.in],
    outfile: entry.out,
  };
  if (watch) {
    const ctx = await context(options);
    await ctx.watch();
  } else {
    await build(options);
  }
}

if (watch) {
  console.log('\n  Observando cambios. Recarga la extension en chrome://extensions tras cada build.\n');
} else {
  console.log('\n  Extension lista en packages/extension/dist\n');
}
