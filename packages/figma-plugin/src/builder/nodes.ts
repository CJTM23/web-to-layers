/**
 * Construccion del arbol de Figma a partir del IR.
 *
 * Orden de operaciones (importa mucho en la API de Figma):
 *   1. crear el nodo y anadirlo al padre;
 *   2. dimensionar y posicionar;
 *   3. crear los hijos;
 *   4. activar el auto-layout (recoloca a los hijos) y fijar su modo de
 *      dimensionado, que solo existe si el padre ya es auto-layout;
 *   5. pintar (fills, strokes, efectos, radios) y rotar al final, porque la
 *      rotacion se define respecto al centro ya colocado.
 */

import { breathe } from '../breathe';
import { warn } from '@h2f/ir';
import type {
  Effect as IREffect,
  IRDocument,
  IRNode,
  ImportOptions,
  Rect,
  TextSegment,
  TextSpec,
} from '@h2f/ir';
import type { ComponentPlan } from './components';
import type { FontBook } from './fonts';
import type { ImageBank } from './images';
import { toFigmaPaints } from './paints';
import { textUsageKey, type StyleCollector } from './styles';

export interface BuildReport {
  frames: number;
  texts: number;
  images: number;
  vectors: number;
  instances: number;
  components: number;
  /** Textos a los que hubo que soltar el ancho porque la fuente no encajaba. */
  reflowed: number;
  warnings: string[];
}

type Container = BaseNode & ChildrenMixin;

/** Caja definitiva de un frame, ya contando lo que hubo que desplegar. */
interface Box {
  width: number;
  height: number;
  /** Crecio respecto a lo medido: el padre tendra que abrirse tambien. */
  grew: boolean;
  /** Es una zona que se desplazaba: no debe recortar. */
  open: boolean;
}

const MIN_SIZE = 0.01;
const COMPONENT_LIBRARY_GAP = 96;
const COMPONENT_LIBRARY_MIN_WIDTH = 360;
const COMPONENT_LIBRARY_PADDING = 28;
const COMPONENT_LIBRARY_HEADER = 86;
const COMPONENT_LIBRARY_ROW_GAP = 28;
/** Holgura, en pixeles, a partir de la cual una caja no parte su texto. */
const HUG_SLACK = 2;

function safe(value: number): number {
  return Number.isFinite(value) && value > MIN_SIZE ? value : MIN_SIZE;
}

export class NodeBuilder {
  private components = new Map<string, ComponentNode>();
  private componentFrame: FrameNode | null = null;
  private componentCursorY = COMPONENT_LIBRARY_HEADER;
  private componentMaxWidth = 0;
  readonly report: BuildReport = {
    frames: 0,
    texts: 0,
    images: 0,
    vectors: 0,
    instances: 0,
    components: 0,
    reflowed: 0,
    warnings: [],
  };

  /** Textos ajustados a su contenido, por id de la capa, y la caja que tenian en la web. */
  private hugged = new Map<string, IRNode>();

  constructor(
    private doc: IRDocument,
    private options: ImportOptions,
    private fonts: FontBook,
    private images: ImageBank,
    private plan: ComponentPlan,
    private styles: StyleCollector,
    private onProgress: (done: number, total: number) => void,
  ) {}

  get componentLibrary(): FrameNode | null {
    return this.componentFrame;
  }

  private processed = 0;
  private total = 0;
  private origin = { x: 0, y: 0 };
  /** Lo pone a true el subarbol que acaba de crecer, para que el padre se abra. */
  private grew = false;

  async buildRoot(parent: Container, origin: { x: number; y: number }): Promise<SceneNode | null> {
    this.total = countNodes(this.doc.root);
    this.origin = origin;
    const rootRect: Rect = { ...this.doc.root.rect, x: this.doc.root.rect.x, y: this.doc.root.rect.y };
    // El padre virtual desplaza el arbol entero al hueco libre del lienzo.
    const virtualParent: Rect = {
      x: rootRect.x - origin.x,
      y: rootRect.y - origin.y,
      width: 0,
      height: 0,
    };
    return this.build(this.doc.root, parent, virtualParent);
  }

  /* ---------------------------------------------------------------- */
  /* Despacho                                                          */
  /* ---------------------------------------------------------------- */

  private async build(
    ir: IRNode,
    parent: Container,
    parentRect: Rect,
    ignoreComponent = false,
  ): Promise<SceneNode | null> {
    this.processed++;
    if (this.processed % 40 === 0) this.onProgress(this.processed, this.total);
    await breathe();

    const key = this.plan.keyOf.get(ir.id);
    if (key && !ignoreComponent) {
      return this.buildComponentUsage(ir, key, parent, parentRect);
    }

    switch (ir.kind) {
      case 'text':
        return this.buildText(ir, parent, parentRect);
      case 'svg':
        return this.buildSvg(ir, parent, parentRect);
      case 'image':
        return this.buildImage(ir, parent, parentRect);
      default:
        return this.buildFrame(ir, parent, parentRect);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Componentes                                                       */
  /* ---------------------------------------------------------------- */

  private async buildComponentUsage(
    ir: IRNode,
    key: string,
    parent: Container,
    parentRect: Rect,
  ): Promise<SceneNode | null> {
    let component = this.components.get(key);

    if (!component) {
      // El maestro se construye suelto en la pagina y despues se convierte.
      const draft = await this.build(ir, figma.currentPage, { x: 0, y: 0, width: 0, height: 0 }, true);
      if (!draft) return null;
      try {
        component = figma.createComponentFromNode(draft);
      } catch (error) {
        this.report.warnings.push(
          warn('W515', `${this.plan.nameOf.get(key) ?? ir.name}: ${message(error)}`),
        );
        // Sin componente, el borrador sirve como nodo normal.
        parent.appendChild(draft);
        this.place(draft, ir, parentRect);
        return draft;
      }
      component.name = this.plan.nameOf.get(key) ?? ir.name;
      this.components.set(key, component);
      this.report.components++;
      await this.parkComponent(component);
    }

    const instance = component.createInstance();
    parent.appendChild(instance);
    this.place(instance, ir, parentRect);
    instance.name = component.name;
    instance.visible = true;
    this.report.instances++;

    await this.applyOverrides(ir, instance);
    return instance;
  }

  /** Coloca los maestros en una libreria visible junto al diseno importado. */
  private async parkComponent(component: ComponentNode): Promise<void> {
    const library = await this.ensureComponentLibrary();
    library.appendChild(component);
    component.x = COMPONENT_LIBRARY_PADDING;
    component.y = this.componentCursorY;
    component.visible = true;

    this.componentMaxWidth = Math.max(this.componentMaxWidth, component.width);
    this.componentCursorY += component.height + COMPONENT_LIBRARY_ROW_GAP;
    this.resizeComponentLibrary();
  }

  private async ensureComponentLibrary(): Promise<FrameNode> {
    if (this.componentFrame) return this.componentFrame;

    const frame = figma.createFrame();
    frame.name = `${this.doc.source.title || 'Import'} · Components`;
    frame.x = this.origin.x + this.doc.root.rect.width + COMPONENT_LIBRARY_GAP;
    frame.y = this.origin.y;
    frame.fills = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }];
    frame.strokes = [{ type: 'SOLID', color: { r: 0.88, g: 0.87, b: 0.92 } }];
    frame.strokeWeight = 1;
    frame.clipsContent = false;
    trySet(() => {
      frame.cornerRadius = 18;
    });
    figma.currentPage.appendChild(frame);
    this.componentFrame = frame;

    await this.addComponentLibraryHeader(frame);
    this.resizeComponentLibrary();
    return frame;
  }

