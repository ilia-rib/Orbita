(function () {
  'use strict';
  const OB = window.Orbita;
  const state = { search: '', color: '' };

  const canEditNote = (n) => n.user_id === OB.me().id || OB.isAdmin();
  const VISIBILITY = [{ value: 'private', label: 'Только мне' }, { value: 'shared', label: 'Выбранным людям и группам' }, { value: 'all', label: 'Всем пользователям' }];

  function visibleNotes() {
    let list = OB.state.notes.slice().sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updated_at.localeCompare(a.updated_at));
    if (state.color) list = list.filter(n => n.color === state.color);
    const q = state.search.trim().toLowerCase();
    if (q) list = list.filter(n => `${n.title} ${n.body}`.toLowerCase().includes(q));
    return list;
  }

  function render(root) {
    const list = visibleNotes(); const me = OB.me();
    root.innerHTML = `
      <div class="page-head"><div><h1>Заметки</h1><div class="desc">Заметки, идеи и договорённости. По умолчанию их видите только вы, но можно открыть их выбранным людям, группам или всем. Закрепляйте важное, задавайте дату — заметка появится в календаре и попадёт в экспорт .ics.</div></div><div class="page-actions"><button class="btn btn-primary" data-action="new-note">${OB.icon('plus', 16)} Новая заметка</button></div></div>
      <div class="filter-bar"><div class="search-box"><span class="icon">${OB.icon('search', 15)}</span><input class="input" data-role="note-search" placeholder="Поиск по заметкам…" value="${OB.esc(state.search)}"></div>
        <div class="color-swatches">${OB.NOTE_COLORS.map(c => `<button class="color-swatch ${state.color === c ? 'active' : ''}" style="background:${c}" data-filter-color="${c}" title="Фильтр по цвету" aria-label="Фильтр по цвету"></button>`).join('')}<button class="btn btn-ghost btn-sm" data-filter-color="">Все цвета</button></div>
        <span class="filter-count">Заметок: <b>${list.length}</b></span></div>
      ${list.length ? `<div class="notes-grid">${list.map(n => { const u = OB.user(n.user_id); return `<article class="note-card ${n.pinned ? 'pinned' : ''}" data-note-id="${n.id}" style="background:${OB.esc(n.color || '#fff7d6')}">
        ${canEditNote(n) ? `<button class="pin-btn ${n.pinned ? 'active' : ''}" data-pin-note="${n.id}" title="${n.pinned ? 'Открепить' : 'Закрепить'}">${OB.icon('pin', 15)}</button>` : ''}
        <h4>${OB.esc(n.title)}</h4>${n.body ? `<div class="body">${OB.esc(n.body)}</div>` : ''}
        <div class="note-foot"><span>${n.event_at ? `${OB.icon('calendar', 12)} ${OB.fmtDate(n.event_at, { year: n.event_at.slice(0, 4) !== String(new Date().getFullYear()) })} · ` : ''}${OB.timeAgo(n.updated_at)}</span><span>${n.visibility && n.visibility !== 'private' ? `<span title="${n.visibility === 'all' ? 'Видна всем' : 'Видна выбранным'}">${OB.icon('users', 12)}</span> ` : ''}${n.user_id !== me.id ? OB.esc(u ? u.display_name : '') : ''}</span></div>
      </article>`; }).join('')}</div>`
      : OB.emptyState('notes', state.search || state.color ? 'Заметки не найдены' : 'Заметок пока нет', state.search || state.color ? 'Попробуйте изменить поисковый запрос или сбросить фильтр по цвету.' : 'Записывайте мысли, решения встреч и важные детали. Заметку можно привязать к дате и увидеть в календаре.', `<button class="btn btn-primary mt-8" data-action="new-note-or-reset">${OB.icon('plus', 15)} ${state.search || state.color ? 'Сбросить фильтр' : 'Создать заметку'}</button>`)}`;

    const searchInput = root.querySelector('[data-role="note-search"]');
    searchInput.oninput = OB.debounce(() => { state.search = searchInput.value; render(root); const inp = root.querySelector('[data-role="note-search"]'); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } }, 260);
    root.querySelectorAll('[data-filter-color]').forEach(b => b.onclick = () => { state.color = b.dataset.filterColor; render(root); });
    root.querySelectorAll('[data-action="new-note"]').forEach(b => b.onclick = () => openNoteEditor(null));
    root.querySelector('[data-action="new-note-or-reset"]')?.addEventListener('click', () => { if (state.search || state.color) { state.search = ''; state.color = ''; render(root); } else openNoteEditor(null); });
    root.querySelectorAll('[data-pin-note]').forEach(b => b.onclick = async (e) => {
      e.stopPropagation(); const n = OB.state.notes.find(x => x.id === Number(b.dataset.pinNote)); if (!n) return;
      try { await OB.api('PATCH', '/api/notes/' + n.id, { pinned: !n.pinned }); await OB.refresh(); render(root); } catch (err) { OB.error(err); }
    });
    root.querySelectorAll('[data-note-id]').forEach(card => card.onclick = (e) => { if (e.target.closest('[data-pin-note]')) return; openNoteEditor(Number(card.dataset.noteId)); });
  }

  function openNoteEditor(noteId, defaults = {}) {
    const me = OB.me(); const existing = noteId ? OB.state.notes.find(n => n.id === noteId) : null;
    const editable = !existing || canEditNote(existing), offline = OB.mode === 'offline';
    const initial = existing || { title: '', body: '', color: defaults.color || '#fff7d6', pinned: false, event_at: defaults.event_at || '', task_id: defaults.task_id || null };
    const chosen = { color: initial.color || '#fff7d6' };
    const colors = OB.NOTE_COLORS.includes(chosen.color) ? OB.NOTE_COLORS : [chosen.color, ...OB.NOTE_COLORS];
    const ref = OB.openModal({
      title: existing ? 'Заметка' : 'Новая заметка', size: 'lg', sub: existing ? `Автор: ${OB.esc(OB.user(existing.user_id)?.display_name || '')} · изменена ${OB.timeAgo(existing.updated_at)}` : '',
      body: `<div class="form-grid">
        <div class="field span-2"><label>Заголовок <span class="req">*</span></label><input class="input" data-n-title value="${OB.esc(initial.title)}" placeholder="О чём заметка?" maxlength="200"></div>
        <div class="field span-2"><label>Текст</label><textarea class="textarea" data-n-body rows="8" placeholder="Свободный текст заметки…">${OB.esc(initial.body || '')}</textarea></div>
        <div class="field span-2"><label>Цвет заметки</label><div class="color-swatches">${colors.map(c => `<button type="button" class="color-swatch ${c === chosen.color ? 'active' : ''}" style="background:${c}" data-n-color="${c}" aria-label="Цвет заметки"></button>`).join('')}</div></div>
        <div class="field"><label>Дата в календаре</label><input type="date" class="input" data-n-date value="${OB.esc(initial.event_at || '')}"><span class="hint">Необязательно. Заметка появится в календаре и экспорте .ics.</span></div>
        <div class="field"><label>Закрепление</label><label class="checkbox" style="height:38px"><input type="checkbox" data-n-pinned ${initial.pinned ? 'checked' : ''}><span>Закрепить вверху списка</span></label></div>
        ${editable ? `<div class="field span-2"><label>Кому видна заметка</label><select class="select" data-n-visibility ${offline ? 'disabled' : ''}>${OB.optionsHTML(VISIBILITY, initial.visibility || 'private')}</select>${offline ? '<span class="hint">Видимость меняется на компьютере.</span>' : '<span class="hint">Другие смогут только читать заметку.</span>'}</div>
        <div class="span-2 ${!offline && initial.visibility === 'shared' ? '' : 'hidden'}" data-n-viewers>${OB.viewersHTML(initial, { users: OB.activeUsers().filter(u => u.id !== (existing ? existing.user_id : me.id)), groups: OB.state.user_groups || [] })}</div>` : ''}
        </div>
        <div class="modal-foot" style="padding:16px 0 0;margin-top:16px;border-top:1px solid var(--line)">${existing && editable ? `<button class="btn btn-danger-soft left" data-n-delete>${OB.icon('trash', 14)} Удалить</button>` : ''}<button class="btn" data-close-modal>${editable ? 'Отмена' : 'Закрыть'}</button>${editable ? `<button class="btn btn-primary" data-n-save>${OB.icon('save', 15)} Сохранить</button>` : ''}</div>`,
      onMount(el, close) {
        if (!editable) { el.querySelectorAll('input, textarea, select, [data-n-color]').forEach(i => { i.disabled = true; }); return; }
        const vis = el.querySelector('[data-n-visibility]'); vis.onchange = () => el.querySelector('[data-n-viewers]').classList.toggle('hidden', vis.value !== 'shared');
        el.querySelectorAll('[data-n-color]').forEach(b => b.onclick = () => { chosen.color = b.dataset.nColor; el.querySelectorAll('[data-n-color]').forEach(x => x.classList.toggle('active', x === b)); });
        el.querySelector('[data-n-save]').onclick = async () => {
          const title = el.querySelector('[data-n-title]').value.trim(); if (!title) { OB.toast('Укажите заголовок заметки', 'error'); return; }
          const body = { title, body: el.querySelector('[data-n-body]').value, color: chosen.color, pinned: el.querySelector('[data-n-pinned]').checked, event_at: el.querySelector('[data-n-date]').value || null };
          if (!offline) Object.assign(body, { visibility: vis.value }, OB.readViewers(el));
          if (defaults.task_id) body.task_id = defaults.task_id;
          try { if (existing) await OB.api('PATCH', '/api/notes/' + existing.id, body); else await OB.api('POST', '/api/notes', body); await OB.refresh(); close(); OB.success('Заметка сохранена'); OB.rerender && OB.rerender(); } catch (e) { OB.error(e); }
        };
        el.querySelector('[data-n-delete]')?.addEventListener('click', async () => {
          const ok = await OB.confirm({ title: 'Удалить заметку?', text: `Заметка «${existing.title}» будет удалена.`, confirmText: 'Удалить' }); if (!ok) return;
          try { await OB.api('DELETE', '/api/notes/' + existing.id); await OB.refresh(); close(); OB.success('Заметка удалена'); OB.rerender && OB.rerender(); } catch (e) { OB.error(e); }
        });
        setTimeout(() => el.querySelector('[data-n-title]')?.focus(), 60);
      },
    });
    void ref; void me;
  }
  OB.openNoteEditor = openNoteEditor;
  OB.views.notes = { render };
})();
