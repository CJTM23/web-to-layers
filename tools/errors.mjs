/** Escribe docs/error-codes.md desde el catalogo, para que la tabla no se quede atras.  npm run errors */
import { build } from 'esbuild';
import { writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { outputFiles } = await build({ entryPoints: [resolve(root, 'packages/ir/src/errors.ts')], bundle: true, write: false, format: 'esm' });
const { MESSAGES } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(MESSAGES));
} else {
  const stages = { 1: 'Reaching the page', 2: 'Capturing', 3: 'Handing it over', 4: 'Reading the capture', 5: 'Building in Figma', 9: 'Anything else' };
  const table = Object.entries(stages).map(([digit, name]) => {
    const rows = Object.entries(MESSAGES).filter(([code]) => code[1] === digit);
    return `## ${digit}00: ${name}\n\n| Code | What the person sees | What to do |\n|---|---|---|\n${rows.map(([code, m]) => `| \`${code}\` | ${m.title.replace('{n} ', '')} | ${m.help} |`).join('\n')}\n`;
  });
  await writeFile(resolve(root, 'docs/error-codes.md'), `# Message codes

Generated from \`packages/ir/src/errors.ts\` with \`npm run errors\`. Edit the catalog, not this file.

A code is a letter and three digits. The letter is the severity and the first digit is the stage.

| Letter | Meaning | Where it shows |
|---|---|---|
| \`E\` | Error. There is no result. | One notice under the buttons, with the way out. |
| \`W\` | Warning. There is a result, and something is missing. | Grouped by cause under the result. |
| \`N\` | Note. Nothing was lost. | Last in the same list. |

Only one notice shows at a time. An error replaces a warning and a warning replaces a note, never the other way round. Numbers are not reused.

${table.join('\n')}`);
  console.log('  docs/error-codes.md');
}
