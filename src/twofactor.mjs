// Двухфакторная защита: одноразовые коды TOTP (RFC 6238) и коды восстановления. Секреты в базе зашифрованы ключом из data/secret.key.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HttpError, nowISO, parseJson } from './util.mjs';
import { requireAdmin, revokeUserSessions, verifyPassword } from './auth.mjs';
import { audit, getMeta, setMeta } from './db.mjs';
import { qrImage } from './qr.mjs';

const STEP = 30, ROLES = ['admin', 'manager', 'member', 'reader'], WINDOW_MS = 3600 * 1000;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', READABLE = 'abcdefghjkmnpqrstuvwxyz23456789';

export function base32(buf) {
  const text = [...buf].map(x => x.toString(2).padStart(8, '0')).join('');
  return (text.match(/.{1,5}/g) || []).map(x => BASE32[parseInt(x.padEnd(5, '0'), 2)]).join('');
}
function codeAt(secret, counter) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', secret).update(msg).digest(), at = h[19] & 15;
  return String((h.readUInt32BE(at) & 0x7fffffff) % 1000000).padStart(6, '0');
}
export const totpCode = (secret, ms = Date.now()) => codeAt(secret, Math.floor(ms / 1000 / STEP));
/** Номер подошедшего шага или 0. Уже использованный шаг не принимается, поэтому подсмотренный код второй раз не сработает. */
export function checkTotp(secret, code, lastStep, ms = Date.now()) {
  const given = Buffer.from(String(code).replace(/\s/g, '')), now = Math.floor(ms / 1000 / STEP);
  if (given.length !== 6) return 0;
  for (let c = now - 1; c <= now + 1; c++) if (c > lastStep && crypto.timingSafeEqual(Buffer.from(codeAt(secret, c)), given)) return c;
  return 0;
}
const recoveryHash = (code) => crypto.createHash('sha256').update(String(code).trim().toLowerCase()).digest('hex');
const recoveryCodes = () => Array.from({ length: 10 }, () => { const s = Array.from({ length: 10 }, () => READABLE[crypto.randomInt(READABLE.length)]).join(''); return `${s.slice(0, 5)}-${s.slice(5)}`; });

/** Шифрование AES-256-GCM. Ключ создаётся при первом включении защиты. */
function secretBox(dir) {
  const file = path.join(dir, 'secret.key');
  const key = (create) => {
    if (create && !fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
    const k = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex'); if (k.length !== 32) throw new Error('файл ключа повреждён'); return k;
  };
  return {
    file,
    seal(plain) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(true), iv); return Buffer.concat([iv, c.update(plain), c.final(), c.getAuthTag()]); },
    open(sealed) { const b = Buffer.from(sealed), d = crypto.createDecipheriv('aes-256-gcm', key(false), b.subarray(0, 12)); d.setAuthTag(b.subarray(-16)); return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]); },
  };
}

const requiredRoles = (db) => parseJson(getMeta(db, 'require_2fa'), []);
export const totpRequired = (db, role) => requiredRoles(db).includes(role);
/** Должен ли пользователь сначала включить защиту. В режиме «войти как» второй фактор уже подтвердил сам администратор. */
export const totpPending = (db, user) => !user.impersonated_by && !user.totp_enabled && totpRequired(db, user.role);

export function clearTotp(db, userId) {
  db.run('UPDATE users SET totp_enabled=0,totp_secret=NULL,totp_last_step=0 WHERE id=?', userId);
  db.run('DELETE FROM recovery_codes WHERE user_id=?', userId);
}

export function createTwoFactor({ db, dataDir, log }) {
  const box = secretBox(dataDir), attempts = new Map();
  /** Считает попытку до проверки, чтобы параллельные запросы не обходили лимит. */
  function reserve(key, limit) {
    const now = Date.now(); let a = attempts.get(key);
    if (!a || a.reset <= now) { if (attempts.size > 5000) attempts.clear(); a = { count: 0, reset: now + WINDOW_MS }; attempts.set(key, a); }
    if (a.count >= limit) throw new HttpError(429, `Слишком много неверных кодов. Повторите через ${Math.ceil((a.reset - now) / 60000)} мин.`);
    a.count++;
  }
  /** Принимает код из приложения или одноразовый код восстановления. Возвращает null, 'totp' или 'recovery'. */
  function check(userId, code) {
    const u = db.get('SELECT totp_secret,totp_last_step FROM users WHERE id=?', userId);
    if (db.run('DELETE FROM recovery_codes WHERE user_id=? AND hash=?', userId, recoveryHash(code)).changes) {
      audit(db, userId, 'recovery_code', 'user', userId, `Осталось кодов: ${left(userId)}`); return 'recovery';
    }
    let secret;
    try { secret = box.open(u.totp_secret); } catch (e) {
      log.error('2fa', 'Не удалось прочитать ключ двухфакторной защиты', { user: userId, file: box.file }, e);
      throw new HttpError(409, 'На сервере нет ключа для проверки кодов. Войдите по коду восстановления или обратитесь к администратору.');
    }
    const step = checkTotp(secret, code, u.totp_last_step);
    return step && db.run('UPDATE users SET totp_last_step=? WHERE id=? AND totp_last_step<?', step, userId, step).changes ? 'totp' : null;
  }
  const left = (userId) => db.get('SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id=?', userId).n;
  return { box, reserve, release: (key) => attempts.delete(key), check, left };
}

