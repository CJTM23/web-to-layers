import type { IRDocument, IRNode, Rect } from '@h2f/ir';

interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Algunos sitios dejan en el DOM los paneles interactivos cerrados. Apple, por
 * ejemplo, captura el mega menu de Store con contenido real, pero invisible y
 * dentro de contenedores colapsados. Se abre aqui para que Figma importe la
 * vista que el usuario esperaba inspeccionar.
 */
export function prepareDocumentForImport(doc: IRDocument): IRDocument {
  if (!needsPreparation(doc.root)) return doc;

  const root = cloneNode(doc.root);
  revealAppleStoreFlyouts(root);
  recoverHiddenStartFrames(root);
  sendBackgroundMediaBehindContent(root);
  elevateAppleGlobalHeaders(root);
  return { ...doc, root };
}

function needsPreparation(node: IRNode): boolean {
  return (
    containsAppleStoreFlyout(node) ||
    containsHiddenStartFrameVideo(node) ||
    containsBackgroundMediaOrderIssue(node)
  );
}

function containsAppleStoreFlyout(node: IRNode): boolean {
  if (isAppleStoreFlyout(node)) return true;
  return node.children.some(containsAppleStoreFlyout);
}

function revealAppleStoreFlyouts(node: IRNode): void {
  if (isAppleStoreFlyout(node)) {
    revealSubtree(node);
    expandInteractiveBoxes(node);
    return;
  }

  for (const child of node.children) revealAppleStoreFlyouts(child);
}

function revealSubtree(node: IRNode): void {
  node.style = {
    ...node.style,
    visible: true,
    opacity: node.style.opacity === 0 ? 1 : node.style.opacity,
  };

  if (node.layout.clip || node.layout.scroll) {
    node.layout = { ...node.layout, clip: false, scroll: false };
  }

  for (const child of node.children) revealSubtree(child);
}

function expandInteractiveBoxes(node: IRNode): Bounds {
  for (const child of node.children) expandInteractiveBoxes(child);

  const children = boundsOf(node.children);
  if (children && shouldExpandAppleFlyoutBox(node)) {
    const width = Math.max(node.rect.width, children.right - node.rect.x);
    const height = Math.max(node.rect.height, children.bottom - node.rect.y);
    node.rect = { ...node.rect, width, height };
  }

  return boundsIncludingSelf(node);
}

function shouldExpandAppleFlyoutBox(node: IRNode): boolean {
  const classes = classList(node);
  return (
    classes.has('globalnav-flyout') ||
    classes.has('globalnav-flyout-scroll-container') ||
    node.rect.height < 1
  );
}

function containsHiddenStartFrameVideo(node: IRNode): boolean {
  if (hasHiddenStartFrame(node) && node.children.some(isBlackVideoLayer)) return true;
  return node.children.some(containsHiddenStartFrameVideo);
}

function recoverHiddenStartFrames(node: IRNode): void {
  if (hasHiddenStartFrame(node) && node.children.some(isBlackVideoLayer)) {
    for (const child of node.children) {
      if (isStartFrame(child)) revealSubtree(child);
      if (isBlackVideoLayer(child)) hideSubtree(child);
    }
  }

  for (const child of node.children) recoverHiddenStartFrames(child);
}

function hasHiddenStartFrame(node: IRNode): boolean {
  return node.children.some((child) => isStartFrame(child) && (child.style.opacity === 0 || !child.style.visible));
}

function isStartFrame(node: IRNode): boolean {
  return /(^|\b)start-frame(\b|$)/i.test(`${node.name} ${node.meta?.className ?? ''}`);
}

