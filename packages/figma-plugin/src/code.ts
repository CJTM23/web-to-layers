/**
 * Hilo principal del plugin: recibe un IRDocument desde la UI y lo convierte
 * en nodos de Figma.
 *
 * La UI (iframe) es quien lee archivos y portapapeles; este hilo es el unico
 * que puede tocar el documento. Todo el trafico va por `figma.ui.postMessage`.
 */

import {
  CodedError,
  DEFAULT_IMPORT_OPTIONS,
  specOf,
  toFailure,
  validateDocument,
  warn,
  type IRDocument,
  type IRNode,
  type ImportOptions,
  type Rect,
} from '@h2f/ir';
import { planComponents } from './builder/components';
import { FontBook } from './builder/fonts';
import { ImageBank } from './builder/images';
import { NodeBuilder } from './builder/nodes';
import { countUsage, StyleCollector } from './builder/styles';
import { prepareDocumentForImport } from './prepare';

const SETTINGS_KEY = 'h2f:options:v2';
const INTRO_KEY = 'h2f:intro-seen';

type UiMessage =
  | { type: 'import'; doc: IRDocument; options: Partial<ImportOptions> }
  | { type: 'save-settings'; options: Partial<ImportOptions> }
  | { type: 'intro-seen' }
  | { type: 'ui-ready' }
  | { type: 'resize'; height: number };

figma.showUI(__html__, { width: 400, height: 580, themeColors: true, title: 'Web to Layers' });

function post(message: unknown): void {
  figma.ui.postMessage(message);
}

function progress(phase: string, done?: number, total?: number): void {
  post({ type: 'progress', phase, done, total });
}

function cloneQuad<T extends readonly [number, number, number, number]>(
  quad: T,
): [number, number, number, number] {
  return [quad[0], quad[1], quad[2], quad[3]];
}

function rectRight(rect: Rect): number {
  return rect.x + rect.width;
}

function rectBottom(rect: Rect): number {
  return rect.y + rect.height;
}

function intersects(a: Rect, b: Rect): boolean {
  return a.width > 0 && a.height > 0 && rectRight(a) > b.x && a.x < rectRight(b) && rectBottom(a) > b.y && a.y < rectBottom(b);
}

function countStats(root: IRNode): IRDocument['stats'] {
  const stats: IRDocument['stats'] = { nodes: 0, texts: 0, images: 0, skipped: 0, durationMs: 0 };
  const visit = (node: IRNode) => {
    stats.nodes++;
    if (node.kind === 'text') stats.texts++;
    if (node.kind === 'image' || node.kind === 'svg') stats.images++;
    for (const child of node.children) visit(child);
  };
  visit(root);
  return stats;
}

function isHiddenAccessShortcut(node: IRNode): boolean {
  const text = node.text?.characters.replace(/\s+/g, ' ').trim().toLowerCase();
  return (
    text === 'skip to content' &&
    node.kind === 'text' &&
    Boolean(node.meta?.href?.includes('#')) &&
    (node.layout.absolute || Boolean(node.meta?.pinned)) &&
    node.rect.x <= 32 &&
    node.rect.y <= 32
  );
}

function clipNodeToViewport(node: IRNode, viewport: Rect, isRoot = false): IRNode | null {
  if (!isRoot && isHiddenAccessShortcut(node)) return null;

  const children = node.children
    .map((child) => clipNodeToViewport(child, viewport))
    .filter((child): child is IRNode => Boolean(child));

  if (!isRoot && !intersects(node.rect, viewport) && !children.length) return null;

  const clipped: IRNode = {
    ...node,
    rect: { ...node.rect },
    layout: {
      ...node.layout,
      padding: cloneQuad(node.layout.padding),
      constraints: { ...node.layout.constraints },
      scroll: false,
    },
    style: {
      ...node.style,
      cornerRadius: cloneQuad(node.style.cornerRadius),
      fills: [...node.style.fills],
      effects: [...node.style.effects],
      stroke: node.style.stroke
        ? {
            ...node.style.stroke,
            weights: cloneQuad(node.style.stroke.weights),
          }
        : undefined,
    },
    text: node.text
      ? {
          ...node.text,
          segments: node.text.segments.map((segment) => ({ ...segment, fills: [...segment.fills] })),
        }
      : undefined,
    children,
  };

  if (isRoot) {
    clipped.rect = { x: viewport.x, y: viewport.y, width: viewport.width, height: viewport.height };
    clipped.layout = {
      ...clipped.layout,
      mode: 'NONE',
      wrap: false,
      itemSpacing: 0,
      counterAxisSpacing: 0,
      padding: [0, 0, 0, 0],
      sizingHorizontal: 'FIXED',
      sizingVertical: 'FIXED',
      absolute: false,
      clip: true,
      scroll: false,
      origin: 'none',
    };
  }

  return clipped;
}

