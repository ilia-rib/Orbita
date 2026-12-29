// Упоминания @логин и картинки в комментариях: общие для задач, обращений и обсуждений.
import { HttpError } from './util.mjs';

/** Кого упомянули в тексте. В логине бывают точки и дефисы, поэтому берётся самый длинный подходящий. */
export function mentionedIds(db, text) {
  const low = String(text || '').toLowerCase(); if (!low.includes('@')) return [];
  const users = db.all('SELECT id,username FROM users WHERE active=1').map(u => ({ id: u.id, name: u.username.toLowerCase() })).sort((a, b) => b.name.length - a.name.length);
  const word = /[\p{L}\p{N}_]/u, ids = new Set();
  for (let i = low.indexOf('@'); i >= 0; i = low.indexOf('@', i + 1)) {
    if (i && word.test(low[i - 1])) continue; // адрес почты
    const u = users.find(x => low.startsWith(x.name, i + 1) && !word.test(low[i + 1 + x.name.length] || ''));
    if (u) ids.add(u.id);
  }
  return [...ids];
}

const MAX_IMAGE = 10 * 1024 * 1024, MAX_IMAGES = 10;
export const MAX_IMAGES_BODY = 64 * 1024 * 1024;
const SIGNATURES = [
  ['image/png', (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['image/gif', (b) => b.subarray(0, 4).toString('latin1') === 'GIF8'],
  ['image/webp', (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP'],
];
/** Картинки из тела запроса: [{ name, data: 'data:image/…;base64,…' }]. Тип определяется по содержимому. */
export function readImages(list) {
  if (list == null) return [];
  if (!Array.isArray(list)) throw new HttpError(400, 'Некорректный список изображений');
  if (list.length > MAX_IMAGES) throw new HttpError(400, `К одному комментарию можно приложить не больше ${MAX_IMAGES} изображений`);
  return list.map((x) => {
    const m = /^data:[^,]*;base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(x?.data || ''));
    const data = m ? Buffer.from(m[1], 'base64') : Buffer.alloc(0), type = SIGNATURES.find(([, is]) => is(data));
    if (!type) throw new HttpError(400, 'Изображение должно быть в формате PNG, JPEG, GIF или WebP');
    if (data.length > MAX_IMAGE) throw new HttpError(400, 'Изображение больше 10 МБ');
    const name = String(x.name || '').replace(/[\u0000-\u001f\\/]/g, '_').trim().slice(0, 200) || `Изображение.${type[0].slice(6).replace('jpeg', 'jpg')}`;
    return { name, mime: type[0], size: data.length, data };
  });
}
