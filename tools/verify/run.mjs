/**
 * Prueba de integracion del plugin.
 *
 *   npm run verify
 *
 * Carga el bundle real del plugin (dist/code.js) dentro de una API de Figma
 * simulada, le manda una captura de verdad y comprueba el arbol resultante.
 * Es la unica forma de detectar en CI los fallos de orden de la API de Figma
 * (fuentes sin cargar, auto-layout aplicado antes de tiempo, rangos de texto
 * fuera de rango) sin abrir el editor.
 */

import esbuild from 'esbuild';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { createFigmaStub } from './figma-stub.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');

const failures = [];
const checks = [];

function check(label, condition, detail = '') {
  checks.push({ label, ok: Boolean(condition), detail });
  if (!condition) failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
}

/* ------------------------------------------------------------------ */

const bundlePath = resolve(root, 'packages/figma-plugin/dist/code.js');
let bundle;
try {
  bundle = readFileSync(bundlePath, 'utf8');
} catch {
  console.error('\n  Falta el bundle del plugin. Ejecuta antes: npm run build\n');
  process.exit(1);
}

const errors = [];
process.on('unhandledRejection', (error) => errors.push(error));

/** Ejecuta el bundle real del plugin contra un Figma simulado nuevo. */
async function runPlugin(document, options = {}) {
  const { figma, __html__, record } = createFigmaStub();
  const sandbox = {
    figma,
    __html__,
    console,
    setTimeout,
    clearTimeout,
    Uint8Array,
    Buffer,
    Promise,
    Math,
    JSON,
    Date,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Error,
    Map,
    Set,
    isNaN,
    isFinite,
    parseInt,
    parseFloat,
  };
  sandbox.globalThis = sandbox;
  createContext(sandbox);
  runInContext(bundle, sandbox, { filename: 'code.js' });
  if (typeof figma.ui.onmessage !== 'function') throw new Error('el plugin no registro onmessage');
  await figma.ui.onmessage({ type: 'import', doc: document, options });
  // El import es asincrono de punta a punta; se deja drenar la cola.
  await new Promise((done) => setTimeout(done, 300));
  return { figma, record };
}

const doc = JSON.parse(readFileSync(resolve(root, 'examples/demo-capture.h2f.json'), 'utf8'));
const { figma, record } = await runPlugin(doc, {
  clipToViewport: false,
  componentMinRepeats: 2,
  styleMinUses: 3,
});

check('el plugin registra un manejador de mensajes', typeof figma.ui.onmessage === 'function');

/* ------------------------------------------------------------------ */
/* Comprobaciones                                                      */
/* ------------------------------------------------------------------ */

const failure = record.uiMessages.find((message) => message.type === 'error');
check('el import termina sin errores', !failure, failure?.message);
check('no hay promesas rechazadas', errors.length === 0, errors[0]?.message);

const done = record.uiMessages.find((message) => message.type === 'done');
check('el plugin informa de que ha terminado', Boolean(done));

function descendantsOf(node) {
  const found = [];
  (function collect(current) {
    found.push(current);
    for (const child of current.children ?? []) collect(child);
  })(node);
  return found;
}

const rootNode =
  record.page.children.find((node) => node.name === doc.source.title) ??
  record.page.children.find((node) => node.name === doc.root.name) ??
  record.page.children[0];
const all = rootNode ? descendantsOf(rootNode) : [];
const pageAll = descendantsOf(record.page);

const texts = all.filter((node) => node.type === 'TEXT');
const instances = all.filter((node) => node.type === 'INSTANCE');
const components = pageAll.filter((node) => node.type === 'COMPONENT');
const componentLibrary = record.page.children.find((node) => /· Components$/.test(node.name));

check('crea el arbol raiz de la captura', Boolean(rootNode), record.page.children.map((node) => node.name).join(' · '));

check(
  'el tamano de la raiz coincide con la pagina capturada',
  Math.abs(rootNode.width - doc.root.rect.width) < 1 && Math.abs(rootNode.height - doc.root.rect.height) < 1,
  `${rootNode.width}x${rootNode.height} frente a ${doc.root.rect.width}x${doc.root.rect.height}`,
);

check('crea nodos de texto', texts.length > 20, `${texts.length} textos`);
check(
  'ningun texto queda vacio',
  texts.every((node) => node.characters.length > 0),
  texts.filter((n) => !n.characters.length).length + ' vacios',
);

check(
  'las tarjetas repetidas se convierten en componente',
  components.length >= 1,
  `${components.length} componentes`,
);
check('las repeticiones son instancias', instances.length >= 2, `${instances.length} instancias`);

// Las repeticiones comparten estructura pero no contenido: cada instancia
// tiene que haber recibido su propio texto.
const textsOf = (node) => {
  const found = [];
  (function walk(current) {
    if (current.type === 'TEXT') found.push(current.characters);
    for (const child of current.children ?? []) walk(child);
  })(node);
  return found;
};
const byComponent = new Map();
for (const instance of instances) {
  const key = instance.mainComponent?.id ?? 'suelta';
  byComponent.set(key, [...(byComponent.get(key) ?? []), textsOf(instance).join('|')]);
}
const overridden = [...byComponent.values()].filter((group) => new Set(group).size === group.length);
check(
  'cada instancia conserva su propio texto',
  byComponent.size > 0 && overridden.length === byComponent.size,
  `${overridden.length}/${byComponent.size} grupos con textos distintos`,
);
check(
  'las instancias tienen contenido',
  instances.every((node) => textsOf(node).length > 0),
  `minimo ${Math.min(...instances.map((node) => textsOf(node).length))} textos por instancia`,
);
check(
  'los componentes tienen nombre util',
  components.every((node) => node.name.length >= 3),
  components.map((node) => node.name).join(', '),
);
check(
  'los maestros de componente quedan visibles junto al import',
  components.length > 0 &&
    rootNode &&
    componentLibrary &&
    componentLibrary.x >= rootNode.x + rootNode.width + 80 &&
    components.every((node) => node.parent === componentLibrary && node.visible !== false),
  componentLibrary
    ? `${componentLibrary.name}@${componentLibrary.x}, ${components.length} maestros`
    : 'sin libreria',
);

/*
 * El maestro se dimensiona con SU texto. Si una instancia recibe una etiqueta
 * mas larga y conserva esa caja, el texto se parte y el diseno se convierte en
 * una pila de palabras encabalgadas.
 *
 * El baremo no es "cabe en una linea" — un parrafo de tarjeta se parte tambien
 * en la web y esta bien —, sino "no se parte MAS que en el navegador". Por eso
 * se compara contra la altura que traia el IR.
 */
const lineasEnNavegador = new Map();
(function recorrer(node) {
  if (node.kind === 'text' && node.text?.characters.trim()) {
    const segmento = node.text.segments[0];
    const interlineado =
      segmento?.lineHeight?.unit === 'PIXELS' ? segmento.lineHeight.value : (segmento?.fontSize ?? 12) * 1.2;
    const lineas = Math.max(1, Math.round(node.rect.height / Math.max(1, interlineado)));
    const clave = node.text.characters;
    lineasEnNavegador.set(clave, Math.max(lineas, lineasEnNavegador.get(clave) ?? 0));
  }
  for (const child of node.children ?? []) recorrer(child);
})(doc.root);

const estrujados = [];
for (const instance of instances) {
  (function walk(node) {
    if (node.type === 'TEXT' && node.characters.trim()) {
      const permitidas = lineasEnNavegador.get(node.characters);
      // Con el interlineado real del nodo, no con una estimacion: si no, un
      // line-height holgado se confunde con una segunda linea.
      const alto = node.lineHeight?.unit === 'PIXELS' ? node.lineHeight.value : node.fontSize * 1.2;
      const lineas = Math.max(1, Math.round(node.height / Math.max(1, alto)));
      // La metrica del doble es aproximada, asi que un parrafo puede quedar una
      // linea larga sin que sea un fallo. Lo que no admite margen es una
      // etiqueta que en la web ocupaba una linea: si se parte, algo va mal.
      const roto = permitidas === 1 ? lineas > 1 : lineas > Math.ceil(permitidas * 1.5);
      if (permitidas !== undefined && roto) {
        estrujados.push(
          `"${node.characters.slice(0, 18)}" ocupa ${lineas} lineas en Figma y ${permitidas} en la web (caja ${Math.round(node.width)}px, necesita ${Math.round(node.naturalWidth)})`,
        );
      }
    }
    for (const child of node.children ?? []) walk(child);
  })(instance);
}
check(
  'ninguna instancia estruja su texto en la caja del maestro',
  estrujados.length === 0,
  estrujados.slice(0, 2).join(' · '),
);

