/**
 * Doble de prueba de la API de plugins de Figma.
 *
 * No dibuja nada: registra que nodos se crean, con que propiedades y en que
 * orden. Con eso se puede ejecutar el plugin real en Node y comprobar que un
 * documento capturado produce el arbol esperado, sin abrir Figma.
 *
 * Solo implementa la superficie que usa este plugin. Cuando el plugin llame a
 * algo que falte, el error dira exactamente que anadir.
 */

/** Salto de linea, como constante para no pelearse con los escapes. */
const SALTO = String.fromCharCode(10);

let counter = 0;

class Node {
  constructor(type) {
    this.id = `${type}:${++counter}`;
    this.type = type;
    this.name = type.toLowerCase();
    this.parent = null;
    this.children = [];
    this.x = 0;
    this.y = 0;
    this.width = 100;
    this.height = 100;
    this.visible = true;
    this.opacity = 1;
    this.rotation = 0;
    this.blendMode = 'NORMAL';
    this.effects = [];
    this.constraints = { horizontal: 'MIN', vertical: 'MIN' };
    this.layoutPositioning = 'AUTO';
    this.layoutSizingHorizontal = 'FIXED';
    this.layoutSizingVertical = 'FIXED';
    this.removed = false;
  }

  appendChild(node) {
    if (node === this) throw new Error('un nodo no puede contenerse a si mismo');
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1);
    node.parent = this;
    this.children.push(node);
  }

  insertChild(index, node) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1);
    node.parent = this;
    this.children.splice(index, 0, node);
  }

  resize(width, height) {
    if (!(width > 0) || !(height > 0)) throw new Error(`resize invalido: ${width}x${height}`);
    this.width = width;
    this.height = height;
  }

  rescale(factor) {
    this.width *= factor;
    this.height *= factor;
  }

  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.removed = true;
  }

  clone() {
    const copy = Object.assign(Object.create(Object.getPrototypeOf(this)), this);
    copy.id = `${this.type}:${++counter}`;
    copy.parent = null;
    copy.children = this.children.map((child) => {
      const childCopy = child.clone();
      childCopy.parent = copy;
      return childCopy;
    });
    return copy;
  }
}

class Frame extends Node {
  constructor(type = 'FRAME') {
    super(type);
    this.fills = [];
    this.strokes = [];
    this.strokeWeight = 1;
    this.strokeAlign = 'INSIDE';
    this.dashPattern = [];
    this.cornerRadius = 0;
    this.clipsContent = true;
    this.layoutMode = 'NONE';
    this.layoutWrap = 'NO_WRAP';
    this.itemSpacing = 0;
    this.counterAxisSpacing = 0;
    this.paddingTop = 0;
    this.paddingRight = 0;
    this.paddingBottom = 0;
    this.paddingLeft = 0;
    this.primaryAxisAlignItems = 'MIN';
    this.counterAxisAlignItems = 'MIN';
    this.primaryAxisSizingMode = 'AUTO';
    this.counterAxisSizingMode = 'AUTO';
  }
}

class Rectangle extends Frame {
  constructor() {
    super('RECTANGLE');
  }
  appendChild() {
    throw new Error('un rectangulo no admite hijos');
  }
}

class Component extends Frame {
  constructor() {
    super('COMPONENT');
  }
  createInstance() {
    const instance = this.clone();
    instance.type = 'INSTANCE';
    instance.mainComponent = this;
    return instance;
  }
}

class Text extends Node {
  constructor() {
    super('TEXT');
    this._characters = '';
    this.fontName = { family: 'Inter', style: 'Regular' };
    this._fontSize = 12;
    this.fills = [];
    this.textAlignHorizontal = 'LEFT';
    this.textAlignVertical = 'TOP';
    this._textAutoResize = 'NONE';
    this.paragraphSpacing = 0;
    this.letterSpacing = { unit: 'PIXELS', value: 0 };
    this.lineHeight = { unit: 'AUTO' };
    this.textCase = 'ORIGINAL';
    this.textDecoration = 'NONE';
    this.ranges = [];
    this.hyperlinks = [];
  }

