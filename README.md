# CHGKA Web

## Документация

- [`AGENTS.md`](AGENTS.md) — правила и технические границы для coding agents.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — устройство приложения и runtime-контракты.
- [`docs/CURRENT_STATE.md`](docs/CURRENT_STATE.md) — актуальная точка продолжения, проверки и известные проблемы.
- [`docs/QUESTION_PACKS.md`](docs/QUESTION_PACKS.md) — формат пака вопросов, медиа и команда валидации.
- [`deployment/README.md`](deployment/README.md) — production Docker deploy, update, rollback и backup на VPS.
- [`ROADMAP.md`](ROADMAP.md) — приоритетный backlog и workflow задач.

## Запуск через Docker (только разработка)

Из корня репозитория:

```bash
docker compose up --build
```

После запуска:

- игроки: `http://localhost:5173/play`
- ведущий: `http://localhost:5173/admin`
- история игр: `http://localhost:5173/admin/history`
- демо без входа: `http://localhost:5173/demo`
- корневой `http://localhost:5173/` перенаправляет на player-entrypoint
- backend: `http://localhost:8000`

Что уже настроено в `docker-compose.yml`:

- backend получает `QUESTIONS_PACK_PATH=/fixtures/sample_questions`
- backend явно работает с `CHGKA_ENV=development`, паролем `admin123` и разрешёнными frontend-origin `http://localhost:5173` и `http://localhost:4173`; второй нужен только для локального smoke production-like сборки
- папка `./fixtures` примонтирована в контейнер как `/fixtures`
- SQLite-журнал хранится на хосте в `./runtime-data/chgka.sqlite3` и переживает пересоздание backend-контейнера
- исходники примонтированы в контейнеры, backend работает с `--reload`, frontend запускает Vite dev server

Именно `docker-compose.yml` и обычные `backend/frontend/Dockerfile` остаются
development-only. Публичный deployment использует отдельные
`docker-compose.production.yml`, `Dockerfile.production` и инструкции из
[`deployment/README.md`](deployment/README.md).

После изменения frontend-зависимостей обнови и образ, и анонимный том
`/app/node_modules` (обычная пересборка сохраняет этот том):

```bash
docker compose up --build --force-recreate --renew-anon-volumes -d frontend
```

Команда пересоздаёт только frontend и его том зависимостей; backend, пакет
вопросов и база данных не затрагиваются. Без Docker выполни `npm ci` в `frontend/`.

## production

- игроки: `https://example.com/chgka/play`
- ведущий: `https://example.com/chgka/admin`
- история игр: `https://example.com/chgka/admin/history`
- демо без входа: `https://example.com/chgka/demo`

## Демо для проверки устройства

На `/demo` (в production — `/chgka/demo`) без логина доступны только игровой
стол и кнопка «Вращать». Она запускает обычное игровое вращение с замедлением
и музыкой волчка: 5–10 секунд в development, 34–42 секунды в production. В основной игре ведущий может менять длительность в комнате ожидания и между раундами независимо от режима истории.
Во второй половине музыка плавно затихает; после остановки снова доступна
«Вращать». Во время вращения та же кнопка называется «Остановить» и позволяет
завершить проверку раньше. Отдельных настроек и ссылки на игру нет.
Страница использует настоящий игровой стол, игровую анимацию, расчёт
затухания и сжатый статический звук, но не подключается к backend, не читает
сохранённые токены, не загружает вопросы и не пишет историю. Она работает
даже при недоступном backend; нужен только frontend.

Ничего не играет автоматически. Если звук не загрузился или браузер его
заблокировал, демо останавливается: повторить запуск можно той же кнопкой.
При скрытии вкладки или уходе со
страницы проверка останавливается. Демо помогает проверить плавность,
звук и загрузку статических файлов, но не оценивает видеосвязь или сетевые
задержки между игроками. Для итоговой проверки используйте production-ссылку,
поскольку Vite dev server дополнительно загружает инструменты разработки.

Для локального демо достаточно запустить из корня репозитория
`docker compose up --build -d frontend` и открыть `http://localhost:5173/demo`.

## Размещение production

Host Nginx завершает HTTPS и проксирует `/chgka/` на frontend-контейнер,
опубликованный только на `127.0.0.1:18080`. Backend не имеет host-порта и
доступен frontend-контейнеру только во внутренней Docker-сети. Пак вопросов,
SQLite, backups и mode-`0600` production env лежат на VPS вне release и images.
Обновление и rollback выполняются по точному runbook; production-секреты и
реальные паки не коммитятся.

## Локальный запуск

### Backend

Из каталога `backend`:

