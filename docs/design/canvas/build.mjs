// Inlines the canvas sources into one self-contained file: node docs/design/canvas/build.mjs [out.html]
// Also checks (1) no colour values outside tokens.css, (2) every customer-app route has a screen.
import { readFileSync, writeFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(here, p), 'utf8');
const screens = readdirSync(join(here, 'screens/customer')).filter((f) => f.endsWith('.js')).sort().map((f) => 'screens/customer/' + f);

const problems = [];
for (const f of ['src/phone.css', 'src/icons.js', 'src/kit.js', 'src/data.js', ...screens]) {
  read(f).split('\n').forEach((line, i) => { if (/(#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?\b(?![-\w])|rgba?\(\d)/.test(line)) problems.push(`colour outside tokens.css: ${f}:${i + 1}`); });
}

const appDir = join(here, '../../../../FlashFitsv2/app');
if (existsSync(appDir)) {
  const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
  const routes = walk(appDir).filter((p) => p.endsWith('.tsx') && !p.endsWith('_layout.tsx')).map((p) => 'app/' + relative(appDir, p));
  const covered = screens.map(read).join('\n');
  const SKIP = ['app/index.tsx', 'app/(app)/wishlist.tsx']; // redirect and one-line re-export
  for (const r of routes) if (!SKIP.includes(r) && !covered.includes(`'${r}'`)) problems.push(`app route with no canvas screen: ${r}`);
} else console.warn('FlashFitsv2 not found next to this repo: route coverage not checked.');

const img = (f) => `data:image/${f.endsWith('.png') ? 'png' : 'jpeg'};base64,` + readFileSync(join(here, 'assets', f)).toString('base64');
const assets = Object.fromEntries(readdirSync(join(here, 'assets')).map((f) => [f.replace(/\.\w+$/, ''), img(f)]));
const css = ['src/tokens.css', 'src/phone.css', 'src/workspace.css'].map(read).join('\n');
const js = [`FF.assets=${JSON.stringify(assets)};`, ...['src/icons.js', 'src/data.js', 'src/kit.js', 'src/runtime.js', ...screens].map((p) => `/* ---- ${p} ---- */\n${read(p)}`)]
  .map((s) => s.replace(/<\/script/gi, '<\\/script')).join('\n</script>\n<script>\n');
const out = read('template.html').replace('/*@@CSS@@*/', () => css).replace('/*@@JS@@*/', () => js);
const dest = process.argv[2] || join(here, '..', 'flashfits-design-canvas.html');
writeFileSync(dest, out);
console.log(`wrote ${dest} (${(out.length / 1024).toFixed(0)} KB)`);
if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1; }
