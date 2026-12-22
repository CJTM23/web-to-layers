/**
 * Marca de Web to Layers, dibujada a mano y sin dependencias.
 *
 * Vive aparte porque la usan dos consumidores que no comparten build: los
 * iconos de la extension de Chrome, que se generan en cada compilacion, y los
 * PNG que hay que subir a mano a la ficha de la Figma Community. Tenerla en un
 * solo sitio es lo que evita que las dos tiendas acaben con logos distintos.
 *
 *   node tools/icons/icon.mjs   -> escribe los PNG de tienda en store/
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

/** Indigo de Web to Layers. Nada tomado de la paleta de Figma, a proposito. */
export const BRAND_HEX = '#4f2fea';

/* ---------------- codificador PNG minimo ---------------- */

function crc32(buffer) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let crc = -1;
  for (const byte of buffer) crc = (crc >>> 8) ^ table[(crc ^ byte) & 0xff];
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(size, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bits por canal
  header[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------------- la marca ---------------- */

/**
 * La pila de siempre, tres piezas cada vez mas estrechas, vista en isometrica y
 * con la de arriba en amarillo: es la capa que se acaba de separar.
 *
 * Tres variantes con la misma pila. `app` es la marca; `extension` anade las
 * esquinas de un encuadre, porque ahi se captura; `plugin` cambia el fondo a
 * amarillo y anade los tiradores de una seleccion, porque ahi se edita.
 * Por debajo de 32px solo queda la pila, mas grande y con dos piezas.
 */
const INK = '#16132b', INDIGO = '#4f2fea', DEEP = '#3f22c4', NIGHT = '#2a1590', WHITE = '#ffffff';
const LILAC = '#d6d0ff', LAVENDER = '#b3a8ff', SUN = '#ffc629', SUN_LEFT = '#e09f00', SUN_RIGHT = '#b87c00';

/** Suaviza las esquinas de un poligono y lo devuelve como puntos. */
function soften(points, radius, steps = 6) {
  return points.flatMap((p, i) => {
    const toward = (q) => {
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const t = Math.min(radius / d, 0.5);
      return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    };
    const a = toward(points[(i + points.length - 1) % points.length]);
    const b = toward(points[(i + 1) % points.length]);
    return Array.from({ length: steps + 1 }, (_, k) => k / steps).map((t) => [
      (1 - t) ** 2 * a[0] + 2 * t * (1 - t) * p[0] + t * t * b[0],
      (1 - t) ** 2 * a[1] + 2 * t * (1 - t) * p[1] + t * t * b[1],
    ]);
  });
}

function slab(x, y, half, thick, [top, left, right], radius) {
  const rise = half * 0.56;
  const body = soften([[x, y - rise], [x + half, y], [x + half, y + thick], [x, y + rise + thick], [x - half, y + thick], [x - half, y]], radius * 0.7);
  const face = soften([[x, y - rise], [x + half, y], [x, y + rise], [x - half, y]], radius);
  return [
    { fill: left, points: body },
    { fill: right, points: body, from: x },
    { fill: top, points: face },
  ];
}

const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

export function iconShapes(variant = 'app', size = 512) {
  const small = size < 32;
  const plugin = variant === 'plugin';
  const ground = plugin ? SUN : INDIGO;
  const paper = [WHITE, LILAC, LAVENDER];
  const cap = plugin ? [INDIGO, DEEP, NIGHT] : [SUN, SUN_LEFT, SUN_RIGHT];
  const shapes = [{ fill: ground, points: soften(rect(0, 0, 100, 100), 34, 20) }];
  if (small) {
    shapes.push(...slab(50, 58, 40, 13, paper, 5), ...slab(50, 33, 24, 13, cap, 4));
    return shapes;
  }
  const framed = variant !== 'app';
  const k = plugin ? 0.7 : framed ? 0.78 : 1;
  const at = (y) => 50 + (y - 50) * k;
  shapes.push(
    ...slab(50, at(55), 36 * k, 9 * k, paper, 6 * k),
    ...slab(50, at(39), 25 * k, 9 * k, paper, 5 * k),
    ...slab(50, at(23.5), 14 * k, 9 * k, cap, 4 * k),
  );
  if (variant === 'extension') {
    const a = 13, l = 15, w = 5;
    for (const [sx, sy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const flip = ([x, y]) => [sx ? 100 - x : x, sy ? 100 - y : y];
      shapes.push({ fill: WHITE, points: [[a, a], [a + l, a], [a + l, a + w], [a + w, a + w], [a + w, a + l], [a, a + l]].map(flip) });
    }
  }
  if (plugin) {
    const a = 14, b = 86, w = 2.6;
    for (const r of [rect(a, a, b - a, w), rect(a, b - w, b - a, w), rect(a, a, w, b - a), rect(b - w, a, w, b - a)]) shapes.push({ fill: INK, points: r });
    for (const x of [a, b - w]) for (const y of [a, b - w]) {
      shapes.push({ fill: INK, points: rect(x + w / 2 - 5.5, y + w / 2 - 5.5, 11, 11) }, { fill: WHITE, points: rect(x + w / 2 - 3, y + w / 2 - 3, 6, 6) });
    }
  }
  return shapes;
}

/** El mismo icono como SVG, para la interfaz, la web y Figma. */
export function iconSvg(variant = 'app', size = 512, shown = size) {
  const n = (v) => String(Math.round(v * 100) / 100);
  const paths = iconShapes(variant, size).map(({ fill, points, from }) => {
    // La cara derecha es la silueta recortada por el vertice de abajo.
    const kept = from === undefined ? points : clipLeft(points, from);
    return `<path fill="${fill}" d="M${kept.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}Z"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${shown}" height="${shown}" viewBox="0 0 100 100" aria-hidden="true">${paths.join('')}</svg>`;
}

function clipLeft(points, x0) {
  const out = [];
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    if (p[0] >= x0) out.push(p);
    if (p[0] >= x0 !== q[0] >= x0) {
      const t = (x0 - p[0]) / (q[0] - p[0]);
      out.push([x0, p[1] + (q[1] - p[1]) * t]);
    }
  });
  return out;
}

function inside(points, x, y) {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** Se muestrea 4x4 por pixel: sin suavizado las diagonales salen dentadas. */
export function makeIcon(size, variant = 'app') {
  const pixels = Buffer.alloc(size * (size * 4 + 1));
  const shapes = iconShapes(variant, size).map(({ fill, points, from }) => {
    const kept = from === undefined ? points : clipLeft(points, from);
    const xs = kept.map((p) => p[0]);
    const ys = kept.map((p) => p[1]);
    return {
      color: [1, 3, 5].map((i) => parseInt(fill.slice(i, i + 2), 16)),
      points: kept,
      box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    };
  });
  shapes.reverse(); // de delante a atras: la primera que acierta gana
  const samples = 4;
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    pixels[row] = 0; // filtro "none"
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      let covered = 0;
      for (let s = 0; s < samples * samples; s++) {
        const fx = ((x + ((s % samples) + 0.5) / samples) / size) * 100;
        const fy = ((y + (Math.floor(s / samples) + 0.5) / samples) / size) * 100;
        const hit = shapes.find(({ box, points }) => fx >= box[0] && fx <= box[2] && fy >= box[1] && fy <= box[3] && inside(points, fx, fy));
        if (!hit) continue;
        covered++;
        for (let c = 0; c < 3; c++) sum[c] += hit.color[c];
      }
      const offset = row + 1 + x * 4;
      for (let c = 0; c < 3; c++) pixels[offset + c] = covered ? Math.round(sum[c] / covered) : 0;
      pixels[offset + 3] = Math.round((covered / (samples * samples)) * 255);
    }
  }
  return encodePng(size, pixels);
}

/* ---------------- PNG de tienda ---------------- */

// 128 es lo que pide la Chrome Web Store y lo que la Figma Community usa como
// icono del plugin; 512 queda para cualquier sitio que lo quiera mas grande.
const STORE_SIZES = [128, 512];

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const out = resolve(root, 'store');
  await mkdir(out, { recursive: true });
  for (const variant of ['app', 'extension', 'plugin']) {
    const name = variant === 'app' ? 'icon' : `icon-${variant}`;
    for (const size of STORE_SIZES) await writeFile(resolve(out, `${name}-${size}.png`), makeIcon(size, variant));
    await writeFile(resolve(out, `${name}.svg`), iconSvg(variant));
    console.log(`  store/${name}`);
  }
  console.log('\n  Sube icon-plugin-128.png como icono del plugin en la Figma Community.\n');
}
