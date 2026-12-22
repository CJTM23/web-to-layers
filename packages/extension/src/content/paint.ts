/**
 * Orden de pintado.
 *
 * Figma pinta el ultimo hijo encima del anterior y no tiene nada parecido a
 * `z-index`. El navegador, en cambio, no pinta en el orden del HTML. Traducir
 * lo uno a lo otro es reordenar los hijos aqui, antes de que el IR salga de la
 * pagina, para que el plugin no tenga que saber nada de CSS.
 *
 * Va aparte de `capture.ts` porque asi se puede probar sin navegador: lo unico
 * que necesita del estilo calculado son cuatro propiedades.
 */

import type { IRNode, LayoutSpec } from '@h2f/ir';

/** Lo que hace falta del estilo calculado; un `CSSStyleDeclaration` encaja. */
export interface PaintStyle {
  position: string;
  zIndex: string;
  float: string;
  display: string;
}

/**
 * En que capa pinta un hijo, siguiendo el orden del apendice E de CSS 2.1.
 *
 * El navegador no pinta en el orden del HTML: primero los z-index negativos,
 * despues los bloques en flujo, los flotantes, el contenido en linea, y por
 * ultimo lo posicionado, ordenado por z-index. Figma no tiene nada de eso —
 * pinta el ultimo hijo encima—, asi que el orden hay que dejarlo resuelto aqui.
 *
 * El numero es solo el estrato; el z-index concreto desempata dentro.
 */
export function paintLayer(style: PaintStyle | undefined): [number, number] {
  if (!style) return [2, 0];
  const positioned = style.position !== 'static';
  const z = parseInt(style.zIndex, 10);
  const depth = Number.isFinite(z) ? z : 0;

  // `z-index` solo cuenta en lo posicionado (y en hijos de flex/grid, que aqui
  // llegan como posicionados o en flujo sin solaparse).
  if (positioned) {
    if (Number.isFinite(z) && z < 0) return [0, depth];
    return [4, depth];
  }
  if (Number.isFinite(z) && z !== 0) return [4, depth];
  if (style.float !== 'none') return [2, 0];
  if (style.display.startsWith('inline')) return [3, 0];
  return [1, 0];
}

/**
 * Reordena los hijos para que Figma los pinte como los pintaba el navegador.
 *
 * Sin auto-layout los hijos pueden solaparse y el orden lo decide entero el
 * apendice E. Con auto-layout, en cambio, el orden de los hijos en flujo es el
 * de lectura y reordenarlos cambiaria la secuencia visible — peor que cualquier
 * z-index. Ahi solo se recolocan los que estan fuera del flujo, que son los que
 * de verdad se montan encima de algo.
 */
/**
 * Si el subarbol de un nodo contiene algo posicionado.
 *
 * En CSS, un descendiente posicionado se pinta en el paso 8 del apendice E, y
 * ese paso va en orden de arbol — no de hermanos. Asi que un bloque en flujo
 * cuyo contenido lleva algo posicionado acaba por encima de un hermano
 * absoluto anterior, aunque el bloque en si no este posicionado.
 *
 * Es lo que hacia falta para el ultimo caso que quedaba: una seccion con la
 * foto en un `.bg` absoluto y el titular dentro de un `.vertical` en flujo, con
 * el envoltorio del titular posicionado un par de niveles mas abajo. Mirando
 * solo a los hermanos, la foto ganaba y se comia el titular.
 */
const conPosicionado = new WeakMap<IRNode, boolean>();

function llevaPosicionado(node: IRNode, styleOf: (node: IRNode) => PaintStyle | undefined): boolean {
  const visto = conPosicionado.get(node);
  if (visto !== undefined) return visto;
  let resultado = false;
  for (const child of node.children) {
    const style = styleOf(child);
    if (
      (style && style.position !== 'static') ||
      Number.isFinite(parseInt(style?.zIndex ?? '', 10)) ||
      llevaPosicionado(child, styleOf)
    ) {
      resultado = true;
      break;
    }
  }
  conPosicionado.set(node, resultado);
  return resultado;
}

export function inPaintOrder(
  children: IRNode[],
  mode: LayoutSpec['mode'],
  styleOf: (node: IRNode) => PaintStyle | undefined,
): IRNode[] {
  if (children.length < 2) return children;

  const keyed = children.map((child, index) => {
    const style = styleOf(child);
    const layer = paintLayer(style);
    // Un `z-index` explicito manda siempre, tambien sobre un elemento sin
    // posicionar: no hace nada en un bloque normal, pero si en un hijo de flex
    // o de grid, y ahi es intencion declarada del autor.
    //
    // Ignorarlo enterraba texto. En la pagina que lo destapo, la seccion es un
    // flex con dos hijos: un `.bg` absoluto sin z-index que trae la foto, y un
    // `.inner` en flujo con `z-index: 2` que trae el titular. Al forzar a
    // `.inner` a la capa de los bloques, la foto pasaba a pintarse encima y se
    // comia el titular — 121 de 336 textos de esa pagina.
    const declaraZ = Number.isFinite(parseInt(style?.zIndex ?? '', 10));

    // Un bloque sin pintura propia que lleva dentro algo posicionado sube con
    // ello: lo que se ve de ese bloque es su contenido, y ese contenido va por
    // delante. Se exige que no pinte nada suyo para que subirlo no pueda tapar
    // a un hermano — lo unico que sube es contenido.
    const sube =
      !child.layout.absolute &&
      !declaraZ &&
      !child.style.fills.length &&
      llevaPosicionado(child, styleOf);
    if (sube) return { child, index, layer: [4, 0] as [number, number] };

    // Lo demas del contenido en flujo si se queda donde esta: reordenarlo por
    // display cambiaria la secuencia de lectura de una columna.
    const flow = mode !== 'NONE' && !child.layout.absolute && !declaraZ;
    return { child, index, layer: flow ? ([1, 0] as [number, number]) : layer };
  });

  // Estable a proposito: dentro de una misma capa manda el orden del documento.
  keyed.sort((a, b) => a.layer[0] - b.layer[0] || a.layer[1] - b.layer[1] || a.index - b.index);
  return keyed.map((entry) => entry.child);
}
