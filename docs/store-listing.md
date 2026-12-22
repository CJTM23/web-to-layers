# Store listings

What to paste into each store, field by field. Keep this file the same as what
is submitted: reviewers compare the listing, the privacy answers, the privacy
policy and the code, and any mismatch is a reason to reject.

`npm run stores` builds `release/`, with the zips to upload and the images.

---

## Chrome Web Store

Dashboard: <https://chrome.google.com/webstore/devconsole>

**Package**: `web-to-layers-extension.zip`. The name and the short description
come from its manifest.

### Store listing

**Description**

```
Web to Layers turns any web page into editable Figma layers. The extension captures the page you are looking at, and the free Web to Layers plugin rebuilds it in Figma with auto layout, live text, components, vectors and styles.

HOW IT WORKS
1. Open a page and click Capture page, or Pick element for a single piece.
2. The capture goes to your clipboard. Large pages can be saved as a file.
3. In Figma, open the Web to Layers plugin, paste the capture and press Import.

WHAT IT KEEPS
• Flexbox becomes auto layout, with its direction, gap, padding and alignment.
• Paragraphs stay as live text, with their bold, italics and links.
• Repeated cards and rows become a component with instances.
• Repeated colors and type become local styles.
• SVG artwork arrives as editable vectors.
• Gradients, shadows, borders, corners and images carry over.

BREAKPOINTS AND THEMES
Choose several widths, and light or dark. Each combination arrives in Figma as its own board. Chrome shows a "debugging this browser" bar while the extension changes the width or the theme, and the bar goes away when the capture ends.

WHAT IT CANNOT KEEP
A capture holds one moment of the page, so hover states, closed menus and hidden tabs are not in it. Skew and 3D transforms do not carry over. CSS Grid is worked out from positions.

YOUR DATA
Web to Layers reads the text, images and styles of a page only when you ask for a capture. The capture stays on your computer, and you carry it to Figma yourself. There is no server, no account and no analytics. Password fields are hidden, and so are card details when the page marks those fields. Check a capture before you share it.

Free and open source under the GPL 3.0. Not affiliated with Figma or Google.
https://webtolayers.com/
```

**Category**: Developer Tools
**Language**: English
**Store icon**: `chrome/icon-128.png`
**Screenshots**: the three files in `chrome/`, in order
**Small promo tile**: `chrome/promo-tile-440x280.png`
**Official URL**: `webtolayers.com`, once it is verified in Search Console
**Homepage URL**: `https://webtolayers.com/`
**Support URL**: `https://github.com/CJTM23/web-to-layers/issues`

### Privacy

**Single purpose**

```
Web to Layers has one purpose: to capture the web page the user is viewing, when the user asks for it, and turn it into a design file that can be rebuilt as editable layers in Figma.
```

**activeTab**

```
Gives access to the tab the user is on when they click the toolbar icon and choose Capture page or Pick element, or press the keyboard shortcut. The extension reads a page only after that action.
```

**scripting**

```
Runs the capture code, which is bundled in the package, inside the tab the user asked to capture. Computed styles, element positions and text measurements only exist in the page. It also runs in the frames of that tab, because editors and embeds are often rendered inside an iframe.
```

**storage**

```
Keeps the user's last capture and their capture settings in chrome.storage.local, so the popup can show them again after it is closed. Nothing is stored remotely.
```

**downloads**

```
Used only by the "Save as a file" button, to write the capture as a .h2f.json file that the user drops on the Figma plugin.
```

**clipboardWrite**

```
Writes the capture to the clipboard when it finishes, which is how the user takes it to Figma. The extension never reads the clipboard and does not request clipboardRead.
```

**unlimitedStorage**

```
A capture of a page with embedded images can take tens of megabytes, more than the default storage quota. The extension keeps only the last capture and the user's settings, on the user's own disk.
```

**debugger**

```
Used only when the user selects more than one width, or a light or dark theme, under "Widths and themes". Media queries answer to the real viewport and prefers-color-scheme is set by the operating system, so a page script cannot change them. The extension calls Emulation.setDeviceMetricsOverride and Emulation.setEmulatedMedia on the tab being captured, and detaches when the capture ends, also if it fails. It does not read network traffic, cookies, storage or console output. With the default settings the debugger is never attached.
```

