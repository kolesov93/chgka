# Task 0041: responsive table assets

Branch: `task/responsive-table-assets` (stacked on task 0040 until one combined
user smoke).

## Цель

Не передавать каждому клиенту исходное изображение стола `2000×2000`, когда
стол отображается заметно меньше. Снизить first-load bytes и `table_ready` на
слабой сети, сохранив исходный lossless WebP как кандидат для экранов с высоким
DPR и не затрагивая question-pack media.

## Проверенные исходные данные

- После task 0040 оба состояния стола имеют lossless WebP `2000×2000` примерно
  по `1.02 MiB`; при этом CSS ограничивает стол шириной `800px`.
- Benchmark task 0040 передаёт стол двум клиентам и на viewport `1440×900`,
  DPR 1 отображает его примерно в `788px`.
- Full task-0040 report: `6.57 MiB` HTTP body traffic; на слабой сети
  `table_ready` около `14.70 s`.
- Browser-native width descriptors позволяют учитывать ширину слота, DPR и
  zoom; выбранный файл доступен через `HTMLImageElement.currentSrc`.

## Решение

1. Для `table` и `table_all_arrows` добавить lossless WebP-кандидаты шириной
   `800`, `1200`, `1600`; текущий `2000` оставить `src` и верхним кандидатом.
2. Подключить width-descriptor `srcset` и отдельные `sizes` для обычного и
   ограниченного высотой player-layout. Browser сам выбирает достаточную
   плотность; JavaScript не слушает resize и не дублирует его алгоритм.
3. В performance report добавить фактически выбранный URL, candidate source
   width, density-corrected natural width, rendered width и DPR для
   admin/player/reconnected player.
4. Сравнить новый clean report с task 0040 по HTTP bytes и `table_ready`.

## Гейт определений

| Термин | Реализация/метрика | Источник |
|---|---|---|
| Подходящий ресурс | ближайший browser-selected кандидат для slot width × DPR, максимум `2000w` | HTML `srcset`/`sizes` contract + DOM `currentSrc` |
| Размер стола | `getBoundingClientRect().width`; source pixels — width descriptor выбранного `currentSrc` | benchmark DOM diagnostics |
| Эффект | HTTP encoded bytes и `journey.table_ready_ms` against task-0040 report | один benchmark harness/profile set |
| Качество | исходный `2000w` сохранён; resize визуально проверен в обоих состояниях | user smoke, без автоматической lossy-обработки pack media |

## Риски и ограничения

- Resize уже не пиксельно идентичен исходнику, поэтому автоматические проверки
  подтверждают размеры/формат/выбор кандидата, но не заменяют человеческую
  визуальную приёмку.
- Неточный `sizes` может заставить browser выбрать слишком маленький или слишком
  большой файл. Benchmark сохраняет фактический `currentSrc`, а smoke включает
  desktop и узкий viewport.
- Question-ready в sample pack, вероятно, останется ограничен крупным фото
  автора; это отдельная ручная оптимизация через Pack Studio.

## Out of scope

- Любое изменение question-pack images и автоматический выбор lossy quality.
- Art direction, изменение дизайна/геометрии стола, preload всех вариантов.
- CDN, service worker или VPS/Nginx host configuration.

## Критерии готовности

- [x] Оба состояния имеют валидные `800/1200/1600/2000` lossless WebP-кандидаты.
- [x] `srcset` URL сохраняют content fingerprint из task 0040.
- [x] Unit-тест покрывает candidate set, sizes и оба состояния стола.
- [x] Benchmark фиксирует `currentSrc`, candidate/rendered width и DPR.
- [x] Clean before/after report показывает снижение bytes без browser errors и
      ухудшения spin metrics.
- [x] Root и `/chgka/` builds, frontend/backend tests проходят.
- [x] Точный объединённый smoke tasks 0040–0041 записан здесь и выведен при handoff.

## Проверка реализации

- Implementation commit: `3fc6a6f`; clean report revision совпадает и
  `working_tree_dirty: false`.
- Размеры `table`: `346276 / 681218 / 988462 / 1046262` bytes для
  `800/1200/1600/2000`; `table_all_arrows`: `343706 / 676522 / 984882 /
  1042882` bytes. Все файлы — квадратные RGBA WebP требуемого разрешения.
- `npm test` — `25` test-files; backend — `320 passed`; root и `/chgka/`
  production builds успешны; production dependencies — `0 vulnerabilities`.
- Clean benchmark: три samples × четыре profiles, `12/12` без browser errors.
  Каждый admin/player/reconnected-player при DPR 1 выбрал versioned `800w`, и
  каждый кандидат покрывает rendered width × DPR. Отдельный DPR 2 sample выбрал
  `1600w` для обоих клиентов.

