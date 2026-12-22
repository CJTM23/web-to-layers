# Store listing copy

Everything the two submission forms ask for, written out so it can be pasted
instead of improvised at 1am. Keep this file in sync with what is actually
submitted — it is the record of what was claimed.

The icons live in `store/` and are generated with `npm run assets`. Use
`icon-extension-128.png` for the Chrome Web Store and `icon-plugin-128.png` for
Figma Community. The screenshots, the promo tile and the cover are in the same
folder.

---

## Chrome Web Store

**Item name**

```
Web to Layers — capture any page as an editable design
```

**Short description** (132 characters max — this one is 116)

```
Capture any web page and rebuild it in Figma as editable layers: auto layout, text styles, gradients and components.
```

**Category**: Developer Tools
**Language**: English
**Website**: https://webtolayers.com/

**Detailed description**

```
Web to Layers turns a rendered web page into an editable design, not a screenshot.

It reads the DOM exactly as your browser is painting it and translates it into
native design primitives: frames with auto layout, text nodes that keep their
formatting ranges, gradients, shadows, components with instances, and local
styles.

WHAT IT KEEPS

• Layout — flexbox becomes auto layout, with direction, gap, justify and align.
  Ordinary block layout is inferred from geometry. Absolutely positioned
  elements keep their position and get constraints derived from top/right/
  bottom/left.
• Text — one node per paragraph, with formatting ranges for <strong>, <em>,
  <a> and friends: family, weight, italic, size, line height, letter spacing,
  text-transform, underline and links.
• Fills — colors (including oklch and color-mix, resolved by the browser
  itself), linear, radial and conic gradients, multiple background-image
  layers, and embedded images.
• Borders — per-side width, color, dashed and dotted, per-corner radii with
  the proportional reduction CSS applies.
• Effects — box-shadow (multiple, inset included), filter: blur() and
  backdrop-filter: blur().
• Graphics — inline <svg> and SVG images as editable vectors; <img>, <canvas>
  and video posters as images.
• Repeated subtrees — cards, rows, menu items — are detected and turned into a
  component with instances, each keeping its own text and images as overrides.
• Repeated colors and type combinations become local paint and text styles.

BEFORE IT MEASURES ANYTHING

Web to Layers scrolls the page to the end so lazy images and scroll-triggered
sections actually render, freezes animations so nothing is caught mid-fade,
waits for images and fonts to be ready, and then puts your scroll position
back. Both behaviours can be turned off in Options.

Home: https://webtolayers.com/

HOW IT WORKS

This extension captures. A companion Figma plugin rebuilds. You move the
capture between them yourself: it lands on your clipboard, and you paste it
into the plugin — or save the .h2f.json file and drag it in. There is no server
and no automatic transfer of any kind.

PRIVACY

There are no servers, no analytics and no account. Nothing you capture ever
leaves your machine. Full policy:
https://github.com/cjtm23/web-to-layers/blob/main/PRIVACY.md

Free and open source (GPL-3.0):
https://github.com/cjtm23/web-to-layers
```

### Single purpose description

```
Web to Layers has one purpose: to capture the web page the user is currently
viewing and convert it into a design file that can be rebuilt as editable layers
in a design tool. Every permission it requests serves that single
capture-and-convert flow.
```

### Permission justifications

Paste each into the matching box. Reviewers compare these against the code, so
they are written to be checkable, not persuasive.

**`activeTab`**

```
The extension only reads a page when the user explicitly asks it to, by clicking
the toolbar icon and pressing "Capture page" or "Pick element", or by using the
keyboard shortcut. activeTab grants access to exactly that tab, at that moment,
which is the smallest permission that supports the feature.
```

**`scripting`**

```
Capturing requires running the capture routine inside the page, because the data
it needs — getComputedStyle results, element geometry, text range metrics — only
exists in the page's own context. The extension injects content.js into the
active tab with chrome.scripting.executeScript when the user starts a capture.

It injects into all frames of that tab, not only the top one. Modern pages
routinely render part of themselves inside an iframe — editors, previews and
embeds — and a capture that stops at the frame boundary returns an empty box
where the content should be. Each frame captures only itself and the pieces are
reassembled by the extension; nothing is sent anywhere.
```

**`storage`**

```
The extension stores two things in chrome.storage.local: the user's last capture,
so the popup can still offer it after being closed and reopened, and
the user's own capture settings. Nothing is stored remotely and no identifiers
are created.
```

**`downloads`**

```
Used only by the "Save file" button, to write the capture to a .h2f.json file
that the user then drags into the Figma plugin. It is one of the two ways a
capture reaches the design tool, the other being the clipboard, and the only one
practical for large captures.
```

**`clipboardWrite`**

```
The capture is written to the clipboard as soon as it finishes, which is how the
user gets it into the Figma plugin. This has to happen without a button press:
the element picker closes the popup when the user clicks the page, so the copy
runs when the popup reopens with the finished capture. The extension only writes
to the clipboard and never reads it; clipboardRead is not requested.
```

**`unlimitedStorage`**

```
The extension keeps the user's last capture so the popup can still offer it
after being closed and reopened. A capture of a real page with its images
embedded is routinely tens of megabytes, which exceeds the default storage
quota, and hitting that quota is precisely what breaks the feature on the pages
users care about. Nothing else is stored: one capture and the user's own
settings, locally.
```

