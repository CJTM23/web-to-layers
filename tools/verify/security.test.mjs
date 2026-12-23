/**
 * Lo que una pagina hostil no debe conseguir de una captura.
 *
 *   npm run verify:security
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import dns from 'node:dns';
import http from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { allowedPrivateHosts, fetchAsset, imageType, isPrivateAddress } from '../../plugins/web-to-layers/skills/web-to-layers/scripts/fetch-asset.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const NONE = { host: null, loopback: false };
const LOCAL = { host: 'localhost', loopback: true };

let server;
let base;
let hits = 0;
before(async () => {
  server = http.createServer((request, response) => {
    hits++;
    const routes = {
      '/secret': () => response.writeHead(200, { 'content-type': 'text/plain' }).end('secret'),
      '/a.png': () => response.writeHead(200, { 'content-type': 'image/png' }).end(PNG),
      '/raw': () => response.writeHead(200, { 'content-type': 'application/octet-stream' }).end(PNG),
      '/go': () => response.writeHead(302, { location: '/a.png' }).end(),
      '/meta': () => response.writeHead(302, { location: 'http://169.254.169.254/latest' }).end(),
      '/loop': () => response.writeHead(302, { location: '/loop' }).end(),
      '/file': () => response.writeHead(302, { location: 'file:///etc/passwd' }).end(),
    };
    (routes[request.url] ?? (() => response.writeHead(404).end()))();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const get = (url, allowed = LOCAL, maxBytes = 1e6) => fetchAsset({ url, maxBytes }, { allowed });

test('reconoce las direcciones privadas', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.31.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '64:ff9b::7f00:1']) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '172.32.0.1', '1.1.1.1', '2606:4700::1111']) assert.equal(isPrivateAddress(ip), false, ip);
});

test('una pagina publica no llega a la red local, ni siquiera con imagenes', async () => {
  const start = hits;
  const { port } = server.address();
  for (const host of ['127.0.0.1', 'localhost', '2130706433', '0x7f.1', '[::ffff:127.0.0.1]']) {
    const result = await get(`http://${host}:${port}/a.png`, NONE);
    assert.deepEqual(result, { ok: false, error: 'private address not allowed' }, host);
  }
  assert.equal(hits, start, 'no debe llegar ninguna peticion');
});

test('una redireccion no salta el filtro', async () => {
  assert.equal((await get(`${base}/meta`)).error, 'private address not allowed');
  assert.equal((await get(`${base}/file`)).error, 'scheme not allowed');
  assert.equal((await get(`${base}/loop`)).error, 'too many redirects');
});

test('solo se devuelven imagenes', async () => {
  assert.equal((await get(`${base}/secret`)).error, 'not an image');
  assert.equal(imageType('text/html', PNG), null);
});

test('capturar un servidor local sigue trayendo sus imagenes', async () => {
  assert.deepEqual(await allowedPrivateHosts(`${base}/`), { host: '127.0.0.1', loopback: true });
  for (const path of ['/a.png', '/raw', '/go']) {
    assert.deepEqual(await get(base + path), { ok: true, mime: 'image/png', data: PNG.toString('base64') }, path);
  }
  assert.match((await get(`${base}/a.png`, LOCAL, 4)).error, /exceeds the limit/);
});

test('un archivo HTML no da permiso para tocar la red local', async () => {
  assert.deepEqual(await allowedPrivateHosts('file:///tmp/a.html'), NONE);
});

test('los campos secretos salen enmascarados', async () => {
  const { outputFiles } = await esbuild.build({
    entryPoints: [resolve(root, 'packages/extension/src/content/text.ts')],
    bundle: true, format: 'esm', write: false,
    alias: { '@h2f/ir': resolve(root, 'packages/ir/src/index.ts') },
  });
  const { formControlText } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
  const style = new Proxy({}, { get: (_target, key) => (key === 'getPropertyValue' ? () => '' : '') });
  const read = (tagName, type, value, autocomplete = null, extra = {}) =>
    formControlText({ tagName, type, value, placeholder: 'hint', getAttribute: () => autocomplete, ...extra }, style)?.characters;

  assert.equal(read('INPUT', 'password', 'hunter2'), '••••••••');
  assert.equal(read('INPUT', 'text', 'hunter2', 'section-a current-password'), '••••••••');
  assert.equal(read('INPUT', 'text', '4111', 'cc-number'), '••••••••');
  assert.equal(read('INPUT', 'text', '123456', 'one-time-code'), '••••••••');
  assert.equal(read('SELECT', 'select-one', '12', 'cc-exp-month', { selectedOptions: [{ text: '12' }] }), '••••••••');
  assert.equal(read('INPUT', 'password', ''), 'hint');
  assert.equal(read('INPUT', 'text', 'Ana', 'name'), 'Ana');
});

/** Compila un modulo de la extension y lo importa. */
async function load(path) {
  const { outputFiles } = await esbuild.build({
    entryPoints: [resolve(root, 'packages/extension/src', path)],
    bundle: true, format: 'esm', write: false,
    alias: { '@h2f/ir': resolve(root, 'packages/ir/src/index.ts') },
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
}

test('las direcciones pierden sus credenciales y nada mas', async () => {
  const { redactUrl, pageUrl } = await load('redact.ts');
  assert.equal(redactUrl('https://a.com/cb?code=abc&page=2'), 'https://a.com/cb?code=removed&page=2');
  assert.equal(redactUrl('https://a.com/r?reset_token=abc#access_token=x&b=1'), 'https://a.com/r?reset_token=removed#access_token=removed&b=1');
  assert.equal(redactUrl('https://a.com/#/reset?token=abc'), 'https://a.com/#/reset?token=removed');
  assert.equal(redactUrl('https://b.s3.amazonaws.com/x.png?X-Amz-Signature=9f&X-Amz-Date=1'), 'https://b.s3.amazonaws.com/x.png?X-Amz-Signature=removed&X-Amz-Date=1');
  assert.equal(redactUrl('https://ana:pw@a.com/x'), 'https://a.com/x');
  for (const same of ['https://a.com/?country_code=ES&q=a%20b#top', 'mailto:a@b.com', 'data:image/png;base64,AA?token=1']) assert.equal(redactUrl(same), same);
  assert.equal(pageUrl('https://a.com/p?user=ana#x'), 'https://a.com/p');
});

test('la extension solo mete imagenes en la captura', async () => {
  const { imageType: type } = await load('image-type.ts');
  assert.equal(type('application/json', PNG), null);
  assert.equal(type('text/html; charset=utf-8', PNG), null);
  assert.equal(type('', Buffer.from('{"a":1}')), null);
  assert.equal(type('', PNG), 'image/png');
  assert.equal(type('image/svg+xml', PNG), 'image/svg+xml');
});

test('un dominio que tambien responde con una IP publica no recibe permiso', async (t) => {
  const answers = [{ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }];
  t.mock.method(dns, 'lookup', (_host, _options, done) => done(null, answers));
  syncBuiltinESMExports();
  try {
    assert.deepEqual(await allowedPrivateHosts('https://evil.test/'), NONE);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test('la skill no apaga el sandbox por su cuenta', async () => {
  const script = await readFile(resolve(root, 'plugins/web-to-layers/skills/web-to-layers/scripts/capture.mjs'), 'utf8');
  assert.match(script, /chromiumSandbox: sandbox/);
  assert.match(script, /let sandbox = true;/);
});

test('la pagina capturada no llega a la captura de la skill', async () => {
  const script = await readFile(resolve(root, 'plugins/web-to-layers/skills/web-to-layers/scripts/capture.mjs'), 'utf8');
  assert.match(script, /Page\.createIsolatedWorld/);
  assert.match(script, /executionContextName: WORLD/);
  // Las dos cosas correrian en el mundo de la pagina.
  assert.doesNotMatch(script, /exposeFunction|exposeBinding|page\.evaluate\(/);
});

test('la skill lleva la misma mascara que la extension', async () => {
  const bundle = await readFile(resolve(root, 'plugins/web-to-layers/skills/web-to-layers/scripts/page-capture.js'), 'utf8');
  for (const name of ['isSecretField', 'redactFrames']) assert.match(bundle, new RegExp(`function ${name}\\(`));
});

test('la tipografia de la marca llega entera a cada pantalla', async () => {
  const { inlineUi } = await import('../../packages/ui/inline.mjs');
  const html = await inlineUi('<style>/* @ui */</style>', 'plugin');
  assert.match(html, /@font-face \{ font-family: "Funnel Sans";[^}]*url\("data:font\/woff2;base64,/);
  assert.ok(!html.includes('url("@font")'));
});

test('una captura grande viaja por trozos y llega identica', async () => {
  const { pack, partOf, unpack } = await load('transfer.ts');
  const doc = { stats: { nodes: 1 }, title: 'ñ 🪁'.repeat(5000), assets: { a: { data: 'A'.repeat(20 * 1024 * 1024) } } };
  const packed = pack(doc);
  assert.equal(packed.doc, undefined);
  assert.ok(packed.parts > 1);
  const pass = async (request) => JSON.parse(JSON.stringify(partOf(request)));
  assert.deepEqual(await unpack(packed, pass), doc);
  assert.equal(partOf({ type: 'h2f:part', key: packed.key, index: 0 }), null, 'entregada, se suelta');
  await assert.rejects(unpack(packed, pass), 'si falta un trozo no se da por buena');
  const small = { stats: { nodes: 1 }, assets: {} };
  assert.equal(pack(small).doc, small);
});

test('la misma imagen en varias mesas se guarda una vez', async () => {
  const { composeViewports } = await load('compose.ts');
  const capture = (width, own) => {
    const node = (id, assetId) => ({ id, assetId, rect: { x: 0, y: 0, width, height: 10 }, layout: {}, style: { fills: [{ type: 'IMAGE', assetId }] }, children: [] });
    const page = node('n1', 'img_1');
    page.children = [node('n2', 'img_2')];
    return { width, doc: { source: {}, root: page, fonts: [], warnings: [], stats: { nodes: 2, texts: 0, images: 2, skipped: 0, durationMs: 0 }, assets: { img_1: { id: 'img_1', kind: 'image', data: 'same' }, img_2: { id: 'img_2', kind: 'image', data: own } } } };
  };
  const doc = composeViewports([capture(1440, 'big'), capture(480, 'small')]);
  assert.equal(Object.keys(doc.assets).length, 3);
  const data = doc.root.children.map((board) => [board, ...board.children].map((n) => [doc.assets[n.assetId].data, doc.assets[n.style.fills[0].assetId].data]));
  assert.deepEqual(data, [[['same', 'same'], ['big', 'big']], [['same', 'same'], ['small', 'small']]]);
});
