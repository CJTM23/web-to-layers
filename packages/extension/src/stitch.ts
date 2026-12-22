/**
 * Recomposicion de capturas hechas por marcos distintos.
 *
 * Un <iframe> de otro origen no se puede leer desde la pagina que lo contiene:
 * el navegador lo impide, y no hay forma de rodearlo. Lo que si puede una
 * extension es inyectarse dentro del marco, porque la politica de mismo origen
 * no gobierna la inyeccion. Asi que cada marco se captura a si mismo y aqui se
 * pegan las piezas.
 *
 * El marco captura en coordenadas de su propio documento, empezando en (0,0).
 * El padre sabe donde esta la caja de contenido del <iframe>, y lo dejo anotado
 * en `meta.frame`. Recomponer es sumar ese desplazamiento a todo el subarbol.
 */

import type { Asset, IRDocument, IRNode } from '@h2f/ir';
import { redactFrames } from './redact';

export interface FrameCapture {
  url: string;
  doc: IRDocument;
}

function translate(node: IRNode, dx: number, dy: number): void {
  node.rect = { ...node.rect, x: node.rect.x + dx, y: node.rect.y + dy };
  for (const child of node.children) translate(child, dx, dy);
}

/** Reetiqueta ids para que dos marcos no colisionen al pegarse en un mismo arbol. */
function prefixIds(node: IRNode, prefix: string, assetMap: Map<string, string>): void {
  node.id = `${prefix}${node.id}`;
  if (node.assetId) {
    const renamed = assetMap.get(node.assetId);
    if (renamed) node.assetId = renamed;
  }
  for (const fill of node.style.fills) {
    if (fill.type === 'IMAGE') {
      const renamed = assetMap.get(fill.assetId);
      if (renamed) fill.assetId = renamed;
    }
  }
  for (const child of node.children) prefixIds(child, prefix, assetMap);
}

function walk(node: IRNode, visit: (node: IRNode) => void): void {
  visit(node);
  for (const child of node.children) walk(child, visit);
}

/**
 * Mete cada captura de marco en el hueco que le corresponde del documento
 * principal. Empareja por URL y, cuando varios <iframe> comparten la misma,
 * por orden de aparicion: es lo unico que las dos partes conocen sin pedir
 * permisos extra al navegador.
 *
 * Devuelve cuantos huecos quedaron sin rellenar, para poder avisar.
 */
export function stitchFrames(doc: IRDocument, frames: FrameCapture[]): number {
  const byUrl = new Map<string, IRDocument[]>();
  for (const frame of frames) {
    const list = byUrl.get(frame.url) ?? [];
    list.push(frame.doc);
    byUrl.set(frame.url, list);
  }

  let unresolved = 0;
  let index = 0;

  walk(doc.root, (node) => {
    const slot = node.meta?.frame;
    if (!slot) return;

    const queue = byUrl.get(slot.url);
    const inner = queue?.shift();
    if (!inner) {
      unresolved++;
      return;
    }

    const prefix = `f${index++}:`;

    // Los assets del marco viajan con el, asi que hay que renombrarlos antes
    // de fundir los dos mapas: dos documentos independientes usan los mismos
    // identificadores desde el primero.
    const assetMap = new Map<string, string>();
    for (const [id, asset] of Object.entries(inner.assets)) {
      const renamed = `${prefix}${id}`;
      assetMap.set(id, renamed);
      doc.assets[renamed] = asset as Asset;
    }

    prefixIds(inner.root, prefix, assetMap);
    translate(inner.root, slot.offsetX, slot.offsetY);

    // El contenido del marco pasa a ser hijo del hueco, colocado en absoluto:
    // sus cajas ya vienen medidas y no deben reflowarse.
    inner.root.layout = { ...inner.root.layout, absolute: true };
    inner.root.name = inner.root.name || 'iframe';
    node.children.push(inner.root);

    for (const font of inner.fonts) {
      const already = doc.fonts.some(
        (f) => f.family === font.family && f.weight === font.weight && f.italic === font.italic,
      );
      if (!already) doc.fonts.push(font);
    }
    doc.warnings.push(...inner.warnings);
    doc.stats.nodes += inner.stats.nodes;
    doc.stats.texts += inner.stats.texts;

    delete node.meta!.frame;
  });

  // Los que quedan ya no hacen falta para emparejar nada.
  redactFrames(doc);
  return unresolved;
}

/** Cuenta los huecos de marco que hay en un documento. */
export function countFrameSlots(doc: IRDocument): number {
  let total = 0;
  walk(doc.root, (node) => {
    if (node.meta?.frame) total++;
  });
  return total;
}
