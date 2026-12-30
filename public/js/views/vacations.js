// График отпусков на год: таблица или календарь. Открывается из табеля.
(function () {
  'use strict';
  const OB = window.Orbita;
  const fmt = (d) => d.split('-').reverse().join('.');
  let seq = 0;

  /** state — состояние табеля: отдел у них общий. state.vacations = { year, mode, data }. */
  OB.renderVacations = function (root, state, { back, openRange }) {
    const view = state.vacations, again = () => { if (state.vacations === view && root.isConnected) OB.renderVacations(root, state, { back, openRange }); };
    async function load() {
      const n = ++seq, year = view.year, version = OB.state.version;
      try { const data = await OB.api('GET', '/api/timesheet/vacations?year=' + year); if (n !== seq) return; Object.assign(view, { data, version }); again(); } catch (e) { if (n === seq) OB.error(e); }
    }
    if (!view.data || view.data.year !== view.year || view.version !== OB.state.version) load();
    if (!view.data) { root.innerHTML = '<div data-vacations class="muted">Загрузка…</div>'; return; }
    const { data } = view, dept = data.departments.find(d => String(d.id) === state.dept), people = data.users.filter(u => !dept || u.department_ids.includes(dept.id)), ready = data.year === view.year;
    const nameOf = (id) => data.users.find(u => u.id === id)?.full_name, heads = (d) => d.head_ids.map(nameOf).filter(Boolean).join(', ');
    const model = { year: data.year, users: people, color: data.statuses[0]?.color, dept: dept ? dept.name : 'все отделы', heads: (dept ? heads(dept) : data.departments.filter(d => d.head_ids.length).map(d => `${d.name} — ${heads(d)}`).join('; ')) || '—' };
    const table = OB.vacationTable(model), cell = (x) => (x && x.date ? fmt(x.date) : OB.esc(x));
    const body = view.mode === 'table'
      ? `<div class="table-wrap"><div class="table-scroll"><table class="data-table vac-table"><thead><tr>${table.head.map(h => `<th>${OB.esc(h)}</th>`).join('')}</tr></thead><tbody>${table.rows.map((r, i) => `<tr data-vac-row="${people[i].id}">${r.map(x => `<td>${cell(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`
      : `<div class="card timesheet-scroll"><table class="timesheet by-year"><thead><tr><th>ФИО сотрудника</th><th class="total">Дней</th><th class="ts-year">${OB.yearMonths(data.year).map(m => `<button type="button" tabindex="-1" style="left:${m.left}%;width:${m.width}%">${OB.MONTHS[m.month - 1].slice(0, 3)}</button>`).join('')}</th></tr></thead><tbody>
        ${people.map(u => `<tr data-vac-row="${u.id}"><th>${OB.esc(u.full_name)}</th><td class="total">${u.total || '—'}</td><td class="ts-year">${OB.yearTrack(data.year, u.segments.map(s => ({ from: s.from, to: s.to, color: model.color, label: s.days, title: `${fmt(s.from)} — ${fmt(s.to)}, дней: ${s.days}` })), u.full_name)}</td></tr>`).join('')}</tbody></table></div>`;
    root.innerHTML = `<div data-vacations><div class="page-head"><div><button class="link-btn small mb-8" data-vac-back>${OB.icon('chevronLeft', 13)} К табелю</button><h1>График отпусков</h1><div class="desc">Строится по дням табеля со статусами отпуска${data.statuses.length ? `: ${data.statuses.map(s => OB.esc(s.name)).join(', ')}` : ''}.</div></div>
        <div class="page-actions">${OB.isAdmin() && dept ? `<button class="btn" data-vac-heads>${OB.icon('users', 15)} Руководители</button>` : ''}<button class="btn" data-vac-file="xlsx">${OB.icon('download', 15)} Excel</button><button class="btn" data-vac-file="pdf">${OB.icon('download', 15)} PDF</button></div></div>
      <div class="filter-bar"><div class="row gap-4"><button class="btn btn-sm" data-vac-shift="-1" aria-label="Предыдущий год">${OB.icon('chevronLeft', 15)}</button><b class="timesheet-month" data-vac-year>${view.year} год</b><button class="btn btn-sm" data-vac-shift="1" aria-label="Следующий год">${OB.icon('chevronRight', 15)}</button></div>
        <div class="segmented">${[['table', 'Таблица'], ['calendar', 'Календарь']].map(([k, label]) => `<button data-vac-mode="${k}" class="${view.mode === k ? 'active' : ''}">${label}</button>`).join('')}</div>
        <select class="select" data-ts-dept aria-label="Отдел">${OB.optionsHTML(data.departments.map(d => ({ value: d.id, label: d.name })), state.dept, 'Все отделы')}</select></div>
      ${data.statuses.length ? '' : `<div class="alert alert-info mb-12">${OB.icon('info', 16)}<div>Нет статуса отпуска. Администратор отмечает его в настройках табеля галочкой «отпуск».</div></div>`}
      <div class="vac-head" data-vac-head><h2>График отпусков на ${data.year} год</h2><div>Отдел: ${OB.esc(model.dept)}</div><div>Руководители: ${OB.esc(model.heads)}</div></div>
      <div ${ready ? '' : 'style="opacity:.5"'}>${people.length ? body : OB.emptyState('users', 'В отделе нет сотрудников', 'Выберите другой отдел.')}</div></div>`;
    const on = (sel, fn) => root.querySelectorAll(sel).forEach(b => b.onclick = () => fn(b));
    on('[data-vac-back]', back); on('[data-vac-shift]', (b) => { const y = view.year + Number(b.dataset.vacShift); if (y < 1900 || y > 2199) return; view.year = y; again(); }); on('[data-vac-mode]', (b) => { view.mode = b.dataset.vacMode; again(); });
    root.querySelector('[data-ts-dept]').onchange = (e) => { state.dept = e.target.value; again(); };
    root.querySelectorAll('.ts-seg').forEach(s => { s.style.cursor = 'pointer'; s.onclick = () => openRange(root, s.dataset.seg); });
    on('[data-vac-file]', async (b) => {
      if (!ready) return; const kind = b.dataset.vacFile; b.disabled = true;
      try { OB.download(`График отпусков ${data.year}${dept ? ' — ' + dept.name : ''}.${kind}`, kind === 'pdf' ? await OB.vacationsPdf(model, view.mode) : OB.vacationsXlsx(model, view.mode)); } catch (e) { OB.error(e); } b.disabled = false;
    });
    on('[data-vac-heads]', () => OB.openModal({
      title: 'Руководители отдела', sub: dept.name, size: 'sm',
      body: `<div class="field"><label>Кого указывать в графике</label>${OB.pickerHTML('vac-heads', data.users.filter(u => u.active).map(u => ({ value: u.id, label: u.full_name, html: `${OB.avatar(u, 'sm')}<span>${OB.esc(u.full_name)}</span>` })), dept.head_ids, { empty: 'Сотрудники отдела с ролью «Руководитель»' })}</div>`,
      footer: '<button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-vac-save>Сохранить</button>',
      onMount(el, close) { el.querySelector('[data-vac-save]').onclick = async () => { try { await OB.api('PUT', '/api/timesheet/heads', { department_id: dept.id, user_ids: OB.readPicker(el, 'vac-heads') || [] }); close(); view.data = null; again(); OB.success('Руководители сохранены'); } catch (e) { OB.error(e); } }; },
    }));
  };
})();
