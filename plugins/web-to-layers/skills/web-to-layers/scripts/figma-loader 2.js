// Web to Layers, GPL-3.0-or-later. Unpacks a capture and runs the plugin's own importer.
const bytes = await figma.getImageByHash('__HASH__').getBytesAsync();
const at = (i) => ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
const text = (from, to) => {
  const parts = [];
  for (let i = from; i < to; i += 8192) parts.push(String.fromCharCode.apply(null, Array.from(bytes.subarray(i, Math.min(i + 8192, to)))));
  return parts.join('');
};
let packed = null;
for (let i = 8; i < bytes.length && !packed; i += 12 + at(i)) if (text(i + 4, i + 8) === 'wtLr') packed = text(i + 8, i + 8 + at(i));
if (!packed) return { error: 'The upload does not hold a capture. Upload the file that figma-pack.mjs wrote.' };
const { code, doc } = JSON.parse(packed);
const carrier = await figma.getNodeByIdAsync('__NODE__');
if (carrier && carrier.type !== 'PAGE' && carrier.type !== 'DOCUMENT') carrier.remove();
const before = new Set(figma.currentPage.children.map((n) => n.id));
const results = [];
const ui = { postMessage: (m) => { if (m.type !== 'progress') results.push(m); }, resize() {}, onmessage: null };
// The importer expects a plugin window. Here there is none, so these do nothing.
const stubs = {
  ui, showUI() {}, notify() {}, viewport: { scrollAndZoomIntoView() {} },
  clientStorage: { getAsync: async () => undefined, setAsync: async () => {} },
};
const host = new Proxy({}, { get: (_, key) => (key in stubs ? stubs[key] : typeof figma[key] === 'function' ? figma[key].bind(figma) : figma[key]) });
new Function('figma', '__html__', code)(host, '');
await ui.onmessage({ type: 'import', doc, options: {} });
const last = results[results.length - 1] || {};
return {
  ok: last.type === 'done', error: last.type === 'error' ? `${last.code} ${last.message}` : undefined,
  summary: last.summary, warnings: (last.warnings || []).slice(0, 30),
  createdNodeIds: figma.currentPage.children.filter((n) => !before.has(n.id)).map((n) => ({ id: n.id, name: n.name, width: n.width, height: n.height })),
};
