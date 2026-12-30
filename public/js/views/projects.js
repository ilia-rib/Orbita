(function () {
  'use strict';
  const OB = window.Orbita;
  let pageTab = 'projects';
  function projectCounts(pid) {
    const tasks = OB.state.tasks.filter(t => t.project_id === pid && !t.archived);
    const done = tasks.filter(OB.isDone).length;
    return { total: tasks.length, done, active: tasks.length - done, pct: tasks.length ? Math.round(done / tasks.length * 100) : 0 };
  }
  function progressProject(p) {
    const c = projectCounts(p.id); const members = OB.projectMembers(p.id).length;
    const dept = OB.dept(p.department_id);
    return `<article class="card card-hover project-card ${p.archived ? 'archived' : ''}" style="--project-color:${OB.esc(p.color || '#5b5bd6')}" data-project-id="${p.id}">
      <div class="top">${OB.projectIcon(p)}
        <div class="grow"><h3>${OB.esc(p.name)}</h3><div class="dept">${OB.esc(dept ? dept.name : 'Без отдела')}${p.archived ? ' · в архиве' : ''}</div></div>
        ${OB.canEditProject(p.id) ? `<button class="icon-btn" data-project-settings="${p.id}" title="Настройки проекта" aria-label="Настройки проекта">${OB.icon('settings', 17)}</button>` : ''}
      </div>
      <div class="desc">${OB.esc(OB.briefText(p.description) || 'Описание проекта пока не заполнено.')}</div>
      <div class="progress-row"><div class="progress"><span style="width:${c.pct}%"></span></div><span class="strong">${c.pct}%</span><span>${c.done} из ${c.total}</span></div>
      <div class="foot"><div class="meta">${OB.icon('users', 14)} ${members} ${OB.plural(members, 'участник', 'участника', 'участников')} ${p.end_date ? `· до ${OB.fmtDate(p.end_date, { short: true })}` : ''}</div>
        <div class="avatar-stack">${OB.projectMembers(p.id).slice(0, 4).map(m => OB.avatar(m.user, 'sm')).join('') || ''}</div></div>
    </article>`;
  }

  function departmentsHTML(departments, admin) {
    if (!departments.length) return OB.emptyState('layers', 'Отделов пока нет', admin ? 'Создайте первый отдел — проекты создаются внутри отделов.' : 'Отделы создаёт администратор.');
    return `<div class="projects-grid">${departments.map(d => {
      const people = OB.state.department_members.filter(m => m.department_id === d.id).map(m => OB.user(m.user_id)).filter(Boolean), list = OB.state.projects.filter(p => p.department_id === d.id);
      return `<article class="card project-card" data-dept-card="${d.id}" style="--project-color:${OB.esc(d.color)};cursor:default"><div class="top"><div class="grow"><h3>${OB.esc(d.name)}</h3><div class="dept">${list.length} ${OB.plural(list.length, 'проект', 'проекта', 'проектов')} · ${people.length} ${OB.plural(people.length, 'сотрудник', 'сотрудника', 'сотрудников')}</div></div>${admin ? `<button class="btn btn-sm" data-edit-dept="${d.id}">${OB.icon('edit', 14)} Изменить</button>` : ''}</div>
        <div class="desc">${OB.esc(d.description || 'Описание не заполнено.')}</div>
        ${list.length ? `<div class="chips-row">${list.map(p => `<button class="btn btn-sm" data-dept-project="${p.id}">${OB.esc(p.name)}${p.archived ? ' · архив' : ''}</button>`).join('')}</div>` : ''}
        <div class="foot"><div class="avatar-stack">${people.slice(0, 8).map(u => OB.avatar(u, 'sm')).join('')}</div>${people.length > 8 ? `<span class="muted small">+${people.length - 8}</span>` : ''}</div></article>`;
    }).join('')}</div>`;
  }

  function render(root, ctx = {}) {
    const me = OB.me(); const admin = OB.isAdmin();
    const canCreate = OB.mode !== 'offline' && !!me.can_create_projects;
    const departments = admin ? OB.state.departments : OB.state.departments.filter(d => OB.state.department_members.some(m => m.department_id === d.id && m.user_id === me.id) || OB.state.projects.some(p => p.department_id === d.id));
    const projects = OB.state.projects;
    const archived = projects.filter(p => p.archived);
    const active = projects.filter(p => !p.archived);
    const byDept = departments.map(d => ({ dept: d, list: active.filter(p => p.department_id === d.id) })).filter(g => g.list.length);
    const orphan = active.filter(p => !departments.some(d => d.id === p.department_id));
    if (orphan.length) byDept.push({ dept: null, list: orphan });
    root.innerHTML = `
      <div class="page-head"><div><h1>Проекты и отделы</h1><div class="desc">Структура работы: отдел → проект → задача. Настройте поля, статусы и команду каждого проекта под свои процессы.</div></div>
        <div class="page-actions">${admin ? `<button class="btn" data-action="new-dept">${OB.icon('layers', 15)} Новый отдел</button>` : ''}${canCreate ? `<button class="btn btn-primary" data-action="new-project">${OB.icon('plus', 16)} Новый проект</button>` : ''}</div></div>
      <div class="admin-tabs"><button class="admin-tab ${pageTab === 'projects' ? 'active' : ''}" data-page-tab="projects">${OB.icon('folder', 15)} Проекты <span class="pill-count">${active.length}</span></button><button class="admin-tab ${pageTab === 'departments' ? 'active' : ''}" data-page-tab="departments">${OB.icon('layers', 15)} Отделы <span class="pill-count">${departments.length}</span></button></div>
      ${pageTab === 'departments' ? departmentsHTML(departments, admin) : `
      ${active.length ? `<div class="project-stats"><div class="stat-tile"><div class="lbl">Активных проектов</div><div class="val">${active.length}</div></div><div class="stat-tile"><div class="lbl">Задач в работе</div><div class="val">${active.reduce((s, p) => s + projectCounts(p.id).active, 0)}</div></div><div class="stat-tile"><div class="lbl">Выполнено задач</div><div class="val">${active.reduce((s, p) => s + projectCounts(p.id).done, 0)}</div></div><div class="stat-tile"><div class="lbl">Отделов</div><div class="val">${departments.length}</div></div></div>` : ''}
      ${active.length ? byDept.map(g => `<section class="dept-section">
        <div class="dept-heading"><span class="swatch" style="background:${OB.esc(g.dept ? g.dept.color : '#94a3b8')}"></span><h2>${OB.esc(g.dept ? g.dept.name : 'Без отдела')}</h2><span class="count">${g.list.length}</span>${g.dept && admin ? `<button class="icon-btn" data-edit-dept="${g.dept.id}" title="Изменить отдел" aria-label="Изменить отдел" style="margin-left:auto">${OB.icon('edit', 15)}</button>` : ''}</div>
        <div class="projects-grid">${g.list.map(progressProject).join('')}</div></section>`).join('')
        : OB.emptyState('folder', 'Пока нет ни одного проекта', canCreate ? 'Создайте отдел и первый проект, добавьте участников — и команда сможет работать с задачами.' : 'Обратитесь к администратору или руководителю, чтобы вас добавили в проект.', canCreate ? `<button class="btn btn-primary mt-8" data-action="new-project">${OB.icon('plus', 15)} Создать проект</button>` : '')}
      ${archived.length ? `<section class="dept-section"><div class="dept-heading"><span class="swatch" style="background:#94a3b8"></span><h2>Архив</h2><span class="count">${archived.length}</span></div><div class="projects-grid">${archived.map(progressProject).join('')}</div></section>` : ''}`}`;
    root.querySelectorAll('[data-page-tab]').forEach(b => b.onclick = () => { pageTab = b.dataset.pageTab; render(root); });

    root.querySelectorAll('[data-project-id]').forEach(card => {
      card.onclick = (e) => { if (e.target.closest('[data-project-settings]')) return; openProject(Number(card.dataset.projectId)); };
    });
    root.querySelectorAll('[data-project-settings]').forEach(btn => btn.onclick = (e) => { e.stopPropagation(); openProjectSettings(Number(btn.dataset.projectSettings)); });
    root.querySelector('[data-action="new-project"]')?.addEventListener('click', () => openProjectCreator(root));
    root.querySelector('[data-action="new-dept"]')?.addEventListener('click', () => openDepartmentEditor(root, null));
    root.querySelectorAll('[data-dept-project]').forEach(b => b.onclick = () => openProject(Number(b.dataset.deptProject)));
    root.querySelectorAll('[data-edit-dept]').forEach(btn => btn.onclick = () => openDepartmentEditor(root, Number(btn.dataset.editDept)));
    if (ctx.query && ctx.query.settings) {
      const id = Number(ctx.query.settings);
      ctx.query.settings = null;
      try { history.replaceState(null, '', '#/projects'); } catch { /* ignore */ }
      if (id) setTimeout(() => openProjectSettings(id), 30);
    }
  }

  function openProject(projectId) {
    const p = OB.project(projectId); if (!p) { OB.toast('Проект не найден', 'error'); return; }
    const c = projectCounts(p.id); const dept = OB.dept(p.department_id); const lead = OB.user(p.lead_id); const members = OB.projectMembers(p.id);
    const ref = OB.openModal({
      title: p.name, sub: `${p.key} · ${dept ? dept.name : 'Без отдела'}`, size: 'lg',
      body: `<div class="row top gap-16 mb-16">${OB.projectIcon(p, 'width:52px;height:52px;border-radius:15px;font-size:15px')}<div class="grow"><div style="font-size:13px;line-height:1.6;white-space:pre-wrap" data-project-desc>${OB.richText(p.description || 'Описание проекта пока не заполнено.')}</div></div></div>
        <div class="project-stats"><div class="stat-tile"><div class="lbl">Всего задач</div><div class="val">${c.total}</div></div><div class="stat-tile"><div class="lbl">В работе</div><div class="val">${c.active}</div></div><div class="stat-tile"><div class="lbl">Выполнено</div><div class="val">${c.done}</div></div><div class="stat-tile"><div class="lbl">Готовность</div><div class="val">${c.pct}%</div></div></div>
        <div class="row wrap gap-16" style="font-size:12.5px;color:var(--muted)">${lead ? `<span class="row gap-6">${OB.avatar(lead, 'sm')} Руководитель: <b style="color:var(--ink-2)">${OB.esc(lead.display_name)}</b></span>` : ''}${p.start_date || p.end_date ? `<span>${OB.icon('calendar', 14)} ${p.start_date ? OB.fmtDate(p.start_date, { year: true }) : '…'} — ${p.end_date ? OB.fmtDate(p.end_date, { year: true }) : '…'}</span>` : ''}<span>${OB.icon('users', 14)} ${members.length} ${OB.plural(members.length, 'участник', 'участника', 'участников')}</span></div>
        <div class="divider"></div><div class="row between"><div class="chips-row">${members.slice(0, 8).map(m => OB.avatar(m.user, 'sm')).join('')}${members.length > 8 ? `<span class="muted small">+${members.length - 8}</span>` : ''}</div><span class="badge ${p.archived ? 'badge-neutral' : 'badge-success'}">${p.archived ? 'В архиве' : 'Активен'}</span></div>
        <div class="divider"></div><div class="section-title mb-8">Файлы проекта</div><div data-project-files>${OB.filesHTML({ project_id: p.id })}</div>`,
      footer: `${OB.canEditProject(p.id) ? `<button class="btn left" data-open-settings>${OB.icon('settings', 15)} Настройки проекта</button>` : ''}<button class="btn" data-open-tasks>${OB.icon('list', 15)} Задачи</button><button class="btn btn-primary" data-open-board>${OB.icon('board', 15)} Открыть доску</button>`,
      onMount(el, close) {
        const files = () => { const box = el.querySelector('[data-project-files]'); if (!box) return; box.innerHTML = OB.filesHTML({ project_id: p.id }); OB.bindFiles(box, { project_id: p.id }, files); };
        files();
        el.querySelector('[data-open-board]').onclick = () => { close(); location.hash = '#/boards?project=' + p.id; };
        el.querySelector('[data-open-tasks]').onclick = () => { close(); const tf = OB.views.tasks && OB.views.tasks.filters; if (tf) { Object.assign(tf, { project: String(p.id), view: 'all', status: '' }); } location.hash = '#/tasks'; if (tf) setTimeout(() => OB.rerender && OB.rerender(), 0); };
        el.querySelector('[data-open-settings]')?.addEventListener('click', () => { close(); openProjectSettings(p.id); });
      },
    });
    void ref;
  }
  OB.openProject = openProject;

  /** Читатели не могут руководить проектом. */
  function leadOptions(selected) { return OB.optionsHTML(OB.activeUsers().filter(u => u.role !== 'reader' || u.id === selected).map(u => ({ value: u.id, label: u.display_name })), selected, 'Не назначен'); }

  function openProjectCreator(root) {
    const me = OB.me(); const admin = OB.isAdmin();
    const depts = OB.state.departments.filter(d => admin || OB.state.department_members.some(m => m.department_id === d.id && m.user_id === me.id));
    if (!depts.length) { OB.toast('Вы не состоите ни в одном отделе. Попросите администратора добавить вас в отдел.', 'error', 4500); return; }
    const ref = OB.openModal({
      title: 'Новый проект', sub: me.role === 'member' ? 'Проект видят только участники его команды. Вы получаете полные права на проект и все его задачи' : 'Проект создаётся внутри отдела и получает стандартные статусы и поля', size: 'lg',
      body: `<form data-form="project-create"><div class="form-grid">
        <div class="field"><label>Отдел <span class="req">*</span></label><select class="select" name="department_id">${OB.optionsHTML(depts.map(d => ({ value: d.id, label: d.name })), depts[0].id)}</select></div>
        <div class="field"><label>Код проекта <span class="req">*</span></label><input class="input" name="key" placeholder="Например, ОТДЕЛ-1" maxlength="12" required style="text-transform:uppercase"><span class="hint">До 12 любых символов. Используется в ключах задач: ОТДЕЛ-1-15.</span></div>
        <div class="field span-2"><label>Взять настройки из проекта</label><select class="select" name="template_id">${OB.optionsHTML(OB.state.projects.map(p => ({ value: p.id, label: `${p.key} · ${p.name}${p.archived ? ' (в архиве)' : ''}` })), '', 'Стандартные настройки')}</select><span class="hint">Копируются статусы, поля задач и доски. Задачи не копируются.</span>
          <label class="checkbox mt-8 hidden" data-copy-members><input type="checkbox" name="copy_members"><span>Добавить тех же участников и группы</span></label></div>
        <div class="field span-2"><label>Название <span class="req">*</span></label><input class="input" name="name" placeholder="Название проекта" maxlength="160" required></div>
        <div class="field span-2"><label>Описание</label><textarea class="textarea" name="description" rows="2" placeholder="Цели, границы, основные результаты…"></textarea></div>
        <div class="field"><label>Руководитель</label><select class="select" name="lead_id">${leadOptions(me.id)}</select></div>
        <div class="field"><label>Цвет проекта</label>${OB.paletteHTML('color', '#6366f1')}</div>
        <div class="field span-2"><label>Значок</label>${OB.avatarFieldHTML('')}</div>
        <div class="field"><label>Дата начала</label><input type="date" class="input" name="start_date"></div><div class="field"><label>Дата окончания</label><input type="date" class="input" name="end_date"></div>
        </div><div class="modal-foot" style="padding:16px 0 0;margin-top:16px;border-top:1px solid var(--line)"><button type="button" class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" type="submit">${OB.icon('plus', 15)} Создать проект</button></div></form>`,
      onMount(el, close) {
        const form = el.querySelector('form');
        OB.bindAvatarField(form); OB.bindLinkBar(form.elements.description);
        form.elements.template_id.onchange = (e) => form.querySelector('[data-copy-members]').classList.toggle('hidden', !e.target.value);
        form.onsubmit = async (e) => {
          e.preventDefault(); const fd = new FormData(form);
          const body = { department_id: Number(fd.get('department_id')), key: String(fd.get('key') || '').toUpperCase(), name: String(fd.get('name') || '').trim(), description: String(fd.get('description') || ''), lead_id: Number(fd.get('lead_id')) || null, template_id: Number(fd.get('template_id')) || null, copy_members: !!fd.get('copy_members'), color: fd.get('color'), avatar: OB.readAvatar(form), start_date: fd.get('start_date') || null, end_date: fd.get('end_date') || null };
          try { const r = await OB.api('POST', '/api/projects', body); await OB.refresh(); close(); OB.success('Проект создан'); render(root); openProjectSettings(r.id); }
          catch (err) { OB.error(err); }
        };
      },
    });
    void ref;
  }

  function openDepartmentEditor(root, deptId) {
    if (!OB.isAdmin()) return;
    const d = deptId ? OB.dept(deptId) : null;
    const memberIds = d ? OB.state.department_members.filter(m => m.department_id === d.id).map(m => m.user_id) : [OB.me().id];
    const ref = OB.openModal({
      title: d ? 'Изменить отдел' : 'Новый отдел', size: 'lg', sub: 'Отдел объединяет проекты и сотрудников',
      body: `<div class="form-grid"><div class="field span-2"><label>Название отдела <span class="req">*</span></label><input class="input" data-role="dept-name" value="${OB.esc(d ? d.name : '')}" placeholder="Например, Отдел разработки" maxlength="120"></div>
        <div class="field span-2"><label>Описание</label><textarea class="textarea" data-role="dept-desc" rows="2" placeholder="Чем занимается отдел">${OB.esc(d ? d.description : '')}</textarea></div>
        <div class="field span-2"><label>Цвет</label>${OB.paletteHTML('dept-color', d ? d.color : '#6366f1')}</div>
        <div class="field span-2"><label>Сотрудники отдела</label><div class="stack gap-8" style="max-height:220px;overflow:auto;border:1px solid var(--line);border-radius:11px;padding:11px">${OB.state.users.filter(u => u.active).map(u => `<label class="checkbox"><input type="checkbox" data-dept-member value="${u.id}" ${memberIds.includes(u.id) ? 'checked' : ''}>${OB.avatar(u, 'sm')}<span>${OB.esc(u.display_name)} <span class="muted small">@${OB.esc(u.username)}</span></span></label>`).join('')}</div></div></div>
        <div class="modal-foot" style="padding:16px 0 0;margin-top:16px;border-top:1px solid var(--line)">${d ? `<button class="btn btn-danger-soft left" data-role="delete-dept">${OB.icon('trash', 14)} Удалить отдел</button>` : ''}<button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-role="save-dept">${OB.icon('save', 15)} Сохранить</button></div>`,
      onMount(el, close) {
        el.querySelector('[data-role="save-dept"]').onclick = async () => {
          const name = el.querySelector('[data-role="dept-name"]').value.trim(); if (!name) { OB.toast('Укажите название отдела', 'error'); return; }
          const body = { name, description: el.querySelector('[data-role="dept-desc"]').value, color: OB.readPalette(el, 'dept-color') };
          const desired = Array.from(el.querySelectorAll('[data-dept-member]:checked')).map(i => Number(i.value));
          try {
            let id = d ? d.id : (await OB.api('POST', '/api/departments', body)).id;
            if (d) await OB.api('PATCH', '/api/departments/' + id, body);
            const current = d ? OB.state.department_members.filter(m => m.department_id === id).map(m => m.user_id) : [OB.me().id];
            for (const uid of desired.filter(x => !current.includes(x))) await OB.api('POST', `/api/departments/${id}/members`, { user_id: uid });
            for (const uid of current.filter(x => !desired.includes(x))) await OB.api('DELETE', `/api/departments/${id}/members/${uid}`);
            await OB.refresh(); close(); OB.success(d ? 'Отдел обновлён' : 'Отдел создан'); render(root);
          } catch (e) { OB.error(e); }
        };
        el.querySelector('[data-role="delete-dept"]')?.addEventListener('click', async () => {
          const ok = await OB.confirm({ title: 'Удалить отдел?', html: `Отдел <b>${OB.esc(d.name)}</b> и все его проекты, задачи, доски и отчёты будут удалены без возможности восстановления. Рассмотрите резервную копию заранее.`, confirmText: 'Удалить отдел' });
          if (!ok) return;
          try { await OB.api('DELETE', '/api/departments/' + d.id); await OB.refresh(); close(); OB.success('Отдел удалён'); render(root); } catch (e) { OB.error(e); }
        });
      },
    });
    void ref;
  }

  /** Переставляет элемент и записывает порядок всего списка: позиции могли быть любыми. */
  async function moveItem(kind, list, idx, other) {
    const items = list.slice(); [items[idx], items[other]] = [items[other], items[idx]];
    for (let i = 0; i < items.length; i++) { const position = (i + 1) * 10; if (Number(items[i].position) !== position) await OB.api('PATCH', `/api/${kind}/${items[i].id}`, { position }); }
  }

  function openProjectSettings(projectId) {
    const p = OB.project(projectId); if (!p) { OB.toast('Проект не найден', 'error'); return; }
    if (!OB.canEditProject(projectId)) { OB.toast('Недостаточно прав для настройки проекта', 'error'); return; }
    let tab = 'main';
    const ref = OB.openModal({
      drawer: true, raw: true, title: 'Настройки проекта', onClose: () => { OB.rerender && OB.rerender(); },
    });
    if (OB.modalStack.length) OB.modalStack[OB.modalStack.length - 1].kind = 'settings';
    function rerenderAll() { OB.rerender && OB.rerender(); }

    function draw() {
      const p = OB.project(projectId); if (!p) { ref.close(); return; }
      const tabs = [['main', 'Основное', 'settings'], ['fields', 'Поля задачи', 'sliders'], ['statuses', 'Статусы', 'layers'], ['members', 'Участники и доступ', 'users']].filter(t => t[0] === 'main' || OB.mode !== 'offline');
      ref.dialog.innerHTML = `<div class="drawer-head"><div class="grow" style="min-width:0"><div class="keys">${OB.projectIcon(p, 'width:34px;height:34px;border-radius:10px;font-size:11px')}<div><div class="modal-head h2" style="font-size:18px;font-weight:700">${OB.esc(p.name)}</div><div class="muted small">${OB.esc(p.key)} · настройки проекта</div></div></div></div><button class="icon-btn" data-close-settings aria-label="Закрыть">${OB.icon('x', 20)}</button></div>
        <div class="drawer-tabs">${tabs.map(([id, label, ic]) => `<button class="drawer-tab ${tab === id ? 'active' : ''}" data-settings-tab="${id}">${OB.icon(ic, 15)} ${label}</button>`).join('')}</div>
        <div class="drawer-body" data-role="settings-body">${tabBody(p, tab)}</div>`;
      ref.dialog.querySelector('[data-close-settings]').onclick = () => ref.close();
      ref.dialog.querySelectorAll('[data-settings-tab]').forEach(b => b.onclick = () => { tab = b.dataset.settingsTab; draw(); });
      bindTab(p);
    }

    function tabBody(p, tab) {
      if (tab === 'main') {
        const admin = OB.isAdmin();
        const depts = admin ? OB.state.departments : OB.state.departments.filter(d => d.id === p.department_id);
        return `<div class="form-grid">
          <div class="field"><label>Название <span class="req">*</span></label><input class="input" data-f="name" value="${OB.esc(p.name)}" maxlength="160"></div>
          <div class="field"><label>Код проекта</label><input class="input" ${admin ? 'data-f="key"' : 'disabled'} value="${OB.esc(p.key)}" maxlength="12" style="text-transform:uppercase"><span class="hint">${admin ? `Вместе с кодом изменятся ключи всех задач: ${OB.esc(p.key)}-1 и далее. Номера сохранятся.` : 'Код меняет администратор на компьютере.'}</span></div>
          <div class="field span-2"><label>Описание</label><textarea class="textarea" data-f="description" rows="4">${OB.esc(p.description || '')}</textarea></div>
          <div class="field"><label>Отдел</label><select class="select" data-f="department_id" ${admin ? '' : 'disabled'}>${OB.optionsHTML(depts.map(d => ({ value: d.id, label: d.name })), p.department_id)}</select></div>
          <div class="field"><label>Руководитель проекта</label><select class="select" data-f="lead_id">${leadOptions(p.lead_id)}</select></div>
          <div class="field"><label>Дата начала</label><input type="date" class="input" data-f="start_date" value="${OB.esc(p.start_date || '')}"></div>
          <div class="field"><label>Дата окончания</label><input type="date" class="input" data-f="end_date" value="${OB.esc(p.end_date || '')}"></div>
          <div class="field"><label>Цвет проекта</label>${OB.paletteHTML('project-color', p.color)}</div>
          <div class="field"><label>Значок</label>${OB.avatarFieldHTML(p.avatar)}</div>
          <div class="field"><label>Состояние</label><label class="checkbox"><input type="checkbox" data-f="archived" ${p.archived ? 'checked' : ''}><span>В архиве (скрыт из активных)</span></label></div>
          <div class="span-2"><div class="divider"></div><div class="row"><button class="btn btn-primary" data-main-save>${OB.icon('save', 15)} Сохранить изменения</button>${p.archived ? `<button class="btn" data-archive-toggle="0">${OB.icon('archive', 15)} Вернуть из архива</button>` : ''}</div></div>
          ${OB.mode === 'offline' ? `<div class="span-2 muted small">Поля задачи, статусы и участники настраиваются на компьютере. Изменения с этого экрана попадут туда при обмене по USB.</div>` : ''}
          ${OB.mode !== 'offline' && (OB.isAdmin() || p.lead_id === OB.me().id) ? `<div class="span-2"><div class="divider"></div><div class="row between"><div><div class="strong" style="font-size:12.5px">Удаление проекта</div><div class="muted small">Будут удалены все задачи, доски, поля и отчёты проекта.</div></div><button class="btn btn-danger-soft btn-sm" data-delete-project>${OB.icon('trash', 14)} Удалить проект</button></div></div>` : ''}
        </div>`;
      }
      if (tab === 'fields') {
        const fields = OB.projectFields(p.id);
        return `<div class="row between mb-12"><div><div class="section-title">Поля задачи</div><div class="muted small mt-4">Как в YouTrack: переименовывайте системные поля, управляйте видимостью, обязательностью и отображением на карточке. Порядок — стрелками.</div></div><button class="btn btn-primary btn-sm" data-add-field>${OB.icon('plus', 14)} Своё поле</button></div>
          <div data-field-list>${fields.map((f, i) => `<div class="field-row" data-field-row="${f.id}">
            <span class="grip">${OB.icon('gripVertical', 16)}</span>
            <div class="grow" style="min-width:0"><div class="fname" style="display:flex;align-items:center;gap:6px">${OB.esc(f.label)} ${f.builtin ? '<span class="badge badge-neutral" style="font-size:9px;padding:1px 5px">системное</span>' : '<span class="badge badge-primary" style="font-size:9px;padding:1px 5px">своё</span>'}${f.type === 'computed' ? '<span class="badge badge-teal" style="font-size:9px;padding:1px 5px">авто</span>' : ''}</div><div class="ftype">${OB.FIELD_TYPES[f.type] || f.type}${f.is_required ? ' · обязательное' : ''}${!f.visible ? ' · скрыто' : ''}</div></div>
            <div class="ftoggles">
              ${f.type !== 'computed' ? `<label title="Показывать в карточке"><input type="checkbox" data-field-toggle="visible" data-fid="${f.id}" ${f.visible ? 'checked' : ''} ${['title', 'status'].includes(f.key) ? 'disabled' : ''}>Видно</label>
              <label title="Обязательное для заполнения"><input type="checkbox" data-field-toggle="is_required" data-fid="${f.id}" ${f.is_required ? 'checked' : ''} ${['title', 'status', 'assignee'].includes(f.key) ? 'disabled' : ''}>Обязат.</label>
              <label title="Показывать значение на карточке доски"><input type="checkbox" data-field-toggle="show_on_card" data-fid="${f.id}" ${f.show_on_card ? 'checked' : ''} ${['description', 'textarea'].includes(f.type) ? 'disabled' : ''}>На карточке</label>` : ''}
              <button class="icon-btn" data-field-up="${f.id}" ${i === 0 ? 'disabled' : ''} title="Выше">${OB.icon('chevronUp', 15)}</button>
              <button class="icon-btn" data-field-down="${f.id}" ${i === fields.length - 1 ? 'disabled' : ''} title="Ниже">${OB.icon('chevronDown', 15)}</button>
              ${['title', 'status'].includes(f.key) ? '' : `<button class="icon-btn" data-field-edit="${f.id}" title="Изменить поле">${OB.icon('edit', 15)}</button>`}
              ${f.builtin ? '' : `<button class="icon-btn" data-field-delete="${f.id}" title="Удалить поле" style="color:var(--danger)">${OB.icon('trash', 15)}</button>`}
            </div></div>`).join('')}</div>
          <div class="alert alert-info mt-16">${OB.icon('info', 17)}<div>Скрытые поля не показываются в карточке задачи, но сохранённые значения остаются в базе. Значения «Затрачено, ч» и «Оценка, ч» хранятся в минутах и отображаются в часах.</div></div>`;
      }
      if (tab === 'statuses') {
        const statuses = OB.projectStatuses(p.id);
        return `<div class="row between mb-12"><div><div class="section-title">Рабочий процесс</div><div class="muted small mt-4">Колонки доски — это статусы проекта. Категория определяет, считается ли задача завершённой, и запускает автоматический расчёт времени.</div></div><button class="btn btn-primary btn-sm" data-add-status>${OB.icon('plus', 14)} Статус</button></div>
          ${statuses.map(s => { const count = OB.state.tasks.filter(t => t.status_id === s.id).length; return `<div class="status-config-row"><input type="color" value="${OB.esc(s.color)}" data-status-color="${s.id}" style="width:30px;height:30px;border:0;background:none;padding:0" title="Цвет статуса"><div class="grow"><div class="strong" style="font-size:12.5px">${OB.esc(s.name)}</div><div class="muted small">${OB.CATEGORIES[s.category]?.label || s.category} · ${count} ${OB.plural(count, 'задача', 'задачи', 'задач')}${s.wip_limit ? ` · WIP ${s.wip_limit}` : ''}${s.review ? ' · сюда уходят задачи на проверку' : ''}</div></div><button class="icon-btn" data-status-up="${s.id}" title="Выше">${OB.icon('chevronUp', 15)}</button><button class="icon-btn" data-status-down="${s.id}" title="Ниже">${OB.icon('chevronDown', 15)}</button><button class="btn btn-sm" data-status-edit="${s.id}">${OB.icon('edit', 14)} Изменить</button><button class="icon-btn" data-status-delete="${s.id}" title="Удалить статус" style="color:var(--danger)">${OB.icon('trash', 15)}</button></div>`; }).join('')}
          <div class="alert alert-warn mt-16">${OB.icon('alert', 17)}<div>Удалить статус можно только без задач. WIP-лимит подсвечивает перегрузку колонки на доске. Статус «Готово» (или любой с категорией «Готово») автоматически заполняет фактическую дату и время завершения.</div></div>`;
      }
      const groups = OB.projectGroups(p.id), otherGroups = OB.state.user_groups.filter(g => !groups.some(x => x.group_id === g.id));
      const members = OB.directMembers(p.id); const nonMembers = OB.activeUsers().filter(u => !members.some(m => m.user_id === u.id));
      return `<div class="row between mb-12"><div><div class="section-title">Команда проекта</div><div class="muted small mt-4">Проект видят только те, кто добавлен сюда лично или вместе с группой, и администратор. Читатель может только просматривать, руководитель — настраивать проект.</div></div></div>
        <div class="card card-pad" style="padding:14px 16px">${members.map(m => `<div class="member-row">${OB.avatar(m.user)}<div class="grow"><div class="strong" style="font-size:12.5px">${OB.esc(m.user.display_name)} ${m.user.id === p.lead_id ? '<span class="badge badge-primary">Руководитель</span>' : ''}</div><div class="muted small">@${OB.esc(m.user.username)} · ${OB.roleLabel(m.user.role)}</div></div><select class="select input-sm" style="width:auto" data-member-role="${m.user_id}" ${m.user.id === p.lead_id ? 'disabled' : ''}>${OB.optionsHTML(OB.PROJECT_ROLES, m.role)}</select><button class="icon-btn" data-member-remove="${m.user_id}" ${m.user.id === p.lead_id ? 'disabled' : ''} title="Исключить из проекта" style="color:var(--danger)">${OB.icon('x', 16)}</button></div>`).join('')}</div>
        <div class="card card-pad mt-16" style="padding:15px 16px"><div class="strong mb-8" style="font-size:12.5px">Добавить участника</div><div class="row wrap"><select class="select" data-add-member-select style="flex:1;min-width:190px">${OB.optionsHTML(nonMembers.map(u => ({ value: u.id, label: `${u.display_name} (@${u.username})` })), '', nonMembers.length ? 'Выберите пользователя' : 'Все активные пользователи уже в проекте')}</select><select class="select" data-add-member-role style="width:auto">${OB.optionsHTML(OB.PROJECT_ROLES, 'member')}</select><button class="btn btn-primary" data-add-member ${nonMembers.length ? '' : 'disabled'}>${OB.icon('plus', 15)} Добавить</button></div><div class="hint muted small mt-8">Пользователи создаются администратором в разделе «Администрирование» → «Пользователи».</div></div>
        <div class="section-title mt-16 mb-8">Группы</div><div class="card card-pad" style="padding:14px 16px">${groups.map(g => `<div class="member-row"><span class="dot-lg" style="background:${OB.esc(g.group.color)}"></span><div class="grow"><div class="strong" style="font-size:12.5px">${OB.esc(g.group.name)}</div><div class="muted small">${OB.groupUserIds(g.group_id).length} чел.</div></div><select class="select input-sm" style="width:auto" data-group-role="${g.group_id}">${OB.optionsHTML(OB.PROJECT_ROLES, g.role, `Как в группе: ${OB.projectRoleLabel(g.group.role)}`)}</select><button class="icon-btn" data-group-remove="${g.group_id}" title="Убрать группу из проекта" aria-label="Убрать группу из проекта" style="color:var(--danger)">${OB.icon('x', 16)}</button></div>`).join('') || '<div class="muted small">Группы не добавлены.</div>'}
          ${otherGroups.length ? `<div class="row wrap mt-12"><select class="select" data-add-group-select style="flex:1;min-width:190px">${OB.optionsHTML(otherGroups.map(g => ({ value: g.id, label: `${g.name} · ${OB.projectRoleLabel(g.role)}` })), '', 'Выберите группу')}</select><button class="btn btn-primary" data-add-group>${OB.icon('plus', 15)} Добавить группу</button></div>` : '<div class="muted small mt-8">Новые группы создаёт администратор: «Администрирование» → «Группы».</div>'}</div>
        <div class="alert alert-info mt-16">${OB.icon('info', 17)}<div>Назначая исполнителем задачи пользователя, не входящего в проект, система автоматически добавит его в команду.</div></div>`;
    }

    function setMainValue(el, f) { const node = ref.dialog.querySelector(`[data-f="${f}"]`); if (!node) return undefined; return node.type === 'checkbox' ? node.checked : node.value; }

    function bindTab(p) {
      const body = ref.dialog.querySelector('[data-role="settings-body"]');
      if (tab === 'main') {
        OB.bindAvatarField(body); OB.bindLinkBar(body.querySelector('[data-f="description"]'));
        body.querySelector('[data-main-save]').onclick = async () => {
          const patch = { name: setMainValue(null, 'name'), description: setMainValue(null, 'description'), lead_id: setMainValue(null, 'lead_id') ? Number(setMainValue(null, 'lead_id')) : null, start_date: setMainValue(null, 'start_date') || null, end_date: setMainValue(null, 'end_date') || null, color: OB.readPalette(body, 'project-color'), avatar: OB.readAvatar(body), archived: setMainValue(null, 'archived') };
          const key = (setMainValue(null, 'key') || '').trim().toUpperCase();
          if (OB.isAdmin() && key !== p.key) {
            if (!key) { OB.toast('Укажите код проекта', 'error'); return; }
            if (!await OB.confirm({ title: 'Изменить код проекта?', html: `Ключи всех задач изменятся: <b>${OB.esc(p.key)}-1</b> станет <b>${OB.esc(key)}-1</b>. Прежние ключи в текстах задач, комментариях и документах останутся как были.`, confirmText: 'Изменить код', danger: false })) return;
            patch.key = key;
          }
          const deptSel = body.querySelector('[data-f="department_id"]'); if (deptSel && !deptSel.disabled) patch.department_id = Number(deptSel.value);
          try { await OB.api('PATCH', '/api/projects/' + p.id, patch); await OB.refresh(); OB.success('Настройки проекта сохранены'); rerenderAll(); draw(); } catch (e) { OB.error(e); }
        };
        body.querySelector('[data-archive-toggle]')?.addEventListener('click', async () => { try { await OB.api('PATCH', '/api/projects/' + p.id, { archived: false }); await OB.refresh(); rerenderAll(); draw(); } catch (e) { OB.error(e); } });
        body.querySelector('[data-delete-project]')?.addEventListener('click', async () => {
          const ok = await OB.confirm({ title: 'Удалить проект?', html: `Проект <b>${OB.esc(p.name)}</b> и все его задачи, доски и поля будут удалены. Это действие нельзя отменить.`, confirmText: 'Удалить проект' });
          if (!ok) return;
          try { await OB.api('DELETE', '/api/projects/' + p.id); await OB.refresh(); ref.close(); OB.success('Проект удалён'); rerenderAll(); } catch (e) { OB.error(e); }
        });
      } else if (tab === 'fields') {
        body.querySelector('[data-add-field]').onclick = () => openFieldEditor(p.id, null, () => { rerenderAll(); draw(); });
        body.querySelectorAll('[data-field-toggle]').forEach(cb => cb.onchange = async () => {
          const key = cb.dataset.fieldToggle; const patch = {}; patch[key] = cb.checked;
          try { await OB.api('PATCH', '/api/fields/' + cb.dataset.fid, patch); await OB.refresh(); rerenderAll(); draw(); } catch (e) { OB.error(e); draw(); }
        });
        body.querySelectorAll('[data-field-edit]').forEach(b => b.onclick = () => openFieldEditor(p.id, Number(b.dataset.fieldEdit), () => { rerenderAll(); draw(); }));
        body.querySelectorAll('[data-field-delete]').forEach(b => b.onclick = async () => {
          const f = OB.getField ? OB.getField(Number(b.dataset.fieldDelete)) : OB.state.fields.find(x => x.id === Number(b.dataset.fieldDelete));
          const ok = await OB.confirm({ title: 'Удалить поле?', html: `Поле <b>${OB.esc(f ? f.label : '')}</b> будет удалено. Значения этого поля в задачах больше не будут отображаться.`, confirmText: 'Удалить поле' });
          if (!ok) return;
          try { await OB.api('DELETE', '/api/fields/' + b.dataset.fieldDelete); await OB.refresh(); rerenderAll(); draw(); } catch (e) { OB.error(e); }
        });
        body.querySelectorAll('[data-field-up],[data-field-down]').forEach(b => b.onclick = async () => {
          const fields = OB.projectFields(p.id); const id = Number(b.dataset.fieldUp || b.dataset.fieldDown); const idx = fields.findIndex(f => f.id === id); const other = idx + (b.dataset.fieldUp ? -1 : 1); if (other < 0 || other >= fields.length) return;
          try { await moveItem('fields', fields, idx, other); await OB.refresh(); rerenderAll(); draw(); } catch (e) { OB.error(e); }
        });
      } else if (tab === 'statuses') {
        body.querySelector('[data-add-status]').onclick = () => openStatusEditor(p.id, null, () => { rerenderAll(); draw(); });
        body.querySelectorAll('[data-status-edit]').forEach(b => b.onclick = () => openStatusEditor(p.id, Number(b.dataset.statusEdit), () => { rerenderAll(); draw(); }));
        body.querySelectorAll('[data-status-color]').forEach(inp => inp.onchange = async () => { try { await OB.api('PATCH', '/api/statuses/' + inp.dataset.statusColor, { color: inp.value }); await OB.refresh(); rerenderAll(); draw(); } catch (e) { OB.error(e); } });
        body.querySelectorAll('[data-status-delete]').forEach(b => b.onclick = async () => {
          const ok = await OB.confirm({ title: 'Удалить статус?', text: 'Статус можно удалить только при отсутствии задач в нём.', confirmText: 'Удалить' }); if (!ok) return;
          try { await OB.api('DELETE', '/api/statuses/' + b.dataset.statusDelete); await OB.refresh(); rerenderAll(); draw(); } catch (e) { OB.error(e); }
        });
        body.querySelectorAll('[data-status-up],[data-status-down]').forEach(b => b.onclick = async () => {
          const statuses = OB.projectStatuses(p.id); const id = Number(b.dataset.statusUp || b.dataset.statusDown); const idx = statuses.findIndex(s => s.id === id); const other = idx + (b.dataset.statusUp ? -1 : 1); if (other < 0 || other >= statuses.length) return;
          try { await moveItem('statuses', statuses, idx, other); await OB.refresh(); rerenderAll(); draw(); } catch (e) { OB.error(e); }
        });
      } else {
        body.querySelector('[data-add-member]')?.addEventListener('click', async () => {
          const uid = Number(body.querySelector('[data-add-member-select]').value); if (!uid) return;
          try { await OB.api('POST', `/api/projects/${p.id}/members`, { user_id: uid, role: body.querySelector('[data-add-member-role]').value }); await OB.refresh(); rerenderAll(); draw(); OB.success('Участник добавлен'); } catch (e) { OB.error(e); }
        });
        const groupCall = async (method, id, data) => { try { await OB.api(method, `/api/projects/${p.id}/groups${method === 'DELETE' ? '/' + id : ''}`, data); await OB.refresh(); rerenderAll(); } catch (e) { OB.error(e); } draw(); };
        body.querySelector('[data-add-group]')?.addEventListener('click', () => { const id = Number(body.querySelector('[data-add-group-select]').value); if (id) groupCall('POST', id, { group_id: id }); });
        body.querySelectorAll('[data-group-role]').forEach(s => s.onchange = () => groupCall('POST', 0, { group_id: Number(s.dataset.groupRole), role: s.value || null }));
        body.querySelectorAll('[data-group-remove]').forEach(b => b.onclick = async () => { if (await OB.confirm({ title: 'Убрать группу из проекта?', text: 'Участники группы, не добавленные в проект лично, потеряют к нему доступ.', confirmText: 'Убрать' })) groupCall('DELETE', b.dataset.groupRemove); });
        body.querySelectorAll('[data-member-role]').forEach(sel => sel.onchange = async () => { try { await OB.api('POST', `/api/projects/${p.id}/members`, { user_id: Number(sel.dataset.memberRole), role: sel.value }); await OB.refresh(); rerenderAll(); draw(); } catch (e) { OB.error(e); draw(); } });
        body.querySelectorAll('[data-member-remove]').forEach(b => b.onclick = async () => {
          const u = OB.user(Number(b.dataset.memberRemove));
          const ok = await OB.confirm({ title: 'Исключить участника?', html: `<b>${OB.esc(u ? u.display_name : 'Пользователь')}</b> потеряет доступ к проекту, если не входит в добавленную группу. Назначенные на него задачи останутся, но исполнитель будет отображаться как пользователь без доступа.`, confirmText: 'Исключить' });
          if (!ok) return;
          try { await OB.api('DELETE', `/api/projects/${p.id}/members/${b.dataset.memberRemove}`); await OB.refresh(); rerenderAll(); draw(); } catch (e) { OB.error(e); }
        });
      }
    }
    draw();
    return ref;
  }
  OB.openProjectSettings = openProjectSettings;

  function openFieldEditor(projectId, fieldId, onSaved) {
    const f = fieldId ? OB.state.fields.find(x => x.id === fieldId) : null;
    const optionsText = f ? (f.options || []).map(o => `${o.value} | ${o.label} | ${o.color || '#64748b'}`).join('\n') : '';
    const types = Object.entries(OB.FIELD_TYPES).filter(([k]) => ['text', 'textarea', 'number', 'date', 'select', 'multiselect', 'user', 'checkbox', 'url', 'tags'].includes(k));
    const showOptions = (type) => ['select', 'multiselect'].includes(type) || (f && f.builtin && f.key === 'type');
    const ref = OB.openModal({
      title: f ? 'Изменить поле' : 'Новое поле задачи', size: 'lg', sub: f && f.builtin ? 'Системное поле: можно переименовать, скрыть и изменить параметры' : 'Настройте поле так, как нужно вашей команде',
      body: `<div class="form-grid">
        <div class="field"><label>Название поля <span class="req">*</span></label><input class="input" data-f-label value="${OB.esc(f ? f.label : '')}" placeholder="Например, Сложность" maxlength="80"></div>
        <div class="field"><label>Тип поля</label><select class="select" data-f-type ${f ? 'disabled' : ''}>${OB.optionsHTML(types.map(([k, l]) => ({ value: k, label: l })), f ? f.type : 'text')}</select>${f ? '<span class="hint">Тип поля после создания не меняется.</span>' : ''}</div>
        <div class="field span-2 ${showOptions(f ? f.type : 'text') ? '' : 'hidden'}" data-options-wrap><label>Варианты выбора</label><textarea class="textarea" data-f-options rows="4" placeholder="Низкая | Низкая | #16a34a&#10;Средняя | Средняя | #d97706&#10;Высокая | Высокая | #dc2626">${OB.esc(optionsText)}</textarea><span class="hint">Каждый вариант с новой строки: <b>значение | подпись | цвет</b>. Для простых вариантов достаточно подписи.</span></div>
        <div class="field"><label>Ширина в карточке</label><select class="select" data-f-width>${OB.optionsHTML([{ value: 'half', label: 'Половина строки' }, { value: 'full', label: 'Во всю ширину' }], f ? f.width : 'half')}</select></div>
        <div class="field"><label>Описание / подсказка</label><input class="input" data-f-desc value="${OB.esc(f ? f.description : '')}" placeholder="Необязательно" maxlength="500"></div>
        <div class="field span-2"><div class="row wrap gap-16"><label class="checkbox"><input type="checkbox" data-f-required ${f && f.is_required ? 'checked' : ''}>Обязательное</label><label class="checkbox"><input type="checkbox" data-f-visible ${!f || f.visible ? 'checked' : ''}>Показывать в карточке</label><label class="checkbox"><input type="checkbox" data-f-card ${f && f.show_on_card ? 'checked' : ''}>Показывать на карточке доски</label></div></div>
        ${!f || !f.builtin ? `<div class="field span-2"><label>Значение по умолчанию</label><input class="input" data-f-default value="${OB.esc(f ? f.default_value || '' : '')}" placeholder="Необязательно. Для списков укажите значение варианта."><span class="hint">Подставляется в новые задачи. Уже созданные задачи не меняются.</span></div>` : ''}
        </div>
        <div class="modal-foot" style="padding:16px 0 0;margin-top:16px;border-top:1px solid var(--line)"><button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-save-field>${OB.icon('save', 15)} ${f ? 'Сохранить поле' : 'Создать поле'}</button></div>`,
      onMount(el, close) {
        const typeSel = el.querySelector('[data-f-type]'); const wrap = el.querySelector('[data-options-wrap]');
        typeSel.addEventListener('change', () => { wrap.classList.toggle('hidden', !showOptions(typeSel.value)); });
        const required = el.querySelector('[data-f-required]'); if (f && ['title', 'status', 'assignee'].includes(f.key)) { required.disabled = true; required.title = 'Это поле всегда обязательное или системное'; }
        const visible = el.querySelector('[data-f-visible]'); if (f && ['title', 'status'].includes(f.key)) visible.disabled = true;
        const card = el.querySelector('[data-f-card]'); if (f && f.type === 'computed') { card.disabled = true; card.checked = false; }
        el.querySelector('[data-save-field]').onclick = async () => {
          const label = el.querySelector('[data-f-label]').value.trim(); if (!label) { OB.toast('Укажите название поля', 'error'); return; }
          const type = typeSel.value; const optsLines = el.querySelector('[data-f-options]').value.split(/\r?\n/).map(l => l.trim()).filter(Boolean); let options = [];
          if (showOptions(type)) {
            options = optsLines.map(line => { const parts = line.split('|').map(x => x.trim()); return { value: parts[0], label: parts.length > 1 ? parts[1] : parts[0], color: parts[2] && /^#[0-9a-f]{6}$/i.test(parts[2]) ? parts[2] : '#64748b' }; });
            if (!options.length) { OB.toast('Добавьте хотя бы один вариант выбора', 'error'); return; }
          }
          const body = { label, width: el.querySelector('[data-f-width]').value, description: el.querySelector('[data-f-desc]').value, is_required: required.checked, visible: visible.checked, show_on_card: card.checked };
          if (showOptions(type)) body.options = options;
          const defaultInput = el.querySelector('[data-f-default]'); if (defaultInput) body.default_value = defaultInput.value;
          try {
            if (f) await OB.api('PATCH', '/api/fields/' + f.id, body);
            else { body.project_id = projectId; body.type = type; await OB.api('POST', '/api/fields', body); }
            await OB.refresh(); close(); OB.success(f ? 'Поле сохранено' : 'Поле добавлено'); onSaved && onSaved();
          } catch (e) { OB.error(e); }
        };
      },
    });
    void ref;
  }

  function openStatusEditor(projectId, statusId, onSaved) {
    const s = statusId ? OB.status(statusId) : null;
    const ref = OB.openModal({
      title: s ? 'Изменить статус' : 'Новый статус', sub: 'Статус — это колонка на Agile-доске', size: 'sm',
      body: `<div class="form-grid"><div class="field span-2"><label>Название <span class="req">*</span></label><input class="input" data-s-name value="${OB.esc(s ? s.name : '')}" placeholder="Например, Согласование" maxlength="80"></div>
        <div class="field"><label>Категория</label><select class="select" data-s-category>${OB.optionsHTML([{ value: 'todo', label: 'К выполнению' }, { value: 'in_progress', label: 'В работе' }, { value: 'done', label: 'Готово (завершает задачу)' }], s ? s.category : 'todo')}</select></div>
        <div class="field"><label>WIP-лимит</label><input type="number" min="1" class="input" data-s-wip value="${s && s.wip_limit ? s.wip_limit : ''}" placeholder="Без лимита"></div>
        <div class="field"><label>Цвет</label><input type="color" class="input" data-s-color value="${OB.esc(s ? s.color : '#64748b')}" style="padding:3px;height:38px"></div>
        <div class="field span-2"><label class="checkbox"><input type="checkbox" data-s-review ${s && s.review ? 'checked' : ''}><span>Сюда уходят задачи на проверку</span></label></div></div>
        <div class="modal-foot" style="padding:16px 0 0;margin-top:16px;border-top:1px solid var(--line)"><button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-save-status>Сохранить</button></div>`,
      onMount(el, close) {
        const category = el.querySelector('[data-s-category]'), review = el.querySelector('[data-s-review]'), sync = () => { review.disabled = category.value === 'done'; if (review.disabled) review.checked = false; };
        category.onchange = sync; sync();
        el.querySelector('[data-save-status]').onclick = async () => {
          const name = el.querySelector('[data-s-name]').value.trim(); if (!name) { OB.toast('Укажите название статуса', 'error'); return; }
          const body = { name, category: el.querySelector('[data-s-category]').value, wip_limit: el.querySelector('[data-s-wip]').value ? Number(el.querySelector('[data-s-wip]').value) : null, color: el.querySelector('[data-s-color]').value, review: review.checked };
          try { if (s) await OB.api('PATCH', '/api/statuses/' + s.id, body); else await OB.api('POST', '/api/statuses', { ...body, project_id: projectId }); await OB.refresh(); close(); OB.success(s ? 'Статус обновлён' : 'Статус добавлен'); onSaved && onSaved(); } catch (e) { OB.error(e); }
        };
      },
    });
    void ref;
  }

  OB.views.projects = { render, openProjectSettings, openFieldEditor, openStatusEditor };
})();
