# Task 0039: воспроизводимый performance baseline

## Постановка

Проблема: приложение должно оставаться usable на слабой сети и слабом клиенте,
но сейчас решения о производительности можно принимать только по ощущениям.
Оптимизация без измерений рискует усложнить код и не затронуть настоящий
bottleneck.

Ожидаемый результат: локальный браузерный benchmark, который поднимает
production frontend и настоящий backend, проводит ведущего и игрока через один
короткий сценарий, эмулирует заданные CPU/network условия и сохраняет
сопоставимый JSON-отчёт. Отдельная команда сравнивает два отчёта.

## Подход

1. Собирать frontend production-командой и запускать его через Vite preview с
   изолированным временным backend/SQLite и sample pack.
2. Playwright открывает независимые admin/player contexts, выполняет
   `login → join → start → skip intro → spin → reconnect` и ждёт наблюдаемых UI
   состояний, а не фиксированных задержек.
3. Chrome DevTools Protocol применяет CPU/network профили и считает HTTP bytes,
   cache reuse и Socket.IO/WebSocket frame bytes. Встроенный page probe считает
   long tasks и интервалы `requestAnimationFrame` во время волчка.
4. Один запуск выполняет несколько samples для каждого профиля, сохраняет
   исходные samples и медианы. Сравнение двух отчётов показывает относительную
   дельту одинаковых метрик.

## Источники и определения

| Термин | Измерение | Источник определения |
|---|---|---|
| Production frontend | `npm run build` + `vite preview`, без dev/HMR | принятый production runtime проекта |
| Usable login/join | целевой заголовок UI появился после submit | фактический пользовательский сценарий |
| Reconnect | reload player page восстановил текущий стол по token | существующий session lifecycle |
| HTTP body traffic | сумма наблюдаемых `Network.dataReceived.encodedDataLength`, включая незавершённые к моменту milestone ответы | Chrome DevTools Protocol |
| Socket traffic | UTF-8 bytes payload всех WebSocket frames по направлению | Chrome DevTools Protocol |
| Long task | main-thread task длительностью не менее 50 ms | браузерный `PerformanceObserver` (`longtask`) |
| Плавность волчка | rAF FPS, p95/max frame gap и оценка пропущенных кадров между click и `QUESTION_READING` | browser animation timeline |
| Cache reuse | resources с нулевым `transferSize` после reload / все resources | Resource Timing API |

## Зафиксированные решения

- Инструмент локальный и не входит в production bundle или runtime.
- Используются четыре профиля: без ограничений; CPU ×4; 1 Мбит/с download,
  512 Кбит/с upload и RTT 180 ms; сочетание этой сети с CPU ×4.
- По умолчанию каждый профиль выполняется трижды; для быстрого smoke можно
  явно выбрать один профиль и один sample.
- Backend и browser contexts пересоздаются для каждого sample, поэтому cold
  load и игровой state не перетекают между измерениями.
- Локальный backend запускается с фиксированным Python random seed: выбранный
  сектор и длительность волчка не добавляют случайный шум между revisions.
- Python берётся из `CHGKA_BENCHMARK_PYTHON`, затем из корневой `.venv`, затем
  из `python3`; зависимости не ставятся в system Python автоматически.
- Результаты по умолчанию пишутся в игнорируемый `performance-results/`.
- Первый baseline не вводит жёстких CI budgets: абсолютные браузерные timings
  зависят от хоста. Основной контракт — одинаковый сценарий, сырые samples,
  медианы и относительное сравнение отчётов.

## Риски и защита

- Фоновая нагрузка и конкретное железо меняют абсолютные числа: используем
  медианы и сравниваем отчёты на одной машине.
- Network emulation Chrome не моделирует packet loss и Wi-Fi radio contention:
  отчёт явно хранит точные применённые параметры и не выдаётся за полевой тест.
- Headless Chromium не идентичен конкретному телефону: CPU throttling помогает
  находить regressions, но реальная репетиция на слабом устройстве остаётся
  отдельной ручной проверкой.
- Аудио может блокироваться autoplay-политикой: benchmark оценивает delivery и
  UI/animation, но не субъективное качество звука.

## Вне scope

- Оптимизация ресурсов, React-rendering или Socket.IO payloads.
- Изменение игровой механики и пользовательского UI.
- Packet-loss/traffic shaping через root-only Linux `tc`.
- Публичный synthetic monitoring и запуск performance test на VPS.
- Автоматический CI gate по абсолютным миллисекундам.

## Критерии готовности

- [x] Одна команда устанавливает Chromium, другая запускает benchmark.
- [x] Harness сам поднимает и гарантированно останавливает изолированные services.
- [x] Все четыре профиля выполняют реальный admin/player сценарий.
- [x] JSON содержит revision/dirty marker, environment, точные profile
  settings, samples и медианы.
- [x] Измеряются journey timings, готовность question-media, HTTP/WS bytes,
  warm-cache reuse, long tasks и spin frames.
