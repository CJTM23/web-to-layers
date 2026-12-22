# Web to Layers

**[webtolayers.com](https://webtolayers.com/)** · *[Léeme en español](README.es.md)*

A Chrome extension and a Figma plugin that turn an already-rendered web page
into an **editable design**: frames with auto layout, text with its formatting
ranges, gradients, shadows, components with instances, and local styles.

Not a screenshot, and not a pile of rectangles: the DOM is read exactly as the
browser is painting it and translated into native Figma primitives.

```
   Chrome                                            Figma
┌────────────┐        .h2f.json file        ┌────────────────┐
│  capture   │ ──────────────────────────►  │    rebuild     │
│            │      or pasted JSON          │                │
└────────────┘                              └────────────────┘
```

Everything happens on your machine, and the handoff between the two halves is
yours to make: you copy the capture, or you save it and drag the file across.
There is no server anywhere in the loop — the plugin declares no network access
at all and could not phone home if it wanted to.

---

## Install

**Figma plugin** — install *Web to Layers* from the Figma Community.

**Chrome extension** — install *Web to Layers* from the Chrome Web Store.

<sub>Both are pending review. Until then, see [from source](#from-source) below.</sub>

Installing either of those is all an ordinary user ever does — the store versions
ship already built. Everything below about `npm` is for working on the code, or
for using Web to Layers before the stores approve it.

### Without installing the extension

The capture script runs perfectly well on its own, so you can try the whole
thing with only the Figma plugin:

1. Download `content.js` from the [latest release][releases].
2. Open the page you want, open DevTools, and paste the file's contents into the
   Console.
3. Run:
   ```js
   const doc = await window.__H2F__.capture('page');
   copy(JSON.stringify(doc));
   ```
4. Paste it into the plugin.

The one thing you give up is cross-origin images: without the extension's
service worker there is no way around CORS, so images from other domains fall
back to a canvas redraw and are dropped if the canvas ends up tainted. They are
listed in the warnings either way.

You can also just drag `examples/demo-capture.h2f.json` onto the plugin window —
it is a real capture of `examples/demo.html`.

[releases]: https://github.com/cjtm23/web-to-layers/releases

### From source

```bash
npm install
```

That builds both halves as well — `dist/` is generated, never committed, so
nothing is importable until you have run it. If Figma or Chrome complains that
`dist/code.js` or the folder does not exist, that is what it is telling you;
`npm run build` rebuilds at any time.

**Chrome extension** — `chrome://extensions` → enable *Developer mode* → *Load
unpacked* → pick the **`packages/extension/dist`** folder. Not
`packages/extension`: Chrome loads a folder, and the one it needs is the built
one.

**Figma plugin** — in the desktop app: *Plugins → Development → Import plugin
from manifest…* → pick the **file** `packages/figma-plugin/manifest.json`.

---

## Use

1. Open the page you want and click the extension icon.
2. **Capture page** (the whole document) or **Pick element** (highlights as you
   hover; `↑`/`↓` walk up and down the tree before you confirm). Both reach
   inside `<iframe>`s, including cross-origin ones — the picker runs in every
   frame, so you can grab an element that lives inside an embedded editor.

   Before measuring anything, the extension **scrolls the page to the end** so
   lazy images and scroll-triggered sections actually render, **freezes
   animations** so nothing is caught mid-fade, waits for images and fonts to be
   ready, and puts your scroll position back. Both can be turned off in
   *Options*.
3. Under **Viewports & themes** you can add widths — 1440, 768, 480, or your
   own — and ask for **Light** and **Dark**. Each combination is a separate
   pass, and they arrive as one grid: a column per width, a row per theme.

   Neither can be faked from the page — media queries answer to the real
   viewport and `prefers-color-scheme` comes from your OS — so the extension
   attaches Chrome's debugger to that one tab while it captures, which is why
   Chrome shows a "debugging this browser" bar. It detaches as soon as it is
   done. With the defaults (this window, browser theme) it never attaches.
   If it cannot attach — DevTools open on that tab — widths still work by
   resizing the window, and the capture says the themes were skipped.
4. The capture goes **straight to your clipboard**, and the popup comes back to
   tell you so. If you used the picker, the popup closed when you clicked the
   page — Chrome reopens it once the capture is done.

   For a full page, prefer **Save as a file** and drag the resulting
   `.h2f.json` onto the plugin window: a capture with embedded images runs to
   several megabytes, and a textarea that size gets slow.
5. In Figma, paste it into the plugin, review the options and press **Import**.

`Alt+Shift+F` captures the page and `Alt+Shift+D` starts the picker, both
without opening the popup. You can rebind them in
`chrome://extensions/shortcuts`; the popup shows whatever you have set.

---

## What survives the trip

| | |
|---|---|
| **Layout** | Flexbox → auto layout (direction, `gap`, `justify`/`align`, `wrap`). Ordinary blocks → auto layout inferred from geometry: identical gaps give an exact result, and when they differ slightly the median is used, because a container that is editable and 3 px off beats one that is pixel-perfect and falls apart the moment you edit it. `position:absolute` → absolute position with constraints derived from `top/right/bottom/left`. |
| **Text** | One node per paragraph, with formatting ranges for `<strong>`, `<em>`, `<a>`… Family, weight, italic, size, line height, `letter-spacing`, `text-transform`, underline, `line-clamp` and links. |
| **Fill** | Colors (including `oklch`, `color-mix` and the rest, resolved by the browser itself), linear, radial and conic gradients, multiple `background-image` layers, base64-embedded images. |
| **Border** | Per-side width (`border-bottom` alone works), color, `dashed`/`dotted`, per-corner radii with the proportional reduction CSS applies. |
| **Effects** | `box-shadow` (multiple, `inset` included), `filter: blur()` and `backdrop-filter: blur()`. |
| **Graphics** | Inline `<svg>` and `<img src="*.svg">` as editable vectors; `<img>`, `<canvas>` and `<video>` posters as images. **WebP and AVIF are re-encoded to PNG** on capture, because `figma.createImage` only accepts PNG, JPEG and GIF. An SVG used as a `background-image` is **rasterized**, because Figma does not allow vectors inside a fill. |
| **Other** | Rotation (`transform`), opacity, `mix-blend-mode`, `overflow` clipping, list markers, `::before` / `::after` with content or paint. |

### Automatic components

The plugin looks for repeated subtrees — cards, rows, menu items — and creates a
component with its instances. The comparison deliberately ignores **content**
(the specific text and images) and **inner size**: three cards with labels of
different widths are still the same card. Each instance then gets its own text
and images back as overrides.

### Local styles

Colors and type combinations that repeat often enough (3 uses by default) become
paint and text styles, named like `HTML/Color/0D99FF` and
`HTML/Texto/Inter 16/24 Regular`. The count is done over the captured page, not
over the created layers, so that what lives inside a component counts too.

---

## Where the limits are

Things that **don't** translate well, and why:

- **Very irregular gaps.** If the spacing between siblings differs by more than
  three times the tolerance, there is no honest auto layout to be had and it
  falls back to absolute positioning. Raise *Alignment tolerance* in the
  extension's options if you prefer approximate auto layout to exact positions.
- **CSS Grid** has no direct equivalent; it is inferred geometrically like any
  other block.
- **Different border colors per side**: Figma allows one stroke color per node.
  The color of the thickest side wins.
- **`skew` and 3D transforms** don't exist in Figma: position is preserved and
  it is reported in the warnings.
- **Cross-origin images without CORS**: retried from the service worker and, as
  a last resort, by drawing them to a canvas. If the canvas ends up tainted the
  image is dropped and shows up in the warnings.
- **Frames that never answer**: `<iframe>` content is captured by injecting into
  the frame itself, which works across origins — but a sandboxed frame, or one
  still loading after 2.5 seconds, is left as an empty box and reported.
- **Fonts**: if the family doesn't exist in Figma it is replaced with the
  closest match (or the fallback), and every substitution is listed at the end.
- **Virtualized lists** (YouTube comments, `react-window` tables): the DOM only
  ever holds the visible slice, so no amount of scrolling makes all the rows
  exist at once. You get whatever was rendered as it went past, and sometimes
  the loading skeleton.
- **Infinite scroll**: the walk stops after 60 jumps and says so. Raise the
  limit if you need more, bearing in mind that a feed never ends.
- A capturer built on `getComputedStyle` sees **one state**: the one on screen.
  Hovers, closed menus and hidden tabs don't show up.

---

## Layout of the repository

```
packages/ir/            Shared types: the contract between the two sides
packages/extension/     MV3 extension
  src/manifest.json        source manifest, copied into dist/ on build
  src/content/css.ts       computed-CSS value parsers
  src/content/layout.ts    CSS → auto layout (flex and geometric)
  src/content/text.ts      inline text grouping and its ranges
  src/content/capture.ts   the DOM walk
  src/content/picker.ts    visual element picker
packages/figma-plugin/  Plugin
  src/builder/fonts.ts       CSS → Figma font matching
  src/builder/paints.ts      colors and gradient math
  src/builder/components.ts  repetition detection
  src/builder/nodes.ts       tree creation
  src/builder/styles.ts      local styles
tools/icons/            The brand mark, drawn in code
tools/verify/           Figma stub + integration tests
docs/store-listing.md   Exact copy submitted to both stores
examples/               Demo page and its capture
```

The **IR** (`packages/ir/src/index.ts`) is the contract: the extension only
produces `IRDocument` and the plugin only consumes `IRDocument`. If a piece of
data doesn't fit there, it doesn't reach Figma. Any other producer (Playwright,
an SSR server) can feed the plugin by generating that same JSON.

---

## Development

```bash
npm run dev        # rebuild extension and plugin on save
npm run typecheck  # strict TypeScript in both packages
npm run verify     # run the real plugin against a Figma stub
npm test           # typecheck + verify
npm run assets     # regenerate the store icons in store/
npm run errors     # rebuild docs/error-codes.md from the message catalog
```

`npm run verify` loads the plugin's real bundle into a Node `vm` with a double
of the Figma API (`tools/verify/figma-stub.mjs`), sends it a genuine capture and
checks the resulting tree: components detected, per-instance text overrides,
padding, borders, rotation, styles created, and the matrix of every gradient.
It is what catches the classic Figma API failures — an unloaded font, a text
range out of bounds, auto layout applied too early — without opening the editor.

After rebuilding the extension you have to reload it in `chrome://extensions`.

### Debugging a capture without the extension

`content.js` runs on its own. In any page's console:

```js
// paste the contents of packages/extension/dist/content.js first, then:
const doc = await window.__H2F__.capture('page');
```

---

## Privacy

Everything happens locally. The extension sends nothing to any server; it asks
for `<all_urls>` only so it can download the images of the page you are
capturing. The plugin declares no network access at all — check its manifest.

Full policy: [PRIVACY.md](PRIVACY.md).

---

## Contributing

Pull requests welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). Commits need a
`Signed-off-by` line (`git commit -s`): this project uses the Developer
Certificate of Origin, so you keep the copyright in what you write.

---

## Security

Untrusted input and how it is handled: [SECURITY.md](SECURITY.md). Report
vulnerabilities privately, not as a public issue.

---

## License

[GPL-3.0-or-later](LICENSE). Copyright © 2026 Christian Torres.