const autoLayout = all.filter((node) => node.layoutMode && node.layoutMode !== 'NONE');
check('aplica auto-layout donde el IR lo pedia', autoLayout.length >= 5, `${autoLayout.length} frames`);

const withPadding = autoLayout.filter(
  (node) => node.paddingTop || node.paddingRight || node.paddingBottom || node.paddingLeft,
);
check('conserva el padding', withPadding.length >= 3, `${withPadding.length} frames con padding`);

const gradients = all.filter((node) =>
  (node.fills ?? []).some((fill) => String(fill.type).startsWith('GRADIENT')),
);
check('convierte los degradados', gradients.length >= 2, `${gradients.length} nodos`);

const imageFills = all.filter((node) => (node.fills ?? []).some((fill) => fill.type === 'IMAGE'));
check('coloca las imagenes', imageFills.length >= 1 && record.images.length >= 1);

const strokes = all.filter((node) => (node.strokes ?? []).length > 0);
check('conserva los bordes', strokes.length >= 3, `${strokes.length} nodos`);

const rotated = all.filter((node) => node.rotation);
check('conserva la rotacion', rotated.length >= 1);

check('crea estilos de color', record.paintStyles.length >= 1, `${record.paintStyles.length}`);
check('crea estilos de texto', record.textStyles.length >= 1, `${record.textStyles.length}`);

const badRanges = texts.filter((node) =>
  node.ranges.some((range) => range.end > node.characters.length),
);
check('ningun rango de texto se sale del contenido', badRanges.length === 0);

/* ------------------------------------------------------------------ */
/* Degradados: un error aqui no rompe nada, solo pinta mal              */
/* ------------------------------------------------------------------ */

const rect = (name, w, h, fill) => ({
  id: name,
  name,
  tag: 'div',
  kind: 'frame',
  rect: { x: 0, y: 0, width: w, height: h },
  layout: {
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
  },
  style: {
    opacity: 1,
    visible: true,
    fills: fill ? [fill] : [],
    cornerRadius: [0, 0, 0, 0],
    effects: [],
    rotation: 0,
  },
  children: [],
});

const stops = [
  { position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
  { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
];

const gradientDoc = {
  version: 1,
  source: { url: 'test://gradients', title: 'gradientes', capturedAt: new Date().toISOString(), viewport: { width: 200, height: 200 }, dpr: 1 },
  options: {},
  root: {
    ...rect('root', 200, 200, null),
    children: [
      rect('derecha', 100, 50, { type: 'GRADIENT_LINEAR', stops, opacity: 1, angle: 90 }),
      rect('abajo', 100, 50, { type: 'GRADIENT_LINEAR', stops, opacity: 1, angle: 180 }),
      rect('radial', 100, 50, { type: 'GRADIENT_RADIAL', stops, opacity: 1, center: [0.5, 0.5], radius: [0.5, 0.5] }),
    ],
  },
  assets: {},
  fonts: [],
  stats: { nodes: 4, texts: 0, images: 0, skipped: 0, durationMs: 0 },
  warnings: [],
};

const gradientRun = await runPlugin(gradientDoc, { createComponents: false, createStyles: false });
const gradientRoot = gradientRun.record.page.children[0];
const near = (a, b) => Math.abs(a - b) < 0.001;
const transformOf = (name) => {
  const node = gradientRoot?.children.find((child) => child.name === name);
  return node?.fills?.[0]?.gradientTransform;
};

const right = transformOf('derecha');
check(
  'un degradado "a la derecha" mapea t = x',
  right && near(right[0][0], 1) && near(right[0][1], 0) && near(right[0][2], 0),
  JSON.stringify(right?.[0]),
);

const down = transformOf('abajo');
check(
  'un degradado "hacia abajo" mapea t = y',
  down && near(down[0][0], 0) && near(down[0][1], 1) && near(down[0][2], 0),
  JSON.stringify(down?.[0]),
);

const radial = transformOf('radial');
check(
  'un radial centrado es la transformada identidad',
  radial && near(radial[0][0], 1) && near(radial[1][1], 1) && near(radial[0][2], 0) && near(radial[1][2], 0),
  JSON.stringify(radial),
);

/* ------------------------------------------------------------------ */
/* Zonas con scroll: lo que Figma recorta no se puede recuperar         */
/* ------------------------------------------------------------------ */

/*
 * El caso real: un editor de correo. El mensaje —1585px de alto— vivia dentro
 * de un panel de 642 con `overflow: auto`, ese panel dentro de un <iframe>, y
 * el <iframe> dentro de una cadena de contenedores que tambien recortaban. En
 * el navegador se lee bajando; en Figma no hay donde bajar, asi que el import
 * salia con la pagina entera montada y ni una linea del correo.
 *
 * Cada eslabon de la cadena tiene que abrirse, no solo el que llevaba el
 * scroll: si el abuelo sigue recortando a 642, estirar al nieto no sirve.
 */
const scrollable = (name, w, h, children) => {
  const node = rect(name, w, h, null);
  node.layout.clip = true;
  node.layout.scroll = true;
  node.children = children;
  return node;
};
const box = (name, w, h, children, clip = true) => {
  const node = rect(name, w, h, null);
  node.layout.clip = clip;
  node.children = children;
  return node;
};

const linea = (name, y, texto) => ({
  ...rect(name, 400, 30, null),
  rect: { x: 20, y, width: 400, height: 30 },
  kind: 'text',
  tag: 'p',
  text: {
    characters: texto,
    segments: [
      {
        start: 0,
        end: texto.length,
        font: { family: 'Inter', weight: 400, italic: false },
        fontSize: 16,
        lineHeight: { unit: 'AUTO' },
        letterSpacing: 0,
        fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 1 }],
        textCase: 'ORIGINAL',
        textDecoration: 'NONE',
      },
    ],
    textAlignHorizontal: 'LEFT',
    textAlignVertical: 'TOP',
    autoResize: 'NONE',
    paragraphSpacing: 0,
  },
});

const scrollDoc = {
  version: 1,
  source: { url: 'test://scroll', title: 'scroll', capturedAt: new Date().toISOString(), viewport: { width: 500, height: 300 }, dpr: 1 },
  options: {},
  root: box('pagina', 500, 300, [
    box('panel', 500, 300, [
      box('iframe', 500, 300, [
        scrollable('scroller', 500, 300, [
          {
            ...box('contenido', 460, 900, [
              linea('arriba', 20, 'Esto si cabia en la ventana.'),
              linea('medio', 400, 'Esto caia justo por debajo del borde.'),
              linea('abajo', 840, 'Y esto, a novecientos pixeles del principio.'),
            ], false),
            rect: { x: 0, y: 0, width: 460, height: 900 },
          },
        ]),
      ]),
    ]),
  ]),
  assets: {},
  fonts: [],
  stats: { nodes: 8, texts: 3, images: 0, skipped: 0, durationMs: 0 },
  warnings: [],
};

const scrollRun = await runPlugin(scrollDoc, {
  clipToViewport: false,
  createComponents: false,
  createStyles: false,
});
const scrollRoot = scrollRun.record.page.children[0];
const planos = [];
(function recorrer(node, ax, ay, recorte) {
  const x = ax + node.x;
  const y = ay + node.y;
  const caja = { x, y, w: node.width, h: node.height };
  const visible =
    Math.min(recorte.x + recorte.w, x + node.width) - Math.max(recorte.x, x) > 0.5 &&
    Math.min(recorte.y + recorte.h, y + node.height) - Math.max(recorte.y, y) > 0.5;
  planos.push({ node, visible });
  const dentro = node.clipsContent
    ? {
        x: Math.max(recorte.x, x),
        y: Math.max(recorte.y, y),
        w: Math.min(recorte.x + recorte.w, x + node.width) - Math.max(recorte.x, x),
        h: Math.min(recorte.y + recorte.h, y + node.height) - Math.max(recorte.y, y),
      }
    : recorte;
  for (const hijo of node.children ?? []) recorrer(hijo, x, y, dentro);
})(scrollRoot, 0, 0, { x: -1e9, y: -1e9, w: 2e9, h: 2e9 });

