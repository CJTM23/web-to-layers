/**
 * Build del plugin de Figma.
 *
 *   node build.mjs          -> dist/code.js + dist/ui.html
 *   node build.mjs --watch  -> recompila al guardar
 *
 * Figma exige que la UI sea un unico archivo HTML sin recursos externos, asi
 * que el bundle de la UI se inyecta dentro del HTML en lugar de enlazarse.
 */

import { build, context } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inlineUi } from '../ui/inline.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(here, 'dist');
const watch = process.argv.includes('--watch');

const { version } = JSON.parse(await readFile(resolve(here, 'package.json'), 'utf8'));
const buildStamp = new Date().toISOString();

const shared = {
  bundle: true,
  format: 'iife',
  logLevel: 'warning',
  legalComments: 'none',
  loader: { '.svg': 'text' },
  define: {
    __H2F_VERSION__: JSON.stringify(version),
    __H2F_BUILD__: JSON.stringify(buildStamp),
  },
  minify: !watch,
  sourcemap: false,
};

/** Empaqueta la UI y la incrusta en el HTML. */
const inlineUiPlugin = {
  name: 'inline-ui',
  setup(pluginBuild) {
    pluginBuild.onEnd(async (result) => {
      if (result.errors.length) return;
      const script = result.outputFiles?.[0]?.text ?? '';
      const html = await inlineUi(await readFile(resolve(here, 'src/ui.html'), 'utf8'), 'plugin');
      const inlined = html.replace(
        '<script src="ui.js"></script>',
        () => `<script>${script}</script>`,
      );
      if (inlined === html) {
        throw new Error('No se encontro el marcador <script src="ui.js"> en ui.html');
      }
      await writeFile(resolve(dist, 'ui.html'), inlined);
      console.log(`  ui.html  ${(inlined.length / 1024).toFixed(0)} KB`);
    });
  },
};

/**
 * El plugin no hace ninguna peticion de red: solo lee la captura que le das.
 *
 * Los dominios que un plugin declara se muestran en su ficha de la Community y
 * a los admins que aprueban plugins, asi que `none` no es solo una restriccion
 * tecnica, es la promesa que hace la ficha. Si alguien la afloja, mejor romper
 * el build que enterarse despues de publicar.
 */
async function validateManifest() {
  const manifest = JSON.parse(await readFile(resolve(here, 'manifest.json'), 'utf8'));
  const network = manifest.networkAccess ?? {};
  const domains = network.allowedDomains ?? [];
  const problems = [];

  if (domains.length !== 1 || domains[0] !== 'none') {
    problems.push(`allowedDomains debe ser exactamente ["none"], no ${JSON.stringify(domains)}`);
  }
  if (manifest.documentAccess !== 'dynamic-page') {
    problems.push('documentAccess debe ser "dynamic-page": Figma lo exige a los plugins nuevos');
  }
  if (network.devAllowedDomains?.length) {
    problems.push('devAllowedDomains deberia estar vacio: no hay nada a lo que conectarse');
  }
  if (problems.length) {
    throw new Error(`manifest.json: no se puede publicar asi:\n    - ${problems.join('\n    - ')}`);
  }
  if (!manifest.main?.startsWith('dist/') || !manifest.ui?.startsWith('dist/')) {
    throw new Error('manifest.json: main y ui deben apuntar a dist/');
  }
}

const codeOptions = {
  ...shared,
  entryPoints: [resolve(here, 'src/code.ts')],
  outfile: resolve(dist, 'code.js'),
  // El sandbox del plugin no es un navegador: sin DOM y con un motor JS propio.
  target: ['es2018'],
  platform: 'neutral',
  mainFields: ['module', 'main'],
};

const uiOptions = {
  ...shared,
  entryPoints: [resolve(here, 'src/ui.ts')],
  target: ['chrome100'],
  platform: 'browser',
  write: false,
  outfile: resolve(dist, 'ui.js'),
  plugins: [inlineUiPlugin],
};

await mkdir(dist, { recursive: true });
await validateManifest();

if (watch) {
  const codeCtx = await context(codeOptions);
  const uiCtx = await context(uiOptions);
  await Promise.all([codeCtx.watch(), uiCtx.watch()]);
  console.log('\n  Observando cambios. En Figma: Plugins > Development > Hot reload.\n');
} else {
  await build(codeOptions);
  await build(uiOptions);
  const code = await readFile(resolve(dist, 'code.js'), 'utf8');
  console.log(`  code.js  ${(code.length / 1024).toFixed(0)} KB`);
  console.log('\n  Plugin listo (sin acceso a red).');
  console.log('  En Figma: Plugins > Development > Import plugin from manifest…\n');
}
