# Task 0043: prioritized media prefetch

Branch: `task/media-prefetch` (stacked on task 0042 until one combined user
smoke).

## Постановка

На холодном клиенте вопросные изображения/audio/video начинают загружаться
только после завершения вращения и разрешения admin media-token. Авторские фото
по ходу intro также отдаются slide-bound URL с `no-store`, поэтому их нельзя
переиспользовать при последующем показе автора. На слабой сети это оставляет
видимую паузу даже после уменьшения размеров файлов.

Ожидаемый результат: использовать уже существующие естественные окна — intro и
вращение — для подготовки безопасно доступных assets, не блокировать игровой
flow progress bar и сохранить текущую on-demand загрузку как fallback.

## Подход

1. Авторские фото получить content-addressed ID и immutable browser URL. При
   начале intro клиент получает только author manifest и загружает его с
   ограниченной параллельностью.
2. При выходе из intro низкоприоритетную очередь остановить. Если фото
   выбранного автора ещё не готово, его обычный стабильный URL остаётся
   fallback и может быть повторно востребован браузером.
3. Во время spin backend, уже знающий `playing_sector`, создаёт токены только
   для media первой активной части выбранного вопроса. Токены привязаны к
   `spin_id` и ожидаемому round key; они валидны во время этого spin и после
   атомарного открытия того же round.
4. Клиент загружает эти token URL с высоким приоритетом. Admin resolve/next и
   shared presentation переиспользуют тот же token, а cacheable private response
   позволяет `<img>/<audio>/<video>` получить уже принятые байты.
5. Клиент публикует локальные readiness diagnostics для benchmark. Ошибки
   prefetch не показываются пользователю и не меняют нынешний render fallback.

## Источники и гейт определений

| Термин | Реализация | Источник |
|---|---|---|
| «Во время intro» | от `game_started`/`PHASE_INTRO` до первого другого phase | backend state machine + подтверждение пользователя |
| «Фото авторов» | parsed `author_photo` секторов 1–12, включая три части blitz/superblitz | production pack parser |
| «Выбранный вопрос» | `wheel.playing_sector` и ожидаемый `(sector, kind, part=0)` текущего `spin_id` | `transition_start_spin` |
| «Media вопроса» | `CurrentMedia` из exact expected round catalog, включая media ответа; текст/HTML вопроса и ответа в manifest отсутствуют | `backend/media.py` |
| «Готово» | HTTP body полностью прочитан без ошибки до момента измерения | browser fetch + benchmark diagnostics |
| «Fallback» | тот же stable/token URL продолжает работать через обычный render при miss/error | текущий frontend media flow |

## Зафиксированные решения

- Уточнение пользователя от 2026-10-31: выбранные media, включая media ответа,
  намеренно загружаются игрокам заранее. Возможность посмотреть эти байты через
  DevTools принимается для дружеской игры ради слабой сети. HTML ответа остаётся
  admin-only; отсутствие HTML в manifest не означает скрытность файлов ответа.

- Не загружать media невыбранных вопросов и не вводить шифрование в этой задаче.
- Не считать discussion «свободной сетью» и не выполнять там отдельную
  низкоприоритетную загрузку будущих вопросов.
- Не блокировать старт/skip intro/чтение вопроса ожиданием prefetch.
- Авторские assets можно кешировать публично: их показывает intro. Вопросные
  token responses кешируются только приватным browser cache и остаются
  round/spin-bound на backend.
- В первом blitz/superblitz spin подготавливаются round-level media и media
  только части 1; следующие части получают обычный fallback до отдельного
  измеримого решения.
- Browser cache/storage может быть очищен или вытеснен в любой момент; это
  штатный miss, а не ошибка игры.
- UI progress bar и per-client readiness у ведущего вне scope: сначала нужны
  реальные readiness/cache-hit метрики.

## Риски

- Авторская очередь может конкурировать со срочным вопросом после мгновенного
  skip intro — поэтому round-prefetch прерывает её.
- `fetch()` и media elements по-разному используют Range/cache — token остаётся
  доступным как fallback, а benchmark проверяет фактический transfer.
