#!/usr/bin/env node
/**
 * Capture a rendered page as a .h2f.json file for the Web to Layers Figma plugin.
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 *   node capture.mjs <url | file.html> [--out page.h2f.json] [--width 1440,768,480]
 *                    [--theme light,dark] [--selector "#hero"] [--ignore "#cookies,.ads"]
 *                    [--wait 1000] [--screenshot page.png] [--no-sandbox]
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
import { allowedPrivateHosts, fetchAsset } from './fetch-asset.mjs';

const here = dirname(fileURLToPath(import.meta.url));

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

const KNOWN = ['out', 'width', 'theme', 'selector', 'ignore', 'wait', 'screenshot'];
const options = {};
let sandbox = true;
let target;
for (let i = 2; i < process.argv.length; i++) {
  const arg = process.argv[i];
  if (!arg.startsWith('--')) { target ??= arg; continue; }
  if (arg === '--no-sandbox') { sandbox = false; continue; }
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
// Playwright turns the Chromium sandbox off unless told otherwise, and the page may be hostile.
let browser;
let noSandbox = false;
let blocked = false;
let reason = '';
for (const launch of [{}, { channel: 'chrome' }, { channel: 'chromium' }]) {
  try { browser = await chromium.launch({ ...launch, chromiumSandbox: sandbox }); break; } catch (error) {
    const message = String(error?.message);
    // The agent's own macOS sandbox refuses the Mach port that every Chromium registers at start-up.
    blocked ||= /bootstrap_check_in|MachPortRendezvous/i.test(message)
      || (process.platform === 'darwin' && /SIGABRT|SIGTRAP|\bEPERM\b|operation not permitted/i.test(message));
    if (!/executable doesn't exist|is not found at/i.test(message)) reason ||= message.split('\n')[0].slice(0, 200);
    noSandbox ||= /no usable sandbox|without --no-sandbox|sandbox_host|setuid sandbox|zygote_host/i.test(message);
  }
}
if (!browser && blocked) {
  fail('Chromium is installed, but it cannot start inside the macOS sandbox that this agent runs in. '
    + 'Reinstalling it or adding --no-sandbox does not help. The Web to Layers extension can capture the page from Chrome instead.');
}
if (!browser && noSandbox) {
  fail('Chromium cannot start its sandbox here, which is usual as root or inside a container. '
    + 'Run it as a normal user, or add --no-sandbox only for a page you wrote or trust.');
}
if (!browser && reason) fail(`Chromium is installed but did not start: ${reason}`);
if (!browser) fail('no Chromium found. Run: npx playwright install chromium');

/** Text the page chose, cut down to what a name needs: the summary is read by an agent. */
const plain = (value) => String(value ?? '').replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
const number = (value) => Math.round(Number(value) || 0);

const WORLD = 'web-to-layers';

/**
 * Runs the capture in an isolated world, as Chrome does with extensions: it
 * shares the DOM with the page and nothing else, so the page's own scripts
 * cannot see it, change it or ask it for anything.
 *
 * Cross-origin images still need a download outside the page. In the extension
 * its service worker does it; here Node does, over a binding that only exists
 * in this world. fetch-asset.mjs checks every request all the same, because the
 * page decides which addresses its images have.
 */
async function openIsolatedWorld(context, page) {
  const cdp = await context.newCDPSession(page);
  const { userAgent } = await cdp.send('Browser.getVersion');
  await cdp.send('Runtime.enable');
  await cdp.send('Runtime.addBinding', { name: '__w2lSend', executionContextName: WORLD });
  const { frameTree } = await cdp.send('Page.getFrameTree');
  const { executionContextId: contextId } = await cdp.send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: WORLD });

  const run = async (expression) => {
    const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, contextId, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };

  cdp.on('Runtime.bindingCalled', async ({ name, payload, executionContextId }) => {
    if (name !== '__w2lSend' || executionContextId !== contextId) return;
    const { id, message } = JSON.parse(payload);
    const answer = message?.type === 'h2f:fetch-asset'
      ? await fetchAsset(message, { allowed, userAgent: userAgent.replace('HeadlessChrome', 'Chrome') })
      : { ok: false, error: 'unknown request' };
    await run(`__w2lAnswer(${Number(id)}, ${JSON.stringify(answer)})`).catch(() => {});
  });
  await run(`(() => {
    const waiting = new Map();
    let last = 0;
    globalThis.__w2lAnswer = (id, answer) => { waiting.get(id)?.(answer); waiting.delete(id); };
    globalThis.chrome = { runtime: { sendMessage: (message) => new Promise((done) => {
      waiting.set(++last, done);
      __w2lSend(JSON.stringify({ id: last, message }));
    }) } };
  })()`);
  return { run };
}

const script = await readFile(join(here, 'page-capture.js'), 'utf8');
const allowed = await allowedPrivateHosts(url);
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
      const response = await page.goto(url, { waitUntil: 'load', timeout: 60000 });
      if (response && response.status() >= 400) fail(`${url} answered HTTP ${response.status()}`);
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
      if (options.wait) await page.waitForTimeout(Number(options.wait) || 0);
      const world = await openIsolatedWorld(context, page);
      await world.run(`${script}\n;0`);
      if (options.selector && !(await page.$(options.selector))) fail(`nothing matches ${options.selector}`);
      const doc = await world.run(
        `__W2L__(${JSON.stringify(options.selector ?? null)}, ${JSON.stringify({ ignoreSelectors: list(options.ignore) })})`,
      );
      if (options.screenshot && !captures.length) {
        const shot = options.selector ? page.locator(options.selector).first() : page;
        await shot.screenshot(options.selector ? { path: options.screenshot } : { path: options.screenshot, fullPage: true });
      }
      captures.push({ width, theme, doc });
      await context.close();
    }
  }
} catch (error) {
  // The page can throw any text it likes.
  await browser.close();
  fail(`the capture failed: ${plain(String(error?.message ?? error).split('\n')[0].replace(/^page\.\w+: /, ''))}`);
} finally {
  await browser.close();
}

const doc = composeViewports(captures);
const slug = (doc.source.title || 'page').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-|-$/g, '') || 'page';
const out = resolve(options.out ?? `${slug}.h2f.json`);
const json = JSON.stringify(doc);
/** How many of each code, and never the detail: the page writes it. The file keeps it. */
const warnings = {};
for (const warning of doc.warnings) {
  const code = /^[EWN]\d{3}(?=:|$)/.exec(String(warning))?.[0] ?? 'other';
  warnings[code] = (warnings[code] ?? 0) + 1;
}
await writeFile(out, json);
console.log(JSON.stringify({
  file: out,
  megabytes: +(Buffer.byteLength(json) / 1048576).toFixed(2),
  boards: captures.map((c) => ({ width: c.width, theme: c.theme, height: number(c.doc.root.rect.height) })),
  layers: number(doc.stats.nodes), text: number(doc.stats.texts), images: Object.keys(doc.assets).length,
  fonts: [...new Set(doc.fonts.map((f) => plain(f.family)))].slice(0, 30),
  warnings,
}, null, 2));
