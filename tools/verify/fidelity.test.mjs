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

async function importPage(children, options = {}, page = frame(box(0, 0, 1000, 600), children)) {
  const { figma, __html__, record } = createFigmaStub();
  const sandbox = { figma, __html__, console, setTimeout, clearTimeout, Uint8Array };
  sandbox.globalThis = sandbox;
  createContext(sandbox);
  runInContext(await readFile(resolve(root, 'packages/figma-plugin/dist/code.js'), 'utf8'), sandbox);
  const base = JSON.parse(await readFile(resolve(root, 'examples/demo-capture.h2f.json'), 'utf8'));
  await figma.ui.onmessage({ type: 'import', doc: { ...base, root: page, assets: {}, fonts: [], warnings: [], stats: { ...base.stats, nodes: 10 } }, options });
  const texts = new Map();
  const walk = (node) => { if (node.type === 'TEXT') texts.set(node.characters, node); node.children?.forEach(walk); };
  record.page.children.forEach(walk);
  texts.top = record.page.children;
  return texts;
}
// Lo que mide el doble: 0,55 del cuerpo por letra.
const natural = (text) => text.length * 20 * 0.55;

const hugs = (node) => {
  assert.equal(node.textAutoResize, 'WIDTH_AND_HEIGHT', node.characters);
  assert.notEqual(node.layoutSizingHorizontal, 'FILL', node.characters);
};

test('un enlace de una linea se ajusta y sigue centrado en su caja alta', async () => {
  const names = ['Personas', 'Empresas', 'Recursos'];
  const texts = await importPage(names.map((name, i) => label(name, box(i * 150, 0, natural(name) - 1, 90), { lines: 1 })), { createStyles: true, styleMinUses: 2 });
  for (const name of names) {
    hugs(texts.get(name));
    assert.equal(texts.get(name).y, 31);
  }
});

test('un texto estirado al limite se ajusta, tambien en una captura antigua', async () => {
  for (const lines of [1, undefined]) {
    const child = label('Inicio', box(4, 0, natural('Inicio'), 28), { lines, autoResize: 'HEIGHT' }, { sizingHorizontal: 'FILL' });
    hugs((await importPage([frame(box(0, 0, natural('Inicio') + 8, 28), [child], { mode: 'VERTICAL', padding: [0, 4, 0, 4] })])).get('Inicio'));
  }
});

test('al ajustarse, un texto centrado sigue centrado', async () => {
  const child = label('Hola', box(0, 0, 400, 28), { lines: 1, textAlignHorizontal: 'CENTER' }, { sizingHorizontal: 'FILL' });
  const node = (await importPage([frame(box(0, 0, 400, 28), [child], { mode: 'VERTICAL' })])).get('Hola');
  hugs(node);
  assert.equal(node.parent.counterAxisAlignItems, 'CENTER');
});

test('un texto que empuja a su vecino conserva el hueco', async () => {
  const child = label('Hola', box(0, 0, 300, 28), { lines: 1 }, { sizingHorizontal: 'FILL' });
  const icon = frame(box(300, 0, 28, 28), []);
  const node = (await importPage([frame(box(0, 0, 328, 28), [child, icon], { mode: 'HORIZONTAL' })])).get('Hola');
  assert.equal(node.width, 300);
  assert.equal(node.layoutSizingHorizontal, 'FILL');
});

test('un parrafo conserva su ancho y ajusta el alto', async () => {
  const words = 'uno dos tres cuatro cinco seis';
  const node = (await importPage([label(words, box(0, 0, 200, 56), { lines: 2 })])).get(words);
  assert.deepEqual([node.width, node.textAutoResize], [200, 'HEIGHT']);
});

test('en una repeticion con un texto mas largo tampoco se parte', async () => {
  const card = (name, y) => frame(box(0, y, 200, 28), [label(name, box(0, y, 200, 28), { lines: 1 }, { sizingHorizontal: 'FILL' })], { mode: 'VERTICAL' });
  const texts = await importPage([card('Uno', 0), card('Una mucho mas', 40)], { componentMinNodes: 2, componentMinRepeats: 2 });
  hugs(texts.get('Una mucho mas'));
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

test('los enlaces del texto se pueden dejar fuera, y cada repeticion lleva el suyo', async () => {
  const link = (url, y) => {
    const node = label('Ver mas', box(0, y, 200, 28), { lines: 1 });
    node.text.segments[0].link = url;
    return node;
  };
  const cards = () => [0, 40].map((y) => frame(box(0, y, 200, 28), [link(`https://example.com/${y}`, y)], { mode: 'VERTICAL' }));
  const options = { componentMinNodes: 2, componentMinRepeats: 2 };
  const last = (node) => node.hyperlinks.at(-1)?.value.value;
  assert.equal(last((await importPage(cards(), options)).get('Ver mas')), 'https://example.com/40');
  assert.equal(last((await importPage([link('https://example.com/a', 0)], { importLinks: false })).get('Ver mas')), undefined);
  assert.equal(last((await importPage([link('https://example.com/a', 0)])).get('Ver mas')), 'https://example.com/a');
});

test('dos tableros identicos no convierten la pagina en un componente', async () => {
  const card = (y) => frame(box(0, y, 200, 60), [label('Titulo', box(0, y, 200, 28)), label('Detalle', box(0, y + 30, 200, 28))], { mode: 'VERTICAL' });
  const board = (x) => frame(box(x, 0, 400, 300), [frame(box(x, 0, 400, 300), [card(0), card(80), card(160)], { mode: 'VERTICAL' })], { mode: 'VERTICAL' });
  const boards = { ...frame(box(0, 0, 900, 300), [board(0), board(500)]), id: 'viewports' };
  const { top } = await importPage([], { createComponents: true, componentMinNodes: 3, componentMinRepeats: 2 }, boards);
  const types = [];
  const walk = (node) => { types.push([node.type, node.width]); node.children?.forEach(walk); };
  top.forEach(walk);
  const reused = types.filter(([type]) => type === 'COMPONENT' || type === 'INSTANCE');
  assert.ok(reused.length >= 6, 'las tarjetas si se repiten');
  assert.ok(reused.every(([, width]) => width <= 200), 'pero la pagina no');
});

test('dos tarjetas con el texto de otro color no son el mismo componente', async () => {
  const card = (y, r) => {
    const title = label(`Titulo ${y}`, box(0, y, 200, 28));
    title.text.segments[0].fills = [{ type: 'SOLID', color: { r, g: r, b: r }, opacity: 1 }];
    return frame(box(0, y, 200, 60), [title, label(`Detalle ${y}`, box(0, y + 30, 200, 28))], { mode: 'VERTICAL' });
  };
  const options = { createComponents: true, componentMinNodes: 3, componentMinRepeats: 2 };
  const kinds = async (cards) => (await importPage(cards, options)).top.flatMap(function all(node) { return [node.type, ...(node.children ?? []).flatMap(all)]; });
  assert.ok((await kinds([card(0, 0), card(80, 0)])).includes('INSTANCE'));
  assert.ok(!(await kinds([card(0, 0), card(80, 1)])).includes('INSTANCE'));
});