  get characters() {
    return this._characters;
  }

  set characters(value) {
    if (!loadedFonts.has(fontKey(this.fontName))) {
      throw new Error(`fuente sin cargar: ${fontKey(this.fontName)}`);
    }
    this._characters = value;
    this._relayout();
  }

  get fontSize() {
    return this._fontSize;
  }

  set fontSize(value) {
    this._fontSize = value;
    this._relayout();
  }

  /** Como en Figma: el estilo pisa el tamano que tuviera el texto. */
  async setTextStyleIdAsync(id) {
    const style = textStylesById.get(id);
    this.textStyleId = id;
    if (style) this.fontSize = style.fontSize;
  }

  get textAutoResize() {
    return this._textAutoResize;
  }

  set textAutoResize(value) {
    this._textAutoResize = value;
    this._relayout();
  }

  /**
   * Metrica aproximada de texto.
   *
   * Sin esto el doble no sabe si un texto cabe o se parte, y las pruebas dan
   * por bueno cualquier ancho — que es justo como se colo el fallo de las
   * instancias reutilizando la caja del componente maestro. No pretende
   * igualar a Figma: basta con que crecer el texto crezca la caja.
   */
  _relayout() {
    const paragraphs = String(this._characters).split(SALTO);
    const lineHeight =
      this.lineHeight && this.lineHeight.unit === 'PIXELS' ? this.lineHeight.value : this.fontSize * 1.2;
    const anchoDe = (linea) => Math.max(1, linea.length * this.fontSize * 0.55);
    const natural = Math.max(...paragraphs.map(anchoDe), 1);

    if (this._textAutoResize === 'WIDTH_AND_HEIGHT') {
      this.width = natural;
      this.height = paragraphs.length * lineHeight;
      return;
    }
    if (this._textAutoResize === 'HEIGHT') {
      const lineas = paragraphs.reduce(
        (total, linea) => total + Math.max(1, Math.ceil(anchoDe(linea) / Math.max(1, this.width))),
        0,
      );
      this.height = lineas * lineHeight;
    }
  }

  resize(width, height) {
    super.resize(width, height);
    this._relayout();
  }

  /** Ancho que ocuparia el texto en una sola linea. */
  get naturalWidth() {
    return Math.max(...String(this._characters).split(SALTO).map((l) => Math.max(1, l.length * this.fontSize * 0.55)), 1);
  }

  _range(name, start, end, value) {
    if (start < 0 || end > this._characters.length || end < start) {
      throw new Error(`rango invalido ${start}-${end} sobre ${this._characters.length} caracteres`);
    }
    this.ranges.push({ name, start, end, value });
  }

  setRangeFontName(start, end, value) {
    if (!loadedFonts.has(fontKey(value))) throw new Error(`fuente sin cargar: ${fontKey(value)}`);
    this._range('fontName', start, end, value);
  }
  setRangeFontSize(s, e, v) { this._range('fontSize', s, e, v); }
  setRangeFills(s, e, v) { this._range('fills', s, e, v); }
  setRangeLetterSpacing(s, e, v) { this._range('letterSpacing', s, e, v); }
  setRangeLineHeight(s, e, v) { this._range('lineHeight', s, e, v); }
  setRangeTextCase(s, e, v) { this._range('textCase', s, e, v); }
  setRangeTextDecoration(s, e, v) { this._range('textDecoration', s, e, v); }
  setRangeHyperlink(s, e, v) { this.hyperlinks.push({ start: s, end: e, value: v }); }
}

const loadedFonts = new Set();
const textStylesById = new Map();
const fontKey = (font) => `${font.family}|${font.style}`;

