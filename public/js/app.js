(function () {
  'use strict';
  const OB = window.Orbita;
  const icon = OB.icon;

  let currentRoute = 'dashboard';
  let lastCtx = { query: {} };
  let authMode = 'login';
  let unauthorizedLock = false;

  const ROUTES = {
    dashboard: { title: 'Обзор', label: 'Дашборд' }, tasks: { title: 'Задачи', label: 'Задачи' }, projects: { title: 'Проекты и отделы', label: 'Проекты' },
    boards: { title: 'Agile-доски', label: 'Доски' }, gantt: { title: 'Диаграмма Ганта', label: 'Гант' }, calendar: { title: 'Календарь', label: 'Календарь' },
    reports: { title: 'Отчёты', label: 'Отчёты' }, notes: { title: 'Заметки', label: 'Заметки' }, topics: { title: 'Обсуждения', label: 'Обсуждения' }, timesheet: { title: 'Табель учёта рабочего времени', label: 'Табель' }, feedback: { title: 'Обратная связь', label: 'Обратная связь' }, people: { title: 'Сотрудники', label: 'Сотрудники' }, admin: { title: 'Администрирование', label: 'Админ' }, sync: { title: 'USB-синхронизация', label: 'USB-синхронизация' },
  };
  const NAV_ICONS = { dashboard: 'dashboard', tasks: 'tasks', projects: 'folder', boards: 'board', gantt: 'gantt', calendar: 'calendar', reports: 'reports', notes: 'notes', feedback: 'info', admin: 'shield', sync: 'usb' };

  OB.emit = function (event) {
    if (event === 'setup' && OB.screen !== 'totp') { renderTotpPage(); return; }
    if (event === 'unauthorized' && OB.screen === 'app' && !unauthorizedLock) {
      unauthorizedLock = true;
      OB.state = null; OB.setToken(null); OB.screen = 'auth';
      OB.closeAllModals(); forgetAdmin(); OB.toast('Сеанс завершён. Войдите снова.', 'error', 4500);
      OB.renderAuth('login');
      setTimeout(() => { unauthorizedLock = false; }, 500);
    }
  };

  const forgetAdmin = () => { try { sessionStorage.removeItem('orbita_admin_token'); sessionStorage.removeItem('orbita_admin_name'); } catch { /* ignore */ } };

  function parseHash() {
    let raw = location.hash || '';
    if (raw.startsWith('#/')) raw = raw.slice(2); else if (raw.startsWith('#')) raw = raw.slice(1);
    const [pathPart, queryPart = ''] = raw.split('?');
    const name = (pathPart || 'dashboard').split('/')[0] || 'dashboard';
    const query = {}; const sp = new URLSearchParams(queryPart); for (const [k, v] of sp.entries()) query[k] = v;
    return { name: ROUTES[name] ? name : 'dashboard', query };
  }

  function setAuthMode(mode) {
    authMode = mode; OB.screen = 'auth';
    OB.closeAllModals(); document.body.classList.remove('modal-open');
    const root = document.getElementById('app');
    const setup = mode === 'setup';
    root.innerHTML = `<div class="auth-page">
      <section class="auth-art">
        <div class="auth-brand"><span class="logo-mark"></span> Орбита</div>
        <div><div class="eyebrow" style="color:#aaa8ff;margin-bottom:14px">Локальная система управления работой</div><h1>Вся работа команды — <span>в одной орбите.</span></h1><p class="lead">Офлайн-таск-менеджер для команд, которые ценят порядок и не хотят зависеть от облаков. Сервер живёт на одном из компьютеров вашей локальной сети.</p>
          <div class="auth-features">
            <div class="auth-feature">${icon('lock', 18)}<div><b>Строго офлайн</b><span>Никаких внешних запросов: только ваша локальная сеть и USB.</span></div></div>
            <div class="auth-feature">${icon('board', 18)}<div><b>Гибкие процессы</b><span>Поля как в YouTrack, Agile-доски, Гант, отчёты и дашборды.</span></div></div>
            <div class="auth-feature">${icon('usb', 18)}<div><b>Windows и Android</b><span>Обмен данными по кабелю через файлы .orbitasync.</span></div></div>
            <div class="auth-feature">${icon('shield', 18)}<div><b>Роли и режим бога</b><span>Аутентификация, права, журнал действий и полный доступ администратора.</span></div></div>
          </div></div>
        <div class="auth-foot"><span>Орбита ${OB.VERSION}</span><span>SQLite на вашем компьютере</span><span>Без телеметрии и рекламы</span></div>
      </section>
      <section class="auth-panel"><div class="auth-card">
        <div class="auth-mobile-brand"><span class="logo-mark"></span> Орбита</div>
        <div class="row between mb-12"><div class="eyebrow">${setup ? 'Первый запуск' : 'Вход в систему'}</div><span class="auth-offline-badge">${icon('lock', 12)} Только локально</span></div>
        <h2>${setup ? 'Создайте рабочее пространство' : 'Рады видеть вас'}</h2>
        <p>${setup ? 'Настройте учётную запись администратора. Она получит полный доступ и сможет приглашать сотрудников.' : 'Войдите под своей учётной записью. Все данные хранятся на компьютере в вашей локальной сети.'}</p>
        <form class="auth-form" id="auth-form" autocomplete="on">
          ${setup ? `<div class="field"><label>Имя</label><input class="input" name="first_name" placeholder="Анна" maxlength="80" required autocomplete="given-name"></div><div class="field"><label>Фамилия</label><input class="input" name="last_name" placeholder="Смирнова" maxlength="80" autocomplete="family-name"></div>` : ''}
          <div class="field hidden" data-code-field><label>Код из приложения или код восстановления</label><input class="input totp-code" name="code" autocomplete="one-time-code" maxlength="20" placeholder="000000"><button type="button" class="link-btn small mt-8" data-code-back>Войти под другим логином</button></div>
          <div class="field"><label>Логин</label><input class="input" name="username" value="${setup ? 'admin' : ''}" placeholder="Введите логин" autocomplete="username" autocapitalize="none" spellcheck="false" required></div>
          <div class="field"><label>Пароль</label><div style="position:relative"><input class="input" name="password" type="password" placeholder="${setup ? 'Не менее 8 символов' : 'Введите пароль'}" autocomplete="${setup ? 'new-password' : 'current-password'}" minlength="${setup ? 8 : 1}" required style="padding-right:42px"><button type="button" class="icon-btn" data-toggle-pass aria-label="Показать пароль" style="position:absolute;right:4px;top:50%;transform:translateY(-50%)">${icon('eye', 17)}</button></div></div>
          ${setup ? `<div class="field"><label>Повторите пароль</label><input class="input" name="password2" type="password" placeholder="Ещё раз" autocomplete="new-password" minlength="8" required></div>` : ''}
          <div class="auth-error hidden" id="auth-error"></div>
          <button class="btn btn-primary btn-lg btn-block" type="submit" id="auth-submit">${setup ? `${icon('sparkles', 17)} Создать пространство` : `${icon('arrowRight', 17)} Войти`}</button>
        </form>
        ${setup ? `<div class="auth-hint">${icon('info', 15)}<span>Пароль хранится только как scrypt-хэш. После настройки вы сможете создать сотрудников в разделе «Администрирование».</span></div>` : `<div class="auth-hint">${icon('info', 15)}<span>Забыли пароль? Обратитесь к администратору вашей «Орбиты» — он сможет сбросить его в разделе «Пользователи».</span></div>`}
        ${setup ? '' : `<div class="divider" style="margin-top:24px"></div><div class="row" style="justify-content:center;color:var(--muted);font-size:11.5px"><span>${icon('database', 14)} База на одном из компьютеров сети</span><span>·</span><span>${icon('usb', 14)} Android-клиент</span></div>`}
      </div></section>
    </div>`;
    const form = root.querySelector('#auth-form');
    const toggle = root.querySelector('[data-toggle-pass]');
    toggle.onclick = () => { const p = form.querySelector('[name="password"]'); p.type = p.type === 'password' ? 'text' : 'password'; toggle.innerHTML = icon(p.type === 'password' ? 'eye' : 'lock', 17); };
    const codeField = root.querySelector('[data-code-field]'), codeInput = codeField.querySelector('input');
    root.querySelector('[data-code-back]').onclick = () => setAuthMode('login');
    form.onsubmit = async (e) => {
      e.preventDefault(); const errBox = root.querySelector('#auth-error'); errBox.classList.add('hidden');
      const fd = new FormData(form); const username = String(fd.get('username') || '').trim(); const password = String(fd.get('password') || '');
      if (setup && password !== String(fd.get('password2') || '')) { errBox.textContent = 'Пароли не совпадают'; errBox.classList.remove('hidden'); return; }
      const btn = root.querySelector('#auth-submit'); const old = btn.innerHTML; btn.disabled = true; btn.innerHTML = 'Подождите…';
      try {
        let res;
        if (setup) res = await OB.api('POST', '/api/setup', { username, first_name: String(fd.get('first_name') || '').trim(), last_name: String(fd.get('last_name') || '').trim(), password, device: 'desktop' });
        else res = await OB.api('POST', '/api/auth/login', { username, password, device: 'desktop', code: codeInput.value });
        if (res.need_code) {
          // Пароль верный: на его месте появляется поле для кода.
          form.querySelectorAll('.field').forEach(f => f.classList.toggle('hidden', f !== codeField)); btn.disabled = false; btn.innerHTML = old; codeInput.focus(); return;
        }
        OB.touchActivity(); OB.setToken(res.token); unauthorizedLock = false;
        if (res.setup) { renderTotpPage(); return; }
        OB.state = res.state;
        if (OB.publicInfo) OB.publicInfo.setupRequired = false;
        OB.screen = 'app';
        if (!location.hash || location.hash === '#' || location.hash === '#/') location.hash = '#/dashboard';
        renderShell(); renderRoute({ scroll: true });
        if (res.recovery_left !== undefined) OB.toast(`Вы вошли по коду восстановления. Осталось кодов: ${res.recovery_left}. Если телефон потерян, попросите администратора выключить защиту и включите её заново.`, 'info', 12000);
        else OB.success(setup ? 'Рабочее пространство создано' : 'Вход выполнен');
      } catch (err) { errBox.textContent = err.message || 'Ошибка входа'; errBox.classList.remove('hidden'); btn.disabled = false; btn.innerHTML = old; if (codeField.classList.contains('hidden')) form.querySelector('[name="password"]').focus(); else codeInput.select(); }
    };
    setTimeout(() => (setup ? form.querySelector('[name="first_name"]') : form.querySelector('[name="username"]'))?.focus(), 80);
  }
  OB.renderAuth = setAuthMode;

  /** Администратор сделал защиту обязательной: без неё дальше не пройти. */
  function renderTotpPage() {
    OB.screen = 'totp'; OB.state = null; OB.closeAllModals();
    const root = document.getElementById('app');
    root.innerHTML = `<div class="auth-page"><section class="auth-panel" style="grid-column:1/-1"><div class="auth-card"><div class="row between mb-12"><div class="eyebrow">Защита входа</div><button class="link-btn" data-totp-exit>Выйти</button></div><h2>Включите двухфакторную защиту</h2><p>Для вашей роли она обязательна: кроме пароля при входе понадобится код с телефона.</p><div data-totp-box></div></div></section></div>`;
    root.querySelector('[data-totp-exit]').onclick = doLogout;
    OB.mountTotp(root.querySelector('[data-totp-box]'), async () => { try { OB.state = await OB.api('GET', '/api/state'); OB.screen = 'app'; if (!location.hash || location.hash === '#/') location.hash = '#/dashboard'; renderShell(); renderRoute({ scroll: true }); } catch (e) { OB.error(e); } });
  }

  OB.showOfflineImport = function () {
    OB.screen = 'offline-import';
    const root = document.getElementById('app');
    root.innerHTML = `<div class="auth-page"><section class="auth-art">
      <div class="auth-brand"><span class="logo-mark"></span> Орбита <span style="font-weight:500;font-size:12px;color:#a8a4ff;margin-left:4px">Android · офлайн</span></div>
      <div><div class="eyebrow" style="color:#aaa8ff;margin-bottom:14px">Автономная версия для Android</div><h1>Ваши задачи.<br><span>Всегда с собой.</span></h1><p class="lead">Это полностью автономная сборка «Орбиты». Она не открывает сетевые соединения: данные приходят с компьютера файлом через USB-кабель и сохраняются только на этом устройстве.</p>
      <div class="auth-features"><div class="auth-feature">${icon('tasks', 18)}<div><b>Задачи и доски</b><span>Редактируйте задачи, двигайте карточки, планируйте в Ганте.</span></div></div><div class="auth-feature">${icon('calendar', 18)}<div><b>Календарь и заметки</b><span>Создавайте события и выгружайте задачи в календарь телефона.</span></div></div><div class="auth-feature">${icon('reports', 18)}<div><b>Дашборды и отчёты</b><span>Настраивайте панели и анализируйте работу без интернета.</span></div></div><div class="auth-feature">${icon('usb', 18)}<div><b>Обмен по USB</b><span>Импорт снимка с ПК и выгрузка изменений одним файлом.</span></div></div></div></div>
      <div class="auth-foot"><span>Файл orbita-android.html работает без сервера</span><span>Данные не покидают устройство</span></div></section>
      <section class="auth-panel"><div class="auth-card"><div class="auth-mobile-brand"><span class="logo-mark"></span> Орбита</div><div class="row between mb-12"><div class="eyebrow">Начало работы</div><span class="auth-offline-badge">${icon('usb', 12)} Автономный режим</span></div><h2>Импортируйте данные с компьютера</h2><p>На компьютере откройте «Орбиту» → «USB-синхронизация» → «Скачать пакет для Android». Скопируйте файл <b>.orbitasync</b> на телефон по USB и выберите его здесь.</p>
        <div class="auth-error hidden" id="off-import-error"></div>
        <button class="btn btn-primary btn-lg btn-block" id="off-import-btn">${icon('upload', 17)} Выбрать файл .orbitasync</button>
        <div class="auth-hint">${icon('info', 15)}<span>Вход по логину и паролю выполняется на компьютере с основной базой. Android-копия содержит данные только того пользователя, для которого сформирован пакет.</span></div>
        <button class="link-btn" id="off-save-log" style="margin-top:14px">Сохранить лог ошибок</button>
        <div class="divider" style="margin-top:24px"></div><div class="muted small" style="line-height:1.65">Если телефон и компьютер находятся в одной локальной сети, проще открыть в браузере адрес сервера (например, <b>https://192.168.1.10:4380</b>) и войти под своим логином — это полноценный сетевой клиент с общей базой.</div>
      </div></section></div>`;
    root.querySelector('#off-save-log').onclick = () => OB.log.save();
    root.querySelector('#off-import-btn').onclick = async () => {
      const errBox = root.querySelector('#off-import-error'); errBox.classList.add('hidden');
      const file = await OB.pickFile('.orbitasync,.json,application/json'); if (!file) return;
      try { const text = await OB.readFile(file); let pkg; try { pkg = JSON.parse(text); } catch { throw new Error('Файл повреждён: некорректный JSON.'); } if (!await OB.importOfflinePackage(pkg)) return; OB.state = OB.offline.getState(); OB.screen = 'app'; if (!location.hash || location.hash === '#/') location.hash = '#/dashboard'; renderShell(); renderRoute({ scroll: true }); OB.success('Данные с компьютера загружены'); }
      catch (e) { errBox.textContent = e.message || 'Не удалось импортировать файл'; errBox.classList.remove('hidden'); }
    };
  };
  OB.bootFromOffline = function () { OB.screen = 'app'; renderShell(); renderRoute({ scroll: true }); };

  function navItem(route, label, iconName, badge) {
    return `<a class="side-link ${currentRoute === route ? 'active' : ''}" href="#/${route}" data-side-link="${route}">${icon(iconName, 18)}<span>${label}</span>${badge !== undefined && badge ? `<span class="side-count">${badge}</span>` : ''}</a>`;
  }

  function renderShell() {
    const me = OB.me(); if (!me) return;
    const admin = OB.isAdmin();
    const offline = OB.mode === 'offline';
    const myActive = OB.state.tasks.filter(t => OB.isAssignee(t, me.id) && !OB.isDone(t) && !t.archived).length;
    const projects = OB.state.projects.filter(p => !p.archived).slice(0, 6);
    const root = document.getElementById('app');
    root.innerHTML = `<div class="app-shell ${sidebarHidden() ? 'sidebar-collapsed' : ''}">
      <div class="mobile-overlay" id="mobile-overlay"></div>
      <aside class="sidebar" id="sidebar" aria-label="Основная навигация">
        <div class="sidebar-brand" data-brand><span class="logo-mark"></span><div><div class="name">Орбита</div><div class="sub">офлайн · рабочее пространство</div></div></div>
        <div class="side-label">Работа</div>
        <nav class="side-nav">${navItem('dashboard', 'Обзор', NAV_ICONS.dashboard)}${navItem('tasks', 'Задачи', NAV_ICONS.tasks, myActive)}${navItem('projects', 'Проекты и отделы', NAV_ICONS.projects)}${navItem('boards', 'Agile-доски', NAV_ICONS.boards)}${navItem('gantt', 'Диаграмма Ганта', NAV_ICONS.gantt)}${navItem('calendar', 'Календарь', NAV_ICONS.calendar)}${navItem('reports', 'Отчёты', NAV_ICONS.reports)}${navItem('notes', 'Заметки', NAV_ICONS.notes)}${navItem('topics', 'Обсуждения', 'message')}${!offline && me.can_timesheet ? navItem('timesheet', 'Табель учёта рабочего времени', 'clock') : ''}${!offline && me.is_leader ? navItem('people', 'Сотрудники', 'users') : ''}</nav>
        ${projects.length ? `<div class="side-label">Проекты</div><div class="side-projects">${projects.map(p => `<button class="side-project" data-side-project="${p.id}" title="${OB.esc(p.name)}"><span class="dot" style="background:${OB.esc(p.color || '#6366f1')}"></span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${OB.esc(p.name)}</span><span class="key">${OB.esc(p.key)}</span></button>`).join('')}</div>` : ''}
        <div class="side-label">Система</div><nav class="side-nav">${navItem('feedback', 'Обратная связь', NAV_ICONS.feedback)}${navItem('sync', 'USB-синхронизация', NAV_ICONS.sync)}${admin ? navItem('admin', 'Администрирование', NAV_ICONS.admin) : ''}</nav>
        <div class="sidebar-bottom"><div class="net-badge ${offline ? 'offline' : ''}"><span class="pulse"></span>${offline ? 'Автономно · USB-режим' : 'Только локальная сеть · без интернета'}</div><button class="side-user" data-open-profile><span>${OB.avatar(me)}</span><div class="grow"><div class="name">${OB.esc(me.display_name)}</div><div class="role">${OB.roleLabel(me.role)}${me.impersonated_by ? ' · режим бога' : ''}</div></div>${icon('more', 16)}</button></div>
      </aside>
      <div class="main-wrap">
        <header class="topbar">
          <button class="icon-btn menu-btn" id="menu-btn" aria-label="Показать или скрыть меню" title="Показать или скрыть меню">${icon('menu', 21)}</button>
          <div class="topbar-title" id="topbar-title">Обзор</div>
          <div class="topbar-search" id="global-search-wrap">${icon('search', 16)}<input id="global-search" placeholder="Поиск задач и проектов…" autocomplete="off" aria-label="Глобальный поиск"><span class="kbd">Ctrl K</span><div class="search-panel hidden" id="search-panel"></div></div>
          <div class="topbar-actions">
            <button class="icon-btn" data-theme-toggle></button>
            <button class="icon-btn bell-btn" id="bell-btn" title="Уведомления">${icon('bell', 20)}<span class="bell-count hidden"></span></button>
            <a class="btn btn-sm" href="#/sync" title="USB-синхронизация">${icon('usb', 15)}<span class="sync-label">USB-обмен</span></a>
            <button class="btn btn-primary btn-sm" id="top-new-task">${icon('plus', 15)}<span class="new-task-label">Новая задача</span></button>
          </div>
        </header>
        ${me.impersonated_by ? `<div class="impersonation-banner">${icon('shield', 16)}<span><b>Режим бога:</b> вы действуете как ${OB.esc(me.display_name)} (@${OB.esc(me.username)}). Возврат — в один клик.</span><button class="btn" data-action="exit-impersonation">${icon('arrowLeft', 14)} Вернуться в администратора</button></div>` : ''}
        ${offline ? `<div class="offline-banner">${icon('usb', 15)}<span data-role="offline-banner-text">Автономный режим Android. Изменения сохраняются на устройстве.</span><button class="link-btn" data-action="go-sync">USB-синхронизация →</button></div>` : ''}
        <main class="content" id="content"></main>
      </div>
    </div>`;

    root.querySelector('[data-brand]').onclick = () => { location.hash = '#/dashboard'; };
    root.querySelectorAll('[data-side-link]').forEach(a => a.addEventListener('click', closeMobile));
    root.querySelectorAll('[data-side-project]').forEach(b => b.onclick = () => { closeMobile(); location.hash = '#/boards?project=' + b.dataset.sideProject; });
    root.querySelector('#menu-btn').onclick = toggleMenu;
    root.querySelector('#mobile-overlay').onclick = closeMobile;
    root.querySelector('[data-open-profile]').onclick = openProfile;
    root.querySelector('#bell-btn').onclick = OB.openNotifications;
    root.querySelector('#top-new-task').onclick = () => OB.openTask(null);
    root.querySelector('[data-action="go-sync"]')?.addEventListener('click', () => { location.hash = '#/sync'; });
    root.querySelector('[data-action="exit-impersonation"]')?.addEventListener('click', exitImpersonation);
    bindGlobalSearch(root); OB.bindThemeToggle(root);
    updateOfflineBanner();
  }

  const sidebarHidden = () => { try { return localStorage.getItem('orbita_sidebar') === 'hidden'; } catch { return false; } };
  /** На узком экране меню выезжает поверх страницы, на широком — сворачивается, и выбор запоминается. */
  function toggleMenu() {
    if (window.matchMedia('(max-width: 920px)').matches) { document.getElementById('sidebar').classList.toggle('open'); document.getElementById('mobile-overlay').classList.toggle('show'); return; }
    const hidden = document.querySelector('.app-shell').classList.toggle('sidebar-collapsed');
    try { localStorage.setItem('orbita_sidebar', hidden ? 'hidden' : 'shown'); } catch { /* выбор не запомнится */ }
  }
  function closeMobile() { const sb = document.getElementById('sidebar'); const ov = document.getElementById('mobile-overlay'); if (sb) sb.classList.remove('open'); if (ov) ov.classList.remove('show'); }

  function updateOfflineBanner() {
    if (OB.mode !== 'offline') return;
    const el = document.querySelector('[data-role="offline-banner-text"]'); if (!el) return;
    const pending = OB.offline ? OB.offline.pendingCount() : 0;
    el.textContent = pending ? `Автономный режим Android. Неотправленных изменений: ${pending}. Перенесите их на компьютер по USB.` : 'Автономный режим Android. Неотправленных изменений нет.';
  }

  function bindGlobalSearch(root) {
    const input = root.querySelector('#global-search'); const panel = root.querySelector('#search-panel'); const wrap = root.querySelector('#global-search-wrap');
    let results = [];
    function draw() {
      const q = input.value.trim().toLowerCase();
      if (q.length < 2) { panel.classList.add('hidden'); results = []; return; }
      results = OB.state.tasks.filter(t => !t.archived && OB.taskSearchText(t).includes(q)).slice(0, 9);
      const projects = OB.state.projects.filter(p => !p.archived && `${p.name} ${p.key}`.toLowerCase().includes(q)).slice(0, 4);
      panel.innerHTML = results.length || projects.length ? `${results.length ? `<div class="cmd-group">Задачи</div>${results.map((t, i) => `<button class="search-result" data-search-task="${t.id}" data-si="${i}"><span class="key">${OB.esc(t.key)}</span><span class="grow" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${OB.esc(t.title)}</span>${OB.statusChip(OB.status(t.status_id))}</button>`).join('')}` : ''}${projects.length ? `<div class="cmd-group">Проекты</div>${projects.map(p => `<button class="search-result" data-search-project="${p.id}"><span class="key">${OB.esc(p.key)}</span><span class="grow">${OB.esc(p.name)}</span>${icon('folder', 14)}</button>`).join('')}</div>` : ''}` : `<div class="search-empty">По запросу «${OB.esc(input.value.trim())}» ничего не найдено</div>`;
      panel.classList.remove('hidden');
      panel.querySelectorAll('[data-search-task]').forEach(b => b.onclick = () => { const id = Number(b.dataset.searchTask); panel.classList.add('hidden'); input.value = ''; OB.openTask(id, { onChanged: () => OB.rerender() }); });
      panel.querySelectorAll('[data-search-project]').forEach(b => b.onclick = () => { panel.classList.add('hidden'); input.value = ''; location.hash = '#/boards?project=' + b.dataset.searchProject; });
    }
    input.addEventListener('input', OB.debounce(draw, 140));
    input.addEventListener('focus', () => { if (input.value.trim().length >= 2) draw(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && results.length) { e.preventDefault(); const id = results[0].id; panel.classList.add('hidden'); input.value = ''; OB.openTask(id, { onChanged: () => OB.rerender() }); }
      if (e.key === 'Escape') { panel.classList.add('hidden'); input.blur(); }
    });
    document.addEventListener('click', (e) => { if (!wrap.contains(e.target)) panel.classList.add('hidden'); });
  }

  async function exitImpersonation() {
    let adminToken = null; try { adminToken = sessionStorage.getItem('orbita_admin_token'); } catch { /* ignore */ }
    if (!adminToken) { OB.toast('Сессия администратора не найдена. Войдите снова под своей учётной записью.', 'error', 4500); doLogout(); return; }
    try { sessionStorage.removeItem('orbita_admin_token'); sessionStorage.removeItem('orbita_admin_name'); } catch { /* ignore */ }
    // Сеанс «от имени» завершается сразу, и его окончание попадает в журнал.
    try { await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + OB.token }, body: '{}' }); } catch { /* сеанс истечёт сам */ }
    OB.token = adminToken; OB.setToken(adminToken); location.hash = '#/admin'; location.reload();
  }

  function openProfile() {
    const me = OB.me(), admin = OB.isAdmin(); const offline = OB.mode === 'offline';
    const ref = OB.openModal({
      title: 'Профиль',
      body: `<div class="row gap-12 mb-16">${OB.avatar(me, 'xl')}<div><div style="font-size:16px;font-weight:700">${OB.esc(me.display_name)}</div><div class="muted small">@${OB.esc(me.username)} · ${OB.roleLabel(me.role)}</div>${me.email ? `<div class="muted small">${OB.esc(me.email)}</div>` : ''}</div></div>
        ${offline ? '' : `<div class="form-grid mb-8">${OB.nameFieldsHTML(me)}</div><div class="field mb-8"><label>Цвет значка</label>${OB.paletteHTML('my-color', me.color)}</div><div class="field"><label>Изображение вместо инициалов</label>${OB.avatarFieldHTML(me.avatar)}</div>
        <div class="row wrap gap-8 mt-12"><button class="btn btn-primary" data-p-save>${icon('save', 15)} Сохранить профиль</button><button class="btn" data-p-personal="${me.id}">${icon('user', 15)} Мои личные данные</button></div>
        ${!OB.isAdmin() && OB.state.personal_owner_ids.length > 1 ? `<div class="field mt-12"><label>Личные данные сотрудников, к которым вам дали доступ</label><select class="select" data-p-others>${OB.optionsHTML(OB.state.personal_owner_ids.filter(id => id !== me.id).map(id => ({ value: id, label: OB.user(id).display_name })), '', 'Выберите сотрудника')}</select></div>` : ''}<div class="divider"></div>`}
        <div class="section-title mb-8">Оформление и карточка задачи</div>
        <div class="field mb-8"><label>Оформление</label><select class="select" data-p-theme>${OB.optionsHTML(OB.THEMES, OB.theme())}</select></div>
        <label class="checkbox"><input type="checkbox" data-p-comments ${me.prefs?.comments_in_details ? 'checked' : ''}><span>Показывать обсуждение задачи внизу вкладки «Детали»</span></label><div class="divider"></div>
        ${offline ? '' : `<div class="section-title mb-8">Двухфакторная защита</div><div class="row between wrap mb-8" data-p-totp><span class="muted small grow" style="min-width:200px">${me.impersonated_by ? 'Настраивается только самим пользователем.' : me.totp ? `Включена: при входе нужен код из приложения.${admin ? '' : ' Выключить её может администратор.'}` : 'Выключена. С ней для входа, кроме пароля, нужен код с телефона.'}</span>${me.impersonated_by ? '' : !me.totp ? `<button class="btn btn-soft btn-sm" data-p-totp-on>${icon('shield', 14)} Включить</button>` : admin ? '<button class="btn btn-sm" data-p-totp-off>Выключить</button>' : ''}</div><div class="divider"></div>`}
        ${offline ? `<div class="alert alert-info mb-12">${icon('usb', 17)}<div>Вы в автономной Android-версии. Пароль и учётную запись можно изменить на компьютере с основной базой.</div></div>` : me.impersonated_by ? `<div class="alert alert-warn mb-12">${icon('shield', 17)}<div>Режим бога: вы действуете от имени пользователя <b>${OB.esc(me.display_name)}</b>. Смена пароля в этом режиме недоступна.</div></div>` : `<div class="field mb-8"><label>Текущий пароль</label><input class="input" type="password" data-p-cur autocomplete="current-password"></div><div class="field mb-8"><label>Новый пароль</label><input class="input" type="password" data-p-new placeholder="Не менее 8 символов" autocomplete="new-password"></div><div class="field"><label>Повторите новый пароль</label><input class="input" type="password" data-p-new2 autocomplete="new-password"></div><button class="btn btn-soft btn-block mt-12" data-p-change>${icon('lock', 15)} Изменить пароль</button>`}
        <div class="divider"></div><div class="row between"><span class="muted small">${offline ? 'Локальная копия на устройстве' : 'Сервер: ' + OB.esc(location.origin)}</span><button class="btn btn-danger-soft btn-sm" data-p-logout>${icon('logout', 14)} Выйти${offline ? ' / сменить данные' : ''}</button></div>`,
      onMount(el, close) {
        OB.bindAvatarField(el); OB.bindNames(el);
        el.querySelector('[data-p-save]')?.addEventListener('click', async () => {
          try { await OB.api('PATCH', '/api/me', { ...OB.readNames(el), color: OB.readPalette(el, 'my-color'), avatar: OB.readAvatar(el) }); await OB.refresh(); close(); renderShell(); renderRoute(); OB.success('Профиль сохранён'); } catch (e) { OB.error(e); }
        });
        el.querySelector('[data-p-theme]').onchange = (e) => OB.setTheme(e.target.value);
        el.querySelector('[data-p-comments]').onchange = (e) => OB.setPrefs({ comments_in_details: e.target.checked }).catch(OB.error);
        el.querySelector('[data-p-totp-on]')?.addEventListener('click', () => { close(); OB.openTotpSetup(() => OB.rerender()); });
        el.querySelector('[data-p-totp-off]')?.addEventListener('click', () => { close(); OB.openTotpDisable(me, () => OB.rerender()); });
        el.querySelector('[data-p-personal]')?.addEventListener('click', () => { close(); OB.openPersonal(me.id); });
        el.querySelector('[data-p-others]')?.addEventListener('change', (e) => { const id = Number(e.target.value); if (id) { close(); OB.openPersonal(id); } });
        el.querySelector('[data-p-logout]').onclick = async () => { close(); await doLogout(); };
        el.querySelector('[data-p-change]')?.addEventListener('click', async () => {
          const cur = el.querySelector('[data-p-cur]').value, np = el.querySelector('[data-p-new]').value, np2 = el.querySelector('[data-p-new2]').value;
          if (np.length < 8) { OB.toast('Новый пароль должен содержать не менее 8 символов', 'error'); return; }
          if (np !== np2) { OB.toast('Новые пароли не совпадают', 'error'); return; }
          try { const r = await OB.api('POST', '/api/auth/change-password', { current_password: cur, new_password: np }); if (r.token) { OB.token = r.token; OB.setToken(r.token); } close(); OB.success('Пароль изменён. Другие сеансы завершены.'); } catch (e) { OB.error(e); }
        });
      },
    });
    void ref;
  }

  /** Личные настройки отображения хранятся на сервере и действуют на всех устройствах. */
  OB.setPrefs = async function (patch) { const r = await OB.api('PATCH', '/api/me/prefs', patch); OB.me().prefs = r.prefs; };

  async function doLogout() {
    try { if (OB.mode !== 'offline' && OB.token) await OB.api('POST', '/api/auth/logout', {}); } catch { /* ignore */ }
    // Выход из режима бога завершает и вход самого администратора.
    try { const t = sessionStorage.getItem('orbita_admin_token'); if (t) await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: '{}' }); } catch { /* сеанс истечёт сам */ }
    OB.closeAllModals(); OB.state = null; OB.screen = 'auth';
    try { sessionStorage.removeItem('orbita_admin_token'); sessionStorage.removeItem('orbita_admin_name'); } catch { /* ignore */ }
    if (OB.mode === 'offline') { OB.showOfflineImport(); return; }
    OB.setToken(null); location.hash = ''; history.replaceState(null, '', location.pathname + location.search); OB.renderAuth('login');
  }
  OB.logout = doLogout;

  function renderRoute({ scroll = false } = {}) {
    if (OB.screen !== 'app') return;
    const parsed = parseHash(); currentRoute = parsed.name; lastCtx = { query: parsed.query };
    const view = OB.views[currentRoute] || OB.views.dashboard;
    const content = document.getElementById('content'); if (!content) return;
    document.querySelectorAll('[data-side-link]').forEach(a => a.classList.toggle('active', a.dataset.sideLink === currentRoute));
    const titleEl = document.getElementById('topbar-title'); if (titleEl) titleEl.textContent = ROUTES[currentRoute].title;
    document.title = `${ROUTES[currentRoute].title} · Орбита`;
    document.getElementById('top-new-task').classList.toggle('hidden', !OB.editableProjects().length);
    const prevY = window.scrollY;
    try { view.render(content, lastCtx); } catch (e) { console.error(e); if (OB.log) OB.log.error(e); content.innerHTML = `<div class="alert alert-danger">${icon('alert', 17)}<div><b>Не удалось открыть раздел.</b><br>${OB.esc(e.message || String(e))}</div></div>`; }
    updateOfflineBanner(); OB.updateBell();
    if (scroll) window.scrollTo(0, 0); else window.scrollTo(0, prevY);
  }
  OB.rerender = function () { renderRoute({ scroll: false }); };
  OB.navigate = function (hash) { location.hash = hash; };

  window.addEventListener('hashchange', () => {
    if (OB.screen !== 'app') return;
    if (OB.modalStack.length) OB.closeAllModals();
    closeMobile(); renderRoute({ scroll: true });
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault(); const inp = document.getElementById('global-search'); if (inp) { inp.focus(); inp.select(); }
    }
  });

  // Чужие изменения подтягиваются сами: сервер отвечает «без изменений», пока версия данных прежняя.
  // Вход администратора проверяется чаще: после отключения RDP экран должен закрыться быстро.
  const TICK_MS = 5000;
  let lastPoll = 0;
  const pollEvery = () => (OB.guard() ? (document.hidden ? 15000 : 5000) : document.hidden ? 60000 : 15000);
  let renderedVersion = null, polling = false;
  function canRerender() {
    const a = document.activeElement;
    return !OB.modalStack.length && !document.querySelector('#content .dragging') && !(a && a.closest('#content') && a.matches('input, textarea, select'));
  }
  async function poll() {
    if (polling || OB.mode === 'offline' || OB.screen !== 'app' || !OB.state) return;
    if (OB.idleExpired()) { await doLogout(); OB.toast('Вы долго не работали, поэтому вход администратора завершён', 'info', 8000); return; }
    polling = true; lastPoll = Date.now();
    try {
      if (renderedVersion === null) renderedVersion = OB.state.version;
      await OB.refresh(); if (OB.screen === 'app' && OB.state) OB.updateBell();
      // Не перерисовываем экран под руками: дождёмся, пока закроют окно или закончат ввод.
      if (OB.screen === 'app' && OB.state && OB.state.version !== renderedVersion && canRerender()) { renderedVersion = OB.state.version; OB.rerender(); }
    } catch { /* сервер временно недоступен — повторим позже */ }
    finally { polling = false; }
  }
  setInterval(() => { if (OB.idleExpired() || Date.now() - lastPoll >= pollEvery() - 500) poll(); }, TICK_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

  async function boot() {
    OB.screen = 'boot';
    const modeMeta = document.querySelector('meta[name="orbita-mode"]');
    const isFile = location.protocol === 'file:' || location.protocol === 'content:' || window.ORBITA_OFFLINE === true || !!(modeMeta && modeMeta.content === 'android-offline');
    if (isFile) {
      OB.mode = 'offline'; OB.log.info('Запуск ' + OB.VERSION);
      if (OB.offline.init()) { OB.state = OB.offline.getState(); OB.screen = 'app'; renderShell(); renderRoute({ scroll: true }); }
      else OB.showOfflineImport();
      return;
    }
    OB.mode = 'server';
    try {
      OB.publicInfo = await OB.api('GET', '/api/public');
      if (OB.publicInfo.setupRequired) { setAuthMode('setup'); return; }
      const token = OB.loadToken(); OB.token = token;
      if (token) { try { OB.state = await OB.api('GET', '/api/state'); OB.screen = 'app'; if (OB.idleExpired()) { await doLogout(); return; } OB.touchActivity(); if (!location.hash || location.hash === '#/') location.hash = '#/dashboard'; renderShell(); renderRoute({ scroll: true }); return; } catch (e) { if (OB.screen === 'totp') return; if (e.status !== 401) console.warn(e); OB.setToken(null); } }
      setAuthMode('login');
    } catch (e) {
      const root = document.getElementById('app'); root.innerHTML = `<div class="auth-page"><section class="auth-panel" style="grid-column:1/-1"><div class="auth-card"><div class="auth-mobile-brand"><span class="logo-mark"></span> Орбита</div><h2>Сервер недоступен</h2><p>${OB.esc(e.message || 'Не удалось подключиться к локальному серверу.')}</p><button class="btn btn-primary" onclick="location.reload()">Повторить</button></div></section></div>`;
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
