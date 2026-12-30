// Single-file offline build: packs dist/ (script, styles, menu art, sounds) into one HTML page that
// opens by double-clicking, with no server and no internet. Run after scripts/build.mjs.
// Usage: node scripts/build-single.mjs  ->  offline/khyber-1879.html
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
const b64 = (f) => readFileSync(f).toString('base64');

// every image and font the stylesheet uses (menu engraving, parchment, flags, period fonts) becomes a data URI
const mime = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml', woff2: 'font/woff2' };
const css = readFileSync(resolve(dist, 'styles.css'), 'utf8')
  .replace(/url\('assets\/([\w./-]+)'\)/g, (_, f) => `url('data:${mime[f.split('.').pop()]};base64,${b64(resolve(dist, 'assets', f))}')`);
if (/url\('assets\//.test(css)) throw new Error('an asset in styles.css was not inlined');
const js = readFileSync(resolve(dist, 'main.js'), 'utf8').replace(/\/\/# sourceMappingURL=.*$/m, '').replace(/<\/script/gi, '<\\/script');
// sounds as base64, turned into blob URLs before the game starts (blob URLs are same-origin, so Web Audio can use them from file://)
const audioDir = resolve(dist, 'assets/audio');
const audio = Object.fromEntries(readdirSync(audioDir).filter(f => f.endsWith('.mp3')).map(f => [f, b64(resolve(audioDir, f))]));
const boot = `globalThis.__KHYBER_AUDIO = {};
for (const [k, v] of Object.entries(${JSON.stringify(audio)})) {
  const bin = atob(v), a = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
  globalThis.__KHYBER_AUDIO[k] = URL.createObjectURL(new Blob([a], { type: 'audio/mpeg' }));
}`;

const html = readFileSync(resolve(dist, 'index.html'), 'utf8')
  .replace('<link rel="stylesheet" href="./styles.css" />', () => `<style>\n${css}\n</style>`)
  .replace('<script type="module" src="./main.js"></script>', () => `<script>\n${boot}\n</script>\n<script type="module">\n${js}\n</script>`);
if (html.includes('./main.js') || html.includes('./styles.css')) throw new Error('index.html layout changed: script or stylesheet not inlined');
mkdirSync(resolve(root, 'offline'), { recursive: true });
writeFileSync(resolve(root, 'offline/khyber-1879.html'), html);
console.log(`Built offline/khyber-1879.html (${(html.length / 1e6).toFixed(1)} MB)`);
