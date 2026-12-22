/** Entrada minima para la skill: la misma captura de la extension, sin selector visual ni mensajes de Chrome. */
import type { CaptureOptions, IRDocument } from '@h2f/ir';
import { redactFrames } from '../../packages/extension/src/redact';
import { captureDocument } from '../../packages/extension/src/content/capture';

declare global {
  interface Window {
    __W2L__?: (selector: string | null, options: Partial<CaptureOptions>) => Promise<IRDocument>;
  }
}

window.__W2L__ = async (selector, options) => {
  const root = selector ? document.querySelector(selector) : (document.body ?? document.documentElement);
  if (!root) throw new Error('The requested element was not found.');
  const doc = await captureDocument(root, options);
  redactFrames(doc);
  return doc;
};
