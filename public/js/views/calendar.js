(function () {
  'use strict';
  const OB = window.Orbita;
  const state = { year: new Date().getFullYear(), month: new Date().getMonth(), selected: OB.today(), layers: { tasks: true, planned: true, events: true, notes: true } };
  const MAX_CHIPS = 3;
  const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

  function pad(n) { return String(n).padStart(2, '0'); }
  function dateStr(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function toLocalInput(iso) { if (!iso) return ''; const d = new Date(iso); if (Number.isNaN(d.getTime())) return ''; return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; }
  function fromInput(val) { if (!val) return null; const d = new Date(val); return Number.isNaN(d.getTime()) ? null : d.toISOString(); }
  function timeOf(iso) { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : `${pad(d.getHours())}:${pad(d.getMinutes())}`; }

  function buildEntries() {
    OB.calMonthEntries = OB.calMonthEntries || {};
  }
  function dayEntries(ds) {
    const out = [];
    if (state.layers.tasks) {
      for (const t of OB.state.tasks) if (!t.archived && t.due_date === ds) out.push({ kind: 'task', id: t.id, label: `${t.key} · ${t.title}`, time: '', sort: 1, data: t });
    }
    if (state.layers.planned) {
      for (const t of OB.state.tasks) {
        if (t.archived) continue;
        if (t.start_date === ds) out.push({ kind: 'planned', id: t.id, label: `Старт: ${t.title}`, time: '', sort: 2, data: t });
        if (t.planned_date === ds && t.planned_date !== t.due_date) out.push({ kind: 'planned', id: t.id, label: `План: ${t.title}`, time: '', sort: 3, data: t });
      }
    }
    if (state.layers.events) for (const e of OB.state.events) { const es = String(e.start_at).slice(0, 10); if (es === ds) out.push({ kind: 'event', id: e.id, label: e.title, time: e.all_day ? '' : timeOf(e.start_at), sort: 0, data: e }); }
    if (state.layers.notes) for (const n of OB.state.notes) if (n.event_at === ds) out.push({ kind: 'note', id: n.id, label: n.title, time: '', sort: 4, data: n });
    return out.sort((a, b) => (a.sort - b.sort) || a.time.localeCompare(b.time));
  }
  function chipClass(e) {
    if (e.kind === 'task') return `task ${OB.isDone(e.data) ? 'done' : OB.isOverdue(e.data) ? 'overdue' : ''}`;
    if (e.kind === 'planned') return 'planned';
    return e.kind;
  }

  function render(root) {
    const today = OB.today(); const cur = new Date(state.year, state.month, 1);
    const firstOffset = (cur.getDay() + 6) % 7; // Monday first
    const start = new Date(state.year, state.month, 1 - firstOffset);
    const days = [];
    for (let i = 0; i < 42; i++) { const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i); days.push({ d, ds: dateStr(d), inMonth: d.getMonth() === state.month, today: dateStr(d) === today }); }
    if (!days.some(x => x.ds === state.selected)) state.selected = today;
    const selected = OB.parseDate(state.selected);
    const selectedEntries = dayEntries(state.selected);
    const monthLabel = `${OB.MONTHS[state.month]} ${state.year}`;
    const layerDefs = [['tasks', 'Сроки задач'], ['planned', 'Плановые даты'], ['events', 'События'], ['notes', 'Заметки']];

    root.innerHTML = `
      <div class="page-head"><div><h1>Календарь</h1><div class="desc">Сроки задач, плановые даты, события и заметки — в одном месячном представлении. Отмечайте задачи и выгружайте их в календарь телефона одним файлом .ics.</div></div>
        <div class="page-actions"><button class="btn" data-action="export-cal">${OB.icon('downloadCloud', 15)} В календарь устройства</button><button class="btn" data-action="new-event">${OB.icon('plus', 15)} Событие</button><button class="btn btn-primary" data-action="new-task">${OB.icon('tasks', 15)} Задача</button></div></div>
      <div class="cal-toolbar">
        <button class="btn btn-icon" data-action="prev-month" title="Предыдущий месяц">${OB.icon('chevronLeft', 17)}</button><button class="btn btn-icon" data-action="next-month" title="Следующий месяц">${OB.icon('chevronRight', 17)}</button><button class="btn btn-sm" data-action="today">Сегодня</button>
        <div class="cal-title">${monthLabel}</div>
        <div class="cal-layers">${layerDefs.map(([k, l]) => `<label><input type="checkbox" data-layer="${k}" ${state.layers[k] ? 'checked' : ''}>${l}</label>`).join('')}</div>
      </div>
      <div class="calendar-shell"><div class="calendar-scroll"><div class="calendar-grid">
        ${WEEKDAYS.map(w => `<div class="cal-weekday">${w}</div>`).join('')}
        ${days.map(d => { const entries = dayEntries(d.ds); return `<div class="cal-day ${d.inMonth ? '' : 'other-month'} ${d.today ? 'today' : ''} ${d.ds === state.selected ? 'selected' : ''}" data-day="${d.ds}">
          <div class="cal-day-head"><span class="cal-daynum">${d.d.getDate()}</span><button class="cal-day-add" data-add-event-day="${d.ds}" title="Создать событие в этот день" aria-label="Создать событие">${OB.icon('plus', 13)}</button></div>
          ${entries.slice(0, MAX_CHIPS).map(e => `<button class="cal-chip ${chipClass(e)}" data-entry-kind="${e.kind}" data-entry-id="${e.id}" title="${OB.esc(e.label)}">${e.time ? `<span style="opacity:.7">${e.time}</span>` : ''}<span style="overflow:hidden;text-overflow:ellipsis">${OB.esc(e.label)}</span></button>`).join('')}
          ${entries.length > MAX_CHIPS ? `<button class="cal-more" data-more-day="${d.ds}">Ещё ${entries.length - MAX_CHIPS}…</button>` : ''}
        </div>`; }).join('')}
      </div></div></div>
      <div class="cal-agenda">
        <section class="card card-pad"><div class="row between mb-12"><div><div class="eyebrow">Повестка дня</div><div class="section-title mt-4">${selected ? `${selected.getDate()} ${OB.MONTHS[selected.getMonth()]} ${selected.getFullYear()}` : state.selected}${state.selected === today ? ' · сегодня' : ''}</div></div><div class="row gap-6"><button class="btn btn-sm" data-action="new-note-day">${OB.icon('notes', 13)} Заметка</button><button class="btn btn-sm" data-action="new-event">${OB.icon('plus', 13)} Событие</button><button class="btn btn-sm btn-primary" data-action="new-task">${OB.icon('plus', 13)} Задача</button></div></div>
          <div class="cal-agenda-list">${selectedEntries.length ? selectedEntries.map(e => `<div class="cal-agenda-item" data-entry-kind="${e.kind}" data-entry-id="${e.id}"><span class="time">${e.kind === 'task' ? OB.icon('tasks', 15) : e.kind === 'event' ? OB.icon('calendar', 15) : e.kind === 'note' ? OB.icon('notes', 15) : OB.icon('flag', 15)} ${e.time || ''}</span><div class="grow"><div class="strong" style="font-size:12.5px;${e.kind === 'task' && OB.isDone(e.data) ? 'text-decoration:line-through;color:var(--muted)' : ''}">${OB.esc(e.label)}</div><div class="muted small">${e.kind === 'task' ? `${OB.esc(OB.project(e.data.project_id)?.name || '')} · ${OB.esc(OB.status(e.data.status_id)?.name || '')}` : e.kind === 'event' ? `${e.data.location ? OB.esc(e.data.location) + ' · ' : ''}${e.data.all_day ? 'Весь день' : (timeOf(e.data.start_at) + (e.data.end_at ? '–' + timeOf(e.data.end_at) : ''))}` : e.kind === 'note' ? 'Заметка с датой' : `Проект «${OB.esc(OB.project(e.data.project_id)?.name || '')}»`}</div></div>${e.kind === 'task' ? OB.statusChip(OB.status(e.data.status_id)) : ''}</div>`).join('') : `<div class="empty-state" style="padding:20px 8px"><p>На этот день пока ничего не запланировано.</p></div>`}</div>
        </section>
        <section class="card card-pad"><div class="eyebrow mb-8">Как это работает на Android</div><div class="section-title mb-8">Календарь без интернета</div><p class="muted small" style="line-height:1.65">Нажмите «В календарь устройства», отметьте нужные задачи и события — «Орбита» сформирует стандартный файл <b>.ics</b>. На Android откройте его или выберите «Поделиться → Календарь», и события автоматически добавятся в выбранный вами локальный календарь. Файл также можно отправить по USB.</p><div class="divider"></div><div class="meta-list"><span>${OB.icon('lock', 14)} Без интернета</span><span>${OB.icon('calendar', 14)} Совместимо с Google Календарём, Samsung Calendar и другими</span></div></section>
      </div>`;

    root.querySelector('[data-action="prev-month"]').onclick = () => { state.month--; if (state.month < 0) { state.month = 11; state.year--; } render(root); };
    root.querySelector('[data-action="next-month"]').onclick = () => { state.month++; if (state.month > 11) { state.month = 0; state.year++; } render(root); };
    root.querySelector('[data-action="today"]').onclick = () => { const d = new Date(); state.year = d.getFullYear(); state.month = d.getMonth(); state.selected = OB.today(); render(root); };
    root.querySelectorAll('[data-layer]').forEach(cb => cb.onchange = () => { state.layers[cb.dataset.layer] = cb.checked; render(root); });
    root.querySelectorAll('.cal-day').forEach(day => day.onclick = (e) => { if (e.target.closest('[data-add-event-day],[data-entry-kind],[data-more-day]')) return; state.selected = day.dataset.day; render(root); });
    root.querySelectorAll('[data-add-event-day]').forEach(b => b.onclick = (e) => { e.stopPropagation(); openEventEditor(null, b.dataset.addEventDay, () => OB.rerender()); });
    root.querySelectorAll('[data-more-day]').forEach(b => b.onclick = (e) => { e.stopPropagation(); state.selected = b.dataset.moreDay; render(root); window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }); });
    root.querySelectorAll('[data-entry-kind]').forEach(el => el.onclick = (e) => { e.stopPropagation(); openEntry(el.dataset.entryKind, Number(el.dataset.entryId)); });
    root.querySelectorAll('[data-action="new-event"]').forEach(b => b.onclick = () => openEventEditor(null, state.selected, () => OB.rerender()));
    root.querySelectorAll('[data-action="new-task"]').forEach(b => b.onclick = () => OB.openTask(null, { dueDate: state.selected, onChanged: () => OB.rerender() }));
    root.querySelectorAll('[data-action="new-note-day"]').forEach(b => b.onclick = () => { if (OB.openNoteEditor) OB.openNoteEditor(null, { event_at: state.selected }); });
    root.querySelector('[data-action="export-cal"]').onclick = () => openCalendarExport(root);
  }

  function openEntry(kind, id) {
    if (kind === 'task' || kind === 'planned') { OB.openTask(id, { onChanged: () => OB.rerender() }); return; }
    if (kind === 'event') { openEventEditor(id, null, () => OB.rerender()); return; }
    if (kind === 'note' && OB.openNoteEditor) OB.openNoteEditor(id);
  }

  function openEventEditor(eventId, defaultDate, onSaved) {
    const e = eventId ? OB.state.events.find(x => x.id === eventId) : null;
    const allDayDefault = !e || e.all_day;
    let allDay = e ? e.all_day : true;
    const dateVal = defaultDate || (e ? String(e.start_at).slice(0, 10) : OB.today());
    const startDefault = e ? (e.all_day ? String(e.start_at).slice(0, 10) : toLocalInput(e.start_at)) : (defaultDate ? defaultDate : OB.today());
    const endDefault = e && e.end_at ? (e.all_day ? String(e.end_at).slice(0, 10) : toLocalInput(e.end_at)) : '';
    const ref = OB.openModal({
      title: e ? 'Событие' : 'Новое событие', size: 'lg', sub: 'Событие сохраняется в календаре «Орбиты» и может быть выгружено в календарь телефона',
      body: `<div class="form-grid">
        <div class="field span-2"><label>Название <span class="req">*</span></label><input class="input" data-e-title value="${OB.esc(e ? e.title : '')}" placeholder="Например, Планёрка команды" maxlength="200"></div>
        <div class="field span-2"><label class="checkbox"><input type="checkbox" data-e-allday ${allDay ? 'checked' : ''}><span>Событие на весь день</span></label></div>
        <div class="field"><label>${allDay ? 'Дата' : 'Начало'}</label><input class="input" type="${allDay ? 'date' : 'datetime-local'}" data-e-start value="${OB.esc(allDay ? startDefault.slice(0, 10) : startDefault)}"></div>
        <div class="field ${allDay ? 'hidden' : ''}" data-e-end-wrap><label>Окончание</label><input class="input" type="datetime-local" data-e-end value="${OB.esc(allDay ? '' : endDefault)}"></div>
        <div class="field"><label>Место</label><input class="input" data-e-location value="${OB.esc(e ? e.location : '')}" placeholder="Переговорная, офис, адрес…" maxlength="300"></div>
        <div class="field"><label>Цвет</label><input type="color" class="input" data-e-color value="${OB.esc(e ? e.color : '#0d9488')}" style="padding:3px;height:38px"></div>
        <div class="field span-2"><label>Описание</label><textarea class="textarea" data-e-desc rows="3">${OB.esc(e ? e.description : '')}</textarea></div>
      </div>
      <div class="modal-foot" style="padding:16px 0 0;margin-top:16px;border-top:1px solid var(--line)">${e ? `<button class="btn btn-danger-soft left" data-e-delete>${OB.icon('trash', 14)} Удалить</button>` : ''}<button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-e-save>${OB.icon('save', 15)} Сохранить</button></div>`,
      onMount(el, close) {
        const start = el.querySelector('[data-e-start]'); const endWrap = el.querySelector('[data-e-end-wrap]'); const end = el.querySelector('[data-e-end]'); const allCb = el.querySelector('[data-e-allday]');
        function switchAllDay() {
          allDay = allCb.checked; endWrap.classList.toggle('hidden', allDay);
          const oldStart = start.value; start.type = allDay ? 'date' : 'datetime-local';
          if (allDay) { start.value = oldStart ? oldStart.slice(0, 10) : OB.today(); }
          else { const base = oldStart ? oldStart.slice(0, 10) : OB.today(); start.value = `${base}T09:00`; if (!end.value) end.value = `${base}T10:00`; }
        }
        allCb.addEventListener('change', switchAllDay);
        el.querySelector('[data-e-save]').onclick = async () => {
          const title = el.querySelector('[data-e-title]').value.trim(); if (!title) { OB.toast('Укажите название события', 'error'); return; }
          const startVal = start.value; if (!startVal) { OB.toast('Укажите дату события', 'error'); return; }
          const body = { title, all_day: allDay, start_at: allDay ? startVal.slice(0, 10) : fromInput(startVal), end_at: allDay ? null : (end.value ? fromInput(end.value) : null), location: el.querySelector('[data-e-location]').value, description: el.querySelector('[data-e-desc]').value, color: el.querySelector('[data-e-color]').value };
          try { if (e) await OB.api('PATCH', '/api/events/' + e.id, body); else await OB.api('POST', '/api/events', body); await OB.refresh(); close(); OB.success('Событие сохранено'); onSaved && onSaved(); OB.rerender && OB.rerender(); } catch (err) { OB.error(err); }
        };
        el.querySelector('[data-e-delete]')?.addEventListener('click', async () => {
          const ok = await OB.confirm({ title: 'Удалить событие?', text: `Событие «${e.title}» будет удалено.`, confirmText: 'Удалить' }); if (!ok) return;
          try { await OB.api('DELETE', '/api/events/' + e.id); await OB.refresh(); close(); OB.success('Событие удалено'); onSaved && onSaved(); OB.rerender && OB.rerender(); } catch (err) { OB.error(err); }
        });
        setTimeout(() => el.querySelector('[data-e-title]')?.focus(), 60);
      },
    });
    void ref; void dateVal;
  }
  OB.openEventEditor = openEventEditor;

  function openCalendarExport(root) {
    const prefix = `${state.year}-${pad(state.month + 1)}`;
    const monthStart = `${prefix}-01`, monthEnd = dateStr(new Date(state.year, state.month + 1, 0));
    const tasks = OB.state.tasks.filter(t => !t.archived && ((t.due_date && t.due_date >= monthStart && t.due_date <= monthEnd) || (t.start_date && t.start_date >= monthStart && t.start_date <= monthEnd))).sort((a, b) => (a.due_date || a.start_date || '').localeCompare(b.due_date || b.start_date || ''));
    const events = OB.state.events.filter(e => String(e.start_at).slice(0, 7) === prefix);
    const nativeBlock = (OB.native && OB.native.available) ? `<div class="card card-pad mb-12" style="padding:14px 16px" data-role="native-cal-box"><div class="section-title mb-8">${OB.icon('calendar', 16)} Добавить напрямую в календарь Android</div><div data-role="native-cal-content"><span class="muted small">Запрашиваем доступ к календарю…</span></div></div>` : '';
    const ref = OB.openModal({
      title: 'Экспорт в календарь устройства', sub: `Задачи и события за ${OB.MONTHS[state.month].toLowerCase()} ${state.year}. Отметьте нужное и добавьте в календарь.`, size: 'lg',
      body: `<div class="alert alert-info mb-12">${OB.icon('info', 17)}<div>${nativeBlock ? 'В приложении «Орбита» на Android выбранные задачи и события можно сразу записать в календарь телефона. Дополнительно всегда доступен стандартный файл .ics.' : 'На Android скачанный файл можно открыть в приложении календаря и импортировать все события сразу. Если браузер поддерживает «Поделиться», откроется системное меню — выберите календарь. Так задачи и события попадают в выбранный вами локальный календарь без интернета.'}</div></div>${nativeBlock}
        <div class="row between mb-8"><div class="section-title">Задачи со сроками в этом месяце <span class="pill-count">${tasks.length}</span></div><button class="btn btn-ghost btn-sm" data-select-all-tasks>Выбрать все</button></div>
        <div class="stack gap-6" style="max-height:205px;overflow:auto;border:1px solid var(--line);border-radius:11px;padding:10px">${tasks.length ? tasks.map(t => `<label class="checkbox" style="align-items:flex-start"><input type="checkbox" data-export-task="${t.id}" checked><div><div style="font-size:12.5px;font-weight:560">${OB.esc(t.key)} · ${OB.esc(t.title)}</div><div class="muted small">${OB.fmtDate(t.due_date || t.start_date, { year: true })}${t.start_date && t.due_date ? ` · ${OB.fmtDate(t.start_date, { short: true })}–${OB.fmtDate(t.due_date, { short: true })}` : ''}</div></div></label>`).join('') : '<span class="muted small">В этом месяце нет задач с датами.</span>'}</div>
        <div class="row between mb-8 mt-16"><div class="section-title">События месяца <span class="pill-count">${events.length}</span></div></div>
        <div class="stack gap-6" style="max-height:160px;overflow:auto;border:1px solid var(--line);border-radius:11px;padding:10px">${events.length ? events.map(e => `<label class="checkbox"><input type="checkbox" data-export-event="${e.id}" checked><span>${OB.esc(e.title)} <span class="muted small">· ${e.all_day ? OB.fmtDate(e.start_at, { year: true }) : OB.fmtDateTime(e.start_at)}</span></span></label>`).join('') : '<span class="muted small">В этом месяце событий нет.</span>'}</div>
        <div class="modal-foot" style="padding:16px 0 0;margin-top:16px;border-top:1px solid var(--line)"><button class="btn" data-close-modal>Закрыть</button><button class="btn btn-primary" data-do-export>${OB.icon('downloadCloud', 16)} Скачать .ics / Поделиться</button></div>`,
      onMount(el, close) {
        el.querySelector('[data-select-all-tasks]').onclick = () => el.querySelectorAll('[data-export-task]').forEach(cb => cb.checked = true);
        if (nativeBlock) initNativeExport(el, tasks, events);
        el.querySelector('[data-do-export]').onclick = async () => {
          const { tIds, eIds } = exportSelection(el);
          const items = [];
          for (const t of tasks.filter(t => tIds.has(t.id))) {
            const status = OB.status(t.status_id); const project = OB.project(t.project_id);
            const desc = [project ? `Проект: ${project.name}` : '', status ? `Статус: ${status.name}` : '', t.description || '', t.due_date ? `Срок: ${t.due_date}` : '', `Ключ задачи: ${t.key}`].filter(Boolean).join('\n');
            items.push({ uid: `orbita-task-${t.id}@local`, title: `${t.key}: ${t.title}`, description: desc, date: t.due_date || t.start_date, allDay: true, alarm: true });
          }
          for (const ev of events.filter(x => eIds.has(x.id))) items.push({ uid: `orbita-event-${ev.id}@local`, title: ev.title, description: ev.description || '', location: ev.location || '', date: ev.start_at, end: ev.end_at, allDay: !!ev.all_day, alarm: false });
          if (!items.length) { OB.toast('Отметьте хотя бы одну задачу или событие', 'error'); return; }
          const ics = OB.makeICS(items, { calName: `Орбита — ${OB.MONTHS[state.month]} ${state.year}` }); const filename = `orbita-calendar-${prefix}.ics`;
          try {
            const file = new File([ics], filename, { type: 'text/calendar' });
            if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Календарь «Орбита»', text: 'Добавьте задачи и события в календарь устройства' }); OB.success('Файл передан в календарь'); close(); return; }
          } catch (err) { if (err && err.name === 'AbortError') return; /* fall back to download */ }
          OB.download(filename, ics, 'text/calendar;charset=utf-8'); close(); OB.success('Файл .ics сохранён. Откройте его, чтобы добавить элементы в календарь.'); OB.rerender && OB.rerender();
        };
      },
    });
    void ref;
  }

  function exportSelection(el) {
    return {
      tIds: new Set(Array.from(el.querySelectorAll('[data-export-task]:checked')).map(cb => Number(cb.dataset.exportTask))),
      eIds: new Set(Array.from(el.querySelectorAll('[data-export-event]:checked')).map(cb => Number(cb.dataset.exportEvent))),
    };
  }

  async function initNativeExport(el, tasks, events) {
    const box = el.querySelector('[data-role="native-cal-content"]'); if (!box) return;
    try {
      const calendars = await OB.native.getCalendars();
      if (!calendars.length) {
        box.innerHTML = `<div class="alert alert-warn">${OB.icon('alert', 17)}<div>На устройстве не найдено календарей, доступных для записи. Добавьте локальный календарь или аккаунт в приложении «Календарь» и откройте окно снова. Пока можно сохранить файл .ics.</div></div>`;
        return;
      }
      let saved = null; try { saved = localStorage.getItem('orbita_calendar_id'); } catch (e) { /* ignore */ }
      const pre = calendars.find(c => String(c.id) === String(saved)) || calendars.find(c => c.primary) || calendars[0];
      box.innerHTML = `<div class="row wrap"><select class="select" data-role="native-cal-select" style="flex:1;min-width:210px">${calendars.map(c => `<option value="${OB.esc(c.id)}" ${String(c.id) === String(pre.id) ? 'selected' : ''}>${OB.esc(c.displayName)}${c.accountName ? ' — ' + OB.esc(c.accountName) : ''}${c.primary ? ' · основной' : ''}</option>`).join('')}</select><button class="btn btn-primary" data-role="native-cal-add">${OB.icon('calendar', 15)} Добавить отмеченные в календарь</button></div><div class="hint muted small mt-8">Задачи и события будут сразу добавлены в выбранный календарь Android. При необходимости система запросит разрешение на доступ к календарю.</div><div data-role="native-cal-result"></div>`;
      const sel = box.querySelector('[data-role="native-cal-select"]'); const btn = box.querySelector('[data-role="native-cal-add"]'); const resultEl = box.querySelector('[data-role="native-cal-result"]');
      sel.onchange = () => { try { localStorage.setItem('orbita_calendar_id', sel.value); } catch (e) { /* ignore */ } };
      btn.onclick = async () => {
        const { tIds, eIds } = exportSelection(el);
        const chosenTasks = tasks.filter(t => tIds.has(t.id)); const chosenEvents = events.filter(e => eIds.has(e.id));
        if (!chosenTasks.length && !chosenEvents.length) { OB.toast('Отметьте хотя бы одну задачу или событие', 'error'); return; }
        const calendarId = sel.value; btn.disabled = true; const old = btn.innerHTML; btn.innerHTML = 'Добавляем…'; resultEl.innerHTML = '';
        try { try { localStorage.setItem('orbita_calendar_id', calendarId); } catch (e) { /* ignore */ }
          let added = 0; const failed = [];
          for (const t of chosenTasks) { try { await OB.native.addTask(calendarId, t); added++; } catch (e) { failed.push(`${t.key}: ${e.message}`); } }
          for (const ev of chosenEvents) { try { await OB.native.addEventObj(calendarId, ev); added++; } catch (e) { failed.push(`${ev.title}: ${e.message}`); } }
          resultEl.innerHTML = `<div class="sync-result ${failed.length ? 'warn' : 'ok'}"><b>${OB.icon(failed.length ? 'alert' : 'check', 15)} Добавлено в календарь: ${added}.</b>${failed.length ? `<div style="margin-top:5px">Не удалось добавить (${failed.length}):<ul style="margin:4px 0 0;padding-left:18px">${failed.slice(0, 12).map(x => `<li>${OB.esc(x)}</li>`).join('')}</ul></div>` : ' Откройте приложение «Календарь», чтобы увидеть записи.'}</div>`;
          if (added) OB.success(`Добавлено в календарь: ${added}`);
        } catch (e) { resultEl.innerHTML = `<div class="sync-result err">${OB.icon('alert', 15)} ${OB.esc(e.message || String(e))}</div>`; OB.error(e); }
        btn.disabled = false; btn.innerHTML = old;
      };
    } catch (e) {
      box.innerHTML = `<div class="alert alert-warn">${OB.icon('alert', 17)}<div>${OB.esc(e.message || String(e))}<br>Можно воспользоваться экспортом файла .ics.</div></div>`;
    }
  }

  OB.views.calendar = { render, openCalendarExport, openEventEditor };
})();