  private async addComponentLibraryHeader(frame: FrameNode): Promise<void> {
    try {
      const font = await this.fonts.load(this.fonts.fallbackFont);
      const title = figma.createText();
      title.name = 'Components title';
      frame.appendChild(title);
      title.fontName = font;
      title.characters = 'Components';
      title.fontSize = 18;
      title.lineHeight = { unit: 'PIXELS', value: 24 };
      title.fills = [{ type: 'SOLID', color: { r: 0.09, g: 0.08, b: 0.14 } }];
      title.textAutoResize = 'WIDTH_AND_HEIGHT';
      title.x = COMPONENT_LIBRARY_PADDING;
      title.y = 24;

      const meta = figma.createText();
      meta.name = 'Components note';
      frame.appendChild(meta);
      meta.fontName = font;
      meta.characters = `${this.plan.groups} ${this.plan.groups === 1 ? 'master' : 'masters'} generated from repeated structures`;
      meta.fontSize = 11;
      meta.lineHeight = { unit: 'PIXELS', value: 16 };
      meta.fills = [{ type: 'SOLID', color: { r: 0.42, g: 0.39, b: 0.5 } }];
      meta.textAutoResize = 'WIDTH_AND_HEIGHT';
      meta.x = COMPONENT_LIBRARY_PADDING;
      meta.y = 50;

      this.componentMaxWidth = Math.max(this.componentMaxWidth, title.width, meta.width);
    } catch {
      this.componentCursorY = COMPONENT_LIBRARY_PADDING;
    }
  }

  private resizeComponentLibrary(): void {
    if (!this.componentFrame) return;
    const width = Math.max(
      COMPONENT_LIBRARY_MIN_WIDTH,
      Math.ceil(this.componentMaxWidth + COMPONENT_LIBRARY_PADDING * 2),
    );
    const height = Math.max(
      COMPONENT_LIBRARY_HEADER,
      Math.ceil(this.componentCursorY + COMPONENT_LIBRARY_PADDING - COMPONENT_LIBRARY_ROW_GAP),
    );
    trySet(() => this.componentFrame?.resize(width, height));
  }

  /**
   * Reaplica los datos propios de cada repeticion (textos e imagenes) sobre la
   * instancia, recorriendo IR y escena en paralelo.
   */
  private async applyOverrides(ir: IRNode, node: SceneNode): Promise<void> {
    if (ir.kind === 'text' && node.type === 'TEXT' && ir.text) {
      if (node.characters !== ir.text.characters) {
        const resolution = this.fonts.resolve(ir.text.segments[0].font);
        const font = await this.fonts.load(resolution.font);
        try {
          node.fontName = font;
          node.characters = ir.text.characters;
          // La caja viene clonada del maestro, dimensionada para SU texto. Si
          // esta repeticion trae una etiqueta mas larga y no se reajusta, el
          // texto se estrella contra ese ancho y se parte en varias lineas:
          // es lo que convierte un menu en una pila de palabras encabalgadas.
          this.resizeOverride(node, ir.text, ir);
        } catch (error) {
          this.report.warnings.push(warn('W514', message(error)));
        }
      }
      // Dos botones "Ver mas" iguales llevan a sitios distintos.
      const [segment] = ir.text.segments;
      if (this.options.importLinks && segment.link && ir.text.segments.length === 1) {
        trySet(() => node.setRangeHyperlink(0, node.characters.length, { type: 'URL', value: segment.link! }));
      }
      return;
    }

    this.applyImageOverrides(ir, node);

    if (!('children' in node)) return;
    const children = node.children;
    const irChildren = this.childrenInSceneOrder(ir);
    if (children.length !== irChildren.length) return; // estructura divergente: no se toca
    for (let index = 0; index < children.length; index++) {
      await this.applyOverrides(irChildren[index], children[index]);
    }
  }

  private applyImageOverrides(ir: IRNode, node: SceneNode): void {
    if (!('fills' in node)) return;
    const target = node as SceneNode & MinimalFillsMixin;

    if (ir.style.fills.some((fill) => fill.type === 'IMAGE')) {
      const fills = toFigmaPaints(ir.style.fills, { width: ir.rect.width, height: ir.rect.height }, this.images);
      if (fills.some((fill) => fill.type === 'IMAGE')) {
        trySet(() => (target.fills = fills));
        return;
      }
    }

    const assetIds = this.imageAssetIds(ir);
    if (!assetIds.length) return;
    const fills = target.fills;
    if (!Array.isArray(fills)) {
      const hash = this.images.hashFor(assetIds[0]);
      if (hash) {
        trySet(() => {
          target.fills = [{ type: 'IMAGE', imageHash: hash, scaleMode: 'FILL', opacity: 1, visible: true }];
        });
      }
      return;
    }

    let imageIndex = 0;
    const next = fills.map((fill) => {
      if (fill.type !== 'IMAGE') return fill;
      const assetId = assetIds[Math.min(imageIndex, assetIds.length - 1)];
      imageIndex++;
      const hash = this.images.hashFor(assetId);
      return hash ? ({ ...fill, imageHash: hash } as ImagePaint) : fill;
    });
    if (imageIndex > 0) {
      trySet(() => (target.fills = next));
      return;
    }

    const hash = this.images.hashFor(assetIds[0]);
    if (hash) {
      trySet(() => {
        target.fills = [{ type: 'IMAGE', imageHash: hash, scaleMode: 'FILL', opacity: 1, visible: true }];
      });
    }
  }

  private imageAssetIds(ir: IRNode): string[] {
    const ids: string[] = [];
    const push = (id: string | undefined) => {
      if (id && !ids.includes(id)) ids.push(id);
    };
    push(ir.assetId);
    for (const fill of ir.style.fills) {
      if (fill.type === 'IMAGE') push(fill.assetId);
    }
    return ids;
  }

  private childrenInSceneOrder(ir: IRNode): IRNode[] {
    if (
      !this.options.useAutoLayout ||
      ir.layout.mode === 'NONE' ||
      ir.children.length < 2 ||
      !this.canUseVisualAutoOrder(ir)
    ) {
      return ir.children;
    }
    return this.visualChildOrder(ir).map((index) => ir.children[index]);
  }

  /* ---------------------------------------------------------------- */
  /* Frames                                                            */
  /* ---------------------------------------------------------------- */

