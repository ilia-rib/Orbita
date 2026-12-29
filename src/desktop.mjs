// Следит за сеансами Windows на компьютере с сервером. Если сеанс, в котором администратор открыл «Орбиту»,
// отключили от RDP, завершили или к нему подключились заново, вход администратора прекращается.
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HELPER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'windows-sessions.ps1');
const SILENCE_MS = 90_000; // Помощник сообщает о себе каждые 30 секунд.
const MAX_FAILURES = 5;

/** PID программы, которой принадлежит соединение с локального порта port на порт сервера. Язык Windows не важен. */
export function pidFromNetstat(text, port, serverPort) {
  for (const line of text.split(/\r?\n/)) {
    const m = line.trim().match(/^TCP\s+\S+:(\d+)\s+\S+:(\d+)\s+.*?(\d+)$/i);
    if (m && Number(m[1]) === port && Number(m[2]) === serverPort && Number(m[3]) > 0) return Number(m[3]);
  }
  return null;
}
/** Номер сеанса Windows из строки tasklist /FO CSV: "имя","PID","имя сеанса","номер сеанса","память". */
export function sessionFromTasklist(text, pid) {
  for (const line of text.split(/\r?\n/)) {
    const cells = [...line.matchAll(/"([^"]*)"/g)].map(m => m[1]);
    if (cells.length >= 4 && Number(cells[1]) === pid && /^\d+$/.test(cells[3])) return Number(cells[3]);
  }
  return null;
}
const run = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { windowsHide: true, timeout: 8000, maxBuffer: 16 * 1024 * 1024 }, (e, out) => resolve(e ? '' : String(out))));
async function lookupWindows(port, serverPort) {
  const pid = pidFromNetstat(await run('netstat', ['-ano']), port, serverPort);
  return pid && sessionFromTasklist(await run('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']), pid);
}

const stampOf = (s) => [s.state, s.station, s.client, s.connected].join('|');

export function createDesktopWatch({
  log, onChange, lookup = lookupWindows,
  command = ['powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', HELPER, '-ParentId', String(process.pid)]],
}) {
  let sessions = null, child = null, closed = false, failures = 0, last = 0, retry = null;
  const waiting = new Set();
  // Для браузера, чей сеанс определить не удалось, важно любое изменение на компьютере.
  const stamp = (id) => (id == null ? [...sessions].map(([k, v]) => `${k}:${v}`).sort().join(';') : sessions.get(id) ?? null);

  function receive(line) {
    let list; try { list = JSON.parse(line); } catch { return; }
    if (!Array.isArray(list)) return;
    last = Date.now(); failures = 0;
    // Сеанс 0 — службы Windows; прочие состояния — ожидание подключения.
    sessions = new Map(list.filter(s => s.id > 0 && [0, 1, 4].includes(s.state)).map(s => [s.id, stampOf(s)]));
    for (const done of waiting) done(); waiting.clear();
    onChange();
  }
  function start() {
    if (closed) return;
    let buffer = '', errors = '', ended = false;
    last = Date.now();
    const p = child = spawn(command[0], command[1], { cwd: os.tmpdir(), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data', (d) => { buffer += d; const lines = buffer.split(/\r?\n/); buffer = lines.pop(); lines.filter(Boolean).forEach(receive); });
    p.stderr.on('data', (d) => { errors = (errors + d).slice(-1000); });
    const stopped = (reason) => {
      if (ended || closed) return;
      ended = true; sessions = null; child = null; failures++;
      if (failures >= MAX_FAILURES) { log.error('desktop', 'Слежение за сеансами Windows не работает: вход администратора завершается только по бездействию', { reason, errors }); return; }
      log.warn('desktop', 'Слежение за сеансами Windows прервалось, запускаем снова', { reason, errors });
      retry = setTimeout(start, 3000 * failures); retry.unref();
    };
    p.on('error', (e) => stopped(e.message));
    p.on('exit', (code) => stopped(`код ${code}`));
  }
  const timer = setInterval(() => { if (child && Date.now() - last > SILENCE_MS) child.kill(); }, 15_000); timer.unref();
  start();

  return {
    get working() { return !!sessions; },
    /** Отпечаток сеанса, из которого пришло соединение; null, если слежение не работает. */
    async identify(port, serverPort) {
      if (!sessions && !closed && failures < MAX_FAILURES) await new Promise((resolve) => { waiting.add(resolve); setTimeout(resolve, 5000).unref(); });
      if (!sessions) return null;
      let id = null; try { id = (await lookup(port, serverPort)) || null; } catch { /* сеанс останется неопределённым */ }
      if (!sessions) return null;
      if (id != null && !sessions.has(id)) id = null;
      return JSON.stringify({ id, stamp: stamp(id) });
    },
    /** Тот ли это сеанс, что был при входе. Пока слежение не работает, ответа нет — считаем, что тот. */
    same(desk) {
      if (!sessions) return true;
      try { const d = JSON.parse(desk); return stamp(d.id) === d.stamp; } catch { return false; }
    },
    close() { closed = true; clearInterval(timer); clearTimeout(retry); for (const done of waiting) done(); if (child) child.kill(); },
  };
}
