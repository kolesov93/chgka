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

- [ ] Временный output собран только через Pack Studio и сообщает `17/17`.
- [ ] В fixture изменились только рекомендованные image-файлы; manifest не попал.
- [ ] Все 17 output hashes совпадают с одобренным временным output.
- [ ] Pack сохраняет 13 sectors / 19 authored units / 9 media и проходит parser.
- [ ] Backend/frontend tests и root `/chgka/` builds проходят.
- [ ] Clean benchmark измеряет effect без browser errors и spin regression.
- [ ] Документация и единый stacked smoke обновлены.

## Smoke checklist

Будет зафиксирован после реализации и измерений.