  private async buildFrame(ir: IRNode, parent: Container, parentRect: Rect): Promise<SceneNode> {
    const frame = figma.createFrame();
    frame.name = this.nameOf(ir);
    frame.fills = [];
    frame.strokes = [];
    frame.clipsContent = false;
    parent.appendChild(frame);
    this.place(frame, ir, parentRect);
    this.report.frames++;

    // `grew` se lee justo despues del bucle: cualquier descendiente que se haya
    // tenido que estirar lo deja marcado aqui.
    const outerGrew = this.grew;
    this.grew = false;
    const inlineText = inlineTextFrameOf(ir);
    if (inlineText) {
      await this.build(inlineText, frame, ir.rect);
    } else {
      for (const child of ir.children) {
        await this.build(child, frame, ir.rect);
      }
    }
    const childGrew = this.grew;
    const visible = ir.style.visible !== false;
    const box = this.unfold(frame, ir, visible ? childGrew : false);
    this.grew = outerGrew || (visible && box.grew);

    this.applyLayout(frame, ir, box);
    this.applyStyle(frame, ir);
    return frame;
  }

  /**
   * Deshace el recorte de las zonas que en el navegador se veian desplazando.
   *
   * Un panel con `overflow: auto` recorta, si, pero el usuario podia bajar a
   * leer el resto. Figma no tiene scroll: recortar ahi no esconde el contenido,
   * lo borra. En la captura que motivo esto, el correo entero —1585px de alto—
   * vivia dentro de un panel de 642 y del import no salia ni una linea.
   *
   * Estirar solo el panel no basta: lo que crece se sale del padre, que tambien
   * recorta, y del abuelo. Por eso `grew` sube por el arbol y va abriendo la
   * cadena entera hasta la raiz. Lo que no lleva dentro nada desplazable sigue
   * recortando como siempre: un avatar redondo tiene que seguir siendo redondo.
   */
  private unfold(frame: FrameNode, ir: IRNode, childGrew: boolean): Box {
    const compact = this.compactPinnedBox(frame, ir, safe(ir.rect.width), safe(ir.rect.height));
    const width = compact.width;
    const height = compact.height;
    const open = ir.style.visible !== false && (Boolean(ir.layout.scroll) || childGrew);
    if (!open) return { width, height, grew: false, open: false };

    let right = width;
    let bottom = height;
    for (const child of frame.children) {
      right = Math.max(right, child.x + child.width);
      bottom = Math.max(bottom, child.y + child.height);
    }
    return {
      width: Math.max(width, right),
      height: Math.max(height, bottom),
      grew: right > width + 0.5 || bottom > height + 0.5,
      open: true,
    };
  }

  private compactPinnedBox(
    frame: FrameNode,
    ir: IRNode,
    width: number,
    height: number,
  ): { width: number; height: number } {
    if (!ir.meta?.pinned || ir.layout.scroll) return { width, height };
    if (width < this.doc.source.viewport.width * 0.5) return { width, height };

    const painted = paintedBounds(frame.children);
    if (!painted) return { width, height };
    const paintedWidth = Math.ceil(Math.max(painted.right, 1));

    // Sticky sidebars often report a 100vw wrapper while the visible content is
    // a narrow panel. Keep full-width headers intact, but trim these wrappers so
    // they do not pollute the canvas bounds.
    if (paintedWidth < width * 0.75) {
      return { width: paintedWidth, height };
    }
    return { width, height };
  }

  private async buildImage(ir: IRNode, parent: Container, parentRect: Rect): Promise<SceneNode | null> {
    // Figma no puede pintar un vector dentro de un relleno. Las capturas
    // recientes ya convierten estos nodos, pero una antigua puede traer un
    // nodo de imagen apuntando a un asset SVG.
    const asset = ir.assetId ? this.doc.assets[ir.assetId] : undefined;
    if (asset?.kind === 'svg' && asset.svg) return this.buildSvg(ir, parent, parentRect);
    if (ir.children.length) return this.buildFrame(ir, parent, parentRect);
    const rect = figma.createRectangle();
    rect.name = this.nameOf(ir);
    parent.appendChild(rect);
    this.place(rect, ir, parentRect);
    this.applyStyle(rect, ir);
    this.report.images++;
    return rect;
  }

  private async buildSvg(ir: IRNode, parent: Container, parentRect: Rect): Promise<SceneNode | null> {
    const asset = ir.assetId ? this.doc.assets[ir.assetId] : undefined;
    if (!asset?.svg) return this.buildFrame(ir, parent, parentRect);

    let node: FrameNode;
    try {
      node = figma.createNodeFromSvg(asset.svg);
    } catch (error) {
      this.report.warnings.push(warn('W512', `${ir.name}: ${message(error)}`));
      return this.buildFrame(ir, parent, parentRect);
    }

    parent.appendChild(node);
    node.name = this.nameOf(ir);
    node.fills = [];

    const width = safe(ir.rect.width);
    const height = safe(ir.rect.height);
    if (Math.abs(node.width - width) > 0.5 || Math.abs(node.height - height) > 0.5) {
      // Con constraints SCALE, redimensionar el contenedor escala el dibujo.
      for (const child of node.children) {
        if ('constraints' in child) {
          (child as SceneNode & ConstraintMixin).constraints = { horizontal: 'SCALE', vertical: 'SCALE' };
        }
      }
      node.resize(width, height);
    }
    node.x = ir.rect.x - parentRect.x;
    node.y = ir.rect.y - parentRect.y;
    if (ir.style.opacity < 1) node.opacity = ir.style.opacity;
    if (ir.style.rotation) node.rotation = ir.style.rotation;
    this.report.vectors++;
    return node;
  }

  /* ---------------------------------------------------------------- */
  /* Texto                                                             */
  /* ---------------------------------------------------------------- */

  private async buildText(ir: IRNode, parent: Container, parentRect: Rect): Promise<SceneNode | null> {
    const spec = ir.text;
    if (!spec || !spec.characters.length) return null;

    const text = figma.createText();
    parent.appendChild(text);
    text.name = this.nameOf(ir);

    const primary = await this.fonts.load(this.fonts.resolve(spec.segments[0].font).font);
    try {
      text.fontName = primary;
      text.characters = spec.characters;
    } catch (error) {
      this.report.warnings.push(warn('W513', `${spec.characters.slice(0, 40)}: ${message(error)}`));
      text.remove();
      return null;
    }

    await this.applyTextStyle(text, spec, ir);

    text.textAlignHorizontal = spec.textAlignHorizontal;
    text.textAlignVertical = spec.textAlignVertical;
    if (spec.paragraphSpacing) text.paragraphSpacing = spec.paragraphSpacing;
    if (spec.maxLines) trySet(() => ((text as unknown as { maxLines: number }).maxLines = spec.maxLines!));
    if (spec.truncate) trySet(() => ((text as unknown as { textTruncation: string }).textTruncation = 'ENDING'));

    this.sizeText(text, spec, ir);

    this.placeText(text, ir, parentRect);

    if (ir.style.opacity < 1) text.opacity = ir.style.opacity;
    if (!ir.style.visible) text.visible = false;
    if (ir.style.rotation) text.rotation = ir.style.rotation;
    if (ir.style.effects.length) text.effects = this.toEffects(ir.style.effects);

    this.report.texts++;
    return text;
  }

