# Task 0044: production performance hardening

Branch: `task/performance-hardening` (stacked on task 0043 until one combined
user smoke).

## Уровень и постановка

Уровень: **L3** — milestone объединяет production transport, приоритетную
загрузку следующего экрана, длительную сессию, audio/video и локальный Pack
Studio. Артефакты зависят друг от друга: сначала benchmark должен измерять тот
же Nginx runtime, который разворачивается публично, и только затем допустимы
выводы об эффекте runtime-изменений.

Проблема: текущий benchmark доказал пользу оптимизированных изображений и
selected-round prefetch, но использует Vite Preview вместо production Nginx,
не моделирует обычную паузу intro, длинную легальную игру и media-element
Range/reuse для audio/video. Новые паки также могут незаметно вернуть тяжёлые
изображения, хотя Pack Studio умеет показать безопасные кандидаты.

Ожидаемый результат: воспроизводимые измерения пяти согласованных направлений,
runtime-изменения только там, где baseline подтверждает проблему, и один
объединённый smoke. Разделение player/admin JavaScript bundles явно исключено
пользователем как оверкилл.

## Подход

1. Запускать benchmark через локально собранные production backend/frontend
   images в изолированной Docker network. Записать `Content-Encoding`, protocol
   и transfer bytes; включить безопасное text compression, если production
   действительно отдаёт JS/CSS несжатыми.
2. После полной загрузки стартового intro-слайда сначала подготовить responsive
   table asset для фактического viewport/DPR, затем продолжить очередь авторов.
   Сравнить мгновенный skip и реалистичную intro-паузу.
3. Добавить worst-legal-state audit: штатной панелью восстановления получить
   ту же предельную форму (`6:5`, 11 сыгранных секторов) и более тяжёлый capped
   live log на 50 записей; измерить последний public snapshot и client
   render/update cost. Устранять только подтверждённый рост, а не переписывать
   state contract заранее.
4. Добавить отдельные sector-03 audio и sector-06 video journeys. Считать bytes,
   Range/request reuse, readiness к spin end и задержку `Play → playing`.
   Удерживать Blob/object URL только если обычный HTTP cache реально повторяет
   body transfer; обязательно ограничить память и revoke lifecycle.
5. В Pack Studio показать budget выбранного output: общий image bytes, самый
   тяжёлый asset, оценку последовательной передачи при 1 Mbit/s и warnings.
   Budget информирует, но не блокирует сборку и не отменяет осознанный выбор
   оригинала.

## Источники

| Источник | Что используем | Ограничение |
|---|---|---|
| `frontend/Dockerfile.production`, `production-nginx.conf` | фактический container runtime и proxy/cache policy | внешний host Nginx/TLS вне локального benchmark |
| `frontend/performance/run.mjs` + CDP | HTTP/WS bytes, headers, cache, long tasks, frame timings | CPU throttling не заменяет реальное слабое устройство |
| backend state machine и journal handlers | максимум 11 легальных scoring rounds, live log cap 50 | SQLite хранит полный журнал отдельно от live snapshot |
| sample sectors 03/06 | реальные managed MP3/MP4 flows | fixture-файлы малы; вывод о больших файлах только по request semantics |
| `PackStudioProject` decisions/candidates | фактические bytes выбранного output | визуальное качество остаётся человеческим решением |

## Гейт определений

| Термин | Реализация/метрика | Источник определения |
|---|---|---|
| Production frontend | image из `frontend/Dockerfile.production` с `production-nginx.conf` и base `/chgka/` | текущий deploy contract |
| Слабая сеть/клиент | 1 Mbit/s down, 512 Kbit/s up, RTT 180 ms; CPU ×4 для combined | принятый task-0039 profile |
| Intro-пауза | измеримые сценарии immediate skip и dwell после ready slide 00 | пользовательское требование + intro state machine |
| Длинная игра | предельная форма 11 сыгранных секторов и `6:5`, плюс максимальные 50 live-log записей | текущие правила завершения игры + `add_log` cap |
| Повторный transfer | положительный `encodedDataLength` того же token URL после успешного prefetch | CDP Network contract |
| Задержка media | host `Воспроизвести` → `playing` на admitted player element | текущий synchronized media UX |
| Выбранный output | original или candidate из сохранённого `Asset.decision`; pending использует original только для preview summary | Pack Studio project contract |
| Budget warning | asset > 1 MiB либо выбранные images суммарно > 10 MiB; только предупреждение | согласованная пользователем страховка, инженерный стартовый threshold |

Все термины имеют проверяемый источник; отдельная внешняя KB/Arcadia не нужна.
Опциональные Nirvana fallback secrets из общего Stefania path-check пропущены:
эта локальная Git/Docker-задача их не использует.

## Locked decisions

- VPS, реальный hostname, production database/pack и host Nginx не трогать.
- Benchmark строит production images локально и сам удаляет временные
  containers/networks; пользователь не оркестрирует их руками.
- Не добавлять service worker, CDN, полную/зашифрованную загрузку пака и
  frontend bundle splitting.
- Table preload важнее author queue, но не блокирует intro/skip и не загружает
  обе responsive candidates одновременно.
- Длинная сессия и audio/video сначала измеряются. Если проблема не
  подтверждается, готовым результатом считается benchmark + доказанный
  no-change decision, а не лишний runtime abstraction.
- Pack budget не меняет файлы, решения и build eligibility; осознанный original
  всегда допустим.

## Риски и критерии остановки

