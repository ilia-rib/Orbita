(function () {
  'use strict';
  const OB = window.Orbita;
  const bstate = { boardId: null, quick: null };

  function currentBoard(pid) {
    const boards = OB.state.boards.filter(b => b.project_id === pid);
    if (!boards.length) return null;
    return boards.find(b => b.id === bstate.boardId) || boards[0];
  }

  function render(root, ctx = {}) {
    let pid = ctx.query && ctx.query.project ? Number(ctx.query.project) : null;
    if (!pid || !OB.project(pid)) {
      if (bstate.boardId) { const existing = OB.state.boards.find(b => b.id === bstate.boardId); if (existing) pid = existing.project_id; }
      if (!pid) pid = OB.state.projects.find(p => !p.archived)?.id || OB.state.projects[0]?.id;
    }
    if (!pid) {
      root.innerHTML = `<div class="page-head"><div><h1>Agile-доски</h1><div class="desc">Канбан-доски по статусам проекта.</div></div></div>` + OB.emptyState('board', 'Нет доступных досок', 'Сначала создайте проект и добавьте задачи.');
      return;
    }
    const project = OB.project(pid); const boards = OB.projectBoards(pid); let board = currentBoard(pid);
    if (bstate.boardId !== board.id || !bstate.quick) {
      bstate.boardId = board.id;
      bstate.quick = { assignee: board.filters.assignee_id || '', priority: board.filters.priority || '', search: '' };
    }
    const quick = bstate.quick;
    const statuses = OB.projectStatuses(pid);
    const fields = OB.projectFields(pid).filter(f => f.visible);
    const cardCustomFields = fields.filter(f => !f.builtin && (f.show_on_card || (board.card_fields || []).includes(f.key)));
    const taskPass = (t) => {
      if (t.archived) return false;
      if (quick.assignee === 'none' && OB.assigneeIds(t).length) return false;
      if (quick.assignee && quick.assignee !== 'none' && !OB.isAssignee(t, quick.assignee)) return false;
      if (quick.priority && t.priority !== quick.priority) return false;
      if (quick.search && !OB.taskSearchText(t).includes(quick.search.trim().toLowerCase())) return false;
      return true;
    };
    const visibleTasks = OB.state.tasks.filter(t => t.project_id === pid && taskPass(t));
    const showPriority = fields.some(f => f.builtin && f.key === 'priority' && f.show_on_card);
    const showDue = fields.some(f => f.builtin && f.key === 'due_date' && f.show_on_card) || !fields.some(f => f.builtin && f.key === 'due_date');
    const showTags = fields.some(f => f.builtin && f.key === 'tags' && f.show_on_card);
    const showAssignee = fields.some(f => f.builtin && f.key === 'assignee' && f.show_on_card);

    const editable = OB.canEdit(pid);
    const cardHtml = (t) => {
      const due = t.due_date; const overdue = OB.isOverdue(t);
      return `<article class="board-card" draggable="${editable}" data-card-id="${t.id}" data-status-id="${t.status_id}" tabindex="0">
        <div class="key-row"><span class="task-key">${OB.esc(t.key)}</span><div class="row gap-4">${showPriority ? OB.priorityHTML(t.priority) : ''}<select class="select quick-move" data-quick-move="${t.id}" title="Переместить в статус" aria-label="Переместить задачу" ${editable ? '' : 'disabled'}>${OB.statusOptions(pid, t.status_id)}</select></div></div>
        <div class="title">${OB.esc(t.title)}</div>
        ${showTags && (t.tags || []).length ? `<div class="tags">${t.tags.slice(0, 4).map(x => `<span class="tag">${OB.esc(x)}</span>`).join('')}</div>` : ''}
        ${cardCustomFields.length ? `<div class="custom-line">${cardCustomFields.map(f => { const v = OB.fieldValue(t, f); if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length) || v === false) return ''; return `<span><b>${OB.esc(f.label)}:</b> ${OB.displayFieldValue(t, f)}</span>`; }).join('')}</div>` : ''}
        <div class="card-meta">${showAssignee ? OB.assigneesHTML(t) : ''}${showDue && due ? `<span class="due ${overdue ? 'overdue' : ''}">${OB.icon('calendar', 12)} ${OB.fmtDate(due, { short: true })}</span>` : ''}${!showDue && OB.assigneeNames(t) ? `<span class="due">${OB.esc(OB.assigneeNames(t))}</span>` : ''}${t.estimate_minutes ? `<span class="due" style="margin-left:${due ? '0' : 'auto'}">${OB.icon('clock', 11)} ${OB.fmtMinutes(t.estimate_minutes)}</span>` : ''}</div>
      </article>`;
    };
    const columnHtml = (s, list) => {
      const count = list.length; const over = s.wip_limit && count > s.wip_limit;
      return `<section class="board-col" data-drop-status="${s.id}">
        <div class="board-col-head"><span class="dot" style="background:${OB.esc(s.color)}"></span><span class="nm">${OB.esc(s.name)}</span><span class="count">${count}</span>${s.wip_limit ? `<span class="wip ${over ? 'over' : ''}" title="WIP-лимит">WIP ${count}/${s.wip_limit}</span>` : ''}</div>
        <div class="board-cards">${list.map(cardHtml).join('') || `<div class="muted small" style="text-align:center;padding:17px 6px;border:1px dashed #cfd6e3;border-radius:9px">${editable ? 'Перетащите задачу сюда' : 'Задач нет'}</div>`}</div>
        ${editable ? `<button class="board-add" data-add-to-status="${s.id}">${OB.icon('plus', 13)} Добавить задачу</button>` : ''}
      </section>`;
    };

    let lanes;
    if (board.swimlane === 'assignee') {
      const people = [{ id: null, label: 'Без исполнителя', color: '#94a3b8' }, ...OB.projectMembers(pid).filter(m => m.role !== 'owner').map(m => ({ id: m.user_id, label: m.user.display_name, color: m.user.color }))];
      lanes = people.map(person => ({ key: person.id == null ? 'none' : person.id, label: person.label, color: person.color, tasks: visibleTasks.filter(t => (person.id == null ? !OB.assigneeIds(t).length : OB.isAssignee(t, person.id))) })).filter(l => l.tasks.length || l.key === 'none');
      lanes = lanes.filter(l => l.tasks.length);
    } else if (board.swimlane === 'priority') {
      lanes = Object.entries(OB.PRIORITIES).map(([k, m]) => ({ key: k, label: m.label, color: m.color, tasks: visibleTasks.filter(t => t.priority === k) })).filter(l => l.tasks.length);
      if (!lanes.length) lanes = [{ key: 'all', label: 'Все задачи', color: '#5b5bd6', tasks: visibleTasks }];
    } else lanes = [{ key: 'all', label: null, tasks: visibleTasks }];

    const totalAll = OB.state.tasks.filter(t => t.project_id === pid && !t.archived).length;
    const boardIndex = boards.findIndex(b => b.id === board.id);
    root.innerHTML = `
      <div class="page-head"><div><h1>Agile-доска</h1><div class="desc">Канбан проекта «${OB.esc(project.name)}». Перетаскивайте карточки между колонками, чтобы менять статус. На телефоне используйте выпадающий список на карточке.</div></div>
        <div class="page-actions">${OB.canManage(pid) ? `<button class="btn" data-action="board-edit">${OB.icon('settings', 15)} Настройки доски</button><button class="btn btn-primary" data-action="new-board">${OB.icon('plus', 16)} Новая доска</button>` : ''}</div></div>
      <div class="board-top">
        <select class="select" data-role="board-select" style="min-width:210px">${OB.optionsHTML(boards.map(b => ({ value: b.id, label: b.name })), board.id)}</select>
        <select class="select" data-role="board-project" style="min-width:210px">${OB.projectOptions(pid)}</select>
        <select class="select" data-quick="assignee" style="min-width:165px">${OB.userOptions(quick.assignee, 'Все исполнители')}<option value="none" ${quick.assignee === 'none' ? 'selected' : ''}>Без исполнителя</option></select>
        <select class="select" data-quick="priority" style="min-width:150px">${OB.optionsHTML(Object.entries(OB.PRIORITIES).map(([v, m]) => ({ value: v, label: m.label })), quick.priority, 'Любой приоритет')}</select>
        <div class="search-box" style="position:relative;min-width:170px"><input class="input input-sm" data-quick="search" placeholder="Поиск на доске…" value="${OB.esc(quick.search)}"></div>
        <span class="filter-count">На доске: <b>${visibleTasks.length}</b> из ${totalAll}${Object.values(quick).some(Boolean) ? ' · фильтр' : ''}</span>
      </div>
      ${visibleTasks.length || totalAll === 0 ? `<div class="${board.swimlane === 'none' ? 'board-wrap' : 'swimlanes'}">
        ${board.swimlane === 'none' ? statuses.map(s => columnHtml(s, visibleTasks.filter(t => t.status_id === s.id))).join('')
          : lanes.map(l => `<div class="swimlane-title"><span class="dot" style="width:8px;height:8px;border-radius:50%;background:${OB.esc(l.color || '#5b5bd6')};display:inline-block"></span>${OB.esc(l.label)}<span class="pill-count">${l.tasks.length}</span></div><div class="swimlane-cols">${statuses.map(s => columnHtml(s, l.tasks.filter(t => t.status_id === s.id))).join('')}</div>`).join('')}
      </div>` : OB.emptyState('filter', 'Под фильтр не попала ни одна задача', 'Измените исполнителя, приоритет или поисковый запрос. Очистить фильтры можно кнопкой ниже.', `<button class="btn mt-8" data-action="clear-board-filters">${OB.icon('x', 14)} Сбросить фильтры</button>`)}
      <div class="gantt-legend"><span><i style="background:#fff;border:1px solid var(--line)"></i> Карточка открывается по клику</span><span>${OB.icon('grip', 13)} Перетаскивание карточки меняет статус</span>${OB.mode === 'offline' ? '<span>USB-режим: изменения сохраняются на устройстве</span>' : ''}</div>`;

    root.querySelector('[data-role="board-select"]').onchange = (e) => { bstate.boardId = Number(e.target.value); bstate.quick = null; location.hash = '#/boards?project=' + pid; render(root, { query: { project: String(pid) } }); };
    root.querySelector('[data-role="board-project"]').onchange = (e) => { bstate.boardId = null; bstate.quick = null; location.hash = '#/boards?project=' + e.target.value; };
    root.querySelectorAll('[data-quick]').forEach(el => {
      const key = el.dataset.quick;
      const handler = () => { quick[key] = el.value; render(root, { query: { project: String(pid) } }); if (key === 'search') { const inp = root.querySelector('[data-quick="search"]'); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } } };
      if (el.tagName === 'SELECT') el.onchange = handler; else el.oninput = OB.debounce(handler, 260);
    });
    root.querySelector('[data-action="clear-board-filters"]')?.addEventListener('click', () => { Object.assign(quick, { assignee: '', priority: '', search: '' }); render(root, { query: { project: String(pid) } }); });
    root.querySelectorAll('[data-add-to-status]').forEach(b => b.onclick = () => OB.openTask(null, { projectId: pid, statusId: Number(b.dataset.addToStatus), onChanged: () => OB.rerender() }));
    root.querySelector('[data-action="board-edit"]')?.addEventListener('click', () => openBoardEditor(pid, board, root));
    root.querySelector('[data-action="new-board"]')?.addEventListener('click', () => openBoardEditor(pid, null, root));
    root.querySelectorAll('[data-card-id]').forEach(card => {
      card.addEventListener('click', (e) => { if (e.target.closest('select, button')) return; OB.openTask(Number(card.dataset.cardId), { onChanged: () => OB.rerender() }); });
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter') OB.openTask(Number(card.dataset.cardId), { onChanged: () => OB.rerender() }); });
      card.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', card.dataset.cardId); e.dataTransfer.effectAllowed = 'move'; card.classList.add('dragging'); });
      card.addEventListener('dragend', () => card.classList.remove('dragging'));
    });
    root.querySelectorAll('[data-quick-move]').forEach(sel => sel.onchange = async (e) => {
      e.stopPropagation(); const id = Number(sel.dataset.quickMove); const target = Number(sel.value);
      try { await moveTaskTo(id, target); } catch (err) { OB.error(err); OB.rerender(); }
    });
    root.querySelectorAll('.board-col').forEach(col => {
      col.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/plain')) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; col.classList.add('drag-over'); } });
      col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('drag-over'); });
      col.addEventListener('drop', async (e) => {
        e.preventDefault(); col.classList.remove('drag-over'); const id = Number(e.dataTransfer.getData('text/plain')); const target = Number(col.dataset.dropStatus);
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
    await OB.api('PATCH', '/api/tasks/' + taskId, { status_id: targetStatusId, position });
    await OB.refresh(); OB.rerender && OB.rerender(); OB.success('Статус задачи изменён');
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
