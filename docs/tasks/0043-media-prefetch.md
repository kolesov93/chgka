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
| «Media вопроса» | `CurrentMedia` из exact expected round catalog; текст/ответ в manifest отсутствуют | `backend/media.py` |
| «Готово» | HTTP body полностью прочитан без ошибки до момента измерения | browser fetch + benchmark diagnostics |
| «Fallback» | тот же stable/token URL продолжает работать через обычный render при miss/error | текущий frontend media flow |

## Зафиксированные решения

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

- [ ] Все реальные author photos имеют content-addressed immutable URL; fallback
  и 13-й сектор остаются статическими assets.
- [ ] Intro запускает ограниченную очередь author prefetch и не блокирует UI.
- [ ] Spin выдаёт только exact selected-round media и не раскрывает text/answer.
- [ ] Prefetch token валиден только для своего spin/round, переиспользуется
  admin resolve/next и отзывается следующей сменой контекста.
- [ ] Ошибка/abort/cache miss сохраняют прежний on-demand render.
- [ ] Benchmark записывает readiness и подтверждает отсутствие browser errors,
  spin regression и лишней загрузки невыбранных вопросов.
- [ ] Backend/frontend tests, root и `/chgka/` builds проходят.
- [ ] Точный объединённый smoke записан здесь и выведен при handoff.

## Smoke checklist

Будет зафиксирован после реализации и чистого benchmark.
