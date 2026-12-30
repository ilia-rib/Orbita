// Комментарии: ссылки и упоминания в тексте, подсказка имён после «@», картинки из буфера обмена.
(function () {
  'use strict';
  const OB = window.Orbita;
  const WORD = /[\p{L}\p{N}_]/u, MAX_IMAGE = 10 * 1024 * 1024, MAX_IMAGES = 10;

  // ---------- текст ----------
  /** Делит текст на обычные куски и упоминания. Правило то же, что на сервере (src/mentions.mjs). */
  function splitMentions(text) {
    const users = OB.state.users.map(u => ({ user: u, name: u.username.toLowerCase() })).sort((a, b) => b.name.length - a.name.length);
    const low = text.toLowerCase(), out = []; let from = 0;
    for (let i = low.indexOf('@'); i >= 0; i = low.indexOf('@', i + 1)) {
      if (i && WORD.test(low[i - 1])) continue;
      const m = users.find(x => low.startsWith(x.name, i + 1) && !WORD.test(low[i + 1 + x.name.length] || '')); if (!m) continue;
      out.push(text.slice(from, i), m.user); from = i + 1 + m.name.length;
    }
    return out.concat(text.slice(from));
  }
  const mentionsHTML = (text) => splitMentions(text).map(p => (typeof p === 'string' ? OB.esc(p) : `<span class="mention ${OB.me() && p.id === OB.me().id ? 'me' : ''}" title="@${OB.esc(p.username)}">@${OB.esc(p.display_name)}</span>`)).join('');
  const LINK = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>"«»]+|(?<![\p{L}\p{N}_])(?:вики|wiki):(\d{1,9})(?![\p{L}\p{N}_])/giu;
  // ---------- ссылки на статьи вики ----------
  const wikiUrl = () => (OB.state && OB.state.wiki_url) || '';
  /** Номер статьи, если адрес ведёт в вики организации. */
  function wikiArticle(url) {
    const base = wikiUrl(); if (!base || !url.toLowerCase().startsWith(base.toLowerCase() + '/a/')) return null;
    const m = /^(\d+)(?:[/?#]|$)/.exec(url.slice(base.length + 3)); return m && Number(m[1]);
  }
  /** Ссылки текста: адрес, подпись и номер статьи вики. Короткая запись «вики:12» работает, когда администратор указал адрес вики. */
  function linksOf(text) {
    const out = [];
    for (const m of text.matchAll(LINK)) {
      if (m[3] && !wikiUrl()) continue;
      const url = m[3] ? `${wikiUrl()}/a/${Number(m[3])}` : m[2] || m[0].replace(/[.,;:!?)\]]+$/, ''), article = wikiArticle(url);
      out.push({ url, article, index: m.index, length: m[2] || m[3] ? m[0].length : url.length, label: m[1] || (article ? `Статья вики № ${article}` : url) });
    }
    return out;
  }
  // Все статьи открываются в одном окне: у него постоянное имя, поэтому связь окон (opener) здесь не отключается.
  const WIKI_WINDOW = 'corp-wiki';
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a.wiki-link'); if (!a || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || OB.mode === 'offline') return;
    const w = window.open(a.href, WIKI_WINDOW); if (!w) return; e.preventDefault(); try { w.focus(); } catch { /* окно изолировано */ }
  });
  const linkHTML = (l) => `<a href="${OB.esc(l.url)}" ${l.article ? `target="${WIKI_WINDOW}" referrerpolicy="no-referrer"` : 'target="_blank" rel="noopener noreferrer"'} ${l.article ? `class="wiki-link" title="Открыть статью в вики"` : ''}>${l.article ? OB.icon('notes', 13) : ''}${OB.esc(l.label)}</a>`;
  /** Описание одной строкой: вместо ссылок — их названия. */
  OB.briefText = (text) => { text = String(text || ''); let out = '', from = 0; for (const l of linksOf(text)) { out += text.slice(from, l.index) + l.label; from = l.index + l.length; } return out + text.slice(from); };
  /** Текст комментария в HTML: ссылки «https://…» и «[название](https://…)», упоминания. */
  OB.richText = function (text) {
    text = String(text || ''); let html = '', from = 0;
    for (const l of linksOf(text)) { html += mentionsHTML(text.slice(from, l.index)) + linkHTML(l); from = l.index + l.length; }
    return html + mentionsHTML(text.slice(from));
  };
  /** Тот же текст без разметки: имена вместо логинов, адрес после названия ссылки. */
  OB.plainText = (text) => splitMentions(String(text || '')).map(p => (typeof p === 'string' ? p : '@' + p.display_name)).join('').replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1 ($2)');
  /** Для текста, который уходит за пределы организации. */
  OB.hideMentions = (text) => splitMentions(String(text || '')).map(p => (typeof p === 'string' ? p : '@сотрудник')).join('');

  /** Вставляет текст на место выделенного и сообщает полю об изменении. */
  const put = (area, text, from = area.selectionStart, to = area.selectionEnd) => { const gap = from && !/\s/.test(area.value[from - 1]) ? ' ' : ''; area.focus(); area.setRangeText(gap + text, from, to, 'end'); area.dispatchEvent(new Event('input', { bubbles: true })); };
  /** Окно вставки ссылки. wiki: статья указывается номером или адресом. */
  OB.openLinkDialog = function (area, { wiki = false } = {}) {
    const from = area.selectionStart, to = area.selectionEnd, selected = area.value.slice(from, to), base = wikiUrl();
    OB.openModal({ title: wiki ? 'Статья из вики' : 'Ссылка', size: 'sm', body: `<div class="field"><label>${wiki ? 'Номер или адрес статьи' : 'Адрес'} <span class="req">*</span></label><input class="input" data-link-url placeholder="${wiki ? `12 или ${OB.esc(base)}/a/12` : 'https://'}"></div><div class="field mt-12"><label>Название</label><input class="input" data-link-name value="${OB.esc(selected)}" placeholder="Можно не заполнять"></div>${wiki ? `<div class="muted small mt-12"><a href="${OB.esc(base)}/" target="_blank" rel="noopener noreferrer">Открыть вики</a>, найдите статью и скопируйте адрес из строки браузера.</div>` : ''}`,
      footer: '<button class="btn" data-close-modal>Отмена</button><button class="btn btn-primary" data-link-add>Добавить</button>',
      onMount(el, close) {
        const input = el.querySelector('[data-link-url]'); input.focus();
        const add = () => {
          let url = input.value.trim(); const name = el.querySelector('[data-link-name]').value.trim().replace(/[[\]]/g, '');
          if (wiki && /^\d+$/.test(url)) url = `${base}/a/${Number(url)}`;
          if (url && !/^https?:\/\//i.test(url)) url = 'http://' + url;
          if (!/^https?:\/\/[^\s/]+/i.test(url) || /\s/.test(url)) { OB.toast(wiki ? 'Укажите номер или адрес статьи' : 'Укажите адрес ссылки', 'error'); return; }
          url = url.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/^https?/i, x => x.toLowerCase());
          if (wiki && !wikiArticle(url)) { OB.toast(`Адрес статьи должен начинаться с ${base}/a/`, 'error', 6000); return; }
          close(); put(area, name && name !== url ? `[${name}](${url}) ` : url + ' ', from, to);
        };
        el.querySelector('[data-link-add]').onclick = add; el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); add(); } });
      } });
  };
  /** Под полем описания показывает ссылки из текста: внутри самого поля на них нельзя нажать. */
  OB.bindLinkBar = function (area) {
    if (!area || area.dataset.linkBar) return; area.dataset.linkBar = '1';
    const bar = document.createElement('div'); bar.className = 'link-bar'; area.after(bar);
    const draw = () => {
      const found = [...new Map(linksOf(area.value).map(l => [l.url, l])).values()];
      bar.innerHTML = found.map(linkHTML).join('') + (wikiUrl() && !area.disabled ? `<button type="button" class="link-btn small" data-wiki-add>${OB.icon('plus', 12)} Статья из вики</button>` : '');
      bar.querySelector('[data-wiki-add]')?.addEventListener('click', () => OB.openLinkDialog(area, { wiki: true }));
    };
    area.addEventListener('input', OB.debounce(draw, 250)); draw();
  };

  // ---------- подсказка после «@» ----------
  /** people() возвращает пользователей, которых можно упомянуть здесь. */
  OB.bindMentions = function (area, people) {
    const box = document.createElement('div'); box.className = 'mention-list hidden'; box.setAttribute('role', 'listbox'); area.after(box);
    let found = [], at = 0, start = -1;
    const hide = () => { box.classList.add('hidden'); found = []; };
    const draw = () => { box.innerHTML = found.map((u, i) => `<button type="button" role="option" class="${i === at ? 'active' : ''}" data-mention="${u.id}">${OB.avatar(u, 'sm')}<span>${OB.esc(u.display_name)} <span class="muted small">@${OB.esc(u.username)}</span></span></button>`).join(''); box.classList.toggle('hidden', !found.length); };
    const insert = (u) => {
      const text = '@' + u.username + ' ', end = area.selectionStart; hide();
      area.setRangeText(text, start, end, 'end'); area.focus(); area.dispatchEvent(new Event('input', { bubbles: true }));
    };
    area.addEventListener('input', () => {
      const m = /(^|[^\p{L}\p{N}_])@([\p{L}\p{N}_.\- ]{0,30})$/u.exec(area.value.slice(0, area.selectionStart)); if (!m) { hide(); return; }
      const q = m[2].toLowerCase(), me = OB.me().id; start = area.selectionStart - m[2].length - 1;
      found = people().filter(u => u.active && u.id !== me && (!q || u.username.toLowerCase().startsWith(q) || ` ${u.display_name.toLowerCase()}`.includes(' ' + q))).slice(0, 6); at = 0; draw();
    });
    area.addEventListener('keydown', (e) => {
      if (!found.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') at = (at + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length;
      else if ((e.key === 'Enter' && !e.ctrlKey && !e.metaKey) || e.key === 'Tab') insert(found[at]);
      else if (e.key === 'Escape') hide(); else return;
      e.preventDefault(); e.stopImmediatePropagation(); if (found.length) draw();
    });
    // mousedown срабатывает раньше потери фокуса.
    box.addEventListener('mousedown', (e) => { const b = e.target.closest('[data-mention]'); if (b) { e.preventDefault(); insert(found.find(u => u.id === Number(b.dataset.mention))); } });
    area.addEventListener('blur', hide);
  };
  const audience = (ids) => OB.state.users.filter(u => u.role === 'admin' || ids.has(u.id));
  /** Кому доступна задача: остальных упоминать нет смысла, уведомление им не придёт. */
  OB.taskAudience = function (t) {
    const members = OB.projectMembers(t.project_id), p = OB.project(t.project_id);
    if (t.visibility !== 'restricted') return audience(new Set([p.lead_id, ...members.map(m => m.user_id)]));
    return audience(new Set([p.lead_id, t.reporter_id, ...members.filter(m => m.role === 'manager').map(m => m.user_id), ...OB.assigneeIds(t), ...(t.control_ids || []), ...(t.viewer_user_ids || []), ...(t.viewer_group_ids || []).flatMap(OB.groupUserIds)]));
  };
  OB.topicAudience = (t) => audience(new Set([t.author_id, ...t.member_ids]));

  // ---------- картинки ----------
  // Картинки отдаются только по токену, поэтому загружаются запросом и показываются из памяти.
  const cache = new Map();
  OB.fetchImage = function (path) {
    if (!cache.has(path)) {
      const job = fetch(path, { headers: { Authorization: 'Bearer ' + OB.token } }).then(async r => { if (!r.ok) throw new Error('Не удалось загрузить изображение'); return URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: 'image/png' })); });
      job.then(url => { job.url = url; }, () => cache.delete(path)); cache.set(path, job);
    }
    return cache.get(path);
  };
  /** list: [{ path, name }] */
  OB.imagesHTML = function (list) {
    if (!list.length) return '';
    if (OB.mode === 'offline') return `<div class="muted small mt-4">${OB.icon('file', 13)} ${list.map(i => OB.esc(i.name)).join(', ')} — изображения открываются на компьютере</div>`;
    return `<div class="comment-images">${list.map(i => `<button type="button" class="comment-image" data-image="${OB.esc(i.path)}" data-name="${OB.esc(i.name)}" title="${OB.esc(i.name)}"><img alt="${OB.esc(i.name)}" ${cache.get(i.path)?.url ? `src="${cache.get(i.path).url}"` : ''}></button>`).join('')}</div>`;
  };
  OB.bindImages = function (root) {
    root.querySelectorAll('[data-image]').forEach(b => {
      const img = b.querySelector('img'), { image, name } = b.dataset;
      if (!img.getAttribute('src')) OB.fetchImage(image).then(url => { img.src = url; }).catch(() => { b.textContent = 'Изображение недоступно'; });
      b.onclick = async () => {
        try {
          const url = await OB.fetchImage(image);
          OB.openModal({ title: name, size: 'xl', body: `<img class="image-full" src="${url}" alt="${OB.esc(name)}">`, footer: `<button class="btn" data-image-save>${OB.icon('download', 15)} Скачать</button>`,
            onMount(el) { el.querySelector('[data-image-save]').onclick = async () => OB.download(name, await (await fetch(url)).blob()); } });
        } catch (e) { OB.error(e); }
      };
    });
  };

  // ---------- поле ввода ----------
  /** Черновик { text, images } живёт у вызывающего, поэтому переживает перерисовку экрана. */
  OB.newDraft = () => ({ text: '', images: [] });
  OB.draftEmpty = (d) => !d.text.trim() && !d.images.length;
  OB.composerHTML = function ({ placeholder = 'Написать комментарий…', rows = 3, tools = '', attrs = '', sendAttrs = '' } = {}) {
    const offline = OB.mode === 'offline', tool = (key, label, icon) => `<button type="button" class="btn btn-sm btn-ghost" data-composer-${key} title="${label}" aria-label="${label}">${icon}</button>`;
    return `<div class="composer"><textarea class="textarea" data-composer-text rows="${rows}" maxlength="10000" placeholder="${placeholder}" ${attrs}></textarea><div class="composer-images" data-composer-images></div>
      <div class="composer-bar">${tool('at', 'Упомянуть сотрудника', '<b>@</b>')}${offline ? '' : tool('image', 'Добавить изображение (или вставьте его: Ctrl+V)', OB.icon('image', 16))}${tool('link', 'Добавить ссылку', OB.icon('link', 15))}${wikiUrl() ? tool('wiki', 'Добавить статью из вики', `${OB.icon('notes', 15)} Вики`) : ''}${tools}<button type="button" class="btn btn-primary btn-sm" data-composer-send ${sendAttrs}>${OB.icon('message', 14)} Отправить</button></div></div>`;
  };
  /** onSend({ body, images }) отправляет комментарий; при успехе черновик очищается. */
  OB.bindComposer = function (root, draft, { people, onSend }) {
    const box = root.querySelector('.composer'); if (!box) return;
    const area = box.querySelector('[data-composer-text]'), strip = box.querySelector('[data-composer-images]'), on = (key, fn) => box.querySelector(`[data-composer-${key}]`)?.addEventListener('click', fn);
    const drawImages = () => {
      strip.innerHTML = draft.images.map((i, n) => `<span class="composer-image"><img src="${i.data}" alt="${OB.esc(i.name)}"><button type="button" data-drop-image="${n}" aria-label="Убрать изображение" title="Убрать">${OB.icon('x', 12)}</button></span>`).join('');
      strip.querySelectorAll('[data-drop-image]').forEach(b => b.onclick = () => { draft.images.splice(Number(b.dataset.dropImage), 1); drawImages(); });
    };
    const addFiles = async (files) => {
      try {
        for (const f of files) {
          if (draft.images.length >= MAX_IMAGES) throw new Error(`К одному комментарию можно приложить не больше ${MAX_IMAGES} изображений`);
          if (!/^image\/(png|jpeg|gif|webp)$/.test(f.type)) throw new Error('Подойдут изображения PNG, JPEG, GIF и WebP');
          if (f.size > MAX_IMAGE) throw new Error(`«${f.name || 'Изображение'}» больше 10 МБ`);
          draft.images.push({ name: f.name && f.name !== 'image.png' ? f.name : `Снимок ${OB.today()} ${new Date().toTimeString().slice(0, 8).replace(/:/g, '-')}.png`, data: await OB.readFile(f, 'dataurl') });
        }
      } catch (e) { OB.error(e); }
      drawImages();
    };
    area.value = draft.text; drawImages();
    OB.bindMentions(area, people);
    area.addEventListener('input', () => { draft.text = area.value; });
    area.addEventListener('paste', (e) => {
      const files = Array.from(e.clipboardData?.items || []).filter(i => i.kind === 'file' && i.type.startsWith('image/')).map(i => i.getAsFile()).filter(Boolean);
      // Word и Excel кладут в буфер и текст, и его картинку: в этом случае нужен текст.
      if (!files.length || e.clipboardData.getData('text/plain')) return;
      e.preventDefault();
      if (OB.mode === 'offline') OB.toast('Изображения добавляются на компьютере', 'error'); else addFiles(files);
    });
    on('at', () => { const i = area.selectionStart, gap = i && !/\s/.test(area.value[i - 1]) ? ' @' : '@'; area.focus(); area.setRangeText(gap, i, area.selectionEnd, 'end'); area.dispatchEvent(new Event('input', { bubbles: true })); });
    on('image', async () => addFiles(await OB.pickFile('image/png,image/jpeg,image/gif,image/webp', true)));
    on('link', () => OB.openLinkDialog(area)); on('wiki', () => OB.openLinkDialog(area, { wiki: true }));
    const send = async () => {
      if (OB.draftEmpty(draft)) { area.focus(); return; }
      const btn = box.querySelector('[data-composer-send]'); if (btn.disabled) return; btn.disabled = true;
      const sent = { body: draft.text.trim(), images: draft.images.slice() };
      try { await onSend(sent, () => { draft.text = ''; draft.images = []; }); } catch (e) { btn.disabled = false; OB.error(e); }
    };
    on('send', send);
    area.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') send(); });
  };
})();
