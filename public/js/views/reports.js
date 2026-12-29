(function () {
  'use strict';
  const OB = window.Orbita;
  const state = { selectedId: null, config: null, name: '', initialized: false };
  const GROUP_LABELS = { status: 'Статус', assignee: 'Исполнитель', priority: 'Приоритет', project: 'Проект', type: 'Тип задачи', month: 'Месяц создания' };
  const METRIC_LABELS = { count: 'Количество задач', estimate: 'Оценка, часы', spent: 'Затрачено, часы', auto: 'Время в работе (авто), часы' };

  function accessibleReports() { const me = OB.me(); return OB.state.reports.filter(r => r.owner_id === me.id || r.shared || OB.isAdmin()); }
  function defaultConfig() { return { project_id: null, group_by: 'status', metric: 'count', chart: 'doughnut', filters: { assignee_ids: [], priorities: [], date_from: null, date_to: null } }; }
  /** Настройки сохранённого отчёта. До 1.6.0 в фильтрах был один исполнитель и один приоритет. */
  function readConfig(saved = {}) {
    const { assignee_id, priority, ...f } = deepCopy(saved.filters || {});
    if (!f.assignee_ids) f.assignee_ids = assignee_id ? [Number(assignee_id)] : []; if (!f.priorities) f.priorities = priority ? [priority] : [];
    return { ...defaultConfig(), ...deepCopy(saved), filters: { ...defaultConfig().filters, ...f } };
  }
  function deepCopy(x) { return JSON.parse(JSON.stringify(x)); }

  function ensureState() {
    const reports = accessibleReports();
    if (state.initialized && state.selectedId && !reports.some(r => r.id === state.selectedId)) { state.selectedId = null; state.config = defaultConfig(); state.name = 'Новый отчёт'; }
    if (!state.initialized) {
      state.initialized = true;
      if (reports.length) { const r = reports[0]; state.selectedId = r.id; state.config = readConfig(r.config); state.name = r.name; }
      else { state.selectedId = null; state.config = defaultConfig(); state.name = 'Новый отчёт'; }
    }
    if (!state.config) state.config = defaultConfig();
    if (!state.config.filters) state.config.filters = defaultConfig().filters;
  }

  function getTasks() {
    const c = state.config; const f = c.filters || {};
    let list = OB.state.tasks.filter(t => !t.archived);
    if (c.project_id) list = list.filter(t => t.project_id === Number(c.project_id));
    if (f.assignee_ids.length) list = list.filter(t => f.assignee_ids.some(id => (id === 'none' ? !OB.assigneeIds(t).length : OB.isAssignee(t, id))));
    if (f.priorities.length) list = list.filter(t => f.priorities.includes(t.priority));
    if (f.date_from) list = list.filter(t => t.due_date && t.due_date >= f.date_from);
    if (f.date_to) list = list.filter(t => t.due_date && t.due_date <= f.date_to);
    return list;
  }
  function metricValue(t, metric) {
    if (metric === 'estimate') return (Number(t.estimate_minutes) || 0) / 60;
    if (metric === 'spent') return (Number(t.spent_minutes) || 0) / 60;
    if (metric === 'auto') return (Number(t.auto_elapsed_minutes) || 0) / 60;
    return 1;
  }
  function fmtMetric(v, metric) { return metric === 'count' ? `${Math.round(v)} ${OB.plural(Math.round(v), 'задача', 'задачи', 'задач')}` : `${(Math.round(v * 10) / 10).toLocaleString('ru-RU')} ч`; }
  /** Задача с несколькими исполнителями учитывается у каждого. */
  function groupInfos(t, groupBy) {
    const users = groupBy === 'assignee' ? OB.assignees(t) : [];
    // Если выбраны исполнители, остальные участники тех же задач в отчёт не попадают.
    const chosen = state.config.filters.assignee_ids, shown = chosen.length ? users.filter(u => chosen.includes(u.id)) : users;
    return shown.length ? shown.map(u => ({ key: 'u' + u.id, label: u.display_name, color: u.color || '#6366f1' })) : [groupInfo(t, groupBy)];
  }
  function groupInfo(t, groupBy) {
    if (groupBy === 'status') { const s = OB.status(t.status_id); return { key: 's' + OB.statusKey(s), label: s ? s.name : 'Без статуса', color: s ? s.color : '#94a3b8' }; }
    if (groupBy === 'assignee') return { key: 'none', label: 'Без исполнителя', color: '#94a3b8' };
    if (groupBy === 'priority') { const m = OB.PRIORITIES[t.priority] || OB.PRIORITIES.normal; return { key: t.priority, label: m.label, color: m.color }; }
    if (groupBy === 'project') { const p = OB.project(t.project_id); return p ? { key: 'p' + p.id, label: p.name, color: p.color || '#6366f1' } : { key: 'none', label: 'Без проекта', color: '#94a3b8' }; }
    if (groupBy === 'type') {
      const f = OB.projectFields(t.project_id).find(x => x.builtin && x.key === 'type'); const o = f ? (f.options || []).find(o => o.value === t.type) : null;
      return { key: 't' + t.type, label: o ? o.label : t.type, color: o ? o.color : '#64748b' };
    }
    if (groupBy === 'month') { const m = String(t.created_at || '').slice(0, 7); if (!m) return { key: 'unknown', label: 'Без даты', color: '#94a3b8' }; const [y, mo] = m.split('-').map(Number); return { key: m, label: `${OB.MONTHS_SHORT[mo - 1]} ${y}`, color: '#5b5bd6' }; }
    return { key: 'other', label: 'Прочее', color: '#94a3b8' };
  }
  function aggregate(tasks) {
    const c = state.config; const map = new Map();
    for (const t of tasks) for (const info of groupInfos(t, c.group_by || 'status')) {
      let g = map.get(info.key); if (!g) { g = { ...info, value: 0, count: 0, done: 0, overdue: 0, estimate: 0, spent: 0, auto: 0 }; map.set(info.key, g); }
      g.value += metricValue(t, c.metric || 'count'); g.count++; if (OB.isDone(t)) g.done++; if (OB.isOverdue(t)) g.overdue++;
      g.estimate += (Number(t.estimate_minutes) || 0) / 60; g.spent += (Number(t.spent_minutes) || 0) / 60; g.auto += (Number(t.auto_elapsed_minutes) || 0) / 60;
    }
    let groups = [...map.values()];
    if (c.group_by === 'month') groups.sort((a, b) => a.key.localeCompare(b.key)); else groups.sort((a, b) => b.value - a.value || b.count - a.count);
    return groups;
  }

  function render(root) {
    ensureState();
    const reports = accessibleReports(); const c = state.config; const tasks = getTasks(); const groups = aggregate(tasks);
    const done = tasks.filter(OB.isDone).length; const pct = tasks.length ? Math.round(done / tasks.length * 100) : 0;
    const totalEst = tasks.reduce((s, t) => s + (Number(t.estimate_minutes) || 0), 0) / 60;
    const totalSpent = tasks.reduce((s, t) => s + (Number(t.spent_minutes) || 0), 0) / 60;
    const selected = state.selectedId ? reports.find(r => r.id === state.selectedId) : null;
    const canEditSelected = !selected || selected.owner_id === OB.me().id || OB.isAdmin();
    const people = [{ value: 'none', label: 'Без исполнителя' }, ...OB.userItems(OB.state.users.filter(u => u.active || c.filters.assignee_ids.includes(u.id)))];
    const chart = renderChart(groups, c);
    const table = renderTable(groups, c);
    root.innerHTML = `
      <div class="page-head"><div><h1>Отчёты</h1><div class="desc">Гибкий конструктор отчётов: выберите проект, группировку, метрику, период и тип диаграммы. Сохраняйте срезы, чтобы возвращаться к ним в один клик.</div></div>
        <div class="page-actions"><button class="btn" data-action="report-csv">${OB.icon('download', 15)} Экспорт CSV</button><button class="btn btn-primary" data-action="new-report">${OB.icon('plus', 16)} Новый отчёт</button></div></div>
      <div class="report-saved">${reports.map(r => `<button class="report-tab ${state.selectedId === r.id ? 'active' : ''}" data-report-id="${r.id}">${OB.icon(r.shared ? 'layers' : 'reports', 13)} ${OB.esc(r.name)}${r.owner_id !== OB.me().id ? ' · общий' : ''}</button>`).join('')}${!reports.length ? '<span class="muted small">Сохранённых отчётов пока нет — настройте первый и нажмите «Сохранить».</span>' : ''}</div>
      <div class="report-layout">
        <aside class="card report-config">
          <h3>${OB.icon('sliders', 15)} Параметры отчёта</h3>
          <div class="field"><label>Название отчёта</label><input class="input" data-cfg="name" value="${OB.esc(state.name)}" maxlength="100" placeholder="Название"></div>
          <div class="field"><label>Проект</label><select class="select" data-cfg="project_id">${OB.projectOptions(c.project_id, 'Все доступные проекты')}</select></div>
          <div class="field"><label>Группировка</label><select class="select" data-cfg="group_by">${OB.optionsHTML(Object.entries(GROUP_LABELS).map(([k, l]) => ({ value: k, label: l })), c.group_by)}</select></div>
          <div class="field"><label>Метрика диаграммы</label><select class="select" data-cfg="metric">${OB.optionsHTML(Object.entries(METRIC_LABELS).map(([k, l]) => ({ value: k, label: l })), c.metric)}</select></div>
          <div class="field"><label>Тип визуализации</label><select class="select" data-cfg="chart">${OB.optionsHTML([{ value: 'doughnut', label: 'Кольцевая диаграмма' }, { value: 'bar', label: 'Столбчатая диаграмма' }, { value: 'table', label: 'Только таблица' }], c.chart)}</select></div>
          <div class="divider"></div><div class="eyebrow mb-8">Фильтры</div>
          <div class="field"><label>Исполнитель</label>${OB.pickerHTML('report-assignees', people, c.filters.assignee_ids, { empty: 'Все исполнители', open: state.open === 'report-assignees' })}</div>
          <div class="field"><label>Приоритет</label>${OB.pickerHTML('report-priorities', Object.entries(OB.PRIORITIES).map(([value, m]) => ({ value, label: m.label })), c.filters.priorities, { empty: 'Любой приоритет', open: state.open === 'report-priorities' })}</div>
          <div class="field"><label>Срок с</label><input type="date" class="input" data-cfg="f.date_from" value="${OB.esc(c.filters.date_from || '')}"></div>
          <div class="field"><label>Срок по</label><input type="date" class="input" data-cfg="f.date_to" value="${OB.esc(c.filters.date_to || '')}"></div>
          <div class="field"><label>Быстрый период по сроку</label><select class="select" data-role="period-preset">${OB.optionsHTML([{ value: '', label: 'Произвольный / все' }, { value: 'overdue', label: 'Просроченные на сегодня' }, { value: 'today', label: 'Срок сегодня' }, { value: 'week', label: 'Ближайшие 7 дней' }, { value: 'month', label: 'Текущий месяц' }], '')}</select></div>
          <div class="divider"></div>
          ${selected && selected.owner_id !== OB.me().id ? `<div class="alert alert-info mb-12" style="font-size:11.5px">${OB.icon('info', 15)}<div>Общий отчёт. Вы можете изменить параметры и сохранить свою копию.</div></div>` : ''}
          ${OB.isAdmin() ? `<label class="checkbox mb-12"><input type="checkbox" data-role="report-shared" ${selected && selected.shared ? 'checked' : ''}><span>Общий отчёт для всех пользователей</span></label>` : ''}
          <button class="btn btn-primary btn-block" data-action="save-report">${OB.icon('save', 15)} ${selected && canEditSelected ? 'Сохранить отчёт' : 'Сохранить как мой отчёт'}</button>
          ${selected && (selected.owner_id === OB.me().id || OB.isAdmin()) ? `<button class="btn btn-danger-soft btn-block mt-8" data-action="delete-report">${OB.icon('trash', 14)} Удалить отчёт</button>` : ''}
        </aside>
        <div class="report-main">
          <div class="report-summary">
            <div class="kpi-card accent-purple"><div class="kpi-label">${OB.icon('tasks', 14)} Задач в выборке</div><div class="kpi-value">${tasks.length}</div><div class="kpi-note">${state.config.project_id ? OB.esc(OB.project(state.config.project_id)?.name || '') : 'по всем доступным проектам'}</div></div>
            <div class="kpi-card accent-teal"><div class="kpi-label">${OB.icon('check', 14)} Доля выполненных</div><div class="kpi-value">${pct}%</div><div class="kpi-note">${done} из ${tasks.length} задач</div></div>
            <div class="kpi-card accent-amber"><div class="kpi-label">${OB.icon('clock', 14)} Оценка</div><div class="kpi-value">${Math.round(totalEst * 10) / 10}<span style="font-size:14px;font-weight:600"> ч</span></div><div class="kpi-note">суммарная оценка</div></div>
            <div class="kpi-card"><div class="kpi-label">${OB.icon('history', 14)} Затрачено</div><div class="kpi-value">${Math.round(totalSpent * 10) / 10}<span style="font-size:14px;font-weight:600"> ч</span></div><div class="kpi-note">ручные трудозатраты</div></div>
          </div>
          <div class="card card-pad mb-16"><div class="section-head"><div><div class="section-title">${OB.esc(state.name)}</div><div class="muted small mt-4">${OB.esc(GROUP_LABELS[c.group_by] || '')} · ${OB.esc(METRIC_LABELS[c.metric] || '')} · ${tasks.length} ${OB.plural(tasks.length, 'задача', 'задачи', 'задач')} в выборке</div></div><span class="badge badge-outline">${chart === '' ? 'Таблица' : c.chart === 'bar' ? 'Столбцы' : 'Кольцо'}</span></div>${chart || `<div class="empty-state" style="padding:26px 12px"><p>Для табличного вида диаграмма скрыта — подробные данные ниже.</p></div>`}</div>
          <div class="table-wrap"><div class="section-head" style="padding:15px 18px 0;margin-bottom:0"><div class="section-title">Детализация</div><span class="muted small">${groups.length} ${OB.plural(groups.length, 'группа', 'группы', 'групп')}</span></div><div class="table-scroll">${table}</div></div>
        </div>
      </div>`;

    root.querySelectorAll('[data-report-id]').forEach(b => b.onclick = () => { const r = reports.find(x => x.id === Number(b.dataset.reportId)); if (!r) return; state.selectedId = r.id; state.name = r.name; state.config = readConfig(r.config || {}); render(root); });
    root.querySelectorAll('[data-cfg]').forEach(el => {
      const path = el.dataset.cfg;
      el.onchange = () => {
        if (path === 'name') { state.name = el.value; return; }
        let val = el.value; if (path === 'project_id') val = val ? Number(val) : null;
        if (path === 'f.date_from' || path === 'f.date_to') val = val || null;
        if (path.startsWith('f.')) state.config.filters[path.slice(2)] = val; else state.config[path] = val;
        render(root);
      };
      if (path === 'name') el.oninput = () => { state.name = el.value; };
    });
    for (const [name, key] of [['report-assignees', 'assignee_ids'], ['report-priorities', 'priorities']]) {
      const el = root.querySelector(`[data-picker="${name}"]`);
      el.addEventListener('toggle', () => { if (el.open) state.open = name; else if (state.open === name && el.isConnected) state.open = null; });
      el.addEventListener('change', () => { state.config.filters[key] = OB.readPicker(root, name); render(root); });
    }
    root.querySelector('[data-role="period-preset"]').onchange = (e) => {
      const v = e.target.value; const f = state.config.filters; const today = OB.today();
      if (!v) { f.date_from = null; f.date_to = null; }
      else if (v === 'overdue') { f.date_from = null; f.date_to = OB.toDateStr(OB.addDays(today, -1)); }
      else if (v === 'today') { f.date_from = today; f.date_to = today; }
      else if (v === 'week') { f.date_from = today; f.date_to = OB.toDateStr(OB.addDays(today, 7)); }
      else if (v === 'month') { const d = new Date(); f.date_from = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; f.date_to = OB.toDateStr(new Date(d.getFullYear(), d.getMonth() + 1, 0)); }
      render(root);
    };
    root.querySelector('[data-action="new-report"]').onclick = () => { state.selectedId = null; state.name = 'Новый отчёт'; state.config = defaultConfig(); render(root); };
    root.querySelector('[data-action="save-report"]').onclick = async () => {
      const name = state.name.trim() || 'Отчёт'; state.name = name;
      const shared = !!root.querySelector('[data-role="report-shared"]')?.checked;
      const sel = state.selectedId ? reports.find(r => r.id === state.selectedId) : null; const editable = sel && (sel.owner_id === OB.me().id || OB.isAdmin());
      try {
        if (editable) { await OB.api('PATCH', '/api/reports/' + sel.id, { name, config: state.config, shared }); state.name = name; }
        else { const r = await OB.api('POST', '/api/reports', { name, config: state.config, shared }); state.selectedId = r.id; }
        await OB.refresh(); OB.success('Отчёт сохранён'); render(root);
      } catch (e) { OB.error(e); }
    };
    root.querySelector('[data-action="delete-report"]')?.addEventListener('click', async () => {
      const sel = reports.find(r => r.id === state.selectedId); if (!sel) return;
      const ok = await OB.confirm({ title: 'Удалить отчёт?', text: `Отчёт «${sel.name}» будет удалён.`, confirmText: 'Удалить' }); if (!ok) return;
      try { await OB.api('DELETE', '/api/reports/' + sel.id); state.selectedId = null; state.config = defaultConfig(); state.name = 'Новый отчёт'; await OB.refresh(); OB.success('Отчёт удалён'); render(root); } catch (e) { OB.error(e); }
    });
    root.querySelector('[data-action="report-csv"]').onclick = () => exportCSV(groups);
  }

  function renderChart(groups, c) {
    if (c.chart === 'table') return '';
    if (!groups.length) return `<div class="empty-state" style="padding:36px 12px"><div class="empty-icon">${OB.icon('reports', 24)}</div><h3>Нет данных для отчёта</h3><p>Измените фильтры или добавьте задачи в выбранный проект.</p></div>`;
    if (c.chart === 'bar') {
      const max = Math.max(...groups.map(g => g.value), 0.0001);
      return `<div class="chart-bars-vertical">${groups.map(g => `<div class="chart-vcol"><div class="chart-vbar-wrap"><div class="chart-vbar" style="height:${Math.max(3, Math.round(g.value / max * 180))}px;background:linear-gradient(180deg, ${OB.esc(g.color)}, ${OB.esc(g.color)}cc)"><span class="v">${OB.esc(fmtMetric(g.value, c.metric))}</span></div></div><div class="chart-vlabel" title="${OB.esc(g.label)}">${OB.esc(g.label)}</div></div>`).join('')}</div>`;
    }
    const total = groups.reduce((s, g) => s + g.value, 0);
    return `<div class="donut-wrap" style="justify-content:flex-start;padding:12px 4px">${OB.donut(groups.map(g => ({ label: g.label, value: g.value, color: g.color })), { total: c.metric === 'count' ? getTasks().length : Math.round(total * 100) / 100, label: c.metric === 'count' ? 'задач' : 'ч', size: 174 })}<div class="legend" style="flex:1;min-width:190px">${groups.map(g => `<div class="legend-item"><span class="dot" style="background:${OB.esc(g.color)}"></span><span style="flex:1">${OB.esc(g.label)}</span><span class="n">${OB.esc(fmtMetric(g.value, c.metric))}${c.metric !== 'count' && total ? ` · ${Math.round(g.value / total * 100)}%` : ''}</span></div>`).join('')}</div></div>`;
  }

  function renderTable(groups, c) {
    if (!groups.length) return `<div class="empty-state" style="padding:30px"><p>Нет строк для отображения.</p></div>`;
    return `<table class="data-table"><thead><tr><th>${OB.esc(GROUP_LABELS[c.group_by] || 'Группа')}</th><th>Задач</th><th>Выполнено</th><th>Просрочено</th><th>Оценка, ч</th><th>Затрачено, ч</th><th>Авто, ч</th><th>${OB.esc(METRIC_LABELS[c.metric] || 'Метрика')}</th></tr></thead><tbody>${groups.map(g => `<tr><td><span class="row gap-6"><span style="width:8px;height:8px;border-radius:3px;background:${OB.esc(g.color)};display:inline-block"></span><b>${OB.esc(g.label)}</b></span></td><td>${g.count}</td><td>${g.done}</td><td class="${g.overdue ? 'overdue-text' : ''}">${g.overdue}</td><td>${g.estimate.toFixed(1)}</td><td>${g.spent.toFixed(1)}</td><td>${g.auto.toFixed(1)}</td><td><b>${OB.esc(fmtMetric(g.value, c.metric))}</b></td></tr>`).join('')}</tbody></table>`;
  }

  function exportCSV(groups) {
    const c = state.config; const rows = [[GROUP_LABELS[c.group_by] || 'Группа', 'Задач', 'Выполнено', 'Просрочено', 'Оценка, ч', 'Затрачено, ч', 'Авто, ч', METRIC_LABELS[c.metric] || 'Метрика']];
    for (const g of groups) rows.push([g.label, g.count, g.done, g.overdue, g.estimate.toFixed(2), g.spent.toFixed(2), g.auto.toFixed(2), c.metric === 'count' ? g.value : g.value.toFixed(2)]);
    const csv = '\uFEFF' + rows.map(r => r.map(v => '"' + String(v ?? '').replace(/"/g, '""') + '"').join(';')).join('\r\n');
    OB.download(`orbita-report-${OB.today()}.csv`, csv, 'text/csv;charset=utf-8'); OB.success('Отчёт экспортирован в CSV');
  }

  OB.views.reports = { render };
})();
