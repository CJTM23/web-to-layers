/**
 * Promocion de valores repetidos a estilos locales de Figma.
 *
 * Un import sin estilos deja cientos de colores sueltos; con estilos, cambiar
 * el azul de marca es una sola edicion. Se recogen candidatos durante la
 * construccion y al final se crean los estilos que superan el umbral de usos.
 */

import type { ImportOptions, IRNode, TextSegment } from '@h2f/ir';
import { hexOf, solidKey } from './paints';

/**
 * Cuantas veces aparece cada color y cada combinacion tipografica en el
 * documento capturado.
 *
 * Se cuenta sobre el IR, no sobre los nodos creados: cuando tres tarjetas
 * iguales se convierten en un componente y dos instancias, solo se construye
 * un juego de nodos, y sin este recuento los colores de esas tarjetas
 * pareceria que se usan una sola vez.
 */
export interface Usage {
  fills: Map<string, number>;
  texts: Map<string, number>;
}

/** Clave estable de una tipografia, calculable desde el IR y desde la escena. */
export function textUsageKey(segment: {
  font: { family: string; weight: number; italic: boolean };
  fontSize: number;
  lineHeight: { unit: string; value?: number };
  letterSpacing: number;
  textCase: string;
  textDecoration: string;
}): string {
  return [
    segment.font.family,
    segment.font.weight,
    segment.font.italic ? 'i' : 'n',
    Math.round(segment.fontSize * 10),
    segment.lineHeight.unit === 'PIXELS' ? Math.round((segment.lineHeight.value ?? 0) * 10) : 'auto',
    Math.round(segment.letterSpacing * 100),
    segment.textCase,
    segment.textDecoration,
  ].join('|');
}

function irSolidKey(paint: { type: string; color?: { r: number; g: number; b: number }; opacity?: number }): string | null {
  if (paint.type !== 'SOLID' || !paint.color) return null;
  const to255 = (value: number) => Math.round(value * 255);
  return `${to255(paint.color.r)},${to255(paint.color.g)},${to255(paint.color.b)},${(paint.opacity ?? 1).toFixed(3)}`;
}

export function countUsage(root: IRNode): Usage {
  const fills = new Map<string, number>();
  const texts = new Map<string, number>();
  const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);

  const walk = (node: IRNode) => {
    if (node.style.fills.length === 1) {
      const key = irSolidKey(node.style.fills[0]);
      if (key) bump(fills, key);
    }
    if (node.text?.segments.length === 1) {
      bump(texts, textUsageKey(node.text.segments[0] as TextSegment));
    }
    for (const child of node.children) walk(child);
  };
  walk(root);
  return { fills, texts };
}

interface FillCandidate {
  paint: SolidPaint;
  nodes: Array<SceneNode & MinimalFillsMixin>;
}

interface TextCandidate {
  label: string;
  usageKey: string;
  font: FontName;
  fontSize: number;
  lineHeight: LineHeight;
  letterSpacing: LetterSpacing;
  textCase: TextCase;
  textDecoration: TextDecoration;
  nodes: TextNode[];
}

function lineHeightLabel(lineHeight: LineHeight): string {
  return lineHeight.unit === 'AUTO' ? 'auto' : `${Math.round(lineHeight.value)}`;
}

export class StyleCollector {
  private fills = new Map<string, FillCandidate>();
  private texts = new Map<string, TextCandidate>();

  constructor(private usage: Usage) {}

  recordFill(node: SceneNode & MinimalFillsMixin, paints: readonly Paint[]): void {
    if (paints.length !== 1) return;
    const paint = paints[0];
    if (paint.type !== 'SOLID') return;
    const key = solidKey(paint);
    if (!key) return;
    const existing = this.fills.get(key);
    if (existing) existing.nodes.push(node);
    else this.fills.set(key, { paint, nodes: [node] });
  }