  /**
   * Al ajustar la caja al contenido cambia su tamano; para que el texto no se
   * desplace hay que compensar segun por donde estuviera alineado.
   */
  private placeText(text: TextNode, ir: IRNode, parentRect: Rect): void {
    const share = { LEFT: 0, JUSTIFIED: 0, TOP: 0, CENTER: 0.5, RIGHT: 1, BOTTOM: 1 };
    const spec = ir.text!;
    const wide = ir.rect.width - text.width;
    const tall = this.hugged.has(text.id) ? ir.rect.height - text.height : 0;
    text.x = ir.rect.x - parentRect.x + (Math.abs(wide) > 0.5 ? wide * share[spec.textAlignHorizontal] : 0);
    text.y = ir.rect.y - parentRect.y + (tall > 0.5 ? tall * share[spec.textAlignVertical] : 0);
  }

  /**
   * Dimensiona un texto tolerando que la fuente de Figma no sea exactamente la
   * del navegador.
   *
   * El IR trae el ancho que midio Chrome. Si la familia real no existe en Figma
   * y entra una sustituta un 2% mas ancha, ese ancho se queda corto y Figma
   * parte la linea: es lo que convierte "Probar ahora" en dos renglones.
   *
   * Lo que hay que comparar son lineas, no pixeles de alto. Antes se miraba si
   * la caja habia crecido y si el texto no traia saltos de linea, y las dos
   * cosas mienten:
   *
   *   - Un parrafo que el navegador ya partio en dos no lleva ningun `\n`. Al
   *     tomarlo por una sola linea, un renglon de mas lo estiraba a lo ancho y
   *     lo convertia en una sola linea larguisima que se salia del correo. Es
   *     lo que le pasaba a un titular de 535x90 con interlinea de 49.
   *   - Las cajas de texto en linea suelen medir menos que su propia
   *     interlinea (17px de alto con interlinea de 26), asi que "ha crecido"
   *     salia verdadero siempre.
   */
  private sizeText(text: TextNode, spec: TextSpec, ir: IRNode): void {
    const width = safe(ir.rect.width);

    if (spec.autoResize === 'WIDTH_AND_HEIGHT') {
      text.textAutoResize = 'WIDTH_AND_HEIGHT';
      return;
    }

    if (spec.truncate) {
      text.textAutoResize = 'NONE';
      text.resize(width, safe(ir.rect.height));
      return;
    }

    const line = lineHeightOf(spec);
    if (!spec.maxLines) {
      text.textAutoResize = 'WIDTH_AND_HEIGHT';
      const paragraphs = spec.characters.split('\n').length;
      // Una captura antigua no trae los renglones: si cabe entero, era uno.
      const unwrapped =
        spec.lines === undefined
          ? text.width <= width || Math.round(ir.rect.height / line) <= paragraphs
          : spec.lines <= paragraphs;
      if (unwrapped) {
        this.hugText(text, spec, ir, width);
        return;
      }
    }

    // Alto natural con el ancho del navegador.
    text.textAutoResize = 'HEIGHT';
    text.resize(width, text.height);

    const browserLines = spec.lines ?? Math.max(1, Math.round(ir.rect.height / line));
    let widened = false;
    if (Math.max(1, Math.round(text.height / line)) > browserLines) {
      widened = this.fitLines(text, spec, browserLines, width);
    }

    // Un parrafo conserva su ancho, que es lo que decide donde se parte, y
    // ajusta el alto. Solo se fija la caja si era mas alta que el texto, porque
    // entonces su sitio lo decide la alineacion vertical.
    if (!widened && ir.layout.sizingHorizontal !== 'FILL' && ir.rect.height > text.height + line * 0.5) {
      text.textAutoResize = 'NONE';
      text.resize(width, safe(ir.rect.height));
    }
  }

  /**
   * Un texto que en el navegador no se partia se ajusta a su contenido.
   *
   * La misma letra mide unas decimas mas en Figma, y con la caja justa eso
   * basta para mandar un trozo al renglon de abajo. Solo se encoge cuando la
   * diferencia es grande, que es cuando ha entrado otra tipografia.
   */
  private hugText(text: TextNode, spec: TextSpec, ir: IRNode, width: number): void {
    this.hugged.set(text.id, ir);
    if (text.width <= width * 1.04) return;
    this.report.reflowed++;
    const factor = [0.97, 0.94, 0.91, 0.88].find((value) => {
      this.scaleText(text, spec, value);
      return text.width <= width * 1.04;
    });
    if (factor) this.styles.forgetText(text);
    else this.scaleText(text, spec, 1);
  }

  /**
   * Texto de una repeticion, dentro de su instancia. Si el maestro ya se ajusta
   * al contenido no hay nada que hacer; si conserva una caja y este no cabe,
   * se suelta.
   */
  private resizeOverride(text: TextNode, spec: TextSpec, ir: IRNode): void {
    if (text.textAutoResize === 'WIDTH_AND_HEIGHT') return;
    const { textAutoResize, layoutSizingHorizontal, width, height } = text;
    if ((spec.lines ?? 1) > spec.characters.split('\n').length || spec.truncate || spec.maxLines) {
      this.sizeText(text, spec, ir);
      return;
    }
    text.textAutoResize = 'WIDTH_AND_HEIGHT';
    if (text.width + HUG_SLACK > width) return;
    text.textAutoResize = textAutoResize;
    text.resize(width, height);
    if (layoutSizingHorizontal === 'FILL') trySet(() => (text.layoutSizingHorizontal = 'FILL'));
  }

  /**
   * Coloca los textos ajustados dentro de un auto-layout.
   *
   * Un texto centrado en una caja ancha esta centrado por la caja; al ajustarla
   * se iria al principio. Si a todos los hermanos les vale la misma alineacion,
   * pasa a llevarla el contenedor. Si no, el texto conserva su caja, que en ese
   * caso tiene sitio de sobra y no se parte.
   */
  private settleTexts(frame: FrameNode, ir: IRNode, flow: Array<{ node: SceneNode; ir: IRNode }>): void {
    const horizontal = ir.layout.mode === 'HORIZONTAL';
    const [top, right, bottom, left] = ir.layout.padding;
    const room = horizontal ? ir.rect.height - top - bottom : ir.rect.width - left - right;
    const slackOf = (node: SceneNode, box: Rect) =>
      horizontal
        ? { main: box.width - node.width, cross: box.height - node.height }
        : { main: box.height - node.height, cross: box.width - node.width };
    const alignOf = (spec: TextSpec) => {
      const h = spec.textAlignHorizontal === 'CENTER' ? 'CENTER' : spec.textAlignHorizontal === 'RIGHT' ? 'MAX' : 'MIN';
      const v = spec.textAlignVertical === 'CENTER' ? 'CENTER' : spec.textAlignVertical === 'BOTTOM' ? 'MAX' : 'MIN';
      return horizontal ? ({ main: h, cross: v } as const) : ({ main: v, cross: h } as const);
    };

    const wanted = new Set<string>();
    for (const { node, ir: child } of flow) {
      const box = this.hugged.get(node.id);
      const size = horizontal ? child.rect.height : child.rect.width;
      const fills = Math.abs(size - room) <= HUG_SLACK;
      if (box?.text && slackOf(node, box.rect).cross > HUG_SLACK) {
        // Una caja que no llena el contenedor la coloca el; por dentro, ella.
        const own = alignOf(box.text).cross;
        wanted.add(fills || own === ir.layout.counterAxisAlign ? own : 'mixed');
      } else if (!fills) {
        wanted.add(ir.layout.counterAxisAlign);
      }
    }
    const [shared] = wanted;
    const agreed = wanted.size === 1 && shared !== 'mixed';
    if (agreed && !ir.layout.wrap) frame.counterAxisAlignItems = shared as FrameNode['counterAxisAlignItems'];

    for (const { node } of flow) {
      const box = this.hugged.get(node.id);
      if (!box?.text || node.type !== 'TEXT') continue;
      const slack = slackOf(node, box.rect);
      let keep = slack.cross > HUG_SLACK && (!agreed || ir.layout.wrap);
      if (slack.main > HUG_SLACK) {
        if (flow.length === 1) frame.primaryAxisAlignItems = alignOf(box.text).main;
        else keep = true;
      }
      if (!keep) continue;
      const wide = Math.max(box.rect.width, Math.ceil(node.width) + HUG_SLACK);
      const tall = Math.max(box.rect.height, node.height);
      node.textAutoResize = 'NONE';
      node.resize(wide, tall);
      if (wide === box.rect.width) this.hugged.delete(node.id);
    }
  }

