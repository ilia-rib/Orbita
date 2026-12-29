// Уведомления о задачах и охрана входа администратора (выход по бездействию).
(function () {
  'use strict';
  const OB = window.Orbita;
  const TEXT = {
    assigned: ['user', 'назначил(а) вам задачу'], review: ['check', 'передал(а) задачу вам на проверку'],
    started: ['clock', 'принял(а) задачу в работу'], done: ['check', 'завершил(а) задачу'],
  };
  const list = () => (OB.state && OB.state.notifications) || [];
  const unread = () => list().filter(n => !n.read_at);
  const phrase = (n) => { const t = OB.task(n.task_id); return `${n.actor_name || 'Система'} ${(TEXT[n.kind] || ['', 'изменил(а) задачу'])[1]} ${t ? `${t.key} · ${t.title}` : ''}`; };
  let lastSeen = null, owner = null;

  /** Обновляет счётчик на колокольчике и в заголовке вкладки; о новых уведомлениях сообщает всплывающим текстом. */
  OB.updateBell = function () {
    const bell = document.getElementById('bell-btn'), me = OB.me(); if (!bell || !me) return;
    const n = unread().length, max = Math.max(0, ...list().map(x => x.id));
    bell.querySelector('.bell-count').textContent = n > 99 ? '99+' : n; bell.querySelector('.bell-count').classList.toggle('hidden', !n);
    bell.setAttribute('aria-label', n ? `Уведомления: новых ${n}` : 'Уведомления');
    document.title = document.title.replace(/^\(\d+\) /, '').replace(/^/, n ? `(${n}) ` : '');
    if (owner !== me.id) { owner = me.id; lastSeen = max; return; }
    const fresh = unread().filter(x => x.id > lastSeen); lastSeen = Math.max(lastSeen, max);
    if (fresh.length > 3) OB.toast(`Новых уведомлений: ${fresh.length}`, 'info', 7000); else fresh.reverse().forEach(x => OB.toast(phrase(x), 'info', 7000));
  };
  async function markRead(ids) {
    try { await OB.api('POST', '/api/notifications/read', ids ? { ids } : {}); await OB.refresh(); OB.updateBell(); } catch (e) { OB.error(e); }
  }
  OB.openNotifications = function () {
    const items = list();
    OB.openModal({
      title: 'Уведомления', size: 'md',
      body: `${items.length ? `<div class="notify-list">${items.map(n => { const t = OB.task(n.task_id); return `<button type="button" class="notify-row ${n.read_at ? '' : 'unread'}" data-notify="${n.id}">${OB.icon((TEXT[n.kind] || ['info'])[0], 16)}<span class="grow"><b>${OB.esc(n.actor_name || 'Система')}</b> ${(TEXT[n.kind] || ['', 'изменил(а) задачу'])[1]}<br><span class="task-key">${OB.esc(t ? t.key : '')}</span> ${OB.esc(t ? t.title : 'Задача недоступна')}</span><span class="muted small nowrap">${OB.timeAgo(n.created_at)}</span></button>`; }).join('')}</div>` : OB.emptyState('check', 'Уведомлений нет', 'Здесь появятся назначенные вам задачи, задачи на проверку, а у руководителей — ещё начало и завершение задач.')}
        ${items.some(n => !n.read_at) ? '<div class="modal-foot modal-foot-inline"><button class="btn" data-notify-all>Отметить все прочитанными</button></div>' : ''}`,
      onMount(el, close) {
        el.querySelectorAll('[data-notify]').forEach(b => b.onclick = () => { const n = items.find(x => x.id === Number(b.dataset.notify)); close(); if (!n.read_at) markRead([n.id]); OB.openTask(n.task_id, { onChanged: () => OB.rerender() }); });
        el.querySelector('[data-notify-all]')?.addEventListener('click', () => { close(); markRead(); });
      },
    });
  };

  // ---------- выход администратора по бездействию ----------
  // Нужен там, где сервер не видит отключения RDP: браузер открыт на другом компьютере или слежение не работает.
  const KEY = 'orbita_active';
  const stored = () => { try { return Number(localStorage.getItem(KEY)) || 0; } catch { return 0; } };
  let active = 0;
  OB.touchActivity = function () { const now = Date.now(); if (now - active < 3000) return; active = now; try { localStorage.setItem(KEY, String(now)); } catch { /* только в этой вкладке */ } };
  for (const e of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) window.addEventListener(e, () => { if (!OB.idleExpired()) OB.touchActivity(); }, { passive: true, capture: true });
  OB.guard = () => (OB.mode === 'offline' ? null : (OB.me() || {}).guard || null);
  OB.idleExpired = function () {
    const g = OB.guard(), last = Math.max(active, stored());
    return !!g && g.idle_minutes > 0 && last > 0 && Date.now() - last > g.idle_minutes * 60000;
  };
})();