**`debugger`**

```
Used only for the optional "Viewports & themes" feature, where the user asks for
the page captured at several widths or with a forced light/dark colour scheme.
Neither can be emulated from the page: CSS media queries respond to the real
viewport, and prefers-color-scheme is set by the operating system, so overriding
matchMedia would fool the page's JavaScript but not its CSS — which is exactly
what this extension reads. Emulation.setDeviceMetricsOverride and
Emulation.setEmulatedMedia are the only APIs that can set them, and both require
a debugger session.

The session is attached to the single tab being captured, immediately before the
capture, and detached as soon as it finishes, including on failure. No other CDP
domain is enabled: the extension does not read network traffic, cookies, storage
or console output. With the default settings — one viewport, browser theme — the
permission is never exercised.
```

**Host permissions (`<all_urls>`)**

```
The extension's function is to capture whichever page the user chooses, so the
set of sites cannot be known in advance — restricting it to a list would mean the
extension simply fails on any site not on that list.

It is also required to download the images the captured page references. Those
images must be embedded in the capture for the design to contain them, and
fetching them from the extension's service worker is what avoids the CORS
failures that occur when fetching them from the page context.

No content script runs automatically on any site. Nothing executes until the user
invokes the extension on a specific tab, and no page data is ever sent anywhere.
```

**Remote code**: No, the extension does not use remote code. All code is bundled
in the package.

### Data usage disclosures

Tick **nothing** under "What user data will you collect?", and certify all three
statements:

- Not being sold to third parties, outside of the approved use cases — **yes**
- Not being used or transferred for purposes unrelated to the item's single
  purpose — **yes**
- Not being used or transferred to determine creditworthiness or for lending
  purposes — **yes**

Privacy policy URL:

```
https://github.com/cjtm23/web-to-layers/blob/main/PRIVACY.md
```

---

## Figma Community

**Name**

```
Web to Layers
```

**Tagline**

```
Turn any web page into editable layers
```

**Description**

```
Web to Layers rebuilds a captured web page as an editable Figma design: frames
with auto layout, text nodes with their formatting ranges, gradients, shadows,
components with instances, and local color and text styles. Not a screenshot,
and not a pile of rectangles.

HOW TO USE IT

1. Install the Web to Layers extension for Chrome and capture a page or an
   element.
2. Bring the capture here: paste the copied JSON, or drag the saved .h2f.json
   file onto this window.
3. Review the import options and press Import.

You can try it before installing anything: the repository ships a sample
capture (examples/demo-capture.h2f.json) that you can drag straight into this
plugin. The repository also documents how to capture a page with no extension
at all, by pasting the capture script into your browser's console.

WHAT SURVIVES THE TRIP

• Flexbox becomes auto layout; ordinary block layout is inferred from geometry;
  absolute positioning keeps its constraints.
• Text keeps family, weight, size, line height, letter spacing, transforms,
  underlines, links, and per-range formatting.
• Colors resolved by the browser (oklch, color-mix and the rest), linear,
  radial and conic gradients, multiple background layers, embedded images.
• Per-side borders, per-corner radii, multiple shadows, blur and backdrop blur.
• Inline SVG as editable vectors.
• Repeated subtrees become a component with instances, each keeping its own
  text and images as overrides.
• Repeated colors and type pairings become local styles.

WHAT IT CANNOT DO

Honest limits, documented in full in the repository: CSS Grid has no direct
equivalent and is inferred geometrically; a node can only take one stroke color,
so per-side border colors collapse to the thickest side; skew and 3D transforms
do not exist in Figma; virtualized lists only ever contain the rows currently
rendered; and a capture is a single state — no hovers, no closed menus, no
hidden tabs.

PRIVACY

This plugin declares no network access at all — you can check it in the
manifest. It cannot make a network request of any kind. It only reads the
capture you hand it and creates layers in your file.

Free and open source (GPL-3.0): https://github.com/cjtm23/web-to-layers
```

**Tags**: `html`, `css`, `import`, `web`, `developer tools`, `auto layout`

**Website**: `https://webtolayers.com/`

**Plugin icon**: `store/icon-128.png`

**Cover image** (1920×960): not generated here on purpose — make it in Figma,
which is both the right tool and a fair demo of the output. Showing a real
captured page next to its layer tree is the most convincing thing you can put
there.

---

## Before you submit

- [ ] `npm test` passes.
- [ ] `npm run build` — confirm the console says "sin acceso a red".
- [ ] `packages/figma-plugin/manifest.json` still declares
      `"allowedDomains": ["none"]`. The build fails if it does not, but check
      anyway: it is the claim both listings make.
- [ ] Create the plugin in the Figma desktop app first, so Figma assigns the real
      numeric `id`, and commit the manifest with that id. The `"webtolayers"`
      placeholder in the repo is not a publishable id.
- [ ] Zip `packages/extension/dist` (the folder's contents, not the folder) for
      the Chrome Web Store.
- [ ] Chrome Web Store one-time developer fee ($5) paid.
- [ ] Privacy policy URL resolves over HTTPS. It currently points at PRIVACY.md
      on GitHub, which always resolves; move it to webtolayers.com only once
      that page is actually live, and update it in both listings at the same
      time.
- [ ] webtolayers.com resolves and describes the product, since both listings
      link to it.
