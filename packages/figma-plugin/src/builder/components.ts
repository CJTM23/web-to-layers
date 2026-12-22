/**
 * Deteccion de componentes.
 *
 * Una pagina web repite estructuras (tarjetas, filas de tabla, items de menu)
 * que en Figma deberian ser un componente y N instancias. Aqui se calcula una
 * "firma" estructural de cada subarbol ignorando lo que legitimamente cambia
 * entre repeticiones — el texto concreto y la imagen concreta — y se agrupan
 * los subarboles con la misma firma.
 */

import type { IRNode, ImportOptions } from '@h2f/ir';

interface Candidate {
  signature: string;
  nodes: IRNode[];
  size: number;
}

export interface ComponentPlan {
  /** id de nodo -> clave de grupo (solo para las raices de cada repeticion). */
  keyOf: Map<string, string>;
  /** clave de grupo -> id del nodo que sirve de maestro. */
  masterOf: Map<string, string>;
  /** clave de grupo -> nombre sugerido para el componente. */
  nameOf: Map<string, string>;
  groups: number;
  instances: number;
}

const EMPTY_PLAN: ComponentPlan = {
  keyOf: new Map(),
  masterOf: new Map(),
  nameOf: new Map(),
  groups: 0,
  instances: 0,
};

function round(value: number): number {
  return Math.round(value);
}

/** Redondeo grueso: dos tarjetas de 199.6 y 200.2 px son la misma tarjeta. */
function bucket(value: number): number {
  return Math.round(value / 4) * 4;
}

function styleSignature(node: IRNode): string {
  const style = node.style;
  const fills = style.fills
    .map((fill) => {
      if (fill.type === 'SOLID') {
        return `s${round(fill.color.r * 255)}.${round(fill.color.g * 255)}.${round(fill.color.b * 255)}.${fill.opacity.toFixed(2)}`;
      }
      // El assetId se omite a proposito: la misma tarjeta con otra foto sigue
      // siendo la misma tarjeta.
      return fill.type === 'IMAGE' ? 'img' : `g${fill.type}${fill.stops.length}`;
    })
    .join('+');
  const stroke = style.stroke
    ? `b${style.stroke.weights.map(round).join('.')}`
    : '';
  const radius = style.cornerRadius.map(round).join('.');
  const effects = style.effects.map((effect) => effect.type[0] + round(effect.radius)).join('');
  return `${fills}|${stroke}|${radius}|${effects}|${style.opacity.toFixed(2)}`;
}

function layoutSignature(node: IRNode): string {
  const layout = node.layout;
  return [
    layout.mode,
    layout.itemSpacing,
    layout.padding.map(round).join('.'),
    layout.primaryAxisAlign,
    layout.counterAxisAlign,
    layout.sizingHorizontal,
    layout.sizingVertical,
  ].join('/');
}

function textSignature(node: IRNode): string {
  if (!node.text) return '';
  // Se compara el formato, no el contenido.
  const segments = node.text.segments
    .map((segment) => {
      // El color tambien: una instancia hereda el del maestro, y un titulo
      // blanco sobre morado acababa oscuro.
      const color = segment.fills
        .map((fill) => (fill.type === 'SOLID' ? [fill.color.r, fill.color.g, fill.color.b].map((c) => round(c * 255)).join('.') : fill.type))
        .join('+');
      return `${segment.font.family}:${segment.font.weight}:${segment.fontSize}:${segment.textCase}:${color}`;
    })
    .join(',');
  const lines = node.text.characters.split('\n').length;
  return `t[${segments}]${node.text.textAlignHorizontal}${lines}`;
}

/**
 * Firma de un subarbol. Deliberadamente NO incluye el tamano de los nodos
 * internos: en dos tarjetas iguales la etiqueta "Layout" y la etiqueta
 * "Sistema" miden distinto, y eso no las convierte en cosas diferentes — es
 * justo lo que un componente con auto-layout resuelve solo. El tamano si se
 * exige, con tolerancia, en la raiz de cada candidato.
 */
