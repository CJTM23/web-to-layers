/**
 * Paint del IR -> Paint de Figma, incluida la matematica de los degradados.
 *
 * CSS describe un degradado con un angulo y una linea imaginaria medida en
 * pixeles. Figma lo describe con una matriz afin que actua sobre coordenadas
 * normalizadas (0..1). La conversion consiste en escribir el parametro t de
 * CSS como funcion lineal de esas coordenadas normalizadas; esa funcion es,
 * literalmente, la primera fila de `gradientTransform`.
 */

import type { GradientPaint as IRGradient, ImagePaint as IRImage, Paint as IRPaint, RGBA } from '@h2f/ir';

export interface ImageBank {
  hashFor(assetId: string): string | null;
}

/* ------------------------------------------------------------------ */
/* Degradados                                                          */
/* ------------------------------------------------------------------ */

/**
 * Fila de la transformada para un degradado lineal.
 *
 * En CSS, con direccion unitaria d y longitud de linea L:
 *   t = ((p - centro) · d) / L + 0.5      (p en pixeles)
 * Sustituyendo p = (u.x·w, u.y·h) queda una expresion lineal en u, que es lo
 * que Figma espera.
 */
function linearTransform(angleDeg: number, width: number, height: number): Transform {
  const radians = (angleDeg * Math.PI) / 180;
  // 0deg en CSS apunta hacia arriba y crece en sentido horario; el eje Y de la
  // pantalla crece hacia abajo, de ahi el signo del coseno.
  const dx = Math.sin(radians);
  const dy = -Math.cos(radians);
  const length = Math.abs(width * dx) + Math.abs(height * dy);
  if (!Number.isFinite(length) || length === 0) {
    return [
      [1, 0, 0],
      [0, 1, 0],
    ];
  }
  const a = (width * dx) / length;
  const c = (height * dy) / length;
  const e = 0.5 - (a + c) / 2;
  // Segunda fila: cualquier direccion independiente sirve (el color solo
  // depende de t). Usamos la perpendicular para mantener la matriz estable.
  const b = -c;
  const d = a;
  const f = 0.5 - (b + d) / 2;
  return [
    [a, c, e],
    [b, d, f],
  ];
}

/**
 * Para un radial, Figma dibuja la elipse unidad centrada en (0.5, 0.5) con
 * radio 0.5. Basta con escalar y trasladar el centro/radio reales hasta ahi.
 */
function radialTransform(center: [number, number], radius: [number, number]): Transform {
  const rx = Math.abs(radius[0]) > 1e-4 ? radius[0] : 0.5;
  const ry = Math.abs(radius[1]) > 1e-4 ? radius[1] : 0.5;
  const sx = 0.5 / rx;
  const sy = 0.5 / ry;
  return [
    [sx, 0, 0.5 - center[0] * sx],
    [0, sy, 0.5 - center[1] * sy],
  ];
}

/** Aproximacion para conicos: centro + giro. */
function angularTransform(center: [number, number], angleDeg: number): Transform {
  const radians = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return [
    [cos, -sin, 0.5 - (cos * center[0] - sin * center[1])],
    [sin, cos, 0.5 - (sin * center[0] + cos * center[1])],
  ];
}

function toColorStop(stop: { position: number; color: RGBA }, opacity: number): ColorStop {
  return {
    position: Math.max(0, Math.min(1, stop.position)),
    color: {
      r: stop.color.r,
      g: stop.color.g,
      b: stop.color.b,
      a: stop.color.a * opacity,
    },
  };
}

/**
 * Los degradados `repeating-*` de CSS no existen en Figma: se emulan clonando
 * el ciclo hasta cubrir el 0..1. Sin esto, un patron de rayas se convierte en
 * una sola transicion difusa.
 */
