/**
 * Downloads the images a captured page refers to.
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * The page picks the URL and reads the answer, and this runs outside the
 * browser, so CORS does not protect anything here. Two rules make up for it:
 * only images are handed back, and private addresses are refused unless the
 * person asked to capture that same machine. The address is checked while
 * connecting, on every redirect, so a name that changes its DNS answer between
 * the check and the request gains nothing.
 */
import { lookup as dnsLookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { promisify } from 'node:util';
import { brotliDecompress, gunzip, inflate } from 'node:zlib';

const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 20000;

const listOf = (family, ranges) => {
  const list = new BlockList();
  for (const range of ranges) {
    const [address, bits] = range.split('/');
    list.addSubnet(address, Number(bits), family);
  }
  return list;
};
// Two lists on purpose: a shared one matches IPv4 against the mapped IPv6 range.
const PRIVATE_V4 = listOf('ipv4', [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12',
  '192.0.0.0/24', '192.168.0.0/16', '198.18.0.0/15', '224.0.0.0/4', '240.0.0.0/4',
]);
const PRIVATE_V6 = listOf('ipv6', [
  '::/96', '::ffff:0:0/96', '64:ff9b::/96', '64:ff9b:1::/48', '2002::/16', 'fc00::/7', 'fe80::/10', 'fec0::/10', 'ff00::/8',
]);

export function isPrivateAddress(address) {
  const family = isIP(address);
  if (family === 4) return PRIVATE_V4.check(address, 'ipv4');
  if (family === 6) return PRIVATE_V6.check(address.split('%')[0], 'ipv6');
  return true;
}

const isLoopback = (address) => address === '::1' || address.startsWith('127.');
const hostOf = (url) => new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase();

/** Which private addresses this capture may reach: only those of the page the person named. */
export async function allowedPrivateHosts(target) {
  const none = { host: null, loopback: false };
  if (!/^https?:/i.test(target)) return none;
  const host = hostOf(target);
  try {
    const found = await promisify(dnsLookup)(host, { all: true });
    // A name that also answers with a public address is somebody else's: no pass.
    if (!found.length || !found.every(({ address }) => isPrivateAddress(address))) return none;
    return { host, loopback: found.every(({ address }) => isLoopback(address)) };
  } catch {
    return none;
  }
}

function mayConnect(address, host, allowed) {
  if (!isPrivateAddress(address)) return true;
  return host === allowed.host || (allowed.loopback && isLoopback(address));
}

/** One request, connected to an address that has already been checked. */
function requestOnce(url, { allowed, maxBytes, userAgent, signal }) {
  const host = hostOf(url);
  const refused = () => new Error('private address not allowed');
  if (isIP(host) && !mayConnect(host, host, allowed)) throw refused();

  const lookup = (name, options, done) => {
    dnsLookup(name, { ...options, all: true }, (error, found) => {
      if (error) return done(error);
      if (!found.length || found.some(({ address }) => !mayConnect(address, host, allowed))) return done(refused());
      return options.all ? done(null, found) : done(null, found[0].address, found[0].family);
    });
  };

  return new Promise((resolve, reject) => {
    const headers = { accept: 'image/*,*/*;q=0.8', 'accept-encoding': 'identity' };
    if (userAgent) headers['user-agent'] = userAgent;
    const client = url.startsWith('https:') ? https : http;
    client.get(url, { lookup, headers, signal, agent: false }, (response) => {
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > maxBytes) return response.destroy(new Error(`asset exceeds the limit of ${Math.round(maxBytes / 1024)} KB`));
        return chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
}

/** Some servers send compressed files even when asked not to. */
async function decoded(body, encoding, maxOutputLength) {
  const decoder = { gzip: gunzip, 'x-gzip': gunzip, br: brotliDecompress, deflate: inflate }[encoding];
  return decoder ? promisify(decoder)(body, { maxOutputLength }) : body;
}

/** Image type, trusting the bytes only when the server does not name one. */
export function imageType(contentType, body) {
  const mime = (contentType ?? '').split(';')[0].trim().toLowerCase();
  if (mime.startsWith('image/')) return mime;
  if (mime && mime !== 'application/octet-stream' && mime !== 'binary/octet-stream') return null;
  const head = body.subarray(0, 12).toString('latin1');
  if (head.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (head.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (/^GIF8[79]a/.test(head)) return 'image/gif';
  if (/^RIFF[\s\S]{4}WEBP/.test(head)) return 'image/webp';
  if (/^[\s\S]{4}ftypavi[fs]/.test(head)) return 'image/avif';
  return null;
}

export async function fetchAsset(message, { allowed, userAgent }) {
  try {
    const maxBytes = Math.min(Number(message?.maxBytes) || 0, 64 * 1024 * 1024);
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    let url = new URL(String(message?.url)).href;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!/^https?:/.test(url)) return { ok: false, error: 'scheme not allowed' };
      const { status, headers, body } = await requestOnce(url, { allowed, maxBytes, userAgent, signal });
      if ([301, 302, 303, 307, 308].includes(status) && headers.location) {
        url = new URL(headers.location, url).href;
        continue;
      }
      if (status < 200 || status >= 300) return { ok: false, error: `HTTP ${status}` };
      const data = await decoded(body, headers['content-encoding'], maxBytes);
      const mime = imageType(headers['content-type'], data);
      if (!mime) return { ok: false, error: 'not an image' };
      return mime.includes('svg') ? { ok: true, mime, svg: data.toString('utf8') } : { ok: true, mime, data: data.toString('base64') };
    }
    return { ok: false, error: 'too many redirects' };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}