- Docker benchmark медленнее Vite Preview: images строятся один раз на запуск,
  samples используют новые containers/network без rebuild.
- Host Nginx может дополнительно менять transport, но container compression
  уже защищает самый слабый downstream и проверяется отдельно в deploy smoke.
- Table prefetch может конкурировать со slide 00: очередь запускается только
  после его `load`; immediate-skip медиана не должна ухудшиться более чем на
  5% в contemporaneous сравнении.
- Blob для больших AV опасен памятью: не вводить его без повторного body
  transfer; при введении ограничить одной текущей round-очередью и revoke.
- Hardware-sensitive absolute timings не становятся CI gate. Структурные
  headers, bytes, request counts, readiness и bounded-state invariants могут
  быть точными gate.

## Критерии готовности

- [x] Benchmark использует production images/Nginx и записывает transport headers.
- [x] JS/CSS сжаты production Nginx: в weak-network sample JS/CSS transfer
  `604946/74534 → 179586/14476 B`, полный HTTP `4.15 → 3.69 MiB`.
- [x] Intro table preload измерен для immediate/dwell и не блокирует flow:
  immediate `8754 ms`, после `5000 ms` dwell — `4065 ms`; очередь авторов
  не конкурирует с ещё загружающимся столом.
- [x] Worst-legal-state audit доказывает bounded payload/render: финальный
  public payload `4447 B`; p95 receive→two-paints `33.5 ms` у ведущего и
  `32.3 ms` у игрока в baseline. Runtime fix не требуется.
- [x] Audio/video journeys доказывают reuse и измеряют Play → playing. На
  `1 Mbit/s` fixture MP3/MP4 готовы у обоих клиентов до конца spin; share/play
  переносят `0 B` повторного body, `Play → playing` — `121.9/126.2 ms`.
  Дополнительный Blob/runtime слой не требуется.
- [x] Pack Studio показывает warning-only selected-output budget: общий размер,
  время при 1 Мбит/с, самый тяжёлый файл и пороги `1/10 MiB`; live UI и
  пересчёт после решения проверены на отдельном временном output.
- [x] Backend/frontend/Pack Studio tests, builds и clean benchmarks проходят.
- [x] Один точный combined smoke записан здесь и выведен пользователю.

## Smoke checklist

Этот smoke заменяет отдельные непройденные smoke tasks 0039–0043.

1. Запустить обычное локальное приложение из корня:

   ```bash
   docker compose up --build -d
   docker compose ps
   ```

   Оба сервиса должны быть `Up`. Открыть ведущего на
   `http://localhost:5173/admin`, игрока — на
   `http://localhost:5173/play`; пароль development-ведущего — `admin123`.

2. Войти обоими клиентами, принять игрока и начать игру. На стартовом intro
   слайде подождать 5–10 секунд, затем нажать `Перейти к игре`. Проверить:

   - кнопка не блокируется фоновой загрузкой, стол появляется без пустого
     состояния и остаётся резким при обычной ширине окна;
   - после обновления страницы игрока стол и уже виденные статические assets
     снова появляются без заметной последовательной перезагрузки;
   - ошибок в browser console нет.

3. Принудительно выбрать сектор 02. После вращения проверить плавность волчка
   и то, что фото автора и три question images уже отображаются, включая
   мелкие детали; показ фото автора игрокам по-прежнему содержит имя и город.

4. Через `Восстановление игры → Сбросить до интро` вернуться к intro,
   перейти к столу и принудительно выбрать сектор 03. Нажать audio-placeholder,
   `Показать игрокам`, затем `Воспроизвести`: звук должен начаться у ведущего и
   игрока без длинной паузы. Тем же способом после ещё одного сброса проверить
   video сектора 06: preview, показ, воспроизведение и остановка работают.

5. Остановить игровые контейнеры и проверить Pack Studio на отдельном временном
   output (исходный pack не меняется):

   ```bash
   docker compose down
   python3 -m venv .venv
   source .venv/bin/activate
   python -m pip install -r backend/requirements-tools.txt
   smoke_root="$(mktemp -d /tmp/chgka-pack-studio-smoke-XXXXXX)"
   ./pack-studio \
     --source "$(pwd)/fixtures/sample_questions" \
     --output "$smoke_root/output"
   ```

   В карточке `Текущий output` должны быть общий размер, оценка при 1 Мбит/с,
   самый тяжёлый файл и зелёный статус. Выбрать любой кандидат: прогресс и
   budget пересчитываются, сборка остаётся доступной после всех решений.
   Закрыть Studio через `Ctrl+C`; временный `$smoke_root` можно удалить.

6. Итог:

   ```bash
   git status --short
   ```

   Рабочее дерево должно быть пустым; `performance-results/` игнорируется Git.

## Финальная автоматическая проверка

- `python3 -W error -m pytest -p no:cacheprovider -q` — `324 passed`.
- `npm test` — `27` test-files; root и `/chgka/` builds успешны.
- Sample pack: `13` questions, `19` authors, `9` media.
- Clean production report `performance-hardening-final.json` снят с `cfd7e58`:
  `working_tree_dirty=false`, combined CPU×4/1-Mbit/s, intro dwell 5 s,
  long-game + AV; browser errors `0`, spin `59.45 FPS`, long tasks `0`, warm
  transfer `0 B`, table/round prefetch ready, AV repeated body `0 B`.
- Временные benchmark containers/network/SQLite и Pack Studio server/output
  удалены; VPS не использовался.