function isBlackVideoLayer(node: IRNode): boolean {
  if (node.tag !== 'video' && !/^video[#.]/i.test(node.name)) return false;
  if (node.style.fills.length !== 1) return false;
  const fill = node.style.fills[0];
  if (fill.type !== 'SOLID') return false;
  const { r, g, b } = fill.color;
  return r < 0.16 && g < 0.16 && b < 0.16 && fill.opacity > 0.95;
}

function hideSubtree(node: IRNode): void {
  node.style = { ...node.style, visible: false };
  for (const child of node.children) hideSubtree(child);
}

function containsBackgroundMediaOrderIssue(node: IRNode): boolean {
  if (node.children.some((child, index) => index > 0 && isBackgroundMediaLayer(child, node))) return true;
  return node.children.some(containsBackgroundMediaOrderIssue);
}

function sendBackgroundMediaBehindContent(node: IRNode): void {
  if (node.children.length > 1) {
    const media = node.children.filter((child) => isBackgroundMediaLayer(child, node));
    if (media.length && media.length < node.children.length) {
      const rest = node.children.filter((child) => !isBackgroundMediaLayer(child, node));
      node.children = [...media, ...rest];
    }
  }

  for (const child of node.children) sendBackgroundMediaBehindContent(child);
}

function isBackgroundMediaLayer(node: IRNode, parent: IRNode): boolean {
  if (!node.layout.absolute) return false;
  if (!coversMostOfParent(node.rect, parent.rect)) return false;
  if (hasVisibleText(node)) return false;
  if (!hasImageOrVideo(node)) return false;

  const label = `${node.name} ${node.meta?.className ?? ''} ${node.tag}`;
  return /\b(bg|background|image|media|picture|video)\b/i.test(label) || node.kind === 'image';
}

function coversMostOfParent(child: Rect, parent: Rect): boolean {
  const parentArea = Math.max(1, parent.width * parent.height);
  const left = Math.max(child.x, parent.x);
  const top = Math.max(child.y, parent.y);
  const right = Math.min(child.x + child.width, parent.x + parent.width);
  const bottom = Math.min(child.y + child.height, parent.y + parent.height);
  const width = Math.max(0, right - left);
  const height = Math.max(0, bottom - top);
  return (width * height) / parentArea >= 0.45;
}

function hasImageOrVideo(node: IRNode): boolean {
  if (node.kind === 'image' || node.tag === 'picture' || node.tag === 'video') return true;
  if (node.style.fills.some((fill) => fill.type === 'IMAGE')) return true;
  return node.children.some(hasImageOrVideo);
}

function hasVisibleText(node: IRNode): boolean {
  if (node.kind === 'text' && node.text?.characters.trim() && node.style.visible && node.style.opacity > 0) return true;
  return node.children.some(hasVisibleText);
}

function elevateAppleGlobalHeaders(node: IRNode): void {
  for (const child of node.children) elevateAppleGlobalHeaders(child);

  const headers = node.children.filter(isAppleGlobalHeader);
  if (!headers.length) return;

  for (const header of headers) {
    header.layout = { ...header.layout, absolute: true, clip: false };
  }

  if (headers.length === node.children.length) return;
  node.children = [
    ...node.children.filter((child) => !isAppleGlobalHeader(child)),
    ...headers,
  ];
}

function isAppleStoreFlyout(node: IRNode): boolean {
  const classes = classList(node);
  const id = node.meta?.domId ?? '';
  const label = `${node.name} ${node.meta?.selector ?? ''}`;
  return (
    (id === 'globalnav-submenu-link-store' || /\bglobalnav-submenu-link-store\b/i.test(label)) &&
    classes.has('globalnav-flyout') &&
    classes.has('globalnav-submenu')
  );
}

function isAppleGlobalHeader(node: IRNode): boolean {
  return node.meta?.domId === 'globalheader' || /\bdiv#globalheader\b/i.test(node.name);
}

function classList(node: IRNode): Set<string> {
  return new Set((node.meta?.className ?? '').trim().split(/\s+/).filter(Boolean));
}

function boundsOf(nodes: IRNode[]): Bounds | null {
  if (!nodes.length) return null;

  const bounds: Bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const node of nodes) merge(bounds, boundsIncludingSelf(node));
  return Number.isFinite(bounds.left) ? bounds : null;
}

function boundsIncludingSelf(node: IRNode): Bounds {
  const bounds: Bounds = {
    left: node.rect.x,
    top: node.rect.y,
    right: node.rect.x + node.rect.width,
    bottom: node.rect.y + node.rect.height,
  };
  const children = boundsOf(node.children);
  if (children) merge(bounds, children);
  return bounds;
}

function merge(target: Bounds, source: Bounds): void {
  target.left = Math.min(target.left, source.left);
  target.top = Math.min(target.top, source.top);
  target.right = Math.max(target.right, source.right);
  target.bottom = Math.max(target.bottom, source.bottom);
}

function cloneRect(rect: Rect): Rect {
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
}

function cloneQuad<T extends readonly [number, number, number, number]>(
  quad: T,
): [number, number, number, number] {
  return [quad[0], quad[1], quad[2], quad[3]];
}

function cloneNode(node: IRNode): IRNode {
  return {
    ...node,
    rect: cloneRect(node.rect),
    layout: {
      ...node.layout,
      padding: cloneQuad(node.layout.padding),
      constraints: { ...node.layout.constraints },
    },
    style: {
      ...node.style,
      fills: [...node.style.fills],
      effects: [...node.style.effects],
      cornerRadius: cloneQuad(node.style.cornerRadius),
      stroke: node.style.stroke
        ? {
            ...node.style.stroke,
            weights: cloneQuad(node.style.stroke.weights),
          }
        : undefined,
    },
    text: node.text
      ? {
          ...node.text,
          segments: node.text.segments.map((segment) => ({
            ...segment,
            font: { ...segment.font },
            fills: [...segment.fills],
            lineHeight: { ...segment.lineHeight },
          })),
        }
      : undefined,
    children: node.children.map(cloneNode),
    meta: node.meta
      ? {
          ...node.meta,
          frame: node.meta.frame ? { ...node.meta.frame } : undefined,
        }
      : undefined,
  };
}
