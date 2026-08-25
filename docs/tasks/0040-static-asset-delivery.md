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

- [ ] Version helper и URL builder покрыты unit-тестами.
- [ ] Обычный и `/chgka/` builds содержат fingerprinted static URLs.
- [ ] Preview и production config задают immutable только безопасно
  версионированной статике; URL без `v` не получает долгий cache.
- [ ] Wheel preload переиспользует HTTP cache на reload и сохраняет прямой
  fallback, если Blob ещё не готов.
- [ ] Обе картинки стола пиксельно идентичны исходникам и меньше по размеру.
- [ ] Before/after benchmark показывает измеримое снижение HTTP/warm bytes без
  browser errors и без деградации spin metrics.
- [ ] Точный пользовательский smoke описан здесь и выведен при handoff.

## Smoke checklist

Будет зафиксирован после before/after benchmark и проверки точных ожидаемых
headers/метрик.