- [x] Два отчёта можно сравнить одной командой без запуска приложения.
- [x] Pure metric aggregation покрыта unit-тестами.
- [x] README и точный ручной smoke описывают воспроизводимый запуск.

## Проверка реализации

- Implementation commit: `f4c0dbc`.
- `python3 -W error -m pytest -q -p no:cacheprovider` — `320 passed`.
- `npm ci`, `npm audit`, `npm test` — воспроизводимая установка, `0`
  vulnerabilities и `22` зелёных test-files.
- Root и `VITE_BASE_PATH=/chgka/` production builds — успешно; JS syntax и
  `git diff --check` — успешно.
- `npm run benchmark:performance -- --profile all --runs 3` выполнил `12/12`
  samples без browser errors на Playwright Chromium `151.0.7922.34`. Отчёт
  записал exact revision `f4c0dbc`, `working_tree_dirty: false`, применённые
  profile settings и seed `20260825`.
- `npm run benchmark:compare` на одном и том же отчёте вывел четыре таблицы с
  нулевыми deltas; структурный `jq` smoke прошёл.

Медианы первого локального baseline на `Intel i7-1260P`:

| Profile | Start → intro | Table ready | Question ready | Reconnect | Spin FPS |
|---|---:|---:|---:|---:|---:|
| `baseline` | 115 ms | 242 ms | 9.55 s | 102 ms | 59.01 |
| `slow_cpu` | 232 ms | 337 ms | 9.53 s | 330 ms | 59.78 |
| `weak_network` | 3.82 s | 19.13 s | 25.83 s | 1.25 s | 59.99 |
| `combined` | 3.86 s | 19.25 s | 25.91 s | 1.13 s | 59.99 |

`Question ready` включает детерминированное вращение и загрузку фото автора с
двумя inline question-images сектора 02. Полный journey наблюдал около `8.28`
MiB encoded HTTP body traffic против только `35.8` KiB входящих WebSocket
frames. Крупнейшие суммы запросов в baseline: `/images/table.png` — `3.20` MB,
`/sounds/volchok.mp3` — `2.08` MB, tokenized question media — `2.05` MB.
Warm reload по-прежнему передаёт примерно `695` KB, почти целиком звук волчка.

Вывод ограничен этим хостом и headless Chromium: compositor-анимация волчка не
выглядит первым bottleneck даже при CPU ×4; передача/повторная передача крупных
ресурсов уже даёт десятки секунд на 1 Мбит/с. Следующую оптимизацию нужно
выбирать отдельно и подтверждать сравнением двух отчётов; реальные слабые
устройства остаются обязательной финальной проверкой.

## Smoke checklist

> На текущей stacked-ветке этот исторический checklist заменён объединённым
> smoke из `docs/tasks/0042-optimize-sample-pack-media.md`, который проверяет
> baseline harness вместе со всеми последующими оптимизациями.

1. Из корня репозитория создать/активировать изолированное Python-окружение и
   установить локальные tools/frontend dependencies:

   ```bash
   python3 -m venv .venv
   source .venv/bin/activate
   python -m pip install -r backend/requirements-tools.txt
   cd frontend
   npm ci
   npm run benchmark:install
   ```

2. Запустить по одному sample каждого профиля. Команда должна сама собрать
   frontend, последовательно поднять/остановить временные services и завершиться
   без browser/runtime errors:

   ```bash
   npm run benchmark:performance -- \
     --profile all \
     --runs 1 \
     --output ../performance-results/smoke.json
   ```

3. Проверить структуру отчёта и наличие измерений:

   ```bash
   jq -e '
     .schema_version == 1
     and ((.profiles | keys | sort) == ["baseline", "combined", "slow_cpu", "weak_network"])
     and ([.profiles[].samples[].browser_errors | length] | all(. == 0))
     and ([.profiles[].median.spin.fps] | all(. > 0))
     and ([.profiles[].median.journey.question_ready_ms] | all(. > 0))
     and ([.profiles[].median.network.http_encoded_bytes] | all(. > 0))
   ' ../performance-results/smoke.json
   ```

   `jq` должен вывести `true`. В каждом profile должны быть точные settings,
   один raw sample и median; `weak_network`/`combined` должны хранить
   `download_bps: 1000000`, `upload_bps: 512000`, `latency_ms: 180`.

4. Проверить независимое сравнение отчётов без запуска приложения:

   ```bash
   npm run benchmark:compare -- \
     ../performance-results/smoke.json \
     ../performance-results/smoke.json
   ```

   Команда должна вывести четыре Markdown-таблицы. Для ненулевых метрик raw
   delta и improvement равны `0.00%`; нулевые знаменатели отображаются как `—`.

5. Убедиться, что результат не попал в рабочее дерево:

   ```bash
   cd ..
   git status --short
   ```

   `performance-results/smoke.json`, временная SQLite и browser profile не
   должны отображаться; после команды benchmark временные backend/Vite
   процессы не остаются запущенными.