**Host permissions**

```
The user can choose any page to capture, so the sites cannot be listed in advance. The permission also lets the service worker download the images of the captured page, which CORS blocks from the page itself. There are no content scripts that run on their own. Nothing runs until the user starts a capture.
```

**Remote code**: No, I am not using remote code.

**Data usage**: tick **Website content** and leave the rest unticked. Chrome
counts data that is only handled on the user's device, so this box cannot stay
empty. Then certify the three statements.

**Privacy policy URL**: `https://webtolayers.com/privacy/`

### Test instructions

```
No account is needed.
1. Open https://webtolayers.com/ and click the Web to Layers icon.
2. Press Capture page. The popup shows the number of layers and "Copied to your clipboard".
3. To see the debugger permission in use, select Tablet and Mobile under "Widths and themes" and capture again. Chrome shows its debugging bar only during that capture.
4. To see the result, paste the capture into the Web to Layers plugin for Figma, available at https://webtolayers.com/figma-plugin/
```

---

## Microsoft Edge Add-ons

Dashboard: <https://partner.microsoft.com/dashboard/microsoftedge/>

**Package**: the same `web-to-layers-extension.zip`.

- **Availability**: public, all markets.
- **Category**: Developer tools.
- **Website**: `https://webtolayers.com/`
- **Support contact**: `https://github.com/CJTM23/web-to-layers/issues`
- **Privacy**: the same answers as in the Chrome Web Store.
- **Privacy policy URL**: `https://webtolayers.com/privacy/`
- **Logo**: `edge/logo-300.png`
- **Screenshots and small tile**: the ones in `chrome/`.
- **Description**: the one for Chrome.
- **Search terms**, up to 7 and 21 words in total:

```
html to figma
web to figma
website to figma
figma layers
auto layout
capture web page
design tools
```

- **Notes for certification**: the Chrome test instructions.

---

## Figma Community

Publish from the Figma **desktop app**: Plugins, Development, Manage plugins,
Web to Layers, Publish. Import the plugin first from
`packages/figma-plugin/manifest.json`.

Figma assigned the plugin ID `1717348535033952819`. It is in
`packages/figma-plugin/manifest.json`, and updates are published under it, so it
must not change.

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
Web to Layers rebuilds a web page as an editable Figma design, with auto layout, live text, components, vectors and styles.

HOW TO USE IT
1. Capture a page with the free Web to Layers extension for Chrome, or with the Web to Layers skill for Claude Code and Codex. Both are at https://webtolayers.com/get-started/
2. Run this plugin, then paste the capture or drop the .h2f.json file on it.
3. Press Import.

You can try it without the extension: the plugin has a sample inside.

WHAT YOU GET
• Flexbox as auto layout, with its direction, gap, padding and alignment.
• Live text that keeps its bold, italics and links.
• Components and instances for repeated cards and rows.
• Local styles for repeated colors and type.
• Editable vectors, gradients, shadows, borders and images.
• A board for each width and theme you captured.

WHAT IT CANNOT KEEP
Hover states, closed menus, skew and 3D transforms are not in a capture. CSS Grid is worked out from positions. If Figma does not have a font, the plugin uses the closest match and tells you.

PRIVACY
The plugin has no network access. It reads the capture you give it and creates layers in your file.

Free and open source under the GPL 3.0. Not affiliated with Figma.
```

**Category**: Design tools, Import and export
**Icon**: `figma/icon-128.png`
**Thumbnail**: `figma/thumbnail-1920x1080.png`
**Playground file**: <https://www.figma.com/design/gDVKnIMQUBxpBqCy1f719c>
**Carousel**: the eight files in `figma/carousel/`, in order
**Support contact**: `https://github.com/CJTM23/web-to-layers/issues`
**Network access**: none, read from the manifest

**Security disclosure**, optional: the plugin has no backend, makes no network
requests, stores nothing outside Figma and collects no user data.

---

## Before you submit

- [ ] `npm test` passes, then `npm run stores`.
- [ ] `https://webtolayers.com/privacy/` shows the same date as `PRIVACY.md`.
- [ ] A real capture imports in Figma with this exact version.
- [ ] Two-step verification is on in the Google, Microsoft and Figma accounts.
