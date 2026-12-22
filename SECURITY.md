# Security Policy

## Reporting a vulnerability

Please report security issues privately through
[GitHub's private vulnerability reporting](https://github.com/cjtm23/web-to-layers/security/advisories/new)
rather than opening a public issue. You should get a first reply within a few
days.

## Threat model

Two inputs are untrusted, and it is worth being explicit about which:

**The captured page.** The extension reads the DOM of whatever page you point it
at, including hostile ones. That page controls every string, every image URL and
every inline `<svg>` that ends up in the capture. Nothing from a page is ever
executed; image downloads from the service worker are restricted to `http` and
`https`, are made without credentials, and are dropped unless the answer is an
image. The skill also keeps Chromium's sandbox on, refuses private addresses, and
prints no free text from the page beyond trimmed font names and the file name.

**The capture file.** The Figma plugin accepts a `.h2f.json` that may have been
produced by someone else and handed to you. The plugin treats every field in it
as hostile text: the UI builds its DOM with `textContent` rather than string
templates, so a crafted `source.url` or a counter that arrives as markup cannot
execute. The plugin also declares `"allowedDomains": ["none"]`, so even in the
worst case there is no network to exfiltrate anything to — `npm run build` fails
if that declaration is ever relaxed.

## Scope

In scope: the extension, the Figma plugin, the skill, and the IR contract
between them.

Out of scope: what Figma itself does with a document the plugin creates, and the
fidelity of a capture (a page that renders differently than you expected is a
bug, not a vulnerability).