  /**
   * Mete el texto en las lineas que ocupaba en el navegador encogiendolo un
   * poco.
   *
   * Un renglon de mas no es un problema del texto, es un problema de lo que
   * tiene debajo. Las dos salidas evidentes son malas: ensancharlo lo saca de
   * su columna, y dejarlo crecer hacia abajo lo monta encima del siguiente
   * elemento, porque los hermanos van colocados donde los midio el navegador.
   * Es lo que convertia un titular de tres lineas en un amasijo de titular y
   * parrafo superpuestos.
   *
   * Asi que se toca lo unico que no mueve nada: el cuerpo de la letra. Un 3%
   * arriba o abajo no se ve, y una colision si. El interlineado no se toca — de
   * el sale la altura del bloque, y ese tiene que seguir siendo el mismo.
   *
   * Por debajo del 88% ya se notaria, asi que ahi se para: se devuelve el
   * tamano real y se acepta el desbordamiento, que queda contado en el resumen
   * como senal de que conviene instalar la tipografia original.
   */
  private fitLines(text: TextNode, spec: TextSpec, target: number, width: number): boolean {
    const line = lineHeightOf(spec);
    this.report.reflowed++;

    for (const factor of [0.97, 0.94, 0.91, 0.88]) {
      this.scaleText(text, spec, factor);
      trySet(() => text.resize(width, text.height));
      if (Math.max(1, Math.round(text.height / line)) <= target) {
        this.styles.forgetText(text);
        return false;
      }
    }

    this.scaleText(text, spec, 1);
    trySet(() => text.resize(width, text.height));
    // Ni encogiendo cabe. Con una sola linea se prefiere que sobresalga de lado
    // antes que partirse: partirla la hace mas alta y eso si tapa cosas.
    if (target === 1 && !spec.truncate) {
      text.textAutoResize = 'WIDTH_AND_HEIGHT';
      return true;
    }
    return false;
  }

  /** Reaplica los tamanos de letra multiplicados por `factor`. */
  private scaleText(text: TextNode, spec: TextSpec, factor: number): void {
    if (spec.segments.length === 1) {
      trySet(() => (text.fontSize = spec.segments[0].fontSize * factor));
      return;
    }
    for (const segment of spec.segments) {
      const start = Math.max(0, Math.min(segment.start, text.characters.length));
      const end = Math.max(start, Math.min(segment.end, text.characters.length));
      if (end <= start) continue;
      trySet(() => text.setRangeFontSize(start, end, segment.fontSize * factor));
    }
  }

  private async applyTextStyle(text: TextNode, spec: TextSpec, ir: IRNode): Promise<void> {
    const size = { width: ir.rect.width, height: ir.rect.height };
    const single = spec.segments.length === 1;

    for (const segment of spec.segments) {
      const font = await this.fonts.load(this.fonts.resolve(segment.font).font);
      const fills = toFigmaPaints(segment.fills, size, this.images);
      const lineHeight: LineHeight =
        segment.lineHeight.unit === 'PIXELS' && segment.lineHeight.value
          ? { unit: 'PIXELS', value: segment.lineHeight.value }
          : { unit: 'AUTO' };
      const letterSpacing: LetterSpacing = { unit: 'PIXELS', value: segment.letterSpacing };

      if (single) {
        // Con un solo tramo se usan las propiedades del nodo: asi el texto
        // puede engancharse despues a un estilo de tipografia.
        text.fontName = font;
        text.fontSize = segment.fontSize;
        // Se asigna siempre, tambien la lista vacia: un texto transparente
        // (los campos que la web oculta bajo una capa de chips) debe seguir
        // siendo invisible. Si no se toca, Figma lo pinta de negro y aparece
        // encabalgado sobre lo que si se ve.
        text.fills = fills;
        text.letterSpacing = letterSpacing;
        text.lineHeight = lineHeight;
        text.textCase = segment.textCase;
        text.textDecoration = segment.textDecoration;
        if (segment.link && this.options.importLinks) {
          trySet(() => text.setRangeHyperlink(0, text.characters.length, { type: 'URL', value: segment.link! }));
        }
        this.styles.recordText(text, {
          font,
          fontSize: segment.fontSize,
          lineHeight,
          letterSpacing,
          textCase: segment.textCase,
          textDecoration: segment.textDecoration,
          usageKey: textUsageKey(segment),
        });
        continue;
      }

      // Base transparente: cada tramo pinta la suya, y los que no traen color
      // se quedan invisibles, como en el navegador.
      if (segment === spec.segments[0]) trySet(() => (text.fills = []));
      const start = Math.max(0, Math.min(segment.start, text.characters.length));
      const end = Math.max(start, Math.min(segment.end, text.characters.length));
      if (end <= start) continue;
      trySet(() => text.setRangeFontName(start, end, font));
      trySet(() => text.setRangeFontSize(start, end, segment.fontSize));
      if (fills.length) trySet(() => text.setRangeFills(start, end, fills));
      trySet(() => text.setRangeLetterSpacing(start, end, letterSpacing));
      trySet(() => text.setRangeLineHeight(start, end, lineHeight));
      trySet(() => text.setRangeTextCase(start, end, segment.textCase));
      trySet(() => text.setRangeTextDecoration(start, end, segment.textDecoration));
      if (segment.link && this.options.importLinks) {
        trySet(() => text.setRangeHyperlink(start, end, { type: 'URL', value: segment.link! }));
      }
    }
  }

  /* ---------------------------------------------------------------- */
  /* Layout                                                            */
  /* ---------------------------------------------------------------- */