- Reconnect во время spin может пропустить отдельное событие — игровой render
  не зависит от события и загрузит media обычным способом.

## Критерии готовности

- [x] Все реальные author photos имеют content-addressed immutable URL; fallback
  и 13-й сектор остаются статическими assets.
- [x] Intro запускает ограниченную очередь author prefetch и не блокирует UI.
- [x] Spin выдаёт только exact selected-round media и не раскрывает text/answer.
- [x] Prefetch token валиден только для своего spin/round, переиспользуется
  admin resolve/next и отзывается следующей сменой контекста.
- [x] Ошибка/abort/cache miss сохраняют прежний on-demand render.
- [x] Benchmark записывает readiness и подтверждает отсутствие browser errors,
  spin regression и лишней загрузки невыбранных вопросов.
- [x] Backend/frontend tests, root и `/chgka/` builds проходят.
- [x] Точный объединённый smoke записан здесь и выведен при handoff.

## Проверка реализации

- Implementation commits: `bf95062`, `30d68cd`, `d9fc325`; основной clean
  report снят с `d9fc325` при `working_tree_dirty: false`.
- Все 12 реальных авторских фото регистрируются по SHA-256 и отдаются через
  `/author-assets/{hash}` с годовым immutable cache. Manifest содержит только
  hash и размер, а не filesystem paths. Очередь с concurrency `2` начинается
  лишь после полной загрузки стартового intro-слайда и немедленно отменяется
  при skip/выходе из intro или начале более срочного round-prefetch.
- На старте spin backend создаёт токены только для трёх media выбранного
  sector 02. Они привязаны к exact `spin_id`/round key и затем переиспользуются
  обычным admin resolve/render; новый spin или несовпадающий round их отвергает.
  У on-demand render сохраняется прежний путь при miss, abort или ошибке.
- Clean benchmark: `3 × 4`, все `12/12` samples без browser errors. Во всех
  профилях `3/3` media готовы до конца spin, `round_failed == 0`, spin ≈60 FPS,
  warm reload переносит `0` bytes. Девять наблюдённых запросов одного sample
  к `/media/<token>` переносят только `284 848` bytes: две клиентские загрузки
  трёх выбранных файлов; последующий admin render переиспользует cache.
- На 1 Mbit/s author queue успевает перед немедленным benchmark-skip передать
  лишь один файл (`143 762` bytes), после чего освобождает канал. В сравнении с
  task 0042 медиана question-ready снижается с `11.70` до `10.54 s`
  (`−9.89%`) на weak network и с `11.72` до `10.68 s` (`−8.88%`) в combined;
  game-start/table-ready остаются в пределах `0.23–3.14%` run-to-run шума.
- Подозрительное отличие reconnect перепроверено contemporaneous прогоном
  старого `4255ce3` на той же машине: `840 ms` против `888 ms` новой версии,
  то есть около `+5.7%`, а не отличие между разновременными отчётами. Эта
  короткая hardware-sensitive метрика не связана с активной prefetch-очередью.
- `python3 -W error -m pytest -p no:cacheprovider -q` — `323 passed`;
  `npm test` — `26` test-files; pack validator, root и `/chgka/` builds проходят.
  Локальный production image собирается, `nginx -t` с Compose-именем backend
  успешен; временные worktree/container/image удалены, VPS не использовался.

## Smoke checklist

Этот один smoke заменяет отдельные непройденные smoke tasks 0039–0042.

1. Из корня подготовить изолированное tools-окружение и точные frontend
   dependencies. Chromium нужен только при первой установке:

   ```bash
   python3 -m venv .venv
   source .venv/bin/activate
   python -m pip install -r backend/requirements-tools.txt
   cd frontend
   npm ci
   npm run benchmark:install
   ```