const perdidos = planos.filter((entry) => !entry.visible);
check(
  'nada del panel con scroll se pierde por el recorte',
  perdidos.length === 0,
  perdidos.map((entry) => entry.node.name).join(', '),
);
check(
  'la cadena entera se abre hasta la raiz, no solo el panel',
  scrollRoot.height > 890,
  `la raiz mide ${Math.round(scrollRoot.height)}px de alto`,
);

const railDoc = {
  version: 1,
  source: { url: 'test://rail', title: 'rail', capturedAt: new Date().toISOString(), viewport: { width: 500, height: 240 }, dpr: 1 },
  options: {},
  root: box('pagina', 500, 240, [
    {
      ...box('rail-horizontal', 500, 120, [
        {
          ...box('tira', 920, 120, [
            {
              ...rect('tile-a', 220, 100, {
                type: 'SOLID',
                color: { r: 1, g: 0, b: 0 },
                opacity: 1,
              }),
              rect: { x: 0, y: 10, width: 220, height: 100 },
            },
            {
              ...rect('tile-b', 220, 100, {
                type: 'SOLID',
                color: { r: 0, g: 0, b: 1 },
                opacity: 1,
              }),
              rect: { x: 700, y: 10, width: 220, height: 100 },
            },
          ], false),
          rect: { x: 0, y: 0, width: 920, height: 120 },
        },
      ]),
      rect: { x: 0, y: 0, width: 500, height: 120 },
    },
  ]),
  assets: {},
  fonts: [],
  stats: { nodes: 5, texts: 0, images: 0, skipped: 0, durationMs: 0 },
  warnings: [],
};

const railRun = await runPlugin(railDoc, { createComponents: false, createStyles: false });
const railRoot = railRun.record.page.children[0];
const rail = railRoot?.children[0];
check(
  'un rail horizontal recortado no ensancha la pagina',
  railRoot && rail && Math.abs(railRoot.width - 500) < 1 && Math.abs(rail.width - 500) < 1 && rail.clipsContent,
  `raiz ${Math.round(railRoot?.width ?? 0)}px, rail ${Math.round(rail?.width ?? 0)}px, clip=${rail?.clipsContent}`,
);

const stickyDoc = {
  version: 1,
  source: { url: 'test://sticky', title: 'sticky', capturedAt: new Date().toISOString(), viewport: { width: 1000, height: 500 }, dpr: 1 },
  options: {},
  root: box('pagina', 1000, 500, [
    {
      ...box('sticky-wrapper', 1000, 500, [
        {
          ...box('transparent-panel', 1000, 240, [
            linea('sticky-label', 40, 'On this page'),
          ], false),
          rect: { x: 1, y: 0, width: 1000, height: 240 },
        },
      ]),
      layout: {
        ...box('sticky-wrapper', 1000, 500, []).layout,
        clip: true,
      },
      meta: { pinned: true },
    },
  ]),
  assets: {},
  fonts: [],
  stats: { nodes: 4, texts: 1, images: 0, skipped: 0, durationMs: 0 },
  warnings: [],
};

const stickyRun = await runPlugin(stickyDoc, { createComponents: false, createStyles: false });
const sticky = stickyRun.record.page.children[0]?.children[0];
check(
  'un sticky de ancho viewport se compacta al contenido visible',
  sticky && sticky.width < 500 && sticky.clipsContent,
  `${Math.round(sticky?.width ?? 0)}px de ancho`,
);

const viewportDoc = {
  version: 1,
  source: { url: 'test://viewport', title: 'viewport', capturedAt: new Date().toISOString(), viewport: { width: 500, height: 300 }, dpr: 1 },
  options: {},
  root: box('pagina-larga', 500, 900, [
    linea('visible', 20, 'Esto estaba dentro del viewport.'),
    linea('fuera', 700, 'Esto estaba debajo del viewport.'),
  ], false),
  assets: {},
  fonts: [],
  stats: { nodes: 3, texts: 2, images: 0, skipped: 0, durationMs: 0 },
  warnings: [],
};

const viewportRun = await runPlugin(viewportDoc, {
  clipToViewport: true,
  useAutoLayout: false,
  createComponents: false,
  createStyles: false,
});
const viewportRoot = viewportRun.record.page.children[0];
const viewportTexts = textsOf(viewportRoot);
check(
  'el modo viewport importa solo el alto visible capturado',
  viewportRoot && Math.abs(viewportRoot.width - 500) < 1 && Math.abs(viewportRoot.height - 300) < 1 && viewportRoot.clipsContent,
  `${Math.round(viewportRoot?.width ?? 0)}x${Math.round(viewportRoot?.height ?? 0)}, clip=${viewportRoot?.clipsContent}`,
);
check(
  'el modo viewport descarta texto debajo de la ventana',
  viewportTexts.includes('Esto estaba dentro del viewport.') && !viewportTexts.includes('Esto estaba debajo del viewport.'),
  viewportTexts.join(' · '),
);

const viewportAutoRun = await runPlugin(viewportDoc, {
  clipToViewport: true,
  useAutoLayout: true,
  createComponents: false,
  createStyles: false,
});
const viewportAutoRoot = viewportAutoRun.record.page.children[0];
check(
  'el modo viewport conserva el mismo frame raiz con auto-layout activado',
  viewportAutoRoot && Math.abs(viewportAutoRoot.width - 500) < 1 && Math.abs(viewportAutoRoot.height - 300) < 1,
  `${Math.round(viewportAutoRoot?.width ?? 0)}x${Math.round(viewportAutoRoot?.height ?? 0)}`,
);

const pageRun = await runPlugin(viewportDoc, {
  clipToViewport: false,
  useAutoLayout: false,
  createComponents: false,
  createStyles: false,
});
const pageRoot = pageRun.record.page.children[0];
check(
  'sin modo viewport se conserva la pagina completa',
  pageRoot && Math.abs(pageRoot.height - 900) < 1 && textsOf(pageRoot).includes('Esto estaba debajo del viewport.'),
  `${Math.round(pageRoot?.height ?? 0)}px; textos: ${textsOf(pageRoot).join(' · ')}`,
);

const defaultPageRun = await runPlugin(viewportDoc, {
  useAutoLayout: false,
  createComponents: false,
  createStyles: false,
});
const defaultPageRoot = defaultPageRun.record.page.children[0];
check(
  'por defecto se importa la pagina completa, no solo el viewport',
  defaultPageRoot && Math.abs(defaultPageRoot.height - 900) < 1,
  `${Math.round(defaultPageRoot?.height ?? 0)}px de alto`,
);

const autoOrderStack = box('visual-stack', 500, 420, [
  { ...rect('arriba', 500, 80, null), rect: { x: 0, y: 0, width: 500, height: 80 } },
  { ...rect('abajo-en-dom', 500, 80, null), rect: { x: 0, y: 300, width: 500, height: 80 } },
  { ...rect('medio-en-pantalla', 500, 80, null), rect: { x: 0, y: 120, width: 500, height: 80 } },
], false);
autoOrderStack.layout.mode = 'VERTICAL';
autoOrderStack.layout.origin = 'inferred';
autoOrderStack.layout.itemSpacing = 40;
const autoOrderDoc = {
  version: 1,
  source: { url: 'test://auto-order', title: 'auto-order', capturedAt: new Date().toISOString(), viewport: { width: 500, height: 420 }, dpr: 1 },
  options: {},
  root: box('pagina', 500, 420, [autoOrderStack], false),
  assets: {},
  fonts: [],
  stats: { nodes: 5, texts: 0, images: 0, skipped: 0, durationMs: 0 },
  warnings: [],
};

const autoOrderRun = await runPlugin(autoOrderDoc, {
  clipToViewport: false,
  useAutoLayout: true,
  createComponents: false,
  createStyles: false,
});
const visualStack = autoOrderRun.record.page.children[0]?.children[0];
const visualNames = visualStack?.children.map((child) => child.name) ?? [];
check(
  'auto-layout usa el orden visual, no el orden DOM',
  visualStack?.layoutMode === 'VERTICAL' &&
    visualNames.join('|') === 'arriba|medio-en-pantalla|abajo-en-dom',
  visualNames.join(' | '),
);

