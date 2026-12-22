/**
 * Prepara lo que se sube a cada tienda.
 *
 *   npm run stores
 *
 * El zip lleva manifest.json en la raiz, que es donde lo buscan Chrome y Edge.
 */
import { execFileSync } from 'node:child_process';
import { copyFile, cp, mkdir, readFile, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'release');
const store = (file) => resolve(root, 'store', file);

execFileSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });
await rm(out, { recursive: true, force: true });
for (const dir of ['chrome', 'edge', 'figma']) await mkdir(resolve(out, dir), { recursive: true });

const staged = resolve(out, '.extension');
await cp(resolve(root, 'packages/extension/dist'), staged, { recursive: true, filter: (path) => !path.endsWith('.DS_Store') });
await copyFile(resolve(root, 'LICENSE'), resolve(staged, 'LICENSE'));
execFileSync('zip', ['-qrX', resolve(out, 'web-to-layers-extension.zip'), '.'], { cwd: staged });
await rm(staged, { recursive: true });

await copyFile(store('icon-extension-store-128.png'), resolve(out, 'chrome/icon-128.png'));
for (const file of ['store-screenshot-1-chrome.png', 'store-screenshot-2-figma.png', 'store-screenshot-3-widths.png']) {
  await copyFile(store(file), resolve(out, 'chrome', file));
}
await copyFile(store('store-promo-tile-440x280.png'), resolve(out, 'chrome/promo-tile-440x280.png'));
await copyFile(store('icon-extension-300.png'), resolve(out, 'edge/logo-300.png'));
await copyFile(store('icon-plugin-128.png'), resolve(out, 'figma/icon-128.png'));
await copyFile(store('figma-community-thumbnail-1920x1080.png'), resolve(out, 'figma/thumbnail-1920x1080.png'));
await cp(store('figma-carousel'), resolve(out, 'figma/carousel'), { recursive: true });
await copyFile(resolve(root, 'docs/store-listing.md'), resolve(out, 'store-listing.md'));

const { version } = JSON.parse(await readFile(resolve(root, 'packages/extension/dist/manifest.json'), 'utf8'));
console.log(`\n  release/ lista con la version ${version}`);
