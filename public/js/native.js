(function () {
  'use strict';
  const OB = window.Orbita = window.Orbita || {};
  const bridge = window.OrbitaNative;
  const available = !!(bridge && typeof bridge.addEvent === 'function' && typeof bridge.saveFile === 'function');
  const waiters = [];

  function parse(result) {
    if (result && typeof result === 'object') return result;
    try { return JSON.parse(String(result)); } catch (e) { return { error: String(result || 'Неизвестный ответ Android') }; }
  }
  function hasPermission() { try { return !!bridge.hasCalendarPermission(); } catch (e) { return false; } }

  window.OrbitaNativeEvents = {
    onCalendarPermission(granted) {
      const list = waiters.splice(0, waiters.length);
      for (const w of list) { clearTimeout(w.timer); w.resolve(!!granted); }
    },
  };

  function ensurePermission() {
    return new Promise((resolve, reject) => {
      if (!available) { reject(new Error('Прямая запись в календарь доступна только в Android-приложении «Орбита».')); return; }
      if (hasPermission()) { resolve(true); return; }
      if (typeof bridge.requestCalendarPermission !== 'function') { reject(new Error('Разрешение на календарь недоступно в этой версии приложения.')); return; }
      const waiter = { resolve: null, timer: null };
      waiter.resolve = (granted) => {
        if (granted) resolve(true);
        else reject(new Error('Нет разрешения на доступ к календарю. Его можно выдать в настройках Android: Приложения → Орбита → Разрешения → Календарь.'));
      };
      waiter.timer = setTimeout(() => {
        const idx = waiters.indexOf(waiter); if (idx >= 0) waiters.splice(idx, 1);
        reject(new Error('Android не ответил на запрос доступа к календарю. Попробуйте ещё раз и выберите «Разрешить».'));
      }, 90000);
      waiters.push(waiter);
      try { bridge.requestCalendarPermission(); }
      catch (e) { const idx = waiters.indexOf(waiter); if (idx >= 0) waiters.splice(idx, 1); clearTimeout(waiter.timer); reject(new Error('Не удалось запросить доступ к календарю: ' + (e.message || e))); }
    });
  }

  async function getCalendars() {
    await ensurePermission();
    const r = parse(bridge.getCalendars());
    if (r.error) throw new Error(r.error);
    return Array.isArray(r.calendars) ? r.calendars : [];
  }

  async function addEvent(calendarId, title, description, location, startMs, endMs, allDay) {
    await ensurePermission();
    const r = parse(bridge.addEvent(String(calendarId), String(title || ''), String(description || ''), String(location || ''), Number(startMs), Number(endMs), !!allDay));
    if (!r.ok) throw new Error(r.error || 'Календарь Android отклонил событие');
    return r;
  }

  function dayUtc(date) {
    const d = String(date || '').slice(0, 10);
    const m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/); if (!m) throw new Error('Некорректная дата события');
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  async function addTask(calendarId, task) {
    if (!task) throw new Error('Задача не найдена');
    const date = task.due_date || task.start_date || OB.today();
    const start = dayUtc(date); const end = start + 86400000;
    const project = OB.project(task.project_id); const status = OB.status(task.status_id); const assignee = OB.user(task.assignee_id);
    const parts = [];
    if (project) parts.push('Проект: ' + project.name);
    if (status) parts.push('Статус: ' + status.name);
    if (assignee) parts.push('Исполнитель: ' + assignee.display_name);
    if (task.description) parts.push('', task.description);
    parts.push('', 'Ключ задачи: ' + task.key);
    return addEvent(calendarId, `${task.key}: ${task.title}`, parts.join('\n'), project ? project.name : '', start, end, true);
  }

  async function addEventObj(calendarId, ev) {
    if (!ev) throw new Error('Событие не найдено');
    if (ev.all_day) {
      const startDay = String(ev.start_at).slice(0, 10); const start = dayUtc(startDay);
      let end;
      if (ev.end_at) { const e = dayUtc(ev.end_at); const diff = e - start; end = e >= start ? e + 86400000 : start + 86400000; if (diff === 0) end = start + 86400000; }
      else end = start + 86400000;
      return addEvent(calendarId, ev.title, ev.description || '', ev.location || '', start, end, true);
    }
    let start = new Date(ev.start_at).getTime(); let end = ev.end_at ? new Date(ev.end_at).getTime() : start + 3600000;
    if (!Number.isFinite(start)) throw new Error('Некорректное время начала события');
    if (!Number.isFinite(end) || end <= start) end = start + 3600000;
    return addEvent(calendarId, ev.title, ev.description || '', ev.location || '', start, end, false);
  }

  async function addWithPicker(kind, obj) {
    const calendars = await getCalendars();
    if (!calendars.length) throw new Error('На устройстве нет календаря, доступного для записи. Добавьте локальный календарь или аккаунт в приложении «Календарь» и повторите.');
    let savedId = null; try { savedId = localStorage.getItem('orbita_calendar_id'); } catch (e) { /* ignore */ }
    const cal = calendars.find(c => String(c.id) === String(savedId)) || calendars.find(c => c.primary) || calendars[0];
    if (kind === 'event') await addEventObj(cal.id, obj); else await addTask(cal.id, obj);
    try { localStorage.setItem('orbita_calendar_id', String(cal.id)); } catch (e) { /* ignore */ }
    return cal;
  }

  async function saveBlob(filename, blob) {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Не удалось прочитать данные файла'));
      reader.readAsDataURL(blob);
    });
    const comma = dataUrl.indexOf(',');
    const base64 = dataUrl.slice(comma + 1);
    const r = parse(bridge.saveFile(String(filename), blob.type || 'application/octet-stream', base64));
    if (!r.ok) throw new Error(r.error || 'Не удалось сохранить файл в память устройства');
    OB.toast(`Файл сохранён: Загрузки/Орбита/${r.name || filename}`, 'success', 4200);
    return r;
  }

  function getLog() { try { return available && typeof bridge.getLog === 'function' ? String(bridge.getLog() || '') : ''; } catch (e) { return 'Не удалось прочитать лог Android: ' + (e.message || e); } }

  OB.native = { available, getLog, ensurePermission, getCalendars, addEvent, addTask, addEventObj, addWithPicker, saveBlob, hasPermission };
})();