const layeredHero = box('hero-layered', 1000, 720, [
  { ...rect('imagenes-abajo', 1000, 120, null), rect: { x: 0, y: 500, width: 1000, height: 120 } },
  {
    ...rect('mapa-absoluto', 1000, 620, {
      type: 'SOLID',
      color: { r: 0, g: 0, b: 0 },
      opacity: 1,
    }),
    rect: { x: 0, y: 0, width: 1000, height: 620 },
    layout: { ...rect('tmp', 1, 1, null).layout, absolute: true },
  },
  { ...linea('copy-arriba', 120, 'Texto del hero'), rect: { x: 120, y: 120, width: 400, height: 40 } },
], true);
layeredHero.layout.mode = 'VERTICAL';
layeredHero.layout.origin = 'css-flex';
const layeredHeroDoc = {
  version: 1,
  source: { url: 'test://hero-layered', title: 'hero-layered', capturedAt: new Date().toISOString(), viewport: { width: 1000, height: 720 }, dpr: 1 },
  options: {},
  root: box('pagina', 1000, 720, [layeredHero], false),
  assets: {},
  fonts: [],
  stats: { nodes: 5, texts: 1, images: 0, skipped: 0, durationMs: 0 },
  warnings: [],
};
const layeredHeroRun = await runPlugin(layeredHeroDoc, {
  clipToViewport: false,
  useAutoLayout: true,
  createComponents: false,
  createStyles: false,
});
const layeredHeroNode = layeredHeroRun.record.page.children[0]?.children[0];
check(
  'un hero con capas absolutas conserva posiciones en vez de bajar el texto',
  layeredHeroNode?.layoutMode === 'NONE' &&
    layeredHeroNode.children.map((child) => child.name).join('|') === 'imagenes-abajo|mapa-absoluto|copy-arriba',
  `${layeredHeroNode?.layoutMode}; ${layeredHeroNode?.children.map((child) => child.name).join(' | ')}`,
);

/* ------------------------------------------------------------------ */
/* Texto: la fuente sustituta no puede rehacer la maquetacion           */
/* ------------------------------------------------------------------ */

/*
 * Si la familia original no esta en Figma entra una sustituta, y casi nunca
 * mide igual. El plugin tiene que absorber esa diferencia sin cambiar cuantas
 * lineas ocupa el texto — y sobre todo sin aplanar a una sola linea un parrafo
 * que el navegador ya habia partido, que es como un titular de dos lineas
 * acababa saliendose del correo por la derecha.
 */
const parrafo = (name, chars, boxWidth, boxHeight) => {
  const nodo = linea(name, 0, chars);
  nodo.rect = { x: 0, y: 0, width: boxWidth, height: boxHeight };
  // Interlinea explicita: de ella sale el numero de lineas, y con `AUTO` el
  // calculo dependeria de la heuristica del doble en vez de la del plugin.
  nodo.text.segments[0].lineHeight = { unit: 'PIXELS', value: 24 };
  return nodo;
};

const textoDoc = (nodo) => ({
  version: 1,
  source: { url: 'test://texto', title: 'texto', capturedAt: new Date().toISOString(), viewport: { width: 800, height: 400 }, dpr: 1 },
  options: {},
  root: { ...rect('hoja', 800, 400, null), children: [nodo] },
  assets: {},
  fonts: [],
  stats: { nodes: 2, texts: 1, images: 0, skipped: 0, durationMs: 0 },
  warnings: [],
});

const soloTexto = { createComponents: false, createStyles: false };

// El doble mide una linea como `caracteres * fontSize * 0.55`. Con 16px eso son
// 8.8px por caracter, asi que 90 caracteres ocupan 792px: en una caja de 300
// salen 3 lineas donde el navegador uso 2 (48px con interlinea de 24).
const largo = 'a'.repeat(90);
const parrafoRun = await runPlugin(textoDoc(parrafo('parrafo', largo, 300, 48)), soloTexto);
const parrafoNodo = parrafoRun.record.page.children[0]?.children[0];
check(
  'un parrafo que ya venia partido no se aplana a una sola linea',
  parrafoNodo && parrafoNodo.width < 400,
  `${Math.round(parrafoNodo?.width ?? 0)}px de ancho; la linea entera serian ${Math.round(largo.length * 16 * 0.55)}`,
);
check(
  'y se le deja crecer hacia abajo en vez de recortarlo',
  parrafoNodo && parrafoNodo.height > 48,
  `${Math.round(parrafoNodo?.height ?? 0)}px de alto`,
);

// 105 caracteres son 924px: en una caja de 300 salen 4 lineas donde el
// navegador uso 3 (72px con interlinea de 24). Un 3% menos de cuerpo los mete
// en 3 sin mover la caja, que es lo que evita que el titular se coma el
// parrafo de debajo.
const justo = 'c'.repeat(105);
const justoRun = await runPlugin(textoDoc(parrafo('justo', justo, 300, 72)), soloTexto);
const justoNodo = justoRun.record.page.children[0]?.children[0];
check(
  'un texto que se pasa de linea se encoge en vez de desbordar la caja',
  justoNodo && justoNodo.height <= 72 + 1 && Math.abs(justoNodo.width - 300) < 1,
  `${Math.round(justoNodo?.width ?? 0)}x${Math.round(justoNodo?.height ?? 0)} con cuerpo ${justoNodo?.fontSize?.toFixed(1)}`,
);
check(
  'y el ajuste del cuerpo se queda en lo imperceptible',
  justoNodo && justoNodo.fontSize >= 16 * 0.88 && justoNodo.fontSize < 16,
  `${justoNodo?.fontSize?.toFixed(2)} frente a 16`,
);

// 30 caracteres son 264px: no caben en 250, pero el navegador si los tenia en
// una sola linea (24px de alto). Ese si hay que estirarlo a lo ancho.
const corto = 'b'.repeat(30);
const lineaRun = await runPlugin(textoDoc(parrafo('linea', corto, 250, 24)), soloTexto);
const lineaNodo = lineaRun.record.page.children[0]?.children[0];
check(
  'una sola linea que no cabe nunca se parte en dos',
  lineaNodo && lineaNodo.height <= 25,
  `${Math.round(lineaNodo?.width ?? 0)}x${Math.round(lineaNodo?.height ?? 0)} con cuerpo ${lineaNodo?.fontSize?.toFixed(1)}`,
);

const truncado = parrafo(
  'truncado',
  'Titulo largo que en la web acaba con puntos suspensivos'.repeat(3),
  120,
  24,
);
truncado.text.truncate = true;
truncado.text.maxLines = 1;
const truncadoRun = await runPlugin(textoDoc(truncado), soloTexto);
const truncadoNodo = truncadoRun.record.page.children[0]?.children[0];
check(
  'un texto con ellipsis conserva su caja visible',
  truncadoNodo &&
    Math.abs(truncadoNodo.width - 120) < 1 &&
    Math.abs(truncadoNodo.height - 24) < 1,
  `${Math.round(truncadoNodo?.width ?? 0)}x${Math.round(truncadoNodo?.height ?? 0)}`,
);

const headingRun = (name, texto, x, y, width, color) => {
  const node = linea(name, y, texto);
  node.tag = 'span';
  node.rect = { x, y, width, height: 44 };
  node.text.segments[0].end = texto.length;
  node.text.segments[0].fontSize = 36;
  node.text.segments[0].lineHeight = { unit: 'PIXELS', value: 43.2 };
  node.text.segments[0].fills = [{ type: 'SOLID', color, opacity: 1 }];
  return node;
};
const headingMulticolor = {
  ...rect('heading-multicolor', 564, 88, null),
  name: 'h2.framer-text',
  tag: 'h2',
  rect: { x: 20, y: 20, width: 564, height: 88 },
  children: [
    headingRun('construyen ventajas injustas', 'construyen ventajas injustas', 20, 64, 425, { r: 0.45, g: 0.43, b: 0.39 }),
    headingRun('Donde', 'Donde', 20, 20, 100, { r: 0, g: 0, b: 0 }),
    headingRun('los', 'los', 127, 20, 43, { r: 0, g: 0, b: 0 }),
    headingRun('mejores', 'mejores', 177, 20, 121, { r: 0.45, g: 0.43, b: 0.39 }),
    headingRun('operadores', 'operadores', 305, 20, 171, { r: 0, g: 0, b: 0 }),
    { ...rect('br', 0.01, 44, null), tag: 'br', rect: { x: 483, y: 20, width: 0.01, height: 44 } },
  ],
};
const headingRunResult = await runPlugin(textoDoc(headingMulticolor), soloTexto);
const headingNode = headingRunResult.record.page.children[0]?.children[0];
const headingText = headingNode?.children?.[0];
check(
  'un heading multicolor separado en spans se importa como un solo texto',
  headingNode?.type === 'FRAME' &&
    headingNode.children.length === 1 &&
    headingText?.type === 'TEXT' &&
    headingText.characters === 'Donde los mejores operadores\nconstruyen ventajas injustas',
  `${headingNode?.children.length ?? 0} hijos; ${JSON.stringify(headingText?.characters)}`,
);
check(
  'el heading multicolor conserva rangos de color dentro de ese texto',
  headingText?.ranges.filter((range) => range.name === 'fills').length >= 3,
  `${headingText?.ranges.filter((range) => range.name === 'fills').length ?? 0} rangos`,
);