function clipDocumentToViewport(doc: IRDocument): IRDocument {
  const viewport: Rect = {
    x: Number.isFinite(doc.root.rect.x) ? doc.root.rect.x : 0,
    y: Number.isFinite(doc.root.rect.y) ? doc.root.rect.y : 0,
    width: Math.max(1, Number(doc.source.viewport?.width) || doc.root.rect.width),
    height: Math.max(1, Number(doc.source.viewport?.height) || doc.root.rect.height),
  };
  const root = clipNodeToViewport(doc.root, viewport, true);
  if (!root) return doc;
  const stats = countStats(root);
  stats.skipped = doc.stats.skipped + Math.max(0, doc.stats.nodes - stats.nodes);
  stats.durationMs = doc.stats.durationMs;
  return { ...doc, root, stats };
}

/** Hueco libre a la derecha de lo que ya hay en la pagina. */
function findFreeSpot(): { x: number; y: number } {
  const nodes = figma.currentPage.children;
  if (!nodes.length) return { x: 0, y: 0 };
  let maxX = -Infinity;
  let minY = Infinity;
  for (const node of nodes) {
    maxX = Math.max(maxX, node.x + node.width);
    minY = Math.min(minY, node.y);
  }
  if (!Number.isFinite(maxX)) return { x: 0, y: 0 };
  return { x: Math.round(maxX + 160), y: Math.round(Number.isFinite(minY) ? minY : 0) };
}

async function loadSettings(): Promise<{ options: ImportOptions; introSeen: boolean }> {
  const stored = (await figma.clientStorage.getAsync(SETTINGS_KEY)) as Partial<ImportOptions> | undefined;
  const introSeen = Boolean(await figma.clientStorage.getAsync(INTRO_KEY));
  return { options: { ...DEFAULT_IMPORT_OPTIONS, ...(stored ?? {}) }, introSeen };
}

/* ------------------------------------------------------------------ */
/* Importacion                                                         */
/* ------------------------------------------------------------------ */

async function runImport(doc: IRDocument, overrides: Partial<ImportOptions>): Promise<void> {
  const started = Date.now();
  const options: ImportOptions = { ...DEFAULT_IMPORT_OPTIONS, ...overrides };

  validateDocument(doc);
  const preparedDoc = prepareDocumentForImport(doc);
  const importDoc = options.clipToViewport ? clipDocumentToViewport(preparedDoc) : preparedDoc;

  progress('Preparing fonts…');
  const fonts = new FontBook(options.fallbackFont);
  await fonts.init();
  const { substitutions } = await fonts.preload(importDoc.fonts);

  progress('Loading images…');
  const images = new ImageBank();
  const { created } = await images.load(importDoc.assets, options.importImages, (done, total) =>
    progress('Loading images…', done, total),
  );

  progress('Looking for components…');
  const plan = planComponents(importDoc.root, options);

  progress('Building layers…', 0, importDoc.stats.nodes);
  const styles = new StyleCollector(countUsage(importDoc.root));
  const builder = new NodeBuilder(importDoc, options, fonts, images, plan, styles, (done, total) =>
    progress('Building layers…', done, total),
  );

  const origin = findFreeSpot();
  const root = await builder.buildRoot(figma.currentPage, origin);
  if (!root) throw new CodedError('E501');

  root.name = importDoc.source.title || root.name;
  root.x = origin.x;
  root.y = origin.y;

  progress('Creating styles…');
  const created2 = await styles.apply(options, 'HTML');

  const focus = builder.componentLibrary ? [root, builder.componentLibrary] : [root];
  figma.currentPage.selection = focus;
  figma.viewport.scrollAndZoomIntoView(focus);

  const warnings = [
    ...builder.report.warnings,
    ...images.failures.map((failure) => warn('W511', failure)),
    ...substitutions.map((name) => warn('W510', name)),
  ];

  post({
    type: 'done',
    summary: {
      frames: builder.report.frames,
      texts: builder.report.texts,
      images: builder.report.images + created,
      vectors: builder.report.vectors,
      components: builder.report.components,
      instances: builder.report.instances,
      reflowed: builder.report.reflowed,
      paintStyles: created2.paints,
      textStyles: created2.texts,
      durationMs: Date.now() - started,
    },
    warnings: warnings.slice(0, 200),
    warningCount: warnings.length,
  });

  figma.notify(
    `Imported ${builder.report.frames + builder.report.texts} layers` +
      (builder.report.components ? ` and ${builder.report.components} components` : ''),
  );
}

/* ------------------------------------------------------------------ */
/* Mensajeria                                                          */
/* ------------------------------------------------------------------ */

figma.ui.onmessage = async (message: UiMessage) => {
  try {
    if (message.type === 'ui-ready') {
      const settings = await loadSettings();
      post({ type: 'settings', ...settings });
      return;
    }

    if (message.type === 'save-settings') {
      await figma.clientStorage.setAsync(SETTINGS_KEY, message.options);
      return;
    }

    if (message.type === 'intro-seen') {
      await figma.clientStorage.setAsync(INTRO_KEY, true);
      return;
    }

    if (message.type === 'resize') {
      figma.ui.resize(400, Math.max(360, Math.min(900, Math.round(message.height))));
      return;
    }

    if (message.type === 'import') {
      await runImport(message.doc, message.options);
      return;
    }
  } catch (error) {
    const { code, error: detail } = toFailure(error, 'E502');
    post({ type: 'error', code, message: detail });
    figma.notify(`${specOf(code).title} (${code})`, { error: true });
  }
};
