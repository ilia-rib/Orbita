#!/usr/bin/env node
// Creates a portable Windows distribution folder with a bundled node.exe.
// Outside Windows set ORBITA_WINDOWS_NODE to a node.exe from nodejs.org.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const dest = path.join(root, 'dist', 'Orbita-Windows');
const windowsNode = process.env.ORBITA_WINDOWS_NODE || (process.platform === 'win32' ? process.execPath : null);
if (!windowsNode) throw new Error('Укажите путь к node.exe для Windows в переменной ORBITA_WINDOWS_NODE.');
fs.rmSync(dest, { recursive: true, force: true });
fs.mkdirSync(dest, { recursive: true });
for (const dir of ['src', 'public', 'docs']) fs.cpSync(path.join(root, dir), path.join(dest, dir), { recursive: true });
for (const file of ['server.mjs', 'README.md', 'LICENSE']) if (fs.existsSync(path.join(root, file))) fs.copyFileSync(path.join(root, file), path.join(dest, file));
// Bundle mobile clients for copying to a phone over USB right from the Windows distribution.
const mobile = path.join(dest, 'mobile'); fs.mkdirSync(mobile, { recursive: true });
for (const file of ['Orbita-Android.apk', 'Orbita-Android.html']) if (fs.existsSync(path.join(root, 'dist', file))) fs.copyFileSync(path.join(root, 'dist', file), path.join(mobile, file));
fs.copyFileSync(windowsNode, path.join(dest, 'node.exe'));
fs.mkdirSync(path.join(dest, 'scripts'));
for (const name of ['update.mjs', 'windows-sessions.ps1']) fs.copyFileSync(path.join(root, 'scripts', name), path.join(dest, 'scripts', name));
const launcher = [
  '@echo off',
  'chcp 65001 >nul',
  'title Орбита — локальный сервер',
  'cd /d "%~dp0"',
  'if not exist "node.exe" (echo Не найден node.exe рядом с ярлыком. & pause & exit /b 1)',
  'echo.',
  'echo  ЗАПУСК ОРБИТЫ — ЛОКАЛЬНЫЙ СЕРВЕР БЕЗ ИНТЕРНЕТА',
  'echo  Не закрывайте это окно, пока сотрудники работают с системой.',
  'echo  Первый запуск может занять несколько секунд.',
  'echo.',
  '"%~dp0node.exe" "%~dp0server.mjs" --port 4380 --host 0.0.0.0 --open',
  'echo.',
  'echo Сервер остановлен. Нажмите любую клавишу, чтобы закрыть окно.',
  'pause >nul',
].join('\r\n');
fs.writeFileSync(path.join(dest, 'Орбита.bat'), launcher, 'utf8');
const updater = [
  '@echo off',
  'chcp 65001 >nul',
  'title Орбита — обновление',
  '"%~dp0node.exe" "%~dp0scripts\\update.mjs" "%~1"',
  'echo.',
  'pause',
].join('\r\n');
// Второе имя — на случай, если распаковщик испортит русское.
for (const name of ['Обновить.bat', 'update.bat']) fs.writeFileSync(path.join(dest, name), updater, 'utf8');
fs.mkdirSync(path.join(dest, 'data'), { recursive: true });
fs.writeFileSync(path.join(dest, 'data', 'README.txt'), 'Здесь будет создана база orbita.db при первом запуске.\r\nДля переноса базы скопируйте orbita.db сюда с другого компьютера при остановленном сервере.\r\nВместе с ней переносите файл secret.key и папку tls: без них не проверить коды двухфакторной защиты и придётся заново устанавливать сертификат на рабочих местах.\r\nФайл tls\\ca.key никому не передавайте.\r\n', 'utf8');
console.log(`Windows package created: ${dest}`);
console.log('Node executable bundled:', windowsNode);
