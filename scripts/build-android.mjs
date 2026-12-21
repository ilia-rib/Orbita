#!/usr/bin/env node
// Builds a single completely self-contained HTML file for Android (no server, no external URLs).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const pub = path.join(root, 'public');
const dist = path.join(root, 'dist');
fs.mkdirSync(dist, { recursive: true });
let html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');

const css = fs.readFileSync(path.join(pub, 'css', 'app.css'), 'utf8');
html = html.replace(/<link rel="stylesheet" href="\/css\/app\.css">/, `<style>\n${css}\n</style>`);
html = html.replace(/<link rel="icon"[^>]*>\s*/, '');
html = html.replace(/<link rel="manifest"[^>]*>\s*/, '');
html = html.replace(/<meta name="theme-color"[^>]*>/, '<meta name="theme-color" content="#11162b">\n  <meta name="orbita-mode" content="android-offline">');

const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
if (!scripts.length) throw new Error('Не найдены клиентские скрипты для встраивания');
for (const src of scripts) {
  const file = path.join(pub, src.replace(/^\//, ''));
  let code = fs.readFileSync(file, 'utf8');
  code = code.replace(/<\/script/gi, '<\\/script');
  html = html.replace(`<script src="${src}"></script>`, `<script>\n/* ${src} */\n${code}\n</script>`);
}
html = html.replace('<title>Орбита — таск-менеджер для работы</title>', '<title>Орбита — автономный таск-менеджер для Android</title>');
html = html.replace('</head>', '  <style>.file-mode-note{display:none}</style>\n</head>');
const out = path.join(dist, 'Orbita-Android.html');
fs.writeFileSync(out, html, 'utf8');
console.log(`Android single-file build: ${out} (${(Buffer.byteLength(html) / 1024).toFixed(1)} КБ)`);
console.log('Скопируйте файл на Android и откройте в Chrome. Интернет и сервер не требуются.');
