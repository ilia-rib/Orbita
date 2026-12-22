(function () {
  'use strict';
  const OB = window.Orbita = window.Orbita || {};
  // Журнал ошибок клиента. В автономной версии хранится на телефоне и никуда не отправляется;
  // в сетевой — передаётся в журнал сервера «Орбиты», к которому подключён браузер.
  const KEY = 'orbita_log_v1', MAX_ENTRIES = 300, MAX_CHARS = 60000, SEND_DELAY = 2000;
  let entries = [], queue = [], timer = null;
  try { const v = JSON.parse(localStorage.getItem(KEY)); if (Array.isArray(v)) entries = v; } catch { /* начнём заново */ }

  const redact = (v, max) => String(v === undefined || v === null ? '' : v).replace(/Bearer\s+\S+/gi, 'Bearer ***').replace(/\b[A-Za-z0-9_-]{40,}/g, '***').slice(0, max);

  function store() {
    entries = entries.slice(-MAX_ENTRIES);
    let text = JSON.stringify(entries);
    while (text.length > MAX_CHARS && entries.length > 1) { entries = entries.slice(Math.ceil(entries.length / 4)); text = JSON.stringify(entries); }
    // Память телефона нужнее задачам: если места нет, журнал остаётся только до закрытия приложения.
    try { localStorage.setItem(KEY, text); } catch { /* ignore */ }
  }
  async function send() {
    timer = null;
    if (!queue.length || !OB.token) return;
    const batch = queue.splice(0, 20);
    try { await fetch('/api/client-log', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + OB.token }, body: JSON.stringify({ entries: batch }) }); }
    catch { queue = batch.concat(queue).slice(-MAX_ENTRIES); return; } // нет связи — уйдёт со следующей записью
    if (queue.length) timer = setTimeout(send, SEND_DELAY);
  }
  function add(level, message, stack) {
    if (level === 'info' && OB.mode !== 'offline') return;
    const entry = { time: new Date().toISOString(), level, message: redact(message, 500), stack: redact(stack, 2000), page: String(location.hash || '').split('?')[0], count: 1 };
    const server = OB.mode !== 'offline';
    if (!server && queue.length) { entries.push(...queue); queue = []; } // ошибки до определения режима
    const list = server ? queue : entries;
    const last = list[list.length - 1];
    if (last && last.level === level && last.message === entry.message && last.stack === entry.stack) { last.count++; last.time = entry.time; }
    else list.push(entry);
    if (!server) { store(); return; }
    queue = queue.slice(-MAX_ENTRIES);
    if (!timer) timer = setTimeout(send, SEND_DELAY);
  }

  OB.log = {
    info: (message) => add('info', message),
    error(e) {
      // Отказы вроде «заполните поле» — не сбои. Ошибки 5xx сервер уже записал сам.
      const status = e && typeof e.status === 'number' ? e.status : null;
      if (status !== null && (OB.mode !== 'offline' || status < 500)) return;
      add('error', (e && e.message) || e, e && e.stack);
    },
    /** Текст для кнопки «Сохранить лог»: только на телефоне, без содержимого задач. */
    text() {
      let size = 0; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); size += k.length + localStorage.getItem(k).length; } } catch { /* ignore */ }
      const info = OB.offline && OB.offline.getInfo ? OB.offline.getInfo() : {};
      const head = ['Орбита ' + OB.VERSION + ' — журнал автономной версии', 'Сохранён: ' + new Date().toString(), 'Устройство: ' + navigator.userAgent,
        'Занято в памяти: ' + Math.round(size / 1024) + ' тыс. символов', 'Неотправленных изменений: ' + (info.pending || 0), 'Последний импорт: ' + (info.lastImportAt || '—'), 'Последняя выгрузка: ' + (info.lastExportAt || '—'), ''];
      const body = entries.map(e => `${e.time} ${e.level.toUpperCase()} ${e.page} ${e.message}${e.count > 1 ? ` (повторов: ${e.count})` : ''}${e.stack ? '\n    ' + e.stack.replace(/\n/g, '\n    ') : ''}`);
      const native = OB.native && OB.native.getLog ? OB.native.getLog() : '';
      return head.concat(body.length ? body : ['Записей нет.'], native ? ['', '--- Android ---', native] : []).join('\n') + '\n';
    },
    save() { OB.download(`orbita-log-${OB.today()}.txt`, OB.log.text(), 'text/plain'); },
  };

  window.addEventListener('error', (ev) => {
    if (!ev.message || /ResizeObserver loop/.test(ev.message)) return;
    if (ev.error) OB.log.error(ev.error); else add('error', `${ev.message} (строка ${ev.lineno || '?'})`);
  });
  window.addEventListener('unhandledrejection', (ev) => OB.log.error(ev.reason || 'Необработанный отказ промиса'));
})();
