/**
 * Lo que una pagina hostil no debe conseguir de una captura.
 *
 *   npm run verify:security
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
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

test('la skill lleva la misma mascara que la extension', async () => {
  const bundle = await readFile(resolve(root, 'plugins/web-to-layers/skills/web-to-layers/scripts/page-capture.js'), 'utf8');
  assert.match(bundle, /isSecretField\(input\)/);
});
