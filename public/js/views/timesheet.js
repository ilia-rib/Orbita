// Табель учёта рабочего времени: месяц по сотрудникам, записи о посещении и настройки.
(function () {
  'use strict';
  const OB = window.Orbita;
  const WEEK = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
  const state = { month: null, data: null, version: null, owner: null, dept: '', search: '', seq: 0 };
  const pad = (n) => String(n).padStart(2, '0');
  const weekday = (date) => { const [y, m, d] = date.split('-').map(Number); return new Date(y, m - 1, d).getDay() || 7; };
  const hours = (min) => (Math.round(min / 6) / 10).toLocaleString('ru-RU');
  const statusOf = (id) => state.data.statuses.find(s => s.id === id) || { name: 'Статус удалён', short: '?', color: '#64748b' };
  const statuses = () => state.data.statuses.filter(s => !s.archived);
  const shift = (n) => { const [y, m] = state.month.split('-').map(Number), d = new Date(y, m - 1 + n, 1); state.month = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
  const fullDate = (d) => OB.fmtDate(d, { year: true });

  async function load(root) {
    const seq = ++state.seq, { month } = state, version = OB.state.version;
    try {
      const data = await OB.api('GET', '/api/timesheet?month=' + month); if (seq !== state.seq) return;
      Object.assign(state, { data, version }); if (root.isConnected && root.querySelector('[data-timesheet]')) draw(root);
    } catch (e) { if (seq !== state.seq) return; root.innerHTML = `<div data-timesheet></div>${OB.emptyState('lock', 'Табель недоступен', OB.esc(e.message))}`; }
  }
  const reload = async (root) => { await OB.refresh(); await load(root); };

  function render(root) {
    // Данные прежнего пользователя не должны мелькнуть после смены входа.
    if (state.owner !== OB.me().id) { state.owner = OB.me().id; state.data = null; }
    if (!state.month) state.month = OB.today().slice(0, 7);
    if (state.data) draw(root); else root.innerHTML = '<div data-timesheet class="muted">Загрузка…</div>';
    if (!state.data || state.data.month !== state.month || state.version !== OB.state.version) load(root);
  }

  function draw(root) {
    const { data } = state, admin = OB.isAdmin(), [y, m] = state.month.split('-').map(Number), ready = data.month === state.month, today = OB.today();
    const days = Array.from({ length: new Date(y, m, 0).getDate() }, (_, i) => `${state.month}-${pad(i + 1)}`), q = state.search.trim().toLowerCase();
    const users = data.users.filter(u => (!state.dept || u.department_ids.includes(Number(state.dept))) && (!q || u.display_name.toLowerCase().includes(q)));
    const cells = new Map(ready ? data.entries.map(e => [`${e.user_id}|${e.date}`, e]) : []), scroll = root.querySelector('.timesheet-scroll')?.scrollLeft || 0;
    root.innerHTML = `<div data-timesheet><div class="page-head"><div><h1>Табель учёта рабочего времени</h1><div class="desc">Нажмите на день сотрудника, чтобы добавить или изменить запись. ${admin ? '' : 'Свои записи можно исправить в течение 24 часов, дальше — через администратора.'}</div></div>
        <div class="page-actions">${admin ? `<button class="btn" data-ts-settings>${OB.icon('settings', 15)} Настройки</button>` : ''}<button class="btn btn-primary" data-ts-add>${OB.icon('plus', 16)} Добавить</button></div></div>
      <div class="filter-bar"><div class="row gap-4"><button class="btn btn-sm" data-ts-shift="-1" aria-label="Предыдущий месяц">${OB.icon('chevronLeft', 15)}</button><b class="timesheet-month">${OB.MONTHS[m - 1]} ${y}</b><button class="btn btn-sm" data-ts-shift="1" aria-label="Следующий месяц">${OB.icon('chevronRight', 15)}</button></div>
        <button class="btn btn-sm" data-ts-today>Текущий месяц</button><select class="select" data-ts-dept aria-label="Отдел">${OB.optionsHTML(data.departments.map(d => ({ value: d.id, label: d.name })), state.dept, 'Все отделы')}</select>
        <div class="search-box"><span class="icon">${OB.icon('search', 15)}</span><input class="input" data-ts-search placeholder="Найти сотрудника…" value="${OB.esc(state.search)}"></div></div>
      <div class="row gap-12 wrap mb-12 small">${statuses().map(s => `<span class="row gap-6"><span class="ts-code" style="${codeStyle(s)}">${OB.esc(s.short)}</span>${OB.esc(s.name)}</span>`).join('')}</div>
      ${users.length ? `<div class="card timesheet-scroll"><table class="timesheet"><thead><tr><th>Сотрудник</th>${days.map(d => `<th class="${off(d)} ${d === today ? 'today' : ''}">${Number(d.slice(8))}<span>${WEEK[weekday(d) - 1]}</span></th>`).join('')}<th>Дней</th><th>Часов</th></tr></thead><tbody>
        ${users.map(u => { const own = days.map(d => cells.get(`${u.id}|${d}`)).filter(Boolean); return `<tr><th><span class="row gap-6">${OB.avatar(u, 'sm')}<span>${OB.esc(u.display_name)}</span></span></th>${days.map(d => { const e = cells.get(`${u.id}|${d}`), s = e && statusOf(e.status_id); return `<td class="${off(d)} ${d === today ? 'today' : ''}"><button type="button" data-ts-user="${u.id}" data-ts-date="${d}" ${e ? `data-ts-entry="${e.id}" class="ts-code ${e.comment ? 'noted' : ''}" style="${codeStyle(s)}" title="${OB.esc(`${s.name}, ${hours(e.minutes)} ч${e.comment ? '\n' + e.comment : ''}`)}"` : ''} aria-label="${OB.esc(`${u.display_name}, ${OB.fmtDate(d)}: ${e ? s.name : 'нет записи'}`)}">${e ? OB.esc(s.short) : ''}</button></td>`; }).join('')}<td class="total" data-ts-days>${own.filter(e => statusOf(e.status_id).counts).length}</td><td class="total" data-ts-hours>${hours(own.reduce((n, e) => n + e.minutes, 0))}</td></tr>`; }).join('')}
      </tbody></table></div>` : OB.emptyState('users', 'Сотрудники не найдены', 'Измените отдел или поисковый запрос.')}</div>`;
    const table = root.querySelector('.timesheet-scroll'); if (table) table.scrollLeft = scroll;
    const on = (sel, fn) => root.querySelectorAll(sel).forEach(b => b.onclick = () => fn(b));
    on('[data-ts-shift]', (b) => { shift(Number(b.dataset.tsShift)); render(root); }); on('[data-ts-today]', () => { state.month = today.slice(0, 7); render(root); });
    on('[data-ts-add]', () => openAdd(root, {})); on('[data-ts-settings]', () => openSettings(root));
    on('[data-ts-date]', (b) => { const e = data.entries.find(x => x.id === Number(b.dataset.tsEntry)); if (e) openEntry(root, e); else openAdd(root, { user: Number(b.dataset.tsUser), date: b.dataset.tsDate }); });
    root.querySelector('[data-ts-dept]').onchange = (e) => { state.dept = e.target.value; draw(root); };
    root.querySelector('[data-ts-search]').oninput = OB.debounce((e) => { state.search = e.target.value; draw(root); const i = root.querySelector('[data-ts-search]'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250);
  }
  const off = (d) => (state.data.settings.work_days.includes(weekday(d)) ? '' : 'off');
  const codeStyle = (s) => `background:${OB.hexToRgba(s.color, .16)};color:${OB.esc(s.color)}`;
  const statusField = (id) => `<select class="select" data-ts-status>${OB.optionsHTML(statuses().concat(state.data.statuses.filter(s => s.archived && s.id === id)).map(s => ({ value: s.id, label: `${s.short} — ${s.name}` })), id)}</select>`;
  const done = (r) => `Записано дней: ${r.created + r.replaced}, часов: ${hours(r.minutes)}${r.skipped ? `. Пропущено: ${r.skipped} — эти дни уже заполнены` : ''}`;

  function openAdd(root, { user, date }) {
    const conf = state.data.settings, start = date || (state.month === OB.today().slice(0, 7) ? OB.today() : state.month + '-01');
    const items = state.data.users.filter(u => u.active).map(u => ({ value: u.id, label: u.display_name, html: `${OB.avatar(u, 'sm')}<span>${OB.esc(u.display_name)}</span>` }));
    OB.openModal({
      title: 'Добавить в табель', size: 'md',
      body: `<div class="form-grid"><div class="field span-2"><label>Сотрудник <span class="req">*</span></label>${OB.pickerHTML('ts-users', items, user ? [user] : [], { empty: 'Выберите одного или нескольких' })}</div>
        <div class="field"><label>Дата или начало периода <span class="req">*</span></label><input type="date" class="input" data-ts-from value="${start}"></div><div class="field"><label>Конец периода</label><input type="date" class="input" data-ts-to></div>
        <div class="field"><label>Статус посещения</label>${statusField(statuses()[0]?.id)}</div><div class="field"><label>Часов в день</label><input type="number" class="input" data-ts-hours min="0" max="24" step="0.5"></div>
        <div class="field span-2"><label>Комментарий</label><textarea class="textarea" rows="2" data-ts-comment maxlength="2000" placeholder="Например, куда командировка"></textarea></div>
        <div class="field span-2"><label class="checkbox"><input type="checkbox" data-ts-replace><span>Заменить записи, которые уже есть в эти дни</span></label></div></div><div class="alert alert-info mt-12"><div data-ts-preview></div></div>`,
      footer: '<button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-ts-save>Добавить</button>',
      onMount(el, close) {
        const get = (k) => el.querySelector(`[data-ts-${k}]`);
        const preview = () => {
          const from = get('from').value, to = get('to').value || from, per = Number(get('hours').value) || 0; let n = 0;
          if (!from || to < from) { get('preview').textContent = from ? 'Конец периода раньше начала.' : 'Укажите дату.'; return; }
          if (from === to) n = 1; else for (let d = from, i = 0; d <= to && i < 366; i++, d = OB.toDateStr(OB.addDays(d, 1))) if (conf.work_days.includes(weekday(d))) n++;
          const people = (OB.readPicker(el, 'ts-users') || []).length;
          get('preview').textContent = `${from === to ? fullDate(from) : `Рабочих дней: ${n}`} · ${(Math.round(n * per * 10) / 10).toLocaleString('ru-RU')} ч${people > 1 ? ` каждому, сотрудников: ${people}` : ''}${from === to ? '' : '. Выходные пропускаются.'}`;
        };
        const auto = () => { const s = statuses().find(x => x.id === Number(get('status').value)); get('hours').value = s && s.counts ? conf.hours : 0; preview(); };
        get('status').onchange = auto; for (const k of ['from', 'to', 'hours']) get(k).oninput = preview; el.querySelector('[data-picker="ts-users"]').addEventListener('change', () => setTimeout(preview)); auto();
        get('save').onclick = async (e) => {
          const body = { user_ids: OB.readPicker(el, 'ts-users'), from: get('from').value, to: get('to').value || null, status_id: Number(get('status').value), hours: get('hours').value, comment: get('comment').value, replace: get('replace').checked };
          if (!body.user_ids.length || !body.from) { OB.toast(body.from ? 'Выберите сотрудника' : 'Укажите дату', 'error'); return; }
          e.target.disabled = true;
          try { const r = await OB.api('POST', '/api/timesheet/entries', body); close(); state.month = body.from.slice(0, 7); await reload(root); OB.toast(done(r), r.created + r.replaced ? 'success' : 'error', 6000); } catch (err) { e.target.disabled = false; OB.error(err); }
        };
      },
    });
  }

  function openEntry(root, e) {
    const u = state.data.users.find(x => x.id === e.user_id), admin = OB.isAdmin(), ro = e.locked ? 'disabled' : '';
    OB.openModal({
      title: u.display_name, sub: `${fullDate(e.date)}, ${WEEK[weekday(e.date) - 1]}`, size: 'md',
      body: `<div class="form-grid"><div class="field"><label>Статус посещения</label>${statusField(e.status_id).replace('<select', `<select ${ro}`)}</div><div class="field"><label>Часов</label><input type="number" class="input" data-ts-hours min="0" max="24" step="0.5" value="${e.minutes / 60}" ${ro}></div>
        <div class="field span-2"><label>Комментарий</label><textarea class="textarea" rows="3" data-ts-comment maxlength="2000" ${ro}>${OB.esc(e.comment)}</textarea></div></div>
        <div class="muted small mt-12">Добавлено: ${OB.esc(e.created_name)}, ${OB.fmtDateTime(e.created_at)}${e.updated_at !== e.created_at ? `<br>Изменено: ${OB.esc(e.updated_name)}, ${OB.fmtDateTime(e.updated_at)}` : ''}</div>${e.locked ? `<div class="alert alert-info mt-12">${OB.icon('lock', 16)}<div>Прошло больше 24 часов: изменить запись может только администратор.</div></div>` : ''}`,
      footer: `${admin ? `<button class="btn btn-danger-soft left" data-ts-delete>${OB.icon('trash', 14)} Удалить</button>` : ''}<button class="btn" data-close-modal>${e.locked ? 'Закрыть' : 'Отмена'}</button>${e.locked ? '' : '<button class="btn btn-primary" data-ts-save>Сохранить</button>'}`,
      onMount(el, close) {
        const get = (k) => el.querySelector(`[data-ts-${k}]`), send = async (method, body, text) => { try { await OB.api(method, '/api/timesheet/entries/' + e.id, body); close(); await reload(root); OB.success(text); } catch (err) { OB.error(err); } };
        get('status').onchange = () => { const s = statuses().find(x => x.id === Number(get('status').value)); if (s) get('hours').value = s.counts ? state.data.settings.hours : 0; };
        get('save')?.addEventListener('click', () => send('PATCH', { status_id: Number(get('status').value), hours: get('hours').value, comment: get('comment').value }, 'Запись изменена'));
        get('delete')?.addEventListener('click', async () => { if (await OB.confirm({ title: 'Удалить запись?', text: 'Вернуть её нельзя.', confirmText: 'Удалить' })) send('DELETE', undefined, 'Запись удалена'); });
      },
    });
  }

  function openSettings(root) {
    const { settings, editor_ids } = state.data, people = OB.state.users.filter(u => u.active && u.role !== 'admin');
    const row = (s = {}) => `<div class="ts-status-row" data-ts-row="${s.id || ''}"><input type="color" data-k="color" value="${OB.esc(s.color || '#0891b2')}" aria-label="Цвет"><input class="input" data-k="short" maxlength="4" value="${OB.esc(s.short || '')}" placeholder="Я" aria-label="Краткое название"><input class="input" data-k="name" maxlength="60" value="${OB.esc(s.name || '')}" placeholder="Название" aria-label="Название статуса"><label class="checkbox" title="Засчитывать рабочие часы"><input type="checkbox" data-k="counts" ${s.counts || !s.name ? 'checked' : ''}><span>часы</span></label><button type="button" class="icon-btn" data-ts-drop aria-label="Убрать статус" title="Убрать">${OB.icon('trash', 15)}</button></div>`;
    OB.openModal({
      title: 'Настройки табеля', size: 'lg',
      body: `<div class="form-grid"><div class="field span-2"><label>Рабочие дни</label><div class="row gap-12 wrap">${WEEK.map((d, i) => `<label class="checkbox"><input type="checkbox" data-ts-day value="${i + 1}" ${settings.work_days.includes(i + 1) ? 'checked' : ''}><span>${d}</span></label>`).join('')}</div></div>
        <div class="field"><label>Рабочих часов в дне</label><input type="number" class="input" data-ts-hours min="0.5" max="24" step="0.5" value="${settings.hours}"></div>
        <div class="field span-2"><label>Статусы посещения</label><div data-ts-rows>${statuses().map(row).join('')}</div><button type="button" class="btn btn-sm mt-8" data-ts-more>${OB.icon('plus', 14)} Добавить статус</button><span class="hint">Отметка «часы»: за такие дни засчитываются рабочие часы. Убранный статус остаётся в прежних записях.</span></div>
        <div class="field span-2"><label>Кто ведёт табель, кроме администраторов</label>${OB.pickerHTML('ts-editors', OB.userItems(people), editor_ids || [], { empty: 'Только администраторы' })}</div></div>`,
      footer: '<button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-ts-save>Сохранить</button>',
      onMount(el, close) {
        const rows = el.querySelector('[data-ts-rows]'); el.querySelector('[data-ts-more]').onclick = () => { rows.insertAdjacentHTML('beforeend', row()); rows.lastElementChild.querySelector('[data-k="short"]').focus(); };
        rows.onclick = (e) => { e.target.closest('[data-ts-drop]')?.closest('[data-ts-row]').remove(); };
        el.querySelector('[data-ts-save]').onclick = async () => {
          const list = [...rows.children].map(r => { const k = (n) => r.querySelector(`[data-k="${n}"]`); return { id: Number(r.dataset.tsRow) || null, name: k('name').value.trim(), short: k('short').value.trim(), color: k('color').value, counts: k('counts').checked }; });
          try { await OB.api('PUT', '/api/timesheet/settings', { work_days: [...el.querySelectorAll('[data-ts-day]:checked')].map(i => Number(i.value)), hours: el.querySelector('[data-ts-hours]').value, statuses: list, editor_ids: OB.readPicker(el, 'ts-editors') }); close(); await reload(root); OB.success('Настройки сохранены'); } catch (e) { OB.error(e); }
        };
      },
    });
  }
  OB.views.timesheet = { render };
})();
