# Web to Layers: HTML to Figma as editable layers

![Web to Layers turns a web page into Figma fills, components, text and vector layers](store/social-preview-1280x640.png)

[Website](https://webtolayers.com/) | [Download](https://github.com/CJTM23/web-to-layers/releases/latest) | [HTML to Figma guide](https://webtolayers.com/html-to-figma/) | [Error codes](docs/error-codes.md) | [Español](README.es.md)

Web to Layers is a free, open source Chrome extension and Figma plugin that
convert any web page into editable Figma layers. The extension reads the page as
the browser painted it. The plugin rebuilds it with auto layout, live text,
components, vectors and local styles.

- **Import a website into Figma** from any page you can open in Chrome,
  including pages behind your sign-in.
- **Convert a local HTML file**, or a page that Claude or ChatGPT wrote.
- **Capture several breakpoints at once**, in light and in dark.
- **Give Claude or Codex a URL and get a Figma link back** with the
  [Web to Layers skill](plugins/web-to-layers/README.md).
- **Keep the page to yourself.** There is no account, no analytics and no server
  of ours. The page goes from your computer to your own Figma.

| Capture in Chrome | Import in Figma |
|---|---|
| ![The Web to Layers Chrome extension after capturing a web page](store/store-screenshot-1-chrome.png) | ![The captured web page as editable layers with auto layout in Figma](store/store-screenshot-2-figma.png) |

## How it works

```
   Chrome                                            Figma
┌────────────┐        .h2f.json file        ┌────────────────┐
│  capture   │ ──────────────────────────►  │    rebuild     │
│            │      or pasted JSON          │                │
└────────────┘                              └────────────────┘
```

Everything happens on your machine. You carry the capture from Chrome to Figma
yourself, by clipboard or as a file, and the plugin declares no network access
at all. The skill is the exception: when you ask for the page in Figma, your
agent uploads the capture to a file in your own Figma account.

---

## Install

Download both zips from the [latest release](https://github.com/CJTM23/web-to-layers/releases/latest) and unzip them. The Chrome Web
Store and Figma Community versions are on their way.

**Chrome extension.** Open `chrome://extensions`, turn on *Developer mode*,
choose *Load unpacked* and pick the `web-to-layers-chrome` folder.

**Figma plugin.** In the Figma desktop app, go to *Plugins → Development →
Import plugin from manifest…* and pick `manifest.json` inside the
`web-to-layers-figma` folder.

**Claude Code.** Run this once, then ask for a page in Figma:

```
/plugin install web-to-layers --marketplace cjtm23/web-to-layers
```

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

[releases]: https://github.com/CJTM23/web-to-layers/releases/latest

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
   *Capture options*.
3. Under **Widths and themes** you can add widths — 1440, 768, 480, or your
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

## What HTML and CSS become in Figma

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
`HTML/Text/Inter 16/24 Regular`. The count is done over the captured page, not
over the created layers, so that what lives inside a component counts too.

---

## Known limits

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

## Common questions

### How do I convert HTML to Figma?

Open the page in Chrome, click Web to Layers and choose **Capture page**. Then
run the plugin in Figma, paste the capture and press **Import**.

### Can I import a website into Figma if it needs a sign-in?

Yes. The extension runs in your own Chrome, so it captures the page as you see
it. The Claude skill uses a clean browser and cannot see those pages.

### Can I convert a local HTML file to Figma?

Yes. Turn on *Allow access to file URLs* in the extension details, open the file
in Chrome and capture it.

### Does it keep auto layout?

Yes. Flexbox carries over with its direction, gap, padding, alignment and wrap.
Other blocks, CSS Grid included, get auto layout worked out from their
positions.

### Is it free?

Yes. It is open source under the GPL 3.0, with no paid plan and no account.

### Does it turn Figma designs into code?

No. It goes one way, from the web into Figma.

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
