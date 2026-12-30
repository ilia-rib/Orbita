export const VERSION = '1.8.0';
export const APP_NAME = 'Орбита';

export const nowISO = () => new Date().toISOString();

export function todayISO(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseJson(value, fallback) {
  if (value == null || value === '') return fallback;
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return fallback; }
}

export function cleanString(value, max = 10000) {
  if (value == null) return '';
  return String(value).replace(/\u0000/g, '').trim().slice(0, max);
}

/** Список положительных целых ID без повторов. */
export function idList(value) {
  return [...new Set((Array.isArray(value) ? value : []).map(Number).filter(n => Number.isInteger(n) && n > 0))];
}

export function boolInt(value) {
  return value === true || value === 1 || value === '1' || value === 'true' ? 1 : 0;
}

export function slugKey(input) {
  const map = {
    а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'e',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'h',ц:'c',ч:'ch',ш:'sh',щ:'sch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya'
  };
  let s = String(input || '').toLowerCase().split('').map(ch => map[ch] ?? ch).join('');
  s = s.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 26);
  return s || 'field';
}

export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function requireString(value, label, { min = 1, max = 200 } = {}) {
  const s = cleanString(value, max + 1);
  if (s.length < min) throw new HttpError(400, `Поле «${label}» обязательно`);
  if (s.length > max) throw new HttpError(400, `Поле «${label}» длиннее ${max} символов`);
  return s;
}

/**
 * Имя, фамилия, отчество и отображаемое имя после правки b; u — прежние значения.
 * Отображаемое имя по умолчанию — «Имя Фамилия». Пока его не меняли вручную, оно следует за этими полями.
 */
export function resolveNames(b, u = {}) {
  const out = {};
  for (const [key, label] of [['first_name', 'Имя'], ['last_name', 'Фамилия'], ['middle_name', 'Отчество']]) {
    out[key] = b[key] !== undefined ? requireString(b[key], label, { min: 0, max: 80 }) : u[key] || '';
  }
  const auto = (x) => [x.first_name, x.last_name].filter(Boolean).join(' ');
  let name = b.display_name !== undefined ? cleanString(b.display_name, 200) : u.display_name || '';
  if (!name || (b.display_name === undefined && name === auto(u))) name = auto(out) || (b.display_name === undefined ? name : '');
  out.display_name = requireString(name, 'Отображаемое имя', { max: 170 });
  return out;
}

/** Небольшая картинка для значка. Клиент уменьшает её заранее; сервер принимает только готовый data URL. */
export function optionalAvatar(value) {
  if (value == null || value === '') return '';
  const s = String(value);
  if (s.length > 80_000) throw new HttpError(400, 'Изображение слишком большое');
  if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(s)) throw new HttpError(400, 'Изображение должно быть в формате PNG, JPEG или WebP');
  return s;
}

export function optionalDate(value, label = 'Дата') {
  if (value == null || value === '') return null;
  const s = String(value).slice(0, 10);
  const parsed = new Date(s + 'T00:00:00Z');
  // Date молча превращает 30 февраля в 2 марта, поэтому сверяем дату после разбора.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== s) {
    throw new HttpError(400, `Некорректная дата в поле «${label}»`);
  }
  return s;
}

export function optionalDateTime(value, label = 'Дата и время') {
  if (value == null || value === '') return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new HttpError(400, `Некорректная дата в поле «${label}»`);
  return d.toISOString();
}

export function optionalInt(value, label = 'Число', { min = 0, max = 1_000_000_000 } = {}) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new HttpError(400, `Поле «${label}» должно быть числом`);
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function escapeLike(s) {
  return String(s).replace(/[\\%_]/g, '\\$&');
}
