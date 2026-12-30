(function () {
  'use strict';
  const OB = window.Orbita;
  const state = { tab: 'users', audit: null, system: null, filters: { q: '', user: '', action: '', from: '', to: '', impersonated: false } };

  const ACTION_LABELS = {
    setup: 'Первичная настройка', login: 'Вход в систему', login_failed: 'Неудачная попытка входа', password_change: 'Смена пароля',
    user_create: 'Создание пользователя', user_update: 'Изменение пользователя', user_delete: 'Удаление пользователя', impersonate_start: 'Режим бога: вход', impersonate_end: 'Режим бога: выход', logout: 'Выход из системы', login_blocked: 'Вход заблокирован: перебор',
    department_create: 'Создание отдела', department_update: 'Изменение отдела', department_delete: 'Удаление отдела', department_member_add: 'В отдел добавлен сотрудник', department_member_remove: 'Из отдела исключён сотрудник',
    project_create: 'Создание проекта', project_update: 'Изменение проекта', project_delete: 'Удаление проекта', project_key: 'Смена кода проекта', task_link_add: 'Связь задач', task_link_remove: 'Удаление связи задач', project_member_add: 'Участник проекта', project_member_remove: 'Исключён из проекта',
    project_group_add: 'Группа добавлена в проект', project_group_remove: 'Группа убрана из проекта', group_create: 'Создание группы', group_update: 'Изменение группы', group_delete: 'Удаление группы',
    profile_update: 'Изменение профиля', personal_view: 'Просмотр личных данных', personal_update: 'Изменение личных данных', personal_access: 'Доступ к личным данным', attachment_create: 'Добавлен файл', attachment_delete: 'Удалён файл',
    feedback_create: 'Новое обращение', feedback_update: 'Изменение обращения', feedback_done: 'Обращение выполнено', feedback_reopen: 'Обращение возвращено', feedback_delete: 'Удаление обращения', feedback_comment: 'Комментарий к обращению',
    topic_create: 'Новая тема обсуждения', topic_update: 'Изменение темы', topic_close: 'Завершение темы', topic_reopen: 'Тема возвращена из архива', topic_delete: 'Удаление темы', topic_comment: 'Комментарий в обсуждении', topic_comment_delete: 'Удаление комментария в обсуждении',
    timesheet_add: 'Записи в табель', timesheet_update: 'Изменение табеля', timesheet_delete: 'Удаление из табеля', timesheet_settings: 'Настройки табеля', totp_on: 'Двухфакторная защита включена', totp_off: 'Двухфакторная защита выключена', totp_required: 'Требование двухфакторной защиты', recovery_code: 'Вход по коду восстановления', tls_hosts: 'Имена сервера в сертификате', wiki_url: 'Адрес вики',
    task_create: 'Создание задачи', task_update: 'Изменение задачи', comment_create: 'Новый комментарий', comment_delete: 'Удаление комментария', task_delete: 'Удаление задачи', status_create: 'Новый статус', status_update: 'Изменение статуса', status_delete: 'Удаление статуса',
    field_create: 'Новое поле', field_update: 'Изменение поля', field_delete: 'Удаление поля', board_create: 'Новая доска', board_update: 'Изменение доски', board_delete: 'Удаление доски', sprint_create: 'Новый спринт', sprint_delete: 'Удаление спринта',
    dashboard_create: 'Новая панель', dashboard_update: 'Изменение панели', dashboard_delete: 'Удаление панели', report_create: 'Новый отчёт', report_update: 'Изменение отчёта', report_delete: 'Удаление отчёта',
    note_create: 'Новая заметка', note_update: 'Изменение заметки', note_delete: 'Удаление заметки', event_create: 'Новое событие', event_update: 'Изменение события', event_delete: 'Удаление события',
    backup_download: 'Резервная копия', usb_export: 'USB: экспорт', usb_import: 'USB: импорт', log_download: 'Скачан журнал сервера', audit_retention: 'Срок хранения журнала', task_move: 'Перенос задачи в другой проект', session_end: 'Вход завершён: сменился сеанс Windows', session_guard: 'Защита входа администратора',
  };

  function render(root) {
    if (!OB.isAdmin()) {
      root.innerHTML = `<div class="page-head"><div><h1>Администрирование</h1></div></div>` + OB.emptyState('lock', 'Доступ ограничен', 'Раздел доступен только администраторам. Обратитесь к ответственному сотруднику.');
      return;
    }
    const system = state.system; const counts = system ? system.counts : null;
    root.innerHTML = `
      <div class="page-head"><div><h1>Администрирование</h1><div class="desc">Режим бога: полный доступ ко всем отделам, проектам, задачам, заметкам и настройкам. Все действия администратора записываются в журнал.</div></div><div class="page-actions"><button class="btn" data-admin-refresh>${OB.icon('sync', 15)} Обновить данные</button></div></div>
      <div class="dash-hero" style="padding:20px 24px;margin-bottom:16px;background:linear-gradient(115deg,#24133e,#3d1d56 52%,#1d3557)">
        <div><div class="hello" style="color:#d4bde9">Режим администратора · полный контроль</div><h1 style="font-size:21px;margin:4px 0 7px">Вся организация как на ладони</h1><p style="font-size:12.5px">${counts ? `${counts.users} пользователей · ${counts.projects} проектов · ${counts.tasks} задач · ${counts.notes} заметок` : 'Загружаем показатели…'} Администратор видит все данные независимо от участия в проектах, может подключаться к любому пользователю и управлять его действиями.</p></div>
        <div class="hero-actions"><button class="btn btn-glass" data-admin-open-tasks>${OB.icon('tasks', 15)} Все задачи</button><button class="btn btn-glass" data-admin-open-projects>${OB.icon('folder', 15)} Все проекты</button></div>
      </div>
      <div class="admin-tabs"><button class="admin-tab ${state.tab === 'users' ? 'active' : ''}" data-admin-tab="users">${OB.icon('users', 15)} Пользователи</button><button class="admin-tab ${state.tab === 'groups' ? 'active' : ''}" data-admin-tab="groups">${OB.icon('layers', 15)} Группы</button><button class="admin-tab ${state.tab === 'audit' ? 'active' : ''}" data-admin-tab="audit">${OB.icon('history', 15)} Журнал действий</button><button class="admin-tab ${state.tab === 'system' ? 'active' : ''}" data-admin-tab="system">${OB.icon('database', 15)} Система и резервные копии</button></div>
      <div data-admin-body></div>`;

    root.querySelectorAll('[data-admin-tab]').forEach(b => b.onclick = () => { state.tab = b.dataset.adminTab; render(root); });
    root.querySelector('[data-admin-refresh]').onclick = async () => { try { await OB.refresh(); state.system = null; state.audit = null; render(root); OB.toast('Данные обновлены'); } catch (e) { OB.error(e); } };
    root.querySelector('[data-admin-open-tasks]').onclick = () => { const tf = OB.views.tasks && OB.views.tasks.filters; if (tf) Object.assign(tf, { project: '', view: 'all', status: '', assignee: '', priority: '', search: '' }); location.hash = '#/tasks'; };
    root.querySelector('[data-admin-open-projects]').onclick = () => { location.hash = '#/projects'; };
    const body = root.querySelector('[data-admin-body]');
    if (state.tab === 'users') renderUsers(root, body);
    else if (state.tab === 'groups') renderGroups(root, body);
    else if (state.tab === 'audit') renderAudit(root, body);
    else renderSystem(root, body);
  }

  function renderUsers(root, body) {
    const users = OB.state.users;
    body.innerHTML = `<div class="row between mb-12"><div><div class="section-title">Учётные записи</div><div class="muted small mt-4">Создавайте сотрудников, назначайте роли, сбрасывайте пароли и входите от имени пользователя для проверки его рабочего места.</div></div><button class="btn btn-primary" data-add-user>${OB.icon('plus', 15)} Новый пользователь</button></div>
      <div class="table-wrap"><div class="table-scroll"><table class="data-table"><thead><tr><th>Пользователь</th><th>Логин</th><th>Роль</th><th>Статус</th><th>Создан</th><th style="text-align:right">Действия</th></tr></thead><tbody>${users.map(u => `<tr>
        <td><span class="row gap-8">${OB.avatar(u)}<div><div class="strong">${OB.esc(u.display_name)}${u.id === OB.me().id ? ' <span class="badge badge-primary" style="font-size:9px;padding:1px 5px">это вы</span>' : ''}</div><div class="muted small">${OB.esc(u.email || '—')}</div></div></span></td>
        <td><code style="font-size:11.5px">@${OB.esc(u.username)}</code></td>
        <td><span class="badge ${u.role === 'admin' ? 'badge-primary' : u.role === 'manager' ? 'badge-teal' : 'badge-neutral'}">${OB.roleLabel(u.role)}</span></td>
        <td><span class="badge ${u.active ? 'badge-success' : 'badge-neutral'}"><span class="dot"></span>${u.active ? 'Активен' : 'Отключён'}</span>${u.totp_enabled ? ` <span class="badge badge-teal" title="Включена двухфакторная защита">${OB.icon('shield', 11)} 2FA</span>` : ''}</td>
        <td class="muted small nowrap">${u.created_at ? OB.fmtDate(u.created_at.slice(0, 10), { year: true }) : '—'}</td>
        <td><div class="row gap-4" style="justify-content:flex-end"><button class="btn btn-sm" data-personal="${u.id}">Личные данные</button><button class="btn btn-sm" data-edit-user="${u.id}">${OB.icon('edit', 13)} Изменить</button>${u.active && u.id !== OB.me().id ? `<button class="btn btn-sm btn-soft" data-impersonate="${u.id}" title="Войти от имени пользователя (режим бога)">${OB.icon('user', 13)} Войти как</button>` : ''}</div></td>
      </tr>`).join('')}</tbody></table></div></div>
      <div class="alert alert-info mt-16">${OB.icon('info', 17)}<div><b>«Войти как»</b> — администратор получает сеанс выбранного пользователя и видит интерфейс его глазами для диагностики прав и настроек. Вверху появится фиолетовая плашка режима бога с кнопкой возврата. Действия в этом режиме выполняются от имени пользователя, а сам факт входа записывается в журнал.</div></div>`;
    body.querySelector('[data-add-user]').onclick = () => openUserEditor(null, root);
    body.querySelectorAll('[data-personal]').forEach(b => b.onclick = () => OB.openPersonal(Number(b.dataset.personal)));
    body.querySelectorAll('[data-edit-user]').forEach(b => b.onclick = () => openUserEditor(Number(b.dataset.editUser), root));
    body.querySelectorAll('[data-impersonate]').forEach(b => b.onclick = async () => {
      const u = OB.user(Number(b.dataset.impersonate));
      const ok = await OB.confirm({ title: 'Войти как пользователь?', html: `Вы получите интерфейс и права <b>${OB.esc(u.display_name)}</b> (@${OB.esc(u.username)}). Вернуться в администратора можно будет по кнопке в верхней плашке.`, confirmText: 'Войти как пользователь', danger: false });
      if (!ok) return;
      try {
        const res = await OB.api('POST', '/api/admin/impersonate', { user_id: u.id });
        try { sessionStorage.setItem('orbita_admin_token', OB.token); sessionStorage.setItem('orbita_admin_name', OB.me().display_name); } catch { /* ignore */ }
        OB.setToken(res.token);
        location.hash = '#/dashboard'; location.reload();
      } catch (e) { OB.error(e); }
    });
  }

  function renderGroups(root, body) {
    const groups = OB.state.user_groups;
    body.innerHTML = `<div class="row between mb-12 wrap"><div><div class="section-title">Группы пользователей</div><div class="muted small mt-4">Группу добавляют в проект целиком, и все её участники получают роль группы. Если у человека несколько ролей, действует самая сильная.</div></div><button class="btn btn-primary" data-add-group>${OB.icon('plus', 15)} Новая группа</button></div>
      ${groups.length ? `<div class="card card-pad">${groups.map(g => { const people = OB.groupUserIds(g.id).map(OB.user).filter(Boolean), n = OB.state.project_groups.filter(p => p.group_id === g.id).length; return `<div class="member-row"><span class="dot-lg" style="background:${OB.esc(g.color)}"></span><div class="grow"><div class="strong">${OB.esc(g.name)}</div><div class="muted small">${OB.projectRoleLabel(g.role)} · ${people.length} чел. · ${n} ${OB.plural(n, 'проект', 'проекта', 'проектов')}${g.description ? ' · ' + OB.esc(g.description) : ''}</div></div><span class="avatar-stack">${people.slice(0, 5).map(u => OB.avatar(u, 'sm')).join('')}</span><button class="btn btn-sm" data-edit-group="${g.id}">${OB.icon('edit', 13)} Изменить</button></div>`; }).join('')}</div>` : OB.emptyState('users', 'Групп пока нет', 'Создайте группу, добавьте в неё сотрудников и подключите к проектам.')}`;
    body.querySelector('[data-add-group]').onclick = () => openGroupEditor(null, root);
    body.querySelectorAll('[data-edit-group]').forEach(b => b.onclick = () => openGroupEditor(OB.group(b.dataset.editGroup), root));
  }

  function openGroupEditor(g, root) {
    OB.openModal({
      title: g ? 'Изменить группу' : 'Новая группа', size: 'lg',
      body: `<div class="form-grid"><div class="field"><label>Название <span class="req">*</span></label><input class="input" data-g-name maxlength="120" value="${OB.esc(g ? g.name : '')}" placeholder="Например, Бухгалтерия"></div>
        <div class="field"><label>Роль участников в проектах</label><select class="select" data-g-role>${OB.optionsHTML(OB.PROJECT_ROLES, g ? g.role : 'member')}</select></div>
        <div class="field span-2"><label>Описание</label><input class="input" data-g-desc maxlength="1000" value="${OB.esc(g ? g.description : '')}"></div>
        <div class="field span-2"><label>Участники</label>${OB.pickerHTML('group-members', OB.userItems(OB.state.users.filter(u => u.active || (g && OB.groupUserIds(g.id).includes(u.id)))), g ? OB.groupUserIds(g.id) : [], { empty: 'Никто не выбран' })}</div>
        <div class="field span-2"><label>Цвет</label>${OB.paletteHTML('group-color', g ? g.color : '#6366f1')}</div></div>
        <div class="modal-foot modal-foot-inline">${g ? `<button class="btn btn-danger-soft left" data-g-delete>${OB.icon('trash', 14)} Удалить группу</button>` : ''}<button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-g-save>${OB.icon('save', 15)} Сохранить</button></div>`,
      onMount(el, close) {
        const done = async (text) => { await OB.refresh(); close(); OB.success(text); render(root); };
        el.querySelector('[data-g-save]').onclick = async () => {
          const body = { name: el.querySelector('[data-g-name]').value.trim(), description: el.querySelector('[data-g-desc]').value, role: el.querySelector('[data-g-role]').value, color: OB.readPalette(el, 'group-color'), member_ids: OB.readPicker(el, 'group-members') };
          if (!body.name) { OB.toast('Укажите название группы', 'error'); return; }
          try { if (g) await OB.api('PATCH', '/api/groups/' + g.id, body); else await OB.api('POST', '/api/groups', body); await done(g ? 'Группа обновлена' : 'Группа создана'); } catch (e) { OB.error(e); }
        };
        el.querySelector('[data-g-delete]')?.addEventListener('click', async () => {
          if (!await OB.confirm({ title: 'Удалить группу?', html: `Участники группы <b>${OB.esc(g.name)}</b> потеряют доступ к проектам, задачам и заметкам, открытым для неё. Учётные записи останутся.`, confirmText: 'Удалить группу' })) return;
          try { await OB.api('DELETE', '/api/groups/' + g.id); await done('Группа удалена'); } catch (e) { OB.error(e); }
        });
      },
    });
  }

  function openUserEditor(userId, root) {
    const u = userId ? OB.user(userId) : null;
    const ref = OB.openModal({
      title: u ? 'Изменить пользователя' : 'Новый пользователь', size: 'lg', sub: u ? `@${u.username}` : 'Пользователь сможет входить на локальный сервер со своих устройств',
      body: `<div class="form-grid">
        <div class="field"><label>Логин <span class="req">*</span></label><input class="input" data-u-username value="${OB.esc(u ? u.username : '')}" placeholder="ivanov" maxlength="40" ${u ? '' : 'autocomplete="off"'}><span class="hint">Латинские буквы, цифры, точка, дефис, подчёркивание.</span></div>
        ${OB.nameFieldsHTML(u)}
        <div class="field"><label>Роль</label><select class="select" data-u-role>${OB.optionsHTML([{ value: 'reader', label: 'Читатель — только просмотр там, куда добавлен' }, { value: 'member', label: 'Сотрудник — задачи в своих проектах' }, { value: 'manager', label: 'Руководитель — создаёт проекты и управляет ими' }, { value: 'admin', label: 'Администратор — режим бога' }], u ? u.role : 'member')}</select></div>
        <div class="field"><label>Email (необязательно)</label><input class="input" type="email" data-u-email value="${OB.esc(u ? u.email : '')}" placeholder="name@company.local"></div>
        <div class="field"><label>${u ? 'Новый пароль (оставьте пустым, чтобы не менять)' : 'Пароль'} ${u ? '' : '<span class="req">*</span>'}</label><input class="input" type="password" data-u-password autocomplete="new-password" placeholder="Не менее 8 символов"><span class="hint">${u ? 'После сброса пароля все сеансы пользователя будут завершены.' : 'Минимум 8 символов. Пароль хранится только в виде scrypt-хэша.'}</span></div>
        <div class="field"><label>Цвет значка</label>${OB.paletteHTML('user-color', u ? u.color : '#6366f1')}</div>
        <div class="field"><label>Изображение вместо инициалов</label>${OB.avatarFieldHTML(u ? u.avatar : '')}</div>
        <div class="field"><label>Доступ</label><label class="checkbox" style="height:38px"><input type="checkbox" data-u-active ${!u || u.active ? 'checked' : ''} ${u && u.id === OB.me().id ? 'disabled' : ''}><span>Учётная запись активна</span></label><label class="checkbox"><input type="checkbox" data-u-personal ${u && u.personal_viewer ? 'checked' : ''}><span>Может просматривать личные данные всех сотрудников</span></label></div>
        ${u && u.totp_enabled ? `<div class="field span-2"><label>Двухфакторная защита</label><div class="row wrap"><span class="badge badge-teal">Включена</span><button type="button" class="btn btn-sm" data-u-totp>Выключить</button><span class="hint">Например, если потеряны телефон и коды восстановления.</span></div></div>` : ''}</div>
        <div class="modal-foot" style="padding:16px 0 0;margin-top:16px;border-top:1px solid var(--line)">${u && u.id !== OB.me().id ? `<button class="btn btn-danger-soft left" data-u-delete>${OB.icon('trash', 14)} Удалить пользователя</button>` : ''}<button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-u-save>${OB.icon('save', 15)} Сохранить</button></div>`,
      onMount(el, close) {
        OB.bindAvatarField(el); OB.bindNames(el);
        el.querySelector('[data-u-save]').onclick = async () => {
          const username = el.querySelector('[data-u-username]').value.trim().toLowerCase(); const names = OB.readNames(el); const password = el.querySelector('[data-u-password]').value;
          if (!names.display_name && !names.first_name && !names.last_name) { OB.toast('Укажите имя и фамилию или отображаемое имя', 'error'); return; }
          const body = { username, ...names, role: el.querySelector('[data-u-role]').value, email: el.querySelector('[data-u-email]').value.trim(), color: OB.readPalette(el, 'user-color'), avatar: OB.readAvatar(el), personal_viewer: el.querySelector('[data-u-personal]').checked, active: el.querySelector('[data-u-active]').checked };
          if (password) body.password = password;
          try { if (u) await OB.api('PATCH', '/api/users/' + u.id, body); else await OB.api('POST', '/api/users', body); await OB.refresh(); close(); OB.success(u ? 'Пользователь обновлён' : 'Пользователь создан'); render(root); } catch (e) { OB.error(e); }
        };
        el.querySelector('[data-u-totp]')?.addEventListener('click', () => { close(); OB.openTotpDisable(u, () => render(root)); });
        el.querySelector('[data-u-delete]')?.addEventListener('click', async () => {
          const ok = await OB.confirm({ title: 'Удалить пользователя?', html: `Учётная запись <b>${OB.esc(u.display_name)}</b> будет удалена. Его личные заметки и события также удалятся, а задачи останутся с пустым исполнителем. Для временной блокировки лучше снимите галочку «Активна».`, confirmText: 'Удалить пользователя' }); if (!ok) return;
          try { await OB.api('DELETE', '/api/users/' + u.id); await OB.refresh(); close(); OB.success('Пользователь удалён'); render(root); } catch (e) { OB.error(e); }
        });
      },
    });
    void ref;
  }

  const PAGE = 200, RETENTION = [[0, 'Хранить всё'], [90, '3 месяца'], [180, '6 месяцев'], [365, '1 год'], [730, '2 года'], [1095, '3 года']];
  function auditQuery(limit, before) {
    const f = state.filters, p = new URLSearchParams({ limit });
    if (before) p.set('before', before);
    for (const k of ['q', 'user', 'action']) if (f[k]) p.set(k, f[k]);
    if (f.impersonated) p.set('impersonated', '1');
    // Даты в фильтре местные, «по» включает весь день.
    if (f.from) p.set('from', OB.parseDate(f.from).toISOString());
    if (f.to) p.set('to', OB.addDays(f.to, 1).toISOString());
    return '/api/admin/audit?' + p;
  }
  let auditSeq = 0;
  async function loadAudit(root, append = false) {
    const seq = ++auditSeq; const prev = append && state.audit ? state.audit.entries : [];
    try {
      const r = await OB.api('GET', auditQuery(PAGE, prev.length ? prev[prev.length - 1].id : null));
      if (seq !== auditSeq) return;
      state.audit = { ...r, entries: prev.concat(r.entries) };
      const body = root.querySelector('[data-admin-body]'); if (body && state.tab === 'audit') renderAudit(root, body);
    } catch (e) { OB.error(e); }
  }
  function actorText(e) { return { user: e.user_name || 'Система', admin: e.acting_admin_name || '' }; }

  async function exportAudit() {
    const cell = (v) => { let s = String(v === null || v === undefined ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
    const rows = [['Дата и время', 'Пользователь', 'Администратор (от имени пользователя)', 'Действие', 'Объект', 'Номер', 'Подробности']];
    let before = null;
    for (;;) {
      const r = await OB.api('GET', auditQuery(1000, before));
      for (const e of r.entries) { const a = actorText(e); rows.push([OB.toDateStr(e.created_at) + ' ' + new Date(e.created_at).toTimeString().slice(0, 8), a.user, a.admin, ACTION_LABELS[e.action] || e.action, e.entity, e.entity_id, e.details]); }
      if (!r.hasMore) break;
      before = r.entries[r.entries.length - 1].id;
    }
    // BOM и точка с запятой нужны, чтобы Excel с русскими настройками открыл файл без импорта.
    OB.download(`orbita-audit-${OB.today()}.csv`, '\ufeff' + rows.map(x => x.map(cell).join(';')).join('\r\n'), 'text/csv');
    OB.success(`Выгружено записей: ${rows.length - 1}`);
  }

  async function showDeletedTask(id) {
    const t = await OB.api('GET', '/api/admin/deleted-tasks/' + id);
    const value = (v) => OB.esc(v === null || v === '' ? 'пусто' : v);
    const items = t.history.map(h => {
      const text = h.field === 'created' ? 'создал(а) задачу' : h.field === 'comment' ? `оставил(а) комментарий: «${OB.esc(h.new_value)}»` : h.field === 'comment_deleted' ? 'удалил(а) комментарий'
        : `${OB.esc(OB.labelsForHistory(h.field, null, null) || h.field)}: <b>${value(h.old_value)}</b> → <b>${value(h.new_value)}</b>`;
      return `<div class="history-item"><div class="grow"><div class="txt">${OB.actorHTML(h.user_name, h.acting_admin_name)} ${text}</div><div class="when">${OB.fmtDateTime(h.created_at)}</div></div></div>`;
    }).join('');
    OB.openModal({ title: `${t.key} · ${t.title}`, sub: 'Удалена ' + OB.fmtDateTime(t.deleted_at), body: `<div data-role="deleted-history">${items || 'История пуста.'}</div>` });
  }
  async function showDeletedProject(id, title) {
    const { tasks } = await OB.api('GET', '/api/admin/deleted-tasks?project_id=' + id);
    OB.openModal({
      title: 'Задачи удалённого проекта', sub: title,
      body: tasks.length ? tasks.map(t => `<div style="padding:4px 0"><button class="link-btn" data-deleted-task="${t.task_id}">${OB.esc(t.key)}</button> ${OB.esc(t.title)}</div>`).join('') : 'Сохранённых задач нет.',
      onMount(el) { el.querySelectorAll('[data-deleted-task]').forEach(b => b.onclick = () => showDeletedTask(b.dataset.deletedTask).catch(OB.error)); },
    });
  }

  function renderAudit(root, body) {
    if (state.audit === null) {
      body.innerHTML = `<div class="card card-pad"><div class="empty-state" style="padding:26px"><p>Загружаем журнал действий…</p></div></div>`;
      loadAudit(root); return;
    }
    const { entries, hasMore, retentionDays } = state.audit; const f = state.filters;
    const opt = (v, label, cur) => `<option value="${OB.esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${OB.esc(label)}</option>`;
    const row = (e) => {
      const link = e.action === 'task_delete' ? `<button class="link-btn" data-deleted-task="${OB.esc(e.entity_id)}">История задачи</button>` : e.action === 'project_delete' ? `<button class="link-btn" data-deleted-project="${OB.esc(e.entity_id)}" data-title="${OB.esc(e.details)}">Удалённые задачи</button>` : '';
      return `<div class="audit-row"><div class="time">${OB.fmtDateTime(e.created_at)}</div><div class="who" style="font-weight:400">${OB.actorHTML(e.user_name, e.acting_admin_name)}</div><div class="action-cell"><span class="audit-badge">${OB.esc(ACTION_LABELS[e.action] || e.action)}</span> ${link}<div class="details">${e.entity ? OB.esc(e.entity) + (e.entity_id ? ' #' + OB.esc(e.entity_id) : '') : ''}${e.details ? ' · ' + OB.esc(e.details) : ''}</div></div></div>`;
    };
    body.innerHTML = `<div class="row between mb-12 wrap"><div><div class="section-title">Журнал действий</div><div class="muted small mt-4">Показано записей: ${entries.length}${hasMore ? ', есть более ранние' : ''}. Время указано местное.</div></div>
        <div class="row wrap"><label class="muted small">Срок хранения <select class="select" data-audit-retention style="width:auto">${RETENTION.map(([v, l]) => opt(v, l, retentionDays)).join('')}</select></label><button class="btn btn-sm" data-audit-export>${OB.icon('download', 14)} Выгрузить CSV</button><button class="btn btn-sm" data-audit-reload>${OB.icon('sync', 14)} Обновить журнал</button></div></div>
      <div class="card card-pad mb-12"><div class="row wrap">
        <input class="input" data-af="q" placeholder="Поиск по подробностям и именам" value="${OB.esc(f.q)}" style="flex:1 1 200px">
        <select class="select" data-af="user" style="width:auto"><option value="">Все пользователи</option>${OB.state.users.map(u => opt(u.id, u.display_name, f.user)).join('')}</select>
        <select class="select" data-af="action" style="width:auto"><option value="">Все действия</option>${Object.entries(ACTION_LABELS).map(([k, l]) => opt(k, l, f.action)).join('')}</select>
        <label class="muted small">с <input class="input" type="date" data-af="from" value="${OB.esc(f.from)}" style="width:auto"></label><label class="muted small">по <input class="input" type="date" data-af="to" value="${OB.esc(f.to)}" style="width:auto"></label>
        <label class="small"><input type="checkbox" data-af="impersonated" ${f.impersonated ? 'checked' : ''}> Только «от имени»</label></div></div>
      <div class="card" style="overflow:hidden">${entries.length ? entries.map(row).join('') : `<div class="empty-state"><p>Записей нет.</p></div>`}</div>
      ${hasMore ? `<div class="row mt-12" style="justify-content:center"><button class="btn" data-audit-more>Показать ещё</button></div>` : ''}`;

    body.querySelectorAll('[data-af]').forEach(inp => { inp.onchange = () => { f[inp.dataset.af] = inp.type === 'checkbox' ? inp.checked : inp.value; loadAudit(root); }; });
    body.querySelector('[data-audit-reload]').onclick = () => loadAudit(root);
    body.querySelector('[data-audit-more]')?.addEventListener('click', () => loadAudit(root, true));
    body.querySelector('[data-audit-export]').onclick = (ev) => { const b = ev.currentTarget; b.disabled = true; exportAudit().catch(OB.error).finally(() => { b.disabled = false; }); };
    body.querySelectorAll('[data-deleted-task]').forEach(b => b.onclick = () => showDeletedTask(b.dataset.deletedTask).catch(OB.error));
    body.querySelectorAll('[data-deleted-project]').forEach(b => b.onclick = () => showDeletedProject(b.dataset.deletedProject, b.dataset.title).catch(OB.error));
    body.querySelector('[data-audit-retention]').onchange = async (ev) => {
      const days = Number(ev.target.value);
      if (days && !await OB.confirm({ title: 'Ограничить срок хранения?', html: `Записи журнала и история удалённых задач старше <b>${days} дн.</b> будут удалены сейчас и дальше будут удаляться автоматически. Вернуть их нельзя, поэтому при необходимости сначала выгрузите CSV.`, confirmText: 'Удалять старые записи' })) { ev.target.value = String(retentionDays); return; }
      try { const r = await OB.api('PUT', '/api/admin/audit-retention', { days }); OB.success(`Срок хранения изменён. Удалено записей: ${r.deleted}`); } catch (e) { OB.error(e); }
      loadAudit(root);
    };
  }

  function renderSystem(root, body) {
    if (state.system === null) {
      body.innerHTML = `<div class="card card-pad"><div class="empty-state" style="padding:26px"><p>Получаем сведения о сервере…</p></div></div>`;
      Promise.all([OB.api('GET', '/api/admin/system'), OB.api('GET', '/api/admin/session-guard'), OB.api('GET', '/api/admin/tls'), OB.api('GET', '/api/admin/2fa')]).then(([r, guard, tls, totp]) => { state.system = { ...r, guard, tls, totp }; if (state.tab === 'system') renderSystem(root, root.querySelector('[data-admin-body]')); }).catch(e => { OB.error(e); });
      return;
    }
    const s = state.system; const mb = (s.dbSize / 1024 / 1024).toFixed(2);
    const g = s.guard, t = s.tls, day = (d) => OB.fmtDate(d.slice(0, 10), { year: true }), address = `${s.scheme}://${(s.interfaces || [])[0]?.address || 'IP-сервера'}:${s.port}`;
    const tlsCard = `<div class="card card-pad" data-tls-card><div class="section-title mb-8">${OB.icon('lock', 16)} Защищённое соединение (HTTPS)</div>
      ${t.mode === 'off' ? '<div class="alert alert-warn">' + OB.icon('alert', 15) + '<div>Шифрование выключено параметром запуска: пароли и данные идут по сети открытым текстом.</div></div>' : `
      <div class="kv"><span class="k">Сертификат</span><span class="v">${t.mode === 'files' ? 'из файлов администратора' : 'выпускает «Орбита»'}</span></div><div class="kv"><span class="k">Действует до</span><span class="v">${day(t.valid_to)}${t.mode === 'auto' ? ', обновляется сам' : ''}</span></div>
      <div class="kv"><span class="k">Для адресов</span><span class="v" data-tls-hosts style="max-width:330px;overflow-wrap:anywhere">${OB.esc(t.hosts.join(', '))}</span></div>
      ${t.mode === 'auto' ? `<div class="kv"><span class="k">Корневой сертификат до</span><span class="v">${day(t.root_valid_to)}</span></div><div class="kv"><span class="k">Отпечаток SHA-256</span><span class="v" style="max-width:330px;overflow-wrap:anywhere"><code style="font-size:10px">${OB.esc(t.fingerprint)}</code></span></div>
      <div class="field mt-12"><label>Другие имена сервера, через запятую</label><div class="row gap-8"><input class="input" data-tls-extra value="${OB.esc(t.extra)}" placeholder="orbita.zavod.local"><button class="btn btn-sm" data-tls-save>Сохранить</button></div><span class="hint">Если сотрудники открывают «Орбиту» по имени, которого нет в списке выше.</span></div>
      <a class="btn btn-sm mt-12" href="/ca.crt" download="orbita-ca.crt" data-tls-ca>${OB.icon('download', 14)} Скачать корневой сертификат</a>
      <details class="mt-12 small"><summary>Как убрать предупреждение браузера</summary><ol class="steps"><li>На компьютере сотрудника откройте <b>${OB.esc(address)}/ca.crt</b> и запустите скачанный файл.</li><li>«Установить сертификат» → «Текущий пользователь» → «Поместить все сертификаты в следующее хранилище» → «Доверенные корневые центры сертификации».</li><li>Перезапустите браузер. Установить сертификат нужно один раз.</li></ol><p class="mt-8">В домене Windows сертификат раздаётся всем сразу групповой политикой: «Конфигурация компьютера → Политики → Конфигурация Windows → Параметры безопасности → Политики открытого ключа → Доверенные корневые центры сертификации».</p><p class="mt-8">На Android: «Настройки → Безопасность → Установить сертификат → Сертификат ЦС».</p></details>` : ''}`}</div>`;
    const ROLES = [['admin', 'администраторов'], ['manager', 'руководителей'], ['member', 'сотрудников'], ['reader', 'читателей']];
    const totpCard = `<div class="card card-pad" data-totp-card><div class="section-title mb-8">${OB.icon('shield', 16)} Двухфакторная защита</div><div class="kv"><span class="k">Включена у пользователей</span><span class="v">${s.totp.enabled}</span></div>
      <div class="muted small mt-8">Включить её себе может каждый: «Профиль» внизу меню слева. Выключает администратор: «Пользователи → Изменить».</div>
      <div class="field mt-12"><label>Обязательна для</label><div class="row gap-12 wrap">${ROLES.map(([k, l]) => `<label class="checkbox"><input type="checkbox" data-totp-role value="${k}" ${s.totp.required.includes(k) ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div><span class="hint">Пока такой пользователь не включит защиту, «Орбита» для него закрыта.</span></div><button class="btn btn-sm mt-8" data-totp-save>Сохранить</button></div>`;
    const wikiCard = `<div class="card card-pad" data-wiki-card><div class="section-title mb-8">${OB.icon('notes', 16)} Вики организации</div><div class="field"><label>Адрес Corp Wiki</label><div class="row gap-8"><input class="input" data-wiki-url value="${OB.esc(s.wikiUrl)}" placeholder="https://wiki.zavod.local"><button class="btn btn-sm" data-wiki-save>Сохранить</button></div><span class="hint">Статьи открываются в одном окне вики. Если каждая открывается в новом, вики изолирует свои окна: заголовок Cross-Origin-Opener-Policy на её сервере должен быть unsafe-none.</span></div>
      <div class="muted small mt-8">После этого в комментариях, обсуждениях и описаниях появится кнопка «Вики», ссылки на статьи будут заметны, а вместо адреса можно написать <b>вики:12</b>. Права на статьи проверяет сама вики.</div></div>`;
    body.innerHTML = `<div class="sys-grid">
      ${tlsCard}${totpCard}${wikiCard}
      <div class="card card-pad"><div class="section-title mb-8">${OB.icon('shield', 16)} Защита входа администратора</div>
        <div class="kv"><span class="k">Отключение RDP</span><span class="v" data-guard-state>${g.watching ? 'отслеживается' : g.supported ? 'не отслеживается: см. журнал сервера' : 'не отслеживается: сервер работает не на Windows'}</span></div>
        <div class="muted small mt-8">Если браузер открыт на компьютере с сервером и сеанс Windows отключили, завершили или к нему подключился кто-то другой, вход администратора и «режим бога» сразу прекращаются. Когда браузер открыт на другом компьютере, сервер этого не видит — там действует выход по бездействию.</div>
        <div class="field mt-12"><label>Выход по бездействию, минут (0 — не выходить)</label><div class="row gap-8"><input class="input" type="number" min="0" max="1440" data-guard-idle value="${g.idle_minutes}" style="width:110px"><button class="btn btn-sm" data-guard-save>Сохранить</button></div></div></div>
      <div class="card card-pad"><div class="section-title mb-8">${OB.icon('database', 16)} База данных</div><div class="kv"><span class="k">Файл базы</span><span class="v" style="max-width:330px">${OB.esc(s.dbFile)}</span></div><div class="kv"><span class="k">Размер</span><span class="v">${mb} МБ</span></div><div class="kv"><span class="k">Режим</span><span class="v">SQLite · WAL · локально</span></div><div class="kv"><span class="k">Записей задач</span><span class="v">${s.counts.tasks}</span></div><div class="kv"><span class="k">Пользователей</span><span class="v">${s.counts.users}</span></div><div class="row mt-12" style="flex-wrap:wrap"><button class="btn btn-primary btn-sm" data-backup>${OB.icon('download', 14)} Скачать резервную копию</button><button class="btn btn-sm" data-copy-path>${OB.icon('copy', 14)} Скопировать путь к БД</button></div></div>
      <div class="card card-pad"><div class="section-title mb-8">${OB.icon('sync', 16)} Сервер в локальной сети</div><div class="kv"><span class="k">Версия «Орбиты»</span><span class="v">${OB.esc(s.version)}</span></div><div class="kv"><span class="k">Адрес сервера</span><span class="v">${OB.esc(location.origin)}</span></div>${(s.interfaces || []).map(i => `<div class="kv"><span class="k">${OB.esc(i.name)}</span><span class="v"><code>${s.scheme}://${OB.esc(i.address)}:${s.port}</code></span></div>`).join('') || '<div class="kv"><span class="k">Сетевые интерфейсы</span><span class="v">не обнаружены</span></div>'}<div class="kv"><span class="k">Порт</span><span class="v">${s.port}</span></div><div class="kv"><span class="k">Время работы</span><span class="v">${Math.floor(s.uptimeSec / 60)} мин</span></div><div class="kv"><span class="k">Среда</span><span class="v">Node.js ${OB.esc(s.node)} · ${OB.esc(s.platform)}</span></div><div class="alert alert-info mt-12" style="font-size:11.5px">${OB.icon('info', 15)}<div>Передайте сотрудникам адрес вида <b>${OB.esc(address)}</b> — он работает только внутри локальной сети и не требует интернета.</div></div></div>
      <div class="card card-pad"><div class="section-title mb-8">${OB.icon('upload', 16)} Перенос базы на другой компьютер</div><ol style="margin:0;padding-left:19px;font-size:12.5px;color:var(--ink-2);line-height:1.8"><li>На новом ПК скопируйте папку «Орбита» и запустите ярлык один раз, затем закройте окно сервера.</li><li>Остановите сервер на старом ПК (закройте окно). Скопируйте файл <b>orbita.db</b> из папки <b>data</b> на новый ПК в ту же папку <b>data</b>, заменив файл. Туда же скопируйте папку <b>tls</b> (иначе сертификат придётся заново установить на компьютеры) и файл <b>secret.key</b>, если он есть (без него не сработают коды двухфакторной защиты).</li><li>Запустите сервер на новом ПК. Сообщите сотрудникам новый адрес в локальной сети; на Android откройте новый адрес в браузере.</li></ol><div class="alert alert-warn mt-12" style="font-size:11.5px">${OB.icon('alert', 15)}<div>Не копируйте файл базы во время активной записи. Для резервной копии «на лету» используйте кнопку скачивания — она безопасно снимает согласованный снимок SQLite.</div></div></div>
      <div class="card card-pad"><div class="section-title mb-8">${OB.icon('history', 16)} Журнал сервера</div><div class="kv"><span class="k">Файл</span><span class="v" style="max-width:330px">${OB.esc(s.logFile)}</span></div><div class="kv"><span class="k">Размер</span><span class="v">${Math.max(1, Math.round(s.logSize / 1024))} КБ</span></div><div class="muted small mt-8">Запуски, остановки и ошибки сервера, а также ошибки интерфейса у сотрудников. Если программа показала «Код для администратора», найдите его в этом файле.</div><button class="btn btn-sm mt-12" data-server-log>${OB.icon('download', 14)} Скачать журнал</button></div>
      <div class="card card-pad"><div class="section-title mb-8">${OB.icon('usb', 16)} История USB-синхронизаций</div>${(s.usbCursors || []).length ? `<div class="table-scroll"><table class="data-table"><thead><tr><th>Пользователь</th><th>Устройство</th><th>Курсор</th><th>Когда</th></tr></thead><tbody>${s.usbCursors.map(c => `<tr><td>@${OB.esc(c.username)}</td><td>${OB.esc(c.device_id)}</td><td>${c.cursor}</td><td class="small muted">${OB.fmtDateTime(c.last_sync_at)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="empty-state" style="padding:24px 8px"><p>Обменов по USB ещё не было. Откройте раздел «USB-синхронизация» в меню слева.</p></div>`}</div>
    </div>`;
    const save = (sel, path, make, text) => body.querySelector(sel)?.addEventListener('click', async () => { try { await OB.api('PUT', path, make()); await OB.refresh(); OB.success(text); } catch (e) { OB.error(e); } state.system = null; renderSystem(root, body); });
    save('[data-tls-save]', '/api/admin/tls', () => ({ extra: body.querySelector('[data-tls-extra]').value }), 'Сертификат обновлён');
    save('[data-totp-save]', '/api/admin/2fa', () => ({ required: [...body.querySelectorAll('[data-totp-role]:checked')].map(i => i.value) }), 'Требование сохранено');
    save('[data-wiki-save]', '/api/admin/wiki', () => ({ url: body.querySelector('[data-wiki-url]').value }), 'Адрес вики сохранён');
    body.querySelector('[data-guard-save]').onclick = async () => { try { await OB.api('POST', '/api/admin/session-guard', { idle_minutes: Number(body.querySelector('[data-guard-idle]').value) }); await OB.refresh(); state.system = null; renderSystem(root, body); OB.success('Настройка сохранена'); } catch (e) { OB.error(e); } };
    body.querySelector('[data-backup]').onclick = () => downloadFrom('/api/admin/backup', `orbita-backup-${OB.today()}.db`, 'Резервная копия базы сохранена');
    body.querySelector('[data-server-log]').onclick = () => downloadFrom('/api/admin/server-log', `orbita-server-${OB.today()}.log`, 'Журнал сервера сохранён');
    body.querySelector('[data-copy-path]').onclick = () => OB.copy(s.dbFile);
  }

  async function downloadFrom(url, fallbackName, done) {
    try {
      const res = await fetch(url, { headers: { Authorization: 'Bearer ' + OB.token, 'X-Device-Id': OB.deviceId } });
      if (!res.ok) { let msg = 'Не удалось скачать файл'; try { msg = (await res.json()).error || msg; } catch { /* ignore */ } throw new Error(msg); }
      const blob = await res.blob(); const m = (res.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/);
      OB.download(m ? m[1] : fallbackName, blob, 'application/octet-stream'); OB.success(done);
    } catch (e) { OB.error(e); }
  }

  OB.views.admin = { render };
})();
