# Task 0042: optimize sample-pack media

Branch: `task/optimize-sample-pack-media` (stacked on task 0041 until one
combined user smoke).

## Постановка

Sample fixture содержит крупные авторские JPEG, которые теперь доминируют в
`question_ready` на слабой сети. Пользователь просмотрел все варианты в Pack
Studio и явно одобрил применение исходных рекомендаций ко всем авторским и
вопросным изображениям fixture.

Ожидаемый результат: заменить только 17 реально используемых image-файлов в
`fixtures/sample_questions` результатами Pack Studio, сохранить валидный pack
и измерить эффект тем же performance harness.

## Подход

1. Открыть fixture через `PackStudioProject` с отдельным временным output.
2. Для каждого обнаруженного asset выбрать его собственное свойство
   `recommended`; не воспроизводить алгоритм рекомендаций отдельным скриптом.
3. Выполнить штатный `project.build()`, который требует решения по каждому
   asset и повторно запускает production parser.
4. Скопировать из output обратно в fixture только 17 image paths. Не переносить
   `.chgka-pack-studio.json` и остальные файлы пака.
5. Проверить роли, paths, dimensions, bytes/hashes, pack fingerprint/content,
   затем снять clean benchmark against task 0041.

## Источники и гейт определений

| Термин | Реализация | Источник |
|---|---|---|
| Все фото авторов и вопросов | assets, обнаруженные `PackStudioProject._discover_assets()` как `author`/`question` | пользовательское требование + production pack parser |
| «Как предлагалось по умолчанию» | `Asset.recommended` для каждого конкретного файла | `backend/pack_studio/project.py`, уже просмотренный пользователем UI |
| Замена fixture | те же relative paths/extensions под `fixtures/sample_questions` | явное требование пользователя |
| Валидный результат | `PackStudioProject.build()` и `python -m validate_pack` проходят | production parser contract |
| Эффект | bytes и `journey.question_ready_ms` относительно clean task-0041 report | task-0039 benchmark harness |

## Зафиксированные решения

- Обрабатываются только 17 parsed images: 12 author и 5 question assets.
- Рекомендация остаётся role-specific: question сначала пробует `careful`,
  author — `compact`; вариант принимается только если меньше оригинала.
- В текущем fixture все author assets рекомендуют `compact`, все пять маленьких
  question assets — byte-preserving `lossless`.
- Имена, расширения, Markdown references и canonical question IDs не меняются.
- Audio/video, built-in static assets, runtime-конвертация и VPS вне scope.
- Human visual gate уже пройден пользователем до этой задачи; smoke проверяет
  применение именно одобренных файлов и отображение в реальном UI.

## Проверенные исходные данные

- 17 assets занимают `28 512 884` bytes.
- Сумма recommended variants — `3 368 079` bytes (`−88.2%`).
- Крупные author photos `2544×3392`/`3000×4000` переходят в `960×1280`;
  уже небольшие author photos сохраняют `960×1280` и переупаковываются.
- Пять question images сохраняют исходные dimensions и bytes.

## Критерии готовности

- [x] Временный output собран только через Pack Studio и сообщает `17/17`.
- [x] В fixture изменились только рекомендованные image-файлы; manifest не попал.
- [x] Все 17 output hashes совпадают с одобренным временным output.
- [x] Pack сохраняет 13 sectors / 19 authored units / 9 media и проходит parser.
- [x] Backend/frontend tests и root `/chgka/` builds проходят.
- [x] Clean benchmark измеряет effect без browser errors и spin regression.
- [x] Документация и единый stacked smoke обновлены.

## Проверка реализации

- Implementation commit: `4255ce3`; clean benchmark revision совпадает и
  `working_tree_dirty: false`.
- Штатный Pack Studio собрал `17/17` решений и сам провалидировал output.
  Fixture-копии всех 17 assets побайтово совпали с output; Git diff содержит
  только 12 author JPEG, потому что пять question `lossless` choices являются
  точными копиями оригиналов. `.chgka-pack-studio.json` отсутствует.
- Author photos: `28 316 459 → 3 171 654` bytes (`−88.8%`); все стали или
  остались `960×1280`. Вопросные изображения остаются `196 425` bytes.
