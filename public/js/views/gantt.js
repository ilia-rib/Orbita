(function () {
  'use strict';
  const OB = window.Orbita;
  const KEY = 'orbita_gantt';
  const state = { ids: null, zoom: 34, showDone: true, showHidden: false, scrollLeft: null, pickerOpen: false };
  const DAY = 86400000;

  function dateAt(d) { return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); }
  function dayIndex(d, base) { return Math.round((dateAt(OB.parseDate(d)) - dateAt(base)) / DAY); }

  /** Выбранные проекты: из адреса, затем из прошлого выбора. Пустой выбор допустим, если его сделал сам пользователь. */
  function selectedIds(query) {
    const exists = (ids) => ids.map(Number).filter(id => OB.project(id));
    if (query && query.project) { const ids = exists(query.project.split(',')); if (ids.length) return ids; }
    if (!state.ids) { try { state.ids = JSON.parse(localStorage.getItem(KEY)); } catch { /* выбор не сохранился */ } }
    if (Array.isArray(state.ids) && (!state.ids.length || exists(state.ids).length)) return exists(state.ids);
    const first = OB.state.projects.find(p => !p.archived) || OB.state.projects[0]; return first ? [first.id] : [];
  }
  function select(ids) {
    state.ids = ids; try { localStorage.setItem(KEY, JSON.stringify(ids)); } catch { /* выбор не запомнится */ }
    // Адрес обновляется без перехода: страница не перерисовывается, и список проектов остаётся открытым.
    history.replaceState(null, '', '#/gantt' + (ids.length ? '?project=' + ids.join(',') : ''));
  }

  /** Всё, что показано на диаграмме. По этим же данным строится файл Excel. */
  function buildModel(ids) {
    const suitable = OB.state.tasks.filter(t => ids.includes(t.project_id) && !t.archived && (state.showDone || !OB.isDone(t)));
    // Задачи с выключенной отметкой «Показывать на диаграмме Ганта» видны только по запросу.
    const projects = ids.map(OB.project), all = suitable.filter(t => state.showHidden || t.show_gantt !== 0), hidden = suitable.filter(t => t.show_gantt === 0).length;
    const byDate = all.filter(t => t.due_date || t.start_date).map(t => ({ t, s: t.start_date || t.due_date, e: t.due_date || t.start_date })).sort((a, b) => a.s.localeCompare(b.s) || a.e.localeCompare(b.e));
    const rows = [], done = new Set();
    for (const project of projects) {
      const own = byDate.filter(x => x.t.project_id === project.id), here = new Set(own.map(x => x.t.id));
      // Подзадачи идут сразу под родителем с отступом.
      const put = (x, depth) => { if (done.has(x.t.id)) return; done.add(x.t.id); rows.push({ ...x, project, depth }); own.filter(y => y.t.parent_id === x.t.id).forEach(y => put(y, depth + 1)); };
      own.filter(x => !here.has(x.t.parent_id)).forEach(x => put(x, 0)); own.forEach(x => put(x, 0));
    }
    const today = new Date(); let min = today, max = today;
    for (const x of rows) { const s = OB.parseDate(x.s), e = OB.parseDate(x.e); if (s < min) min = s; if (e > max) max = e; }
    min = OB.addDays(min, -7); max = OB.addDays(max, 14);
    if ((max - min) / DAY < 34) max = OB.addDays(min, 34);
    const shown = new Map(rows.map(x => [x.t.id, x]));
    // Зависимость: from (ждёт) → to (должна завершиться раньше).
    const deps = (OB.state.task_links || []).filter(l => l.kind === 'depends' && shown.has(l.from_id) && shown.has(l.to_id)).map(l => ({ from: shown.get(l.from_id), to: shown.get(l.to_id) }));
    return { projects, rows, deps, unscheduled: all.filter(t => !t.due_date && !t.start_date), min, totalDays: Math.round((dateAt(max) - dateAt(min)) / DAY) + 1, total: all.length, hidden };
  }
  const isLate = (d) => !OB.isDone(d.to.t) && d.from.s < d.to.e;
  const barState = (t) => (OB.isDone(t) ? 'done' : OB.isOverdue(t) ? 'overdue' : '');

  function render(root, ctx = {}) {
    if (!OB.state.projects.length) { root.innerHTML = `<div class="page-head"><h1>Диаграмма Ганта</h1></div>` + OB.emptyState('gantt', 'Нет проектов для планирования', 'Создайте проект и добавьте задачи с датами.'); return; }
    state.ids = selectedIds(ctx.query);
    const editable = OB.editableProjects().length > 0;
    const items = OB.state.projects.filter(p => !p.archived || state.ids.includes(p.id)).concat(OB.state.projects.filter(p => p.archived && !state.ids.includes(p.id)))
      .map(p => ({ value: p.id, label: `${p.key} · ${p.name}`, html: `<span class="dot-lg" style="background:${OB.esc(p.color)}"></span><span>${OB.esc(p.key)} · ${OB.esc(p.name)}${p.archived ? ' <span class="muted small">в архиве</span>' : ''}</span>` }));
    root.innerHTML = `
      <div class="page-head"><div><h1>Диаграмма Ганта</h1><div class="desc">Планируйте сроки на одной шкале. Перетаскивайте полосу, чтобы сдвинуть задачу, или тяните за её края, чтобы изменить начало и окончание.</div></div>
        <div class="page-actions"><button class="btn" data-action="gantt-excel">${OB.icon('download', 15)} Выгрузить в Excel</button>${editable ? `<button class="btn btn-primary" data-action="new-task">${OB.icon('plus', 16)} Новая задача</button>` : ''}</div></div>
      <div class="gantt-toolbar">
        <div class="gantt-projects">${OB.pickerHTML('gantt-projects', items, state.ids, { empty: 'Выберите проекты', open: state.pickerOpen })}</div>
        <button class="btn btn-sm" data-action="gantt-all">Все проекты</button>
        <div class="segmented">${[[24, 'Компактно'], [34, 'Стандарт'], [54, 'Крупно']].map(([z, l]) => `<button class="${state.zoom === z ? 'active' : ''}" data-zoom="${z}">${l}</button>`).join('')}</div>
        <label class="checkbox" style="font-size:12px"><input type="checkbox" data-role="gantt-show-done" ${state.showDone ? 'checked' : ''}><span>Показывать выполненные</span></label>
        <label class="checkbox hidden" style="font-size:12px" data-role="gantt-hidden-box"><input type="checkbox" data-role="gantt-show-hidden" ${state.showHidden ? 'checked' : ''}><span>Показывать скрытые: <b data-role="gantt-hidden"></b></span></label>
        <button class="btn btn-sm" data-action="gantt-today">${OB.icon('calendar', 14)} Сегодня</button>
        <span class="muted small" style="margin-left:auto" data-role="gantt-count"></span>
      </div><div data-role="gantt-chart"></div>`;
    const picker = root.querySelector('[data-picker="gantt-projects"]'), redraw = () => drawChart(root);
    picker.addEventListener('toggle', () => { state.pickerOpen = picker.open; });
    picker.addEventListener('change', () => { const ids = OB.readPicker(root, 'gantt-projects'); select(state.ids.filter(id => ids.includes(id)).concat(ids.filter(id => !state.ids.includes(id)))); state.scrollLeft = null; redraw(); });
    root.querySelector('[data-action="gantt-all"]').onclick = () => { select(OB.state.projects.filter(p => !p.archived).map(p => p.id)); state.scrollLeft = null; render(root); };
    root.querySelectorAll('[data-zoom]').forEach(b => b.onclick = () => { state.zoom = Number(b.dataset.zoom); state.scrollLeft = null; root.querySelectorAll('[data-zoom]').forEach(x => x.classList.toggle('active', x === b)); redraw(); });
    root.querySelector('[data-role="gantt-show-done"]').onchange = (e) => { state.showDone = e.target.checked; redraw(); };
    root.querySelector('[data-role="gantt-show-hidden"]').onchange = (e) => { state.showHidden = e.target.checked; redraw(); };
    root.querySelector('[data-action="gantt-today"]').onclick = () => { const sc = root.querySelector('[data-role="gantt-scroll"]'); if (sc) sc.scrollTo({ left: Number(sc.dataset.today), behavior: 'smooth' }); };
    root.querySelector('[data-action="gantt-excel"]').onclick = () => { const m = buildModel(state.ids); if (!m.total) { OB.toast('На диаграмме нет задач для выгрузки', 'error'); return; } try { OB.download(`Диаграмма Ганта — ${m.projects.length === 1 ? m.projects[0].key : `проектов ${m.projects.length}`} — ${OB.today()}.xlsx`, OB.ganttXlsx(m)); OB.success('Диаграмма сохранена в файл Excel'); } catch (e) { OB.error(e); } };
    const create = root.querySelector('.page-actions [data-action="new-task"]'); if (create) create.onclick = newTask;
    redraw();
  }
  function newTask() { OB.openTask(null, { projectId: state.ids[0], onChanged: () => OB.rerender() }); }

  function drawChart(root) {
    const box = root.querySelector('[data-role="gantt-chart"]'), m = buildModel(state.ids), { rows, unscheduled, min } = m, dw = state.zoom;
    const many = m.projects.length > 1, todayStr = OB.today(), todayOffset = dayIndex(todayStr, min), width = m.totalDays * dw, editable = m.projects.some(p => OB.canEdit(p.id));
    root.querySelector('[data-role="gantt-count"]').textContent = `${rows.length} ${OB.plural(rows.length, 'задача', 'задачи', 'задач')} на шкале${unscheduled.length ? ` · ${unscheduled.length} без дат` : ''}`;
    root.querySelector('[data-role="gantt-hidden-box"]').classList.toggle('hidden', !m.hidden); root.querySelector('[data-role="gantt-hidden"]').textContent = m.hidden;
    const days = Array.from({ length: m.totalDays }, (_, i) => { const d = OB.addDays(min, i); return { d, weekend: d.getDay() === 0 || d.getDay() === 6, today: i === todayOffset }; });
    const months = [];
    for (const { d } of days) { const label = `${OB.MONTHS[d.getMonth()]} ${d.getFullYear()}`, last = months[months.length - 1]; if (last && last.label === label) last.count++; else months.push({ label, count: 1 }); }
    // Сетка — один повторяющийся фон: отдельная ячейка на каждый день замедляла бы большие диаграммы.
    const sat = (6 - days[0].d.getDay()) * dw, grid = `width:${width}px;background-image:repeating-linear-gradient(90deg,transparent 0 ${dw - 1}px,var(--grid-line) ${dw - 1}px ${dw}px),linear-gradient(90deg,var(--grid-weekend) ${2 * dw}px,transparent 0);background-size:auto,${7 * dw}px 100%;background-position:0 0,${sat}px 0`;
    const rowHTML = ({ t, s, e, depth }) => {
      const a = dayIndex(s, min), b = dayIndex(e, min), w = Math.max(dw, (b - a + 1) * dw), prog = OB.isDone(t) ? 100 : Math.round(Math.max(0, Math.min(1, (todayOffset - a + 1) / Math.max(1, b - a + 1))) * 100);
      return `<div class="gantt-row" data-gantt-row="${t.id}">
        <div class="gantt-label" data-gantt-label="${t.id}" ${depth ? `style="padding-left:${12 + Math.min(depth, 5) * 14}px"` : ''}>${depth ? '<span class="muted">↳</span>' : ''}<span class="key">${OB.esc(t.key)}</span><span class="nm" title="${OB.esc(t.title)}">${OB.esc(t.title)}</span><span class="av">${OB.assigneesHTML(t, { max: 2 })}</span></div>
        <div class="gantt-timeline" style="${grid}">
          <div class="gantt-bar ${barState(t)} ${t.show_gantt === 0 ? 'off-gantt' : ''} ${OB.canEditTask(t) ? '' : 'locked'}" data-bar-id="${t.id}" data-start="${s}" data-end="${e}" style="left:${a * dw + 2}px;width:${Math.max(10, w - 4)}px" title="${OB.esc(t.title)} · ${OB.fmtDate(s, { year: true })} — ${OB.fmtDate(e, { year: true })}${OB.canEditTask(t) ? '' : ` · сроки меняет: ${OB.esc(OB.controlNames(t))}`}">
            <span class="gantt-progress" style="width:${prog}%"></span>${OB.canEditTask(t) ? '<span class="handle left" data-handle="left"></span>' : ''}<span class="bar-label">${OB.esc(t.title)}</span>${OB.canEditTask(t) ? '<span class="handle right" data-handle="right"></span>' : ''}
          </div>
        </div>
      </div>`;
    };
    const body = m.projects.map(p => { const own = rows.filter(x => x.project === p); return own.length ? (many ? `<div class="gantt-row gantt-group" style="width:calc(var(--gantt-label) + ${width}px)"><div class="gantt-label"><span class="dot-lg" style="background:${OB.esc(p.color)}"></span><span class="nm">${OB.esc(p.name)}</span><span class="pill-count av">${own.length}</span></div></div>` : '') + own.map(rowHTML).join('') : ''; }).join('');
    box.innerHTML = `
      ${rows.length ? `<div class="gantt-shell"><div class="gantt-scroll" data-role="gantt-scroll" data-today="${Math.max(0, (todayOffset - 5) * dw)}"><div class="gantt-inner" style="width:calc(var(--gantt-label) + ${width}px)">
        <div class="gantt-head"><div class="gantt-label-head">${many ? `Задачи · ${m.projects.length} ${OB.plural(m.projects.length, 'проект', 'проекта', 'проектов')}` : `Задача · ${OB.esc(m.projects[0].name)}`}</div><div style="width:${width}px"><div class="gantt-months">${months.map(x => `<div class="gantt-month" style="width:${x.count * dw}px">${OB.esc(x.label)}</div>`).join('')}</div><div class="gantt-days">${days.map(d => `<div class="gantt-day ${d.weekend ? 'weekend' : ''} ${d.today ? 'today' : ''}" style="width:${dw}px">${d.d.getDate()}</div>`).join('')}</div></div></div>
        <div style="position:relative" data-role="gantt-rows"><div class="gantt-today-line" style="left:calc(var(--gantt-label) + ${todayOffset * dw + Math.floor(dw / 2)}px)"></div>${body}<div data-role="gantt-arrows"></div></div>
      </div></div></div>
      <div class="gantt-legend"><span><i style="background:#6565e0"></i> В работе</span><span><i style="background:#16a399"></i> Выполнено</span><span><i style="background:#e25c5c"></i> Просрочено</span><span><i style="background:#ef4444;width:2px;height:12px;border-radius:0"></i> Сегодня</span>${m.deps.length ? '<span><i style="background:#64748b;height:2px;border-radius:0"></i> Зависимость</span><span><i style="background:#dc2626;height:2px;border-radius:0"></i> Начинается раньше, чем завершится нужная задача</span>' : '<span>Стрелки зависимостей появятся, если связать задачи на вкладке «Связи» в карточке.</span>'}</div>`
      : !state.ids.length ? OB.emptyState('gantt', 'Проекты не выбраны', 'Отметьте один или несколько проектов в списке над диаграммой.')
      : OB.emptyState('gantt', m.total ? 'Нет задач с датами' : m.hidden ? 'Все задачи скрыты с диаграммы' : 'Пока нечего планировать', 'Чтобы задача появилась на диаграмме Ганта, укажите «Планируемое начало» и/или «Срок выполнения». Без дат задачи собраны в списке ниже.', editable ? `<button class="btn btn-primary mt-8" data-action="new-task">${OB.icon('plus', 15)} Создать задачу</button>` : '')}
      ${unscheduled.length ? `<div class="gantt-unscheduled"><div class="section-title mb-8">Задачи без дат <span class="pill-count">${unscheduled.length}</span></div><div class="card card-pad" style="padding:8px 16px">${unscheduled.map(t => `<div class="compact-task" data-task-id="${t.id}"><div class="info"><div class="name">${OB.esc(t.key)} · ${OB.esc(t.title)}</div><div class="meta">${OB.statusChip(OB.status(t.status_id))}${OB.assigneeNames(t) ? `<span>${OB.esc(OB.assigneeNames(t))}</span>` : ''}</div></div>${OB.canEditTask(t) ? `<button class="btn btn-sm" data-plan-task="${t.id}">${OB.icon('calendar', 13)} Назначить даты</button>` : ''}</div>`).join('')}</div></div>` : ''}`;
    drawArrows(box, m, dw, width);

    const open = (id) => OB.openTask(Number(id), { onChanged: () => OB.rerender() });
    const create = box.querySelector('[data-action="new-task"]'); if (create) create.onclick = newTask;
    box.querySelectorAll('[data-task-id]').forEach(el => el.onclick = () => open(el.dataset.taskId));
    const scroller = box.querySelector('[data-role="gantt-scroll"]');
    if (scroller) {
      scroller.scrollLeft = state.scrollLeft !== null ? state.scrollLeft : Number(scroller.dataset.today);
      scroller.addEventListener('scroll', () => { state.scrollLeft = scroller.scrollLeft; }, { passive: true });
    }
    box.querySelectorAll('[data-gantt-label]').forEach(l => l.onclick = () => open(l.dataset.ganttLabel));
    box.querySelectorAll('.gantt-bar').forEach(bar => attachBarDrag(bar, root));
  }

  /** Стрелка идёт от конца задачи, которая должна завершиться раньше, к началу той, что её ждёт. */
  function drawArrows(box, m, dw, width) {
    const holder = box.querySelector('[data-role="gantt-arrows"]'); if (!holder || !m.deps.length) return;
    const rowOf = (x) => box.querySelector(`[data-gantt-row="${x.t.id}"]`), mid = (x) => { const r = rowOf(x); return r.offsetTop + 21; };
    const paths = m.deps.map(d => {
      const x1 = (dayIndex(d.to.e, m.min) + 1) * dw - 2, x2 = dayIndex(d.from.s, m.min) * dw + 1, y1 = mid(d.to), y2 = mid(d.from), late = isLate(d);
      // Когда места между полосами нет, линия обходит их по промежутку между строками.
      const line = x2 >= x1 + 14 ? `M${x1} ${y1}H${x1 + 7}V${y2}H${x2 - 1}` : `M${x1} ${y1}H${x1 + 7}V${y2 + (y2 > y1 ? -20 : 20)}H${x2 - 9}V${y2}H${x2 - 1}`;
      return `<path d="${line}" class="${late ? 'late' : ''}" marker-end="url(#gantt-arrow${late ? '-late' : ''})" data-dep="${d.from.t.id}-${d.to.t.id}"/>`;
    }).join('');
    const marker = (id, color) => `<marker id="${id}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" style="fill:${color};stroke:none"/></marker>`;
    holder.innerHTML = `<svg class="gantt-arrows" width="${width}" height="${box.querySelector('[data-role="gantt-rows"]').offsetHeight}"><defs>${marker('gantt-arrow', 'var(--arrow)')}${marker('gantt-arrow-late', '#dc2626')}</defs>${paths}</svg>`;
  }

  // ---------- выгрузка в Excel ----------
  const MAX_COLUMNS = 400;
  /** Лист с таблицей задач и цветными полосами по дням; на длинных сроках один столбец — неделя или больше. */
  OB.ganttXlsx = function (m) {
    const step = [1, 7, 28, 91, 364].find(s => m.totalDays / s <= MAX_COLUMNS) || Math.ceil(m.totalDays / MAX_COLUMNS), line = '#D9DFEA', today = dayIndex(OB.today(), m.min);
    const info = ['Код', 'Задача', 'Проект', 'Исполнители', 'Статус', 'Начало', 'Окончание', 'Дней', 'Зависит от'], widths = [12, 44, 22, 26, 15, 11.5, 11.5, 7, 18];
    const head = { bold: true, fill: '#EEF1F8', border: line, align: 'center', wrap: true }, cell = { border: line }, center = { border: line, align: 'center' };
    const cols = Array.from({ length: Math.ceil(m.totalDays / step) }, (_, i) => ({ from: i * step, to: i * step + step - 1, d: OB.addDays(m.min, i * step) }));
    const monthRow = [], merges = [`A1:${OB.xlsxColumn(info.length - 1)}1`]; let start = 0;
    cols.forEach((c, i) => {
      const label = (x) => `${OB.MONTHS[x.d.getMonth()]} ${x.d.getFullYear()}`; if (i && label(c) === label(cols[i - 1])) { monthRow.push({ v: '', s: head }); return; }
      if (i - start > 1) merges.push(`${OB.xlsxColumn(info.length + start)}1:${OB.xlsxColumn(info.length + i - 1)}1`);
      start = i; monthRow.push({ v: label(c), s: { ...head, align: 'left', wrap: false } });
    });
    if (cols.length - start > 1) merges.push(`${OB.xlsxColumn(info.length + start)}1:${OB.xlsxColumn(info.length + cols.length - 1)}1`);
    const title = `Диаграмма Ганта на ${OB.today().split('-').reverse().join('.')}: ${m.projects.map(p => p.name).join(', ')}`;
    const table = (t, x, project, depth = 0) => [
      { v: t.key, s: cell }, { v: t.title, s: { ...cell, indent: depth } }, { v: project.name, s: cell }, { v: OB.assigneeNames(t), s: cell }, { v: (OB.status(t.status_id) || {}).name, s: cell },
      ...(x ? [{ date: x.s, s: center }, { date: x.e, s: center }, { v: OB.diffDays(OB.parseDate(x.s), OB.parseDate(x.e)) + 1, s: center }] : [{ v: '', s: center }, { v: '', s: center }, { v: '', s: center }]),
      { v: OB.taskLinks(t).filter(l => l.type === 'depends_on').map(l => l.task.key).join(', '), s: cell },
    ];
    const colors = { '': '#6565E0', done: '#16A399', overdue: '#E25C5C' };
    const rows = [
      [{ v: title, s: { bold: true, size: 13 } }, ...Array(info.length - 1).fill(null), ...monthRow],
      [...info.map(v => ({ v, s: head })), ...cols.map(c => ({ v: step === 1 ? c.d.getDate() : `${c.d.getDate()}.${String(c.d.getMonth() + 1).padStart(2, '0')}`, s: { ...head, wrap: false, size: 8, ...(today >= c.from && today <= c.to ? { fill: '#FDE2E2', color: '#B91C1C' } : {}) } }))],
      ...m.rows.map(x => { const a = dayIndex(x.s, m.min), b = dayIndex(x.e, m.min); return [...table(x.t, x, x.project, x.depth), ...cols.map(c => ({ v: '', s: { border: line, ...(c.from <= b && c.to >= a ? { fill: colors[barState(x.t)] } : step === 1 && [0, 6].includes(c.d.getDay()) ? { fill: '#F3F5FA' } : {}) } }))]; }),
      ...m.unscheduled.map(t => table(t, null, OB.project(t.project_id))),
    ];
    const last = rows.length;
    rows.push([], [null, { v: 'Обозначения', s: { bold: true } }], ...[['', 'В работе'], ['done', 'Выполнено'], ['overdue', 'Просрочено']].map(([k, v]) => [{ v: '', s: { fill: colors[k] } }, { v }]));
    if (step > 1) rows.push([null, { v: `Один столбец шкалы — ${step} ${OB.plural(step, 'день', 'дня', 'дней')}` }]);
    return OB.makeXlsx([{ name: 'Диаграмма Ганта', cols: [...widths, ...cols.map(() => (step === 1 ? 3.2 : 5.5))], rows, merges, freeze: { row: 2, col: 2 }, filter: `A2:${OB.xlsxColumn(info.length - 1)}${last}` }]);
  };

  function attachBarDrag(bar, root) {
    let drag = null;
    bar.addEventListener('pointerdown', (e) => {
      if ((e.button !== undefined && e.button !== 0) || !OB.canEditTask(OB.task(bar.dataset.barId))) return;
      e.preventDefault(); e.stopPropagation();
      const handle = e.target.closest('[data-handle]');
      drag = { mode: handle ? handle.dataset.handle : 'move', startX: e.clientX, origStart: bar.dataset.start, origEnd: bar.dataset.end, dw: state.zoom, pointerId: e.pointerId, previewStart: bar.dataset.start, previewEnd: bar.dataset.end, moved: false, bar };
      bar.setPointerCapture?.(e.pointerId);
      bar.classList.add('dragging');
      document.body.style.userSelect = 'none';
    });
    bar.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.startX; const delta = Math.round(dx / drag.dw);
      if (dx !== 0) drag.moved = true;
      const baseStart = OB.parseDate(drag.origStart), baseEnd = OB.parseDate(drag.origEnd);
      let newStart = OB.parseDate(drag.origStart), newEnd = OB.parseDate(drag.origEnd);
      if (drag.mode === 'move') { newStart = OB.addDays(baseStart, delta); newEnd = OB.addDays(baseEnd, delta); bar.dataset.previewDelta = String(delta); }
      else if (drag.mode === 'left') { newStart = OB.addDays(baseStart, Math.min(delta, OB.diffDays(baseStart, baseEnd))); }
      else if (drag.mode === 'right') { newEnd = OB.addDays(baseEnd, Math.max(delta, -OB.diffDays(baseStart, baseEnd))); }
      drag.previewStart = OB.toDateStr(newStart); drag.previewEnd = OB.toDateStr(newEnd);
      const label = bar.querySelector('.bar-label'); if (label) label.textContent = `${OB.fmtDate(drag.previewStart, { short: true })} — ${OB.fmtDate(drag.previewEnd, { short: true })}`;
    });
    const finish = async (e) => {
      if (!drag) return; const d = drag; drag = null; bar.classList.remove('dragging'); document.body.style.userSelect = '';
      try { bar.releasePointerCapture?.(d.pointerId); } catch { /* ignore */ }
      const label = bar.querySelector('.bar-label'); const task = OB.task(Number(bar.dataset.barId));
      if (!d.moved || (d.previewStart === d.origStart && d.previewEnd === d.origEnd)) { if (label && task) label.textContent = task.title; return; }
      const scroller = root.querySelector('[data-role="gantt-scroll"]'); if (scroller) state.scrollLeft = scroller.scrollLeft;
      bar.dataset.dragJustHappened = '1'; setTimeout(() => { try { delete bar.dataset.dragJustHappened; } catch { /* ignore */ } }, 80);
      try { await OB.api('PATCH', '/api/tasks/' + bar.dataset.barId, { start_date: d.previewStart, due_date: d.previewEnd }); await OB.refresh(); OB.success(`Сроки задачи обновлены: ${OB.fmtDate(d.previewStart, { short: true })} — ${OB.fmtDate(d.previewEnd, { short: true })}`); drawChart(root); }
      catch (err) { OB.error(err); drawChart(root); }
    };
    bar.addEventListener('pointerup', finish);
    bar.addEventListener('pointercancel', () => { if (drag) { drag = null; bar.classList.remove('dragging'); document.body.style.userSelect = ''; OB.rerender && OB.rerender(); } });
    bar.addEventListener('click', (e) => { if (drag || bar.dataset.dragJustHappened) { e.stopPropagation(); e.preventDefault(); return; } OB.openTask(Number(bar.dataset.barId), { onChanged: () => OB.rerender() }); });
  }

  OB.views.gantt = { render };
})();
