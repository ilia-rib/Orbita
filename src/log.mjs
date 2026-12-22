// Технический журнал сервера: файл с ротацией. Пароли, токены и тексты задач сюда не передаются.
import fs from 'node:fs';
import path from 'node:path';

const pad = (n, w = 2) => String(n).padStart(w, '0');
/** Местное время со смещением: журнал читают люди, а не только программы. */
function stamp(d = new Date()) {
  const off = -d.getTimezoneOffset(), a = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)} ${off < 0 ? '-' : '+'}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}
export function redact(text) {
  return String(text).replace(/Bearer\s+\S+/gi, 'Bearer ***').replace(/\b[A-Za-z0-9_-]{40,}/g, '***');
}
const oneLine = (v) => redact(v).replace(/[\r\n\t\u2028\u2029]+/g, ' ').replace(/[\x00-\x1f\x7f]/g, '');

export function formatEntry(level, scope, message, fields = {}, error = null) {
  const extra = Object.entries(fields).filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => { const s = oneLine(v); return `${k}=${/[\s"=]/.test(s) ? JSON.stringify(s) : s}`; });
  let out = [stamp(), level.padEnd(5), `[${scope}]`, oneLine(message), ...extra].join(' ');
  if (error) out += '\n' + redact(error.stack || error).split(/\r?\n/).slice(0, 40).map(l => '    ' + l).join('\n');
  return out + '\n';
}

export function createLogger({ dir, maxBytes = 5 * 1024 * 1024, maxFiles = 5 }) {
  const file = path.join(dir, 'orbita.log');
  const marker = path.join(dir, 'running');
  const nameOf = (i) => (i ? `${file}.${i}` : file);
  let broken = false;
  // Запись синхронная: строка об аварии должна попасть на диск до завершения процесса.
  function write(level, scope, message, fields, error) {
    const text = formatEntry(level, scope, message, fields, error);
    if (level === 'ERROR' || level === 'FATAL') process.stderr.write(text);
    try {
      fs.mkdirSync(dir, { recursive: true });
      let size = 0; try { size = fs.statSync(file).size; } catch { /* файла ещё нет */ }
      if (size && size + Buffer.byteLength(text) > maxBytes) {
        fs.rmSync(nameOf(maxFiles - 1), { force: true });
        for (let i = maxFiles - 2; i >= 0; i--) if (fs.existsSync(nameOf(i))) fs.renameSync(nameOf(i), nameOf(i + 1));
      }
      fs.appendFileSync(file, text);
      broken = false;
    } catch (e) {
      // Из-за журнала сервер останавливаться не должен.
      if (!broken) process.stderr.write(`Не удалось записать журнал ${file}: ${e.message}\n`);
      broken = true;
    }
  }
  const existing = () => { const out = []; for (let i = maxFiles - 1; i >= 0; i--) if (fs.existsSync(nameOf(i))) out.push(nameOf(i)); return out; };
  return {
    file,
    info: (scope, message, fields) => write('INFO', scope, message, fields),
    warn: (scope, message, fields) => write('WARN', scope, message, fields),
    error: (scope, message, fields, error) => write('ERROR', scope, message, fields, error),
    fatal: (scope, message, error) => write('FATAL', scope, message, {}, error),
    size: () => existing().reduce((n, f) => n + fs.statSync(f).size, 0),
    readAll: () => Buffer.concat(existing().map(f => fs.readFileSync(f))),
    /** Метка работы остаётся на диске, если процесс убит или пропало питание. Возвращает true, если такая метка была. */
    markRunning() {
      const unclean = fs.existsSync(marker);
      try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(marker, String(process.pid)); } catch { /* см. write */ }
      return unclean;
    },
    markStopped() { try { fs.rmSync(marker, { force: true }); } catch { /* ignore */ } },
  };
}

export const nullLogger = { file: '', info() {}, warn() {}, error() {}, fatal() {}, size: () => 0, readAll: () => Buffer.alloc(0), markRunning: () => false, markStopped() {} };