function expandRepeating(stops: ColorStop[]): ColorStop[] {
  if (stops.length < 2) return stops;
  const span = stops[stops.length - 1].position - stops[0].position;
  if (span <= 0.0001 || span >= 0.999) return stops;

  const cycles = Math.min(Math.ceil(1 / span), 24);
  const expanded: ColorStop[] = [];
  for (let cycle = 0; cycle < cycles; cycle++) {
    for (const stop of stops) {
      const position = stop.position + cycle * span;
      if (position > 1.0001) continue;
      expanded.push({ ...stop, position: Math.min(1, position) });
    }
  }
  return expanded.length >= 2 ? expanded : stops;
}

function gradientToFigma(paint: IRGradient, width: number, height: number): GradientPaint | null {
  let stops = paint.stops.map((stop) => toColorStop(stop, paint.opacity));
  if (paint.repeating) stops = expandRepeating(stops);
  if (stops.length < 2) return null;
  // Figma admite como maximo un numero razonable de paradas por degradado.
  if (stops.length > 64) {
    const step = Math.ceil(stops.length / 64);
    stops = stops.filter((_, index) => index % step === 0 || index === stops.length - 1);
  }

  let transform: Transform;
  switch (paint.type) {
    case 'GRADIENT_LINEAR':
      transform = linearTransform(paint.angle ?? 180, width, height);
      break;
    case 'GRADIENT_RADIAL':
    case 'GRADIENT_DIAMOND':
      transform = radialTransform(paint.center ?? [0.5, 0.5], paint.radius ?? [0.5, 0.5]);
      break;
    default:
      transform = angularTransform(paint.center ?? [0.5, 0.5], paint.angle ?? 0);
  }

  return {
    type: paint.type === 'GRADIENT_DIAMOND' ? 'GRADIENT_DIAMOND' : paint.type,
    gradientTransform: transform,
    gradientStops: stops,
    visible: true,
    opacity: 1,
  };
}

/* ------------------------------------------------------------------ */
/* Imagenes                                                            */
/* ------------------------------------------------------------------ */

function imageToFigma(paint: IRImage, bank: ImageBank): ImagePaint | null {
  const hash = bank.hashFor(paint.assetId);
  if (!hash) return null;
  // Figma solo admite multiplos de 90 grados en las imagenes.
  const snapped = paint.rotation ? ((Math.round(paint.rotation / 90) * 90) % 360 + 360) % 360 : 0;
  return {
    type: 'IMAGE',
    imageHash: hash,
    scaleMode: paint.scaleMode,
    opacity: paint.opacity,
    visible: true,
    ...(paint.scaleMode === 'TILE' ? { scalingFactor: paint.scalingFactor ?? 1 } : {}),
    ...(snapped ? { rotation: snapped } : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Entrada publica                                                     */
/* ------------------------------------------------------------------ */

export function toFigmaPaint(
  paint: IRPaint,
  size: { width: number; height: number },
  bank: ImageBank,
): Paint | null {
  if (paint.type === 'SOLID') {
    if (paint.opacity <= 0.001) return null;
    return {
      type: 'SOLID',
      color: { r: paint.color.r, g: paint.color.g, b: paint.color.b },
      opacity: paint.opacity,
      visible: true,
    };
  }
  if (paint.type === 'IMAGE') return imageToFigma(paint, bank);
  return gradientToFigma(paint, Math.max(1, size.width), Math.max(1, size.height));
}

export function toFigmaPaints(
  paints: IRPaint[],
  size: { width: number; height: number },
  bank: ImageBank,
): Paint[] {
  const result: Paint[] = [];
  for (const paint of paints) {
    const converted = toFigmaPaint(paint, size, bank);
    if (converted) result.push(converted);
  }
  return result;
}

/** Clave estable de un fill solido, para agrupar colores repetidos. */
export function solidKey(paint: Paint): string | null {
  if (paint.type !== 'SOLID') return null;
  const to255 = (value: number) => Math.round(value * 255);
  return `${to255(paint.color.r)},${to255(paint.color.g)},${to255(paint.color.b)},${(paint.opacity ?? 1).toFixed(3)}`;
}

export function hexOf(paint: SolidPaint): string {
  const to = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value * 255)))
      .toString(16)
      .toUpperCase()
      .padStart(2, '0');
  return `${to(paint.color.r)}${to(paint.color.g)}${to(paint.color.b)}`;
}