function signatureOf(node: IRNode, cache: Map<string, string>): string {
  const cached = cache.get(node.id);
  if (cached) return cached;

  const children = node.children.map((child) => signatureOf(child, cache)).join(',');
  const signature = [
    node.kind,
    node.tag,
    // El dibujo de un vector si entra en la firma, al reves que una foto: una
    // instancia puede recibir otra imagen en el relleno, pero no otro trazado.
    // Sin esto, la paleta de modulos de HubSpot —once tarjetas identicas salvo
    // por el icono— se importaba con el mismo icono once veces.
    node.kind === 'svg' ? (node.assetId ?? '') : '',
    styleSignature(node),
    layoutSignature(node),
    textSignature(node),
    `(${children})`,
  ].join('|');

  cache.set(node.id, signature);
  return signature;
}

/** Clave de agrupacion: misma estructura y, ademas, mismo tamano exterior. */
function groupKeyOf(node: IRNode, cache: Map<string, string>): string {
  return `${signatureOf(node, cache)}#${bucket(node.rect.width)}x${bucket(node.rect.height)}`;
}

function subtreeSize(node: IRNode): number {
  let total = 1;
  for (const child of node.children) total += subtreeSize(child);
  return total;
}

const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

/** Nombre legible a partir del contenido del subarbol. */
function suggestName(node: IRNode): string {
  if (node.meta?.className) {
    const first = node.meta.className.trim().split(/\s+/)[0];
    if (first && first.length <= 28) return first;
  }

  let fallback = '';
  const stack = [node];
  while (stack.length) {
    const current = stack.shift()!;
    // Los marcadores de lista y los pseudo-elementos son adorno, no nombre.
    if (current.kind === 'text' && current.text && !current.meta?.pseudo) {
      const preview = current.text.characters.replace(/\s+/g, ' ').trim().slice(0, 24);
      if (preview.length >= 3) {
        if (HEADINGS.has(current.tag)) return preview;
        if (!fallback) fallback = preview;
      }
    }
    stack.push(...current.children);
  }
  return fallback || node.tag;
}

export function planComponents(root: IRNode, options: ImportOptions): ComponentPlan {
  if (!options.createComponents) return EMPTY_PLAN;

  const cache = new Map<string, string>();
  const candidates = new Map<string, Candidate>();

  const keys = new Map<string, string>();
  const collect = (node: IRNode) => {
    const key = groupKeyOf(node, cache);
    keys.set(node.id, key);
    const size = subtreeSize(node);
    if (size >= options.componentMinNodes && node.children.length > 0) {
      const existing = candidates.get(key);
      if (existing) existing.nodes.push(node);
      else candidates.set(key, { signature: key, nodes: [node], size });
    }
    for (const child of node.children) collect(child);
  };
  collect(root);

  // Una pagina sin tema oscuro da dos tableros identicos. Repetirse no convierte
  // una pagina entera en componente: lo que ocupa mas de medio tablero, el
  // tablero incluido, se queda como marco y se mira dentro.
  const tooLarge = new Set<string>();
  if (root.id === 'viewports') {
    for (const board of root.children) {
      const half = subtreeSize(board) / 2;
      const mark = (node: IRNode) => {
        if (subtreeSize(node) <= half) return;
        tooLarge.add(node.id);
        node.children.forEach(mark);
      };
      mark(board);
    }
  }

  const viable = new Set<string>();
  for (const candidate of candidates.values()) {
    if (candidate.nodes.length >= options.componentMinRepeats) viable.add(candidate.signature);
  }
  if (!viable.size) return EMPTY_PLAN;

  // Solo se componentiza el subarbol mas externo: si una tarjeta se repite, sus
  // botones internos no necesitan ser componentes sueltos ademas.
  const plan: ComponentPlan = {
    keyOf: new Map(),
    masterOf: new Map(),
    nameOf: new Map(),
    groups: 0,
    instances: 0,
  };

  const assign = (node: IRNode) => {
    const signature = keys.get(node.id)!;
    if (viable.has(signature) && !tooLarge.has(node.id)) {
      plan.keyOf.set(node.id, signature);
      plan.instances++;
      if (!plan.masterOf.has(signature)) {
        plan.masterOf.set(signature, node.id);
        plan.nameOf.set(signature, suggestName(node));
        plan.groups++;
      }
      return; // no se desciende dentro de un componente
    }
    for (const child of node.children) assign(child);
  };
  assign(root);

  // Nombres unicos y legibles.
  const used = new Map<string, number>();
  for (const [key, name] of plan.nameOf) {
    const base = name.trim() || 'Componente';
    const count = (used.get(base) ?? 0) + 1;
    used.set(base, count);
    plan.nameOf.set(key, count === 1 ? base : `${base} ${count}`);
  }

  return plan;
}
