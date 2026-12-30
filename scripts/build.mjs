// Offline build: bundles src/main.ts with esbuild (no network or Vite needed).
// Usage: node scripts/build.mjs   ->  dist/index.html + dist/main.js
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, cpSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(resolve(root, 'dist'), { recursive: true });

await build({
  entryPoints: [resolve(root, 'src/main.ts')],
  bundle: true,
  format: 'esm',
  target: 'es2020',
  sourcemap: false,
  outfile: resolve(root, 'dist/main.js'),
  loader: { '.webp': 'dataurl', '.md': 'text' }, // the flag textures and the historical notes are imported
  logLevel: 'info',
});

const html = readFileSync(resolve(root, 'index.html'), 'utf8')
  .replace('/src/main.ts', './main.js')
  .replace('/src/styles.css', './styles.css');
writeFileSync(resolve(root, 'dist/index.html'), html);
copyFileSync(resolve(root, 'src/styles.css'), resolve(root, 'dist/styles.css'));
// images and sounds (menu art, recorded audio)
if (existsSync(resolve(root, 'assets'))) cpSync(resolve(root, 'assets'), resolve(root, 'dist/assets'), { recursive: true });
console.log('Built to dist/');
