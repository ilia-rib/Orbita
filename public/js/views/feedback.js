// Обратная связь: ошибки и пожелания сотрудников, разбор администратором, выгрузка в шаблон.
(function () {
  'use strict';
  const OB = window.Orbita;
  const KINDS = { bug: 'Ошибка', feature: 'Доработка' };
  const PRIORITIES = {
    must: { label: 'Обязательно к исправлению', hint: 'Критические ошибки: без исправления работать нельзя', badge: 'badge-danger' },
    should: { label: 'Желательно исправить или добавить', hint: 'Мешает работе, но не критично; доработка полезна уже сейчас', badge: 'badge-warning' },
    could: { label: 'Необязательно', hint: 'Хотелось бы, но можно обойтись', badge: 'badge-neutral' },
  };
  const ORDER = ['must', 'should', 'could'];
  const state = { tab: 'open', priority: '', kind: '', selected: new Set() };
  const commentsOf = (id) => (OB.state.feedback_comments || []).filter(c => c.feedback_id === id);
  const canEdit = (f) => (OB.mode === 'offline' ? f.id < 0 : OB.isAdmin() || (f.user_id === OB.me().id && f.status !== 'done'));
  const day = (ts) => OB.fmtDate(OB.toDateStr(ts), { year: true });

  function list() {
    return (OB.state.feedback || []).filter(f => (f.status === 'done') === (state.tab === 'done') && (!state.priority || f.priority === state.priority) && (!state.kind || f.kind === state.kind))
      .sort((a, b) => (state.tab === 'done' ? b.completed_at.localeCompare(a.completed_at) : ORDER.indexOf(a.priority) - ORDER.indexOf(b.priority) || b.created_at.localeCompare(a.created_at)));
  }

  function render(root) {
    const admin = OB.isAdmin(), items = list(), all = OB.state.feedback || [], count = (done) => all.filter(f => (f.status === 'done') === done).length;
    state.selected = new Set([...state.selected].filter(id => items.some(f => f.id === id)));
    const n = state.selected.size;
    root.innerHTML = `<div class="page-head"><div><h1>Обратная связь</h1><div class="desc">Опишите ошибку или желаемую доработку. Администратор разбирает обращения и отмечает выполненные.</div></div><div class="page-actions"><button class="btn btn-primary" data-fb-new>${OB.icon('plus', 16)} Новое обращение</button></div></div>
      <div class="filter-bar"><div class="segmented"><button class="${state.tab === 'open' ? 'active' : ''}" data-fb-tab="open">Открытые · ${count(false)}</button><button class="${state.tab === 'done' ? 'active' : ''}" data-fb-tab="done">Архив · ${count(true)}</button></div>
        <select class="select" data-fb-filter="priority" aria-label="Важность">${OB.optionsHTML(ORDER.map(k => ({ value: k, label: PRIORITIES[k].label })), state.priority, 'Любая важность')}</select>
        <select class="select" data-fb-filter="kind" aria-label="Вид обращения">${OB.optionsHTML(Object.entries(KINDS).map(([value, label]) => ({ value, label })), state.kind, 'Ошибки и доработки')}</select></div>
      ${admin && items.length ? `<div class="card card-pad mb-12 row wrap gap-8"><label class="checkbox"><input type="checkbox" data-fb-all ${n === items.length ? 'checked' : ''}><span>Выбрать все</span></label><span class="muted small">Выбрано: ${n}</span>
        <button class="btn btn-sm" data-fb-export ${n ? '' : 'disabled'}>${OB.icon('download', 14)} Выгрузить в шаблон</button>
        <button class="btn btn-sm" data-fb-done ${n ? '' : 'disabled'}>${state.tab === 'done' ? `${OB.icon('refresh', 14)} Вернуть в открытые` : `${OB.icon('check', 14)} Отметить выполненными`}</button>
        <button class="btn btn-sm btn-danger-soft" data-fb-delete ${n ? '' : 'disabled'}>${OB.icon('trash', 14)} Удалить</button></div>` : ''}
      ${items.length ? `<div class="card feedback-list">${items.map(f => { const c = commentsOf(f.id).length; return `<article class="feedback-row ${f.status === 'done' ? 'done' : ''}" data-fb-id="${f.id}">
          ${admin ? `<input type="checkbox" data-fb-select="${f.id}" aria-label="Выбрать обращение" ${state.selected.has(f.id) ? 'checked' : ''}>` : ''}
          <button class="feedback-main" data-fb-open="${f.id}"><span class="row gap-6 wrap"><span class="badge ${f.kind === 'bug' ? 'badge-outline' : 'badge-teal'}">${KINDS[f.kind]}</span><span class="badge ${PRIORITIES[f.priority].badge}">${PRIORITIES[f.priority].label}</span>${f.status === 'done' ? '<span class="badge badge-success">Завершено</span>' : ''}</span>
            <span class="feedback-title">${OB.esc(f.title)}</span>${f.body ? `<span class="feedback-body">${OB.esc(f.body)}</span>` : ''}
            <span class="muted small">${OB.esc(f.user_name)} · предложено ${day(f.created_at)}${f.completed_at ? ` · реализовано ${day(f.completed_at)}` : ''}${c ? ` · ${c} ${OB.plural(c, 'комментарий', 'комментария', 'комментариев')}` : ''}</span></button></article>`; }).join('')}</div>`
        : OB.emptyState('message', state.tab === 'done' ? 'В архиве пусто' : 'Обращений нет', state.tab === 'done' ? 'Здесь появятся выполненные обращения с датами.' : 'Нашли ошибку или есть идея? Создайте обращение.')}`;

    root.querySelector('[data-fb-new]').onclick = () => openEditor(null);
    root.querySelectorAll('[data-fb-tab]').forEach(b => b.onclick = () => { state.tab = b.dataset.fbTab; state.selected.clear(); render(root); });
    root.querySelectorAll('[data-fb-filter]').forEach(s => s.onchange = () => { state[s.dataset.fbFilter] = s.value; render(root); });
    root.querySelectorAll('[data-fb-open]').forEach(b => b.onclick = () => openItem(Number(b.dataset.fbOpen)));
    root.querySelectorAll('[data-fb-select]').forEach(b => b.onchange = () => { state.selected[b.checked ? 'add' : 'delete'](Number(b.dataset.fbSelect)); render(root); });
    const on = (sel, ev, fn) => { const el = root.querySelector(sel); if (el) el[ev] = fn; };
    on('[data-fb-all]', 'onchange', (e) => { state.selected = new Set(e.target.checked ? items.map(f => f.id) : []); render(root); });
    on('[data-fb-export]', 'onclick', () => openExport(items.filter(f => state.selected.has(f.id))));
    on('[data-fb-done]', 'onclick', () => setDone([...state.selected], state.tab !== 'done'));
    on('[data-fb-delete]', 'onclick', () => remove([...state.selected]));
  }

  async function setDone(ids, done) {
    try { await OB.api('POST', '/api/feedback/status', { ids, done }); state.selected.clear(); await OB.refresh(); OB.rerender(); OB.success(done ? 'Перенесено в архив' : 'Возвращено в открытые'); return true; } catch (e) { OB.error(e); return false; }
  }
  async function remove(ids) {
    if (!await OB.confirm({ title: 'Удалить обращения?', text: `Будет удалено: ${ids.length}. Комментарии к ним тоже удалятся, вернуть их нельзя.`, confirmText: 'Удалить' })) return false;
    try { for (const id of ids) await OB.api('DELETE', '/api/feedback/' + id); state.selected.clear(); OB.success('Удалено'); } catch (e) { OB.error(e); }
    await OB.refresh().catch(OB.error); OB.rerender(); return true;
  }

  function openEditor(f) {
    OB.openModal({
      title: f ? 'Изменить обращение' : 'Новое обращение', size: 'lg',
      body: `<div class="form-grid"><div class="field span-2"><label>Что это</label><div class="row gap-16">${Object.entries(KINDS).map(([k, l]) => `<label class="checkbox"><input type="radio" name="fb-kind" value="${k}" ${(f ? f.kind : 'bug') === k ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
        <div class="field span-2"><label>Важность</label><div class="stack gap-8">${ORDER.map(k => `<label class="checkbox"><input type="radio" name="fb-priority" value="${k}" ${(f ? f.priority : 'should') === k ? 'checked' : ''}><span>${PRIORITIES[k].label}<br><span class="muted small">${PRIORITIES[k].hint}</span></span></label>`).join('')}</div></div>
        <div class="field span-2"><label>Коротко, в чём суть <span class="req">*</span></label><input class="input" data-fb-title maxlength="200" value="${OB.esc(f ? f.title : '')}"></div>
        <div class="field span-2"><label>Подробности</label><textarea class="textarea" data-fb-body rows="6" maxlength="10000" placeholder="Для ошибки: что вы делали, что получилось и что ожидали увидеть">${OB.esc(f ? f.body : '')}</textarea></div></div>
        <div class="modal-foot modal-foot-inline"><button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-fb-save>${f ? 'Сохранить' : 'Отправить'}</button></div>`,
      onMount(el, close) {
        el.querySelector('[data-fb-save]').onclick = async (e) => {
          const val = (n) => el.querySelector(`[name="${n}"]:checked`).value, title = el.querySelector('[data-fb-title]').value.trim();
          if (!title) { OB.toast('Опишите суть обращения', 'error'); return; }
          const body = { kind: val('fb-kind'), priority: val('fb-priority'), title, body: el.querySelector('[data-fb-body]').value };
          const btn = e.target; btn.disabled = true;
          try { if (f) await OB.api('PATCH', '/api/feedback/' + f.id, body); else { await OB.api('POST', '/api/feedback', body); state.tab = 'open'; } await OB.refresh(); close(); OB.rerender(); OB.success(f ? 'Обращение изменено' : 'Обращение отправлено'); } catch (err) { btn.disabled = false; OB.error(err); }
        };
      },
    });
  }

  function openItem(id) {
    OB.openModal({
      title: 'Обращение', size: 'lg', body: '<div data-fb-item></div>',
      onMount(el, close) {
        const box = el.querySelector('[data-fb-item]');
        const refresh = async () => { await OB.refresh(); OB.rerender(); draw(); };
        function draw() {
          const f = OB.state.feedback.find(x => x.id === id); if (!f) { close(); return; }
          const admin = OB.isAdmin(), me = OB.me();
          box.innerHTML = `<div class="row gap-6 wrap mb-8"><span class="badge badge-outline">${KINDS[f.kind]}</span><span class="badge ${PRIORITIES[f.priority].badge}">${PRIORITIES[f.priority].label}</span>${f.status === 'done' ? '<span class="badge badge-success">Завершено</span>' : ''}</div>
            <div style="font-size:16px;font-weight:700">${OB.esc(f.title)}</div><div class="muted small mt-4">${OB.esc(f.user_name)} · предложено ${OB.fmtDateTime(f.created_at)}${f.completed_at ? ` · реализовано ${OB.fmtDateTime(f.completed_at)}` : ''}</div>
            ${f.body ? `<div class="mt-12" style="white-space:pre-wrap;word-break:break-word;line-height:1.55">${OB.esc(f.body)}</div>` : ''}
            <div class="divider"></div><div class="section-title">Комментарии</div>
            ${commentsOf(id).map(c => `<div class="comment-item">${OB.avatar(OB.user(c.user_id) || { display_name: c.user_name })}<div class="grow"><div class="meta"><b>${OB.esc(c.user_name)}</b><span>${OB.fmtDateTime(c.created_at)}</span>${(OB.mode === 'offline' ? c.id < 0 : admin || c.user_id === me.id) ? `<button class="link-btn" data-fb-cdel="${c.id}" style="margin-left:auto;color:var(--muted)">Удалить</button>` : ''}</div><div class="body">${OB.richText(c.body)}</div></div></div>`).join('') || '<div class="muted small mt-8">Комментариев пока нет.</div>'}
            <textarea class="textarea mt-12" rows="2" data-fb-ctext maxlength="5000" placeholder="Написать комментарий…"></textarea>
            <div class="modal-foot modal-foot-inline">${admin || (OB.mode === 'offline' && f.id < 0) ? `<button class="btn btn-danger-soft left" data-fb-del>${OB.icon('trash', 14)} Удалить</button>` : ''}${canEdit(f) ? `<button class="btn" data-fb-edit>${OB.icon('edit', 14)} Изменить</button>` : ''}${admin ? `<button class="btn" data-fb-toggle>${f.status === 'done' ? 'Вернуть в открытые' : `${OB.icon('check', 14)} Выполнено`}</button>` : ''}<button class="btn btn-primary" data-fb-csend>${OB.icon('message', 14)} Отправить комментарий</button></div>`;
          OB.bindMentions(box.querySelector('[data-fb-ctext]'), () => OB.state.users);
          const on = (sel, fn) => { const b = box.querySelector(sel); if (b) b.onclick = fn; };
          on('[data-fb-csend]', async () => { const body = box.querySelector('[data-fb-ctext]').value.trim(); if (!body) return; try { await OB.api('POST', `/api/feedback/${id}/comments`, { body }); await refresh(); } catch (e) { OB.error(e); } });
          box.querySelectorAll('[data-fb-cdel]').forEach(b => b.onclick = async () => { if (!await OB.confirm({ title: 'Удалить комментарий?', text: 'Вернуть его нельзя.', confirmText: 'Удалить' })) return; try { await OB.api('DELETE', '/api/feedback-comments/' + b.dataset.fbCdel); await refresh(); } catch (e) { OB.error(e); } });
          on('[data-fb-del]', async () => { if (await remove([id])) close(); });
          on('[data-fb-edit]', () => { close(); openEditor(f); });
          on('[data-fb-toggle]', async () => { if (await setDone([id], f.status !== 'done')) close(); });
        }
        draw();
      },
    });
  }

  /** Имена сотрудников в задание не попадают: текст отправляют за пределы организации. */
  OB.feedbackTemplate = function (items) {
    const lines = [`ЗАДАНИЕ НА ДОРАБОТКУ ПРИЛОЖЕНИЯ «ОРБИТА»`, `Текущая версия: ${OB.VERSION}`, `Дата выгрузки: ${day(new Date().toISOString())}`, `Пунктов: ${items.length}`, '',
      'Выполни все пункты ниже и собери новый релиз.', 'Требования к релизу:', '- новая версия совместима с данными и файлами обмена прежних версий;', '- обновление для пользователя максимально простое;', '- для каждого пункта есть проверка, в описании релиза перечислено, что сделано.'];
    let i = 0;
    for (const p of ORDER) {
      const part = items.filter(f => f.priority === p); if (!part.length) continue;
      lines.push('', `=== ${PRIORITIES[p].label.toUpperCase()} (${part.length}) ===`);
      for (const f of part) {
        lines.push('', `${++i}. [${KINDS[f.kind]}] ${f.title}`, `   Обращение №${f.id} от ${day(f.created_at)}`);
        if (f.body) lines.push('   Описание:', ...f.body.split(/\r?\n/).map(l => '     ' + l));
        const c = commentsOf(f.id); if (c.length) lines.push('   Комментарии:', ...c.map(x => `     - ${OB.hideMentions(x.body).replace(/\r?\n/g, ' ')}`));
      }
    }
    return lines.join('\r\n') + '\r\n';
  };
  function openExport(items) {
    OB.openModal({
      title: 'Задание на доработку', sub: 'Текст можно поправить перед отправкой. Имена авторов не включены.', size: 'lg',
      body: '<textarea class="textarea" data-fb-text rows="18" style="font-family:ui-monospace,Consolas,monospace;font-size:12px" aria-label="Текст задания"></textarea>',
      footer: `<button class="btn" data-fb-copy>${OB.icon('copy', 15)} Скопировать</button><button class="btn btn-primary" data-fb-file>${OB.icon('download', 15)} Сохранить в файл</button>`,
      onMount(el) {
        const ta = el.querySelector('[data-fb-text]'); ta.value = OB.feedbackTemplate(items);
        el.querySelector('[data-fb-copy]').onclick = () => OB.copy(ta.value);
        el.querySelector('[data-fb-file]').onclick = () => OB.download(`orbita-zadanie-${OB.today()}.txt`, '\ufeff' + ta.value.replace(/\r?\n/g, '\r\n'), 'text/plain;charset=utf-8');
      },
    });
  }
  OB.openFeedback = openItem;
  OB.views.feedback = { render };
})();
