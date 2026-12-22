/**
 * Composicion de varias capturas de la misma pagina en un solo documento.
 *
 * Capturar a 1440 y a 480 son dos recorridos independientes: entre uno y otro
 * la ventana cambia de ancho, las media queries se recalculan y el navegador
 * remaqueta. Lo que sale son dos documentos completos, cada uno con su arbol y
 * sus assets numerados desde el primero.
 *
 * Aqui se pegan en fila, como mesas de trabajo una al lado de otra, que es como
 * se revisa un responsive. Va todo en un unico documento a proposito: el
 * portapapeles lleva una cosa, y el plugin importa una vez.
 */

import type { Asset, IRDocument, IRNode, LayoutSpec, StyleSpec } from '@h2f/ir';

/** Una captura y las condiciones con las que se hizo. */
export interface ViewportCapture {
  width: number;
  /** Tema forzado. `browser` es el del sistema, y no se rotula. */
  theme?: string;
  doc: IRDocument;
}

/** Separacion entre mesas, en pixeles del lienzo. */
const GAP = 120;

function translate(node: IRNode, dx: number, dy: number): void {
  node.rect = { ...node.rect, x: node.rect.x + dx, y: node.rect.y + dy };
  for (const child of node.children) translate(child, dx, dy);
}

/**
 * Reetiqueta ids y assets de un subarbol.
 *
 * Dos documentos independientes numeran desde `n1` y desde `img_1`, asi que sin
 * esto el segundo pisaria al primero en cuanto compartieran mapa de assets.
 */
export function prefixTree(node: IRNode, prefix: string, assets: Map<string, string>): void {
  node.id = `${prefix}${node.id}`;
  if (node.assetId) node.assetId = assets.get(node.assetId) ?? node.assetId;
  for (const fill of node.style.fills) {
    if (fill.type === 'IMAGE') fill.assetId = assets.get(fill.assetId) ?? fill.assetId;
  }
  for (const child of node.children) prefixTree(child, prefix, assets);
}

/**
 * La misma foto sale en todos los anchos y temas. Guardarla una vez por mesa
 * multiplicaba el peso por dieciocho, asi que las iguales comparten objeto.
 */
export function shareAssets(doc: IRDocument, seen: Map<string, Asset>): void {
  for (const [id, asset] of Object.entries(doc.assets)) {
    const content = asset.data ?? asset.svg;
    if (!content) continue;
    const key = [asset.kind, asset.mime, asset.width, asset.height, content].join('|');
    const same = seen.get(key);
    if (same) doc.assets[id] = same;
    else seen.set(key, asset);
  }
}

function emptyLayout(): LayoutSpec {
  return {
    mode: 'NONE',
    wrap: false,
    itemSpacing: 0,
    counterAxisSpacing: 0,
    padding: [0, 0, 0, 0],
    primaryAxisAlign: 'MIN',
    counterAxisAlign: 'MIN',
    sizingHorizontal: 'FIXED',
    sizingVertical: 'FIXED',
    absolute: false,
    clip: false,
    constraints: { h: 'MIN', v: 'MIN' },
    origin: 'none',
  };
}

function emptyStyle(): StyleSpec {
  return {
    opacity: 1,
    visible: true,
    fills: [],
    cornerRadius: [0, 0, 0, 0],
    effects: [],
    rotation: 0,
  };
}

/**
 * Junta las capturas en un documento con una mesa por ancho.
 *
 * Con una sola captura devuelve esa misma, sin envolverla: meter una mesa
 * suelta dentro de un contenedor no aporta nada y añade una capa que el usuario
 * tendria que abrir.
 */
export function composeViewports(captures: ViewportCapture[]): IRDocument {
  if (captures.length === 1) return captures[0].doc;

  const first = captures[0].doc;

  // Una columna por ancho y una fila por tema, en vez de una fila larguisima:
  // asi las tres versiones de la misma pantalla quedan una encima de otra y se
  // comparan de un vistazo, que es para lo que se capturan varias.
  const columns = [...new Set(captures.map((capture) => capture.width))].sort((a, b) => b - a);
  const rows = [...new Set(captures.map((capture) => capture.theme ?? 'browser'))];

  const assets: Record<string, Asset> = {};
  const fonts = [...first.fonts];
  const children: IRNode[] = [];
  const warnings: string[] = [];
  const stats = { nodes: 0, texts: 0, images: 0, skipped: 0, durationMs: 0 };

  // La rejilla se cuadra antes de colocar nada: el ancho de cada columna es su
  // propio ancho, y el alto de cada fila el de la mesa mas alta que contiene.
  const columnX = new Map<number, number>();
  let cursor = 0;
  for (const column of columns) {
    columnX.set(column, cursor);
    cursor += column + GAP;
  }
  const rowY = new Map<string, number>();
  let top = 0;
  for (const row of rows) {
    rowY.set(row, top);
    const tallest = captures
      .filter((capture) => (capture.theme ?? 'browser') === row)
      .reduce((max, capture) => Math.max(max, capture.doc.root.rect.height), 1);
    top += tallest + GAP;
  }

  const shared = new Map<string, Asset>();
  const placed = new Map<Asset, string>();

  captures.forEach((capture, index) => {
    shareAssets(capture.doc, shared);
    const prefix = `v${index}:`;
    const map = new Map<string, string>();
    for (const [id, asset] of Object.entries(capture.doc.assets)) {
      const renamed = placed.get(asset) ?? `${prefix}${id}`;
      placed.set(asset, renamed);
      map.set(id, renamed);
      assets[renamed] = asset;
    }

    const theme = capture.theme ?? 'browser';
    const root = capture.doc.root;
    prefixTree(root, prefix, map);
    translate(
      root,
      (columnX.get(capture.width) ?? 0) - root.rect.x,
      (rowY.get(theme) ?? 0) - root.rect.y,
    );
    root.name = theme === 'browser' ? `${capture.width}px` : `${capture.width}px · ${theme}`;
    root.layout = { ...root.layout, absolute: true };
    children.push(root);

    for (const font of capture.doc.fonts) {
      const already = fonts.some(
        (f) => f.family === font.family && f.weight === font.weight && f.italic === font.italic,
      );
      if (!already) fonts.push(font);
    }
    warnings.push(...capture.doc.warnings);
    stats.nodes += capture.doc.stats.nodes;
    stats.texts += capture.doc.stats.texts;
    stats.images += capture.doc.stats.images;
    stats.skipped += capture.doc.stats.skipped;
    stats.durationMs += capture.doc.stats.durationMs;
  });

  // En orden de lectura de la rejilla, no en el que se capturaron: la lista de
  // capas de Figma se recorre igual que se mira el lienzo.
  children.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);

  const width = Math.max(0, cursor - GAP);
  const height = Math.max(0, top - GAP);

  return {
    ...first,
    source: { ...first.source, viewport: { width, height } },
    root: {
      id: 'viewports',
      name: first.source.title || 'viewports',
      tag: 'div',
      kind: 'frame',
      rect: { x: 0, y: 0, width, height },
      layout: emptyLayout(),
      style: emptyStyle(),
      children,
    },
    assets,
    fonts,
    stats,
    warnings,
  };
}