2. Проверить fixture, тесты и обе production builds:

   ```bash
   cd ../backend
   python -m validate_pack ../fixtures/sample_questions
   cd ..
   test ! -e fixtures/sample_questions/.chgka-pack-studio.json
   test "$(find fixtures/sample_questions -type f -name author.jpg | wc -l)" -eq 12
   test "$(find fixtures/sample_questions -type f -name author.jpg \
     -printf '%s\n' | awk '{ total += $1 } END { print total }')" -eq 3171654
   python -W error -m pytest -q
   cd frontend
   npm test
   npm run build
   VITE_BASE_PATH=/chgka/ npm run build
   identify -format '%f %wx%h\n' public/images/table*.webp
   cd ..
   git diff --check
   ```

   Ожидается `VALID`, `13` questions / `19` authors / `9` media, `323 passed`,
   `26` frontend test-files и две успешные builds. Команды `test` ничего не
   печатают.

3. Выполнить по одному end-to-end sample каждого профиля:

   ```bash
   cd frontend
   npm run benchmark:performance -- \
     --profile all \
     --runs 1 \
     --output ../performance-results/media-prefetch-smoke.json
   ```

4. Проверить browser errors, cache, traffic, prefetch и responsive table:

   ```bash
   jq -e '
     .schema_version == 1
     and .working_tree_dirty == false
     and ([.profiles[].samples[].browser_errors | length] | all(. == 0))
     and ([.profiles[].median.cache.warm_transfer_bytes] | all(. <= 1024))
     and ([.profiles.weak_network.median.network.http_encoded_bytes,
           .profiles.combined.median.network.http_encoded_bytes]
       | all(. < 4100000))
     and ([.profiles[].samples[].prefetch
       | .round_total == 3
         and .round_ready_at_spin_end == 3
         and .round_ready == 3
         and .round_failed == 0] | all)
     and ([.profiles[].samples[]
       | (.network.by_url["/media/<token>"].encoded_bytes // 0)]
       | all(. > 0 and . < 300000))
     and ([.profiles.weak_network.samples[], .profiles.combined.samples[]
       | (.network.by_url["/author-assets/<hash>"].encoded_bytes // 0)]
       | all(. < 400000))
     and ([.profiles[].median.spin.fps] | all(. > 0))
     and ([.profiles[].samples[].table_images
       | .admin, .player, .reconnected_player
       | .selected_candidate_width] | all(. == 800))
     and ([.profiles[].samples[].table_images
       | .admin, .player, .reconnected_player
       | .candidate_covers_slot] | all)
   ' ../performance-results/media-prefetch-smoke.json
   ```

   Ожидается `true`. Absolute timings зависят от машины; readiness, bytes и
   фактический `currentSrc` дают устойчивые структурные проверки.

5. Запустить обычный development smoke с ведущим и игроком:

   ```bash
   cd ..
   docker compose up --build -d
   docker compose ps
   ```

   В `/admin` и `/play` проверить:

   - вход и старт игры; стартовый intro-слайд появляется до фоновых фото и
     кнопка `Перейти к игре` сразу доступна;
   - пройти несколько фото авторов, особенно секторы 02, 04 и 07: кадрирование,
     ориентация и лица выглядят как в одобренном Pack Studio preview;
   - обновить страницу на уже просмотренном авторе: фото появляется из cache;
   - начать новую игру и сразу пропустить intro: переход к столу не ждёт
     очереди и в browser console нет ошибок загрузки;
   - проверить стол на полной ширине и в суженном окне, затем spin со звуком;
   - принудительно открыть сектор 02: три question images уже видны сразу после
     вращения, мелкие детали сохранены; в DevTools Network у повторного render
     тех же `/media/…` нет нового body transfer;
   - показать author photo игрокам через media panel: имя, город (если указан)
     и изображение отображаются как раньше;
   - принудительно открыть sector 03 и 06: audio/video по-прежнему загружаются,
     управляются и показываются игрокам; reload игрока сохраняет fallback;
   - завершить сектор 13 и проверить responsive-стол без его конверта.

6. Завершить smoke:

   ```bash
   docker compose down
   git status --short
   ```

   `performance-results/` игнорируется Git, временные benchmark services не
   остаются, рабочее дерево пусто.