Сравнение медиан с task 0040:

| Profile | HTTP before | HTTP after | Table before | Table after | Change | Spin after |
|---|---:|---:|---:|---:|---:|---:|
| `baseline` | 6.57 MiB | 5.24 MiB | 182 ms | 94 ms | `-48.38%` | 59.99 FPS |
| `slow_cpu` | 6.57 MiB | 5.24 MiB | 210 ms | 196 ms | `-6.93%` | 59.90 FPS |
| `weak_network` | 6.57 MiB | 5.24 MiB | 14.70 s | 8.63 s | `-41.30%` | 60.02 FPS |
| `combined` | 6.57 MiB | 5.24 MiB | 14.69 s | 8.89 s | `-39.49%` | 59.95 FPS |

Question-ready остаётся около `25.83–25.89 s` на constrained profiles: как и
ожидалось, после стола критический путь ограничивает неизменённое pack-backed
фото автора. В основном full run weak-network admin-login содержал transport
outlier и дал шумную медиану `824 ms`; независимый clean `5`-sample аудит дал
`332 ms` (task-0040 reference `334 ms`) и подтвердил отсутствие связанной с
таблицей login-регрессии.

## Combined smoke checklist: tasks 0039–0041

> На текущей stacked-ветке этот checklist заменён объединённым smoke из
> `docs/tasks/0042-optimize-sample-pack-media.md`, который также проверяет
> одобренные fixture images и новый media traffic budget.

Этот один smoke заменяет отдельные непройденные smoke tasks 0039, 0040 и 0041.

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

2. Выполнить автоматические проверки:

   ```bash
   npm test
   npm run build
   VITE_BASE_PATH=/chgka/ npm run build
   cd ..
   python -W error -m pytest -q
   git diff --check
   ```

   Ожидается `25` frontend test-files, `320 passed` backend и две успешные
   production builds.

3. Проверить responsive-файлы и один end-to-end sample каждого профиля:

   ```bash
   cd frontend
   identify -format '%f %wx%h\n' public/images/table*.webp
   npm run benchmark:performance -- \
     --profile all \
     --runs 1 \
     --output ../performance-results/responsive-table-smoke.json
   ```

   Для каждого состояния должны быть `800`, `1200`, `1600`, `2000` px.

4. Проверить отчёт:

   ```bash
   jq -e '
     .schema_version == 1
     and .working_tree_dirty == false
     and ([.profiles[].samples[].browser_errors | length] | all(. == 0))
     and ([.profiles[].median.cache.warm_transfer_bytes] | all(. <= 1024))
     and ([.profiles[].median.network.http_encoded_bytes] | all(. < 6000000))
     and ([.profiles[].median.spin.fps] | all(. > 0))
     and ([.profiles[].samples[].table_images
       | .admin, .player, .reconnected_player
       | .selected_candidate_width] | all(. == 800))
     and ([.profiles[].samples[].table_images
       | .admin, .player, .reconnected_player
       | .candidate_covers_slot] | all)
     and ([.profiles[].samples[]
       | any(.network.largest_resources[].url;
           test("/images/table-800\\.webp\\?v="))] | all)
     and ([.profiles[].samples[].network.largest_resources[].url
       | select(contains("table.png"))] | length == 0)
   ' ../performance-results/responsive-table-smoke.json
   ```

   Ожидается `true`. Absolute timings зависят от машины, поэтому smoke проверяет
   bytes/selection/errors, а не ставит порог на milliseconds.

5. Запустить обычный двухбраузерный development smoke:

   ```bash
   cd ..
   docker compose up --build -d
   docker compose ps
   ```

   Открыть `http://localhost:5173/admin` и `http://localhost:5173/play`, затем:

   - войти ведущим и игроком, запустить игру и пропустить intro;
   - на обычной ширине и в суженном окне проверить стол: прозрачность, границы,
     конверты, стрелка, волчок и номер 13 не должны визуально ухудшиться;
   - прокрутить волчок: звук стартует без задержки и штатно затухает;
   - reload игрока, затем ещё один spin: звук слышен и остаётся синхронным;
   - принудительно открыть сектор 13, завершить раунд и проверить responsive
     вариант стола без конверта 13 — геометрия и прозрачность не меняются;
   - открыть вопрос с изображениями и убедиться, что question-pack media не
     изменились и показываются как раньше.

6. Остановить development Compose и проверить чистоту:

   ```bash
   docker compose down
   git status --short
   ```

   `performance-results/` игнорируется Git, временные benchmark services не
   остаются, рабочее дерево пусто.