// Con una serif y una monoespaciada, como el catalogo real: sin ellas no se
// puede comprobar que una Times sustituida no acabe en un palo seco.
const AVAILABLE_FONTS = ['Inter', 'Roboto', 'Arial', 'Georgia', 'Roboto Mono'].flatMap((family) =>
  ['Thin', 'Light', 'Regular', 'Medium', 'SemiBold', 'Bold', 'Black', 'Italic', 'Bold Italic'].map(
    (style) => ({ fontName: { family, style } }),
  ),
);

export function createFigmaStub({ html = '<html></html>' } = {}) {
  const page = new Frame('PAGE');
  page.name = 'Page 1';

  const record = {
    notifications: [],
    uiMessages: [],
    paintStyles: [],
    textStyles: [],
    images: [],
    page,
  };

  const figma = {
    root: { children: [page] },
    currentPage: page,
    editorType: 'figma',

    showUI() {},
    notify(message, options) {
      record.notifications.push({ message, ...options });
      return { cancel() {} };
    },
    ui: {
      onmessage: null,
      postMessage(message) {
        record.uiMessages.push(message);
      },
      resize() {},
    },
    viewport: {
      scrollAndZoomIntoView() {},
      get center() {
        return { x: 0, y: 0 };
      },
    },
    clientStorage: {
      _data: new Map(),
      async getAsync(key) {
        return this._data.get(key);
      },
      async setAsync(key, value) {
        this._data.set(key, value);
      },
    },

    createFrame: () => new Frame(),
    createRectangle: () => new Rectangle(),
    createText: () => new Text(),
    createComponent: () => new Component(),
    createComponentFromNode(node) {
      const component = new Component();
      component.name = node.name;
      component.width = node.width;
      component.height = node.height;
      component.x = node.x;
      component.y = node.y;
      for (const key of [
        'fills', 'strokes', 'strokeWeight', 'cornerRadius', 'effects', 'clipsContent',
        'layoutMode', 'itemSpacing', 'paddingTop', 'paddingRight', 'paddingBottom',
        'paddingLeft', 'primaryAxisAlignItems', 'counterAxisAlignItems',
      ]) {
        if (key in node) component[key] = node[key];
      }
      const parent = node.parent ?? page;
      const index = parent.children.indexOf(node);
      for (const child of [...node.children]) component.appendChild(child);
      node.remove();
      if (index >= 0) parent.insertChild(index, component);
      else parent.appendChild(component);
      return component;
    },
    createNodeFromSvg(svg) {
      if (typeof svg !== 'string' || !svg.includes('<svg')) throw new Error('SVG invalido');
      const frame = new Frame();
      frame.name = 'svg';
      frame.width = 24;
      frame.height = 24;
      const vector = new Node('VECTOR');
      vector.constraints = { horizontal: 'MIN', vertical: 'MIN' };
      frame.appendChild(vector);
      return frame;
    },
    createImage(bytes) {
      if (!(bytes instanceof Uint8Array) || !bytes.length) throw new Error('bytes de imagen invalidos');
      const hash = `hash${record.images.length + 1}`;
      record.images.push({ hash, bytes: bytes.length });
      return { hash };
    },
    createPaintStyle() {
      const style = { id: `S:paint${record.paintStyles.length + 1}`, name: '', paints: [] };
      record.paintStyles.push(style);
      return style;
    },
    createTextStyle() {
      const style = { id: `S:text${record.textStyles.length + 1}`, name: '' };
      record.textStyles.push(style);
      textStylesById.set(style.id, style);
      return style;
    },

    async listAvailableFontsAsync() {
      return AVAILABLE_FONTS;
    },
    async loadFontAsync(font) {
      const key = fontKey(font);
      if (!AVAILABLE_FONTS.some((entry) => fontKey(entry.fontName) === key)) {
        throw new Error(`fuente inexistente: ${key}`);
      }
      loadedFonts.add(key);
    },
    base64Decode(value) {
      return new Uint8Array(Buffer.from(value, 'base64'));
    },
  };

  return { figma, __html__: html, record };
}

export { Frame, Node, Rectangle, Text };
