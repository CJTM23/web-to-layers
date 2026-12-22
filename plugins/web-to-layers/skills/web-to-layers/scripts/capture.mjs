#!/usr/bin/env node
/**
 * Capture a rendered page as a .h2f.json file for the Web to Layers Figma plugin.
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 *   node capture.mjs <url | file.html> [--out page.h2f.json] [--width 1440,768,480]
 *                    [--theme light,dark] [--selector "#hero"] [--ignore "#cookies,.ads"]
 *                    [--wait 1000] [--screenshot page.png]
 *
 * Network use: the page itself, and the images that page refers to. Nothing else.
 */
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { composeViewports } from './compose.mjs';

const here = dirname(fileURLToPath(import.meta.url));

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

const KNOWN = ['out', 'width', 'theme', 'selector', 'ignore', 'wait', 'screenshot'];
const options = {};
let target;
for (let i = 2; i < process.argv.length; i++) {
  const arg = process.argv[i];
  if (!arg.startsWith('--')) { target ??= arg; continue; }
  const [name, inline] = arg.slice(2).split(/=(.*)/s);
  if (!KNOWN.includes(name)) fail(`unknown option --${name}. Options: ${KNOWN.map((k) => `--${k}`).join(' ')}`);
  options[name] = inline ?? process.argv[++i];
  if (options[name] === undefined) fail(`--${name} needs a value`);
}
if (!target) fail('pass a URL or an HTML file');

const list = (value) => (value ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const widths = list(options.width ?? '1440').map(Number);
if (!widths.length || widths.some((w) => !Number.isInteger(w) || w < 240 || w > 3840)) fail('--width takes whole numbers from 240 to 3840');
const themes = list(options.theme ?? 'browser');
if (themes.some((t) => !['browser', 'light', 'dark'].includes(t))) fail('--theme takes light, dark or browser');

let url = target;
if (!/^https?:\/\//i.test(target)) {
  const path = resolve(target);
  if (!existsSync(path)) fail(`no such file: ${path}`);
  url = pathToFileURL(path).href;
}

/** Playwright from the project, this folder, or the global install. */
async function loadPlaywright() {
  const bases = [join(process.cwd(), 'x.js'), join(here, 'x.js')];
  try { bases.push(join(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), 'x.js')); } catch { /* no npm */ }
  for (const base of bases) {
    for (const name of ['playwright', 'playwright-core']) {
      try { return createRequire(base)(name); } catch { /* next */ }
    }
  }
  return fail('Playwright is not installed. Run: npm install playwright && npx playwright install chromium');
}

const { chromium } = await loadPlaywright();
let browser;
for (const launch of [{}, { channel: 'chrome' }, { channel: 'chromium' }]) {
  try { browser = await chromium.launch(launch); break; } catch { /* next */ }
}
if (!browser) fail('no Chromium found. Run: npx playwright install chromium');

const script = await readFile(join(here, 'page-capture.js'), 'utf8');
const captures = [];
try {
  for (const theme of themes) {
    for (const width of widths) {
      const context = await browser.newContext({
        viewport: { width, height: width <= 600 ? 844 : 900 },
        colorScheme: theme === 'dark' ? 'dark' : 'light',
        bypassCSP: true,
      });
      const page = await context.newPage();
      // Cross-origin images: the extension's service worker fetches them in Chrome; here Node does.
      await page.exposeFunction('__w2lFetchAsset', async (message) => {
        if (message?.type !== 'h2f:fetch-asset' || !/^https?:\/\//i.test(message.url)) return { ok: false, error: 'scheme not allowed' };
        try {
          const response = await context.request.get(message.url, { timeout: 20000 });
          if (!response.ok()) return { ok: false, error: `HTTP ${response.status()}` };
          const body = await response.body();
          if (body.length > message.maxBytes) return { ok: false, error: `asset of ${Math.round(body.length / 1024)} KB exceeds the limit` };
          const mime = (response.headers()['content-type'] ?? 'application/octet-stream').split(';')[0];
          return mime.includes('svg') ? { ok: true, mime, svg: body.toString('utf8') } : { ok: true, mime, data: body.toString('base64') };
        } catch (error) { return { ok: false, error: String(error?.message ?? error) }; }
      });
      const response = await page.goto(url, { waitUntil: 'load', timeout: 60000 });
      if (response && response.status() >= 400) fail(`${url} answered HTTP ${response.status()}`);
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      if (options.wait) await page.waitForTimeout(Number(options.wait) || 0);
      await page.evaluate(() => {
        window.chrome = { ...(window.chrome ?? {}), runtime: { sendMessage: (m) => window.__w2lFetchAsset(m) } };
      });
      await page.evaluate(`${script}\n;0`);
      if (options.selector && !(await page.$(options.selector))) fail(`nothing matches ${options.selector}`);
      const doc = await page.evaluate(
        ({ selector, ignore }) => window.__W2L__(selector, { ignoreSelectors: ignore }),
        { selector: options.selector ?? null, ignore: list(options.ignore) },
      );
      if (options.screenshot && !captures.length) {
        const shot = options.selector ? page.locator(options.selector).first() : page;
        await shot.screenshot(options.selector ? { path: options.screenshot } : { path: options.screenshot, fullPage: true });
      }
      captures.push({ width, theme, doc });
      await context.close();
    }
  }
} finally {
  await browser.close();
}

const doc = composeViewports(captures);
const slug = (doc.source.title || 'page').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'page';
const out = resolve(options.out ?? `${slug}.h2f.json`);
const json = JSON.stringify(doc);
await writeFile(out, json);
console.log(JSON.stringify({
  file: out,
  megabytes: +(Buffer.byteLength(json) / 1048576).toFixed(2),
  boards: captures.map((c) => ({ width: c.width, theme: c.theme, height: Math.round(c.doc.root.rect.height) })),
  layers: doc.stats.nodes, text: doc.stats.texts, images: Object.keys(doc.assets).length,
  fonts: [...new Set(doc.fonts.map((f) => f.family))],
  warnings: doc.warnings,
}, null, 2));
