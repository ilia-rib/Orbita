(function () {
  'use strict';
  const OB = window.Orbita;
  let lastResponse = null;
  let lastSummary = null;

  function sanitizeDevice(s) { return String(s || '').trim().replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 60) || 'android'; }
  function defaultDevice() { try { return localStorage.getItem('orbita_sync_device') || ('android-' + (OB.me()?.username || 'user')); } catch { return 'android-user'; } }
  function stamp() { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`; }

  function resultSummaryHTML(result, title = 'Результат импорта') {
    if (!result) return '';
    const c = result.conflicts || [], e = result.errors || [];
    return `<div class="sync-result ${c.length || e.length ? 'warn' : 'ok'}"><div class="strong" style="margin-bottom:4px">${OB.icon(c.length || e.length ? 'alert' : 'check', 15)} ${OB.esc(title)}: применено ${result.applied || 0}, создано ${result.created || 0}, удалено ${result.deleted || 0}${result.skipped ? `, без изменений ${result.skipped}` : ''}.</div>
      ${c.length ? `<div style="margin-top:6px"><b>Конфликты (${c.length})</b> — в этих полях сохранена версия компьютера, изменения с Android по ним не применены:</div><ul style="margin:5px 0 0;padding-left:18px">${c.slice(0, 20).map(x => `<li>${OB.esc(x.entity)}${x.key ? ' ' + OB.esc(x.key) : ' #' + x.id} · ${OB.esc(x.field)}${x.message ? ' — ' + OB.esc(x.message) : ''}</li>`).join('')}</ul>` : ''}
      ${e.length ? `<div style="margin-top:6px"><b>Ошибки (${e.length}):</b><ul style="margin:5px 0 0;padding-left:18px">${e.slice(0, 20).map(x => `<li>${OB.esc(x.entity)} #${OB.esc(x.id ?? '')} — ${OB.esc(x.message)}</li>`).join('')}</ul></div>` : ''}
      <div style="margin-top:6px;font-size:11.5px;opacity:.8">Скачайте обновлённый пакет для Android и импортируйте его на телефоне, чтобы конфликты и новые номера задач отобразились на устройстве.</div></div>`;
  }

  function serverView(root) {
    const info = OB.publicInfo || {}; const me = OB.me();
    const dev = defaultDevice();
    root.innerHTML = `
      <div class="page-head"><div><h1>USB-синхронизация</h1><div class="desc">Двусторонний обмен между основной базой на этом компьютере и автономной версией «Орбиты» на Android через USB-кабель (режим передачи файлов). Интернет не используется.</div></div></div>
      <div class="sync-flow">
        <div class="sync-step"><div class="num">1</div><h3>Пакет с компьютера</h3><p>Нажмите «Скачать пакет для Android» и сохраните файл. Подключите телефон по USB в режиме передачи файлов и скопируйте его в папку «Загрузки» на Android.</p><button class="btn btn-primary btn-block" data-action="export-snapshot">${OB.icon('download', 15)} Скачать пакет для Android</button></div>
        <div class="sync-step"><div class="num">2</div><h3>Работа на Android</h3><p>Откройте «Орбита-Android.html» на телефоне, импортируйте пакет в разделе «USB-синхронизация». Создавайте и редактируйте задачи, заметки и события, затем нажмите «Выгрузить изменения».</p><button class="btn btn-block" disabled style="opacity:.75">${OB.icon('usb', 15)} Файл orbita-from-android…</button></div>
        <div class="sync-step"><div class="num">3</div><h3>Возврат изменений</h3><p>Скопируйте файл с Android на компьютер и загрузите его ниже. «Орбита» применит изменения, покажет конфликты и сразу предложит новый пакет для телефона.</p><button class="btn btn-primary btn-block" data-action="import-changes">${OB.icon('upload', 15)} Загрузить изменения с Android</button></div>
      </div>
      <div class="alert alert-info mb-16">${OB.icon('info', 17)}<div><b>Как это работает.</b> Пакет — это файл <code>.orbitasync</code> (JSON). Он содержит только доступные вам задачи, ваши заметки и события; пароли и сессии в него не попадают. Изменения объединяются по каждому полю отдельно: если на компьютере и телефоне менялись разные поля одной задачи, сохранятся оба изменения. Если одно и то же поле изменено с двух сторон, приоритет у версии компьютера, а конфликт будет показан.</div></div>
      <div class="card card-pad mb-16"><div class="row wrap gap-12"><div class="field" style="flex:1;min-width:250px"><label>Имя Android-устройства (для истории синхронизаций)</label><input class="input" data-role="sync-device" value="${OB.esc(dev)}" maxlength="60" placeholder="android-ivan"><span class="hint">Латиница, цифры, дефис. Должно совпадать при всех обменах с этим телефоном.</span></div><div class="field" style="flex:1;min-width:230px"><label>Ваша учётная запись</label><input class="input" value="${OB.esc(me.display_name)} (@${OB.esc(me.username)})" disabled><span class="hint">На Android импортируйте пакет под тем же пользователем.</span></div></div></div>
      <div data-role="sync-result">${lastSummary || ''}</div>
      ${lastResponse ? `<div class="mt-12"><button class="btn btn-teal" data-action="redownload-response">${OB.icon('downloadCloud', 15)} Ещё раз скачать пакет-ответ для Android</button></div>` : ''}
      <div class="card card-pad mt-16"><div class="section-title mb-8">${OB.icon('link', 16)} Альтернатива: прямое подключение по локальной сети</div><p class="muted small" style="line-height:1.65">Если телефон и компьютер с базой находятся в одной локальной сети, откройте на Android браузер и адрес <b>${OB.esc(location.origin)}</b> (или LAN-адрес компьютера). Войдите под своим логином — изменения будут сохраняться в общей базе сразу, без USB-файлов. Автономная Android-сборка нужна, когда сети нет и требуется полностью офлайн-режим с обменом через кабель.</p><div class="divider"></div><div class="meta-list"><span>${OB.icon('lock', 15)} Только локальная сеть</span><span>${OB.icon('wifi', 15)} LAN: тот же компьютер</span><span>${OB.icon('usb', 15)} USB: файлы .orbitasync</span></div></div>`;

    const devInput = root.querySelector('[data-role="sync-device"]');
    root.querySelector('[data-action="export-snapshot"]').onclick = async () => {
      const device = sanitizeDevice(devInput.value); devInput.value = device; try { localStorage.setItem('orbita_sync_device', device); } catch { /* ignore */ }
      try {
        const res = await fetch('/api/usb/export?device=' + encodeURIComponent(device), { headers: { Authorization: 'Bearer ' + OB.token, 'X-Device-Id': OB.deviceId } });
        if (!res.ok) { let msg = 'Не удалось сформировать пакет'; try { msg = (await res.json()).error || msg; } catch { /* ignore */ } throw new Error(msg); }
        const text = await res.text(); const pkg = JSON.parse(text);
        const filename = `orbita-to-android-${me.username}-${stamp()}.orbitasync`;
        OB.download(filename, text, 'application/json');
        lastSummary = `<div class="sync-result ok"><b>${OB.icon('check', 15)} Пакет для Android готов.</b> Задач: ${pkg.data.tasks.length}, заметок: ${pkg.data.notes.length}, событий: ${pkg.data.events.length}. Файл <b>${OB.esc(filename)}</b> сохранён. Скопируйте его на телефон по USB и импортируйте в автономной Android-версии.</div>`;
        root.querySelector('[data-role="sync-result"]').innerHTML = lastSummary;
        OB.success('Пакет для Android сохранён');
      } catch (e) { OB.error(e); }
    };
    root.querySelector('[data-action="import-changes"]').onclick = async () => {
      const file = await OB.pickFile('.orbitasync,.json,application/json'); if (!file) return;
      try {
        const text = await OB.readFile(file); let pkg;
        try { pkg = JSON.parse(text); } catch { throw new Error('Файл повреждён: это не корректный JSON.'); }
        if (!pkg || pkg.format !== 'orbita-usb-sync') throw new Error('Это не файл синхронизации «Орбиты». Выберите файл orbita-from-android-….orbitasync.');
        if (pkg.kind !== 'changes') throw new Error('Ожидался пакет изменений с Android (orbita-from-android-…), а не снимок с компьютера.');
        pkg.deviceId = sanitizeDevice(pkg.deviceId || devInput.value); try { localStorage.setItem('orbita_sync_device', pkg.deviceId); } catch { /* ignore */ }
        const response = await OB.api('POST', '/api/usb/sync', pkg);
        lastResponse = response;
        const result = response.result || {};
        lastSummary = resultSummaryHTML(result, 'Изменения с Android обработаны');
        await OB.refresh();
        const filename = `orbita-to-android-response-${me.username}-${stamp()}.orbitasync`;
        OB.download(filename, JSON.stringify(response, null, 2), 'application/json');
        OB.success('Изменения применены. Пакет-ответ для Android сохранён.');
        serverView(root);
      } catch (e) { OB.error(e); }
    };
    root.querySelector('[data-action="redownload-response"]')?.addEventListener('click', () => { if (lastResponse) { const filename = `orbita-to-android-response-${me.username}-${stamp()}.orbitasync`; OB.download(filename, JSON.stringify(lastResponse, null, 2), 'application/json'); OB.success('Пакет-ответ сохранён'); } });
  }

  /** Импорт на телефоне. Возвращает null, если пользователь отказался заменить чужие данные. */
  OB.importOfflinePackage = async function (pkg) {
    let res;
    try { res = OB.offline.importSnapshot(pkg); }
    catch (e) {
      if (e.status !== 409) throw e;
      const ok = await OB.confirm({ title: 'Заменить данные на телефоне?', html: `${OB.esc(e.message)} Неотправленных изменений: <b>${OB.offline.pendingCount()}</b>. Если продолжить, они будут удалены.`, confirmText: 'Удалить и импортировать' });
      if (!ok) return null;
      res = OB.offline.importSnapshot(pkg, { discard: true });
    }
    if (res.dropped.length) {
      OB.openModal({ title: 'Часть изменений не перенесена', size: 'sm', body: `<div class="confirm-text">Этих записей больше нет в базе или у вас нет к ним доступа, поэтому правки с телефона применить не к чему:<ul style="margin:8px 0 0;padding-left:18px">${res.dropped.slice(0, 30).map(x => `<li>${OB.esc(x)}</li>`).join('')}</ul></div>`, footer: '<button class="btn btn-primary" data-close-modal>Понятно</button>', onMount(el, close) { el.querySelectorAll('[data-close-modal]').forEach(b => b.onclick = () => close()); } });
    }
    return res;
  };

  function offlineView(root) {
    const info = OB.offline.getInfo(); lastSummary = resultSummaryHTML(info.lastResult || lastSummaryResult(), 'Ответ компьютера после прошлой синхронизации');
    root.innerHTML = `
      <div class="page-head"><div><h1>USB-синхронизация</h1><div class="desc">Автономный режим Android. Обменивайтесь изменениями с основной базой на компьютере через USB-кабель, без интернета и локальной сети.</div></div></div>
      ${info.pending ? `<div class="alert alert-warn mb-16">${OB.icon('alert', 17)}<div><b>Есть неотправленные изменения: ${info.pending}.</b> Выгрузите их в файл и перенесите на компьютер. До импорта ответа с компьютера не очищайте локальные данные.</div></div>` : `<div class="alert alert-success mb-16">${OB.icon('check', 17)}<div><b>Неотправленных изменений нет.</b> Если вы только что получили файл-ответ с компьютера, импортируйте его ниже.</div></div>`}
      <div class="sync-flow" style="grid-template-columns:repeat(2,1fr)">
        <div class="sync-step"><div class="num">1</div><h3>Импорт пакета с компьютера</h3><p>Скопируйте на телефон файл <b>orbita-to-android-…orbitasync</b> (или файл-ответ <b>orbita-to-android-response-…</b>) и выберите его здесь. Данные обновятся, а правки, которые компьютер ещё не обработал, останутся на телефоне.</p><button class="btn btn-primary btn-block" data-action="import-snapshot">${OB.icon('upload', 15)} Импортировать файл с компьютера</button></div>
        <div class="sync-step"><div class="num">2</div><h3>Выгрузка изменений для компьютера</h3><p>После работы над задачами, комментариями, заметками и событиями сохраните файл <b>orbita-from-android-…orbitasync</b>, скопируйте его на компьютер по USB и загрузите в Windows-версии в раздел «USB-синхронизация».</p><button class="btn btn-primary btn-block" data-action="export-changes" ${info.pending ? '' : 'disabled'}>${OB.icon('download', 15)} Выгрузить изменения (${info.pending || 0})</button></div>
      </div>
      <div data-role="sync-result">${lastSummary}</div>
      <div class="card card-pad mt-16"><div class="section-title mb-8">${OB.icon('usb', 16)} Параметры автономной копии</div><div class="kv"><span class="k">Пользователь</span><span class="v">${OB.esc(info.identity ? info.identity.username : '')}</span></div><div class="kv"><span class="k">Устройство</span><span class="v">${OB.esc(info.identity ? info.identity.deviceId : '')}</span></div><div class="kv"><span class="k">Последний импорт</span><span class="v">${info.lastImportAt ? OB.fmtDateTime(info.lastImportAt) : '—'}</span></div><div class="kv"><span class="k">Курсор сервера</span><span class="v">${info.identity ? info.identity.serverCursor : '—'}</span></div><div class="kv"><span class="k">Последняя выгрузка</span><span class="v">${info.lastExportAt ? OB.fmtDateTime(info.lastExportAt) : '—'}</span></div><div class="divider"></div><div class="row wrap"><button class="btn btn-sm" data-action="reimport">${OB.icon('refresh', 15)} Импортировать ещё один ответ</button><button class="btn btn-sm btn-danger-soft" data-action="reset-offline">${OB.icon('trash', 14)} Очистить данные на устройстве</button><button class="btn btn-sm" data-action="save-log">${OB.icon('download', 14)} Сохранить лог</button></div><div class="muted small mt-8">Лог — это список ошибок приложения для разбора неполадок. Он хранится только на телефоне и не содержит текстов задач.</div></div>
      <div class="alert alert-info mt-16">${OB.icon('info', 17)}<div>Все ваши правки сначала сохраняются в памяти браузера этого телефона. При выгрузке формируется пакет изменений, а компьютер объединяет его с основной базой. После импорта файла-ответа локальная копия обновляется до состояния базы. Не очищайте данные браузера до передачи изменений.</div></div>`;

    root.querySelectorAll('[data-action="import-snapshot"],[data-action="reimport"]').forEach(b => b.onclick = () => importSnapshotOnAndroid(root));
    root.querySelector('[data-action="export-changes"]').onclick = () => {
      if (!OB.offline.pendingCount()) { OB.toast('Нет изменений для выгрузки — сначала отредактируйте задачи, заметки или события.'); return; }
      try {
        const pkg = OB.offline.exportChanges(); const info2 = OB.offline.getInfo();
        const filename = `orbita-from-android-${info2.identity.username}-${stamp()}.orbitasync`;
        OB.download(filename, JSON.stringify(pkg, null, 2), 'application/json'); OB.offline.markExported(pkg); OB.success('Файл изменений сохранён: ' + filename); offlineView(root);
      } catch (e) { OB.error(e); }
    };
    root.querySelector('[data-action="save-log"]').onclick = () => OB.log.save();
    root.querySelector('[data-action="reset-offline"]').onclick = async () => {
      const ok = await OB.confirm({ title: 'Очистить данные на устройстве?', html: 'Локальная копия на этом телефоне будет удалена без возможности восстановления. Неотправленные изменения тоже исчезнут. Основная база на компьютере не пострадает.', confirmText: 'Очистить данные' }); if (!ok) return;
      OB.offline.reset(); OB.state = null; OB.showOfflineImport && OB.showOfflineImport();
    };
  }
  function lastSummaryResult() { return null; }

  async function importSnapshotOnAndroid(root) {
    const file = await OB.pickFile('.orbitasync,.json,application/json'); if (!file) return;
    try {
      const text = await OB.readFile(file); let pkg;
      try { pkg = JSON.parse(text); } catch { throw new Error('Файл повреждён: это не корректный JSON.'); }
      const firstImport = !OB.state;
      const res = await OB.importOfflinePackage(pkg); if (!res) return;
      OB.state = OB.offline.getState();
      if (res.result) lastSummary = resultSummaryHTML(res.result, 'Ответ компьютера на изменения с Android');
      if (firstImport) { OB.success('Данные с компьютера загружены. Добро пожаловать в «Орбиту»!'); location.hash = '#/dashboard'; OB.bootFromOffline && OB.bootFromOffline(); return; }
      OB.success(res.kept ? `Данные загружены. Неотправленных изменений сохранено: ${res.kept}` : 'Данные с компьютера загружены'); offlineView(root);
    } catch (e) { OB.error(e); }
  }

  function render(root) {
    if (OB.mode === 'offline') offlineView(root); else serverView(root);
  }
  OB.views.sync = { render };
})();
