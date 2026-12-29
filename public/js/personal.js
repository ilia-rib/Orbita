// Личные данные сотрудника: просмотр, правка, выгрузка в текст. В автономной версии недоступны.
(function () {
  'use strict';
  const OB = window.Orbita;
  const date = (d) => (d ? OB.toDateStr(OB.parseDate(d)).split('-').reverse().join('.') : '');

  OB.ageOf = function (birth) {
    if (!birth) return null;
    const [y, m, d] = birth.split('-').map(Number), now = new Date();
    const age = now.getFullYear() - y - (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d) ? 1 : 0);
    return age >= 0 ? age : null;
  };
  const ageText = (birth) => { const a = OB.ageOf(birth); return a === null ? '' : a === 0 ? 'меньше года' : `${a} ${OB.plural(a, 'год', 'года', 'лет')}`; };
  const withAge = (birth) => (birth ? date(birth) + (ageText(birth) ? ` (${ageText(birth)})` : '') : '');

  /** Разделы для показа и для текста: [заголовок, [[подпись, значение], …]]. */
  function sections(user, d) {
    const passport = [d.passport_series, d.passport_number].filter(Boolean).join(' ');
    const children = (d.children || []).map((c, i) => [`${i + 1}. ${c.name}`, withAge(c.birth_date) || 'дата рождения не указана']);
    return [
      ['Основное', [...(user.first_name || user.last_name ? [] : [['Отображаемое имя', user.display_name]]), ['Фамилия', user.last_name], ['Имя', user.first_name], ['Отчество', user.middle_name], ['Дата рождения', withAge(d.birth_date)], ['Место рождения', d.birth_place]]],
      ['Паспорт', [['Серия и номер', passport], ['Дата выдачи', date(d.passport_issued_at)], ['Кем выдан', d.passport_issued_by], ['Адрес регистрации', d.registration_address]]],
      ['Форма допуска', [['Номер', d.clearance_number], ['Дата', date(d.clearance_date)]]],
      ['Семья', [['Семейное положение', { married: 'женат (замужем)', single: 'не женат (не замужем)' }[d.marital_status] || ''], ...(children.length ? children : [['Дети', 'нет сведений']])]],
    ];
  }
  OB.personalText = function (user, d) {
    return ['ЛИЧНЫЕ ДАННЫЕ', `Сформировано: ${date(OB.today())}`, ...sections(user, d).flatMap(([title, rows]) => ['', title.toUpperCase(), ...rows.map(([k, v]) => `  ${k}: ${v || '—'}`)])].join('\r\n') + '\r\n';
  };

  OB.openPersonal = async function (ownerId) {
    let user = OB.user(ownerId); if (!user) return;
    let res; try { res = await OB.api('GET', `/api/users/${ownerId}/personal`); } catch (e) { OB.error(e); return; }
    let editing = false;
    const input = (key, label, type = 'text', extra = '') => `<div class="field ${extra}"><label>${label}</label><input class="input" type="${type}" data-pd="${key}" value="${OB.esc(res.data[key] || '')}" autocomplete="off"></div>`;
    const childRow = (c = {}) => `<div class="row gap-8 mb-8" data-child><input class="input grow" data-child-name placeholder="Имя ребёнка" aria-label="Имя ребёнка" value="${OB.esc(c.name || '')}" maxlength="160"><input class="input" type="date" data-child-date aria-label="Дата рождения ребёнка" value="${OB.esc(c.birth_date || '')}" style="width:150px"><span class="muted small nowrap" data-child-age style="min-width:58px">${ageText(c.birth_date)}</span><button type="button" class="icon-btn" data-child-del title="Убрать" aria-label="Убрать">${OB.icon('x', 15)}</button></div>`;
    const viewHTML = () => `${sections(user, res.data).map(([title, rows]) => `<div class="section-title mt-12 mb-8">${title}</div>${rows.map(([k, v]) => `<div class="kv"><span class="k">${OB.esc(k)}</span><span class="v">${OB.esc(v || '—')}</span></div>`).join('')}`).join('')}
      ${res.viewer_ids ? `<div class="divider"></div><div class="field"><label>Кому ещё разрешено видеть эти данные</label>${OB.pickerHTML('personal-viewers', OB.userItems(OB.activeUsers().filter(u => u.id !== ownerId && u.role !== 'admin')), res.viewer_ids, { empty: 'Никому, кроме владельца и администраторов' })}</div><button class="btn btn-sm mt-8" data-pd-access>Сохранить доступ</button>` : ''}
      <div class="modal-foot modal-foot-inline"><button class="btn left" data-pd-copy>${OB.icon('copy', 15)} Скопировать</button><button class="btn" data-pd-file>${OB.icon('download', 15)} Сохранить в файл</button>${res.can_edit ? `<button class="btn btn-primary" data-pd-edit>${OB.icon('edit', 15)} Изменить</button>` : ''}</div>`;
    const editHTML = () => `<div class="form-grid">
      ${OB.nameFieldsHTML(user, { display: false })}<div class="field"></div>
      ${input('birth_date', 'Дата рождения', 'date')}${input('birth_place', 'Место рождения')}
      ${input('passport_series', 'Серия паспорта')}${input('passport_number', 'Номер паспорта')}
      ${input('passport_issued_at', 'Когда выдан', 'date')}${input('passport_issued_by', 'Кем выдан')}
      ${input('registration_address', 'Адрес регистрации', 'text', 'span-2')}
      ${input('clearance_number', 'Форма допуска: номер')}${input('clearance_date', 'Форма допуска: дата', 'date')}
      <div class="field span-2"><label>Семейное положение</label><select class="select" data-pd="marital_status">${OB.optionsHTML([{ value: 'married', label: 'Женат (замужем)' }, { value: 'single', label: 'Не женат (не замужем)' }], res.data.marital_status, 'Не указано')}</select></div>
      <div class="field span-2"><label>Дети</label><div data-children>${(res.data.children || []).map(childRow).join('')}</div><button type="button" class="btn btn-sm" data-child-add style="align-self:flex-start">${OB.icon('plus', 14)} Добавить ребёнка</button></div></div>
      <div class="modal-foot modal-foot-inline"><button class="btn" data-pd-cancel>Отмена</button><button class="btn btn-primary" data-pd-save>${OB.icon('save', 15)} Сохранить</button></div>`;
    OB.openModal({
      title: 'Личные данные', sub: user.display_name, size: 'lg', body: '<div data-pd-body></div>',
      onMount(el) {
        const body = el.querySelector('[data-pd-body]');
        const on = (sel, fn) => { const b = body.querySelector(sel); if (b) b.onclick = fn; };
        const reload = async () => { res = await OB.api('GET', `/api/users/${ownerId}/personal`); editing = false; draw(); };
        function draw() {
          body.innerHTML = editing ? editHTML() : viewHTML();
          on('[data-pd-copy]', () => OB.copy(OB.personalText(user, res.data)));
          on('[data-pd-file]', () => { OB.download(`Личные данные — ${user.display_name}.txt`, '\ufeff' + OB.personalText(user, res.data), 'text/plain;charset=utf-8'); });
          on('[data-pd-edit]', () => { editing = true; draw(); });
          on('[data-pd-cancel]', () => { editing = false; draw(); });
          on('[data-pd-access]', async () => { try { await OB.api('PUT', `/api/users/${ownerId}/personal-access`, { viewer_ids: OB.readPicker(body, 'personal-viewers') }); await OB.refresh(); OB.success('Доступ сохранён'); } catch (e) { OB.error(e); } });
          on('[data-child-add]', () => { body.querySelector('[data-children]').insertAdjacentHTML('beforeend', childRow()); bindChildren(); });
          on('[data-pd-save]', async () => {
            const data = {}; body.querySelectorAll('[data-pd]').forEach(i => { data[i.dataset.pd] = i.value.trim() || null; });
            data.children = Array.from(body.querySelectorAll('[data-child]')).map(r => ({ name: r.querySelector('[data-child-name]').value.trim(), birth_date: r.querySelector('[data-child-date]').value || null }));
            Object.assign(data, OB.readNames(body));
            try { await OB.api('PUT', `/api/users/${ownerId}/personal`, data); await OB.refresh(); user = OB.user(ownerId); await reload(); OB.success('Личные данные сохранены'); } catch (e) { OB.error(e); }
          });
          bindChildren();
        }
        function bindChildren() {
          body.querySelectorAll('[data-child]').forEach(r => { r.querySelector('[data-child-del]').onclick = () => r.remove(); const d = r.querySelector('[data-child-date]'); d.oninput = () => { r.querySelector('[data-child-age]').textContent = ageText(d.value); }; });
        }
        // Незаполненная карточка владельца сразу открывается для ввода.
        editing = !res.updated_at && ownerId === OB.me().id; draw();
      },
    });
  };
})();
