// Оформление (светлое или тёмное), перенос настроек на новый адрес и двухфакторная защита.
(function () {
  'use strict';
  const OB = window.Orbita, icon = OB.icon;

  // ---------- оформление ----------
  OB.THEMES = [{ value: 'light', label: 'Светлое' }, { value: 'dark', label: 'Тёмное' }, { value: 'system', label: 'Как в системе' }];
  OB.theme = () => window.orbitaTheme.choice();
  OB.isDark = () => document.documentElement.dataset.theme === 'dark';
  OB.setTheme = function (value) { window.orbitaTheme.set(value); syncToggle(); };
  function syncToggle() { document.querySelectorAll('[data-theme-toggle]').forEach(b => { const text = OB.isDark() ? 'Светлое оформление' : 'Тёмное оформление'; b.innerHTML = icon(OB.isDark() ? 'sun' : 'moon', 19); b.title = text; b.setAttribute('aria-label', text); }); }
  OB.bindThemeToggle = function (root) { root.querySelectorAll('[data-theme-toggle]').forEach(b => { b.onclick = () => OB.setTheme(OB.isDark() ? 'light' : 'dark'); }); syncToggle(); };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncToggle);

  // ---------- включение двухфакторной защиты ----------
  /** Показывает QR-код, проверяет первый код и выдаёт коды восстановления; onDone вызывается в конце. */
  OB.mountTotp = async function (box, onDone) {
    box.innerHTML = '<div class="muted">Готовим QR-код…</div>';
    let start; try { start = await OB.api('POST', '/api/me/2fa/start', {}); } catch (e) { box.innerHTML = `<div class="alert alert-danger">${icon('alert', 16)}<div>${OB.esc(e.message)}</div></div>`; return; }
    box.innerHTML = `<form class="totp" autocomplete="off"><p>Откройте на телефоне приложение для одноразовых кодов — например, Яндекс Ключ, Google Authenticator или Aegis — и отсканируйте QR-код.</p>
      <img class="totp-qr" src="${start.qr}" alt="QR-код для приложения одноразовых кодов" width="200" height="200">
      <div class="muted small">Если камеры нет, введите ключ вручную:</div><code class="totp-key" data-totp-key>${start.secret.match(/.{1,4}/g).join(' ')}</code>
      <div class="field mt-12"><label>Код из приложения</label><input class="input totp-code" data-totp-code inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000000" required></div>
      <div class="auth-error hidden" data-totp-error></div><button class="btn btn-primary btn-block mt-12" type="submit">Включить</button></form>`;
    const input = box.querySelector('[data-totp-code]'), error = box.querySelector('[data-totp-error]'); input.focus();
    box.querySelector('form').onsubmit = async (e) => {
      e.preventDefault(); const btn = box.querySelector('[type="submit"]'); btn.disabled = true; error.classList.add('hidden');
      let r; try { r = await OB.api('POST', '/api/me/2fa/confirm', { code: input.value }); } catch (err) { btn.disabled = false; error.textContent = err.message; error.classList.remove('hidden'); input.select(); return; }
      box.innerHTML = `<div class="totp"><div class="alert alert-success">${icon('check', 16)}<div>Двухфакторная защита включена.</div></div><p class="mt-12"><b>Сохраните коды восстановления.</b> Каждый подходит для одного входа, если телефона нет под рукой. Больше они не покажутся.</p>
        <div class="recovery-codes" data-recovery>${r.recovery.map(c => `<code>${c}</code>`).join('')}</div><button type="button" class="btn btn-sm mt-8" data-totp-copy>${icon('copy', 14)} Скопировать</button>
        <label class="checkbox mt-12"><input type="checkbox" data-totp-saved><span>Коды сохранены в надёжном месте</span></label><button type="button" class="btn btn-primary btn-block mt-12" data-totp-done disabled>Продолжить</button></div>`;
      const done = box.querySelector('[data-totp-done]');
      box.querySelector('[data-totp-copy]').onclick = () => OB.copy(r.recovery.join('\n'));
      box.querySelector('[data-totp-saved]').onchange = (ev) => { done.disabled = !ev.target.checked; }; done.onclick = onDone;
    };
  };
  OB.openTotpSetup = function (after) {
    OB.openModal({ title: 'Двухфакторная защита', size: 'sm', body: '<div data-totp-box></div>', onMount(el, close) { OB.mountTotp(el.querySelector('[data-totp-box]'), async () => { await OB.refresh(); close(); OB.success('Теперь при входе понадобится код из приложения'); after?.(); }); } });
  };
  /** Выключить защиту может только администратор: он подтверждает это своим паролем и, если защита есть у него самого, кодом. */
  OB.openTotpDisable = function (user, after) {
    const self = user.id === OB.me().id;
    OB.openModal({
      title: 'Выключить двухфакторную защиту', size: 'sm', sub: `${user.display_name} · @${user.username}`,
      body: `<p class="small mb-12">${self ? 'Для входа снова будет достаточно пароля.' : 'Для входа этому пользователю снова будет достаточно пароля. Его открытые сеансы завершатся.'} Подтвердите действие.</p><div class="field"><label>Ваш пароль</label><input class="input" type="password" data-off-password autocomplete="current-password"></div>
        ${OB.me().totp ? '<div class="field mt-12"><label>Ваш код из приложения или код восстановления</label><input class="input" data-off-code autocomplete="one-time-code"></div>' : ''}`,
      footer: '<button class="btn" data-close-modal>Отмена</button><button class="btn btn-danger" data-off-save>Выключить</button>',
      onMount(el, close) {
        el.querySelector('[data-off-password]').focus();
        el.querySelector('[data-off-save]').onclick = async (e) => {
          const b = e.currentTarget; b.disabled = true;
          try { await OB.api('POST', `/api/users/${user.id}/2fa/disable`, { password: el.querySelector('[data-off-password]').value, code: el.querySelector('[data-off-code]')?.value || '' }); await OB.refresh(); close(); OB.success('Двухфакторная защита выключена'); after?.(); } catch (err) { b.disabled = false; OB.error(err); }
        };
      },
    });
  };
})();
