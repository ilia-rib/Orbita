// Табель учёта рабочего времени: месяц по сотрудникам, записи о посещении и настройки.
(function () {
  'use strict';
  const OB = window.Orbita;
  const WEEK = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
  const VIEWS = [['month', 'Месяц', 1], ['quarter', 'Квартал', 3], ['year', 'Год', 12]];
  const state = { view: 'month', month: null, period: null, data: null, key: null, version: null, owner: null, dept: null, search: '', seq: 0, log: null, logAll: false };
  const pad = (n) => String(n).padStart(2, '0');
  const weekday = (date) => { const [y, m, d] = date.split('-').map(Number); return new Date(y, m - 1, d).getDay() || 7; };
  const hours = (min) => (Math.round(min / 6) / 10).toLocaleString('ru-RU');
  const statusOf = (id) => state.data.statuses.find(s => s.id === id) || { name: 'Статус удалён', short: '?', color: '#64748b' };
  const statuses = () => state.data.statuses.filter(s => !s.archived);
  const shift = (n) => { const [y, m] = state.month.split('-').map(Number), d = new Date(y, m - 1 + n, 1); state.month = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
  const fullDate = (d) => OB.fmtDate(d, { year: true });

  const lastDay = (month) => { const [y, m] = month.split('-').map(Number); return new Date(y, m, 0).getDate(); };
  /** Показанный отрезок: месяц целиком, часть месяца или период с точными датами. */
  function range() {
    const p = state.period, end = lastDay(state.month), day = (n) => `${state.month}-${pad(Math.min(n, end))}`;
    if (p && p.kind === 'abs') return { from: p.from, to: p.to };
    if (p) return { from: day(p.from_day), to: day(p.to_day || end) };
    const [y, m] = state.month.split('-').map(Number), n = VIEWS.find(v => v[0] === state.view)[2], first = Math.floor((m - 1) / n) * n + 1, last = `${y}-${pad(first + n - 1)}`;
    return { from: `${y}-${pad(first)}-01`, to: `${last}-${lastDay(last)}` };
  }
  const title = (span) => {
    const [y, m] = state.month.split('-').map(Number); if (state.period) return `${fullDate(span.from)} — ${fullDate(span.to)}`;
    return state.view === 'year' ? `${y} год` : state.view === 'quarter' ? `${Math.ceil(m / 3)} квартал ${y}` : `${OB.MONTHS[m - 1]} ${y}`;
  };
  const canEdit = () => state.data.can_edit !== false;
  const listDays = ({ from, to }) => { const out = []; for (let d = from; d <= to && out.length < 366; d = OB.toDateStr(OB.addDays(d, 1))) out.push(d); return out; };
  const rangeKey = () => { const { from, to } = range(); return `${from}|${to}`; };
  const special = (d) => (state.data.settings.special || []).find(x => x.date === d);
  const cut = (d) => { const x = special(d); return x && x.kind === 'short' ? x.minutes : 0; };
  const norm = (d) => Math.max(0, state.data.settings.hours * 60 - cut(d)) / 60;
  const isOff = (d) => !state.data.settings.work_days.includes(weekday(d)) || special(d)?.kind === 'off';
  const cutText = (min) => (min % 60 ? `${Math.floor(min / 60) ? Math.floor(min / 60) + ' ч ' : ''}${min % 60} мин` : `${min / 60} ч`);
  const specialText = (x) => (x ? [x.kind === 'off' ? 'Выходной' : `Сокращённый день: −${cutText(x.minutes)}`, x.note].filter(Boolean).join('. ') : '');

  async function load(root) {
    const seq = ++state.seq, key = rangeKey(), { from, to } = range(), version = OB.state.version;
    try {
      const data = await OB.api('GET', `/api/timesheet?from=${from}&to=${to}`); if (seq !== state.seq) return;
      Object.assign(state, { data, version, key });
      if (state.dept === null) { const id = data.settings.default_department_id; state.dept = data.departments.some(d => d.id === id) ? String(id) : ''; }
      // Период могли переименовать или убрать в настройках.
      if (state.period) state.period = data.settings.periods.find(p => p.name === state.period.name) || null; if (root.isConnected && root.querySelector('[data-timesheet]')) draw(root);
      if (rangeKey() !== key) load(root); else if (state.log) loadLog(root);
    } catch (e) { if (seq !== state.seq) return; root.innerHTML = `<div data-timesheet></div>${OB.emptyState('lock', 'Табель недоступен', OB.esc(e.message))}`; }
  }
  const reload = async (root) => { await OB.refresh(); await load(root); };

  function render(root) {
    // Данные прежнего пользователя не должны мелькнуть после смены входа.
    if (state.owner !== OB.me().id) { Object.assign(state, { owner: OB.me().id, data: null, dept: null, period: null, log: null, view: 'month', vacations: null }); }
    if (!state.month) state.month = OB.today().slice(0, 7);
    if (state.vacations) { OB.renderVacations(root, state, { back() { state.vacations = null; render(root); }, openRange }); return; }
    if (state.data) draw(root); else root.innerHTML = '<div data-timesheet class="muted">Загрузка…</div>';
    if (!state.data || state.key !== rangeKey() || state.version !== OB.state.version) load(root);
  }

  function draw(root) {
    const { data } = state, admin = OB.isAdmin(), edit = canEdit(), ready = state.key === rangeKey(), today = OB.today();
    const span = range(), days = listDays(span), totals = data.statuses.filter(s => s.total && (!s.archived || data.entries.some(e => e.status_id === s.id))), months = new Set(days.map(d => d.slice(0, 7))).size > 1, absolute = state.period?.kind === 'abs', year = !state.period && state.view === 'year', small = !year && days.length > 45, unit = state.view === 'year' ? ['Предыдущий год', 'Следующий год'] : state.view === 'quarter' ? ['Предыдущий квартал', 'Следующий квартал'] : ['Предыдущий месяц', 'Следующий месяц'], q = state.search.trim().toLowerCase();
    const users = data.users.filter(u => (!state.dept || u.department_ids.includes(Number(state.dept))) && (!q || u.display_name.toLowerCase().includes(q)));
    const cells = new Map(ready ? data.entries.map(e => [`${e.user_id}|${e.date}`, e]) : []), scroll = root.querySelector('.timesheet-scroll')?.scrollLeft || 0;
    root.innerHTML = `<div data-timesheet><div class="page-head"><div><h1>Табель учёта рабочего времени</h1><div class="desc">${!edit ? 'Табель открыт вам для просмотра.' : year ? 'Нажмите на месяц, чтобы открыть его и изменить записи.' : `Нажмите на день сотрудника, чтобы добавить или изменить запись. ${admin ? '' : 'Свои записи можно исправить в течение 24 часов, дальше — через администратора.'}`}</div></div>
        <div class="page-actions">${admin ? `<button class="btn" data-ts-settings>${OB.icon('settings', 15)} Настройки</button><button class="btn" data-ts-remove>${OB.icon('trash', 15)} Удалить</button>` : ''}<button class="btn" data-ts-vacations>${OB.icon('calendar', 15)} График отпусков</button><button class="btn" data-ts-file>${OB.icon('download', 15)} Сохранить в файл</button>${edit ? `<button class="btn btn-primary" data-ts-add>${OB.icon('plus', 16)} Добавить</button>` : ''}</div></div>
      <div class="filter-bar"><div class="row gap-4"><button class="btn btn-sm" data-ts-shift="-1" aria-label="${unit[0]}">${OB.icon('chevronLeft', 15)}</button><b class="timesheet-month" data-ts-title>${title(span)}</b><button class="btn btn-sm" data-ts-shift="1" aria-label="${unit[1]}">${OB.icon('chevronRight', 15)}</button></div>
        <div class="segmented">${VIEWS.map(([k, label]) => `<button data-ts-view="${k}" class="${!state.period && state.view === k ? 'active' : ''}">${label}</button>`).join('')}</div>
        <div class="row gap-4 wrap"><button class="btn btn-sm ${!state.period && state.view === 'month' && state.month === today.slice(0, 7) ? 'btn-soft' : ''}" data-ts-today>Текущий месяц</button>${data.settings.periods.map((p, i) => `<button class="btn btn-sm ${state.period?.name === p.name ? 'btn-soft' : ''}" data-ts-period="${i}" title="${OB.esc(periodText(p))}">${OB.esc(p.name)}</button>`).join('')}</div><select class="select" data-ts-dept aria-label="Отдел">${OB.optionsHTML(data.departments.map(d => ({ value: d.id, label: d.name })), state.dept, 'Все отделы')}</select>
        <div class="search-box"><span class="icon">${OB.icon('search', 15)}</span><input class="input" data-ts-search placeholder="Найти сотрудника…" value="${OB.esc(state.search)}"></div></div>
      <div class="row gap-12 wrap mb-12 small">${statuses().map(s => `<span class="row gap-6"><span class="ts-code" style="${codeStyle(s)}">${OB.esc(s.short)}</span>${OB.esc(s.name)}</span>`).join('')}</div>
      ${users.length ? `<div class="card timesheet-scroll"><table class="timesheet ${year ? 'by-year' : small ? 'small-days' : ''}"><thead><tr><th>Сотрудник</th>${year ? `<th class="ts-year">${monthsHead(state.month.slice(0, 4))}</th>` : days.map((d, i) => `<th class="${off(d)} ${d === today ? 'today' : ''} ${weekday(d) === 1 ? 'monday' : ''}" data-ts-day-head="${d}" title="${OB.esc(specialText(special(d)))}">${months && (!i || d.endsWith('-01')) ? `<em>${OB.MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3)}</em>` : ''}<i>${Number(d.slice(8))}</i><span>${WEEK[weekday(d) - 1]}</span></th>`).join('')}<th class="total">Дней</th><th class="total">Часов</th>${totals.map(s => `<th class="total" title="${OB.esc(`${s.name}: дней за период`)}"><span class="ts-code" style="${codeStyle(s)}">${OB.esc(s.short)}</span></th>`).join('')}</tr></thead><tbody>
        ${users.map(u => { const own = days.map(d => cells.get(`${u.id}|${d}`)).filter(Boolean); return `<tr><th><span class="row gap-6">${OB.avatar(u, 'sm')}<span>${OB.esc(u.display_name)}</span></span></th>${year ? `<td class="ts-year">${OB.yearTrack(state.month.slice(0, 4), runs(own, days), u.display_name)}</td>` : days.map(d => { const e = cells.get(`${u.id}|${d}`), s = e && statusOf(e.status_id); return `<td class="${off(d)} ${d === today ? 'today' : ''}"><button type="button" data-ts-user="${u.id}" data-ts-date="${d}" ${e ? `data-ts-entry="${e.id}" class="ts-code ${e.comment ? 'noted' : ''}" style="${codeStyle(s)}" title="${OB.esc(`${s.name}, ${hours(e.minutes)} ч${e.comment ? '\n' + e.comment : ''}`)}"` : ''} aria-label="${OB.esc(`${u.display_name}, ${OB.fmtDate(d)}: ${e ? s.name : 'нет записи'}`)}">${e ? OB.esc(s.short) : ''}</button></td>`; }).join('')}<td class="total" data-ts-days>${own.filter(e => statusOf(e.status_id).counts).length}</td><td class="total" data-ts-hours>${hours(own.reduce((n, e) => n + e.minutes, 0))}</td>${totals.map(s => `<td class="total" data-ts-total="${s.id}">${own.filter(e => e.status_id === s.id).length || ''}</td>`).join('')}</tr>`; }).join('')}
      </tbody></table></div>` : OB.emptyState('users', 'Сотрудники не найдены', 'Измените отдел или поисковый запрос.')}
      ${edit ? `<details class="card card-pad mt-16" data-ts-log ${state.log ? 'open' : ''}><summary><b>Журнал правок</b> <span class="muted small">кто, что и когда менял в табеле</span></summary><div data-ts-log-body class="mt-12"></div></details>` : ''}</div>`;
    const table = root.querySelector('.timesheet-scroll'); if (table) table.scrollLeft = scroll;
    const on = (sel, fn) => root.querySelectorAll(sel).forEach(b => b.onclick = () => fn(b));
    const logBox = root.querySelector('[data-ts-log]'); logBox?.addEventListener('toggle', () => { if (logBox.open === !!state.log) return; state.log = logBox.open ? { entries: null } : null; if (state.log) loadLog(root); }); drawLog(root);
    on('[data-ts-shift]', (b) => { if (absolute) { state.month = (b.dataset.tsShift < 0 ? span.from : span.to).slice(0, 7); state.period = null; } shift(Number(b.dataset.tsShift) * (state.period ? 1 : VIEWS.find(v => v[0] === state.view)[2])); render(root); }); on('[data-ts-today]', () => { state.period = null; state.view = 'month'; state.month = today.slice(0, 7); render(root); });
    on('[data-ts-view]', (b) => { state.period = null; state.view = b.dataset.tsView; render(root); });
    const openMonth = (month) => { state.period = null; state.view = 'month'; state.month = month; render(root); };
    on('[data-ts-month]', (b) => openMonth(b.dataset.tsMonth));
    root.querySelectorAll('.timesheet .ts-track[data-year]').forEach(t => t.onclick = (e) => { const r = t.getBoundingClientRect(), [first] = days; openMonth(OB.toDateStr(OB.addDays(first, Math.min(days.length - 1, Math.max(0, Math.floor((e.clientX - r.left) / r.width * days.length))))).slice(0, 7)); });
    on('[data-ts-vacations]', () => { state.vacations = { year: Number(state.month.slice(0, 4)), mode: 'table', data: null }; render(root); }); on('[data-ts-file]', () => openFile(root));
    on('[data-ts-period]', (b) => { state.period = data.settings.periods[Number(b.dataset.tsPeriod)]; state.month = today.slice(0, 7); render(root); });
    on('[data-ts-add]', () => openAdd(root, {})); on('[data-ts-remove]', () => openRemove(root)); on('[data-ts-settings]', () => openSettings(root));
    on('[data-ts-date]', (b) => { const e = data.entries.find(x => x.id === Number(b.dataset.tsEntry)); if (e) openEntry(root, e); else if (edit) openAdd(root, { user: Number(b.dataset.tsUser), date: b.dataset.tsDate }); });
    root.querySelector('[data-ts-dept]').onchange = (e) => { state.dept = e.target.value; draw(root); };
    root.querySelector('[data-ts-search]').oninput = OB.debounce((e) => { state.search = e.target.value; draw(root); const i = root.querySelector('[data-ts-search]'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250);
  }
  const monthsHead = (year) => OB.yearMonths(year).map(m => `<button type="button" data-ts-month="${m.key}" style="left:${m.left}%;width:${m.width}%" title="Открыть месяц">${OB.MONTHS[m.month - 1].slice(0, 3)}</button>`).join('');
  /** Подряд идущие дни с одним статусом. Выходные без записей полосу не разрывают. */
  function runs(own, days) {
    const by = new Map(own.map(e => [e.date, e])), out = []; let cur = null, gap = 0;
    for (const d of days) {
      const e = by.get(d);
      if (e && cur && cur.id === e.status_id) { cur.to = d; cur.count++; gap = 0; } else if (e) { cur = { id: e.status_id, from: d, to: d, count: 1 }; out.push(cur); gap = 0; } else if (cur && (!isOff(d) || ++gap > 10)) cur = null;
    }
    return out.map(r => { const s = statusOf(r.id); return { from: r.from, to: r.to, color: s.color, label: s.short, title: `${s.name}: ${fullDate(r.from)}${r.to !== r.from ? ' — ' + fullDate(r.to) : ''}, записей: ${r.count}` }; });
  }
  const off = (d) => `${isOff(d) ? 'off' : ''} ${cut(d) ? 'short' : ''}`;
  const periodText = (p) => (p.kind === 'abs' ? `С ${fullDate(p.from)} по ${fullDate(p.to)}` : `С ${p.from_day} числа ${p.to_day ? `по ${p.to_day}` : 'до конца месяца'}`);

  // ---------- журнал правок ----------
  const ACTIONS = { add: 'добавил(а)', update: 'изменил(а)', delete: 'удалил(а)', settings: 'настройки' };
  async function loadLog(root, more = false) {
    const log = state.log; if (!log) return; const prev = more ? log.entries : [], p = new URLSearchParams({ limit: 50 }), { from, to } = range();
    if (!state.logAll) { p.set('from', from); p.set('to', to); } if (prev.length) p.set('before', prev[prev.length - 1].id);
    try { const r = await OB.api('GET', '/api/timesheet/log?' + p); if (state.log !== log) return; log.entries = prev.concat(r.entries); log.hasMore = r.hasMore; drawLog(root); } catch (e) { OB.error(e); }
  }
  function drawLog(root) {
    const box = root.querySelector('[data-ts-log-body]'), log = state.log; if (!box || !log) return;
    if (!log.entries) { box.innerHTML = '<div class="muted small">Загрузка…</div>'; return; }
    const when = (e) => (e.date_from ? fullDate(e.date_from) + (e.date_to !== e.date_from ? ' — ' + fullDate(e.date_to) : '') : '');
    box.innerHTML = `<div class="segmented mb-12"><button class="${state.logAll ? '' : 'active'}" data-ts-log-all="">За показанный период</button><button class="${state.logAll ? 'active' : ''}" data-ts-log-all="1">За всё время</button></div>
      ${log.entries.length ? `<div class="table-scroll"><table class="data-table"><thead><tr><th>Когда</th><th>Кто</th><th>Что сделал</th><th>Сотрудник</th><th>Дни</th><th>Подробности</th></tr></thead><tbody>${log.entries.map(e => `<tr data-ts-log-row="${e.id}"><td class="nowrap small">${OB.fmtDateTime(e.created_at)}</td><td>${OB.actorHTML(e.actor_name, e.admin_name)}</td><td>${ACTIONS[e.action] || OB.esc(e.action)}</td><td>${OB.esc(e.user_name || '—')}</td><td class="nowrap small">${when(e) || '—'}</td><td class="small" style="min-width:220px;overflow-wrap:anywhere">${OB.esc(e.details)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="muted small">Правок нет.</div>'}
      ${log.hasMore ? '<button class="btn btn-sm mt-12" data-ts-log-more>Показать ещё</button>' : ''}`;
    box.querySelectorAll('[data-ts-log-all]').forEach(b => b.onclick = () => { state.logAll = !!b.dataset.tsLogAll; state.log = { entries: null }; drawLog(root); loadLog(root); });
    box.querySelector('[data-ts-log-more]')?.addEventListener('click', () => loadLog(root, true));
  }
  const codeStyle = (s) => `background:${OB.hexToRgba(s.color, .16)};--c:${OB.esc(s.color)}`;
  const statusField = (id) => `<select class="select" data-ts-status>${OB.optionsHTML(statuses().concat(state.data.statuses.filter(s => s.archived && s.id === id)).map(s => ({ value: s.id, label: `${s.short} — ${s.name}` })), id)}</select>`;
  const done = (r) => `Записано дней: ${r.created + r.replaced}, часов: ${hours(r.minutes)}${r.skipped ? `. Пропущено: ${r.skipped} — эти дни уже заполнены` : ''}`;

  /** Кнопка отмечает всех, кто сейчас виден в таблице: с учётом отдела и поиска. */
  const pickShown = (people) => `<button type="button" class="link-btn small mt-4" data-ts-shown>Отметить всех показанных (${people.length})</button>`;
  function shownPeople() { const q = state.search.trim().toLowerCase(); return state.data.users.filter(u => (!state.dept || u.department_ids.includes(Number(state.dept))) && (!q || u.display_name.toLowerCase().includes(q))); }
  function bindShown(el, people) {
    el.querySelector('[data-ts-shown]').onclick = () => { const ids = new Set(people.map(u => String(u.id))), boxes = [...el.querySelectorAll('[data-picker="ts-users"] input[type="checkbox"]')].filter(i => ids.has(i.value)), all = boxes.every(i => i.checked); boxes.forEach(i => { i.checked = !all; }); (boxes[0] || el.querySelector('[data-picker="ts-users"]')).dispatchEvent(new Event('change', { bubbles: true })); };
  }

  function openRemove(root) {
    const { from, to } = range(), today = OB.today(), start = today >= from && today <= to ? today : from, people = shownPeople();
    const items = state.data.users.map(u => ({ value: u.id, label: u.display_name, html: `${OB.avatar(u, 'sm')}<span>${OB.esc(u.display_name)}${u.active ? '' : ' <span class="muted small">отключён</span>'}</span>` }));
    OB.openModal({
      title: 'Удалить из табеля', size: 'md',
      body: `<div class="form-grid"><div class="field span-2"><label>Сотрудники <span class="req">*</span></label>${OB.pickerHTML('ts-users', items, [], { empty: 'Выберите одного или нескольких' })}${pickShown(people)}</div>
        <div class="field"><label>Дата или начало периода <span class="req">*</span></label><input type="date" class="input" data-ts-from value="${start}"></div><div class="field"><label>Конец периода</label><input type="date" class="input" data-ts-to></div>
        <div class="field span-2"><label>Какие записи</label><select class="select" data-ts-only>${OB.optionsHTML(state.data.statuses.map(s => ({ value: s.id, label: `Только ${s.short} — ${s.name}` })), '', 'Все')}</select></div></div><div class="alert alert-info mt-12"><div data-ts-preview>Выберите сотрудников и дни.</div></div>`,
      footer: '<button class="btn" data-close-modal>Отмена</button><button class="btn btn-danger" data-ts-delete-range disabled>Удалить</button>',
      onMount(el, close) {
        const get = (k) => el.querySelector(`[data-ts-${k}]`), go = get('delete-range'); let seq = 0, found = null;
        const body = () => ({ user_ids: OB.readPicker(el, 'ts-users') || [], from: get('from').value, to: get('to').value || null, status_id: get('only').value || null });
        const preview = async () => {
          const b = body(), n = ++seq; go.disabled = true;
          if (!b.user_ids.length || !b.from) { get('preview').textContent = 'Выберите сотрудников и дни.'; return; }
          try { const r = await OB.api('POST', '/api/timesheet/entries/delete', { ...b, preview: true }); if (n !== seq) return; found = r; go.disabled = !r.count; get('preview').textContent = r.count ? `Будет удалено записей: ${r.count}, часов: ${hours(r.minutes)}, сотрудников: ${r.people}.` : 'В эти дни записей нет.'; } catch (e) { if (n === seq) get('preview').textContent = e.message; }
        };
        for (const k of ['from', 'to', 'only']) get(k).onchange = preview; el.querySelector('[data-picker="ts-users"]').addEventListener('change', () => setTimeout(preview)); bindShown(el, people);
        go.onclick = async () => {
          if (!await OB.confirm({ title: 'Удалить записи табеля?', text: `Записей: ${found.count}, сотрудников: ${found.people}. Вернуть их нельзя.`, confirmText: 'Удалить' })) return;
          try { const r = await OB.api('POST', '/api/timesheet/entries/delete', body()); close(); await reload(root); OB.success(`Удалено записей: ${r.count}`); } catch (e) { OB.error(e); }
        };
      },
    });
  }

  // ---------- сохранение в файл ----------
  function openFile(root) {
    const { from, to } = range(), people = shownPeople(), items = state.data.users.map(u => ({ value: u.id, label: u.display_name, html: `${OB.avatar(u, 'sm')}<span>${OB.esc(u.display_name)}</span>` }));
    OB.openModal({
      title: 'Сохранить табель в файл', size: 'md',
      body: `<div class="form-grid"><div class="field span-2"><label>Сотрудники <span class="req">*</span></label>${OB.pickerHTML('ts-users', items, people.map(u => u.id), { empty: 'Выберите одного или нескольких' })}${pickShown(people)}</div>
        <div class="field"><label>Начало периода <span class="req">*</span></label><input type="date" class="input" data-ts-from value="${from}"></div><div class="field"><label>Конец периода <span class="req">*</span></label><input type="date" class="input" data-ts-to value="${to}"></div>
        <div class="field span-2"><label>Формат</label><select class="select" data-ts-format><option value="xlsx">Excel (.xlsx)</option><option value="pdf">PDF</option></select></div></div><div class="muted small mt-12">Период может быть прошедшим или будущим, до года.</div>`,
      footer: `<button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-ts-save>${OB.icon('download', 15)} Сохранить</button>`,
      onMount(el, close) {
        const get = (k) => el.querySelector(`[data-ts-${k}]`); bindShown(el, people);
        get('save').onclick = async (e) => {
          const ids = OB.readPicker(el, 'ts-users') || [], a = get('from').value, b = get('to').value, format = get('format').value;
          if (!ids.length || !a || !b) { OB.toast(ids.length ? 'Укажите начало и конец периода' : 'Выберите сотрудников', 'error'); return; }
          e.target.disabled = true;
          try {
            const data = await OB.api('GET', `/api/timesheet?from=${a}&to=${b}`), chosen = state.data.users.filter(u => ids.includes(u.id));
            const model = { from: a, to: b, days: listDays({ from: a, to: b }), users: chosen, entries: data.entries.filter(x => ids.includes(x.user_id)), statuses: data.statuses, isOff, cut, dept: state.data.departments.find(d => String(d.id) === state.dept)?.name || '' };
            OB.download(`Табель ${a} — ${b}.${format}`, format === 'pdf' ? await OB.timesheetPdf(model) : OB.timesheetXlsx(model)); close();
          } catch (err) { e.target.disabled = false; OB.error(err); }
        };
      },
    });
  }
  /** Показывает в табеле месяц, с которого начинается отпуск. */
  function openRange(root, date) { state.vacations = null; state.period = null; state.view = 'month'; state.month = date.slice(0, 7); render(root); }

  function openAdd(root, { user, date }) {
    const conf = state.data.settings, { from: first, to: last } = range(), today = OB.today(), start = date || (today >= first && today <= last ? today : first), people = shownPeople().filter(u => u.active);
    const items = state.data.users.filter(u => u.active).map(u => ({ value: u.id, label: u.display_name, html: `${OB.avatar(u, 'sm')}<span>${OB.esc(u.display_name)}</span>` }));
    OB.openModal({
      title: 'Добавить в табель', size: 'md',
      body: `<div class="form-grid"><div class="field span-2"><label>Сотрудник <span class="req">*</span></label>${OB.pickerHTML('ts-users', items, user ? [user] : [], { empty: 'Выберите одного или нескольких' })}${pickShown(people)}</div>
        <div class="field"><label>Дата или начало периода <span class="req">*</span></label><input type="date" class="input" data-ts-from value="${start}"></div><div class="field"><label>Конец периода</label><input type="date" class="input" data-ts-to></div>
        <div class="field"><label>Статус посещения</label>${statusField(statuses()[0]?.id)}</div><div class="field"><label>Часов в день</label><input type="number" class="input" data-ts-hours min="0" max="24" step="0.5"></div>
        <div class="field span-2"><label>Комментарий</label><textarea class="textarea" rows="2" data-ts-comment maxlength="2000" placeholder="Например, куда командировка"></textarea></div>
        <div class="field span-2"><label class="checkbox"><input type="checkbox" data-ts-replace><span>Заменить записи, которые уже есть в эти дни</span></label></div></div><div class="alert alert-info mt-12"><div data-ts-preview></div></div>`,
      footer: '<button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-ts-save>Добавить</button>',
      onMount(el, close) {
        const get = (k) => el.querySelector(`[data-ts-${k}]`);
        const counting = () => !!statuses().find(x => x.id === Number(get('status').value))?.counts;
        const vacation = () => !!statuses().find(x => x.id === Number(get('status').value))?.vacation;
        const preview = () => {
          const from = get('from').value, to = get('to').value || from, per = Number(get('hours').value) || 0;
          if (!from || to < from) { get('preview').textContent = from ? 'Конец периода раньше начала.' : 'Укажите дату.'; return; }
          const single = from === to, vac = vacation(), days = single ? [from] : listDays({ from, to }).filter(d => vac || !isOff(d)), short = single || !counting() ? [] : days.filter(cut), n = OB.readPicker(el, 'ts-users')?.length || 0;
          const total = days.reduce((sum, d) => sum + (vac && !single && isOff(d) ? 0 : single || !counting() ? per : Math.max(0, per - cut(d) / 60)), 0), mark = single ? specialText(special(from)) : '';
          get('preview').textContent = `${single ? fullDate(from) : `${vac ? 'Календарных' : 'Рабочих'} дней: ${days.length}`} · ${(Math.round(total * 10) / 10).toLocaleString('ru-RU')} ч${n > 1 ? ` каждому, сотрудников: ${n}` : ''}${single ? '' : vac ? '. Выходные входят в отпуск.' : '. Выходные пропускаются.'}${short.length ? ` Сокращённых дней: ${short.length}, часы в них уменьшены.` : ''}${mark ? `. ${mark}` : ''}`;
        };
        // В один день подставляется его норма, в диапазоне — обычная: сокращённые дни уменьшатся сами.
        const auto = () => { const from = get('from').value, to = get('to').value || from; get('hours').value = counting() ? (from && from === to ? norm(from) : conf.hours) : 0; preview(); };
        get('status').onchange = auto; get('from').onchange = auto; get('to').onchange = auto; get('hours').oninput = preview; el.querySelector('[data-picker="ts-users"]').addEventListener('change', () => setTimeout(preview)); bindShown(el, people); auto();
        get('save').onclick = async (e) => {
          const body = { user_ids: OB.readPicker(el, 'ts-users'), from: get('from').value, to: get('to').value || null, status_id: Number(get('status').value), hours: get('hours').value, comment: get('comment').value, replace: get('replace').checked };
          if (!body.user_ids.length || !body.from) { OB.toast(body.from ? 'Выберите сотрудника' : 'Укажите дату', 'error'); return; }
          e.target.disabled = true;
          try { const r = await OB.api('POST', '/api/timesheet/entries', body); close(); if (body.from < first || body.from > last) { state.period = null; state.month = body.from.slice(0, 7); } await reload(root); OB.toast(done(r), r.created + r.replaced ? 'success' : 'error', 6000); } catch (err) { e.target.disabled = false; OB.error(err); }
        };
      },
    });
  }

  function openEntry(root, e) {
    const u = state.data.users.find(x => x.id === e.user_id), admin = OB.isAdmin(), view = !canEdit(), ro = e.locked ? 'disabled' : '';
    OB.openModal({
      title: u.display_name, sub: `${fullDate(e.date)}, ${WEEK[weekday(e.date) - 1]}`, size: 'md',
      body: `<div class="form-grid"><div class="field"><label>Статус посещения</label>${statusField(e.status_id).replace('<select', `<select ${ro}`)}</div><div class="field"><label>Часов</label><input type="number" class="input" data-ts-hours min="0" max="24" step="0.5" value="${e.minutes / 60}" ${ro}></div>
        <div class="field span-2"><label>Комментарий</label><textarea class="textarea" rows="3" data-ts-comment maxlength="2000" ${ro}>${OB.esc(e.comment)}</textarea></div></div>
        <div class="muted small mt-12">Добавлено: ${OB.esc(e.created_name)}, ${OB.fmtDateTime(e.created_at)}${e.updated_at !== e.created_at ? `<br>Изменено: ${OB.esc(e.updated_name)}, ${OB.fmtDateTime(e.updated_at)}` : ''}</div>${e.locked && !view ? `<div class="alert alert-info mt-12">${OB.icon('lock', 16)}<div>Прошло больше 24 часов: изменить запись может только администратор.</div></div>` : ''}`,
      footer: `${admin ? `<button class="btn btn-danger-soft left" data-ts-delete>${OB.icon('trash', 14)} Удалить</button>` : ''}<button class="btn" data-close-modal>${e.locked ? 'Закрыть' : 'Отмена'}</button>${e.locked ? '' : '<button class="btn btn-primary" data-ts-save>Сохранить</button>'}`,
      onMount(el, close) {
        const get = (k) => el.querySelector(`[data-ts-${k}]`), send = async (method, body, text) => { try { await OB.api(method, '/api/timesheet/entries/' + e.id, body); close(); await reload(root); OB.success(text); } catch (err) { OB.error(err); } };
        get('status').onchange = () => { const s = statuses().find(x => x.id === Number(get('status').value)); if (s) get('hours').value = s.counts ? norm(e.date) : 0; };
        get('save')?.addEventListener('click', () => send('PATCH', { status_id: Number(get('status').value), hours: get('hours').value, comment: get('comment').value }, 'Запись изменена'));
        get('delete')?.addEventListener('click', async () => { if (await OB.confirm({ title: 'Удалить запись?', text: 'Вернуть её нельзя.', confirmText: 'Удалить' })) send('DELETE', undefined, 'Запись удалена'); });
      },
    });
  }

  function openSettings(root) {
    const { settings, editor_ids } = state.data, people = OB.state.users.filter(u => u.active && u.role !== 'admin');
    const row = (s = {}) => `<div class="ts-status-row" data-ts-row="${s.id || ''}"><input type="color" data-k="color" value="${OB.esc(s.color || '#0891b2')}" aria-label="Цвет"><input class="input" data-k="short" maxlength="4" value="${OB.esc(s.short || '')}" placeholder="Я" aria-label="Краткое название"><input class="input" data-k="name" maxlength="60" value="${OB.esc(s.name || '')}" placeholder="Название" aria-label="Название статуса"><label class="checkbox" title="Засчитывать рабочие часы"><input type="checkbox" data-k="counts" ${s.counts || !s.name ? 'checked' : ''}><span>часы</span></label><label class="checkbox" title="Показывать в конце таблицы столбец с числом таких дней"><input type="checkbox" data-k="total" ${s.total ? 'checked' : ''}><span>итог</span></label><label class="checkbox" title="Учитывать в графике отпусков"><input type="checkbox" data-k="vacation" ${s.vacation ? 'checked' : ''}><span>отпуск</span></label><button type="button" class="icon-btn" data-ts-drop aria-label="Убрать статус" title="Убрать">${OB.icon('trash', 15)}</button></div>`;
    const drop = '<button type="button" class="icon-btn" data-ts-drop aria-label="Убрать" title="Убрать">' + OB.icon('trash', 15) + '</button>';
    const dayRow = (x = {}) => `<div class="ts-day-row" data-ts-row><input type="date" class="input" data-k="date" value="${x.date || ''}" aria-label="Дата"><select class="select" data-k="kind" aria-label="Вид дня">${OB.optionsHTML([{ value: 'off', label: 'Выходной' }, { value: 'short', label: 'Сокращённый' }], x.kind || 'off')}</select>
      <span class="row gap-4 ts-cut ${x.kind === 'short' ? '' : 'hidden'}">на <input type="number" class="input" data-k="h" min="0" max="23" value="${x.kind === 'short' ? Math.floor(x.minutes / 60) : 1}" aria-label="Часов"> ч <input type="number" class="input" data-k="m" min="0" max="59" value="${x.kind === 'short' ? x.minutes % 60 : 0}" aria-label="Минут"> мин</span><input class="input ts-note" data-k="note" maxlength="100" value="${OB.esc(x.note || '')}" placeholder="Например, праздник" aria-label="Пояснение">${drop}</div>`;
    const periodRow = (p = { kind: 'rel', from_day: 1 }) => `<div class="ts-period-row" data-ts-row><input class="input" data-k="name" maxlength="30" value="${OB.esc(p.name || '')}" placeholder="Название кнопки" aria-label="Название периода"><select class="select" data-k="kind" aria-label="Вид периода">${OB.optionsHTML([{ value: 'rel', label: 'Числа месяца' }, { value: 'abs', label: 'Точные даты' }], p.kind)}</select>
      <span class="row gap-4 ts-rel ${p.kind === 'rel' ? '' : 'hidden'}">с <input type="number" class="input" data-k="from_day" min="1" max="31" value="${p.from_day || 1}" aria-label="С какого числа"> по <input type="number" class="input" data-k="to_day" min="1" max="31" value="${p.to_day || ''}" placeholder="конец" aria-label="По какое число"></span>
      <span class="row gap-4 ts-abs ${p.kind === 'abs' ? '' : 'hidden'}">с <input type="date" class="input" data-k="from" value="${p.from || ''}" aria-label="Начало периода"> по <input type="date" class="input" data-k="to" value="${p.to || ''}" aria-label="Конец периода"></span>${drop}</div>`;
    OB.openModal({
      title: 'Настройки табеля', size: 'lg',
      body: `<div class="form-grid"><div class="field span-2"><label>Рабочие дни</label><div class="row gap-12 wrap">${WEEK.map((d, i) => `<label class="checkbox"><input type="checkbox" data-ts-day value="${i + 1}" ${settings.work_days.includes(i + 1) ? 'checked' : ''}><span>${d}</span></label>`).join('')}</div></div>
        <div class="field"><label>Рабочих часов в дне</label><input type="number" class="input" data-ts-hours min="0.5" max="24" step="0.5" value="${settings.hours}"></div><div class="field"><label>Отдел, который показывать сразу</label><select class="select" data-ts-default>${OB.optionsHTML(state.data.departments.map(d => ({ value: d.id, label: d.name })), settings.default_department_id, 'Все отделы')}</select></div>
        <div class="field span-2"><label>Особые дни</label><div data-ts-days-list>${settings.special.map(dayRow).join('')}</div><button type="button" class="btn btn-sm mt-8" data-ts-more-day>${OB.icon('plus', 14)} Добавить дату</button><span class="hint">Выходной пропускается при заполнении периода. В сокращённый день норма у всех меньше на указанное время; уже внесённые записи с полной нормой этого дня пересчитаются.</span></div>
        <div class="field span-2"><label>Кнопки периодов, не больше четырёх</label><div data-ts-periods>${settings.periods.map(periodRow).join('')}</div><button type="button" class="btn btn-sm mt-8" data-ts-more-period>${OB.icon('plus', 14)} Добавить период</button><span class="hint">«Числа месяца» отсчитываются в текущем месяце: пустое «по» означает конец месяца.</span></div>
        <div class="field span-2"><label>Статусы посещения</label><div data-ts-rows>${statuses().map(row).join('')}</div><button type="button" class="btn btn-sm mt-8" data-ts-more>${OB.icon('plus', 14)} Добавить статус</button><span class="hint">Отметка «часы»: за такие дни засчитываются рабочие часы. Отметка «итог»: в конце таблицы появится столбец с числом таких дней. Отметка «отпуск»: дни попадают в график отпусков и считаются календарными. Убранный статус остаётся в прежних записях.</span></div>
        <div class="field span-2"><label>Кто ведёт табель, кроме администраторов</label>${OB.pickerHTML('ts-editors', OB.userItems(people), editor_ids || [], { empty: 'Только администраторы' })}</div>
        <div class="field span-2"><label>Кто может смотреть табель без права правки</label><label class="checkbox mb-8"><input type="checkbox" data-ts-view-all ${state.data.view_all ? 'checked' : ''}><span>Все сотрудники</span></label><div data-ts-viewers class="${state.data.view_all ? 'hidden' : ''}">${OB.pickerHTML('ts-viewers', OB.userItems(people), state.data.viewer_ids || [], { empty: 'Никто' })}</div><span class="hint">Они видят записи всех сотрудников с комментариями, график отпусков и могут сохранить их в файл. Журнал правок им не показывается.</span></div></div>`,
      footer: '<button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-ts-save>Сохранить</button>',
      onMount(el, close) {
        const rows = el.querySelector('[data-ts-rows]'); el.querySelector('[data-ts-more]').onclick = () => { rows.insertAdjacentHTML('beforeend', row()); rows.lastElementChild.querySelector('[data-k="short"]').focus(); };
        const dayList = el.querySelector('[data-ts-days-list]'), periods = el.querySelector('[data-ts-periods]'), morePeriod = el.querySelector('[data-ts-more-period]');
        const limit = () => { morePeriod.disabled = periods.children.length >= 4; }; limit();
        for (const list of [rows, dayList, periods]) list.onclick = (e) => { e.target.closest('[data-ts-drop]')?.closest('[data-ts-row]').remove(); limit(); };
        el.querySelector('[data-ts-more-day]').onclick = () => { dayList.insertAdjacentHTML('beforeend', dayRow()); dayList.lastElementChild.querySelector('input').focus(); };
        morePeriod.onclick = () => { periods.insertAdjacentHTML('beforeend', periodRow()); periods.lastElementChild.querySelector('input').focus(); limit(); };
        const toggle = (e, sel, value) => { if (e.target.dataset.k === 'kind') e.target.closest('[data-ts-row]').querySelector(sel).classList.toggle('hidden', e.target.value !== value); };
        dayList.onchange = (e) => toggle(e, '.ts-cut', 'short'); periods.onchange = (e) => { toggle(e, '.ts-rel', 'rel'); toggle(e, '.ts-abs', 'abs'); };
        el.querySelector('[data-ts-view-all]').onchange = (e) => el.querySelector('[data-ts-viewers]').classList.toggle('hidden', e.target.checked);
        el.querySelector('[data-ts-save]').onclick = async () => {
          const list = [...rows.children].map(r => { const k = (n) => r.querySelector(`[data-k="${n}"]`); return { id: Number(r.dataset.tsRow) || null, name: k('name').value.trim(), short: k('short').value.trim(), color: k('color').value, counts: k('counts').checked, total: k('total').checked, vacation: k('vacation').checked }; });
          const read = (list, make) => [...list.children].map(r => make((n) => r.querySelector(`[data-k="${n}"]`).value));
          const extra = {
            default_department_id: Number(el.querySelector('[data-ts-default]').value) || null,
            special: read(dayList, k => ({ date: k('date'), kind: k('kind'), minutes: Number(k('h')) * 60 + Number(k('m')), note: k('note').trim() })),
            periods: read(periods, k => (k('kind') === 'abs' ? { name: k('name').trim(), kind: 'abs', from: k('from'), to: k('to') } : { name: k('name').trim(), kind: 'rel', from_day: Number(k('from_day')), to_day: Number(k('to_day')) || null })),
          };
          try { await OB.api('PUT', '/api/timesheet/settings', { work_days: [...el.querySelectorAll('[data-ts-day]:checked')].map(i => Number(i.value)), hours: el.querySelector('[data-ts-hours]').value, statuses: list, editor_ids: OB.readPicker(el, 'ts-editors'), viewer_ids: OB.readPicker(el, 'ts-viewers'), view_all: el.querySelector('[data-ts-view-all]').checked, ...extra }); if (extra.default_department_id !== settings.default_department_id) state.dept = null; close(); await reload(root); OB.success('Настройки сохранены'); } catch (e) { OB.error(e); }
        };
      },
    });
  }
  OB.views.timesheet = { render };
})();
