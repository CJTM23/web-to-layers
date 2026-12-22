/// <reference path="./svg.d.ts" />
/**
 * Las tres maneras de empezar. La pagina de bienvenida, el plugin y la web leen
 * de aqui, para que las tres cuenten lo mismo.
 */
import ask from '../art/ask.svg';
import capture from '../art/capture.svg';
import drop from '../art/drop.svg';
import importArt from '../art/import.svg';
import open from '../art/open.svg';
import paste from '../art/paste.svg';
import pin from '../art/pin.svg';
import skill from '../art/skill.svg';

export interface Step {
  title: string;
  text: string;
  /** Algo que se copia tal cual. */
  code?: string;
  art: string;
}

export interface Route {
  id: 'claude' | 'chrome' | 'figma';
  name: string;
  title: string;
  lead: string;
  steps: Step[];
}

export const ROUTES: Route[] = [
  {
    id: 'claude',
    name: 'Claude',
    title: 'Ask Claude for the page',
    lead: 'Claude opens the page for you and hands back a file.',
    steps: [
      { title: 'Add the skill', text: 'Run this in Claude Code. You only need to do it once.', code: '/plugin install web-to-layers --marketplace cjtm23/web-to-layers', art: skill },
      { title: 'Ask for a page', text: 'Give an address or an HTML file, and say which widths you want.', code: 'Capture example.com for Figma at 1440 and 480.', art: ask },
      { title: 'Drop the file in Figma', text: 'Open the Web to Layers plugin, drop the .h2f.json file on it and press Import.', art: drop },
    ],
  },
  {
    id: 'chrome',
    name: 'Chrome',
    title: 'Capture from Chrome',
    lead: 'Works on almost any website you can open, even behind a sign-in.',
    steps: [
      { title: 'Pin the extension', text: 'Click the puzzle icon beside the address bar, then the pin next to Web to Layers.', art: pin },
      { title: 'Capture what you need', text: 'Click the icon and choose Capture page, or Pick element for a single piece. It goes to your clipboard.', art: capture },
      { title: 'Paste it in Figma', text: 'Open the Web to Layers plugin, paste the capture and press Import.', art: paste },
    ],
  },
  {
    id: 'figma',
    name: 'Figma',
    title: 'Import in Figma',
    lead: 'Turn a capture into text, components and styles you can edit.',
    steps: [
      { title: 'Open the plugin', text: 'In a design file, open the Actions menu, search for Web to Layers and run it.', art: open },
      { title: 'Bring in a capture', text: 'Paste it from the clipboard, or drop the .h2f.json file. The plugin has a sample if you want to try it first.', art: paste },
      { title: 'Edit the layers', text: 'Press Import. The text, auto layout, components and styles are yours to change.', art: importArt },
    ],
  },
];

/** Los SVG son nuestros y van dentro del paquete: no llega nada de fuera hasta aqui. */
export function artOf(source: string): SVGSVGElement {
  const parsed = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
  return document.importNode(parsed, true) as unknown as SVGSVGElement;
}
