import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server.mjs';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Чистый сервер с администратором admin/admin12345 и первым проектом. */
export async function makeApp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orbita-test-'));
  const srv = await startServer({ port: 0, host: '127.0.0.1', dataDir: dir });
  t.after(async () => { srv.server.closeAllConnections(); await srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const raw = async (token, method, p, body) => {
    const res = await fetch(srv.localUrl + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  const setup = await raw(null, 'POST', '/api/setup', { username: 'admin', display_name: 'Админ', password: 'admin12345' });
  const admin = setup.data.token;
  const ok = async (method, p, body, token = admin) => { const r = await raw(token, method, p, body); if (r.status !== 200) throw new Error(`${method} ${p}: ${r.status} ${r.data.error}`); return r.data; };
  const login = async (username, password) => (await ok('POST', '/api/auth/login', { username, password }, null)).token;
  const { projects, statuses } = setup.data.state;
  return { srv, dir, raw, ok, login, admin, project: projects[0], statuses };
}

/** Автономный движок Android с собственным localStorage — один «телефон». */
export function makePhone() {
  const m = new Map();
  const context = {
    console, setTimeout, clearTimeout, URL, URLSearchParams, Blob, crypto: globalThis.crypto,
    localStorage: { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => m.delete(k) },
    document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; } },
  };
  context.window = context;
  vm.createContext(context);
  for (const f of ['icons', 'core', 'offline']) vm.runInContext(fs.readFileSync(path.join(root, `public/js/${f}.js`), 'utf8'), context, { filename: f });
  const OB = context.Orbita;
  return {
    OB, offline: OB.offline, storage: m,
    load(pkg, opts) { const r = OB.offline.importSnapshot(pkg, opts); OB.state = OB.offline.getState(); return r; },
    req: (method, p, body) => OB.offline.request(method, p, body),
    export() { const pkg = OB.offline.exportChanges(); OB.offline.markExported(pkg); return JSON.parse(JSON.stringify(pkg)); },
    get state() { return OB.offline.getState(); },
  };
}
