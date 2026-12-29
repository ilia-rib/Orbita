// Список сотрудников для руководителей. Личные данные открываются только при выданном разрешении.
(function () {
  'use strict';
  const OB = window.Orbita;
  let people = null, search = '', loadedFor = null;

  function render(root) {
    if (OB.mode === 'offline' || !OB.me().is_leader) { root.innerHTML = OB.emptyState('users', 'Раздел недоступен', 'Список сотрудников видят руководители и администраторы при работе с сервером.'); return; }
    root.innerHTML = `<div class="page-head"><div><h1>Сотрудники</h1><div class="desc">Все работающие сотрудники. Личные данные открываются, если администратор дал вам разрешение.</div></div></div>
      <div class="row gap-8 mb-12" style="flex-wrap:wrap"><input class="input" data-people-search placeholder="Имя, логин, отдел или должность" aria-label="Найти сотрудника" value="${OB.esc(search)}" style="max-width:360px"><span class="muted small" data-people-count></span></div><div data-people-list></div>`;
    const draw = () => {
      const box = root.querySelector('[data-people-list]'); if (!box || !people) return;
      const q = search.trim().toLowerCase(), full = (u) => [u.last_name, u.first_name, u.middle_name].filter(Boolean).join(' ');
      const found = people.filter(u => `${u.display_name} ${full(u)} ${u.username} ${u.email} ${u.departments.join(' ')} ${u.position || ''}`.toLowerCase().includes(q));
      root.querySelector('[data-people-count]').textContent = `${found.length} ${OB.plural(found.length, 'сотрудник', 'сотрудника', 'сотрудников')}`;
      box.innerHTML = found.length ? `<div class="table-wrap"><div class="table-scroll"><table class="data-table"><thead><tr><th>Сотрудник</th><th>Должность</th><th>Отделы</th><th>Роль</th><th></th></tr></thead><tbody>${found.map(u => `<tr>
        <td><span class="row gap-8">${OB.avatar(OB.user(u.id) || u)}<span><span class="strong">${OB.esc(u.display_name)}</span><br><span class="muted small">${OB.esc([full(u) !== u.display_name ? full(u) : '', '@' + u.username, u.email].filter(Boolean).join(' · '))}</span></span></span></td>
        <td>${u.position === null ? '<span class="muted small">нет доступа</span>' : OB.esc(u.position || '—')}</td><td>${OB.esc(u.departments.join(', ') || '—')}</td><td>${OB.roleLabel(u.role)}</td>
        <td style="text-align:right">${u.can_view_personal ? `<button class="btn btn-sm" data-person="${u.id}">Личные данные</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>` : OB.emptyState('users', 'Никого не нашлось', 'Измените запрос.');
      box.querySelectorAll('[data-person]').forEach(b => b.onclick = () => OB.openPersonal(Number(b.dataset.person)));
    };
    root.querySelector('[data-people-search]').oninput = (e) => { search = e.target.value; draw(); };
    if (loadedFor !== OB.me().id) people = null;
    draw();
    const me = OB.me().id;
    OB.api('GET', '/api/people').then(r => { people = r.people; loadedFor = me; draw(); }).catch(OB.error);
  }
  OB.views.people = { render };
})();