- `python3 -m validate_pack` — `VALID`, `13` questions / `19` authors /
  `9` media; `320` backend tests, `25` frontend test-files, root и `/chgka/`
  builds проходят.
- Contact sheets всех 12 author и пяти question images декодируются без ошибок;
  дополнительная human quality approval была дана пользователем до применения.
- Clean benchmark: три samples × четыре profiles, `12/12` без browser errors.

Сравнение с task 0041:

| Profile | HTTP before | HTTP after | Question before | Question after | Change | Spin after |
|---|---:|---:|---:|---:|---:|---:|
| `baseline` | 5.24 MiB | 3.55 MiB | 9.42 s | 9.39 s | `−0.24%` | 59.98 FPS |
| `slow_cpu` | 5.24 MiB | 3.55 MiB | 9.43 s | 9.41 s | `−0.24%` | 60.00 FPS |
| `weak_network` | 5.24 MiB | 3.55 MiB | 25.83 s | 11.70 s | `−54.70%` | 59.95 FPS |
| `combined` | 5.24 MiB | 3.55 MiB | 25.89 s | 11.72 s | `−54.71%` | 59.97 FPS |

Table-ready отличается лишь в пределах run-to-run шума (`+2.60%` weak,
`−0.29%` combined), warm transfer остаётся `0`, а HTTP body уменьшается во
всех профилях на `32.15%`. Относительно исходного task-0039 baseline общий HTTP
уменьшился на `53.39–57.10%`, weak/combined table-ready — примерно на `54%`,
weak/combined question-ready — примерно на `55%`.

## Smoke checklist

> На текущей stacked-ветке этот исторический checklist заменён объединённым
> smoke из `docs/tasks/0043-media-prefetch.md`: следующая task меняет pack-media
> traffic, author URLs и число frontend tests.

Этот один smoke заменял отдельные непройденные smoke tasks 0039–0041.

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

   Ожидается `VALID`, `13` questions / `19` authors / `9` media, `320 passed`,
   `25` frontend test-files и две успешные builds. Команды `test` ничего не
   печатают.

3. Выполнить по одному end-to-end sample каждого профиля:

   ```bash
   cd frontend
   npm run benchmark:performance -- \
     --profile all \
     --runs 1 \
     --output ../performance-results/optimized-pack-smoke.json
   ```

4. Проверить browser errors, cache, traffic и responsive table selection:

   ```bash
   jq -e '
     .schema_version == 1
     and .working_tree_dirty == false
     and ([.profiles[].samples[].browser_errors | length] | all(. == 0))
     and ([.profiles[].median.cache.warm_transfer_bytes] | all(. <= 1024))
     and ([.profiles[].median.network.http_encoded_bytes] | all(. < 4000000))
     and ([.profiles[].samples[].network.by_url["/media/<token>"].encoded_bytes]
       | all(. < 400000))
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
   ' ../performance-results/optimized-pack-smoke.json
   ```

   Ожидается `true`. Absolute timings зависят от машины; bytes и фактический
   `currentSrc` подтверждают применение оптимизаций без hardware-sensitive
   timing threshold.

5. Запустить обычный development smoke с ведущим и игроком:

   ```bash
   cd ..
   docker compose up --build -d
   docker compose ps
   ```

   В `/admin` и `/play` проверить:

   - вход, старт игры и пропуск intro;
   - несколько intro-фото авторов, особенно секторы 02, 04 и 07: кадрирование,
     ориентация и лица выглядят как в одобренном Pack Studio preview;
   - обычный стол на полной ширине и в суженном окне, затем spin со звуком;
   - reload игрока и повторный spin — звук слышен и синхронен;
   - принудительно открыть сектор 02: авторское фото и три question images
     загружаются, мелкие детали вопросных картинок сохранились;
   - показать author photo игрокам через media panel: имя, город (если указан)
     и изображение отображаются как раньше;
   - завершить сектор 13 и проверить responsive-стол без его конверта.

6. Завершить smoke:

   ```bash
   docker compose down
   git status --short
   ```

   `performance-results/` игнорируется Git, временные benchmark services не
   остаются, рабочее дерево пусто.