/* ------------------------------------------------------------------ */
/* Orden de pintado: Figma no tiene z-index                             */
/* ------------------------------------------------------------------ */

/*
 * Se prueba la funcion suelta y no la captura entera: lo unico que necesita del
 * estilo calculado son cuatro propiedades, asi que no hace falta un navegador
 * para comprobar que el orden sale como lo pintaba CSS.
 */
const paintBundle = await esbuild.build({
  entryPoints: [resolve(root, 'packages/extension/src/content/paint.ts')],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'neutral',
  logLevel: 'silent',
});
const { inPaintOrder } = await import(
  `data:text/javascript;base64,${Buffer.from(paintBundle.outputFiles[0].text).toString('base64')}`
);

const capa = (name, style) => ({
  id: name,
  name,
  layout: { absolute: style.position !== 'static' },
  style: Object.assign(style, { fills: [] }),
  children: [],
});
// El orden del array es el del documento. `enlinea` va antes que `flujo` a
// proposito: es lo que distingue las dos ramas, porque el contenido en linea
// pinta por encima de los bloques pero se lee despues.
const escena = [
  capa('encima', { position: 'absolute', zIndex: '3', float: 'none', display: 'block' }),
  capa('medio', { position: 'absolute', zIndex: '1', float: 'none', display: 'block' }),
  capa('detras', { position: 'absolute', zIndex: '-1', float: 'none', display: 'block' }),
  capa('enlinea', { position: 'static', zIndex: 'auto', float: 'none', display: 'inline' }),
  capa('flujo', { position: 'static', zIndex: 'auto', float: 'none', display: 'block' }),
];
const ordenar = (mode) => inPaintOrder(escena, mode, (node) => node.style).map((node) => node.name).join(' ');

check(
  'los hijos salen en el orden en que CSS los pintaba',
  ordenar('NONE') === 'detras flujo enlinea medio encima',
  ordenar('NONE'),
);
/*
 * El caso que enterraba texto en una pagina real: una seccion flex con la foto
 * de fondo en un `.bg` absoluto sin z-index, y el contenido en flujo con
 * `z-index: 2`. El z-index no hace nada en un bloque normal, pero si en un hijo
 * de flex o de grid, asi que el contenido va delante. Al tratar todo lo que
 * esta en flujo como una capa fija, la foto se pintaba encima del titular.
 */
const seccion = [
  capa('bg', { position: 'absolute', zIndex: 'auto', float: 'none', display: 'block' }),
  capa('inner', { position: 'static', zIndex: '2', float: 'none', display: 'block' }),
];
const ordenSeccion = inPaintOrder(seccion, 'VERTICAL', (node) => node.style)
  .map((node) => node.name)
  .join(' ');
check(
  'un z-index explicito gana aunque el nodo no este posicionado',
  ordenSeccion === 'bg inner',
  `${ordenSeccion} (el ultimo se pinta encima)`,
);

/*
 * Y el ultimo caso: la foto en un `.bg` absoluto y el titular dentro de un
 * bloque en flujo sin z-index, con su envoltorio posicionado un par de niveles
 * mas abajo. En CSS ese descendiente se pinta en el paso 8, que va en orden de
 * arbol, asi que queda por delante de la foto. Mirando solo a los hermanos, la
 * foto ganaba y se comia el titular.
 */
const dentro = capa('sub-heading', { position: 'relative', zIndex: 'auto', float: 'none', display: 'block' });
const conTitular = capa('vertical', { position: 'static', zIndex: 'auto', float: 'none', display: 'block' });
conTitular.children = [{ ...dentro, children: [] }];
const hero = [
  capa('bg', { position: 'absolute', zIndex: 'auto', float: 'none', display: 'block' }),
  conTitular,
];
const ordenHero = inPaintOrder(hero, 'NONE', (node) => node.style)
  .map((node) => node.name)
  .join(' ');
check(
  'un bloque en flujo sube con lo posicionado que lleva dentro',
  ordenHero === 'bg vertical',
  `${ordenHero} (el ultimo se pinta encima)`,
);

check(
  'con auto-layout se respeta la secuencia de lectura',
  ordenar('VERTICAL') === 'detras enlinea flujo medio encima',
  ordenar('VERTICAL'),
);

const mediaBehindDoc = {
  version: 1,
  source: { url: 'test://media-z', title: 'media-z', capturedAt: new Date().toISOString(), viewport: { width: 500, height: 300 }, dpr: 1 },
  options: {},
  root: {
    ...box('tile-wrapper', 500, 300, [
      {
        ...box('tile-content', 300, 120, [
          { ...linea('headline', 40, 'Texto por delante'), rect: { x: 40, y: 40, width: 220, height: 32 } },
        ], false),
        rect: { x: 40, y: 40, width: 300, height: 120 },
      },
      {
        ...rect('tile-image-wrapper', 500, 300, { type: 'IMAGE', assetId: 'foto', scaleMode: 'FILL', opacity: 1 }),
        rect: { x: 0, y: 0, width: 500, height: 300 },
        layout: { ...rect('tmp', 1, 1, null).layout, absolute: true },
      },
    ], true),
  },
  assets: { foto: { id: 'foto', kind: 'image', src: 'test://foto.png', mime: 'image/png', data: 'AAAA' } },
  fonts: [],
  stats: { nodes: 4, texts: 1, images: 1, skipped: 0, durationMs: 0 },
  warnings: [],
};
const mediaBehindRun = await runPlugin(mediaBehindDoc, {
  createComponents: false,
  createStyles: false,
});
const mediaCard = mediaBehindRun.record.page.children[0];
check(
  'una imagen absoluta de fondo se importa detras del texto',
  mediaCard?.children[0]?.name === 'tile-image-wrapper' && mediaCard?.children.at(-1)?.name === 'tile-content',
  mediaCard?.children.map((node) => node.name).join(' -> '),
);

const startFrameDoc = {
  version: 1,
  source: { url: 'test://start-frame', title: 'start-frame', capturedAt: new Date().toISOString(), viewport: { width: 500, height: 260 }, dpr: 1 },
  options: {},
  root: {
    ...box('inline-media-wrapper', 500, 260, [
      {
        ...box('picture.start-frame', 500, 260, [
          {
            ...rect('img', 500, 260, { type: 'IMAGE', assetId: 'poster', scaleMode: 'FILL', opacity: 1 }),
            kind: 'image',
            tag: 'img',
            assetId: 'poster',
          },
        ], false),
        style: { ...rect('tmp', 1, 1, null).style, opacity: 0 },
      },
      {
        ...rect('video#promo', 500, 260, { type: 'SOLID', color: { r: 0.1, g: 0.1, b: 0.12 }, opacity: 1 }),
        tag: 'video',
        layout: { ...rect('tmp', 1, 1, null).layout, absolute: true },
      },
    ], false),
  },
  assets: { poster: { id: 'poster', kind: 'image', src: 'test://poster.png', mime: 'image/png', data: 'AAAA' } },
  fonts: [],
  stats: { nodes: 4, texts: 0, images: 1, skipped: 0, durationMs: 0 },
  warnings: [],
};
const startFrameRun = await runPlugin(startFrameDoc, {
  createComponents: false,
  createStyles: false,
});
const startFrameRoot = startFrameRun.record.page.children[0];
const startFramePicture = descendantsOf(startFrameRoot).find((node) => node.name === 'picture.start-frame');
const startFrameVideo = descendantsOf(startFrameRoot).find((node) => node.name === 'video#promo');
const startFrameImage = descendantsOf(startFrameRoot).find((node) => node.name === 'img');
check(
  'un video negro deja paso al start-frame con imagen',
  startFramePicture?.opacity === 1 &&
    startFramePicture?.visible !== false &&
    startFrameVideo?.visible === false &&
    (startFrameImage?.fills ?? []).some((fill) => fill.type === 'IMAGE'),
  `picture op=${startFramePicture?.opacity}; video visible=${startFrameVideo?.visible}`,
);

/* ------------------------------------------------------------------ */
/* Viewports: varias capturas de la misma pagina en un documento        */
/* ------------------------------------------------------------------ */

