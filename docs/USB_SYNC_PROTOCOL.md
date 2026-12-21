# Протокол USB-синхронизации «Орбита» (`.orbitasync`)

Версия формата: **1**. Формат — UTF-8 JSON. Файл передаётся вручную по USB (MTP) или любым локальным способом. Пароли, хэши паролей, токены и сессии в файл не включаются.

## 1. Общая схема

```
Windows (основная база) ── snapshot ──▶ Android (локальная копия)
Android (правки) ── changes ──▶ Windows (импорт, слияние, audit)
Windows ── snapshot + result ──▶ Android (импорт ответа, обновление копии)
```

- `GET /api/usb/export?device=<id>` возвращает **snapshot** для текущего пользователя.
- `POST /api/usb/sync` принимает **changes** и возвращает новый **snapshot** с полем `result` (итог импорта).
- На Android пакеты создаёт и применяет `public/js/offline.js`.
- На Windows экспорт/импорт выполняет раздел «USB-синхронизация» (`public/js/views/sync.js`).

## 2. Снимок (`kind: "snapshot"`)

```json
{
  "format": "orbita-usb-sync",
  "version": 1,
  "kind": "snapshot",
  "userId": 3,
  "username": "ivan",
  "deviceId": "android-ivan",
  "generatedAt": "2026-12-21T15:00:00.000Z",
  "serverCursor": 148,
  "data": {
    "users": [], "departments": [], "department_members": [],
    "projects": [], "project_members": [], "statuses": [], "fields": [],
    "tasks": [], "notes": [], "events": [], "boards": [], "sprints": [],
    "comments": [], "history": []
  }
}
```

- В `data` помещаются только доступные пользователю проекты и задачи (для администратора — все), а также **только его личные** заметки и события. `users` не содержит `password_hash` и `password_salt`.
- Задачи уже нормализованы: `tags` — массив, `custom` — объект, `auto_elapsed_minutes` рассчитан сервером.
- Поля досок `filters` и `card_fields` — объекты/массивы, а не строки JSON.
- Снимок содержит полное состояние, а не только дельту: это упрощает восстановление реплики и разрешение конфликтов.

Если импорт был ответом на пакет изменений, в снимке присутствует:

```json
"result": {
  "applied": 4, "created": 2, "deleted": 0, "skipped": 0,
  "conflicts": [
    { "entity": "task", "id": 12, "key": "DEV-5", "field": "priority",
      "base": "high", "server": "critical", "client": "low",
      "message": "Поле изменено и на сервере, и на Android — сохранена версия сервера" }
  ],
  "errors": [],
  "mappings": { "local-task-42": 128, "local-note-43": 17 },
  "processedAt": "2026-12-21T15:02:00.000Z"
}
```

## 3. Пакет изменений (`kind: "changes"`)

```json
{
  "format": "orbita-usb-sync",
  "version": 1,
  "kind": "changes",
  "userId": 3,
  "username": "ivan",
  "deviceId": "android-ivan",
  "generatedAt": "2026-12-21T15:01:00.000Z",
  "serverCursor": 148,
  "changes": {
    "tasks": [
      {
        "id": 12,
        "base": { "title": "Старый заголовок", "priority": "high", "spent_minutes": 60 },
        "values": { "title": "Новый заголовок", "priority": "high", "spent_minutes": 90 },
        "base_updated_at": "2026-12-21T14:40:00.000Z"
      },
      {
        "client_id": "local-task-42",
        "values": { "project_id": 2, "title": "Новая задача", "status_id": 8, "priority": "normal" }
      },
      { "id": 15, "operation": "delete", "base_updated_at": "2026-12-21T13:00:00.000Z" }
    ],
    "notes": [],
    "events": []
  }
}
```

