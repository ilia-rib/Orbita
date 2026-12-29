// Вкладка «Связи» в карточке задачи.
(function () {
  'use strict';
  const OB = window.Orbita;
  const canLink = (task) => OB.mode !== 'offline' && OB.canEdit(task.project_id);
  // Достаточно контроля над одной из двух задач.
  const mayLink = (a, b) => OB.canEdit(a.project_id) && OB.canEdit(b.project_id) && (OB.canEditTask(a) || OB.canEditTask(b));

  OB.linksHTML = function (task) {
    const links = OB.taskLinks(task), edit = canLink(task);
    const row = ({ type, task: t }) => { const p = OB.project(t.project_id); return `<div class="link-row"><button type="button" class="link-open" data-link-open="${t.id}"><span class="task-key">${OB.esc(t.key)}</span><span class="link-title ${OB.isDone(t) ? 'done' : ''}">${OB.esc(t.title)}</span>${t.project_id !== task.project_id && p ? `<span class="muted small nowrap">${OB.esc(p.name)}</span>` : ''}</button>${OB.statusChip(OB.status(t.status_id))}${edit && mayLink(task, t) ? `<button type="button" class="icon-btn" data-link-del="${t.id}" data-link-type="${type}" title="Удалить связь" aria-label="Удалить связь">${OB.icon('x', 15)}</button>` : ''}</div>`; };
    return `<div class="drawer-body" data-no-dirty>
      ${OB.LINK_TYPES.map(({ value, label }) => { const list = links.filter(l => l.type === value); return list.length ? `<div class="detail-section"><h4>${label}</h4>${list.map(row).join('')}</div>` : ''; }).join('') || '<div class="muted small" style="padding:4px 0 14px">У задачи пока нет связей.</div>'}
      ${edit ? `<div class="detail-section"><h4>Добавить связь</h4><div class="link-add"><select class="select" data-link-kind aria-label="Вид связи">${OB.optionsHTML(OB.LINK_TYPES, 'relates')}</select><input class="input" data-link-search placeholder="Код или название задачи" aria-label="Найти задачу" autocomplete="off"></div><div class="link-results" data-link-results></div></div>`
    : OB.mode === 'offline' ? '<div class="muted small">Добавлять и удалять связи можно на компьютере.</div>' : ''}</div>`;
  };

  OB.bindLinks = function (root, task, { onOpen, onChange }) {
    root.querySelectorAll('[data-link-open]').forEach(b => b.onclick = () => onOpen(Number(b.dataset.linkOpen)));
    const send = async (path, type, id, text) => { try { await OB.api('POST', `/api/tasks/${task.id}/links${path}`, { type, task_id: id }); await OB.refresh(); onChange(); OB.success(text); } catch (e) { OB.error(e); } };
    root.querySelectorAll('[data-link-del]').forEach(b => b.onclick = () => send('/remove', b.dataset.linkType, Number(b.dataset.linkDel), 'Связь удалена'));
    const search = root.querySelector('[data-link-search]'), box = root.querySelector('[data-link-results]'), kind = root.querySelector('[data-link-kind]'); if (!search) return;
    const draw = () => {
      const q = search.value.trim().toLowerCase(), linked = new Set(OB.taskLinks(task).filter(l => l.type === kind.value).map(l => l.task.id));
      const found = OB.state.tasks.filter(t => t.id !== task.id && !t.archived && !linked.has(t.id) && mayLink(task, t) && `${t.key} ${t.title}`.toLowerCase().includes(q));
      // Сначала задачи того же проекта, затем недавно изменённые.
      found.sort((a, b) => (b.project_id === task.project_id) - (a.project_id === task.project_id) || String(b.updated_at).localeCompare(String(a.updated_at)));
      box.innerHTML = found.slice(0, 8).map(t => `<button type="button" class="link-open" data-link-add="${t.id}">${OB.icon('plus', 13)}<span class="task-key">${OB.esc(t.key)}</span><span class="link-title">${OB.esc(t.title)}</span></button>`).join('') + (found.length > 8 ? `<div class="muted small">Ещё ${found.length - 8} — уточните поиск</div>` : '') || '<div class="muted small">Подходящих задач нет.</div>';
      box.querySelectorAll('[data-link-add]').forEach(b => b.onclick = () => send('', kind.value, Number(b.dataset.linkAdd), 'Связь добавлена'));
    };
    search.oninput = draw; kind.onchange = draw; draw();
  };
})();
