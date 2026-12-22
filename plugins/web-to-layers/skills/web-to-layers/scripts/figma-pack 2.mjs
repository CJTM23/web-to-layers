#!/usr/bin/env node
/**
 * Pack a capture so that it can be imported through a Figma connector.
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 *   node figma-pack.mjs page.h2f.json [--out page.figma.png]
 *   node figma-pack.mjs --code <imageHash> <nodeId>
 *
 * A connector call holds far less than a capture does, but it can upload an
 * image. So the capture and the importer travel in a private chunk of a small
 * PNG. The second form prints the short script that unpacks it inside Figma.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const LIMIT = 10 * 1024 * 1024;
const args = process.argv.slice(2);
const fail = (message) => { console.error(`error: ${message}`); process.exit(1); };

if (args[0] === '--code') {
  const [, hash, node] = args;
  if (!/^[0-9a-f]{40}$/.test(hash ?? '') || !/^\d+:\d+$/.test(node ?? '')) fail('--code takes the imageHash and the placedOnNodeId of the upload');
  const loader = await readFile(join(here, 'figma-loader.js'), 'utf8');
  console.log(loader.replace('__HASH__', hash).replace('__NODE__', node));
  process.exit(0);
}

const at = args.indexOf('--out');
const out = at >= 0 ? args.splice(at, 2)[1] : undefined;
const input = args[0];
if (!input) fail('pass a .h2f.json file');
const doc = JSON.parse(await readFile(input, 'utf8'));
if (!doc?.root || !doc?.source) fail(`${input} is not a capture`);
const code = await readFile(join(here, 'figma-importer.js'), 'utf8');

const table = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (bytes) => {
  let c = 0xffffffff;
  for (const byte of bytes) c = table[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const size = Buffer.alloc(4);
  const sum = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([size, body, sum]);
};

// Plain ASCII, because the Figma runtime has no text decoder.
const ascii = JSON.stringify({ code, doc }).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const header = Buffer.from([0, 0, 0, 8, 0, 0, 0, 8, 8, 2, 0, 0, 0]);
const row = Buffer.from([0, ...Array(8).fill([79, 47, 234]).flat()]);
const png = Buffer.concat([
  Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
  chunk('IHDR', header),
  chunk('IDAT', deflateSync(Buffer.concat(Array(8).fill(row)))),
  chunk('wtLr', Buffer.from(ascii, 'latin1')),
  chunk('IEND', Buffer.alloc(0)),
]);
if (png.length > LIMIT) fail(`this capture needs ${(png.length / 1048576).toFixed(1)} MB and Figma takes 10 MB. Capture fewer widths or themes, or one part with --selector.`);
const file = out ?? input.replace(/(\.h2f)?\.json$/, '') + '.figma.png';
await writeFile(file, png);
console.log(JSON.stringify({ file, bytes: png.length, title: doc.source.title, layers: doc.stats?.nodes }, null, 2));