  private applyLayout(frame: FrameNode, ir: IRNode, box: Box): void {
    frame.clipsContent = ir.layout.clip && !box.open;

    if (!this.shouldUseAutoLayout(ir)) {
      // Primero el tamano y despues las anclas: con constraints STRETCH o SCALE
      // puestas, redimensionar el marco arrastraria a los hijos con el.
      const resized =
        box.grew ||
        Math.abs(box.width - safe(ir.rect.width)) > 0.5 ||
        Math.abs(box.height - safe(ir.rect.height)) > 0.5;
      if (resized) trySet(() => frame.resize(box.width, box.height));
      for (const child of frame.children) {
        if ('constraints' in child) {
          (child as SceneNode & ConstraintMixin).constraints = {
            horizontal: ir.layout.constraints.h,
            vertical: ir.layout.constraints.v,
          };
        }
      }
      return;
    }

    const width = box.width;
    const height = box.height;
    const childOrder = this.orderChildrenForAutoLayout(frame, ir);

    frame.layoutMode = ir.layout.mode;
    frame.itemSpacing = Math.max(0, ir.layout.itemSpacing);
    frame.paddingTop = Math.max(0, ir.layout.padding[0]);
    frame.paddingRight = Math.max(0, ir.layout.padding[1]);
    frame.paddingBottom = Math.max(0, ir.layout.padding[2]);
    frame.paddingLeft = Math.max(0, ir.layout.padding[3]);
    frame.primaryAxisAlignItems = ir.layout.primaryAxisAlign;
    frame.counterAxisAlignItems =
      ir.layout.counterAxisAlign === 'BASELINE' && ir.layout.mode !== 'HORIZONTAL'
        ? 'MIN'
        : ir.layout.counterAxisAlign;

    if (ir.layout.wrap && ir.layout.mode === 'HORIZONTAL') {
      trySet(() => {
        frame.layoutWrap = 'WRAP';
        frame.counterAxisSpacing = ir.layout.counterAxisSpacing;
      });
    }

    // El auto-layout redimensiona el frame al activarse: se restaura el tamano
    // medido en el navegador, que es la referencia.
    frame.primaryAxisSizingMode = 'FIXED';
    frame.counterAxisSizingMode = 'FIXED';
    frame.resize(width, height);

    const flow = childOrder
      .slice(0, frame.children.length)
      .map((child, index) => ({ node: frame.children[index], ir: ir.children[child] }))
      .filter((entry) => !entry.ir.layout.absolute);
    this.settleTexts(frame, ir, flow);

    for (let index = 0; index < childOrder.length && index < frame.children.length; index++) {
      const childIr = ir.children[childOrder[index]];
      const childNode = frame.children[index];

      if (childIr.layout.absolute) {
        trySet(() => {
          (childNode as SceneNode & LayoutMixin).layoutPositioning = 'ABSOLUTE';
          childNode.x = childIr.rect.x - ir.rect.x;
          childNode.y = childIr.rect.y - ir.rect.y;
          if (childNode.type === 'TEXT' && childIr.text) this.placeText(childNode, childIr, ir.rect);
        });
        continue;
      }

      // `layoutSizing*` solo existe en los nodos que pueden vivir dentro de un
      // auto-layout; el cast evita enumerar toda la union de tipos de escena.
      const sizing = childIr.layout;
      const resizable = childNode as unknown as {
        layoutSizingHorizontal: 'FIXED' | 'HUG' | 'FILL';
        layoutSizingVertical: 'FIXED' | 'HUG' | 'FILL';
      };
      if (sizing.sizingHorizontal !== 'FIXED' && !this.hugged.has(childNode.id)) {
        trySet(() => {
          resizable.layoutSizingHorizontal = sizing.sizingHorizontal;
        });
      }
      if (sizing.sizingVertical !== 'FIXED' && !this.hugged.has(childNode.id)) {
        trySet(() => {
          resizable.layoutSizingVertical = sizing.sizingVertical;
        });
      }
    }
  }

  private orderChildrenForAutoLayout(frame: FrameNode, ir: IRNode): number[] {
    if (!this.canUseVisualAutoOrder(ir)) return ir.children.map((_, index) => index);
    const order = this.visualChildOrder(ir);
    if (frame.children.length !== ir.children.length || ir.children.length < 2) return order;
    if (order.every((index, position) => index === position)) return order;

    const nodes = Array.from(frame.children);
    for (const index of order) frame.appendChild(nodes[index]);
    return order;
  }

  private shouldUseAutoLayout(ir: IRNode): boolean {
    if (!this.options.useAutoLayout || ir.layout.mode === 'NONE') return false;
    if (ir.children.some((child) => child.layout.absolute) && !this.flowChildrenAlreadyVisual(ir)) return false;
    return true;
  }

  private flowChildrenAlreadyVisual(ir: IRNode): boolean {
    const flow = ir.children
      .map((child, index) => ({ child, index }))
      .filter((entry) => !entry.child.layout.absolute);
    if (flow.length < 2) return true;

    const visual = [...flow].sort((a, b) => {
      const primaryA = ir.layout.mode === 'HORIZONTAL' && !ir.layout.wrap ? a.child.rect.x : a.child.rect.y;
      const primaryB = ir.layout.mode === 'HORIZONTAL' && !ir.layout.wrap ? b.child.rect.x : b.child.rect.y;
      const secondaryA = ir.layout.mode === 'HORIZONTAL' && !ir.layout.wrap ? a.child.rect.y : a.child.rect.x;
      const secondaryB = ir.layout.mode === 'HORIZONTAL' && !ir.layout.wrap ? b.child.rect.y : b.child.rect.x;
      return primaryA - primaryB || secondaryA - secondaryB || a.index - b.index;
    });
    return flow.every((entry, position) => entry.index === visual[position].index);
  }

  private canUseVisualAutoOrder(ir: IRNode): boolean {
    if (ir.children.length < 2) return false;
    if (ir.children.some((child) => child.layout.absolute)) return false;
    return !hasOverlaps(ir.children.map((child) => child.rect));
  }

  private visualChildOrder(ir: IRNode): number[] {
    const order = ir.children.map((_, index) => index);
    if (ir.children.length < 2) return order;
    const primary = (child: IRNode) => {
      if (ir.layout.mode === 'HORIZONTAL' && !ir.layout.wrap) return child.rect.x;
      return child.rect.y;
    };
    const secondary = (child: IRNode) => {
      if (ir.layout.mode === 'HORIZONTAL' && !ir.layout.wrap) return child.rect.y;
      return child.rect.x;
    };

    const normal = order
      .filter((index) => !ir.children[index].layout.absolute)
      .sort((a, b) => {
        const childA = ir.children[a];
        const childB = ir.children[b];
        return primary(childA) - primary(childB) || secondary(childA) - secondary(childB) || a - b;
      });
    return [...normal, ...order.filter((index) => ir.children[index].layout.absolute)];
  }

  /* ---------------------------------------------------------------- */
  /* Pintura                                                           */
  /* ---------------------------------------------------------------- */