/*
 * Capturar a 1440 y a 480 son dos recorridos independientes, y los dos numeran
 * sus nodos desde `n1` y sus assets desde `img_1`. Al juntarlos, si no se
 * reetiquetan, el segundo pisa al primero: las mesas quedan compartiendo
 * imagenes que no son suyas.
 */
const { composeViewports } = await import(
  `data:text/javascript;base64,${Buffer.from(
    (
      await esbuild.build({
        entryPoints: [resolve(root, 'packages/extension/src/compose.ts')],
        bundle: true,
        write: false,
        format: 'esm',
        platform: 'neutral',
        logLevel: 'silent',
      })
    ).outputFiles[0].text,
  ).toString('base64')}`
);

const capturaDe = (ancho, alto) => ({
  version: 1,
  source: { url: 'test://responsive', title: 'Pagina', capturedAt: new Date().toISOString(), viewport: { width: ancho, height: alto }, dpr: 1 },
  options: {},
  root: {
    ...rect('n1', ancho, alto, { type: 'IMAGE', assetId: 'img_1', scaleMode: 'FILL', opacity: 1 }),
    children: [{ ...rect('n2', 100, 30, null), assetId: 'img_1', kind: 'image' }],
  },
  assets: { img_1: { id: 'img_1', kind: 'image', src: `test://${ancho}.png`, mime: 'image/png', data: 'AAAA' } },
  fonts: [{ family: 'Inter', weight: 400, italic: false }],
  stats: { nodes: 2, texts: 0, images: 1, skipped: 0, durationMs: 10 },
  warnings: [],
});

const compuesto = composeViewports([
  { width: 480, doc: capturaDe(480, 900) },
  { width: 1440, doc: capturaDe(1440, 700) },
]);
const mesas = compuesto.root.children;

check(
  'las mesas salen de mayor a menor y sin solaparse',
  mesas.length === 2 &&
    mesas[0].rect.width > mesas[1].rect.width &&
    mesas[0].rect.x + mesas[0].rect.width <= mesas[1].rect.x,
  mesas.map((m) => `${m.name}@${m.rect.x}`).join(' '),
);

const idsCompuestos = [];
const refsCompuestas = [];
(function recorrer(node) {
  idsCompuestos.push(node.id);
  if (node.assetId) refsCompuestas.push(node.assetId);
  for (const fill of node.style.fills) if (fill.assetId) refsCompuestas.push(fill.assetId);
  for (const child of node.children) recorrer(child);
})(compuesto.root);

check(
  'los ids de dos capturas no chocan al juntarlas',
  new Set(idsCompuestos).size === idsCompuestos.length,
  idsCompuestos.join(' '),
);
check(
  'cada mesa sigue apuntando a sus propias imagenes',
  refsCompuestas.length > 0 && refsCompuestas.every((id) => compuesto.assets[id]),
  Object.keys(compuesto.assets).join(' '),
);
// Con temas, la rejilla: una columna por ancho y una fila por tema. Puestos en
// fila los seis, comparar claro y oscuro del mismo ancho seria imposible.
const rejilla = composeViewports([
  { width: 1440, theme: 'light', doc: capturaDe(1440, 700) },
  { width: 480, theme: 'light', doc: capturaDe(480, 900) },
  { width: 1440, theme: 'dark', doc: capturaDe(1440, 700) },
  { width: 480, theme: 'dark', doc: capturaDe(480, 900) },
]);
const porNombre = new Map(rejilla.root.children.map((m) => [m.name, m.rect]));
check(
  'claro y oscuro del mismo ancho caen en la misma columna',
  porNombre.get('1440px · light')?.x === porNombre.get('1440px · dark')?.x &&
    porNombre.get('480px · light')?.x === porNombre.get('480px · dark')?.x,
  [...porNombre].map(([n, r]) => `${n}@${r.x},${r.y}`).join(' '),
);
check(
  'y cada tema en su propia fila, sin montarse',
  porNombre.get('1440px · light')?.y === 0 &&
    (porNombre.get('1440px · dark')?.y ?? 0) >= 900,
  `oscuro empieza en y=${porNombre.get('1440px · dark')?.y}`,
);

check(
  'una sola captura no se envuelve en un contenedor de mas',
  composeViewports([{ width: 1440, doc: capturaDe(1440, 700) }]).root.id === 'n1',
);

// Y el plugin tiene que poder importar lo compuesto igual que una captura suelta.
const compuestoRun = await runPlugin(compuesto, { createComponents: false, createStyles: false });
check(
  'el plugin importa un documento de varias mesas sin errores',
  !compuestoRun.record.uiMessages.find((m) => m.type === 'error') &&
    compuestoRun.record.page.children[0]?.children.length === 2,
  compuestoRun.record.uiMessages.find((m) => m.type === 'error')?.message ?? '2 mesas',
);
const compuestoImageFills = descendantsOf(compuestoRun.record.page)
  .flatMap((node) => node.fills ?? [])
  .filter((fill) => fill.type === 'IMAGE');
check(
  'el plugin aplica imagenes en documentos compuestos por viewports',
  compuestoImageFills.length >= 2,
  `${compuestoImageFills.length} fills de imagen`,
);

/* ------------------------------------------------------------------ */
/* Fuentes: cuando la original no esta, que la sustituta se parezca      */
/* ------------------------------------------------------------------ */

/*
 * Las plataformas que autoalojan tipografias reescriben el nombre de la
 * familia: `customhl-68c31afb129a84b035f3d6db-HelveticaNeueLTStd-Hv`. El peso
 * vive ahi dentro y no en `font-weight`, asi que sin leerlo un titular pensado
 * en Heavy se importaba en Regular.
 */
const conFuente = (familia, peso, texto) => {
  const nodo = parrafo('t', texto, 600, 24);
  nodo.text.segments[0].font = { family: familia, weight: peso, italic: false };
  return textoDoc(nodo);
};
const primerTexto = (run) => run.record.page.children[0]?.children[0];

const pesado = primerTexto(
  await runPlugin(conFuente('customhl-68c31afb129a84b035f3d6db-HelveticaNeueLTStd-Hv', 400, 'Titular'), soloTexto),
);
check(
  'el peso escondido en el nombre de la familia se respeta',
  pesado && /black|heavy|bold/i.test(pesado.fontName.style),
  `${pesado?.fontName.family} ${pesado?.fontName.style}`,
);

const medio = primerTexto(
  await runPlugin(conFuente('customhl-68cc76aa309ef01ffd1325f1-HelveticaNeueLTStd-Md', 400, 'Medio'), soloTexto),
);
check(
  'y distingue Medium de Regular',
  medio && /medium/i.test(medio.fontName.style),
  `${medio?.fontName.family} ${medio?.fontName.style}`,
);

// Una serif que no esta en el catalogo no puede acabar en un palo seco: cambia
// el caracter del texto mucho mas que un peso.
const serif = primerTexto(await runPlugin(conFuente('Times New Roman', 400, 'Serif'), soloTexto));
check(
  'una serif ausente se sustituye por otra serif',
  serif && /georgia|serif|times/i.test(serif.fontName.family),
  `Times New Roman -> ${serif?.fontName.family}`,
);

const mono = primerTexto(await runPlugin(conFuente('Consolas', 400, 'Mono'), soloTexto));
check(
  'y una monoespaciada por otra monoespaciada',
  mono && /mono|courier|code/i.test(mono.fontName.family),
  `Consolas -> ${mono?.fontName.family}`,
);

/* ------------------------------------------------------------------ */
/* Componentes: cada instancia conserva foto y texto propios           */
/* ------------------------------------------------------------------ */

const fotoCard = (name, x, assetId, texto) => {
  const caption = linea(`${name}-texto`, 92, texto);
  caption.rect = { x: x + 12, y: 92, width: 112, height: 24 };
  return {
    ...rect(name, 136, 132, { type: 'IMAGE', assetId, scaleMode: 'FILL', opacity: 1 }),
    rect: { x, y: 0, width: 136, height: 132 },
    children: [caption],
  };
};

const fotoDoc = {
  version: 1,
  source: { url: 'test://fotos', title: 'fotos', capturedAt: new Date().toISOString(), viewport: { width: 320, height: 160 }, dpr: 1 },
  options: {},
  root: {
    ...rect('grid', 320, 160, null),
    children: [
      fotoCard('Ventas', 0, 'foto_1', 'Ventas'),
      fotoCard('Growth', 160, 'foto_2', 'Growth'),
    ],
  },
  assets: {
    foto_1: { id: 'foto_1', kind: 'image', src: 'test://ventas.png', mime: 'image/png', data: 'AAAA' },
    foto_2: { id: 'foto_2', kind: 'image', src: 'test://growth.png', mime: 'image/png', data: 'BBBB' },
  },
  fonts: [],
  stats: { nodes: 5, texts: 2, images: 2, skipped: 0, durationMs: 0 },
  warnings: [],
};

