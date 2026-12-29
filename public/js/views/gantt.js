(function () {
  'use strict';
  const OB = window.Orbita;
  const state = { projectId: null, zoom: 34, showDone: true, scrollLeft: null };
  const DAY = 86400000;

  function dateAt(d) { return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); }
  function dayIndex(d, base) { return Math.round((dateAt(OB.parseDate(d)) - dateAt(base)) / DAY); }

  function render(root, ctx = {}) {
    let pid = ctx.query && ctx.query.project ? Number(ctx.query.project) : state.projectId;
    if (!pid || !OB.project(pid)) pid = OB.state.projects.find(p => !p.archived)?.id || OB.state.projects[0]?.id;
    if (!pid) { root.innerHTML = `<div class="page-head"><h1>Диаграмма Ганта</h1></div>` + OB.emptyState('gantt', 'Нет проектов для планирования', 'Создайте проект и добавьте задачи с датами.'); return; }
    state.projectId = pid;
    const project = OB.project(pid);
    const all = OB.state.tasks.filter(t => t.project_id === pid && !t.archived && (state.showDone || !OB.isDone(t)));
    const scheduled = all.filter(t => t.due_date || t.start_date).map(t => ({ t, s: t.start_date || t.due_date, e: t.due_date || t.start_date })).sort((a, b) => a.s.localeCompare(b.s) || a.e.localeCompare(b.e));
    const unscheduled = all.filter(t => !t.due_date && !t.start_date);
    const today = new Date(); const todayStr = OB.toDateStr(today);
    let minDate = today, maxDate = today;
    for (const x of scheduled) { const sd = OB.parseDate(x.s), ed = OB.parseDate(x.e); if (sd < minDate) minDate = sd; if (ed > maxDate) maxDate = ed; }
    minDate = new Date(minDate.getFullYear(), minDate.getMonth(), minDate.getDate() - 7);
    maxDate = new Date(maxDate.getFullYear(), maxDate.getMonth(), maxDate.getDate() + 14);
    if ((maxDate - minDate) / DAY < 34) maxDate = new Date(minDate.getFullYear(), minDate.getMonth(), minDate.getDate() + 34);
    const totalDays = Math.round((dateAt(maxDate) - dateAt(minDate)) / DAY) + 1;
    const dw = state.zoom;
    const days = [];
    for (let i = 0; i < totalDays; i++) { const d = new Date(minDate.getFullYear(), minDate.getMonth(), minDate.getDate() + i); days.push({ d, str: OB.toDateStr(d), dow: d.getDay(), weekend: d.getDay() === 0 || d.getDay() === 6, today: OB.toDateStr(d) === todayStr }); }
    const months = [];
    for (const day of days) { const key = day.d.getFullYear() + '-' + day.d.getMonth(); let m = months[months.length - 1]; if (!m || m.key !== key) { m = { key, label: `${OB.MONTHS[day.d.getMonth()]} ${day.d.getFullYear()}`, count: 0 }; months.push(m); } m.count++; }
    const timelineWidth = totalDays * dw;
    const todayOffset = dayIndex(todayStr, minDate);

    const editable = OB.canEdit(pid);
    const bgCells = `<div class="gantt-row-bg" style="width:${timelineWidth}px">${days.map(d => `<div class="gantt-day-bg ${d.weekend ? 'weekend' : ''}" style="width:${dw}px"></div>`).join('')}</div>`;
    const rows = scheduled.map(({ t, s, e }) => {
      const startIdx = dayIndex(s, minDate), endIdx = dayIndex(e, minDate); const width = Math.max(dw, (endIdx - startIdx + 1) * dw);
      const done = OB.isDone(t); const overdue = OB.isOverdue(t);
      const elapsed = Math.max(0, Math.min(1, (todayOffset - startIdx + 1) / Math.max(1, endIdx - startIdx + 1)));
      const prog = done ? 100 : Math.round(elapsed * 100);
      return `<div class="gantt-row" data-gantt-row="${t.id}">
        <div class="gantt-label" data-gantt-label="${t.id}"><span class="key">${OB.esc(t.key)}</span><span class="nm">${OB.esc(t.title)}</span><span class="av">${OB.assigneesHTML(t, { max: 2 })}</span></div>
        <div class="gantt-timeline" style="width:${timelineWidth}px">${bgCells}
          <div class="gantt-bar ${done ? 'done' : overdue ? 'overdue' : ''}" data-bar-id="${t.id}" data-start="${s}" data-end="${e}" style="left:${startIdx * dw + 2}px;width:${Math.max(10, width - 4)}px" title="${OB.esc(t.title)} · ${OB.fmtDate(s, { year: true })} — ${OB.fmtDate(e, { year: true })}">
            <span class="gantt-progress" style="width:${prog}%"></span><span class="handle left" data-handle="left"></span><span class="bar-label">${OB.esc(t.title)}</span><span class="handle right" data-handle="right"></span>
          </div>
        </div>
      </div>`;
    }).join('');

    root.innerHTML = `
      <div class="page-head"><div><h1>Диаграмма Ганта</h1><div class="desc">Планируйте сроки на одной шкале. Перетаскивайте полосу, чтобы сдвинуть задачу, или тяните за её края, чтобы изменить начало и окончание.</div></div>
        <div class="page-actions">${editable ? `<button class="btn btn-primary" data-action="new-task">${OB.icon('plus', 16)} Новая задача</button>` : ''}</div></div>
      <div class="gantt-toolbar">
        <select class="select" data-role="gantt-project" style="min-width:230px">${OB.projectOptions(pid)}</select>
        <div class="segmented"><button class="${dw === 24 ? 'active' : ''}" data-zoom="24">Компактно</button><button class="${dw === 34 ? 'active' : ''}" data-zoom="34">Стандарт</button><button class="${dw === 54 ? 'active' : ''}" data-zoom="54">Крупно</button></div>
        <label class="checkbox" style="font-size:12px"><input type="checkbox" data-role="gantt-show-done" ${state.showDone ? 'checked' : ''}><span>Показывать выполненные</span></label>
        <button class="btn btn-sm" data-action="gantt-today">${OB.icon('calendar', 14)} Сегодня</button>
        <span class="muted small" style="margin-left:auto">${scheduled.length} ${OB.plural(scheduled.length, 'задача', 'задачи', 'задач')} на шкале${unscheduled.length ? ` · ${unscheduled.length} без дат` : ''}</span>
      </div>
      ${scheduled.length ? `<div class="gantt-shell"><div class="gantt-scroll" data-role="gantt-scroll"><div class="gantt-inner" style="width:${270 + timelineWidth}px">
        <div class="gantt-head"><div class="gantt-label-head">Задача · ${OB.esc(project.name)}</div><div style="width:${timelineWidth}px"><div class="gantt-months">${months.map(m => `<div class="gantt-month" style="width:${m.count * dw}px">${OB.esc(m.label)}</div>`).join('')}</div><div class="gantt-days">${days.map(d => `<div class="gantt-day ${d.weekend ? 'weekend' : ''} ${d.today ? 'today' : ''}" style="width:${dw}px">${d.d.getDate()}</div>`).join('')}</div></div></div>
        <div style="position:relative"><div class="gantt-today-line" style="left:${270 + todayOffset * dw + Math.floor(dw / 2)}px"></div>${rows}</div>
      </div></div></div>
      <div class="gantt-legend"><span><i style="background:#6565e0"></i> В работе</span><span><i style="background:#16a399"></i> Выполнено</span><span><i style="background:#e25c5c"></i> Просрочено</span><span><i style="background:#ef4444;width:2px;height:12px;border-radius:0"></i> Сегодня</span><span>Подсказка: полосу можно двигать, края — растягивать; точные даты также редактируются в карточке задачи.</span></div>`
      : OB.emptyState('gantt', scheduled.length ? 'Нет задач для отображения' : (state.showDone && all.length ? 'Нет задач с датами' : 'Пока нечего планировать'), 'Чтобы задача появилась на диаграмме Ганта, укажите «Планируемое начало» и/или «Срок выполнения». Без дат задачи собраны в списке ниже.', `<button class="btn btn-primary mt-8" data-action="new-task">${OB.icon('plus', 15)} Создать задачу</button>`)}
      ${unscheduled.length ? `<div class="gantt-unscheduled"><div class="section-title mb-8">Задачи без дат <span class="pill-count">${unscheduled.length}</span></div><div class="card card-pad" style="padding:8px 16px">${unscheduled.map(t => `<div class="compact-task" data-task-id="${t.id}"><div class="info"><div class="name">${OB.esc(t.key)} · ${OB.esc(t.title)}</div><div class="meta">${OB.statusChip(OB.status(t.status_id))}${OB.assigneeNames(t) ? `<span>${OB.esc(OB.assigneeNames(t))}</span>` : ''}</div></div><button class="btn btn-sm" data-plan-task="${t.id}">${OB.icon('calendar', 13)} Назначить даты</button></div>`).join('')}</div></div>` : ''}`;

    root.querySelector('[data-role="gantt-project"]').onchange = (e) => { state.projectId = Number(e.target.value); state.scrollLeft = null; location.hash = '#/gantt?project=' + e.target.value; };
    root.querySelectorAll('[data-zoom]').forEach(b => b.onclick = () => { state.zoom = Number(b.dataset.zoom); render(root, { query: { project: String(pid) } }); });
    root.querySelector('[data-role="gantt-show-done"]').onchange = (e) => { state.showDone = e.target.checked; render(root, { query: { project: String(pid) } }); };
    root.querySelector('[data-action="gantt-today"]')?.addEventListener('click', () => { const sc = root.querySelector('[data-role="gantt-scroll"]'); if (sc) sc.scrollTo({ left: Math.max(0, (todayOffset - 5) * dw), behavior: 'smooth' }); });
    root.querySelectorAll('[data-action="new-task"]').forEach(b => b.onclick = () => OB.openTask(null, { projectId: pid, onChanged: () => OB.rerender() }));
    root.querySelectorAll('[data-task-id]').forEach(el => el.onclick = () => OB.openTask(Number(el.dataset.taskId), { onChanged: () => OB.rerender() }));
    root.querySelectorAll('[data-plan-task]').forEach(b => b.onclick = (e) => { e.stopPropagation(); OB.openTask(Number(b.dataset.planTask), { onChanged: () => OB.rerender() }); });
    const scroller = root.querySelector('[data-role="gantt-scroll"]');
    if (scroller) {
      if (state.scrollLeft !== null) scroller.scrollLeft = state.scrollLeft; else scroller.scrollLeft = Math.max(0, (todayOffset - 5) * dw);
      scroller.addEventListener('scroll', () => { state.scrollLeft = scroller.scrollLeft; }, { passive: true });
    }
    root.querySelectorAll('.gantt-label').forEach(l => l.onclick = () => OB.openTask(Number(l.dataset.ganttLabel), { onChanged: () => OB.rerender() }));
    root.querySelectorAll('.gantt-bar').forEach(bar => attachBarDrag(bar, root, pid));
  }

  function attachBarDrag(bar, root, pid) {
    let drag = null;
    bar.addEventListener('pointerdown', (e) => {
      if ((e.button !== undefined && e.button !== 0) || !OB.canEdit(pid)) return;
      e.preventDefault(); e.stopPropagation();
      const handle = e.target.closest('[data-handle]');
      drag = { mode: handle ? handle.dataset.handle : 'move', startX: e.clientX, origStart: bar.dataset.start, origEnd: bar.dataset.end, dw: state.zoom, pointerId: e.pointerId, previewStart: bar.dataset.start, previewEnd: bar.dataset.end, moved: false, bar };
      bar.setPointerCapture?.(e.pointerId);
      bar.classList.add('dragging');
      document.body.style.userSelect = 'none';
    });
    bar.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.startX; const delta = Math.round(dx / drag.dw);
      if (dx !== 0) drag.moved = true;
      const baseStart = OB.parseDate(drag.origStart), baseEnd = OB.parseDate(drag.origEnd);
      let newStart = OB.parseDate(drag.origStart), newEnd = OB.parseDate(drag.origEnd);
      if (drag.mode === 'move') { newStart = OB.addDays(baseStart, delta); newEnd = OB.addDays(baseEnd, delta); bar.dataset.previewDelta = String(delta); }
      else if (drag.mode === 'left') { newStart = OB.addDays(baseStart, Math.min(delta, OB.diffDays(baseStart, baseEnd))); }
      else if (drag.mode === 'right') { newEnd = OB.addDays(baseEnd, Math.max(delta, -OB.diffDays(baseStart, baseEnd))); }
      drag.previewStart = OB.toDateStr(newStart); drag.previewEnd = OB.toDateStr(newEnd);
      const label = bar.querySelector('.bar-label'); if (label) label.textContent = `${OB.fmtDate(drag.previewStart, { short: true })} — ${OB.fmtDate(drag.previewEnd, { short: true })}`;
    });
    const finish = async (e) => {
      if (!drag) return; const d = drag; drag = null; bar.classList.remove('dragging'); document.body.style.userSelect = '';
      try { bar.releasePointerCapture?.(d.pointerId); } catch { /* ignore */ }
      const label = bar.querySelector('.bar-label'); const task = OB.task(Number(bar.dataset.barId));
      if (!d.moved || (d.previewStart === d.origStart && d.previewEnd === d.origEnd)) { if (label && task) label.textContent = task.title; return; }
      const scroller = root.querySelector('[data-role="gantt-scroll"]'); if (scroller) state.scrollLeft = scroller.scrollLeft;
      bar.dataset.dragJustHappened = '1'; setTimeout(() => { try { delete bar.dataset.dragJustHappened; } catch { /* ignore */ } }, 80);
      try { await OB.api('PATCH', '/api/tasks/' + bar.dataset.barId, { start_date: d.previewStart, due_date: d.previewEnd }); await OB.refresh(); OB.success(`Сроки задачи обновлены: ${OB.fmtDate(d.previewStart, { short: true })} — ${OB.fmtDate(d.previewEnd, { short: true })}`); render(root, { query: { project: String(pid) } }); }
      catch (err) { OB.error(err); render(root, { query: { project: String(pid) } }); }
    };
    bar.addEventListener('pointerup', finish);
    bar.addEventListener('pointercancel', () => { if (drag) { drag = null; bar.classList.remove('dragging'); document.body.style.userSelect = ''; OB.rerender && OB.rerender(); } });
    bar.addEventListener('click', (e) => { if (drag || bar.dataset.dragJustHappened) { e.stopPropagation(); e.preventDefault(); return; } OB.openTask(Number(bar.dataset.barId), { onChanged: () => OB.rerender() }); });
  }

  OB.views.gantt = { render };
})();