- `base` — снимок редактируемых полей на момент последнего импорта; `values` — текущие значения. Для существующих записей отправляются оба.
- Для новой записи `id` отсутствует или не число; обязателен стабильный `client_id`. Сервер хранит таблицу `usb_external_ids(user_id, device_id, client_id, entity, server_id)` и не создаёт дубль при повторном импорте.
- Поддерживаемые поля задач: `title`, `description`, `status_id`, `priority`, `assignee_id`, `start_date`, `due_date`, `planned_date`, `actual_date`, `estimate_minutes`, `spent_minutes`, `tags`, `type`, `custom`, `archived`. Для новых задач дополнительно `project_id`.
- Поля заметок: `title`, `body`, `color`, `pinned`, `event_at`, `task_id`.
- Поля событий: `title`, `description`, `location`, `start_at`, `end_at`, `all_day`, `color`.

## 4. Алгоритм слияния на сервере

Для каждого изменённого поля существующей записи:

1. Если `base[field] == values[field]` — поле не менялось, пропустить.
2. Если `current[field] == base[field]` или `current[field] == values[field]` — применить значение Android (нет конфликта либо обе стороны пришли к одному результату).
3. Иначе — **конфликт**: значение не применяется, в `result.conflicts` добавляется описание, в базе остаётся серверное значение.

Для удаления: если `base_updated_at` не совпадает с текущим `updated_at` записи на сервере — удаление отклоняется как конфликт. Удалять задачи с Android может только автор, руководитель проекта или администратор (как и в веб-интерфейсе).

Новые задачи создаются через тот же прикладной обработчик, что и в веб-интерфейсе: проверяются права, статус, обязательные поля, права на проект; начисляется следующий номер (`KEY-N`). Новые заметки/события принадлежат пользователю из пакета. Ошибки валидации не роняют весь импорт — они попадают в `result.errors`, остальные записи применяются.

Пакет должен принадлежать тому же `userId`, что и вошедший пользователь; иначе `403`. Импорт невозможен без авторизации.

## 5. Локальная реплика Android

`OB.offline` хранит в `localStorage` под ключом `orbita_offline_v1`:

- `state` — последнее импортированное состояние и локальные изменения;
- `identity` — `userId`, `username`, `deviceId`, `serverCursor`, время импорта;
- `base` — нормализованные значения задач/заметок/событий на момент импорта и их `updated_at`;
- `deleted` — удалённые на Android существующие записи (для передачи операции delete);
- `nextLocalId` — отрицательные временные ID новых записей; `_clientId` — стабильный идентификатор для идемпотентности;
- `lastResult` — итог последнего импорта ответа (для отображения на Android);
- `lastExportAt`.

Экспорт вычисляет diff `base → values`; новые записи имеют `id < 0`. Удаление новой записи до синхронизации просто убирает её из реплики и не создаёт операцию delete. После импорта нового снимка `base` пересоздаётся, `deleted` очищается, временные ID заменяются серверными через `mappings` (снимок уже содержит серверные ID).

Ограничение: если файл изменений утерян до переноса на компьютер, правки остаются на устройстве и могут быть выгружены повторно (до импорта нового снимка). При импорте нового снимка с неотправленными правками интерфейс предупреждает об их замене.

## 6. Проверка вручную

```powershell
# На ПК: вход и экспорт снимка
curl -s -X POST http://127.0.0.1:4380/api/auth/login -H "Content-Type: application/json" -d "{\"username\":\"ivan\",\"password\":\"demo12345\"}"
curl -s "http://127.0.0.1:4380/api/usb/export?device=android-ivan" -H "Authorization: Bearer <TOKEN>" -o to-android.orbitasync

# На Android: импорт в Orbita-Android.html, правки, «Выгрузить изменения» → from-android.orbitasync

# На ПК: импорт
curl -s -X POST http://127.0.0.1:4380/api/usb/sync -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" --data-binary @from-android.orbitasync -o response.orbitasync
```

Автотесты `tests/offline.test.mjs` и `tests/api.test.mjs` проверяют полный цикл, включая идемпотентность новых записей и конфликт по одному полю при успешном слиянии остальных.