  private applyStyle(node: SceneNode, ir: IRNode): void {
    const size = { width: ir.rect.width, height: ir.rect.height };

    if ('fills' in node) {
      const fills = toFigmaPaints(ir.style.fills, size, this.images);
      trySet(() => {
        (node as SceneNode & MinimalFillsMixin).fills = fills;
      });
      this.styles.recordFill(node as SceneNode & MinimalFillsMixin, fills);
    }

    if (ir.style.stroke && 'strokes' in node) {
      const stroke = ir.style.stroke;
      const paints = toFigmaPaints([stroke.paint], size, this.images);
      const target = node as SceneNode & MinimalStrokesMixin & IndividualStrokesMixin;
      trySet(() => {
        target.strokes = paints;
        target.strokeAlign = stroke.align;
        if (stroke.dash?.length) target.dashPattern = stroke.dash;
      });
      const [top, right, bottom, left] = stroke.weights;
      const uniform = top === right && right === bottom && bottom === left;
      trySet(() => {
        if (uniform) {
          (target as unknown as { strokeWeight: number }).strokeWeight = Math.max(0, top);
        } else {
          target.strokeTopWeight = Math.max(0, top);
          target.strokeRightWeight = Math.max(0, right);
          target.strokeBottomWeight = Math.max(0, bottom);
          target.strokeLeftWeight = Math.max(0, left);
        }
      });
    }

    if ('cornerRadius' in node) {
      const [tl, tr, br, bl] = ir.style.cornerRadius;
      const target = node as SceneNode & CornerMixin & RectangleCornerMixin;
      trySet(() => {
        if (tl === tr && tr === br && br === bl) {
          target.cornerRadius = Math.max(0, tl);
        } else {
          target.topLeftRadius = Math.max(0, tl);
          target.topRightRadius = Math.max(0, tr);
          target.bottomRightRadius = Math.max(0, br);
          target.bottomLeftRadius = Math.max(0, bl);
        }
      });
    }

    if ('effects' in node && ir.style.effects.length) {
      trySet(() => {
        (node as SceneNode & BlendMixin).effects = this.toEffects(ir.style.effects);
      });
    }

    if (ir.style.opacity < 1 && 'opacity' in node) {
      (node as SceneNode & BlendMixin).opacity = Math.max(0, Math.min(1, ir.style.opacity));
    }
    if (!ir.style.visible) node.visible = false;
    if (ir.style.blendMode) {
      trySet(() => {
        (node as SceneNode & BlendMixin).blendMode = toBlendMode(ir.style.blendMode!);
      });
    }
    // La rotacion va la ultima: Figma la aplica manteniendo el centro, que ya
    // esta donde toca despues de posicionar.
    if (ir.style.rotation) {
      trySet(() => {
        (node as SceneNode & LayoutMixin).rotation = ir.style.rotation;
      });
    }
  }

  private toEffects(effects: IREffect[]): Effect[] {
    const result: Effect[] = [];
    for (const effect of effects) {
      if (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW') {
        result.push({
          type: effect.type,
          color: effect.color,
          offset: effect.offset,
          radius: Math.max(0, effect.radius),
          spread: effect.spread,
          visible: true,
          blendMode: 'NORMAL',
        });
      } else {
        result.push({
          type: effect.type,
          radius: Math.max(0, effect.radius),
          visible: true,
        } as Effect);
      }
    }
    return result;
  }

  /* ---------------------------------------------------------------- */
  /* Auxiliares                                                        */
  /* ---------------------------------------------------------------- */

  private place(node: SceneNode, ir: IRNode, parentRect: Rect): void {
    if ('resize' in node) {
      trySet(() => (node as SceneNode & LayoutMixin).resize(safe(ir.rect.width), safe(ir.rect.height)));
    }
    node.x = ir.rect.x - parentRect.x;
    node.y = ir.rect.y - parentRect.y;
  }

  private nameOf(ir: IRNode): string {
    return this.options.namePrefix ? `${this.options.namePrefix}${ir.name}` : ir.name;
  }
}

/* ------------------------------------------------------------------ */

/**
 * Interlinea del texto, en pixeles. Con varios tramos manda el mas alto, que es
 * el que decide cuanto ocupa el renglon.
 */
function lineHeightOf(spec: TextSpec): number {
  let largest = 0;
  for (const segment of spec.segments) {
    const line =
      segment.lineHeight.unit === 'PIXELS' && segment.lineHeight.value
        ? segment.lineHeight.value
        : segment.fontSize * 1.2;
    largest = Math.max(largest, line);
  }
  return largest > 0 ? largest : 1;
}

const INLINE_TEXT_FRAME_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

interface InlineRun {
  node: IRNode;
  text: TextSpec;
  lineHeight: number;
}

function inlineTextFrameOf(ir: IRNode): IRNode | null {
  if (!isInlineTextFrameCandidate(ir)) return null;

  const runs: InlineRun[] = [];
  if (!collectInlineTextRuns(ir, runs)) return null;
  if (runs.length < 2) return null;

  const lines = groupInlineRuns(runs);
  if (!lines.length) return null;

  let characters = '';
  const segments: TextSegment[] = [];
  let fallbackStyle: TextSegment | null = null;

  const appendGenerated = (value: string, style: TextSegment | null) => {
    if (!value || !style) return;
    const start = characters.length;
    characters += value;
    segments.push(copySegment(style, start, characters.length));
  };

  const appendRun = (run: InlineRun) => {
    const offset = characters.length;
    characters += run.text.characters;
    for (const segment of run.text.segments) {
      const start = offset + Math.max(0, Math.min(segment.start, run.text.characters.length));
      const end = offset + Math.max(segment.start, Math.min(segment.end, run.text.characters.length));
      if (end <= start) continue;
      segments.push(copySegment(segment, start, end));
      fallbackStyle = segment;
    }
  };

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    if (lineIndex > 0) appendGenerated('\n', fallbackStyle ?? lines[lineIndex][0]?.text.segments[0] ?? null);
    let previous: InlineRun | null = null;
    for (const run of lines[lineIndex]) {
      if (previous && shouldInsertInlineSpace(previous, run, characters)) {
        appendGenerated(' ', fallbackStyle ?? run.text.segments[0] ?? null);
      }
      appendRun(run);
      previous = run;
    }
  }

  if (!characters.trim() || !segments.length) return null;

  const first = lines[0][0].text;
  return {
    id: `${ir.id}:text`,
    name: ir.name,
    tag: '#text',
    kind: 'text',
    rect: { ...ir.rect },
    layout: {
      ...ir.layout,
      mode: 'NONE',
      wrap: false,
      itemSpacing: 0,
      counterAxisSpacing: 0,
      padding: [0, 0, 0, 0],
      absolute: false,
      clip: false,
      sizingHorizontal: 'FIXED',
      sizingVertical: 'FIXED',
      origin: 'none',
    },
    style: {
      opacity: 1,
      visible: true,
      fills: [],
      cornerRadius: [0, 0, 0, 0],
      effects: [],
      rotation: 0,
    },
    text: {
      characters,
      segments: mergeAdjacentSegments(segments),
      textAlignHorizontal: first.textAlignHorizontal,
      textAlignVertical: first.textAlignVertical,
      autoResize: 'NONE',
      paragraphSpacing: first.paragraphSpacing,
      lines: lines.length,
      ...(first.maxLines ? { maxLines: first.maxLines } : {}),
      ...(first.truncate ? { truncate: true } : {}),
    },
    children: [],
    meta: ir.meta,
  };
}

