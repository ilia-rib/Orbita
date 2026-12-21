(function () {
  'use strict';
  const OB = window.Orbita;
  const filters = { view: 'all', search: '', project: '', status: '', assignee: '', priority: '', sort: 'due', limit: 80 };

  function getFiltered() {
    const me = OB.me(); const today = OB.today();
    let list = OB.state.tasks.filter(t => !t.archived);
    if (filters.project) list = list.filter(t => t.project_id === Number(filters.project));
    if (filters.view === 'mine') list = list.filter(t => t.assignee_id === me.id && !OB.isDone(t));
    if (filters.view === 'overdue') list = list.filter(t => OB.isOverdue(t));
    if (filters.view === 'done') list = list.filter(t => OB.isDone(t));
    if (filters.status) list = list.filter(t => t.status_id === Number(filters.status));
    if (filters.assignee === 'none') list = list.filter(t => !t.assignee_id);
    else if (filters.assignee) list = list.filter(t => t.assignee_id === Number(filters.assignee));
    if (filters.priority) list = list.filter(t => t.priority === filters.priority);
    const q = filters.search.trim().toLowerCase();
    if (q) list = list.filter(t => OB.taskSearchText(t).includes(q));
    const prioOrder = { critical: 0, high: 1, normal: 2, low: 3 };
    if (filters.sort === 'due') list.sort((a, b) => (a.due_date || '9999-12-31').localeCompare(b.due_date || '9999-12-31') || a.id - b.id);
    else if (filters.sort === 'priority') list.sort((a, b) => (prioOrder[a.priority] ?? 9) - (prioOrder[b.priority] ?? 9) || (a.due_date || '9999').localeCompare(b.due_date || '9999'));
    else if (filters.sort === 'updated') list.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    else if (filters.sort === 'created') list.sort((a, b) => b.created_at.localeCompare(a.created_at));
    else list.sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }));
    return list;
  }

  function csvCell(v) { return '"' + String(v ?? '').replace(/"/g, '""') + '"'; }
  function exportCSV(list) {
    const rows = [['Ключ', 'Название', 'Проект', 'Статус', 'Приоритет', 'Исполнитель', 'Планируемое начало', 'Срок', 'Планируемая дата', 'Фактическая дата', 'Оценка, ч', 'Затрачено, ч', 'Авто, ч', 'Теги', 'Описание']];
    for (const t of list) {
      const p = OB.project(t.project_id), s = OB.status(t.status_id), u = OB.user(t.assignee_id);
      rows.push([t.key, t.title, p ? p.name : '', s ? s.name : '', (OB.PRIORITIES[t.priority] || {}).label || t.priority, u ? u.display_name : '', t.start_date || '', t.due_date || '', t.planned_date || '', t.actual_date || '', OB.minsToHours(t.estimate_minutes), OB.minsToHours(t.spent_minutes), t.auto_elapsed_minutes == null ? '' : OB.minsToHours(t.auto_elapsed_minutes), (t.tags || []).join(', '), t.description || '']);
    }
    const csv = '\uFEFF' + rows.map(r => r.map(csvCell).join(';')).join('\r\n');
    OB.download(`orbita-tasks-${OB.today()}.csv`, csv, 'text/csv;charset=utf-8');
    OB.success('Список задач экспортирован в CSV');
  }

  function render(root, ctx = {}) {
    if (ctx.query && ctx.query.project) {
      Object.assign(filters, { project: String(ctx.query.project), view: 'all', status: '', assignee: '', priority: '', search: '', limit: 80 });
      ctx.query.project = null;
      try { history.replaceState(null, '', '#/tasks'); } catch { /* ignore */ }
    }
    if (ctx.query && ctx.query.view && ['all', 'mine', 'overdue', 'done'].includes(ctx.query.view)) filters.view = ctx.query.view;
    const list = getFiltered();
    const visible = list.slice(0, filters.limit);
    const statuses = filters.project ? OB.projectStatuses(filters.project) : OB.state.statuses;
    const tabs = [['all', 'Все задачи'], ['mine', 'Мои задачи'], ['overdue', 'Просроченные'], ['done', 'Выполненные']];
    const today = OB.today();
    root.innerHTML = `
      <div class="page-head">
        <div><h1>Задачи</h1><div class="desc">Единый список задач по всем доступным проектам. Фильтруйте, сортируйте и открывайте карточку для редактирования.</div></div>
        <div class="page-actions"><button class="btn" data-action="export-csv">${OB.icon('download', 15)} Экспорт CSV</button><button class="btn btn-primary" data-action="new-task">${OB.icon('plus', 16)} Новая задача</button></div>
      </div>
      <div class="filter-bar">
        <div class="segmented">${tabs.map(([k, l]) => `<button class="${filters.view === k ? 'active' : ''}" data-view="${k}">${l}</button>`).join('')}</div>
        <div class="search-box"><span class="icon">${OB.icon('search', 15)}</span><input class="input" data-filter="search" placeholder="Поиск по задачам…" value="${OB.esc(filters.search)}"></div>
        <select class="select" data-filter="project">${OB.projectOptions(filters.project, 'Все проекты')}</select>
        <select class="select" data-filter="status">${OB.optionsHTML(statuses.map(s => ({ value: s.id, label: s.name })), filters.status, 'Все статусы')}</select>
        <select class="select" data-filter="assignee">${OB.userOptions(filters.assignee, 'Все исполнители')}<option value="none" ${filters.assignee === 'none' ? 'selected' : ''}>Без исполнителя</option></select>
        <select class="select" data-filter="priority">${OB.optionsHTML(Object.entries(OB.PRIORITIES).map(([v, m]) => ({ value: v, label: m.label })), filters.priority, 'Любой приоритет')}</select>
        <select class="select" data-filter="sort">${OB.optionsHTML([['due', 'Сначала по сроку'], ['priority', 'По приоритету'], ['updated', 'Недавно изменённые'], ['created', 'Новые'], ['key', 'По ключу']].map(([v, l]) => ({ value: v, label: l })), filters.sort)}</select>
        <button class="btn btn-ghost btn-sm" data-action="reset-filters">${OB.icon('x', 13)} Сбросить</button>
        <span class="filter-count">Найдено: <b>${list.length}</b></span>
      </div>
      ${list.length ? `<div class="table-wrap mobile-cardify">
        <div class="table-scroll"><table class="data-table">
          <thead><tr><th>Задача</th><th>Проект</th><th>Статус</th><th>Приоритет</th><th>Исполнитель</th><th>Срок</th><th>Затрачено</th><th>Обновлена</th></tr></thead>
          <tbody>${visible.map(t => {
            const p = OB.project(t.project_id), s = OB.status(t.status_id), u = OB.user(t.assignee_id), done = OB.isDone(t), overdue = OB.isOverdue(t);
            return `<tr class="clickable" data-task-id="${t.id}">
              <td><div class="task-title-cell"><span class="task-key">${OB.esc(t.key)}</span><div><div class="task-title ${done ? 'done' : ''}">${OB.esc(t.title)}</div>${(t.tags || []).length ? `<div class="chips-row" style="margin-top:4px">${t.tags.slice(0, 3).map(x => `<span class="tag">${OB.esc(x)}</span>`).join('')}</div>` : ''}</div></div></td>
              <td><span class="muted nowrap">${OB.esc(p ? p.name : '—')}</span></td>
              <td>${OB.statusChip(s)}</td>
              <td>${OB.priorityHTML(t.priority)}</td>
              <td>${u ? `<span class="row gap-6">${OB.avatar(u, 'sm')}<span class="nowrap">${OB.esc(u.display_name)}</span></span>` : '<span class="muted">—</span>'}</td>
              <td class="nowrap ${overdue ? 'overdue-text' : ''}">${t.due_date ? OB.fmtDateShort(t.due_date) : '<span class="muted">—</span>'}</td>
              <td class="nowrap"><span>${t.spent_minutes ? OB.fmtMinutes(t.spent_minutes) : '<span class="muted">—</span>'}</span>${t.estimate_minutes ? `<span class="muted small"> / ${OB.fmtMinutes(t.estimate_minutes)}</span>` : ''}</td>
              <td class="nowrap muted small">${OB.timeAgo(t.updated_at)}</td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>
        <div class="mobile-cards">${visible.map(t => { const s = OB.status(t.status_id), u = OB.user(t.assignee_id), done = OB.isDone(t); return `<div class="mobile-task-card" data-task-id="${t.id}"><div class="mt-top"><span class="task-key">${OB.esc(t.key)}</span>${OB.statusChip(s)}${OB.priorityHTML(t.priority)}</div><div class="mt-title ${done ? 'task-title done' : ''}">${OB.esc(t.title)}</div><div class="mt-meta"><span>${OB.esc(OB.project(t.project_id)?.name || '')}</span>${u ? `<span class="row gap-4">${OB.avatar(u, 'sm')} ${OB.esc(u.display_name)}</span>` : ''}${t.due_date ? `<span class="${OB.isOverdue(t) ? 'overdue-text' : ''}">${OB.icon('calendar', 12)} ${OB.fmtDateShort(t.due_date)}</span>` : ''}</div></div>`; }).join('')}</div>
      </div>
      ${list.length > filters.limit ? `<div class="text-center mt-16"><button class="btn" data-action="more">Показать ещё ${Math.min(80, list.length - filters.limit)} из ${list.length - filters.limit}</button></div>` : ''}`
      : OB.emptyState('tasks', filters.search || filters.project || filters.status || filters.assignee || filters.priority || filters.view !== 'all' ? 'Ничего не найдено' : 'Задач пока нет', filters.search || filters.project || filters.status || filters.assignee || filters.priority || filters.view !== 'all' ? 'Попробуйте изменить условия фильтрации или сбросьте фильтры.' : 'Создайте первую задачу — она появится в списке, на доске и в диаграмме Ганта.', `<button class="btn btn-primary mt-8" data-action="new-task-or-reset">${OB.icon('plus', 15)} ${filters.search || filters.project || filters.status || filters.assignee || filters.priority || filters.view !== 'all' ? 'Сбросить фильтры' : 'Создать задачу'}</button>`)}
      <div class="mt-12 muted small">Сроки выделены красным, если задача просрочена. Затраченное время можно указать вручную в карточке; время «авто» рассчитывается от назначения исполнителя до завершения.</div>`;

    root.querySelectorAll('[data-view]').forEach(b => b.onclick = () => { filters.view = b.dataset.view; filters.limit = 80; render(root); });
    root.querySelectorAll('[data-filter]').forEach(el => {
      const key = el.dataset.filter;
      const handler = () => { filters[key] = el.value; filters.limit = 80; if (key === 'project') filters.status = ''; render(root); if (key === 'search') { const inp = root.querySelector('[data-filter="search"]'); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } } };
      if (el.tagName === 'SELECT') el.onchange = handler;
      else el.oninput = OB.debounce(handler, 280);
    });
    root.querySelector('[data-action="reset-filters"]').onclick = () => { Object.assign(filters, { view: 'all', search: '', project: '', status: '', assignee: '', priority: '', limit: 80 }); render(root); };
    root.querySelectorAll('[data-action="new-task"]').forEach(b => b.onclick = () => OB.openTask(null, { projectId: filters.project || null }));
    root.querySelector('[data-action="export-csv"]').onclick = () => exportCSV(list);
    root.querySelector('[data-action="more"]')?.addEventListener('click', () => { filters.limit += 80; render(root); });
    root.querySelector('[data-action="new-task-or-reset"]')?.addEventListener('click', () => {
      if (filters.search || filters.project || filters.status || filters.assignee || filters.priority || filters.view !== 'all') { Object.assign(filters, { view: 'all', search: '', project: '', status: '', assignee: '', priority: '', limit: 80 }); render(root); }
      else OB.openTask(null);
    });
    root.querySelectorAll('[data-task-id]').forEach(el => el.onclick = (e) => { if (e.target.closest('button, a')) return; OB.openTask(Number(el.dataset.taskId), { onChanged: () => OB.rerender() }); });
  }

  OB.views.tasks = { render, getFiltered, filters };
})();
