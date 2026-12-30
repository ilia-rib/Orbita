(function () {
  'use strict';
  const OB = window.Orbita;
  const KEY = 'orbita_boards';
  const bstate = { ids: null, boardId: null, quick: null, quickFor: null, lanes: 'project', pickerOpen: false, dragId: null };
  const ORDER = { todo: 0, in_progress: 1, done: 2 };

  function currentBoard(pid) {
    const boards = OB.state.boards.filter(b => b.project_id === pid);
    return boards.find(b => b.id === bstate.boardId) || boards[0] || null;
  }

  /** Выбранные проекты: из адреса, затем из прошлого выбора. Пустой выбор допустим, если его сделал сам пользователь. */
  function selectedIds(query) {
    const exists = (ids) => [...new Set(ids.map(Number))].filter(id => OB.project(id));
    if (query && query.project) { const ids = exists(String(query.project).split(',')); if (ids.length) return ids; }
    if (!bstate.ids) { try { const saved = JSON.parse(localStorage.getItem(KEY)) || {}; bstate.ids = saved.ids; if (['none', 'project', 'assignee', 'priority'].includes(saved.lanes)) bstate.lanes = saved.lanes; } catch { /* выбор не сохранился */ } }
    if (Array.isArray(bstate.ids) && (!bstate.ids.length || exists(bstate.ids).length)) return exists(bstate.ids);
    const first = OB.state.projects.find(p => !p.archived) || OB.state.projects[0]; return first ? [first.id] : [];
  }
  const remember = () => { try { localStorage.setItem(KEY, JSON.stringify({ ids: bstate.ids, lanes: bstate.lanes })); } catch { /* выбор не запомнится */ } };
  function select(ids) {
    bstate.ids = ids; remember();
    history.replaceState(null, '', '#/boards' + (ids.length ? '?project=' + ids.join(',') : ''));
  }

  /** Колонки доски. Одноимённые статусы разных проектов сливаются в одну колонку, даже если их категории различаются. */
  function columnsOf(ids) {
    const map = new Map();
    for (const pid of ids) OB.projectStatuses(pid).forEach((s, i) => {
      const key = ids.length > 1 ? OB.statusKey(s) : String(s.id);
      if (!map.has(key)) map.set(key, { name: s.name, color: s.color, category: s.category, order: i, wip_limit: ids.length > 1 ? null : s.wip_limit, statuses: new Map(), ids: new Set() });
      const col = map.get(key); if (!col.statuses.has(pid)) col.statuses.set(pid, s.id); col.ids.add(s.id); col.order = Math.max(col.order, i);
    });
    const cols = [...map.values()]; return ids.length > 1 ? cols.sort((x, y) => (ORDER[x.category] ?? 1) - (ORDER[y.category] ?? 1) || x.order - y.order) : cols;
  }

  function render(root, ctx = {}) {
    if (!OB.state.projects.length) {
      root.innerHTML = `<div class="page-head"><div><h1>Agile-доски</h1><div class="desc">Канбан-доски по статусам проекта.</div></div></div>` + OB.emptyState('board', 'Нет доступных досок', 'Сначала создайте проект и добавьте задачи.');
      return;
    }
    bstate.ids = selectedIds(ctx.query); if (ctx.query && ctx.query.project) remember();
    const items = OB.state.projects.filter(p => !p.archived).concat(OB.state.projects.filter(p => p.archived))
      .map(p => ({ value: p.id, label: `${p.key} · ${p.name}`, html: `<span class="dot-lg" style="background:${OB.esc(p.color)}"></span><span>${OB.esc(p.key)} · ${OB.esc(p.name)}${p.archived ? ' <span class="muted small">в архиве</span>' : ''}</span>` }));
    root.innerHTML = `<div data-role="board-head"></div>
      <div class="board-top"><div class="gantt-projects">${OB.pickerHTML('board-projects', items, bstate.ids, { empty: 'Выберите проекты', open: bstate.pickerOpen })}</div><button class="btn btn-sm" data-action="board-all">Все проекты</button><div class="board-tools" data-role="board-tools"></div></div>
      <div data-role="board-body"></div>`;
    const picker = root.querySelector('[data-picker="board-projects"]');
    picker.addEventListener('toggle', () => { bstate.pickerOpen = picker.open; });
    picker.addEventListener('change', () => { const ids = OB.readPicker(root, 'board-projects'); select(bstate.ids.filter(id => ids.includes(id)).concat(ids.filter(id => !bstate.ids.includes(id)))); draw(root); });
    root.querySelector('[data-action="board-all"]').onclick = () => { select(OB.state.projects.filter(p => !p.archived).map(p => p.id)); render(root); };
    draw(root);
  }

  /** Перерисовывает всё, кроме списка проектов: он остаётся открытым, пока в нём отмечают проекты. */
  function draw(root) {
    const ids = bstate.ids, many = ids.length > 1, pid = ids[0], project = OB.project(pid);
    const headBox = root.querySelector('[data-role="board-head"]'), tools = root.querySelector('[data-role="board-tools"]'), bodyBox = root.querySelector('[data-role="board-body"]');
    if (!ids.length) {
      headBox.innerHTML = '<div class="page-head"><div><h1>Agile-доска</h1><div class="desc">Отметьте один или несколько проектов.</div></div></div>'; tools.innerHTML = '';
      bodyBox.innerHTML = OB.emptyState('board', 'Проекты не выбраны', 'Отметьте один или несколько проектов в списке над доской.'); return;
    }
    const boards = many ? [] : OB.projectBoards(pid), board = (many ? null : currentBoard(pid)) || { id: null, name: 'Доска', swimlane: many ? bstate.lanes : 'none', filters: {}, card_fields: [] };
    // У доски одного проекта свои сохранённые фильтры, у общей доски — пустые.
    const quickFor = many ? 'many' : board.id;
    if (bstate.quickFor !== quickFor || !bstate.quick) { bstate.quickFor = quickFor; bstate.quick = { assignee: board.filters.assignee_id || '', priority: board.filters.priority || '', search: '' }; }
    if (!many) bstate.boardId = board.id;
    const quick = bstate.quick, columns = columnsOf(ids);
    const viewOf = new Map(ids.map(id => {
      const fields = OB.projectFields(id).filter(f => f.visible), on = (key) => fields.some(f => f.builtin && f.key === key && f.show_on_card);
      return [id, { custom: fields.filter(f => !f.builtin && (f.show_on_card || (board.card_fields || []).includes(f.key))), priority: on('priority'), due: on('due_date') || !fields.some(f => f.builtin && f.key === 'due_date'), tags: on('tags'), assignee: on('assignee') }];
    }));
    const taskPass = (t) => {
      if (t.archived) return false;
      if (quick.assignee === 'none' && OB.assigneeIds(t).length) return false;
      if (quick.assignee && quick.assignee !== 'none' && !OB.isAssignee(t, quick.assignee)) return false;
      if (quick.priority && t.priority !== quick.priority) return false;
      if (quick.search && !OB.taskSearchText(t).includes(quick.search.trim().toLowerCase())) return false;
      return true;
    };
    const visibleTasks = OB.state.tasks.filter(t => ids.includes(t.project_id) && taskPass(t));
    const editable = ids.some(id => OB.canEdit(id));
    const cardHtml = (t) => {
      const show = viewOf.get(t.project_id), may = OB.canEdit(t.project_id), due = t.due_date; const overdue = OB.isOverdue(t);
      return `<article class="board-card" draggable="${may}" data-card-id="${t.id}" data-status-id="${t.status_id}" tabindex="0">
        <div class="key-row"><span class="task-key" ${many ? `title="${OB.esc(OB.project(t.project_id).name)}"` : ''}>${many ? `<span class="dot-lg" style="background:${OB.esc(OB.project(t.project_id).color)}"></span> ` : ''}${OB.esc(t.key)}</span><div class="row gap-4">${show.priority ? OB.priorityHTML(t.priority) : ''}<select class="select quick-move" data-quick-move="${t.id}" title="Переместить в статус" aria-label="Переместить задачу" ${may ? '' : 'disabled'}>${OB.statusOptions(t.project_id, t.status_id)}</select></div></div>
        <div class="title">${OB.esc(t.title)}</div>
        ${show.tags && (t.tags || []).length ? `<div class="tags">${t.tags.slice(0, 4).map(x => `<span class="tag">${OB.esc(x)}</span>`).join('')}</div>` : ''}
        ${show.custom.length ? `<div class="custom-line">${show.custom.map(f => { const v = OB.fieldValue(t, f); if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length) || v === false) return ''; return `<span><b>${OB.esc(f.label)}:</b> ${OB.displayFieldValue(t, f)}</span>`; }).join('')}</div>` : ''}
        <div class="card-meta">${show.assignee ? OB.assigneesHTML(t) : ''}${show.due && due ? `<span class="due ${overdue ? 'overdue' : ''}">${OB.icon('calendar', 12)} ${OB.fmtDate(due, { short: true })}</span>` : ''}${!show.due && OB.assigneeNames(t) ? `<span class="due">${OB.esc(OB.assigneeNames(t))}</span>` : ''}${t.estimate_minutes ? `<span class="due" style="margin-left:${due ? '0' : 'auto'}">${OB.icon('clock', 11)} ${OB.fmtMinutes(t.estimate_minutes)}</span>` : ''}</div>
      </article>`;
    };
    /** Проект для новой задачи в колонке: первый выбранный, где есть этот статус и право записи. */
    const addTo = (col, own) => (own ? [own] : ids).find(id => col.statuses.has(id) && OB.canEdit(id));
    const columnHtml = (s, list, own) => {
      const count = list.length; const over = s.wip_limit && count > s.wip_limit;
      return `<section class="board-col" data-col="${columns.indexOf(s)}">
        <div class="board-col-head"><span class="dot" style="background:${OB.esc(s.color)}"></span><span class="nm">${OB.esc(s.name)}</span><span class="count">${count}</span>${s.wip_limit ? `<span class="wip ${over ? 'over' : ''}" title="WIP-лимит">WIP ${count}/${s.wip_limit}</span>` : ''}</div>
        <div class="board-cards">${list.map(cardHtml).join('') || `<div class="muted small" style="text-align:center;padding:17px 6px;border:1px dashed var(--line-2);border-radius:9px">${editable ? 'Перетащите задачу сюда' : 'Задач нет'}</div>`}</div>
        ${addTo(s, own) ? `<button class="board-add" data-add-to="${columns.indexOf(s)}" data-add-project="${addTo(s, own)}">${OB.icon('plus', 13)} Добавить задачу</button>` : ''}
      </section>`;
    };

    let lanes;
    if (board.swimlane === 'assignee') {
      const people = [{ id: null, label: 'Без исполнителя', color: '#94a3b8' }, ...[...new Map(ids.flatMap(id => OB.projectMembers(id)).filter(m => m.role !== 'owner').map(m => [m.user_id, { id: m.user_id, label: m.user.display_name, color: m.user.color }])).values()]];
      lanes = people.map(person => ({ key: person.id == null ? 'none' : person.id, label: person.label, color: person.color, tasks: visibleTasks.filter(t => (person.id == null ? !OB.assigneeIds(t).length : OB.isAssignee(t, person.id))) })).filter(l => l.tasks.length || l.key === 'none');
      lanes = lanes.filter(l => l.tasks.length);
    } else if (board.swimlane === 'project') {
      lanes = ids.map(id => ({ key: id, label: `${OB.project(id).key} · ${OB.project(id).name}`, color: OB.project(id).color, tasks: visibleTasks.filter(t => t.project_id === id), columns: columns.filter(c => c.statuses.has(id)) }));
    } else if (board.swimlane === 'priority') {
      lanes = Object.entries(OB.PRIORITIES).map(([k, m]) => ({ key: k, label: m.label, color: m.color, tasks: visibleTasks.filter(t => t.priority === k) })).filter(l => l.tasks.length);
      if (!lanes.length) lanes = [{ key: 'all', label: 'Все задачи', color: '#5b5bd6', tasks: visibleTasks }];
    } else lanes = [{ key: 'all', label: null, tasks: visibleTasks }];

    const totalAll = OB.state.tasks.filter(t => ids.includes(t.project_id) && !t.archived).length;
    headBox.innerHTML = `<div class="page-head"><div><h1>Agile-доска</h1><div class="desc">${many ? `Общая доска: ${ids.length} ${OB.plural(ids.length, 'проект', 'проекта', 'проектов')}. Одинаковые статусы собраны в одну колонку.` : `Канбан проекта «${OB.esc(project.name)}».`} Перетаскивайте карточки между колонками, чтобы менять статус. На телефоне используйте выпадающий список на карточке.</div></div>
        <div class="page-actions">${!many && OB.canManage(pid) ? `<button class="btn" data-action="board-edit">${OB.icon('settings', 15)} Настройки доски</button><button class="btn btn-primary" data-action="new-board">${OB.icon('plus', 16)} Новая доска</button>` : ''}</div></div>`;
    tools.innerHTML = `
        ${many ? `<select class="select" data-role="board-lanes" aria-label="Дорожки" style="min-width:170px">${OB.optionsHTML([{ value: 'project', label: 'Дорожки: проекты' }, { value: 'assignee', label: 'Дорожки: исполнители' }, { value: 'priority', label: 'Дорожки: приоритет' }, { value: 'none', label: 'Без дорожек' }], bstate.lanes)}</select>`
          : `<select class="select" data-role="board-select" aria-label="Доска" style="min-width:180px">${OB.optionsHTML(boards.map(b => ({ value: b.id, label: b.name })), board.id)}</select>`}
        <select class="select" data-quick="assignee" style="min-width:165px">${OB.userOptions(quick.assignee, 'Все исполнители')}<option value="none" ${quick.assignee === 'none' ? 'selected' : ''}>Без исполнителя</option></select>
        <select class="select" data-quick="priority" style="min-width:150px">${OB.optionsHTML(Object.entries(OB.PRIORITIES).map(([v, m]) => ({ value: v, label: m.label })), quick.priority, 'Любой приоритет')}</select>
        <div class="search-box" style="position:relative;min-width:170px"><input class="input input-sm" data-quick="search" placeholder="Поиск на доске…" value="${OB.esc(quick.search)}"></div>
        <span class="filter-count">На доске: <b>${visibleTasks.length}</b> из ${totalAll}${Object.values(quick).some(Boolean) ? ' · фильтр' : ''}</span>`;
    bodyBox.innerHTML = `
      ${visibleTasks.length || totalAll === 0 ? `<div class="${board.swimlane === 'none' ? 'board-wrap' : 'swimlanes'}">
        ${board.swimlane === 'none' ? columns.map(s => columnHtml(s, visibleTasks.filter(t => s.ids.has(t.status_id)))).join('')
          : lanes.map((l, i) => `<div class="swimlane-title" ${l.columns ? `data-lane="${l.key}"` : ''}><span class="dot" style="width:8px;height:8px;border-radius:50%;background:${OB.esc(l.color || '#5b5bd6')};display:inline-block"></span>${OB.esc(l.label)}<span class="pill-count">${l.tasks.length}</span>${l.columns && lanes.length > 1 ? `<span class="lane-move"><button type="button" class="icon-btn" data-lane-move="-1" title="Поднять проект" aria-label="Поднять проект" ${i ? '' : 'disabled'}>${OB.icon('chevronUp', 16)}</button><button type="button" class="icon-btn" data-lane-move="1" title="Опустить проект" aria-label="Опустить проект" ${i < lanes.length - 1 ? '' : 'disabled'}>${OB.icon('chevronDown', 16)}</button></span>` : ''}</div><div class="swimlane-cols">${(l.columns || columns).map(s => columnHtml(s, l.tasks.filter(t => s.ids.has(t.status_id)), l.columns && l.key)).join('')}</div>`).join('')}
      </div>` : OB.emptyState('filter', 'Под фильтр не попала ни одна задача', 'Измените исполнителя, приоритет или поисковый запрос. Очистить фильтры можно кнопкой ниже.', `<button class="btn mt-8" data-action="clear-board-filters">${OB.icon('x', 14)} Сбросить фильтры</button>`)}
      <div class="gantt-legend"><span><i style="background:var(--surface);border:1px solid var(--line)"></i> Карточка открывается по клику</span><span>${OB.icon('grip', 13)} Перетаскивание карточки меняет статус</span>${OB.mode === 'offline' ? '<span>USB-режим: изменения сохраняются на устройстве</span>' : ''}</div>`;

    root.querySelector('[data-role="board-select"]')?.addEventListener('change', (e) => { bstate.boardId = Number(e.target.value); bstate.quick = null; draw(root); });
    root.querySelector('[data-role="board-lanes"]')?.addEventListener('change', (e) => { bstate.lanes = e.target.value; remember(); draw(root); });
    root.querySelectorAll('[data-quick]').forEach(el => {
      const key = el.dataset.quick;
      const handler = () => { quick[key] = el.value; draw(root); if (key === 'search') { const inp = root.querySelector('[data-quick="search"]'); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } } };
      if (el.tagName === 'SELECT') el.onchange = handler; else el.oninput = OB.debounce(handler, 260);
    });
    root.querySelector('[data-action="clear-board-filters"]')?.addEventListener('click', () => { Object.assign(quick, { assignee: '', priority: '', search: '' }); draw(root); });
    root.querySelectorAll('[data-add-to]').forEach(b => b.onclick = () => { const col = columns[b.dataset.addTo], to = Number(b.dataset.addProject); OB.openTask(null, { projectId: to, statusId: col.statuses.get(to), onChanged: () => OB.rerender() }); });
    root.querySelector('[data-action="board-edit"]')?.addEventListener('click', () => openBoardEditor(pid, board, root));
    root.querySelector('[data-action="new-board"]')?.addEventListener('click', () => openBoardEditor(pid, null, root));
    // Порядок дорожек — это порядок выбранных проектов; он запоминается в браузере.
    root.querySelectorAll('[data-lane-move]').forEach(b => b.onclick = () => {
      const id = Number(b.closest('[data-lane]').dataset.lane), step = Number(b.dataset.laneMove), next = ids.slice(), i = next.indexOf(id);
      next.splice(i, 1); next.splice(i + step, 0, id); select(next); draw(root);
      const same = root.querySelector(`[data-lane="${id}"] [data-lane-move="${step}"]`); same.closest('[data-lane]').scrollIntoView({ block: 'nearest' }); if (!same.disabled) same.focus();
    });
    root.querySelectorAll('[data-card-id]').forEach(card => {
      card.addEventListener('click', (e) => { if (e.target.closest('select, button')) return; OB.openTask(Number(card.dataset.cardId), { onChanged: () => OB.rerender() }); });
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter') OB.openTask(Number(card.dataset.cardId), { onChanged: () => OB.rerender() }); });
      card.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', card.dataset.cardId); e.dataTransfer.effectAllowed = 'move'; bstate.dragId = Number(card.dataset.cardId); card.classList.add('dragging'); });
      card.addEventListener('dragend', () => { bstate.dragId = null; card.classList.remove('dragging'); });
    });
    root.querySelectorAll('[data-quick-move]').forEach(sel => sel.onchange = async (e) => {
      e.stopPropagation(); const id = Number(sel.dataset.quickMove); const target = Number(sel.value);
      try { await moveTaskTo(id, target); } catch (err) { OB.error(err); OB.rerender(); }
    });
    root.querySelectorAll('.board-col').forEach(col => {
      // Перенести карточку можно только в статус её собственного проекта.
      const targetOf = (id) => { const t = OB.task(id); return t && columns[col.dataset.col].statuses.get(t.project_id); };
      col.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/plain') && (!bstate.dragId || targetOf(bstate.dragId))) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; col.classList.add('drag-over'); } });
      col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('drag-over'); });
      col.addEventListener('drop', async (e) => {
        e.preventDefault(); col.classList.remove('drag-over'); const id = Number(e.dataTransfer.getData('text/plain')); const target = targetOf(id);
        if (!id || !target) return;
        try { await moveTaskTo(id, target); } catch (err) { OB.error(err); OB.rerender(); }
      });
    });
  }

  async function moveTaskTo(taskId, targetStatusId) {
    const t = OB.task(taskId); if (!t) return;
    if (t.status_id === targetStatusId) return;
    const siblings = OB.state.tasks.filter(x => x.project_id === t.project_id && x.status_id === targetStatusId);
    const position = Math.max(0, ...siblings.map(x => Number(x.position) || 0)) + 1024;
    const res = await OB.api('PATCH', '/api/tasks/' + taskId, { status_id: targetStatusId, position });
    await OB.refresh(); OB.rerender && OB.rerender(); OB.success(res.review ? OB.reviewText(OB.task(taskId) || t) : 'Статус задачи изменён');
  }

  function openBoardEditor(pid, board, root) {
    if (!OB.canManage(pid)) { OB.toast('Настраивать доски могут администратор и руководитель проекта', 'error'); return; }
    const isNew = !board; const fields = OB.projectFields(pid);
    const initial = board || { name: '', swimlane: 'none', filters: {}, card_fields: [] };
    const ref = OB.openModal({
      title: isNew ? 'Новая Agile-доска' : 'Настройки доски', size: 'lg', sub: 'Колонки доски — статусы проекта; дорожки и фильтры помогают сфокусироваться',
      body: `<div class="form-grid">
        <div class="field span-2"><label>Название доски <span class="req">*</span></label><input class="input" data-role="b-name" value="${OB.esc(initial.name)}" placeholder="Например, Спринт команды" maxlength="100"></div>
        <div class="field"><label>Дорожки (swimlanes)</label><select class="select" data-role="b-swimlane">${OB.optionsHTML([{ value: 'none', label: 'Без дорожек' }, { value: 'assignee', label: 'По исполнителям' }, { value: 'priority', label: 'По приоритету' }], initial.swimlane)}</select></div>
        <div class="field"><label>Фильтр по исполнителю</label><select class="select" data-role="b-assignee">${OB.userOptions(initial.filters.assignee_id || '', 'Все исполнители')}</select></div>
        <div class="field"><label>Фильтр по приоритету</label><select class="select" data-role="b-priority">${OB.optionsHTML(Object.entries(OB.PRIORITIES).map(([v, m]) => ({ value: v, label: m.label })), initial.filters.priority || '', 'Любой приоритет')}</select></div>
        <div class="field"><label>Проект</label><input class="input" value="${OB.esc(OB.project(pid).name)}" disabled></div>
        <div class="field span-2"><label>Дополнительные поля на карточке</label><div class="chips-row" style="border:1px solid var(--line);border-radius:11px;padding:11px;gap:12px">${fields.filter(f => !f.builtin && f.type !== 'computed').map(f => `<label class="checkbox"><input type="checkbox" data-b-card-field value="${OB.esc(f.key)}" ${(initial.card_fields || []).includes(f.key) ? 'checked' : ''}><span>${OB.esc(f.label)}</span></label>`).join('') || '<span class="muted small">В проекте нет дополнительных полей для карточки.</span>'}</div><span class="hint">Системные поля отображаются на карточке согласно настройке «На карточке» в разделе «Поля задачи».</span></div>
        </div>
        <div class="modal-foot" style="padding:16px 0 0;margin-top:16px;border-top:1px solid var(--line)">${!isNew ? `<button class="btn btn-danger-soft left" data-role="b-delete">${OB.icon('trash', 14)} Удалить доску</button>` : ''}<button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-role="b-save">${OB.icon('save', 15)} Сохранить</button></div>`,
      onMount(el, close) {
        el.querySelector('[data-role="b-save"]').onclick = async () => {
          const name = el.querySelector('[data-role="b-name"]').value.trim(); if (!name) { OB.toast('Укажите название доски', 'error'); return; }
          const filters = { assignee_id: el.querySelector('[data-role="b-assignee"]').value ? Number(el.querySelector('[data-role="b-assignee"]').value) : null, priority: el.querySelector('[data-role="b-priority"]').value || null };
          const body = { project_id: pid, name, swimlane: el.querySelector('[data-role="b-swimlane"]').value, filters, card_fields: Array.from(el.querySelectorAll('[data-b-card-field]:checked')).map(i => i.value) };
          try { let id; if (isNew) id = (await OB.api('POST', '/api/boards', body)).id; else { id = board.id; await OB.api('PATCH', '/api/boards/' + board.id, body); } bstate.boardId = id; bstate.quick = null; await OB.refresh(); close(); OB.success('Доска сохранена'); if (OB.rerender) OB.rerender(); }
          catch (e) { OB.error(e); }
        };
        el.querySelector('[data-role="b-delete"]')?.addEventListener('click', async () => {
          const ok = await OB.confirm({ title: 'Удалить доску?', text: `Доска «${board.name}» будет удалена. Задачи и статусы проекта сохранятся.`, confirmText: 'Удалить доску' }); if (!ok) return;
          try { await OB.api('DELETE', '/api/boards/' + board.id); bstate.boardId = null; bstate.quick = null; await OB.refresh(); close(); OB.success('Доска удалена'); if (OB.rerender) OB.rerender(); } catch (e) { OB.error(e); }
        });
      },
    });
    void ref; void root;
  }

  OB.views.boards = { render };
})();