  recordText(node: TextNode, style: Omit<TextCandidate, 'nodes' | 'label'>): void {
    const key = [
      style.font.family,
      style.font.style,
      style.fontSize,
      lineHeightLabel(style.lineHeight),
      style.letterSpacing.value,
      style.textCase,
      style.textDecoration,
    ].join('|');
    const existing = this.texts.get(key);
    if (existing) {
      existing.nodes.push(node);
      return;
    }
    const label = `${style.font.family} ${Math.round(style.fontSize)}/${lineHeightLabel(style.lineHeight)} ${style.font.style}`;
    this.texts.set(key, { ...style, label, nodes: [node] });
  }

  /**
   * Un texto que se ha encogido para caber no puede llevar el estilo: al
   * aplicarlo recuperaria su tamano y volveria a partirse.
   */
  forgetText(node: TextNode): void {
    for (const candidate of this.texts.values()) {
      candidate.nodes = candidate.nodes.filter((entry) => entry !== node);
    }
  }

  /** Un valor merece estilo si se repite en la pagina, aunque solo se haya
   * construido una vez por vivir dentro de un componente. */
  private promotable(map: Map<string, number>, usageKey: string, built: number, minimum: number): boolean {
    return Math.max(map.get(usageKey) ?? 0, built) >= minimum;
  }

  async apply(options: ImportOptions, prefix: string): Promise<{ paints: number; texts: number }> {
    if (!options.createStyles) return { paints: 0, texts: 0 };
    let paints = 0;
    let texts = 0;

    for (const [key, candidate] of this.fills) {
      if (!this.promotable(this.usage.fills, key, candidate.nodes.length, options.styleMinUses)) continue;
      const style = figma.createPaintStyle();
      const alpha = candidate.paint.opacity ?? 1;
      style.name = `${prefix}/Color/${hexOf(candidate.paint)}${alpha < 0.999 ? ` ${Math.round(alpha * 100)}%` : ''}`;
      style.paints = [candidate.paint];
      for (const node of candidate.nodes) {
        await setFillStyle(node, style.id);
      }
      paints++;
    }

    for (const candidate of this.texts.values()) {
      if (!candidate.nodes.length) continue;
      if (!this.promotable(this.usage.texts, candidate.usageKey, candidate.nodes.length, options.styleMinUses)) {
        continue;
      }
      const style = figma.createTextStyle();
      style.name = `${prefix}/Text/${candidate.label}`;
      style.fontName = candidate.font;
      style.fontSize = candidate.fontSize;
      style.lineHeight = candidate.lineHeight;
      style.letterSpacing = candidate.letterSpacing;
      style.textCase = candidate.textCase;
      style.textDecoration = candidate.textDecoration;
      for (const node of candidate.nodes) {
        await setTextStyle(node, style.id);
      }
      texts++;
    }

    return { paints, texts };
  }
}

/* Las APIs sincronas siguen funcionando, pero las asincronas son las que
 * sobreviven al modo de acceso dinamico a paginas. Se prefieren cuando estan. */

async function setFillStyle(node: SceneNode & MinimalFillsMixin, id: string): Promise<void> {
  try {
    const asyncSetter = (node as unknown as { setFillStyleIdAsync?: (value: string) => Promise<void> })
      .setFillStyleIdAsync;
    if (typeof asyncSetter === 'function') await asyncSetter.call(node, id);
    else (node as unknown as { fillStyleId: string }).fillStyleId = id;
  } catch {
    /* el nodo puede no admitir estilos de relleno */
  }
}

async function setTextStyle(node: TextNode, id: string): Promise<void> {
  try {
    const asyncSetter = (node as unknown as { setTextStyleIdAsync?: (value: string) => Promise<void> })
      .setTextStyleIdAsync;
    if (typeof asyncSetter === 'function') await asyncSetter.call(node, id);
    else (node as unknown as { textStyleId: string }).textStyleId = id;
  } catch {
    /* estilos mixtos: se deja el formato directo */
  }
}