function isInlineTextFrameCandidate(ir: IRNode): boolean {
  if (ir.kind !== 'frame' || ir.children.length < 2) return false;
  if (!INLINE_TEXT_FRAME_TAGS.has(ir.tag) && !/framer-text/i.test(ir.name)) return false;
  if (ir.assetId || ir.style.fills.length || ir.style.stroke || ir.style.effects.length) return false;
  if (ir.style.cornerRadius.some((radius) => radius > 0) || ir.style.rotation) return false;
  return true;
}

function collectInlineTextRuns(ir: IRNode, runs: InlineRun[]): boolean {
  for (const child of ir.children) {
    if (isLineBreakNode(child)) continue;
    if (child.kind === 'text' && child.text && !child.meta?.pseudo) {
      runs.push({ node: child, text: child.text, lineHeight: lineHeightOf(child.text) });
      continue;
    }
    const before = runs.length;
    if (
      child.kind === 'frame' &&
      !child.assetId &&
      !child.style.fills.length &&
      !child.style.stroke &&
      !child.style.effects.length &&
      !child.style.cornerRadius.some((radius) => radius > 0) &&
      collectInlineTextRuns(child, runs) &&
      runs.length > before
    ) {
      continue;
    }
    return false;
  }
  return true;
}

function isLineBreakNode(node: IRNode): boolean {
  return node.tag === 'br' && !node.children.length;
}

function groupInlineRuns(runs: InlineRun[]): InlineRun[][] {
  const sorted = [...runs].sort((a, b) => a.node.rect.y - b.node.rect.y || a.node.rect.x - b.node.rect.x);
  const lines: InlineRun[][] = [];
  for (const run of sorted) {
    const current = lines[lines.length - 1];
    const reference = current?.[0];
    const threshold = Math.max(3, Math.min(run.lineHeight, reference?.lineHeight ?? run.lineHeight) * 0.5);
    if (reference && Math.abs(run.node.rect.y - reference.node.rect.y) <= threshold) {
      current.push(run);
    } else {
      lines.push([run]);
    }
  }
  for (const line of lines) line.sort((a, b) => a.node.rect.x - b.node.rect.x);
  return lines;
}

function shouldInsertInlineSpace(previous: InlineRun, next: InlineRun, characters: string): boolean {
  if (!characters || /\s$/.test(characters) || /^\s/.test(next.text.characters)) return false;
  const gap = next.node.rect.x - (previous.node.rect.x + previous.node.rect.width);
  const fontSize = next.text.segments[0]?.fontSize ?? previous.text.segments[0]?.fontSize ?? 16;
  return gap > Math.max(2, fontSize * 0.1);
}

function copySegment(segment: TextSegment, start: number, end: number): TextSegment {
  return {
    ...segment,
    start,
    end,
    fills: [...segment.fills],
    lineHeight: { ...segment.lineHeight },
    font: { ...segment.font },
  };
}

function mergeAdjacentSegments(segments: TextSegment[]): TextSegment[] {
  const merged: TextSegment[] = [];
  for (const segment of segments) {
    const previous = merged[merged.length - 1];
    if (previous && previous.end === segment.start && sameTextSegmentStyle(previous, segment)) {
      previous.end = segment.end;
    } else {
      merged.push(segment);
    }
  }
  return merged;
}

function sameTextSegmentStyle(a: TextSegment, b: TextSegment): boolean {
  return (
    a.font.family === b.font.family &&
    a.font.weight === b.font.weight &&
    a.font.italic === b.font.italic &&
    a.fontSize === b.fontSize &&
    a.letterSpacing === b.letterSpacing &&
    a.textCase === b.textCase &&
    a.textDecoration === b.textDecoration &&
    a.link === b.link &&
    a.lineHeight.unit === b.lineHeight.unit &&
    a.lineHeight.value === b.lineHeight.value &&
    JSON.stringify(a.fills) === JSON.stringify(b.fills)
  );
}

function countNodes(node: IRNode): number {
  let total = 1;
  for (const child of node.children) total += countNodes(child);
  return total;
}

function hasOverlaps(rects: Rect[]): boolean {
  for (let a = 0; a < rects.length; a++) {
    for (let b = a + 1; b < rects.length; b++) {
      if (overlapArea(rects[a], rects[b]) > 1) return true;
    }
  }
  return false;
}

function overlapArea(a: Rect, b: Rect): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return Math.max(0, width) * Math.max(0, height);
}

interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function mergeBounds(a: Bounds | null, b: Bounds): Bounds {
  if (!a) return b;
  return {
    left: Math.min(a.left, b.left),
    top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom),
  };
}

function hasPaintList(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0;
}

function paintsItself(node: SceneNode): boolean {
  if (node.type === 'VECTOR') return true;
  const withFills = node as SceneNode & { fills?: unknown; strokes?: unknown; effects?: readonly Effect[] };
  return (
    hasPaintList(withFills.fills) ||
    hasPaintList(withFills.strokes) ||
    Boolean(withFills.effects?.length)
  );
}

function paintedBounds(nodes: readonly SceneNode[]): Bounds | null {
  let bounds: Bounds | null = null;
  for (const node of nodes) {
    if (node.visible === false) continue;
    if (paintsItself(node)) {
      bounds = mergeBounds(bounds, {
        left: node.x,
        top: node.y,
        right: node.x + node.width,
        bottom: node.y + node.height,
      });
    }
    if ('children' in node) {
      const nested = paintedBounds(node.children);
      if (nested) {
        bounds = mergeBounds(bounds, {
          left: node.x + nested.left,
          top: node.y + nested.top,
          right: node.x + nested.right,
          bottom: node.y + nested.bottom,
        });
      }
    }
  }
  return bounds;
}

/**
 * Muchas combinaciones de propiedades son invalidas segun el contexto (un
 * `layoutSizing` FILL sin padre auto-layout, un `strokeWeight` en un nodo que
 * no lo admite). Fallar ahi no debe abortar un import de miles de capas.
 */
function trySet(action: () => void): void {
  try {
    action();
  } catch {
    /* propiedad no aplicable a este nodo */
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const BLEND_MODES: Record<string, BlendMode> = {
  multiply: 'MULTIPLY',
  screen: 'SCREEN',
  overlay: 'OVERLAY',
  darken: 'DARKEN',
  lighten: 'LIGHTEN',
  'color-dodge': 'COLOR_DODGE',
  'color-burn': 'COLOR_BURN',
  'hard-light': 'HARD_LIGHT',
  'soft-light': 'SOFT_LIGHT',
  difference: 'DIFFERENCE',
  exclusion: 'EXCLUSION',
  hue: 'HUE',
  saturation: 'SATURATION',
  color: 'COLOR',
  luminosity: 'LUMINOSITY',
};

function toBlendMode(value: string): BlendMode {
  return BLEND_MODES[value] ?? 'NORMAL';
}
