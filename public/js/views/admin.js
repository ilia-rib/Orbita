(function () {
  'use strict';
  const OB = window.Orbita;
  const state = { tab: 'users', audit: null, system: null };

  const ACTION_LABELS = {
    setup: 'Первичная настройка', login: 'Вход в систему', login_failed: 'Неудачная попытка входа', password_change: 'Смена пароля',
    user_create: 'Создание пользователя', user_update: 'Изменение пользователя', user_delete: 'Удаление пользователя', impersonate_start: 'Режим бога',
    department_create: 'Создание отдела', department_update: 'Изменение отдела', department_delete: 'Удаление отдела', department_member_add: 'В отдел добавлен сотрудник', department_member_remove: 'Из отдела исключён сотрудник',
    project_create: 'Создание проекта', project_update: 'Изменение проекта', project_delete: 'Удаление проекта', project_member_add: 'Участник проекта', project_member_remove: 'Исключён из проекта',
    task_create: 'Создание задачи', task_delete: 'Удаление задачи', status_create: 'Новый статус', status_update: 'Изменение статуса', status_delete: 'Удаление статуса',
    field_create: 'Новое поле', field_update: 'Изменение поля', field_delete: 'Удаление поля', board_create: 'Новая доска', dashboard_create: 'Новая панель',
    backup_download: 'Резервная копия', usb_export: 'USB: экспорт', usb_import: 'USB: импорт',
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
      <div class="admin-tabs"><button class="admin-tab ${state.tab === 'users' ? 'active' : ''}" data-admin-tab="users">${OB.icon('users', 15)} Пользователи</button><button class="admin-tab ${state.tab === 'audit' ? 'active' : ''}" data-admin-tab="audit">${OB.icon('history', 15)} Журнал действий</button><button class="admin-tab ${state.tab === 'system' ? 'active' : ''}" data-admin-tab="system">${OB.icon('database', 15)} Система и резервные копии</button></div>
      <div data-admin-body></div>`;

    root.querySelectorAll('[data-admin-tab]').forEach(b => b.onclick = () => { state.tab = b.dataset.adminTab; render(root); });
    root.querySelector('[data-admin-refresh]').onclick = async () => { try { await OB.refresh(); state.system = null; state.audit = null; render(root); OB.toast('Данные обновлены'); } catch (e) { OB.error(e); } };
    root.querySelector('[data-admin-open-tasks]').onclick = () => { const tf = OB.views.tasks && OB.views.tasks.filters; if (tf) Object.assign(tf, { project: '', view: 'all', status: '', assignee: '', priority: '', search: '' }); location.hash = '#/tasks'; };
    root.querySelector('[data-admin-open-projects]').onclick = () => { location.hash = '#/projects'; };
    const body = root.querySelector('[data-admin-body]');
    if (state.tab === 'users') renderUsers(root, body);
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
        <td><span class="badge ${u.active ? 'badge-success' : 'badge-neutral'}"><span class="dot"></span>${u.active ? 'Активен' : 'Отключён'}</span></td>
        <td class="muted small nowrap">${u.created_at ? OB.fmtDate(u.created_at.slice(0, 10), { year: true }) : '—'}</td>
        <td><div class="row gap-4" style="justify-content:flex-end"><button class="btn btn-sm" data-edit-user="${u.id}">${OB.icon('edit', 13)} Изменить</button>${u.active && u.id !== OB.me().id ? `<button class="btn btn-sm btn-soft" data-impersonate="${u.id}" title="Войти от имени пользователя (режим бога)">${OB.icon('user', 13)} Войти как</button>` : ''}</div></td>
      </tr>`).join('')}</tbody></table></div></div>
      <div class="alert alert-info mt-16">${OB.icon('info', 17)}<div><b>«Войти как»</b> — администратор получает сеанс выбранного пользователя и видит интерфейс его глазами для диагностики прав и настроек. Вверху появится фиолетовая плашка режима бога с кнопкой возврата. Действия в этом режиме выполняются от имени пользователя, а сам факт входа записывается в журнал.</div></div>`;
    body.querySelector('[data-add-user]').onclick = () => openUserEditor(null, root);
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

  function openUserEditor(userId, root) {
    const u = userId ? OB.user(userId) : null;
    const ref = OB.openModal({
      title: u ? 'Изменить пользователя' : 'Новый пользователь', size: 'lg', sub: u ? `@${u.username}` : 'Пользователь сможет входить на локальный сервер со своих устройств',
      body: `<div class="form-grid">
        <div class="field"><label>Логин <span class="req">*</span></label><input class="input" data-u-username value="${OB.esc(u ? u.username : '')}" placeholder="ivanov" maxlength="40" ${u ? '' : 'autocomplete="off"'}><span class="hint">Латинские буквы, цифры, точка, дефис, подчёркивание.</span></div>
        <div class="field"><label>Отображаемое имя <span class="req">*</span></label><input class="input" data-u-name value="${OB.esc(u ? u.display_name : '')}" placeholder="Иван Иванов" maxlength="80"></div>
        <div class="field"><label>Роль</label><select class="select" data-u-role>${OB.optionsHTML([{ value: 'member', label: 'Сотрудник — задачи в своих проектах' }, { value: 'manager', label: 'Руководитель — создаёт проекты и управляет ими' }, { value: 'admin', label: 'Администратор — режим бога' }], u ? u.role : 'member')}</select></div>
        <div class="field"><label>Email (необязательно)</label><input class="input" type="email" data-u-email value="${OB.esc(u ? u.email : '')}" placeholder="name@company.local"></div>
        <div class="field"><label>${u ? 'Новый пароль (оставьте пустым, чтобы не менять)' : 'Пароль'} ${u ? '' : '<span class="req">*</span>'}</label><input class="input" type="password" data-u-password autocomplete="new-password" placeholder="Не менее 8 символов"><span class="hint">${u ? 'После сброса пароля все сеансы пользователя будут завершены.' : 'Минимум 8 символов. Пароль хранится только в виде scrypt-хэша.'}</span></div>
        <div class="field"><label>Цвет аватара</label><input type="color" class="input" data-u-color value="${OB.esc(u ? u.color : '#6366f1')}" style="padding:3px;height:38px"></div>
        <div class="field"><label>Доступ</label><label class="checkbox" style="height:38px"><input type="checkbox" data-u-active ${!u || u.active ? 'checked' : ''} ${u && u.id === OB.me().id ? 'disabled' : ''}><span>Учётная запись активна</span></label></div>
        </div>
        <div class="modal-foot" style="padding:16px 0 0;margin-top:16px;border-top:1px solid var(--line)">${u && u.id !== OB.me().id ? `<button class="btn btn-danger-soft left" data-u-delete>${OB.icon('trash', 14)} Удалить пользователя</button>` : ''}<button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-u-save>${OB.icon('save', 15)} Сохранить</button></div>`,
      onMount(el, close) {
        el.querySelector('[data-u-save]').onclick = async () => {
          const username = el.querySelector('[data-u-username]').value.trim().toLowerCase(); const display_name = el.querySelector('[data-u-name]').value.trim(); const password = el.querySelector('[data-u-password]').value;
          if (!display_name) { OB.toast('Укажите отображаемое имя', 'error'); return; }
          const body = { username, display_name, role: el.querySelector('[data-u-role]').value, email: el.querySelector('[data-u-email]').value.trim(), color: el.querySelector('[data-u-color]').value, active: el.querySelector('[data-u-active]').checked };
          if (password) body.password = password;
          try { if (u) await OB.api('PATCH', '/api/users/' + u.id, body); else await OB.api('POST', '/api/users', body); await OB.refresh(); close(); OB.success(u ? 'Пользователь обновлён' : 'Пользователь создан'); render(root); } catch (e) { OB.error(e); }
        };
        el.querySelector('[data-u-delete]')?.addEventListener('click', async () => {
          const ok = await OB.confirm({ title: 'Удалить пользователя?', html: `Учётная запись <b>${OB.esc(u.display_name)}</b> будет удалена. Его личные заметки и события также удалятся, а задачи останутся с пустым исполнителем. Для временной блокировки лучше снимите галочку «Активна».`, confirmText: 'Удалить пользователя' }); if (!ok) return;
          try { await OB.api('DELETE', '/api/users/' + u.id); await OB.refresh(); close(); OB.success('Пользователь удалён'); render(root); } catch (e) { OB.error(e); }
        });
      },
    });
    void ref;
  }

  function renderAudit(root, body) {
    if (state.audit === null) {
      body.innerHTML = `<div class="card card-pad"><div class="empty-state" style="padding:26px"><p>Загружаем журнал действий…</p></div></div>`;
      OB.api('GET', '/api/admin/audit?limit=400').then(r => { state.audit = r.entries; if (state.tab === 'audit') renderAudit(root, root.querySelector('[data-admin-body]')); }).catch(e => { OB.error(e); });
      return;
    }
    const entries = state.audit;
    body.innerHTML = `<div class="row between mb-12"><div><div class="section-title">Журнал действий</div><div class="muted small mt-4">Последние ${entries.length} записей. Время указано локальное. Входы, изменения данных администраторами и действия пользователей сохраняются в базе.</div></div><button class="btn btn-sm" data-audit-reload>${OB.icon('sync', 14)} Обновить журнал</button></div>
      <div class="card" style="overflow:hidden">${entries.length ? entries.map(e => `<div class="audit-row"><div class="time">${OB.fmtDateTime(e.created_at)}</div><div class="who">${OB.esc(e.display_name || e.username || 'Система')}</div><div class="action-cell"><span class="audit-badge">${OB.esc(ACTION_LABELS[e.action] || e.action)}</span><div class="details">${e.entity ? OB.esc(e.entity) + (e.entity_id ? ' #' + OB.esc(e.entity_id) : '') : ''}${e.details ? ' · ' + OB.esc(e.details) : ''}</div></div></div>`).join('') : `<div class="empty-state"><p>Журнал пока пуст.</p></div>`}</div>`;
    body.querySelector('[data-audit-reload]').onclick = async () => { try { const r = await OB.api('GET', '/api/admin/audit?limit=400'); state.audit = r.entries; renderAudit(root, body); } catch (e) { OB.error(e); } };
  }

  function renderSystem(root, body) {
    if (state.system === null) {
      body.innerHTML = `<div class="card card-pad"><div class="empty-state" style="padding:26px"><p>Получаем сведения о сервере…</p></div></div>`;
      OB.api('GET', '/api/admin/system').then(r => { state.system = r; if (state.tab === 'system') renderSystem(root, root.querySelector('[data-admin-body]')); }).catch(e => { OB.error(e); });
      return;
    }
    const s = state.system; const mb = (s.dbSize / 1024 / 1024).toFixed(2);
    body.innerHTML = `<div class="sys-grid">
      <div class="card card-pad"><div class="section-title mb-8">${OB.icon('database', 16)} База данных</div><div class="kv"><span class="k">Файл базы</span><span class="v" style="max-width:330px">${OB.esc(s.dbFile)}</span></div><div class="kv"><span class="k">Размер</span><span class="v">${mb} МБ</span></div><div class="kv"><span class="k">Режим</span><span class="v">SQLite · WAL · локально</span></div><div class="kv"><span class="k">Записей задач</span><span class="v">${s.counts.tasks}</span></div><div class="kv"><span class="k">Пользователей</span><span class="v">${s.counts.users}</span></div><div class="row mt-12" style="flex-wrap:wrap"><button class="btn btn-primary btn-sm" data-backup>${OB.icon('download', 14)} Скачать резервную копию</button><button class="btn btn-sm" data-copy-path>${OB.icon('copy', 14)} Скопировать путь к БД</button></div></div>
      <div class="card card-pad"><div class="section-title mb-8">${OB.icon('sync', 16)} Сервер в локальной сети</div><div class="kv"><span class="k">Версия «Орбиты»</span><span class="v">${OB.esc(s.version)}</span></div><div class="kv"><span class="k">Адрес сервера</span><span class="v">${OB.esc(location.origin)}</span></div>${(s.interfaces || []).map(i => `<div class="kv"><span class="k">${OB.esc(i.name)}</span><span class="v"><code>http://${OB.esc(i.address)}:${s.port}</code></span></div>`).join('') || '<div class="kv"><span class="k">Сетевые интерфейсы</span><span class="v">не обнаружены</span></div>'}<div class="kv"><span class="k">Порт</span><span class="v">${s.port}</span></div><div class="kv"><span class="k">Время работы</span><span class="v">${Math.floor(s.uptimeSec / 60)} мин</span></div><div class="kv"><span class="k">Среда</span><span class="v">Node.js ${OB.esc(s.node)} · ${OB.esc(s.platform)}</span></div><div class="alert alert-info mt-12" style="font-size:11.5px">${OB.icon('info', 15)}<div>Передайте сотрудникам адрес вида <b>http://${OB.esc((s.interfaces || [])[0]?.address || 'IP-сервера')}:${s.port}</b> — он работает только внутри локальной сети и не требует интернета.</div></div></div>
      <div class="card card-pad"><div class="section-title mb-8">${OB.icon('upload', 16)} Перенос базы на другой компьютер</div><ol style="margin:0;padding-left:19px;font-size:12.5px;color:var(--ink-2);line-height:1.8"><li>На новом ПК скопируйте папку «Орбита» и запустите ярлык один раз, затем закройте окно сервера.</li><li>Остановите сервер на старом ПК (закройте окно). Скопируйте файл <b>orbita.db</b> из папки <b>data</b> на новый ПК в ту же папку <b>data</b>, заменив файл.</li><li>Запустите сервер на новом ПК. Сообщите сотрудникам новый адрес в локальной сети; на Android откройте новый адрес в браузере.</li></ol><div class="alert alert-warn mt-12" style="font-size:11.5px">${OB.icon('alert', 15)}<div>Не копируйте файл базы во время активной записи. Для резервной копии «на лету» используйте кнопку скачивания — она безопасно снимает согласованный снимок SQLite.</div></div></div>
      <div class="card card-pad"><div class="section-title mb-8">${OB.icon('usb', 16)} История USB-синхронизаций</div>${(s.usbCursors || []).length ? `<div class="table-scroll"><table class="data-table"><thead><tr><th>Пользователь</th><th>Устройство</th><th>Курсор</th><th>Когда</th></tr></thead><tbody>${s.usbCursors.map(c => `<tr><td>@${OB.esc(c.username)}</td><td>${OB.esc(c.device_id)}</td><td>${c.cursor}</td><td class="small muted">${OB.fmtDateTime(c.last_sync_at)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="empty-state" style="padding:24px 8px"><p>Обменов по USB ещё не было. Откройте раздел «USB-синхронизация» в меню слева.</p></div>`}</div>
    </div>`;
    body.querySelector('[data-backup]').onclick = downloadBackup;
    body.querySelector('[data-copy-path]').onclick = () => OB.copy(s.dbFile);
  }

  async function downloadBackup() {
    try {
      const res = await fetch('/api/admin/backup', { headers: { Authorization: 'Bearer ' + OB.token, 'X-Device-Id': OB.deviceId } });
      if (!res.ok) { let msg = 'Не удалось создать резервную копию'; try { msg = (await res.json()).error || msg; } catch { /* ignore */ } throw new Error(msg); }
      const blob = await res.blob(); const cd = res.headers.get('Content-Disposition') || ''; const m = cd.match(/filename="([^"]+)"/); const name = m ? m[1] : `orbita-backup-${OB.today()}.db`;
      OB.download(name, blob, 'application/octet-stream'); OB.success('Резервная копия базы сохранена');
    } catch (e) { OB.error(e); }
  }

  OB.views.admin = { render };
})();
