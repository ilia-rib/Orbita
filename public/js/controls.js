// Общие элементы форм: выбор нескольких людей и групп, палитра со значком, файлы.
(function () {
  'use strict';
  const OB = window.Orbita;

  // ---------- выбор нескольких значений ----------
  /** items: [{ value, label, html?, disabled? }]. Выбранные значения читает OB.readPicker. */
  OB.pickerHTML = function (name, items, selected, { empty = 'Не выбрано', disabled = false, attrs = '', open = false } = {}) {
    const chosen = (selected || []).map(String);
    const sorted = items.filter(i => chosen.includes(String(i.value))).sort((a, b) => chosen.indexOf(String(a.value)) - chosen.indexOf(String(b.value))).concat(items.filter(i => !chosen.includes(String(i.value))));
    const label = sorted.filter(i => chosen.includes(String(i.value))).map(i => i.label).join(', ');
    if (disabled) return `<div class="picker picker-static" data-picker="${name}" ${attrs}>${OB.esc(label || empty)}</div>`;
    return `<details class="picker" data-picker="${name}" data-empty="${OB.esc(empty)}" ${attrs} ${open ? 'open' : ''}><summary><span data-picker-label>${OB.esc(label || empty)}</span></summary><div class="picker-list">
      ${items.length > 8 ? '<input class="input input-sm" data-picker-search placeholder="Найти…" aria-label="Найти">' : ''}
      ${sorted.map(i => `<label class="checkbox" data-picker-item="${OB.esc(i.label.toLowerCase())}"><input type="checkbox" data-picker-value value="${OB.esc(i.value)}" data-label="${OB.esc(i.label)}" ${chosen.includes(String(i.value)) ? 'checked' : ''} ${i.disabled ? 'disabled' : ''}>${i.html || `<span>${OB.esc(i.label)}</span>`}</label>`).join('') || '<span class="muted small">Выбирать пока не из чего.</span>'}</div></details>`;
  };
  OB.readPicker = function (root, name) {
    const el = root.querySelector(`[data-picker="${name}"]`); if (!el || el.classList.contains('picker-static')) return undefined;
    // Порядок отметок сохраняется: первый отмеченный исполнитель — основной.
    return Array.from(el.querySelectorAll('[data-picker-value]:checked')).sort((a, b) => (Number(a.dataset.order) || 0) - (Number(b.dataset.order) || 0)).map(i => (Number.isNaN(Number(i.value)) ? i.value : Number(i.value)));
  };
  let order = 0;
  document.addEventListener('change', (e) => {
    const box = e.target.closest && e.target.closest('[data-picker-value]'); if (!box) return;
    if (box.checked) box.dataset.order = ++order;
    const picker = box.closest('.picker');
    picker.querySelector('[data-picker-label]').textContent = OB.readPicker(picker.parentElement, picker.dataset.picker).map(v => picker.querySelector(`[data-picker-value][value="${v}"]`).dataset.label).join(', ') || picker.dataset.empty;
  });
  document.addEventListener('input', (e) => {
    if (!e.target.matches || !e.target.matches('[data-picker-search]')) return;
    const q = e.target.value.trim().toLowerCase();
    e.target.closest('.picker').querySelectorAll('[data-picker-item]').forEach(i => i.classList.toggle('hidden', !i.dataset.pickerItem.includes(q)));
  });
  const userItem = (u, note = '') => ({ value: u.id, label: u.display_name, html: `${OB.avatar(u, 'sm')}<span>${OB.esc(u.display_name)}${note ? ` <span class="muted small">${OB.esc(note)}</span>` : ''}</span>` });
  OB.userItems = (users) => users.map(u => userItem(u, '@' + u.username));
  OB.groupItems = (groups) => groups.map(g => ({ value: g.id, label: g.name, html: `<span class="dot-lg" style="background:${OB.esc(g.color)}"></span><span>${OB.esc(g.name)} <span class="muted small">${OB.groupUserIds(g.id).length} чел.</span></span>` }));
  /** Кого можно назначить: активные пользователи, кроме читателей. Уже назначенные остаются в списке. */
  OB.assigneeItems = function (pid, selected = []) {
    const readers = new Set(OB.projectMembers(pid).filter(m => m.role === 'reader').map(m => m.user_id));
    return OB.userItems(OB.state.users.filter(u => selected.includes(u.id) || (u.active && u.role !== 'reader' && !readers.has(u.id))));
  };

  // ---------- ФИО ----------
  /** Поля имени. Отображаемое имя следует за именем и фамилией, пока его не изменили вручную. */
  OB.nameFieldsHTML = function (u, { display = true } = {}) {
    const f = (key, label, hint, max = 80) => `<div class="field"><label>${label}</label><input class="input" data-name="${key}" value="${OB.esc((u && u[key]) || '')}" placeholder="${hint}" maxlength="${max}" autocomplete="off"></div>`;
    return f('last_name', 'Фамилия', 'Иванов') + f('first_name', 'Имя', 'Иван') + f('middle_name', 'Отчество', 'Иванович')
      + (display ? f('display_name', 'Отображаемое имя', 'Имя и фамилия', 170) : '');
  };
  OB.bindNames = function (root) {
    const get = (k) => root.querySelector(`[data-name="${k}"]`), display = get('display_name'); if (!display) return;
    const auto = () => [get('first_name').value.trim(), get('last_name').value.trim()].filter(Boolean).join(' ');
    let last = auto();
    for (const k of ['first_name', 'last_name']) get(k).addEventListener('input', () => { if (!display.value.trim() || display.value.trim() === last) display.value = auto(); last = auto(); });
    display.addEventListener('blur', () => { if (!display.value.trim()) display.value = auto(); });
  };
  OB.readNames = (root) => Object.fromEntries(Array.from(root.querySelectorAll('[data-name]')).map(i => [i.dataset.name, i.value.trim()]));

  // ---------- палитра и значок ----------
  OB.paletteHTML = function (name, value) {
    const v = String(value || OB.USER_COLORS[0]).toLowerCase(), colors = OB.USER_COLORS.includes(v) ? OB.USER_COLORS : [v, ...OB.USER_COLORS];
    return `<div class="palette" role="radiogroup" aria-label="Цвет">${colors.map(c => `<label title="${OB.esc(c)}"><input type="radio" name="${name}" value="${OB.esc(c)}" ${c === v ? 'checked' : ''}><span style="background:${OB.esc(c)}"></span></label>`).join('')}</div>`;
  };
  OB.readPalette = (root, name) => { const i = root.querySelector(`input[name="${name}"]:checked`); return i ? i.value : undefined; };

  /** Уменьшает картинку до квадрата 96×96: значки передаются вместе со всеми данными, большие замедлили бы работу. */
  async function shrink(file) {
    const url = await OB.readFile(file, 'dataurl');
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('Не удалось открыть изображение. Подойдут PNG, JPEG и WebP.')); i.src = url; });
    const size = 96, side = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement('canvas'); c.width = c.height = size;
    if (!side) throw new Error('В этом файле нет изображения.');
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, size, size);
    g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    return c.toDataURL('image/jpeg', 0.88);
  }
  OB.avatarFieldHTML = (value) => `<div class="row gap-8 wrap" data-avatar-field data-value="${OB.esc(value || '')}"><span class="avatar lg" data-avatar-preview>${value ? `<img src="${OB.esc(value)}" alt="">` : ''}</span><button type="button" class="btn btn-sm" data-avatar-pick>${OB.icon('upload', 14)} Загрузить изображение</button><button type="button" class="btn btn-sm btn-ghost ${value ? '' : 'hidden'}" data-avatar-clear>Убрать</button></div>`;
  OB.bindAvatarField = function (root) {
    const el = root.querySelector('[data-avatar-field]'); if (!el) return;
    const set = (v) => { el.dataset.value = v; el.querySelector('[data-avatar-preview]').innerHTML = v ? `<img src="${OB.esc(v)}" alt="">` : ''; el.querySelector('[data-avatar-clear]').classList.toggle('hidden', !v); };
    el.querySelector('[data-avatar-pick]').onclick = async () => { const f = await OB.pickFile('image/png,image/jpeg,image/webp'); if (!f) return; try { set(await shrink(f)); } catch (e) { OB.error(e); } };
    el.querySelector('[data-avatar-clear]').onclick = () => set('');
  };
  OB.readAvatar = (root) => root.querySelector('[data-avatar-field]').dataset.value;

  // ---------- файлы ----------
  const MAX_FILE = 50 * 1024 * 1024;
  const fmtSize = (n) => (n < 1024 ? `${n} Б` : n < 1048576 ? `${Math.round(n / 1024)} КБ` : `${(n / 1048576).toFixed(1)} МБ`);
  OB.fmtSize = fmtSize;
  /** target: { project_id } или { task_id, project_id }. */
  // Картинки из комментариев показываются в самих комментариях.
  OB.filesOf = (target) => (OB.state.attachments || []).filter(a => (target.task_id ? a.task_id === target.task_id && !a.comment_id : a.project_id === target.project_id && !a.task_id));
  OB.filesHTML = function (target) {
    const files = OB.filesOf(target), offline = OB.mode === 'offline', me = OB.me();
    return `<div data-files>${files.map(a => { const u = OB.user(a.user_id); return `<div class="file-row">${OB.icon('file', 17)}<div class="grow" style="min-width:0"><div class="strong ellipsis">${OB.esc(a.name)}</div><div class="muted small">${fmtSize(a.size)} · ${OB.esc(u ? u.display_name : 'Пользователь удалён')} · ${OB.fmtDateTime(a.created_at)}</div></div>
      ${offline ? '' : `<button class="btn btn-sm" data-file-get="${a.id}">${OB.icon('download', 14)} Скачать</button>`}${!offline && (OB.canManage(a.project_id) || (a.user_id === me.id && OB.canEdit(a.project_id))) ? `<button class="icon-btn" data-file-del="${a.id}" title="Удалить файл" aria-label="Удалить файл" style="color:var(--danger)">${OB.icon('trash', 15)}</button>` : ''}</div>`; }).join('') || '<div class="muted small" style="padding:10px 0">Файлов пока нет.</div>'}
      ${offline ? '<div class="muted small mt-8">Содержимое файлов остаётся на компьютере: на телефоне виден только их список.</div>' : OB.canEdit(target.project_id) ? `<button class="btn btn-soft mt-12" data-file-add>${OB.icon('upload', 15)} Добавить файлы</button><span class="muted small" style="margin-left:8px">До 50 МБ каждый</span>` : ''}</div>`;
  };
  OB.bindFiles = function (root, target, onChange) {
    const box = root.querySelector('[data-files]'); if (!box) return;
    const headers = { Authorization: 'Bearer ' + OB.token, 'X-Device-Id': OB.deviceId };
    const failed = async (res) => { let m = `Ошибка запроса (${res.status})`; try { m = (await res.json()).error || m; } catch { /* ответ без описания */ } return new Error(m); };
    box.querySelector('[data-file-add]')?.addEventListener('click', async (e) => {
      const files = await OB.pickFile('', true); if (!files.length) return;
      const btn = e.target.closest('button') || e.target; btn.disabled = true;
      try {
        for (const f of files) {
          if (f.size > MAX_FILE) throw new Error(`«${f.name}» больше 50 МБ`);
          const q = new URLSearchParams({ name: f.name, ...(target.task_id ? { task_id: target.task_id } : { project_id: target.project_id }) });
          const res = await fetch('/api/attachments?' + q, { method: 'POST', headers: { ...headers, 'Content-Type': f.type || 'application/octet-stream' }, body: f });
          if (!res.ok) throw await failed(res);
        }
        OB.success(files.length > 1 ? 'Файлы добавлены' : 'Файл добавлен');
      } catch (err) { OB.error(err); }
      await OB.refresh().catch(OB.error); onChange();
    });
    box.querySelectorAll('[data-file-get]').forEach(b => b.onclick = async () => {
      const a = OB.state.attachments.find(x => x.id === Number(b.dataset.fileGet));
      try { const res = await fetch('/api/attachments/' + a.id, { headers }); if (!res.ok) throw await failed(res); OB.download(a.name, await res.blob()); } catch (e) { OB.error(e); }
    });
    box.querySelectorAll('[data-file-del]').forEach(b => b.onclick = async () => {
      const a = OB.state.attachments.find(x => x.id === Number(b.dataset.fileDel));
      if (!await OB.confirm({ title: 'Удалить файл?', text: `Файл «${a.name}» будет удалён без возможности восстановления.`, confirmText: 'Удалить' })) return;
      try { await OB.api('DELETE', '/api/attachments/' + a.id); await OB.refresh(); onChange(); } catch (e) { OB.error(e); }
    });
  };

  // ---------- видимость ----------
  /** Список пользователей и групп, которым открыта запись. */
  OB.viewersHTML = function (item, { users, groups }) {
    return `<div class="form-grid"><div class="field"><label>Пользователи</label>${OB.pickerHTML('viewer-users', OB.userItems(users), item.viewer_user_ids, { empty: 'Никто не выбран' })}</div>
      <div class="field"><label>Группы</label>${OB.pickerHTML('viewer-groups', OB.groupItems(groups), item.viewer_group_ids, { empty: 'Группы не выбраны' })}</div></div>`;
  };
  OB.readViewers = (root) => ({ viewer_user_ids: OB.readPicker(root, 'viewer-users') || [], viewer_group_ids: OB.readPicker(root, 'viewer-groups') || [] });
})();
