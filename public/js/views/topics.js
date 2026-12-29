// Обсуждения: темы с целью и сроком, комментарии, реакции, опросы, архив и выгрузка в PDF.
(function () {
  'use strict';
  const OB = window.Orbita;
  const REACTIONS = ['👍', '👎', '❤️', '🔥', '🎉', '👏', '😄', '🤔', '😢', '👀', '✅', '❌']; // тот же список на сервере
  const state = { tab: 'open', search: '', drafts: new Map() };
  const all = () => (OB.state && OB.state.topics) || [];
  const topic = (id) => all().find(t => t.id === Number(id));
  const posts = (id) => (OB.state.topic_posts || []).filter(p => p.topic_id === id);
  const offline = () => OB.mode === 'offline';
  const manages = (t) => !offline() && (OB.isAdmin() || t.author_id === OB.me().id);
  const overdue = (t) => !t.closed_at && !!t.due_date && t.due_date < OB.today();
  const fullDate = (d) => OB.fmtDate(d, { year: true }), dayOf = (ts) => fullDate(OB.toDateStr(ts));
  const names = (ids) => ids.map(id => OB.user(id)?.display_name || 'Пользователь').join(', ');
  const monthLater = () => { const d = new Date(), last = new Date(d.getFullYear(), d.getMonth() + 2, 0).getDate(); return OB.toDateStr(new Date(d.getFullYear(), d.getMonth() + 1, Math.min(d.getDate(), last))); };

  // ---------- новые комментарии ----------
  // Что уже прочитано, помнит этот браузер: на сервер это не передаётся.
  const seenKey = () => 'orbita_topics_seen_' + OB.me().id;
  const seen = () => { try { return JSON.parse(localStorage.getItem(seenKey())) || {}; } catch { return {}; } };
  const fresh = (t, map = seen()) => posts(t.id).filter(p => p.id > (map[t.id] || 0) && p.user_id !== OB.me().id).length;
  const markSeen = (t) => { const last = Math.max(0, ...posts(t.id).map(p => p.id)), map = seen(); if ((map[t.id] || 0) >= last) return; map[t.id] = last; try { localStorage.setItem(seenKey(), JSON.stringify(map)); } catch { /* отметка не сохранится */ } };
  OB.updateTopicCount = function () {
    const link = document.querySelector('[data-side-link="topics"]'); if (!link) return;
    const map = seen(), n = all().filter(t => !t.closed_at && fresh(t, map)).length; let el = link.querySelector('.side-count');
    if (!el) { if (!n) return; el = document.createElement('span'); el.className = 'side-count'; link.append(el); }
    el.textContent = n; el.classList.toggle('hidden', !n); el.title = 'Темы с новыми комментариями';
  };

  const run = async (method, path, body, message) => {
    try { await OB.api(method, path, body); await OB.refresh(); OB.rerender(); if (message) OB.success(message); return true; } catch (e) { OB.error(e); await OB.refresh().catch(() => {}); return false; }
  };
  const dueBadge = (t) => (t.closed_at ? `<span class="badge badge-neutral">Завершена ${dayOf(t.closed_at)}</span>`
    : !t.due_date ? '<span class="badge badge-outline">Бессрочная</span>'
      : overdue(t) ? `<span class="badge badge-overdue">${OB.icon('clock', 12)} Просрочена: ${fullDate(t.due_date)}</span>` : `<span class="badge badge-outline">${OB.icon('clock', 12)} до ${fullDate(t.due_date)}</span>`);

  // ---------- список ----------
  function render(root, ctx = {}) {
    const id = ctx.query && ctx.query.topic;
    if (id) { const t = topic(id); if (t) { renderTopic(root, t); return; } }
    const map = seen(), q = state.search.trim().toLowerCase(), can = !offline() && OB.me().role !== 'reader';
    const list = all().filter(t => !!t.closed_at === (state.tab === 'closed') && (!q || `${t.title} ${t.goal} ${t.author_name}`.toLowerCase().includes(q)))
      .sort((a, b) => (state.tab === 'closed' ? b.closed_at.localeCompare(a.closed_at) : overdue(b) - overdue(a) || b.updated_at.localeCompare(a.updated_at)));
    const count = (closed) => all().filter(t => !!t.closed_at === closed).length;
    root.innerHTML = `<div class="page-head"><div><h1>Обсуждения</h1><div class="desc">У каждой темы есть цель. Когда она достигнута, автор завершает тему с итоговым комментарием, и тема уходит в архив.</div></div>
        <div class="page-actions">${can ? `<button class="btn btn-primary" data-topic-new>${OB.icon('plus', 16)} Новая тема</button>` : ''}</div></div>
      ${id ? '<div class="alert alert-info mb-12"><div>Тема не найдена: её удалили или вас нет в списке участников.</div></div>' : ''}
      <div class="filter-bar"><div class="segmented">${[['open', 'Открытые', false], ['closed', 'Архив', true]].map(([k, l, c]) => `<button class="${state.tab === k ? 'active' : ''}" data-topic-tab="${k}">${l} · ${count(c)}</button>`).join('')}</div>
        <div class="search-box"><span class="icon">${OB.icon('search', 15)}</span><input class="input" data-topic-search placeholder="Поиск по темам…" value="${OB.esc(state.search)}"></div></div>
      ${list.length ? `<div class="topic-list">${list.map(t => { const n = posts(t.id).length, unread = fresh(t, map); return `<a class="card topic-card ${overdue(t) ? 'overdue' : ''}" href="#/topics?topic=${t.id}" data-topic="${t.id}">
          <span class="row gap-6 wrap">${dueBadge(t)}${unread ? `<span class="badge badge-new">Новых: ${unread}</span>` : ''}</span><span class="topic-title">${OB.esc(t.title)}</span><span class="topic-goal"><b>Цель:</b> ${OB.esc(OB.plainText(t.goal))}</span>
          ${t.final_comment ? `<span class="topic-goal"><b>Итог:</b> ${OB.esc(OB.plainText(t.final_comment))}</span>` : ''}
          <span class="muted small">${OB.esc(t.author_name)} · ${dayOf(t.created_at)} · участников: ${t.member_ids.filter(x => x !== t.author_id).length + 1} · ${n} ${OB.plural(n, 'комментарий', 'комментария', 'комментариев')}</span></a>`; }).join('')}</div>`
        : OB.emptyState('message', state.tab === 'closed' ? 'В архиве пусто' : 'Открытых тем нет', q ? 'По запросу ничего не найдено.' : state.tab === 'closed' ? 'Сюда попадают завершённые темы.' : 'Создайте тему, укажите цель и пригласите участников.')}`;
    root.querySelector('[data-topic-new]')?.addEventListener('click', () => openEditor(null));
    root.querySelectorAll('[data-topic-tab]').forEach(b => b.onclick = () => { state.tab = b.dataset.topicTab; render(root); });
    root.querySelector('[data-topic-search]').oninput = OB.debounce((e) => { state.search = e.target.value; render(root); const i = root.querySelector('[data-topic-search]'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250);
  }

  // ---------- тема ----------
  function pollHTML(t, p) {
    const q = p.poll, live = !t.closed_at && !q.closed && !offline(), share = (n) => (q.total ? Math.round(n / q.total * 100) : 0);
    const note = `${q.anonymous ? 'Анонимный опрос' : 'Открытый опрос'}${q.multiple ? ', можно выбрать несколько' : ''}${q.closed ? ' · завершён' : ''}`;
    const body = q.counts ? q.options.map((o, i) => `<div class="poll-result ${q.mine.includes(i) ? 'mine' : ''}" ${q.voters ? `title="${OB.esc(names(q.voters[i]) || 'Никто не выбрал')}"` : ''}><div class="row between gap-8"><span>${q.mine.includes(i) ? OB.icon('check', 13) + ' ' : ''}${OB.esc(o)}</span><b>${share(q.counts[i])}%</b></div><div class="poll-track"><i style="width:${share(q.counts[i])}%"></i></div>${q.voters && q.voters[i].length ? `<div class="muted small">${OB.esc(names(q.voters[i]))}</div>` : `<div class="muted small">${q.counts[i]} ${OB.plural(q.counts[i], 'голос', 'голоса', 'голосов')}</div>`}</div>`).join('')
      : q.options.map((o, i) => (q.multiple ? `<label class="checkbox poll-option"><input type="checkbox" value="${i}" data-poll-choice ${live ? '' : 'disabled'}><span>${OB.esc(o)}</span></label>` : `<button type="button" class="poll-option" data-vote="${i}" ${live ? '' : 'disabled'}>${OB.esc(o)}</button>`)).join('');
    const actions = live ? [q.multiple && !q.counts ? '<button type="button" class="btn btn-sm btn-primary" data-vote-many>Голосовать</button>' : '', q.mine.length ? '<button type="button" class="link-btn small" data-vote-clear>Отозвать голос</button>' : '', manages(t) || p.user_id === OB.me().id ? (p.user_id === OB.me().id || OB.isAdmin() ? '<button type="button" class="link-btn small" data-poll-close>Завершить опрос</button>' : '') : ''].filter(Boolean).join('') : '';
    return `<div class="poll" data-poll="${p.id}"><div class="muted small">${note}</div>${body}<div class="row gap-12 wrap">${actions}<span class="muted small">Проголосовали: ${q.total}</span></div></div>`;
  }
  function postHTML(t, p) {
    const me = OB.me().id, live = !t.closed_at && !offline(), mayDelete = !t.closed_at && (offline() ? p.id < 0 : p.user_id === me || OB.isAdmin());
    const chips = (p.reactions || []).map(r => `<button type="button" class="reaction ${r.user_ids.includes(me) ? 'mine' : ''}" data-react="${r.emoji}" title="${OB.esc(names(r.user_ids))}" ${live ? '' : 'disabled'}>${r.emoji} ${r.user_ids.length}</button>`).join('');
    return `<div class="comment-item" data-post="${p.id}">${OB.avatar(OB.user(p.user_id) || { display_name: p.user_name })}<div class="grow"><div class="meta"><b>${OB.esc(OB.user(p.user_id)?.display_name || p.user_name)}</b><span>${OB.fmtDateTime(p.created_at)}</span>${mayDelete ? '<button class="link-btn" data-post-delete style="margin-left:auto;color:var(--muted)">Удалить</button>' : ''}</div>
      <div class="body">${p.poll ? `<b>${OB.richText(p.body)}</b>` : OB.richText(p.body)}</div>${OB.imagesHTML((p.images || []).map(i => ({ path: '/api/topic-images/' + i.id, name: i.name })))}${p.poll ? pollHTML(t, p) : ''}
      <div class="reactions">${chips}${live ? `<details class="reaction-add"><summary title="Поставить реакцию" aria-label="Поставить реакцию">${OB.icon('smile', 16)}</summary><div class="reaction-menu">${REACTIONS.map(e => `<button type="button" data-react="${e}">${e}</button>`).join('')}</div></details>` : ''}</div></div></div>`;
  }
  function dueHTML(t) {
    if (t.closed_at || !t.due_date || t.due_date > OB.today()) return '';
    const over = overdue(t), text = over ? `Срок обсуждения истёк ${fullDate(t.due_date)}.` : 'Сегодня истекает срок обсуждения.';
    if (!manages(t)) return over ? `<div class="alert topic-due"><div>${text}</div></div>` : '';
    return `<div class="alert topic-due"><div class="grow"><b>${text}</b> ${t.due_kept === t.due_date ? 'Вы решили оставить тему открытой.' : 'Завершите тему или увеличьте срок. Если отказаться, тема останется просроченной.'}
      <div class="row gap-8 wrap mt-8"><button class="btn btn-sm btn-primary" data-topic-close>${OB.icon('check', 14)} Завершить</button><button class="btn btn-sm" data-topic-extend>${OB.icon('calendar', 14)} Увеличить срок</button>${t.due_kept === t.due_date ? '' : '<button class="btn btn-sm" data-topic-keep>Оставить как есть</button>'}</div></div></div>`;
  }
  function renderTopic(root, t) {
    const list = posts(t.id), manage = manages(t), open = !t.closed_at, people = [t.author_id, ...t.member_ids.filter(x => x !== t.author_id)].map(OB.user).filter(Boolean);
    const draft = state.drafts.get(t.id) || OB.newDraft(); state.drafts.set(t.id, draft); markSeen(t);
    const mayDelete = !offline() && (OB.isAdmin() || (manage && open && !t.due_date));
    root.innerHTML = `<div class="page-head"><div><a class="small" href="#/topics">← Все обсуждения</a><h1 class="mt-4">${OB.esc(t.title)}</h1><div class="row gap-6 wrap mt-8">${dueBadge(t)}<span class="muted small">${OB.esc(t.author_name)} · создана ${dayOf(t.created_at)}</span></div></div>
        <div class="page-actions"><button class="btn" data-topic-pdf>${OB.icon('download', 15)} Выгрузить в PDF</button>${manage && open ? `<button class="btn" data-topic-edit>${OB.icon('edit', 15)} Изменить</button>` : ''}${manage && open && !t.due_date ? `<button class="btn" data-topic-force>${OB.icon('archive', 15)} В архив</button>` : ''}${mayDelete ? `<button class="btn btn-danger-soft" data-topic-delete>${OB.icon('trash', 15)} Удалить</button>` : ''}${manage && !open ? `<button class="btn" data-topic-reopen>${OB.icon('refresh', 15)} Вернуть из архива</button>` : ''}${manage && open ? `<button class="btn btn-primary" data-topic-close>${OB.icon('check', 15)} Завершить тему</button>` : ''}</div></div>
      ${dueHTML(t)}
      ${open ? '' : `<div class="card card-pad mb-12 topic-final"><div class="section-title">Итог обсуждения</div><div class="topic-text">${t.final_comment ? OB.richText(t.final_comment) : 'Тема отправлена в архив без итогового комментария.'}</div><div class="muted small mt-8">${OB.esc(t.closed_name)} · ${OB.fmtDateTime(t.closed_at)}</div></div>`}
      <div class="card card-pad mb-12"><div class="section-title">Цель</div><div class="topic-text">${OB.richText(t.goal)}</div>${t.body ? `<div class="divider"></div><div class="topic-text">${OB.richText(t.body)}</div>` : ''}
        <div class="divider"></div><div class="row gap-6 wrap small">${people.map(u => `<span class="row gap-6 topic-person">${OB.avatar(u, 'sm')} ${OB.esc(u.display_name)}${u.id === t.author_id ? ' <span class="muted">автор</span>' : ''}</span>`).join('')}</div></div>
      <div class="card card-pad"><div class="section-title">Комментарии <span class="pill-count">${list.length}</span></div>${list.map(p => postHTML(t, p)).join('') || '<div class="muted small mt-8">Комментариев пока нет.</div>'}
        ${open ? `<div class="mt-12">${OB.composerHTML({ tools: offline() ? '' : `<button type="button" class="btn btn-sm btn-ghost" data-topic-poll>${OB.icon('reports', 15)} Опрос</button>` })}</div>` : ''}</div>`;

    const on = (sel, fn) => root.querySelectorAll(sel).forEach(b => b.onclick = () => fn(b)), url = '/api/topics/' + t.id;
    OB.bindImages(root);
    OB.bindComposer(root, draft, { people: () => OB.topicAudience(t), async onSend(body, clear) { await OB.api('POST', url + '/posts', body); clear(); await OB.refresh(); OB.rerender(); root.querySelector('[data-post]:last-of-type')?.scrollIntoView({ block: 'nearest' }); } });
    on('[data-topic-pdf]', () => openExport(t)); on('[data-topic-edit]', () => openEditor(t)); on('[data-topic-extend]', () => openEditor(t, true)); on('[data-topic-poll]', () => openPoll(t));
    on('[data-topic-close]', () => openClose(t)); on('[data-topic-keep]', () => run('POST', url + '/keep', {}, 'Тема останется просроченной'));
    on('[data-topic-reopen]', async () => { if (await OB.confirm({ title: 'Вернуть тему из архива?', text: 'Итоговый комментарий будет удалён, обсуждение продолжится.', confirmText: 'Вернуть', danger: false })) run('POST', url + '/reopen', {}, 'Тема снова открыта'); });
    on('[data-topic-force]', async () => { if (await OB.confirm({ title: 'Отправить тему в архив?', text: 'Бессрочную тему можно отправить в архив без итогового комментария.', confirmText: 'В архив', danger: false })) run('POST', url + '/close', { force: true }, 'Тема в архиве'); });
    on('[data-topic-delete]', async () => { if (await OB.confirm({ title: 'Удалить тему?', text: 'Тема удалится вместе с комментариями и изображениями. Вернуть её нельзя.', confirmText: 'Удалить' }) && await run('DELETE', url, undefined, 'Тема удалена')) location.hash = '#/topics'; });
    root.querySelectorAll('[data-post]').forEach(el => {
      const id = Number(el.dataset.post), path = '/api/topic-posts/' + id, inside = (sel, fn) => el.querySelectorAll(sel).forEach(b => b.onclick = () => fn(b));
      inside('[data-react]', (b) => run('POST', path + '/reaction', { emoji: b.dataset.react }));
      inside('[data-vote]', (b) => run('POST', path + '/vote', { choices: [Number(b.dataset.vote)] }));
      inside('[data-vote-many]', () => { const choices = [...el.querySelectorAll('[data-poll-choice]:checked')].map(i => Number(i.value)); if (!choices.length) OB.toast('Отметьте хотя бы один вариант', 'error'); else run('POST', path + '/vote', { choices }); });
      inside('[data-vote-clear]', () => run('POST', path + '/vote', { choices: [] }));
      inside('[data-poll-close]', async () => { if (await OB.confirm({ title: 'Завершить опрос?', text: 'Голосовать больше будет нельзя, итоги увидят все участники.', confirmText: 'Завершить', danger: false })) run('POST', path + '/close-poll', {}); });
      inside('[data-post-delete]', async () => { if (await OB.confirm({ title: 'Удалить комментарий?', text: 'Вернуть его нельзя.', confirmText: 'Удалить' })) run('DELETE', path); });
    });
  }

  // ---------- формы ----------
  function openEditor(t, dueOnly = false) {
    const members = t ? t.member_ids : [], people = OB.state.users.filter(u => (u.active && u.id !== (t ? t.author_id : OB.me().id)) || members.includes(u.id)), due = t && !dueOnly ? t.due_date : monthLater();
    OB.openModal({
      title: dueOnly ? 'Увеличить срок' : t ? 'Изменить тему' : 'Новая тема', size: dueOnly ? 'sm' : 'lg',
      body: `<div class="form-grid">${dueOnly ? '' : `<div class="field span-2"><label>Тема <span class="req">*</span></label><input class="input" data-t-title maxlength="200" value="${OB.esc(t ? t.title : '')}"></div>
        <div class="field span-2"><label>Цель обсуждения <span class="req">*</span></label><textarea class="textarea" rows="2" data-t-goal maxlength="2000" placeholder="Что нужно решить или получить в итоге">${OB.esc(t ? t.goal : '')}</textarea></div>
        <div class="field span-2"><label>Подробности</label><textarea class="textarea" rows="3" data-t-body maxlength="10000">${OB.esc(t ? t.body : '')}</textarea></div>
        <div class="field span-2"><label>Участники</label>${OB.pickerHTML('topic-members', OB.userItems(people), members, { empty: 'Никто не выбран' })}<label class="checkbox mt-8"><input type="checkbox" data-t-everyone><span>Все сотрудники</span></label><span class="hint">Тему видят и комментируют только участники, автор и администратор.</span></div>`}
        <div class="field span-2"><label>Срок обсуждения</label><input type="date" class="input" data-t-due value="${OB.esc(due || '')}" ${due ? '' : 'disabled'}><label class="checkbox mt-8"><input type="checkbox" data-t-forever ${due ? '' : 'checked'}><span>Бессрочная тема</span></label></div></div>`,
      footer: `<button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-t-save>${t ? 'Сохранить' : 'Создать тему'}</button>`,
      onMount(el, close) {
        const get = (k) => el.querySelector(`[data-t-${k}]`), date = get('due'), picker = el.querySelector('[data-picker="topic-members"]');
        get('forever').onchange = (e) => { date.disabled = e.target.checked; date.value = e.target.checked ? '' : date.value || monthLater(); };
        if (picker) get('everyone').onchange = (e) => { picker.querySelectorAll('[data-picker-value]').forEach(i => { i.checked = e.target.checked; }); picker.querySelector('[data-picker-value]')?.dispatchEvent(new Event('change', { bubbles: true })); };
        get('save').onclick = async (e) => {
          const forever = get('forever').checked; if (!forever && !date.value) { OB.toast('Укажите срок или отметьте «Бессрочная тема»', 'error'); return; }
          const body = { due_date: forever ? null : date.value };
          if (!dueOnly) {
            Object.assign(body, { title: get('title').value.trim(), goal: get('goal').value.trim(), body: get('body').value, member_ids: OB.readPicker(el, 'topic-members') });
            if (!body.title || !body.goal) { OB.toast(body.title ? 'Укажите цель обсуждения' : 'Укажите тему', 'error'); return; }
          }
          e.target.disabled = true;
          try { const r = await OB.api(t ? 'PATCH' : 'POST', t ? '/api/topics/' + t.id : '/api/topics', body); await OB.refresh(); close(); if (t) OB.rerender(); else { state.tab = 'open'; location.hash = '#/topics?topic=' + r.id; } OB.success(t ? 'Тема изменена' : 'Тема создана'); } catch (err) { e.target.disabled = false; OB.error(err); }
        };
      },
    });
  }
  function openClose(t) {
    OB.openModal({
      title: 'Завершить тему', sub: 'Тема перейдёт в архив и станет доступна только для чтения', size: 'md',
      body: `<div class="muted small mb-12"><b>Цель:</b> ${OB.esc(OB.plainText(t.goal))}</div><div class="field"><label>Итоговый комментарий <span class="req">*</span></label><textarea class="textarea" rows="4" data-t-final maxlength="5000" placeholder="Кратко: как достигнута цель"></textarea></div>`,
      footer: '<button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-t-finish>Завершить</button>',
      onMount(el, close) {
        el.querySelector('[data-t-finish]').onclick = async () => { const final_comment = el.querySelector('[data-t-final]').value.trim(); if (!final_comment) { OB.toast('Напишите итоговый комментарий', 'error'); return; } if (await run('POST', `/api/topics/${t.id}/close`, { final_comment }, 'Тема завершена и перенесена в архив')) close(); };
      },
    });
  }
  function openPoll(t) {
    OB.openModal({
      title: 'Новый опрос', size: 'md',
      body: `<div class="field"><label>Вопрос <span class="req">*</span></label><input class="input" data-q-text maxlength="1000"></div><div class="field mt-12"><label>Варианты ответа <span class="req">*</span></label><div class="stack gap-8" data-q-options></div></div>
        <div class="stack gap-8 mt-12"><label class="checkbox"><input type="checkbox" data-q-multiple><span>Можно выбрать несколько вариантов</span></label><label class="checkbox"><input type="checkbox" data-q-anonymous><span>Анонимный опрос: имена проголосовавших не показываются</span></label></div>`,
      footer: '<button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-q-save>Опубликовать</button>',
      onMount(el, close) {
        const box = el.querySelector('[data-q-options]'), add = () => { const i = document.createElement('input'); i.className = 'input'; i.maxLength = 200; i.placeholder = `Вариант ${box.children.length + 1}`; box.append(i); };
        add(); add(); add();
        // Новая строка появляется, когда заполнена последняя.
        box.oninput = () => { if (box.lastElementChild.value.trim() && box.children.length < 12) add(); };
        el.querySelector('[data-q-save]').onclick = async () => {
          const flag = (k) => el.querySelector(`[data-q-${k}]`).checked, body = el.querySelector('[data-q-text]').value.trim(), options = [...box.children].map(i => i.value.trim()).filter(Boolean);
          if (!body || options.length < 2) { OB.toast(body ? 'Нужно хотя бы два варианта ответа' : 'Напишите вопрос', 'error'); return; }
          if (await run('POST', `/api/topics/${t.id}/posts`, { body, poll: { options, multiple: flag('multiple'), anonymous: flag('anonymous') } }, 'Опрос опубликован')) close();
        };
      },
    });
  }

  // ---------- выгрузка ----------
  OB.topicPDF = async function (t, { comments = true, images = true } = {}) {
    const d = OB.pdfWriter(), field = (label, value) => { d.keep(48); d.text(label, { size: 11, bold: true, color: '#667085' }); d.text(value, { size: 14, gap: 12 }); }, small = { size: 11.5 };
    d.text(t.title, { size: 24, bold: true, gap: 6 }); d.text(`Обсуждение · выгружено ${fullDate(OB.today())}`, { size: 11, color: '#667085', gap: 16 });
    field('Автор темы', t.author_name); field('Создана', dayOf(t.created_at)); field('Срок', t.due_date ? fullDate(t.due_date) + (overdue(t) ? ' (просрочена)' : '') : 'Без срока');
    field('Цель', OB.plainText(t.goal)); if (t.body) field('Подробности', OB.plainText(t.body));
    field('Комментарий при завершении темы', t.closed_at ? `${t.final_comment ? OB.plainText(t.final_comment) : 'Тема отправлена в архив без итогового комментария.'}\n${t.closed_name}, ${OB.fmtDateTime(t.closed_at)}` : 'Тема ещё не завершена.');
    if (comments) {
      const list = posts(t.id); d.line(); d.text(`Комментарии (${list.length})`, { size: 14, bold: true, gap: 8 });
      for (const p of list) {
        d.keep(44); d.text(`${p.user_name} · ${OB.fmtDateTime(p.created_at)}`, { ...small, bold: true }); if (p.body) d.text(OB.plainText(p.body), { ...small, bold: !!p.poll });
        if (p.poll) p.poll.options.forEach((o, i) => d.text(p.poll.counts ? `${o} — ${p.poll.counts[i]} (${p.poll.total ? Math.round(p.poll.counts[i] / p.poll.total * 100) : 0}%)` : o, { ...small, indent: 12 }));
        for (const i of p.images || []) { if (images && !offline()) await d.image(await OB.fetchImage('/api/topic-images/' + i.id)); else d.text(`[Изображение: ${i.name}]`, { ...small, color: '#667085' }); }
        if ((p.reactions || []).length) d.text(p.reactions.map(r => `${r.emoji} ${r.user_ids.length}`).join('   '), { ...small, color: '#475467' });
        d.space(9);
      }
    }
    return d.blob();
  };
  function openExport(t) {
    const n = posts(t.id).length, pictures = posts(t.id).some(p => (p.images || []).length) && !offline();
    OB.openModal({
      title: 'Выгрузить тему в PDF', sub: 'В файле всегда есть тема, автор, цель и итог', size: 'sm',
      body: `<div class="stack gap-8"><label class="checkbox"><input type="checkbox" data-x-comments ${n ? 'checked' : 'disabled'}><span>Все комментарии (${n}), мелким шрифтом</span></label>${pictures ? '<label class="checkbox"><input type="checkbox" data-x-images checked><span>Изображения из комментариев</span></label>' : ''}</div>`,
      footer: `<button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-x-save>${OB.icon('download', 15)} Сохранить PDF</button>`,
      onMount(el, close) {
        el.querySelector('[data-x-save]').onclick = async (e) => {
          e.target.disabled = true;
          try { OB.download(`${t.title.slice(0, 80)}.pdf`, await OB.topicPDF(t, { comments: el.querySelector('[data-x-comments]').checked, images: !!el.querySelector('[data-x-images]')?.checked })); close(); } catch (err) { e.target.disabled = false; OB.error(err); }
        };
      },
    });
  }
  OB.views.topics = { render };
})();
