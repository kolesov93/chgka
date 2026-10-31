# Task 0047: host question console

Branch: `task/host-question-console`, stacked on `task/review-fixes` (`08f06e4`).
Status: accepted by the user and merged locally into `main`, 2026-10-31.
The merge also includes the underlying task 0046. No push or deployment.

## Accepted scope

- During QUESTION_READING, DISCUSSION, TEAM_ANSWER and POST_ROUND, reserve the
  left column for question text, author/title, lead-ins, answer and sources.
  Move the compact graphical scoreboard and media console into a narrower
  (about 400–440px) right column with phase controls, timer and sound controls.
- Keep inline thumbnails: selecting one selects a private sidebar preview,
  never implicitly publishes. Allow opening images at a larger size.
- Pin the entire right column only when it fits the available viewport height.
  If taller (including expanded recovery) or on a narrow viewport, use normal
  page scrolling, without clipping or another sidebar scrollbar.
- Show wheel controls only between rounds/during spin, not while playing a
  question. Hide the live log inside the existing recovery disclosure.
- Participant administration is collapsed by default, with pending-admission
  count visible while collapsed. Respondent buttons remain outside it in the
  primary phase controls. Keep personal questions above recovery.
- Distinguish selected preview from currently published media. Choosing the
  next preview must not unmount the host's current synchronized AV player or
  interrupt its end notifications. Preserve volume/fade, phase continuity,
  author/black-box rules and answer-media confirmation.
- Frontend-only work. Do not change game rules, backend contracts, prefetch,
  login/history, player layout, private packs or production/VPS.

## Implementation

- `HostQuestionLayout` uses a 420px desktop sidebar and measures its actual
  height with `ResizeObserver`. It sticks between 16px viewport margins only
  when it fits; below 1024px the layout stacks. Text is never scaled. The
  standard reading console with author preview, captain, two earned minutes,
  six participants and two pending participants measures 725px in Chromium,
  fitting a 1366×768 viewport after scrolling. Expanded/complex consoles may
  be taller and deliberately return to ordinary page flow.
- `HostQuestionStatus` combines a 104px graphical score with phase, sector,
  blitz part, respondent and compact team-resource badges. The player score
  remains unchanged.
- `AdminControls` accepts status/media slots, hides inactive wheel controls and
  collapses participant administration. Strategy-request dialogs use a portal
  so sticky positioning does not constrain their viewport overlay. Live logs
  render only inside expanded recovery; recording is unchanged.
- `AdminQuestionPanel` now renders text only. Shared `useAdminQuestionMedia`
  and `AdminMediaPanel` distinguish private selection from current publication.
  The synchronized AV element survives selection and question-phase changes;
  stale media resolves/next acknowledgements are rejected after scope changes.
  A fresh private-question snapshot also renews image/selected-AV resolutions
  when recovery reopens the same scope with revoked tokens; publication waits
  for the refreshed token rather than offering stale cached media.
  Inline thumbnails remain private. Images can be enlarged in an app-owned
  dialog with Escape/close and focus restoration. A second private AV player
  is suppressed during an AV broadcast/black-box presentation to avoid overlap.
- No backend, API, prefetch, dependency, private-pack or deployment changes.

## Verification

- Backend: `PYTHONDONTWRITEBYTECODE=1 python3 -W error -m pytest -q -p no:cacheprovider`
  — 361 passed (regression check; backend unchanged).
- Frontend `npm test` — 30 test files passed.
- `npm run test:browser` — 28 Chromium tests passed, including 18 new host
  layout/media regressions. Tests use controlled sockets/synthetic content,
  never the live local game. Coverage includes actual App composition,
  sticky/tall/narrow layouts, scope/ack races, same-question recovery, independent audio/video preview,
  volume/end reporting, answer confirmation, author/sector-13/black-box UI.
- Production builds for `/` and `/chgka/` passed. In the temporary worktree,
  `--configLoader runner` avoids a Vite cache write through the dependency
  symlink. `git diff --check` passed.
- Inspected Chromium screenshots at 1366×768, including the entire pinned
  console after scrolling, and the bottom of expanded recovery. Automated
  viewport checks additionally cover 1440×900, 960×720 and max-width at 1920px.
- Actual audible playback/fade and live two-client acceptance are manual.
  The user accepted the result and requested the merge on 2026-10-31.
  Remote CI is not yet verified; no push or deployment was performed.

## Smoke

Ведущий и игрок — в двух отдельных браузерных сессиях; у ведущего обычный размер
окна ноутбука. Для аудио/видео нужен вопрос с соответствующим медиа.

1. Открой длинный вопрос. Текст слева, табло, действия и медиа справа; управления
   волчком во время вопроса нет. Прокрути вниз: помещающийся пульт остаётся виден.
2. Раскрой «Восстановление игры»: лог внутри, нижние кнопки доступны обычной
   прокруткой. Сверни обратно. Уменьши высоту/ширину окна: ничего не обрезается.
3. Выбери миниатюру в тексте: меняется только приватное превью справа. Увеличь
   картинку, закрой её через Escape. Проверь «Показать игрокам» и «Скрыть»,
   а также показ предвыбранного автора.
4. На чтении выбери медиа из ответа: ранняя публикация требует встроенного
   подтверждения. В разборе ответа оно показывается без этого подтверждения.
5. Запусти общее аудио/видео, затем выбери другое превью: текущий звук/ролик не
   прерывается. Проверь паузу, окончание, громкость и затухание. Для чёрного ящика
   проверь запуск/остановку музыки и обратный отсчёт в правой колонке.
6. При новом подключении счётчик ожидания виден у свёрнутых «Игроков». Раскрой
   список и допусти игрока. После «Ответ команды» кнопки выбора отвечающего
   доступны отдельно от свёрнутого списка; выбор и начисление очка работают.
7. Перейди к следующей части блица: старое превью/подтверждение сброшено,
   номер части обновился. Заверши раунд: управление волчком снова появилось.