```bash
pip install -r requirements-dev.txt
export CHGKA_ENV=development
export QUESTIONS_PACK_PATH="/home/kolesov93/Programming/chgka2/fixtures/sample_questions"
export ADMIN_PASSWORD=admin123
export ALLOWED_ORIGINS=http://localhost:5173
export CHGKA_DB_PATH="/home/kolesov93/Programming/chgka2/runtime-data/chgka.sqlite3"
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

Проверка backend:

```bash
python3 -m pytest -q
```

Проверка пака вопросов до запуска backend:

```bash
python3 -m validate_pack /path/to/pack
```

Для старого пака без обязательных UUID сначала выполните
`python3 -m assign_question_ids /path/to/pack`, сохраните изменённые
`question.md`, а затем запустите валидатор. Подробности формата — в
[`docs/QUESTION_PACKS.md`](docs/QUESTION_PACKS.md).

### Графическая оптимизация изображений пака

Pack Studio работает локально и не изменяет исходный pack. Один раз создайте
для него изолированное окружение и установите зависимости из корня репозитория:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/requirements-tools.txt
```

При следующих запусках достаточно активировать окружение и передать оба пути
явно:

```bash
source .venv/bin/activate
./pack-studio \
  --source /absolute/path/to/questions-source \
  --output /absolute/path/to/questions-optimized
```

Утилита проверит source штатным parser, создаст кандидатов для каждой реально
используемой авторской фотографии и question-image, откроет локальный UI на
случайном порту `127.0.0.1` и напечатает его URL. Source остаётся read-only;
output создаётся отдельно и обновляется атомарно. Остановить сервер можно через
`Ctrl+C`.

В UI доступны сравнение рядом, шторка, A/B, карта различий, синхронные
100/200/400% и полноэкранный просмотр. Для каждого файла нужно явно оставить
оригинал либо выбрать один из кандидатов. Решение связано с SHA-256 исходника:
если файл изменился, при следующем запуске он снова станет непроверенным.
Карточка «Текущий output» пересчитывает выбранный общий размер, оценку
последовательной передачи при 1 Мбит/с и самый тяжёлый файл. Файл тяжелее
1 МБ или сумма изображений выше 10 МБ дают заметное предупреждение, но не
блокируют осознанный выбор оригинала и сборку.

Пустой output допустим. Непустой каталог принимается только при наличии marker,
созданного Pack Studio для этого же source; чужие файлы утилита не
перезаписывает. После финальной сборки output ещё раз проходит штатную
валидацию и может использоваться как значение `CHGKA_QUESTIONS_PATH` при
production deploy. Generated pack и его marker не нужно коммитить в репозиторий
приложения.

### Frontend

Из каталога `frontend`:

```bash
npm ci
npm run dev
```

Проверка frontend:

```bash
npm test
npx playwright install chromium
npm run test:browser
npm run build
```

Chromium устанавливается один раз (и после обновления Playwright).
`test:browser` проверяет реальные React-компоненты входа, медиа и истории в
headless Chromium с тестовым Socket.IO; рабочий backend и SQLite не нужны.
Эти проверки также запускаются в CI.

### Локальный performance benchmark

Benchmark собирает production frontend, сам поднимает временные backend и Vite
preview на случайных loopback-портах и проводит независимых ведущего и игрока
через `login → start → skip intro → spin → reconnect`. VPS и рабочая SQLite не
используются.

Backend-зависимости берутся из корневой `.venv`. После `npm ci` один раз
установите Chromium Playwright:

```bash
cd ..
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/requirements-tools.txt
cd frontend
npm ci
npm run benchmark:install
```

Полный baseline выполняет по три samples без ограничений, с CPU slowdown ×4,
с сетью 1 Мбит/с / RTT 180 ms и с обоими ограничениями одновременно:

```bash
npm run benchmark:performance -- \
  --profile all \
  --runs 3 \
  --output ../performance-results/baseline.json
```

Для быстрого запуска используйте `--profile baseline --runs 1`; `--headed`
показывает браузеры. Опциональный `--device-scale-factor 2` позволяет отдельно
проверить browser-native выбор responsive image на HiDPI, не смешивая такой
прогон с обычным DPR 1 baseline. JSON содержит исходные samples, медианы,
journey timings, HTTP/WebSocket bytes, крупнейшие ресурсы, cache reuse, long
tasks, выбранные table-image candidates и rAF-метрики волчка. Каталог
`performance-results/` игнорируется Git.

Сравнивать нужно отчёты, снятые на одной машине и в одинаковых условиях:

```bash
npm run benchmark:compare -- \
  ../performance-results/before.json \
  ../performance-results/after.json
```