const fotoRun = await runPlugin(fotoDoc, {
  componentMinRepeats: 2,
  componentMinNodes: 2,
  createStyles: false,
});
const fotoInstances = descendantsOf(fotoRun.record.page).filter((node) => node.type === 'INSTANCE');
const imageHashesOf = (node) => descendantsOf(node)
  .flatMap((current) => current.fills ?? [])
  .filter((fill) => fill.type === 'IMAGE')
  .map((fill) => fill.imageHash)
  .filter(Boolean);
const fotoHashes = fotoInstances.map((instance) => imageHashesOf(instance)[0]).filter(Boolean);
check(
  'cada instancia de tarjeta conserva su foto de fondo',
  fotoHashes.length === 2 && new Set(fotoHashes).size === 2,
  fotoHashes.join(' · '),
);
check(
  'cada instancia de tarjeta conserva su texto',
  fotoInstances.map((instance) => textsOf(instance).join(' ')).join('|') === 'Ventas|Growth',
  fotoInstances.map((instance) => textsOf(instance).join(' ')).join(' | '),
);

const missingMasterImageDoc = {
  ...fotoDoc,
  assets: {
    foto_1: { id: 'foto_1', kind: 'image', src: 'test://sin-datos.png', mime: 'image/png' },
    foto_2: { id: 'foto_2', kind: 'image', src: 'test://growth.png', mime: 'image/png', data: 'BBBB' },
  },
};
const missingMasterImageRun = await runPlugin(missingMasterImageDoc, {
  componentMinRepeats: 2,
  componentMinNodes: 2,
  createStyles: false,
});
const missingMasterImageInstances = descendantsOf(missingMasterImageRun.record.page).filter(
  (node) => node.type === 'INSTANCE',
);
const missingMasterImageHashes = missingMasterImageInstances.map((instance) => imageHashesOf(instance)[0] ?? '');
check(
  'una instancia puede insertar foto aunque el master no tenga slot de imagen',
  Boolean(missingMasterImageHashes[1]),
  missingMasterImageHashes.join(' · '),
);

const absoluteBg = (name, x, assetId) => {
  const bg = {
    ...rect(`${name}-bg`, 136, 132, { type: 'IMAGE', assetId, scaleMode: 'FILL', opacity: 1 }),
    rect: { x, y: 0, width: 136, height: 132 },
    kind: 'image',
    tag: 'img',
    assetId,
  };
  bg.layout.absolute = true;
  return bg;
};
const zCard = (name, x, assetId, texto) => {
  const caption = linea(`${name}-texto`, 48, texto);
  caption.rect = { x: x + 16, y: 48, width: 104, height: 24 };
  const card = {
    ...rect(name, 136, 132, null),
    rect: { x, y: 0, width: 136, height: 132 },
    children: [absoluteBg(name, x, assetId), caption],
  };
  card.layout.mode = 'VERTICAL';
  card.layout.origin = 'inferred';
  return card;
};

const zIndexComponentDoc = {
  version: 1,
  source: { url: 'test://z-componentes', title: 'z-componentes', capturedAt: new Date().toISOString(), viewport: { width: 320, height: 160 }, dpr: 1 },
  options: {},
  root: {
    ...rect('grid', 320, 160, null),
    children: [
      zCard('Uno', 0, 'foto_1', 'Texto arriba'),
      zCard('Dos', 160, 'foto_2', 'Otro texto'),
    ],
  },
  assets: {
    foto_1: { id: 'foto_1', kind: 'image', src: 'test://uno.png', mime: 'image/png', data: 'AAAA' },
    foto_2: { id: 'foto_2', kind: 'image', src: 'test://dos.png', mime: 'image/png', data: 'BBBB' },
  },
  fonts: [],
  stats: { nodes: 7, texts: 2, images: 2, skipped: 0, durationMs: 0 },
  warnings: [],
};
const zIndexComponentRun = await runPlugin(zIndexComponentDoc, {
  componentMinRepeats: 2,
  componentMinNodes: 3,
  createStyles: false,
});
const zInstance = descendantsOf(zIndexComponentRun.record.page).find((node) => node.type === 'INSTANCE');
const zChildren = zInstance?.children ?? [];
check(
  'el z-index de un componente conserva la imagen detras del texto',
  zChildren[0]?.type === 'RECTANGLE' &&
    (zChildren[0].fills ?? []).some((fill) => fill.type === 'IMAGE') &&
    zChildren[zChildren.length - 1]?.type === 'TEXT',
  zChildren.map((node) => node.name).join(' -> '),
);

const menuText = (name, text, x, y, width, height = 30, size = 24) => {
  const node = linea(name, y, text);
  node.rect = { x, y, width, height };
  node.style.visible = false;
  node.style.opacity = 0;
  node.text.segments[0].end = text.length;
  node.text.segments[0].fontSize = size;
  node.text.segments[0].lineHeight = { unit: 'PIXELS', value: height };
  node.text.segments[0].fills = [{ type: 'SOLID', color: { r: 0.12, g: 0.12, b: 0.13 }, opacity: 1 }];
  return node;
};

const appleStoreFlyout = {
  ...box('div#globalnav-submenu-link-store', 1200, 44, [
    {
      ...box('div.globalnav-flyout-scroll-container', 1200, 0, [
        {
          ...box('div.globalnav-flyout-content', 760, 340, [
            {
              ...box('div.globalnav-submenu-group', 260, 250, [
                menuText('h2#store-heading', 'Shop', 240, 118, 120, 16, 12),
                menuText('Shop the Latest', 'Shop the Latest', 240, 144, 220, 38),
                menuText('Mac', 'Mac', 240, 182, 220, 38),
                menuText('iPad', 'iPad', 240, 220, 220, 38),
                menuText('iPhone', 'iPhone', 240, 258, 220, 38),
                menuText('Accessories', 'Accessories', 240, 296, 220, 38),
              ], false),
              rect: { x: 240, y: 118, width: 260, height: 250 },
              style: { ...rect('tmp', 1, 1, null).style, visible: false },
              meta: { className: 'globalnav-submenu-group globalnav-submenu-group-elevated' },
            },
            {
              ...box('div.globalnav-submenu-group.quick', 180, 190, [
                menuText('h2#quick-heading', 'Quick Links', 540, 118, 140, 16, 12),
                menuText('Find a Store', 'Find a Store', 540, 146, 150, 24, 14),
                menuText('Order Status', 'Order Status', 540, 170, 150, 24, 14),
              ], false),
              rect: { x: 540, y: 118, width: 180, height: 190 },
              style: { ...rect('tmp', 1, 1, null).style, visible: false },
              meta: { className: 'globalnav-submenu-group' },
            },
          ], false),
          rect: { x: 220, y: 84, width: 760, height: 340 },
          layout: { ...rect('tmp', 1, 1, null).layout, mode: 'HORIZONTAL', origin: 'css-flex' },
          style: { ...rect('tmp', 1, 1, null).style, visible: false },
          meta: { className: 'globalnav-flyout-content globalnav-submenu-content' },
        },
      ]),
      rect: { x: 0, y: 84, width: 1200, height: 0 },
      layout: {
        ...rect('tmp', 1, 1, null).layout,
        mode: 'VERTICAL',
        padding: [0, 220, 0, 220],
        clip: true,
        scroll: true,
        origin: 'inferred',
      },
      style: { ...rect('tmp', 1, 1, null).style, visible: false },
      meta: { className: 'globalnav-flyout-scroll-container' },
    },
  ]),
  rect: { x: 0, y: 40, width: 1200, height: 44 },
  layout: {
    ...rect('tmp', 1, 1, null).layout,
    mode: 'VERTICAL',
    padding: [44, 0, 0, 0],
    absolute: true,
    clip: true,
    origin: 'inferred',
  },
  style: {
    ...rect('tmp', 1, 1, null).style,
    visible: false,
    fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 }, opacity: 1 }],
  },
  meta: {
    domId: 'globalnav-submenu-link-store',
    selector: 'div#globalnav-submenu-link-store',
    className: 'globalnav-flyout globalnav-submenu',
  },
};

