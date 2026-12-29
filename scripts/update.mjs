#!/usr/bin/env node
// Обновляет установленную «Орбиту» файлами этой, новой, папки. Папка data с базой не изменяется.
// Запуск: «Обновить.bat» из новой папки или node scripts/update.mjs <папка установленной Орбиты>
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// node.exe идёт первым: пока сервер работает, Windows не даст его заменить, и остальные файлы останутся прежними.
const ITEMS = ['node.exe', 'src', 'public', 'docs', 'mobile', 'scripts', 'server.mjs', 'README.md', 'LICENSE', 'Обновить.bat', 'update.bat', 'Орбита.bat'];
const versionOf = (dir) => { try { return fs.readFileSync(path.join(dir, 'src', 'util.mjs'), 'utf8').match(/VERSION = '([^']+)'/)[1]; } catch { return null; } };
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

async function main() {
  const version = versionOf(source);
  let input = process.argv[2] || '';
  if (!input) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    input = await rl.question(`Обновление до версии ${version}.\nПеретащите в это окно папку с установленной «Орбитой» и нажмите Enter:\n> `);
    rl.close();
  }
  input = input.trim().replace(/^"|"$/g, '');
  if (!input) throw new Error('Папка не указана.');
  const target = path.resolve(input);
  if (!fs.existsSync(path.join(target, 'server.mjs')) || !fs.existsSync(path.join(target, 'src'))) throw new Error(`В папке «${target}» нет «Орбиты». Нужна папка, в которой лежит «Орбита.bat».`);
  if (fs.realpathSync(target) === fs.realpathSync(source)) throw new Error('Это папка новой версии. Укажите папку, которой вы пользовались до обновления.');
  const old = versionOf(target);
  if (old && newer(old, version)) throw new Error(`Установлена более новая версия ${old}. Обновление не требуется.`);

  const launcher = path.join(target, 'Орбита.bat');
  const port = (fs.existsSync(launcher) && fs.readFileSync(launcher, 'utf8').match(/--port\s+(\d+)/)?.[1]) || 4380;
  let running = false; try { await fetch(`http://127.0.0.1:${port}/api/public`, { signal: AbortSignal.timeout(1500) }); running = true; } catch { /* сервер остановлен */ }
  if (running) throw new Error('«Орбита» сейчас запущена. Закройте окно сервера и повторите обновление.');

  // Сначала всё копируется рядом: если места не хватит или копирование прервётся, прежняя версия останется рабочей.
  const stage = path.join(target, '.update');
  fs.rmSync(stage, { recursive: true, force: true }); fs.mkdirSync(stage);
  // Ярлык запуска сохраняем: в нём могли поменять порт.
  const items = ITEMS.filter(i => fs.existsSync(path.join(source, i)) && !(i === 'Орбита.bat' && fs.existsSync(launcher)));
  try {
    for (const item of items) fs.cpSync(path.join(source, item), path.join(stage, item), { recursive: true });
    for (const item of items) { fs.rmSync(path.join(target, item), { recursive: true, force: true }); fs.renameSync(path.join(stage, item), path.join(target, item)); }
  } catch (e) {
    if (['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw new Error(`Нет доступа к файлу «${e.path || ''}». Закройте окно «Орбиты» и повторите обновление: базу оно не затрагивает.`);
    throw e;
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
  console.log(`\nГотово: ${old || 'прежняя версия'} → ${version}. База и настройки сохранены.\nЗапустите «Орбита.bat» в папке ${target}`);
}

main().catch(e => { console.error('\nОбновление не выполнено. ' + e.message); process.exitCode = 1; });
