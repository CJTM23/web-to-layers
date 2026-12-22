/**
 * Lo que descolocaba una importacion: textos que se parten, estilos que
 * deshacen el ajuste y bloques centrados que acaban a la izquierda.
 *
 *   npm run verify:fidelity   (despues de compilar el plugin)
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import esbuild from 'esbuild';
import { createFigmaStub } from './figma-stub.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const box = (x, y, width, height) => ({ x, y, width, height });
const layout = (extra = {}) => ({
  mode: 'NONE', wrap: false, itemSpacing: 0, counterAxisSpacing: 0, padding: [0, 0, 0, 0], primaryAxisAlign: 'MIN',
  counterAxisAlign: 'MIN', sizingHorizontal: 'FIXED', sizingVertical: 'FIXED', absolute: false, clip: false,
  constraints: { h: 'MIN', v: 'MIN' }, origin: 'none', ...extra,
});
const style = () => ({ opacity: 1, visible: true, fills: [], cornerRadius: [0, 0, 0, 0], effects: [], rotation: 0 });
let ids = 0;
const frame = (rect, children, extra) => ({ id: `n${++ids}`, name: 'f', tag: 'div', kind: 'frame', rect, layout: layout(extra), style: style(), children });
const label = (characters, rect, text = {}, extra) => ({
  id: `n${++ids}`, name: characters, tag: '#text', kind: 'text', rect, layout: layout(extra), style: style(), children: [],
  text: {
    characters, textAlignHorizontal: 'LEFT', textAlignVertical: 'CENTER', autoResize: 'NONE', paragraphSpacing: 0,
    segments: [{ start: 0, end: characters.length, font: { family: 'Inter', weight: 400, italic: false }, fontSize: 20, fills: [], letterSpacing: 0, lineHeight: { unit: 'PIXELS', value: 28 }, textCase: 'ORIGINAL', textDecoration: 'NONE' }],
    ...text,
  },
});

async function importPage(children, options = {}) {
  const { figma, __html__, record } = createFigmaStub();
  const sandbox = { figma, __html__, console, setTimeout, clearTimeout, Uint8Array };
  sandbox.globalThis = sandbox;
  createContext(sandbox);
  runInContext(await readFile(resolve(root, 'packages/figma-plugin/dist/code.js'), 'utf8'), sandbox);
  const base = JSON.parse(await readFile(resolve(root, 'examples/demo-capture.h2f.json'), 'utf8'));
  const page = frame(box(0, 0, 1000, 600), children);
  await figma.ui.onmessage({ type: 'import', doc: { ...base, root: page, assets: {}, fonts: [], warnings: [], stats: { ...base.stats, nodes: 10 } }, options });
  const texts = new Map();
  const walk = (node) => { if (node.type === 'TEXT') texts.set(node.characters, node); node.children?.forEach(walk); };
  record.page.children.forEach(walk);
  return texts;
}
// Lo que mide el doble: 0,55 del cuerpo por letra.
const natural = (text) => text.length * 20 * 0.55;

test('un enlace de una linea no se parte aunque su caja sea alta o le falten decimas', async () => {
  const names = ['Personas', 'Empresas', 'Recursos'];
  const texts = await importPage(names.map((name, i) => label(name, box(i * 150, 0, natural(name) - 1, 90), { lines: 1 })), { createStyles: true, styleMinUses: 2 });
  for (const name of names) {
    const node = texts.get(name);
    assert.ok(node.width >= natural(name), `${name}: ${node.width}`);
    assert.equal(node.height, 90, 'conserva la caja para seguir centrado en vertical');
  }
});

test('estirado al contenedor tampoco se parte', async () => {
  const child = label('Ingresar', box(40, 12, natural('Ingresar') - 1, 28), { lines: 1, autoResize: 'HEIGHT' }, { sizingHorizontal: 'FILL' });
  const node = (await importPage([frame(box(0, 0, 167, 52), [child], { mode: 'VERTICAL', padding: [12, 40, 12, 40] })])).get('Ingresar');
  assert.notEqual(node.layoutSizingHorizontal, 'FILL');
  assert.ok(node.width >= natural('Ingresar'));
});

test('el estilo de texto no deshace un texto encogido', async () => {
  const words = 'uno dos tres cuatro cinco';
  const texts = await importPage([0, 1, 2].map((i) => label(`${words}${i}`, box(0, i * 60, natural(`${words}0`) / 2 - 4, 56), { lines: 2 })), { createStyles: true, styleMinUses: 2, createComponents: false });
  for (const node of texts.values()) if (/^uno/.test(node.characters)) {
    assert.ok(node.fontSize < 20, 'encogido');
    assert.equal(node.textStyleId, undefined, 'el estilo le devolveria su tamano');
  }
});

test('el auto-layout no mueve lo que el CSS habia colocado con margenes', async () => {
  const { outputFiles } = await esbuild.build({ entryPoints: [resolve(root, 'packages/extension/src/content/layout.ts')], bundle: true, write: false, format: 'esm', alias: { '@h2f/ir': resolve(root, 'packages/ir/src/index.ts') } });
  const { resolveLayout } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
  const css = (extra) => ({ display: 'flex', flexDirection: 'row', flexWrap: 'nowrap', justifyContent: 'normal', alignItems: 'normal', columnGap: 'normal', rowGap: 'normal', paddingTop: '0px', paddingRight: '0px', paddingBottom: '0px', paddingLeft: '0px', ...extra });
  const solve = (extra, rects) => resolveLayout({ rect: box(0, 0, 1000, 200), style: css(extra), tolerance: 4, infer: true, children: rects.map((rect) => ({ rect, style: css(), absolute: false })) });

  const centered = solve({ flexDirection: 'column' }, [box(200, 0, 600, 200)]);
  assert.deepEqual([centered.mode, centered.counterAxisAlign], ['VERTICAL', 'CENTER'], 'margin: 0 auto');
  assert.equal(solve({}, [box(0, 0, 100, 200), box(140, 0, 100, 200), box(900, 0, 100, 200)]).mode, 'NONE', 'margin-left: auto');
  assert.equal(solve({ justifyContent: 'space-around' }, [box(400, 0, 200, 200)]).primaryAxisAlign, 'CENTER', 'space-around con uno solo');
  const plain = solve({ columnGap: '20px' }, [box(0, 0, 100, 200), box(120, 0, 100, 200)]);
  assert.deepEqual([plain.mode, plain.itemSpacing, plain.primaryAxisAlign], ['HORIZONTAL', 20, 'MIN']);
});
