# Web to Layers

Ask your agent for a web page in Figma and get layers you can edit, not a screenshot.

The plugin adds one skill. It opens a page or a local HTML file in a headless browser, reads the page as the browser painted it, and writes a `.h2f.json` capture. You drop that file on the free Web to Layers plugin in Figma, which rebuilds it with auto layout, live text, vectors, components and local styles.

## Install

```
/plugin install web-to-layers --marketplace cjtm23/web-to-layers
```

## Try it

- Capture https://example.com for Figma at 1440 and 480.
- Turn `landing.html` into Figma layers, light and dark.
- Build a pricing page that imports cleanly into Figma.

## What you need

- Node 18 or later, and Playwright with Chromium. If Playwright is missing, the skill tells you before installing it.
- The Web to Layers plugin for Figma. Install steps are in the [main repository](https://github.com/cjtm23/web-to-layers).

## What it runs, and what it connects to

- `scripts/capture.mjs` starts a local headless Chromium, loads the page you name and downloads the images that page uses.
- It writes the capture file, and a PNG preview if asked, where you tell it to.
- It has no account, no analytics and no server, and it sends the capture nowhere.
- It cannot use your signed-in sessions. For a page behind a login, use the Web to Layers extension in your own Chrome.

Not affiliated with or endorsed by Figma. Licensed under GPL-3.0-or-later.
