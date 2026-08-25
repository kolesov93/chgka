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
| HTTP transfer | сумма `Network.loadingFinished.encodedDataLength` | Chrome DevTools Protocol |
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

- [ ] Одна команда устанавливает Chromium, другая запускает benchmark.
- [ ] Harness сам поднимает и гарантированно останавливает изолированные services.
- [ ] Все четыре профиля выполняют реальный admin/player сценарий.
- [ ] JSON содержит environment, точные profile settings, samples и медианы.
- [ ] Измеряются journey timings, HTTP/WS bytes, warm-cache reuse, long tasks и spin frames.
- [ ] Два отчёта можно сравнить одной командой без запуска приложения.
- [ ] Pure metric aggregation покрыта unit-тестами.
- [ ] README и точный ручной smoke описывают воспроизводимый запуск.

## Smoke checklist

Будет зафиксирован после реализации CLI и первого полного локального прогона.
