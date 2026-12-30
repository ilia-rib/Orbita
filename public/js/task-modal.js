(function () {
  'use strict';
  const OB = window.Orbita;

  function esc(v) { return OB.esc(v); }
  function cleanKey(k) { return String(k).replace(/[^a-zA-Z0-9_]/g, '_'); }

  function renderFieldControl(field, value, opts = {}) {
    const key = cleanKey(field.key);
    const v = value;
    const common = `data-fkey="${key}" data-ftype="${esc(field.type)}"${field.builtin ? ` data-builtin="${esc(field.key)}"` : ' data-custom="1"'}`;
    const small = opts.small ? ' input-sm' : '';
    if (field.type === 'computed') {
      return `<div class="auto-time-box">${v != null ? `<b>${OB.fmtMinutes(v)}</b> — автоматически от назначения до завершения` : 'Рассчитывается автоматически после завершения задачи'}</div>`;
    }
    if (field.type === 'status') {
      const pid = opts.projectId || opts.task?.project_id;
      return `<select class="select${small}" ${common}>${OB.statusOptions(pid, v)}</select>`;
    }
    if (field.type === 'priority') {
      return `<select class="select${small}" ${common}>${OB.optionsHTML(Object.entries(OB.PRIORITIES).map(([value, m]) => ({ value, label: m.label })), v || 'normal')}</select>`;
    }
    if (field.builtin && field.key === 'assignee') {
      const pid = opts.projectId || opts.task?.project_id;
      return OB.pickerHTML('assignee', OB.assigneeItems(pid, v || []), v || [], { empty: 'Не назначен', disabled: !!opts.task && !OB.canEditTask(opts.task) });
    }
    if (field.type === 'user') {
      return `<select class="select${small}" ${common}>${OB.userOptions(v, 'Не назначен')}</select>`;
    }
    if (field.type === 'date') {
      return `<input type="date" class="input${small}" ${common} value="${esc(v || '')}">`;
    }
    if (field.type === 'number') {
      if (field.builtin && field.unit === 'hours') {
        return `<div class="input-group"><input type="number" min="0" step="0.25" class="input${small}" ${common} value="${v ? OB.minsToHours(v) : (v === 0 ? '0' : '')}" placeholder="0"><span class="addon">ч</span></div>`;
      }
      return `<input type="number" step="any" class="input${small}" ${common} value="${v === null || v === undefined ? '' : esc(v)}" placeholder="Число">`;
    }
    if (field.type === 'checkbox') {
      return `<label class="checkbox"><input type="checkbox" ${common} ${v ? 'checked' : ''}><span>${esc(opts.checkLabel || 'Да')}</span></label>`;
    }
    if (field.type === 'textarea') {
      return `<textarea class="textarea${small}" ${common} rows="${opts.rows || 5}" placeholder="Введите текст…">${esc(v || '')}</textarea>`;
    }
    if (field.type === 'select') {
      const options = (field.options || []).map(o => ({ value: o.value, label: o.label }));
      return `<select class="select${small}" ${common}>${OB.optionsHTML(options, v, 'Не выбрано')}</select>`;
    }
    if (field.type === 'multiselect') {
      const arr = Array.isArray(v) ? v.map(String) : [];
      const optsHtml = (field.options || []).map(o => `<label class="checkbox"><input type="checkbox" data-ms="${key}" value="${esc(o.value)}" ${arr.includes(String(o.value)) ? 'checked' : ''}><span>${esc(o.label)}</span></label>`).join('');
      return `<div class="chips-row" data-msgroup="${key}">${optsHtml || '<span class="muted small">Варианты не заданы</span>'}</div>`;
    }
    if (field.type === 'tags') {
      return `<input type="text" class="input${small}" ${common} value="${esc((Array.isArray(v) ? v : []).join(', '))}" placeholder="через запятую: срочно, клиент">`;
    }
    if (field.type === 'url') {
      return `<input type="url" class="input${small}" ${common} value="${esc(v || '')}" placeholder="https://…">`;
    }
    return `<input type="text" class="input${small}" ${common} value="${esc(v === null || v === undefined ? '' : v)}" placeholder="${esc(opts.placeholder || '')}">`;
  }
  OB.renderFieldControl = renderFieldControl;

  function readControl(root, field) {
    const key = cleanKey(field.key);
    if (field.type === 'computed') return undefined;
    if (field.builtin && field.key === 'assignee') return OB.readPicker(root, 'assignee');
    if (field.type === 'multiselect') {
      return Array.from(root.querySelectorAll(`input[data-ms="${key}"]:checked`)).map(el => el.value);
    }
    const el = root.querySelector(`[data-fkey="${key}"]`);
    if (!el) return undefined;
    if (field.type === 'checkbox') return !!el.checked;
    const raw = el.value;
    if (field.type === 'number') {
      if (field.builtin && field.unit === 'hours') return OB.hoursToMins(raw);
      if (raw === '' || raw === null) return null;
      return Number(raw);
    }
    if (field.type === 'user' || field.type === 'status') return raw ? Number(raw) : null;
    if (field.type === 'tags') return raw.split(',').map(x => x.trim()).filter(Boolean);
    if (field.type === 'date') return raw || null;
    return raw;
  }
  OB.readFieldControl = readControl;

  function taskValue(task, field) {
    if (field.builtin) {
      if (field.key === 'status') return task.status_id;
      if (field.key === 'assignee') return OB.assigneeIds(task);
      if (field.key === 'estimate_minutes') return task.estimate_minutes || 0;
      if (field.key === 'spent_minutes') return task.spent_minutes || 0;
      if (field.key === 'auto_elapsed') return task.auto_elapsed_minutes;
      if (field.key === 'tags') return task.tags || [];
      return task[field.key];
    }
    const v = (task.custom || {})[field.key];
    if (v !== undefined) return v;
    // Значение по умолчанию подставляется только в новую задачу: у существующей показываем то, что есть в базе.
    if (!task.id) { const d = OB.fieldDefault(field); if (d !== undefined) return d; }
    if (field.type === 'multiselect' || field.type === 'tags') return [];
    if (field.type === 'checkbox') return false;
    return '';
  }
  OB.taskValue = taskValue;

  function metaField(field, task, left = false) {
    const control = renderFieldControl(field, taskValue(task, field), { task, projectId: task.project_id, small: true });
    return `<div class="field"><label>${esc(field.label)}${field.is_required && !['title', 'status'].includes(field.key) ? ' <span class="req">*</span>' : ''}</label>${control}</div>`;
  }

  function makeTaskLayout(state, task) {
    const fields = OB.projectFields(task.project_id).filter(f => f.visible);
    const left = [], right = [];
    for (const f of fields) {
      if (!f.builtin) { left.push(f); continue; }
      if (['title', 'description', 'tags'].includes(f.key)) { left.push(f); continue; }
      right.push(f);
    }
    return { fields, left, right };
  }

  function safeValue(key, v) {
    if (key === 'assignee_id' || key === 'status_id') return v === '' || v == null ? null : Number(v);
    return v;
  }

  OB.taskToICS = function (task, opts = {}) {
    const status = OB.status(task.status_id); const project = OB.project(task.project_id);
    const title = `${task.key}: ${task.title}`;
    const descParts = [];
    if (project) descParts.push(`Проект: ${project.name}`);
    if (status) descParts.push(`Статус: ${status.name}`);
    if (task.description) descParts.push(task.description);
    if (OB.assigneeNames(task)) descParts.push(`Исполнители: ${OB.assigneeNames(task)}`);
    if (opts.url) descParts.push(`Открыть в Орбите: ${opts.url}`);
    return OB.makeICS([{ uid: `orbita-task-${task.id}@local`, title, description: descParts.join('\n'), date: task.due_date || task.start_date || OB.today(), allDay: true, alarm: true }], { calName: 'Орбита — задачи' });
  };
  OB.eventToICS = function (event) { return OB.makeICS([{ uid: `orbita-event-${event.id}@local`, title: event.title, description: event.description || '', location: event.location || '', date: event.start_at, end: event.end_at, allDay: !!event.all_day, alarm: false }], { calName: 'Орбита — события' }); };
  OB.downloadTaskICS = function (task) {
    if (OB.native && OB.native.available) {
      OB.native.addWithPicker('task', task).then(cal => OB.success(`Задача добавлена в календарь «${cal.displayName}»`)).catch(e => OB.error(e));
      return;
    }
    OB.download(`${task.key}.ics`, OB.taskToICS(task), 'text/calendar;charset=utf-8'); OB.success('Файл календаря сохранён. Откройте его, чтобы добавить задачу в календарь.');
  };

  OB.openTask = function (taskId, opts = {}) {
    if (!taskId) return openCreateTask(opts);
    openTaskDrawer(Number(taskId), opts);
  };

  function openTaskDrawer(taskId, opts = {}) {
    const firstTask = OB.task(taskId);
    if (!firstTask) { OB.toast('Задача не найдена — возможно, она была удалена', 'error'); return; }
    const inline = () => !!OB.me().prefs?.comments_in_details;
    let activeTab = opts.tab || 'details', shownTab = null, toComments = activeTab === 'comments';
    let dirty = false;
    let closingAfterSave = false;
    // Правки сравниваются с тем, что пользователь видел в форме, а не с состоянием, обновлённым в фоне.
    let baseTask = null, detailsEl = null, titleDraft = '', commentDraft = OB.newDraft();
    let fullHistory = null;
    const snapshot = (t) => JSON.parse(JSON.stringify(t));
    const ref = OB.openModal({
      drawer: true, raw: true, title: 'Задача', onClose: () => { opts.onChanged && opts.onChanged(); OB.rerender && OB.rerender(); },
    });
    ref.kind = 'task';
    { const entry = OB.modalStack.find(x => x.el === ref.el); if (entry) { entry.kind = 'task'; entry.requestClose = closeDrawer; } }

    function getTask() { return OB.task(taskId) || firstTask; }
    function closeDrawer() {
      if ((dirty || !OB.draftEmpty(commentDraft)) && !closingAfterSave) {
        OB.confirm({ title: 'Закрыть без сохранения?', text: 'Несохранённые изменения будут потеряны.', confirmText: 'Закрыть', danger: true }).then(ok => { if (ok) { dirty = false; commentDraft = OB.newDraft(); ref.close(); } });
      } else ref.close();
    }

    function render() {
      if (!document.body.contains(ref.el)) return;
      // Обсуждение внизу «Деталей»: отдельной вкладки нет.
      if (inline() && activeTab === 'comments') activeTab = 'details';
      const keep = shownTab === activeTab ? ref.dialog.querySelector('.drawer-body')?.scrollTop : 0; shownTab = activeTab;
      if (!dirty) { baseTask = snapshot(getTask()); detailsEl = null; }
      ref.dialog.innerHTML = buildDrawerHTML(dirty ? baseTask : getTask(), activeTab);
      if (dirty) {
        ref.dialog.querySelector('[data-role="title"]').value = titleDraft;
        // Возвращаем ту же форму с несохранёнными правками.
        if (activeTab === 'details' && detailsEl) {
          const fresh = ref.dialog.querySelector('.drawer-body'); fresh.replaceWith(detailsEl);
          detailsEl.querySelector('[data-role="comments-slot"]').innerHTML = fresh.querySelector('[data-role="comments-slot"]').innerHTML;
        }
      }
      if (activeTab === 'details') detailsEl = ref.dialog.querySelector('.drawer-body');
      bind();
      if (dirty) markDirty();
      const box = ref.dialog.querySelector('.drawer-body'); if (box && keep) box.scrollTop = keep;
      if (toComments) { toComments = false; if (activeTab === 'details') ref.dialog.querySelector('[data-role="comments-slot"]').scrollIntoView(); }
    }

    function commentsHTML(task, comments, editable) {
      const list = comments.map(c => {
        const u = OB.user(c.user_id);
        const canDel = editable && (OB.isAdmin() || (OB.me() && c.user_id === OB.me().id));
        return `<div class="comment-item">${OB.avatar(u)}<div class="grow"><div class="meta"><b>${esc(u ? u.display_name : 'Пользователь')}</b><span>${OB.fmtDateTime(c.created_at)}</span>${canDel ? `<button class="link-btn" data-delete-comment="${c.id}" style="margin-left:auto;color:var(--muted)">Удалить</button>` : ''}</div><div class="body">${OB.richText(c.body)}</div>${OB.imagesHTML((OB.state.attachments || []).filter(a => a.comment_id === c.id).map(a => ({ path: '/api/attachments/' + a.id, name: a.name })))}</div></div>`;
      }).join('');
      return `<div data-role="comments-area"><div class="row between wrap"><div class="section-title">Обсуждение <span class="pill-count">${comments.length}</span></div><button type="button" class="link-btn small" data-role="comments-place">${inline() ? 'Вынести на отдельную вкладку' : 'Показывать внизу вкладки «Детали»'}</button></div><div>${list || '<div class="empty-state" style="padding:26px 10px"><p>Комментариев пока нет. Начните обсуждение задачи.</p></div>'}</div>${editable ? `<div class="comment-box">${OB.avatar(OB.me())}<div class="grow">${OB.composerHTML({ attrs: 'data-role="comment-input"', sendAttrs: 'data-role="add-comment"' })}</div></div>` : ''}</div>`;
    }

    async function loadHistory() {
      try { const r = await OB.api('GET', `/api/tasks/${taskId}/history`); fullHistory = r.history; if (activeTab === 'history') render(); } catch { /* останется краткая история из общего состояния */ }
    }

    function buildDrawerHTML(task, tab) {
      const project = OB.project(task.project_id); const status = OB.status(task.status_id);
      const comments = OB.state.comments.filter(c => c.task_id === task.id).sort((a, b) => a.created_at.localeCompare(b.created_at));
      const history = fullHistory || OB.state.history.filter(h => h.task_id === task.id);
      const typeField = OB.projectFields(task.project_id).find(f => f.builtin && f.key === 'type');
      const typeOpt = typeField ? (typeField.options || []).find(o => o.value === task.type) : null;
      const { left, right } = makeTaskLayout(OB.state, task);
      const editable = canEdit(task), full = OB.canEditTask(task), files = OB.filesOf({ task_id: task.id });
      const canDelete = editable && (OB.canManage(task.project_id) || (task.can_edit === undefined ? task.reporter_id === OB.me().id : full));
      let body = '';
      if (tab === 'details') {
        const leftHtml = left.map(f => {
          if (f.builtin && f.key === 'title') return '';
          if (f.builtin && f.key === 'description') return `<div class="detail-section"><h4>${esc(f.label)}</h4>${renderFieldControl(f, task.description || '', { task, projectId: task.project_id, rows: 7 })}</div>`;
          if (f.builtin && f.key === 'tags') return `<div class="detail-section"><h4>${esc(f.label)}</h4>${renderFieldControl(f, task.tags || [], { task, projectId: task.project_id })}</div>`;
          return `<div class="field">${f.is_required ? '<span class="req">*</span>' : ''}<label>${esc(f.label)}</label>${renderFieldControl(f, taskValue(task, f), { task, projectId: task.project_id, rows: 3 })}${f.description ? `<span class="hint">${esc(f.description)}</span>` : ''}</div>`;
        }).join('');
        const customGrid = left.filter(f => !f.builtin).length ? `<div class="detail-section"><div class="detail-fields-grid">${left.filter(f => !f.builtin).map(f => `<div class="field"><label>${esc(f.label)}${f.is_required ? ' <span class="req">*</span>' : ''}</label>${renderFieldControl(f, taskValue(task, f), { task, projectId: task.project_id, rows: 2 })}${f.description ? `<span class="hint">${esc(f.description)}</span>` : ''}</div>`).join('')}</div></div>` : '';
        const mainFields = left.filter(f => f.builtin && ['description', 'tags'].includes(f.key)).map(f => f.key === 'description'
          ? `<div class="detail-section"><h4>${esc(f.label)}</h4>${renderFieldControl(f, task.description || '', { task, projectId: task.project_id, rows: 7 })}</div>`
          : `<div class="detail-section"><h4>${esc(f.label)}</h4>${renderFieldControl(f, task.tags || [], { task, projectId: task.project_id })}</div>`).join('');
        const control = `<div class="field"><label>Контроль</label>${OB.pickerHTML('control', OB.assigneeItems(task.project_id, task.control_ids || []), task.control_ids || [], { empty: 'Руководители проекта', disabled: !full })}</div>`;
        const at = right.findIndex(f => f.key === 'assignee') + 1;
        const rightHtml = right.slice(0, at).map(f => metaField(f, task)).join('') + (task.control_ids ? control : '') + right.slice(at).map(f => metaField(f, task)).join('');
        body = `<div class="drawer-body">${editable && !full ? `<div class="alert alert-info mb-12">${OB.icon('lock', 16)}<div>Вы можете менять статус, писать комментарии и добавлять файлы. Остальные поля меняет: <b>${esc(OB.controlNames(task))}</b>. Когда вы завершите задачу, она уйдёт на проверку.</div></div>` : ''}<div class="drawer-layout">
          <div class="detail-section" data-role="left-fields">
            ${mainFields}
            <div class="detail-section"><div class="detail-fields-grid">${left.filter(f => !f.builtin).map(f => `<div class="field"><label>${esc(f.label)}${f.is_required ? ' <span class="req">*</span>' : ''}</label>${renderFieldControl(f, taskValue(task, f), { task, projectId: task.project_id, rows: 2 })}${f.description ? `<span class="hint">${esc(f.description)}</span>` : ''}</div>`).join('')}</div></div>
            ${!left.some(f => !f.builtin) ? `<div class="detail-section"><div class="alert alert-info">${OB.icon('sliders', 17)}<div>В проекте пока нет дополнительных полей.${OB.canManage(task.project_id) ? ' Добавьте их в <button class="link-btn" data-open-project-settings>настройках проекта</button> — как в YouTrack.' : ' Администратор или руководитель проекта может настроить их в параметрах проекта.'}</div></div></div>` : ''}
            ${!left.some(f => f.builtin && f.key === 'description') ? '' : ''}
          </div>
          <div class="detail-meta" data-role="meta-fields">${rightHtml || '<div class="muted small" style="padding:10px 0">Нет настроенных полей.</div>'}<div class="field"><label class="checkbox"><input type="checkbox" data-role="show-gantt" ${task.show_gantt === 0 ? '' : 'checked'}><span>Показывать на диаграмме Ганта</span></label></div></div>
        </div><div data-role="comments-slot">${inline() ? `<div class="divider"></div>${commentsHTML(task, comments, editable)}` : ''}</div></div>`;
      } else if (tab === 'comments') {
        body = `<div class="drawer-body">${commentsHTML(task, comments, editable)}</div>`;
      } else if (tab === 'files') {
        body = `<div class="drawer-body"><div class="section-title mb-8">Файлы задачи</div>${OB.filesHTML({ task_id: task.id, project_id: task.project_id })}</div>`;
      } else if (tab === 'links') {
        body = OB.linksHTML(task);
      } else if (tab === 'access') {
        const members = OB.projectMembers(task.project_id).map(m => m.user);
        body = `<div class="drawer-body" data-no-dirty><div class="section-title mb-8">Кто видит задачу</div><div class="stack gap-8 mb-16">
          <label class="checkbox"><input type="radio" name="task-visibility" value="project" ${task.visibility !== 'restricted' ? 'checked' : ''}><span>Все участники проекта</span></label>
          <label class="checkbox"><input type="radio" name="task-visibility" value="restricted" ${task.visibility === 'restricted' ? 'checked' : ''}><span>Только выбранные</span></label></div>
          <div data-role="viewers" class="${task.visibility === 'restricted' ? '' : 'hidden'}">${OB.viewersHTML(task, { users: members, groups: OB.projectGroups(task.project_id).map(g => g.group) })}<div class="muted small mt-8">Автор, исполнители, руководители проекта и администратор видят задачу всегда. Выбрать можно тех, у кого есть доступ к проекту.</div></div>
          <button class="btn btn-primary mt-16" data-role="save-access">${OB.icon('save', 15)} Сохранить видимость</button></div>`;
      } else {
        const items = history.map(h => {
          const u = OB.user(h.user_id); const label = OB.labelsForHistory(h.field, task, task.project_id);
          let text;
          if (h.field === 'comment_deleted') text = 'удалил(а) комментарий';
          else if (h.field === 'link') text = `${h.new_value ? 'добавил(а)' : 'удалил(а)'} связь: <b>${esc(OB.formatHistoryValue('link', h.new_value || h.old_value))}</b>`;
          else if (h.field === 'attachment') text = `добавил(а) файл «${esc(h.new_value || '')}»`;
          else if (h.field === 'attachment_deleted') text = `удалил(а) файл «${esc(h.old_value || '')}»`;
          else if (h.field === 'created') text = `создал(а) задачу ${esc(h.new_value || '')}`;
          else if (h.field === 'comment') text = `оставил(а) комментарий: «${esc(h.new_value || '')}»`;
          else if (h.field === 'status_category') text = `изменил(а) категорию статуса`;
          else if (h.field === 'assignee_id' || h.field === 'status_id' || h.field === 'priority') text = `${esc(label)}: <b>${esc(OB.formatHistoryValue(h.field, h.old_value, task.project_id))}</b> → <b>${esc(OB.formatHistoryValue(h.field, h.new_value, task.project_id))}</b>`;
          else text = `${esc(label)}: <b>${esc(OB.formatHistoryValue(h.field, h.old_value, task.project_id))}</b> → <b>${esc(OB.formatHistoryValue(h.field, h.new_value, task.project_id))}</b>`;
          return `<div class="history-item"><div class="ic">${OB.icon(h.field === 'comment' ? 'message' : h.field === 'created' ? 'sparkles' : 'history', 13)}</div><div class="grow"><div class="txt">${OB.actorHTML(u && u.display_name, h.acting_admin_name)} ${text}</div><div class="when">${OB.fmtDateTime(h.created_at)}</div></div></div>`;
        }).join('');
        body = `<div class="drawer-body"><div class="section-title mb-8">История изменений</div>${items || '<div class="empty-state"><p>История появится после первого изменения задачи.</p></div>'}</div>`;
      }
      const tabBtn = (id, label, ic, badge) => `<button class="drawer-tab ${tab === id ? 'active' : ''}" data-tab="${id}">${OB.icon(ic, 15)} ${label}${badge !== undefined ? ` <span class="pill-count">${badge}</span>` : ''}</button>`;
      return `<div class="drawer-head">
        <div class="grow"><div class="keys"><span class="task-key">${esc(task.key)}</span>${project ? `<span class="muted small">${esc(project.name)}</span>` : ''}${full && OB.mode !== 'offline' && OB.editableProjects().some(p => p.id !== task.project_id) ? '<button type="button" class="link-btn small" data-role="move-task">Сменить проект</button>' : ''}${typeOpt ? `<span class="badge badge-outline">${esc(typeOpt.label)}</span>` : ''}</div>
          <textarea class="title-input" data-role="title" rows="1" ${full ? '' : 'disabled'}>${esc(task.title)}</textarea>
          <div class="meta-list" style="margin-top:4px">${status ? OB.statusChip(status) : ''}${OB.priorityHTML(task.priority)}${task.due_date ? `<span class="${OB.isOverdue(task) ? 'overdue-text' : ''}">${OB.icon('calendar', 13)} ${OB.fmtDate(task.due_date, { year: true })}</span>` : ''}${OB.assigneesHTML(task, { withName: true })}${task.visibility === 'restricted' ? `<span title="Задачу видят только выбранные">${OB.icon('lock', 13)} Ограниченный доступ</span>` : ''}${editable ? '' : '<span class="badge badge-neutral">Только просмотр</span>'}</div>
        </div>
        <button class="icon-btn" data-role="close-drawer" aria-label="Закрыть">${OB.icon('x', 20)}</button>
      </div>
      <div class="drawer-tabs">${tabBtn('details', 'Детали', 'tasks')}${inline() ? '' : tabBtn('comments', 'Обсуждение', 'message', comments.length)}${tabBtn('links', 'Связи', 'link', OB.taskLinks(task).length)}${tabBtn('files', 'Файлы', 'file', files.length)}${canShare(task) ? tabBtn('access', 'Доступ', 'lock') : ''}${tabBtn('history', 'История', 'history')}</div>
      ${body}
      <div class="drawer-foot">
        <div class="left row">${canDelete ? `<button class="btn btn-sm btn-danger-soft" data-role="delete-task">${OB.icon('trash', 14)} Удалить</button>` : ''}<span class="muted small" data-role="saved-hint">Изменено ${OB.timeAgo(task.updated_at)}</span></div>
        <button class="btn btn-sm" data-role="ics-task" title="Сохранить встречу/срок в файл календаря">${OB.icon('calendar', 14)} В календарь</button>
        ${editable ? `<button class="btn btn-primary" data-role="save-task">${OB.icon('save', 15)} Сохранить</button>` : ''}
      </div>`;
    }

    function canEdit(task) { return OB.canEdit(task.project_id); }
    function canShare(task) { return OB.mode !== 'offline' && OB.canEditTask(task); }

    function markDirty() { dirty = true; const t = ref.dialog.querySelector('[data-role="title"]'); if (t) titleDraft = t.value; const hint = ref.dialog.querySelector('[data-role="saved-hint"]'); if (hint) { hint.textContent = 'Есть несохранённые изменения'; hint.style.color = 'var(--warning)'; } }

    function bind() {
      const el = ref.dialog;
      const task = getTask();
      const titleEl = el.querySelector('[data-role="title"]');
      if (titleEl) {
        const autosize = () => { titleEl.style.height = 'auto'; titleEl.style.height = Math.max(29, titleEl.scrollHeight) + 'px'; };
        autosize(); titleEl.addEventListener('input', () => { autosize(); markDirty(); });
        titleEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); } });
      }
      el.querySelectorAll('.drawer-tab').forEach(btn => btn.onclick = () => { activeTab = btn.dataset.tab; render(); if (activeTab === 'history') loadHistory(); });
      el.querySelector('[data-role="close-drawer"]').onclick = closeDrawer;
      if (!OB.canEditTask(task)) detailsEl?.querySelectorAll('input, textarea, select').forEach(i => { if (!i.closest('.composer') && !(canEdit(task) && i.dataset.builtin === 'status')) i.disabled = true; });
      OB.bindLinkBar(detailsEl?.querySelector('[data-builtin="description"]'));
      el.querySelector('[data-role="move-task"]')?.addEventListener('click', () => { if (dirty) { OB.toast('Сначала сохраните изменения в карточке', 'error'); return; } moveTask(task, () => { fullHistory = null; render(); }); });
      el.querySelectorAll('input, textarea, select').forEach(inp => { if (inp.closest('[data-no-dirty]') || inp.matches('[data-picker-search]')) return; if (inp.closest('.composer')) return; if (inp !== titleEl) inp.addEventListener('input', markDirty); inp.addEventListener('change', markDirty); });
      el.querySelector('[data-role="save-task"]')?.addEventListener('click', () => save());
      el.querySelector('[data-role="delete-task"]')?.addEventListener('click', () => deleteTask());
      el.querySelector('[data-role="ics-task"]')?.addEventListener('click', () => OB.downloadTaskICS(getTask()));
      el.querySelector('[data-open-project-settings]')?.addEventListener('click', () => { OB.rerender && OB.rerender(); dirty = false; ref.close(); location.hash = '#/projects?settings=' + task.project_id; });
      OB.bindFiles(el, { task_id: task.id, project_id: task.project_id }, () => { fullHistory = null; if (!dirty) baseTask = snapshot(getTask()); render(); });
      if (activeTab === 'links') OB.bindLinks(el, task, { onOpen: (id) => OB.openTask(id, { onChanged: () => render() }), onChange: () => { fullHistory = null; if (!dirty) baseTask = snapshot(getTask()); render(); } });
      el.querySelectorAll('[name="task-visibility"]').forEach(r => r.onchange = () => el.querySelector('[data-role="viewers"]').classList.toggle('hidden', r.value !== 'restricted'));
      el.querySelector('[data-role="save-access"]')?.addEventListener('click', async () => {
        try { await OB.api('PATCH', '/api/tasks/' + task.id, { visibility: el.querySelector('[name="task-visibility"]:checked').value, ...OB.readViewers(el) }); fullHistory = null; await OB.refresh(); render(); OB.success('Видимость задачи сохранена'); } catch (e) { OB.error(e); }
      });
      el.querySelector('[data-role="comments-place"]')?.addEventListener('click', async () => {
        try { await OB.setPrefs({ comments_in_details: !inline() }); if (dirty) { titleDraft = el.querySelector('[data-role="title"]').value; } activeTab = 'comments'; toComments = true; render(); } catch (e) { OB.error(e); }
      });
      OB.bindImages(el); OB.bindComposer(el, commentDraft, { people: () => OB.taskAudience(task), onSend: addComment });
      el.querySelectorAll('[data-delete-comment]').forEach(btn => btn.onclick = async () => {
        const ok = await OB.confirm({ title: 'Удалить комментарий?', text: 'Это действие нельзя отменить.', confirmText: 'Удалить' });
        if (!ok) return;
        try { await OB.api('DELETE', '/api/comments/' + btn.dataset.deleteComment); await OB.refresh(); render(); OB.rerender && OB.rerender(); } catch (e) { OB.error(e); }
      });
    }

    async function save({ overwrite = false } = {}) {
      const el = ref.dialog; const task = baseTask;
      // Форма остаётся доступной, даже если открыта другая вкладка.
      const form = detailsEl || el;
      const fields = OB.projectFields(task.project_id);
      const patch = {}, base = {};
      const titleEl = el.querySelector('[data-role="title"]');
      if (titleEl && titleEl.value.trim() !== task.title && titleEl.value.trim()) { patch.title = titleEl.value.trim(); base.title = task.title; }
      const customChanges = {}, customBase = {};
      for (const f of fields) {
        if (!f.visible || f.type === 'computed') continue;
        if (f.builtin && f.key === 'title') continue;
        const read = readControl(form, f);
        if (read === undefined) continue;
        if (f.builtin) {
          const keyMap = { description: 'description', status: 'status_id', assignee: 'assignee_ids', priority: 'priority', type: 'type', start_date: 'start_date', due_date: 'due_date', planned_date: 'planned_date', actual_date: 'actual_date', estimate_minutes: 'estimate_minutes', spent_minutes: 'spent_minutes', tags: 'tags' };
          const serverKey = keyMap[f.key] || f.key;
          const old = taskValue(task, f);
          if (JSON.stringify(old ?? null) !== JSON.stringify(read ?? null)) { patch[serverKey] = serverKey === 'tags' ? (read || []) : read; base[serverKey] = old; }
        } else {
          const old = taskValue(task, f);
          if (JSON.stringify(old ?? null) !== JSON.stringify(read ?? null)) { customChanges[f.key] = read; customBase[f.key] = (task.custom || {})[f.key] ?? null; }
        }
      }
      const control = readPicker(form, 'control');
      if (control && JSON.stringify(control) !== JSON.stringify(task.control_ids || [])) { patch.control_ids = control; base.control_ids = task.control_ids || []; }
      const gantt = form.querySelector('[data-role="show-gantt"]')?.checked;
      if (gantt !== undefined && gantt !== (task.show_gantt !== 0)) { patch.show_gantt = gantt ? 1 : 0; base.show_gantt = gantt ? 0 : 1; }
      if (Object.keys(customChanges).length) { patch.custom = customChanges; base.custom = customBase; }
      if (!Object.keys(patch).length) { dirty = false; OB.toast('Изменений нет'); return; }
      const btn = el.querySelector('[data-role="save-task"]'); if (btn) { btn.disabled = true; btn.innerHTML = 'Сохраняем…'; }
      try {
        const saved = await OB.api('PATCH', '/api/tasks/' + task.id, overwrite ? patch : { ...patch, base });
        dirty = false; fullHistory = null; await OB.refresh(); render(); if (activeTab === 'history') loadHistory(); OB.success(saved.review ? OB.reviewText(OB.task(task.id) || task) : 'Задача сохранена'); OB.rerender && OB.rerender();
      } catch (e) {
        if (btn) { btn.disabled = false; btn.innerHTML = OB.icon('save', 15) + ' Сохранить'; }
        const conflicts = e.status === 409 && e.details && e.details.conflicts;
        if (!conflicts) { OB.error(e); return; }
        const list = conflicts.map(c => { const cur = typeof c.current === 'object' && c.current !== null ? JSON.stringify(c.current) : c.current; return `<li><b>${esc(OB.labelsForHistory(c.field, task, task.project_id))}</b>: сейчас в базе «${esc(OB.formatHistoryValue(c.field, cur, task.project_id))}»</li>`; }).join('');
        const ok = await OB.confirm({ title: 'Задачу изменил другой пользователь', html: `Пока карточка была открыта, эти поля изменились:<ul style="margin:8px 0;padding-left:18px">${list}</ul>Заменить их вашими значениями? При отмене ваши правки останутся в форме.`, confirmText: 'Заменить моими' });
        if (ok) await save({ overwrite: true });
      }
    }

    async function addComment(body, clear) {
      await OB.api('POST', `/api/tasks/${taskId}/comments`, body); clear();
      fullHistory = null; await OB.refresh(); activeTab = 'comments'; toComments = inline(); render();
      if (inline()) ref.dialog.querySelector('.composer')?.scrollIntoView({ block: 'nearest' });
      OB.rerender && OB.rerender();
    }

    async function deleteTask() {
      const task = getTask();
      const ok = await OB.confirm({ title: 'Удалить задачу?', html: `Задача <b>${esc(task.key)} — ${esc(task.title)}</b> будет удалена вместе с комментариями и историей. Это действие нельзя отменить.`, confirmText: 'Удалить задачу' });
      if (!ok) return;
      try { await OB.api('DELETE', '/api/tasks/' + task.id); closingAfterSave = true; dirty = false; commentDraft = OB.newDraft(); ref.close(); await OB.refresh(); OB.success('Задача удалена'); OB.rerender && OB.rerender(); }
      catch (e) { OB.error(e); }
    }

    render();
    OB.refresh().then(() => { if (!dirty && OB.draftEmpty(commentDraft) && OB.task(taskId) && OB.task(taskId).updated_at !== baseTask.updated_at) render(); }).catch(() => {});
    if (activeTab === 'history') loadHistory();
  }

  const readPicker = (root, name) => OB.readPicker(root, name);
  OB.reviewText = (t) => `Задача отправлена на проверку. Завершит её: ${OB.controlNames(t)}`;

  function moveTask(task, onMoved) {
    const projects = OB.editableProjects().filter(p => p.id !== task.project_id);
    OB.openModal({
      title: 'Сменить проект задачи', size: 'sm', sub: `${task.key} · ${task.title}`,
      body: `<div class="field"><label>Новый проект</label><select class="select" data-move-project>${OB.optionsHTML(projects.map(p => ({ value: p.id, label: `${p.key} · ${p.name}` })), projects[0].id)}</select></div>
        <div class="muted small mt-12" data-move-info style="line-height:1.6;min-height:64px"></div>
        <div class="modal-foot modal-foot-inline"><button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-move-save>Перенести</button></div>`,
      onMount(el, close) {
        const select = el.querySelector('[data-move-project]'), info = el.querySelector('[data-move-info]'), save = el.querySelector('[data-move-save]');
        const send = (extra) => OB.api('POST', `/api/tasks/${task.id}/move`, { project_id: Number(select.value), ...extra });
        const preview = async () => {
          save.disabled = true; const wanted = select.value;
          try {
            const p = await send({ preview: true }); if (wanted !== select.value) return;
            info.innerHTML = `Задача получит новый код. Статус: <b>${esc(p.status)}</b>. Комментарии, файлы, связи и история сохранятся. Исполнители и контролирующие получат доступ к новому проекту.${p.lost.length ? `<br>В новом проекте нет подходящих полей: <b>${esc(p.lost.join(', '))}</b>. Их значения останутся только в истории.` : ''}`; save.disabled = false;
          } catch (e) { info.textContent = e.message; }
        };
        select.onchange = preview; preview();
        save.onclick = async () => { save.disabled = true; try { const r = await send({ updated_at: task.updated_at }); await OB.refresh(); close(); onMoved(); OB.success(`Задача перенесена, новый код: ${r.key}`); OB.rerender && OB.rerender(); } catch (e) { save.disabled = false; OB.error(e); } };
      },
    });
  }

  function openCreateTask(opts = {}) {
    const projects = OB.editableProjects();
    if (!projects.length) { OB.toast(OB.state.projects.length ? 'В доступных проектах у вас только просмотр' : 'Сначала создайте проект', 'error'); return; }
    let projectId = opts.projectId && projects.some(p => p.id === Number(opts.projectId)) ? Number(opts.projectId) : projects[0].id;
    const ref = OB.openModal({
      title: 'Новая задача', sub: 'Задача появится в выбранном проекте', size: 'lg',
      body: `<form data-form="create-task" autocomplete="off">
        <div class="form-grid">
          <div class="field span-3"><label>Проект <span class="req">*</span></label><select class="select" name="project_id">${OB.optionsHTML(projects.map(p => ({ value: p.id, label: `${p.key} · ${p.name}` })), projectId)}</select></div>
          <div class="field span-3"><label>Название задачи <span class="req">*</span></label><input class="input" name="title" maxlength="300" placeholder="Что нужно сделать?" required autofocus></div>
          <div class="field span-3"><label>Описание</label><textarea class="textarea" name="description" rows="3" placeholder="Детали, контекст, критерии готовности…"></textarea></div>
          <div class="field"><label>Статус</label><select class="select" name="status_id" data-role="status-select"></select></div>
          <div class="field"><label>Исполнители</label><div data-role="new-assignees"></div></div>
          <div class="field"><label>Контроль</label><div data-role="new-control"></div></div>
          <div class="field"><label>Приоритет</label><select class="select" name="priority">${OB.optionsHTML(Object.entries(OB.PRIORITIES).map(([value, m]) => ({ value, label: m.label })), 'normal')}</select></div>
          <div class="field"><label>Срок выполнения</label><input type="date" class="input" name="due_date" value="${esc(opts.dueDate || '')}"></div>
          <div class="field"><label>Планируемое начало</label><input type="date" class="input" name="start_date" value="${esc(opts.startDate || '')}"></div>
          <div class="field"><label>Оценка, ч</label><input type="number" min="0" step="0.25" class="input" name="estimate_hours" placeholder="0"></div>
          <div class="field span-3"><label>Теги</label><input class="input" name="tags" placeholder="через запятую: срочно, клиент"></div>
          ${OB.mode === 'offline' ? '' : `<div class="field span-3"><label class="checkbox"><input type="checkbox" data-role="new-restricted"><span>Ограничить видимость: показывать только выбранным</span></label><div class="hidden mt-8" data-role="new-viewers"></div></div>`}
          <div class="field span-3"><label class="checkbox"><input type="checkbox" name="show_gantt" checked><span>Показывать на диаграмме Ганта</span></label></div>
          <div class="span-3 muted small">После создания поля задачи, кроме статуса, сможет менять только пользователь из поля «Контроль».</div>
          <div class="span-3" data-role="required-custom"></div>
        </div>
        <div class="auth-error mt-16 hidden" data-role="create-error"></div>
        <div class="modal-foot" style="padding:16px 0 0;margin-top:16px;border-top:1px solid var(--line)">
          <button type="button" class="btn" data-close-modal>Отмена</button>
          <button type="submit" class="btn btn-primary">${OB.icon('plus', 16)} Создать задачу</button>
        </div>
      </form>`,
      onMount(el) {
        const form = el.querySelector('form');
        const projectSelect = form.querySelector('[name="project_id"]');
        const statusSelect = form.querySelector('[name="status_id"]');
        const requiredBox = form.querySelector('[data-role="required-custom"]');
        function refreshProject() {
          projectId = Number(projectSelect.value);
          statusSelect.innerHTML = OB.statusOptions(projectId, opts.statusId || null);
          form.querySelector('[data-role="new-assignees"]').innerHTML = OB.pickerHTML('assignee', OB.assigneeItems(projectId), [], { empty: 'Не назначен' });
          form.querySelector('[data-role="new-control"]').innerHTML = OB.pickerHTML('control', OB.assigneeItems(projectId, OB.defaultControl(projectId)), OB.defaultControl(projectId), { empty: 'Руководитель проекта' });
          const viewers = form.querySelector('[data-role="new-viewers"]'); if (viewers) viewers.innerHTML = OB.viewersHTML({}, { users: OB.projectMembers(projectId).map(m => m.user), groups: OB.projectGroups(projectId).map(g => g.group) });
          const reqFields = OB.projectFields(projectId).filter(f => !f.builtin && f.is_required);
          const fake = { project_id: projectId, custom: {} };
          requiredBox.innerHTML = reqFields.length ? `<div class="divider"></div><div class="eyebrow" style="margin-bottom:10px">Обязательные поля проекта</div><div class="form-grid">${reqFields.map(f => `<div class="field"><label>${esc(f.label)} <span class="req">*</span></label>${renderFieldControl(f, taskValue(fake, f), { task: fake, projectId })}${f.description ? `<span class="hint">${esc(f.description)}</span>` : ''}</div>`).join('')}</div>` : '';
        }
        form.querySelector('[data-role="new-restricted"]')?.addEventListener('change', (e) => form.querySelector('[data-role="new-viewers"]').classList.toggle('hidden', !e.target.checked));
        projectSelect.addEventListener('change', () => { refreshProject(); });
        refreshProject(); OB.bindLinkBar(form.querySelector('[name="description"]'));
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const errBox = form.querySelector('[data-role="create-error"]');
          errBox.classList.add('hidden');
          const fd = new FormData(form);
          const title = String(fd.get('title') || '').trim();
          if (!title) { errBox.textContent = 'Укажите название задачи'; errBox.classList.remove('hidden'); return; }
          const body = {
            project_id: Number(fd.get('project_id')), title, description: String(fd.get('description') || ''),
            status_id: Number(fd.get('status_id')), assignee_ids: OB.readPicker(form, 'assignee'), control_ids: OB.readPicker(form, 'control'),
            priority: String(fd.get('priority') || 'normal'), due_date: fd.get('due_date') || null, start_date: fd.get('start_date') || null,
            show_gantt: fd.has('show_gantt') ? 1 : 0, estimate_minutes: OB.hoursToMins(fd.get('estimate_hours') || 0), tags: String(fd.get('tags') || '').split(',').map(x => x.trim()).filter(Boolean),
          };
          if (form.querySelector('[data-role="new-restricted"]')?.checked) Object.assign(body, { visibility: 'restricted' }, OB.readViewers(form));
          const allCustom = OB.projectFields(body.project_id).filter(f => !f.builtin);
          const custom = {};
          for (const f of allCustom) {
            const v = readControl(form, f);
            if (v === undefined) continue;
            if (f.is_required || (Array.isArray(v) ? v.length : (v !== null && v !== ''))) custom[f.key] = v;
          }
          if (Object.keys(custom).length) body.custom = custom;
          const submitBtn = form.querySelector('[type="submit"]'); submitBtn.disabled = true; submitBtn.innerHTML = 'Создаём…';
          try {
            const created = await OB.api('POST', '/api/tasks', body);
            await OB.refresh(); ref.close(); OB.success(`Задача ${created.key} создана`); OB.rerender && OB.rerender();
            OB.openTask(created.id, { onChanged: opts.onChanged });
          } catch (err) {
            errBox.textContent = err.message || 'Не удалось создать задачу'; errBox.classList.remove('hidden');
            submitBtn.disabled = false; submitBtn.innerHTML = OB.icon('plus', 16) + ' Создать задачу';
          }
        });
        setTimeout(() => form.querySelector('[name="title"]')?.focus(), 80);
      },
    });
    return ref;
  }
})();
