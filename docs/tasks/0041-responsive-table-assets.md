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
3. В performance report добавить фактически выбранный URL, natural/rendered
   width и DPR для admin/player/reconnected player.
4. Сравнить новый clean report с task 0040 по HTTP bytes и `table_ready`.

## Гейт определений

| Термин | Реализация/метрика | Источник |
|---|---|---|
| Подходящий ресурс | ближайший browser-selected кандидат для slot width × DPR, максимум `2000w` | HTML `srcset`/`sizes` contract + DOM `currentSrc` |
| Размер стола | `getBoundingClientRect().width`; intrinsic candidate — `naturalWidth` | benchmark DOM diagnostics |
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

- [ ] Оба состояния имеют валидные `800/1200/1600/2000` lossless WebP-кандидаты.
- [ ] `srcset` URL сохраняют content fingerprint из task 0040.
- [ ] Unit-тест покрывает candidate set, sizes и оба состояния стола.
- [ ] Benchmark фиксирует `currentSrc`, natural/rendered width и DPR.
- [ ] Clean before/after report показывает снижение bytes без browser errors и
      ухудшения spin metrics.
- [ ] Root и `/chgka/` builds, frontend/backend tests проходят.
- [ ] Точный объединённый smoke tasks 0040–0041 записан здесь и выведен при handoff.

## Smoke checklist

Будет зафиксирован после реализации и измерений.
