/**
 * Captura de ejemplo incrustada en el plugin.
 *
 * Existe para que el plugin haga algo util antes de instalar nada: la
 * extension esta en otra tienda y puede tardar dias en aprobarse, asi que
 * alguien que llega desde la Community tiene que poder ver el resultado sin
 * salir de Figma.
 *
 * Es pequena a proposito —una tarjeta con encabezado, parrafo y boton— porque
 * viaja dentro del bundle. La captura completa de `examples/demo.html` ocupa
 * 58 KB y no merece la pena cargarlos en cada arranque.
 */

import { DEFAULT_CAPTURE_OPTIONS, IR_VERSION, type IRDocument, type IRNode } from '@h2f/ir';

const INTER = { family: 'Inter', weight: 400, italic: false };
const INTER_BOLD = { family: 'Inter', weight: 700, italic: false };

const solid = (r: number, g: number, b: number) =>
  ({ type: 'SOLID' as const, color: { r, g, b }, opacity: 1 });

const layout = (over: Partial<IRNode['layout']> = {}): IRNode['layout'] => ({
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
  ...over,
});

const style = (over: Partial<IRNode['style']> = {}): IRNode['style'] => ({
  opacity: 1,
  visible: true,
  fills: [],
  cornerRadius: [0, 0, 0, 0],
  effects: [],
  rotation: 0,
  ...over,
});

const text = (
  id: string,
  name: string,
  characters: string,
  rect: IRNode['rect'],
  size: number,
  font: typeof INTER,
  color: [number, number, number],
): IRNode => ({
  id,
  name,
  tag: 'p',
  kind: 'text',
  rect,
  layout: layout({ sizingHorizontal: 'FILL', sizingVertical: 'HUG' }),
  style: style(),
  text: {
    characters,
    segments: [
      {
        start: 0,
        end: characters.length,
        font,
        fontSize: size,
        fills: [solid(color[0], color[1], color[2])],
        letterSpacing: 0,
        lineHeight: { unit: 'PIXELS', value: Math.round(size * 1.45) },
        textCase: 'ORIGINAL',
        textDecoration: 'NONE',
      },
    ],
    textAlignHorizontal: 'LEFT',
    textAlignVertical: 'TOP',
    autoResize: 'HEIGHT',
    paragraphSpacing: 0,
  },
  children: [],
});

const card: IRNode = {
  id: 'card',
  name: 'card',
  tag: 'article',
  kind: 'frame',
  rect: { x: 24, y: 24, width: 312, height: 196 },
  layout: layout({
    mode: 'VERTICAL',
    itemSpacing: 10,
    padding: [20, 20, 20, 20],
    sizingVertical: 'HUG',
    origin: 'css-flex',
  }),
  style: style({
    fills: [solid(1, 1, 1)],
    cornerRadius: [14, 14, 14, 14],
    stroke: {
      paint: solid(0.902, 0.886, 0.941),
      weights: [1, 1, 1, 1],
      align: 'INSIDE',
    },
    effects: [
      {
        type: 'DROP_SHADOW',
        color: { r: 0.098, g: 0.082, b: 0.153, a: 0.08 },
        offset: { x: 0, y: 2 },
        radius: 8,
        spread: 0,
      },
    ],
  }),
  children: [
    text('t1', 'h2', 'A sample capture', { x: 44, y: 44, width: 272, height: 30 }, 22, INTER_BOLD, [0.098, 0.082, 0.153]),
    text(
      't2',
      'p',
      'This card was rebuilt from an intermediate representation, exactly like a real page would be. Auto layout, text, corner radii, stroke and shadow all came across.',
      { x: 44, y: 84, width: 272, height: 78 },
      13,
      INTER,
      [0.416, 0.392, 0.502],
    ),
    {
      id: 'btn',
      name: 'button',
      tag: 'button',
      kind: 'frame',
      rect: { x: 44, y: 172, width: 132, height: 36 },
      layout: layout({
        mode: 'HORIZONTAL',
        padding: [10, 16, 10, 16],
        primaryAxisAlign: 'CENTER',
        counterAxisAlign: 'CENTER',
        sizingHorizontal: 'HUG',
        sizingVertical: 'HUG',
        origin: 'css-flex',
      }),
      style: style({ fills: [solid(0.427, 0.29, 1)], cornerRadius: [8, 8, 8, 8] }),
      children: [
        text('t3', 'label', 'Capture a page', { x: 60, y: 182, width: 100, height: 16 }, 13, INTER_BOLD, [1, 1, 1]),
      ],
    },
  ],
};

export const SAMPLE_DOCUMENT: IRDocument = {
  version: IR_VERSION,
  source: {
    url: 'https://webtolayers.com/sample',
    title: 'Sample capture',
    capturedAt: '2026-08-11T00:00:00.000Z',
    viewport: { width: 360, height: 240 },
    dpr: 2,
  },
  options: DEFAULT_CAPTURE_OPTIONS,
  root: {
    id: 'root',
    name: 'Sample capture',
    tag: 'body',
    kind: 'frame',
    rect: { x: 0, y: 0, width: 360, height: 244 },
    layout: layout({ mode: 'VERTICAL', padding: [24, 24, 24, 24], sizingVertical: 'HUG' }),
    style: style({ fills: [solid(0.969, 0.961, 0.988)] }),
    children: [card],
  },
  assets: {},
  fonts: [INTER, INTER_BOLD],
  stats: { nodes: 5, texts: 3, images: 0, skipped: 0, durationMs: 0 },
  warnings: [],
};
