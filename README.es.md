# Web to Layers: de HTML a Figma en capas editables

![Web to Layers convierte una página web en rellenos, componentes, texto y vectores de Figma](store/social-preview-1280x640.png)

[Sitio web](https://webtolayers.com/) | [Descargar](https://github.com/CJTM23/web-to-layers/releases/latest) | [Códigos de error](docs/error-codes.md) | [English](README.md)

Web to Layers es una extensión de Chrome y un plugin de Figma, gratis y de código
abierto, que convierten cualquier página web en capas editables de Figma. La
extensión lee la página tal como la pintó el navegador. El plugin la reconstruye
con auto layout, texto editable, componentes, vectores y estilos locales.

- **Importa un sitio web a Figma** desde cualquier página que puedas abrir en
  Chrome, incluidas las que piden iniciar sesión.
- **Convierte un archivo HTML local**, o una página que escribió Claude o
  ChatGPT.
- **Captura varios anchos a la vez**, en claro y en oscuro.
- **Pídele la captura a Claude Code o a Codex** con la
  [skill de Web to Layers](plugins/web-to-layers/README.md).
- **Tu página es solo tuya.** No hay cuenta, analítica ni servidor nuestro. La
  página va de tu computadora a tu propio Figma.

| Captura en Chrome | Importa en Figma |
|---|---|
| ![La extensión de Chrome Web to Layers después de capturar una página](store/store-screenshot-1-chrome.png) | ![La página capturada como capas editables con auto layout en Figma](store/store-screenshot-2-figma.png) |

## Cómo funciona

```
   Chrome                                            Figma
┌────────────┐       archivo .h2f.json       ┌────────────────┐
│  captura   │ ──────────────────────────►   │   reconstruye  │
│            │        o JSON pegado          │                │
└────────────┘                               └────────────────┘
```

Todo ocurre en tu máquina, y el traspaso entre las dos mitades lo haces tú:
copias la captura, o la guardas y arrastras el archivo. No hay ningún servidor
en medio — el plugin declara que no accede a la red, así que no podría aunque
quisiera.

---

## Instalación

Descarga los dos zips de la [última versión](https://github.com/CJTM23/web-to-layers/releases/latest) y descomprímelos. Las versiones
de la Chrome Web Store y de Figma Community están en camino.

**Extensión de Chrome.** Abre `chrome://extensions`, activa *Modo de
desarrollador*, elige *Cargar descomprimida* y selecciona la carpeta
`web-to-layers-chrome`.

**Plugin de Figma.** En la app de escritorio, ve a *Plugins → Development →
Import plugin from manifest…* y elige `manifest.json` dentro de la carpeta
`web-to-layers-figma`.

**Claude Code.** Ejecuta esto una vez y luego pide una página en Figma:

```
/plugin install web-to-layers --marketplace cjtm23/web-to-layers
```

### Sin instalar la extensión

El script de captura funciona suelto, así que puedes probarlo todo con solo el
plugin de Figma:

1. Descarga `content.js` de la [última release][releases].
2. Abre la página que quieras, abre las DevTools y pega el contenido del archivo
   en la consola.
3. Ejecuta:
   ```js
   const doc = await window.__H2F__.capture('page');
   copy(JSON.stringify(doc));
   ```
4. Pégalo en el plugin.

Lo único que pierdes son las imágenes de otro origen: sin el service worker de
la extensión no hay forma de esquivar CORS, así que se reintentan dibujándolas
en un canvas y se omiten si el canvas queda *tainted*. En cualquier caso salen
listadas en los avisos.

También puedes arrastrar `examples/demo-capture.h2f.json` a la ventana del
plugin: es una captura real de `examples/demo.html`.

[releases]: https://github.com/CJTM23/web-to-layers/releases/latest

### Desde el código

```bash
npm install
```

Eso compila también las dos mitades: `dist/` se genera, nunca se sube al repo, y
hasta que no exista no hay nada que importar. Si Figma o Chrome se quejan de que
`dist/code.js` o la carpeta no existen, eso es lo que te están diciendo;
`npm run build` la regenera cuando quieras.

**Extensión de Chrome** — `chrome://extensions` → activa *Modo de desarrollador*
→ *Cargar descomprimida* → elige la carpeta **`packages/extension/dist`**. No
`packages/extension`: Chrome carga una carpeta, y la que necesita es la
compilada.

**Plugin de Figma** — en la app de escritorio: *Plugins → Development → Import
plugin from manifest…* → elige el **archivo**
`packages/figma-plugin/manifest.json`.

---

## Uso

1. Abre la página que quieras capturar y pulsa el icono de la extensión.
2. **Capture page** (todo el documento) o **Pick element** (resalta al
   pasar el cursor; `↑`/`↓` suben o bajan por el árbol antes de confirmar). Las
   dos entran en los `<iframe>`, incluidos los de otro origen: el selector corre
   en cada marco, así que puedes agarrar un elemento que viva dentro de un
   editor incrustado.

   Antes de medir nada, la extensión **recorre la página hasta el final** para
   que se rendericen las imágenes y secciones que solo aparecen al desplazarse,
   **congela las animaciones** para no pillar un elemento a medio desvanecerse,
   espera a que imágenes y tipografías estén listas, y vuelve a dejar el scroll
   donde estaba. Ambas cosas se desactivan en *Capture options*.
3. En **Widths and themes** puedes añadir anchos — 1440, 768, 480 o el tuyo —
   y pedir **Light** y **Dark**. Cada combinación es una pasada aparte, y llegan
   como una rejilla: una columna por ancho y una fila por tema.

   Ninguna de las dos se puede fingir desde la página —las media queries
   responden al viewport real y `prefers-color-scheme` lo pone tu sistema—, así
   que la extensión engancha el depurador de Chrome a esa pestaña mientras
   captura, y por eso Chrome muestra la barra de «está depurando este
   navegador». Se suelta en cuanto termina. Con los valores por defecto (esta
   ventana, tema del navegador) no se engancha nunca. Si no puede — DevTools
   abiertas en esa pestaña — los anchos siguen saliendo redimensionando la
   ventana, y la captura avisa de que los temas se saltaron.
4. La captura pasa **directa al portapapeles**, y el popup vuelve a aparecer
   para decírtelo. Si usaste el selector, el popup se cerró al hacer clic en la
   página: Chrome lo reabre en cuanto la captura termina.

   Para una página entera, mejor **Save as a file** y arrastrar el
   `.h2f.json` a la ventana del plugin: una captura con imágenes incrustadas
   ocupa varios megas, y un textarea de ese tamaño se arrastra.
5. En Figma, pégala en el plugin, revisa las opciones y pulsa **Import**.

`Alt+Shift+F` captura la página y `Alt+Shift+D` abre el selector, las dos sin
abrir el popup. Se pueden cambiar en `chrome://extensions/shortcuts`; el popup
muestra los que tengas puestos.

---

## Qué se conserva

| | |
|---|---|
| **Layout** | Flexbox → auto-layout (dirección, `gap`, `justify`/`align`, `wrap`). Bloques normales → auto-layout inferido por geometría: separaciones idénticas dan un resultado exacto, y si difieren poco se usa la mediana, porque un contenedor editable que se descoloca 3 px es mejor que uno clavado que no reacciona al editar. `position:absolute` → posición absoluta con constraints derivadas de `top/right/bottom/left`. |
| **Texto** | Un nodo por párrafo, con rangos de formato para `<strong>`, `<em>`, `<a>`… Familia, peso, cursiva, tamaño, interlineado, `letter-spacing`, `text-transform`, subrayado, `line-clamp` y enlaces. |
| **Relleno** | Colores (incluidos `oklch`, `color-mix` y demás, resueltos por el propio navegador), degradados lineales, radiales y cónicos, capas múltiples de `background-image`, imágenes incrustadas en base64. |
| **Borde** | Grosor por lado (`border-bottom` solo funciona), color, `dashed`/`dotted`, radios por esquina con la reducción proporcional de CSS. |
| **Efectos** | `box-shadow` (varias, `inset` incluido), `filter: blur()` y `backdrop-filter: blur()`. |
| **Gráficos** | `<svg>` inline y `<img src="*.svg">` como vectores editables; `<img>`, `<canvas>` y el póster de `<video>` como imágenes. **WebP y AVIF se reconvierten a PNG** al capturar, porque `figma.createImage` solo admite PNG, JPEG y GIF. Un SVG usado como `background-image` se **rasteriza**, porque Figma no admite vectores dentro de un relleno. |
| **Otros** | Rotación (`transform`), opacidad, `mix-blend-mode`, recorte por `overflow`, marcadores de lista, `::before` / `::after` con contenido o pintura. |

### Componentes automáticos

El plugin busca subárboles repetidos —tarjetas, filas, ítems de menú— y crea un
componente con sus instancias. La comparación ignora a propósito el **contenido**
(texto e imagen concretos) y el **tamaño interno**: tres tarjetas con etiquetas
de distinto ancho siguen siendo la misma tarjeta. Cada instancia recibe después
su texto y su imagen como override.

### Estilos locales

Los colores y las combinaciones tipográficas que se repiten lo bastante (3 usos
por defecto) se convierten en estilos de pintura y de texto, con nombres del
tipo `HTML/Color/0D99FF` y `HTML/Text/Inter 16/24 Regular`. El recuento se hace
sobre la página capturada, no sobre las capas creadas, para que lo que vive
dentro de un componente cuente igual.

---

## Dónde están los límites

Cosas que **no** se traducen bien, y por qué:

- **Gaps muy irregulares.** Si las separaciones entre hermanos difieren más de
  tres veces la tolerancia, no hay auto-layout honesto posible y se cae a
  posicionamiento absoluto. Sube `Tolerancia de alineación` en las opciones de
  la extensión si prefieres auto-layout aproximado a posiciones exactas.
- **CSS Grid** no tiene equivalente directo; se infiere por geometría como
  cualquier otro bloque.
- **Bordes de distinto color por lado**: Figma admite un solo color de trazo por
  nodo. Se usa el del lado más grueso.
- **`skew` y transformaciones 3D** no existen en Figma: se conserva la posición
  y se avisa en el informe.
- **Imágenes de otro origen sin CORS**: se reintenta desde el service worker y,
  como último recurso, dibujándolas en un canvas. Si el canvas queda *tainted*,
  la imagen se omite y aparece en los avisos.
- **Marcos que no contestan**: el contenido de un `<iframe>` se captura
  inyectándose dentro del propio marco, lo que funciona aunque sea de otro
  origen — pero un marco en sandbox, o que siga cargando pasados 2,5 segundos,
  se queda como una caja vacía y se avisa.
- **Fuentes**: si la familia no existe en Figma se sustituye por la más parecida
  (o por la de reserva) y la sustitución se lista al terminar.
- **Listas virtualizadas** (comentarios de YouTube, tablas con `react-window`):
  el DOM solo contiene el trozo visible en cada momento, así que por mucho que
  se recorra la página nunca existen todas las filas a la vez. Se captura lo que
  haya renderizado al pasar, y a veces el esqueleto de carga.
- **Scroll infinito**: el recorrido para a los 60 saltos y lo avisa. Sube el
  límite si necesitas más, pero ten en cuenta que un feed no termina nunca.
- Un capturador basado en `getComputedStyle` ve **un solo estado**: el que está
  en pantalla. Los `:hover`, los menús cerrados y las pestañas ocultas no salen.

---

## Estructura

```
packages/ir/            Tipos compartidos: el contrato entre los dos lados
packages/extension/     Extensión MV3
  src/manifest.json        manifest de origen, se copia a dist/ al compilar
  src/content/css.ts       parsers de valores CSS calculados
  src/content/layout.ts    CSS → auto-layout (flex y por geometría)
  src/content/text.ts      agrupación de texto en línea y sus rangos
  src/content/capture.ts   recorrido del DOM
  src/content/picker.ts    selector visual de elementos
packages/figma-plugin/  Plugin
  src/builder/fonts.ts       emparejado de fuentes CSS → Figma
  src/builder/paints.ts      colores y matemática de degradados
  src/builder/components.ts  detección de repeticiones
  src/builder/nodes.ts       creación del árbol
  src/builder/styles.ts      estilos locales
tools/icons/            La marca, dibujada en código
tools/verify/           Figma simulado + pruebas de integración
docs/store-listing.md   El texto exacto que se manda a las dos tiendas
examples/               Página de demo y su captura
```

El **IR** (`packages/ir/src/index.ts`) es el contrato: la extensión solo produce
`IRDocument` y el plugin solo consume `IRDocument`. Si un dato no cabe ahí, no
llega a Figma. Cualquier otro productor (Playwright, un servidor de SSR) puede
alimentar al plugin generando ese mismo JSON.

---

## Desarrollo

```bash
npm run dev        # recompila extensión y plugin al guardar
npm run typecheck  # TypeScript estricto en ambos paquetes
npm run verify     # ejecuta el plugin real contra una API de Figma simulada
npm test           # typecheck + verify
npm run assets     # regenera los iconos de tienda en store/
```

`npm run verify` carga el bundle real del plugin en un `vm` de Node con un doble
de la API de Figma (`tools/verify/figma-stub.mjs`), le manda una captura de
verdad y comprueba el árbol resultante: componentes detectados, overrides de
texto por instancia, padding, bordes, rotación, estilos creados y la matriz de
cada degradado. Es lo que permite detectar sin abrir el editor los fallos
clásicos de la API de Figma —una fuente sin cargar, un rango de texto fuera de
límites, auto-layout aplicado antes de tiempo—.

Tras recompilar la extensión hay que recargarla en `chrome://extensions`.

### Depurar la captura sin la extensión

`content.js` funciona suelto. En la consola de cualquier página:

```js
// pega antes el contenido de packages/extension/dist/content.js, y luego:
const doc = await window.__H2F__.capture('page');
```

---

## Privacidad

Todo ocurre en local. La extensión no manda nada a ningún servidor; pide
`<all_urls>` únicamente para descargar las imágenes de la página que estás
capturando. El plugin declara que no accede a la red en absoluto: se puede
comprobar en su manifiesto.

Política completa: [PRIVACY.md](PRIVACY.md).

---

## Contribuir

Los pull requests son bienvenidos — mira [CONTRIBUTING.md](CONTRIBUTING.md). Los
commits necesitan una línea `Signed-off-by` (`git commit -s`): el proyecto usa
el Developer Certificate of Origin, así que conservas el copyright de lo que
escribas.

---

## Seguridad

Qué entradas no son de fiar y cómo se tratan: [SECURITY.md](SECURITY.md).
Reporta vulnerabilidades en privado, no como incidencia pública.

---

## Licencia

[GPL-3.0-or-later](LICENSE). Copyright © 2026 Christian Torres.