export function registerTwoFactor({ add, twoFactor }, { db }) {
  const { box, reserve, release, check } = twoFactor;
  const own = (ctx) => {
    if (ctx.user.impersonated_by) throw new HttpError(403, 'В режиме «войти как» защиту чужой учётной записи включить нельзя');
    if (ctx.user.totp_enabled) throw new HttpError(409, 'Двухфакторная защита уже включена');
  };

  add('POST', '/api/me/2fa/start', (ctx) => {
    own(ctx);
    const secret = crypto.randomBytes(20), text = base32(secret);
    db.run('UPDATE users SET totp_secret=?,totp_last_step=0 WHERE id=? AND totp_enabled=0', box.seal(secret), ctx.user.id);
    return { secret: text, qr: qrImage(`otpauth://totp/Orbita:${encodeURIComponent(ctx.user.username)}?secret=${text}&issuer=Orbita&digits=6&period=${STEP}`) };
  }, { setup: true });

  add('POST', '/api/me/2fa/confirm', (ctx) => {
    own(ctx);
    const key = `confirm|${ctx.user.id}`; reserve(key, 10);
    const { totp_secret: sealed } = db.get('SELECT totp_secret FROM users WHERE id=?', ctx.user.id);
    if (!sealed) throw new HttpError(400, 'Сначала получите QR-код');
    const step = checkTotp(box.open(sealed), ctx.body.code, 0);
    if (!step) throw new HttpError(400, 'Код не подошёл. Проверьте, что время на телефоне и на компьютере с сервером совпадает');
    const codes = recoveryCodes();
    db.tx(() => {
      db.run('UPDATE users SET totp_enabled=1,totp_last_step=?,updated_at=? WHERE id=?', step, nowISO(), ctx.user.id);
      db.run('DELETE FROM recovery_codes WHERE user_id=?', ctx.user.id);
      for (const c of codes) db.run('INSERT INTO recovery_codes (user_id,hash) VALUES (?,?)', ctx.user.id, recoveryHash(c));
      audit(db, ctx.user.id, 'totp_on', 'user', ctx.user.id);
    });
    release(key); return { recovery: codes };
  }, { setup: true });

  // Выключает защиту только администратор: себе или другому, подтвердив это своим паролем и кодом.
  add('POST', '/api/users/:id/2fa/disable', async (ctx) => {
    requireAdmin(ctx.user);
    if (ctx.user.impersonated_by) throw new HttpError(403, 'Вернитесь в свою учётную запись администратора');
    const id = Number(ctx.params.id), target = db.get('SELECT * FROM users WHERE id=?', id), self = id === ctx.user.id;
    if (!target) throw new HttpError(404, 'Пользователь не найден');
    if (!target.totp_enabled) throw new HttpError(409, 'Двухфакторная защита уже выключена');
    if (self && totpRequired(db, 'admin')) throw new HttpError(409, 'Для администраторов защита обязательна. Сначала снимите это требование в разделе «Администрирование → Система».');
    const key = `disable|${ctx.user.id}`; reserve(key, 6);
    const me = db.get('SELECT * FROM users WHERE id=?', ctx.user.id);
    if (!await verifyPassword(String(ctx.body.password || ''), me.password_salt, me.password_hash) || (me.totp_enabled && !check(me.id, ctx.body.code || ''))) throw new HttpError(400, 'Неверный пароль или код');
    release(key);
    db.tx(() => { clearTotp(db, id); audit(db, me.id, 'totp_off', 'user', id, target.username); if (!self) revokeUserSessions(db, id); });
    return { ok: true };
  });

  add('GET', '/api/admin/2fa', (ctx) => { requireAdmin(ctx.user); return { required: requiredRoles(db), enabled: db.get('SELECT COUNT(*) AS n FROM users WHERE totp_enabled=1 AND active=1').n }; });
  add('PUT', '/api/admin/2fa', (ctx) => {
    requireAdmin(ctx.user);
    const roles = ROLES.filter(r => Array.isArray(ctx.body.required) && ctx.body.required.includes(r));
    if (roles.includes('admin') && !ctx.user.totp_enabled) throw new HttpError(409, 'Сначала включите двухфакторную защиту себе: в профиле, внизу меню слева');
    setMeta(db, 'require_2fa', JSON.stringify(roles)); audit(db, ctx.user.id, 'totp_required', 'settings', '', roles.join(', ') || 'не обязательна'); return { ok: true };
  });
}