const appleMacFlyout = {
  ...box('div#globalnav-submenu-link-mac', 1200, 44, [
    {
      ...box('div.globalnav-flyout-scroll-container.mac', 1200, 0, [
        {
          ...box('div.globalnav-flyout-content.mac', 760, 508, [
            menuText('Explore All Mac', 'Explore All Mac', 240, 144, 220, 38),
            menuText('MacBook Air', 'MacBook Air', 240, 182, 220, 38),
            menuText('MacBook Pro', 'MacBook Pro', 240, 220, 220, 38),
          ], false),
          rect: { x: 220, y: 84, width: 760, height: 508 },
          style: { ...rect('tmp', 1, 1, null).style, visible: false },
          meta: { className: 'globalnav-flyout-content globalnav-submenu-content' },
        },
      ]),
      rect: { x: 0, y: 84, width: 1200, height: 0 },
      layout: {
        ...rect('tmp', 1, 1, null).layout,
        mode: 'VERTICAL',
        clip: true,
        scroll: true,
        origin: 'inferred',
      },
      style: { ...rect('tmp', 1, 1, null).style, visible: false },
      meta: { className: 'globalnav-flyout-scroll-container' },
    },
  ]),
  rect: { x: 0, y: 40, width: 1200, height: 44 },
  layout: {
    ...rect('tmp', 1, 1, null).layout,
    mode: 'VERTICAL',
    padding: [44, 0, 0, 0],
    absolute: true,
    clip: true,
    origin: 'inferred',
  },
  style: {
    ...rect('tmp', 1, 1, null).style,
    visible: false,
    fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 }, opacity: 1 }],
  },
  meta: {
    domId: 'globalnav-submenu-link-mac',
    selector: 'div#globalnav-submenu-link-mac',
    className: 'globalnav-flyout globalnav-submenu',
  },
};

const appleMenuDoc = {
  version: 1,
  source: { url: 'https://www.apple.com/', title: 'apple-menu', capturedAt: new Date().toISOString(), viewport: { width: 1200, height: 720 }, dpr: 1 },
  options: {},
  root: {
    ...box('body', 1200, 720, [
      {
        ...box('div#globalheader', 0.01, 0.01, [
          {
            ...box('nav#globalnav', 1200, 44, [appleStoreFlyout, appleMacFlyout], false),
            rect: { x: 0, y: 40, width: 1200, height: 44 },
            layout: { ...rect('tmp', 1, 1, null).layout, mode: 'VERTICAL', origin: 'inferred' },
            meta: { domId: 'globalnav', className: 'globalnav js globalnav-submenus-disabled' },
          },
        ], false),
        meta: { domId: 'globalheader' },
      },
      {
        ...box('main.main', 1200, 720, [], true),
        rect: { x: 0, y: 0, width: 1200, height: 720 },
        style: {
          ...rect('tmp', 1, 1, null).style,
          fills: [{ type: 'SOLID', color: { r: 0.9, g: 0.9, b: 0.92 }, opacity: 1 }],
        },
      },
    ], false),
    layout: { ...rect('tmp', 1, 1, null).layout, mode: 'VERTICAL', origin: 'inferred' },
  },
  assets: {},
  fonts: [],
  stats: { nodes: 19, texts: 10, images: 0, skipped: 0, durationMs: 0 },
  warnings: [],
};

const appleMenuRun = await runPlugin(appleMenuDoc, {
  useAutoLayout: true,
  createComponents: false,
  createStyles: false,
});
const appleMenuRoot = appleMenuRun.record.page.children[0];
const appleStoreNode = descendantsOf(appleMenuRoot).find((node) => node.name === 'div#globalnav-submenu-link-store');
const appleMacNode = descendantsOf(appleMenuRoot).find((node) => node.name === 'div#globalnav-submenu-link-mac');
const appleHeaderNode = descendantsOf(appleMenuRoot).find((node) => node.name === 'div#globalheader');
const appleNav = descendantsOf(appleMenuRoot).find((node) => node.name === 'nav#globalnav');
const appleLatestText = descendantsOf(appleStoreNode ?? { children: [] }).find(
  (node) => node.type === 'TEXT' && node.characters === 'Shop the Latest',
);
check(
  'el mega menu Store de Apple se abre aunque la captura venga cerrada',
  appleStoreNode &&
    appleStoreNode.visible !== false &&
    appleStoreNode.height > 340 &&
    appleStoreNode.clipsContent === false &&
    appleLatestText?.visible !== false &&
    appleLatestText?.opacity === 1,
  `menu ${Math.round(appleStoreNode?.height ?? 0)}px; texto visible=${appleLatestText?.visible}`,
);
check(
  'el header global de Apple queda por encima del contenido principal',
  appleMenuRoot?.children.at(-1) === appleHeaderNode && appleHeaderNode?.layoutPositioning === 'ABSOLUTE',
  appleMenuRoot?.children.map((node) => `${node.name}:${node.layoutPositioning}`).join(' -> '),
);
check(
  'la normalizacion no abre todos los submenus de Apple',
  appleMacNode?.visible === false && appleMacNode?.height <= 45,
  `Mac visible=${appleMacNode?.visible}; alto=${Math.round(appleMacNode?.height ?? 0)}`,
);
check(
  'los submenus ocultos no deforman el alto del nav de Apple',
  appleNav && appleNav.height <= 50,
  `nav ${Math.round(appleNav?.height ?? 0)}px`,
);

/* ------------------------------------------------------------------ */
/* Iconos: dos dibujos distintos no son el mismo componente             */
/* ------------------------------------------------------------------ */

/*
 * Una paleta de modulos son N tarjetas identicas salvo por el icono. Como la
 * firma de componente ignoraba el asset, las N caian en el mismo grupo y todas
 * las instancias heredaban el dibujo del maestro: once iconos convertidos en
 * once copias del primero.
 */
const glifo = (color) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="${color}"/></svg>`;

const tarjeta = (name, x, assetId) => ({
  ...rect(name, 80, 80, null),
  rect: { x, y: 0, width: 80, height: 80 },
  children: [
    {
      ...rect(`${name}-icono`, 20, 20, null),
      rect: { x: x + 30, y: 10, width: 20, height: 20 },
      kind: 'svg',
      tag: 'div',
      assetId,
    },
    linea(`${name}-texto`, 40, name),
  ],
});

const iconDoc = {
  version: 1,
  source: { url: 'test://iconos', title: 'iconos', capturedAt: new Date().toISOString(), viewport: { width: 400, height: 100 }, dpr: 1 },
  options: {},
  root: {
    ...rect('paleta', 400, 100, null),
    children: [
      tarjeta('Texto', 0, 'svg_1'),
      tarjeta('Boton', 90, 'svg_2'),
      tarjeta('Imagen', 180, 'svg_1'),
      tarjeta('Video', 270, 'svg_2'),
    ],
  },
  assets: {
    svg_1: { id: 'svg_1', kind: 'svg', svg: glifo('#111111'), width: 10, height: 10 },
    svg_2: { id: 'svg_2', kind: 'svg', svg: glifo('#eeeeee'), width: 10, height: 10 },
  },
  fonts: [],
  stats: { nodes: 13, texts: 4, images: 0, skipped: 0, durationMs: 0 },
  warnings: [],
};

const iconRun = await runPlugin(iconDoc, { componentMinRepeats: 2, createStyles: false });
const maestros = descendantsOf(iconRun.record.page).filter((node) => node.type === 'COMPONENT');
check(
  'dos iconos distintos no acaban en el mismo componente',
  maestros.length === 2,
  `${maestros.length} componentes para 2 dibujos`,
);

/* ------------------------------------------------------------------ */

const width = Math.max(...checks.map((entry) => entry.label.length));
console.log('');
for (const entry of checks) {
  const mark = entry.ok ? '[32m✓[0m' : '[31m✗[0m';
  console.log(`  ${mark} ${entry.label.padEnd(width)}  ${entry.detail}`);
}

const summary = done?.summary;
if (summary) {
  console.log(
    `\n  Resultado: ${summary.frames} frames · ${summary.texts} textos · ${summary.components} componentes · ` +
      `${summary.instances} instancias · ${summary.paintStyles + summary.textStyles} estilos`,
  );
}
if (done?.warningCount) console.log(`  Avisos: ${done.warningCount}`);

if (failures.length) {
  console.error(`\n  ${failures.length} comprobacion(es) fallidas.\n`);
  process.exit(1);
}
console.log('\n  Todo correcto.\n');
