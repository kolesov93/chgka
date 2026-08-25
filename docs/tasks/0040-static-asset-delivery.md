# Task 0040: versioned static-asset delivery

Branch: `task/static-asset-delivery` (stacked on task 0039 until its user smoke
and merge).

## Цель

Сократить first-load и повторную передачу встроенных тяжёлых ресурсов на
слабой сети, не ухудшая визуальное качество и не меняя файлы question pack.
Эффект измеряется harness из task 0039, а не субъективным ощущением.

## Проверенные исходные данные

- Baseline `f4c0dbc`, 3 samples/profile: около `8.28 MiB` HTTP body traffic
  против `35.8 KiB` входящих WebSocket frames.
- `/images/table.png`: `1,597,664` bytes на клиента; суммарно `3,195,328`
  observed bytes в admin/player/reconnect journey.
- `/sounds/volchok.mp3`: `692,352` bytes и три полные передачи; warm player
  reload повторно передаёт весь файл.
- Vite Preview отвечает `Cache-Control: no-cache` и на обычный, и на Range
  request аудио. Production Nginx не задаёт отдельной cache policy для public
  assets.
- Pixel-identical lossless WebP стола занимает около `1.02 MB`; ImageMagick
  `compare -metric AE` возвращает `0` отличающихся пикселей.

## Решение

1. Vite config детерминированно хэширует содержимое `public/images` и
   `public/sounds`, а `currentAppPath` добавляет этот fingerprint как `?v=`.
2. Container Nginx отдаёт versioned images/sounds и Vite-hashed `/assets/` с
   годовым `immutable`; public URL без `v` остаются `no-cache`. Vite Preview
   зеркалит обе безопасные policy, чтобы benchmark был репрезентативен.
3. `table.png` и `table_all_arrows.png` заменяются на pixel-identical lossless
   WebP исходного разрешения `2000×2000`. Question-pack media не меняются.
4. Звук волчка, который и раньше создавался при запуске приложения,
   загружается обычным cacheable `fetch` и проигрывается через локальный Blob
   URL. Это обходит повторную полную Range-передачу `<audio>` после reload;
   остальные звуки по-прежнему загружаются только по событию.
5. Before/after сравниваются одним и тем же task-0039 сценарием. Absolute time
   зависит от машины; принимаются прежде всего bytes/cache deltas.

## Гейт определений

| Термин | Реализация/метрика | Источник |
|---|---|---|
| Встроенная статика | `frontend/public/images`, `frontend/public/sounds` | runtime imports + Vite/Nginx config |
| Повторная передача | warm reload `transferSize` и CDP encoded bytes | task-0039 JSON report |
| Без потери качества | одинаковые RGBA pixels, `compare -metric AE == 0` | исходный PNG и lossless WebP |
| Новый релиз | изменение fingerprint при любом изменении versioned asset | SHA-256 content hash unit-test |

## Out of scope

- Любое автоматическое изменение question-pack media.
- Lossy audio/image conversion, resize или изменение визуального дизайна.
- Service Worker, CDN, HTTP/2/3 и host-Nginx/VPS изменения.
- Абсолютный performance budget в CI.

## Критерии готовности

- [x] Version helper и URL builder покрыты unit-тестами.
- [x] Обычный и `/chgka/` builds содержат fingerprinted static URLs.
- [x] Preview и production config задают immutable только безопасно
  версионированной статике; URL без `v` не получает долгий cache.
- [x] Wheel preload переиспользует HTTP cache на reload и сохраняет прямой
  fallback, если Blob ещё не готов.
- [x] Обе картинки стола пиксельно идентичны исходникам и меньше по размеру.
- [x] Before/after benchmark показывает измеримое снижение HTTP/warm bytes без
  browser errors и без деградации spin metrics.
- [x] Точный пользовательский smoke описан здесь и выведен при handoff.

## Проверка реализации

- Implementation commit: `8d589e1` (`working_tree_dirty: false` в отчёте).
- `npm test` — `91 passed`; root и `/chgka/` builds — успешно; `npm ci` внутри
  production image — `0 vulnerabilities`.
- Локальный production frontend image собран; `nginx -t` успешен. Фактические
  headers: HTML — без immutable, Vite-hashed JS — immutable, unversioned WebP —
  `no-cache`, versioned WebP и audio Range — immutable. Временные container и
  image после проверки удалены; VPS не использовался.
- `table.webp`: `1,046,262` вместо `1,597,664` bytes (`-34.5%`);
  `table_all_arrows.webp`: `1,042,882` вместо `1,603,804` bytes (`-35.0%`).
  Для обеих пар `compare -metric AE` вернул `0`.
