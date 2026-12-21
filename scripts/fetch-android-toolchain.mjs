#!/usr/bin/env node
// Development-only helper: downloads JDK 21 and Android build tools/platform from official sources.
// The built Orbita app and server do NOT need these tools or any internet access at runtime.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tools = path.join(root, '.android-tools');
const dl = path.join(tools, 'downloads');
fs.mkdirSync(dl, { recursive: true });

const files = [
  {
    name: 'jdk21.zip', dir: 'jdk21',
    url: 'https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jdk_x64_windows_hotspot_21.0.13.1_2.zip',
    sha256: 'bbebea1469996b276683c9299c227b294f85c847039c82633218186a4ad4fbf2', size: 205447663,
  },
  {
    name: 'build-tools_r35_windows.zip', dir: 'build-tools',
    url: 'https://dl.google.com/android/repository/build-tools_r35_windows.zip',
    sha1: 'af059bb67cf7786f45ee0db85e2d24985df1b4b6', size: 59878107,
  },
  {
    name: 'platform-35_r02.zip', dir: 'platform-35',
    url: 'https://dl.google.com/android/repository/platform-35_r02.zip',
    sha1: '0bb560a90a7a2cbd0dd8348224d518b638fe7949', size: 64273788,
  },
];

async function download(f) {
  const out = path.join(dl, f.name);
  if (fs.existsSync(out) && fs.statSync(out).size === f.size) { console.log('cached', f.name); return; }
  console.log(`download ${f.name} (${Math.round(f.size / 1048576)} MB)…`);
  const t0 = Date.now();
  let last = 0; let received = 0;
  const r = await fetch(f.url, { redirect: 'follow', signal: AbortSignal.timeout(20 * 60 * 1000) });
  if (!r.ok) throw new Error(`${f.url}: HTTP ${r.status}`);
  const hash = crypto.createHash(f.sha1 ? 'sha1' : 'sha256');
  const outStream = fs.createWriteStream(out);
  async function* progress(src) { for await (const chunk of src) { hash.update(chunk); received += chunk.length; const now = Date.now(); if (now - last > 8000) { last = now; console.log(`  ${f.name}: ${Math.round(received / 1048576)} MB / ${Math.round(f.size / 1048576)} MB, ${Math.round((now - t0) / 1000)} s`); } yield chunk; } }
  await pipeline(Readable.fromWeb(r.body), progress, outStream);
  const digest = hash.digest('hex'); const expected = f.sha1 || f.sha256;
  if (digest !== expected) throw new Error(`${f.name}: checksum mismatch ${digest} != ${expected}`);
  if (fs.statSync(out).size !== f.size) throw new Error(`${f.name}: size mismatch`);
  console.log('saved', f.name, `${Math.round((Date.now() - t0) / 1000)} s`);
}

for (const f of files) await download(f);
console.log('All toolchain archives downloaded to', dl);