Отчёт использует production bundle, но Vite preview вместо production Nginx.
Preview зеркалит production cache policy для hashed `/assets/` и versioned
`/images/`/`/sounds/`, поэтому cache/bytes подходят для относительного
сравнения кода; маршрутизация и сам Nginx отдельно проверяются production
image. CPU/network emulation не моделирует packet loss и не заменяет финальную
проверку на реальном слабом устройстве.

После запуска:

- игроки: `http://localhost:5173/play`
- ведущий: `http://localhost:5173/admin`
- история игр: `http://localhost:5173/admin/history`
- корневой `http://localhost:5173/` перенаправляет на player-entrypoint
- backend: `http://localhost:8000`

### Локальная проверка сборки под URL-префиксом

Обычная development-сборка работает от `/`. Чтобы локально проверить схему публикации вида
`https://example.com/chgka/`, при уже запущенном backend из `frontend/` выполнить:

```bash
VITE_BASE_PATH=/chgka/ npm run build
VITE_BASE_PATH=/chgka/ npm run preview -- --host 0.0.0.0
```

После этого доступны `http://localhost:4173/chgka/play`,
`http://localhost:4173/chgka/admin` и
`http://localhost:4173/chgka/admin/history`. Preview проксирует
`/chgka/socket.io`, `/chgka/media` и `/chgka/intro` в локальный backend на
порту `8000`, снимая только внешний префикс `/chgka`. Это средство smoke,
а не production-сервер.

## Примечания

- Backend требует явные `CHGKA_ENV`, `QUESTIONS_PACK_PATH`, `ADMIN_PASSWORD`, `ALLOWED_ORIGINS` и `CHGKA_DB_PATH`; встроенных значений пароля, origins или пути базы нет.
- `--reload` следит за исходниками и перезапускает development-процесс Uvicorn после изменений. В production этот флаг не используется.
- Production допускает только `CHGKA_ENV=production`, пароль длиной не менее 12 символов (не `admin123`) и точные HTTPS origins. Пример полного набора переменных есть в [`.env.example`](.env.example); сам backend `.env`-файлы не загружает.
- В production `CHGKA_DB_PATH` должен быть абсолютным путём на durable volume. SQLite хранит историю, но не восстанавливает текущий `AppState`, игроков или токены после рестарта.
- `ADMIN_TOKEN_TTL_SECONDS` необязателен: по умолчанию admin-сессия действует 12 часов без продления при reconnect; допустимый диапазон — от 60 секунд до 24 часов.
- После пяти неверных паролей за 60 секунд новые попытки с этого IP блокируются на 60 секунд. Действующий токен и уже открытая игра продолжают работать. Лимит общий для устройств за одним NAT; он хранится в памяти и сбрасывается при рестарте. Доверенная цепочка передачи IP описана в deployment runbook.
- Формы входа освобождают кнопку при потере связи или отсутствии ответа в течение 15 секунд. Вход при отключённом сокете не отправляется в очередь; после восстановления сети нужно повторить попытку вручную.
- История игр показывает по 50 записей на страницу в выбранном фильтре. Это размер страницы, а не ограничение хранения игр или строк их журналов.
- `/play` восстанавливает только player token, а `/admin` и `/admin/history` — только admin token. История не отображается на экранах запуска/ведения игры и доступна отдельной страницей после той же авторизации ведущего. Разделение форм улучшает UX, но не является границей безопасности: backend по-прежнему проверяет пароль, роль и токен для каждой привилегированной операции.
- Прямое открытие и refresh `/play`, `/admin` и `/admin/history` работают в Vite development/preview. При `VITE_BASE_PATH=/chgka/` те же entrypoints находятся под `/chgka`; production frontend Nginx использует SPA fallback внутри этого base path.

## Диагностика CORS локально

Автоматические тесты проверяют разрешённый и запрещённый origins для FastAPI и Socket.IO. Если нужно диагностировать конкретный локальный запуск, публичный адрес не нужен: разрешённый frontend-origin возвращает заголовок `Access-Control-Allow-Origin`:

```bash
curl -i -X OPTIONS http://localhost:8000/ \
  -H 'Origin: http://localhost:5173' \
  -H 'Access-Control-Request-Method: GET'
```

Для незаявленного origin тот же preflight-запрос отклоняется без разрешающего заголовка:

```bash
curl -i -X OPTIONS http://localhost:8000/ \
  -H 'Origin: http://localhost:5174' \
  -H 'Access-Control-Request-Method: GET'
```

Та же allowlist применяется к Socket.IO/WebSocket handshake. В development frontend подключается к `ws://localhost:8000`; production использует защищённый `wss://example.com/chgka/socket.io/` на том же origin.