- Полный benchmark: три samples × четыре profiles, `12/12` без browser errors.

Ключевое сравнение медиан с `f4c0dbc`:

| Profile | HTTP before | HTTP after | Warm before | Warm after | Table before | Table after | Spin after |
|---|---:|---:|---:|---:|---:|---:|---:|
| `baseline` | 8.28 MiB | 6.57 MiB | 695 KB | 0 | 242 ms | 182 ms | 59.94 FPS |
| `slow_cpu` | 8.28 MiB | 6.57 MiB | 695 KB | 0 | 337 ms | 210 ms | 60.00 FPS |
| `weak_network` | 7.62 MiB | 6.57 MiB | 695 KB | 0 | 19.13 s | 14.70 s | 60.01 FPS |
| `combined` | 7.70 MiB | 6.57 MiB | 695 KB | 0 | 19.25 s | 14.69 s | 60.02 FPS |

На слабой сети table-ready улучшается на `23.15–23.70%`. Question-ready почти
не меняется (`25.82–25.84 s`): сектор 02 по-прежнему передаёт неизменённое
pack-backed фото автора размером `1,909,261` bytes. Это подтверждает отдельное
следующее направление через уже созданный Pack Studio, а не повод незаметно
перекодировать question pack в runtime.

## Smoke checklist

> На текущей stacked-ветке этот исторический checklist заменён объединённым
> smoke из `docs/tasks/0042-optimize-sample-pack-media.md`: последующие tasks
> намеренно меняют ожидаемый table URL, fixture traffic и frontend tests.

1. Из корня активировать tools-окружение и установить точные frontend
   dependencies (Chromium нужен только при первой установке):

   ```bash
   source .venv/bin/activate
   cd frontend
   npm ci
   npm run benchmark:install
   npm test
   ```

   Ожидается `91 passed` и отсутствие npm vulnerabilities.

2. Проверить обе сборки и размеры lossless replacement:

   ```bash
   npm run build
   VITE_BASE_PATH=/chgka/ npm run build
   test "$(stat -c %s public/images/table.webp)" -lt \
     "$(git cat-file -s f4c0dbc:frontend/public/images/table.png)"
   test "$(stat -c %s public/images/table_all_arrows.webp)" -lt \
     "$(git cat-file -s f4c0dbc:frontend/public/images/table_all_arrows.png)"
   ```

   Обе `test`-команды завершаются с кодом `0` и ничего не печатают.

3. Выполнить по одному end-to-end sample каждого профиля:

   ```bash
   npm run benchmark:performance -- \
     --profile all \
     --runs 1 \
     --output ../performance-results/static-assets-smoke.json
   ```

4. Проверить browser errors, cache, traffic и новый table URL:

   ```bash
   jq -e '
     .schema_version == 1
     and .working_tree_dirty == false
     and ([.profiles[].samples[].browser_errors | length] | all(. == 0))
     and ([.profiles[].median.cache.warm_transfer_bytes] | all(. <= 1024))
     and ([.profiles[].median.network.http_encoded_bytes] | all(. < 7500000))
     and ([.profiles[].median.spin.fps] | all(. > 0))
     and ([.profiles[].samples[].network.largest_resources[].url
       | select(contains("/images/table.webp?v="))] | length == 4)
     and ([.profiles[].samples[].network.largest_resources[].url
       | select(contains("table.png"))] | length == 0)
   ' ../performance-results/static-assets-smoke.json
   ```

   Ожидается `true`. Absolute timings могут отличаться, поэтому smoke не ставит
   на них порог.

5. Запустить обычный двухбраузерный development smoke:

   ```bash
   cd ..
   docker compose up --build -d
   docker compose ps
   ```

   Открыть `http://localhost:5173/admin` и
   `http://localhost:5173/play`, затем проверить:

   - ведущий и игрок входят, ведущий запускает игру и пропускает intro;
   - обычный стол визуально не отличается: прозрачность, конверты, стрелка и
     волчок на своих местах;
   - волчок вращается, звук начинается без заметной задержки и штатно затухает;
   - после reload игрока следующий spin снова слышен и остаётся синхронным;
   - принудительно открыть сектор 13, завершить раунд и проверить вариант стола
     без конверта 13 — он также визуально не отличается.

6. Остановить development Compose и проверить чистоту:

   ```bash
   docker compose down
   git status --short
   ```

   Performance JSON игнорируется Git, временные benchmark services не остаются,
   рабочее дерево пусто.
