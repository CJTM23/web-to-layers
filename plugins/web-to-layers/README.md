# Web to Layers

Ask your agent for a web page in Figma and get layers you can edit, not a screenshot.

The plugin adds one skill. It opens a page or a local HTML file in a headless browser and reads the page as the browser painted it. With a Figma connector, it creates a file in your account and gives you the link. Without one, it gives you a `.h2f.json` capture to drop on the free Web to Layers plugin. Both ways you get auto layout, live text, vectors, components and local styles.

## Install

```
/plugin install web-to-layers --marketplace cjtm23/web-to-layers
```

## Try it

- Put https://example.com in a new Figma file.
- Capture https://example.com for Figma at 1440 and 480.
- Turn `landing.html` into Figma layers, light and dark.
- Build a pricing page that imports cleanly into Figma.

## What you need

- Node 18 or later, and Playwright with Chromium. If Playwright is missing, the skill tells you before installing it.
- On macOS, an agent that runs commands in a sandbox, such as Codex, cannot start Chrome inside it. The skill says so and suggests the Web to Layers extension instead.
- To get the Figma file directly, the official Figma connector. To import by hand, the Web to Layers plugin for Figma. Install steps are in the [main repository](https://github.com/cjtm23/web-to-layers).

## What it runs, and what it connects to

- `scripts/capture.mjs` starts a local headless Chromium, loads the page you name and downloads the images that page uses. The capture runs in an isolated world, so the scripts of the page cannot reach it.
- It writes the capture file, and a PNG preview if asked, where you tell it to.
- When you ask for the page in Figma and the Figma connector is on, it uploads the capture to a file in your own Figma account. Otherwise the capture stays where you asked for it.
- It has no account, no analytics and no server of its own.
- It cannot use your signed-in sessions. For a page behind a login, use the Web to Layers extension in your own Chrome.

Not affiliated with or endorsed by Figma. Licensed under GPL-3.0-or-later.
