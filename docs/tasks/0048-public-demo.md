# Task 0048: public device-check demo

Branch: `task/demo-mode`, based on `main` (`7357d31`).
Status: merged into local `main` at the user's request, 2026-11-14.
Verified implementation: `80cafbc`. The merge only updates documentation;
no additional runtime changes, push or deployment were performed.

## Scope and decisions

- A public `/demo` entrypoint (`/chgka/demo` in production), no login, names,
  admission, session restoration, question packs or history writes.
- Load the demo separately from `App` so even the eager Socket.IO singleton is
  never imported. Existing host/player/history routes keep their semantics.
- Per user feedback, show only the table and a single spin/stop button. Remove
  the heading, explanatory captions, game link, volume and separate music controls.
- Latest user decision: reuse the ordinary finite `GameTable` animation and
  `wheelSpinTimeline`, including five full turns plus the final sector angle,
  deceleration and second-half audio fade. Random duration follows the game:
  5–10 seconds in development, 10–20 seconds in production. The button reads
  «Вращать» again when the spin ends; retain «Остановить» for early cancellation.
  Built-in wheel audio starts at fixed 50% gain. No automatic repetition.
  The ordinary game's server timeline and sound hook remain unchanged.
- No autoplay or overlap. Playback starts in the button click, with no separate
  permission button. An audio failure stops the demo and shows a short error;
  retry uses the same button. Stop on leaving/hidden tab or unmount.
- Responsive desktop/phone layout without scaling text. This page checks local
  rendering, audio and static asset delivery, not multiplayer latency or video
  calls. It does not guarantee smooth gameplay under every condition.
- No new dependencies, backend endpoints, production deployment or push. Local
  development/preview servers are temporary, not persistent registry entries.

## Remote verification

On 2026-11-14, a direct read-only `git ls-remote` against GitHub reported remote
`main` at `0ad784aca4244cf25d994503e3e7c0e8bda42bc1`. At that point local `main`
was `7357d31`, eight commits ahead. This check predates the demo merge; remote
state was not refreshed and no push was performed during merge.

## Implementation and verification

- `main.jsx` lazy-loads the demo separately; `entrypoint.js` retains exact-path
  matching, prefix/query/hash handling and existing login behavior.
- `DemoScreen`/`demo.js` own synthetic state and deadlines, not game rules.
  `GameTable` and `useGameSound` match pre-task `main` (`7357d31`) exactly: earlier demo-only changes
  were removed. No backend wire fields, originals or question media changed.
- Demo owns a single active HTMLAudio instance using `volchok.ogg`. Its fade
  uses the same `wheelSpinTimeline` curve and 50 ms update cadence as the live
  game; delayed metadata seeks using `wheelAudioOffsetSeconds` and the current
  fade level. Audio sources, callbacks and timers are released on stop. Stale
  callbacks/deadlines cannot stop a later spin. Natural completion and early
  stop both return the single button to «Вращать».
- Demo stops on visibility/pagehide and never resumes automatically.
- `npm test`: 31 test files passed.
- `npm run test:browser`: 45 Chromium tests passed, including 17 demo/route/wheel
  regressions. Production builds for both bases run in isolated temporary
  directories; tests use shipped image/audio files and the real animation and
  media APIs, not a fake wheel. They cover finite spins in both modes, real
  audio fade/completion/restart, delayed-download seek, failures/retry,
  stopping pending audio, stale rejections/deadlines, hidden-page stop, and
  the normal finite wheel/reconnect offset. They assert
  no live App chunk, socket traffic,
  backend media requests, autoplay or token modifications. Normal live login
  routes are also checked with backend connections intercepted.
- Production builds are executed in separate child processes with explicit
  production mode: starting a Vite dev server in the same process had leaked
  its development NODE_ENV into the earlier test builds. Assertions now check
  the different development/production spin durations too.
- Visual inspection: desktop 1366×768, phone 390×844 and landscape 667×375
  screenshots; table/button fit without scrolling in the normal state.
- `git diff --check` passed. No backend changes/tests, Docker/VPS changes,
  permanent local server, push or deployment in this task. The user requested
  merging the verified implementation into local `main`; only status documents
  changed at merge, so the feature checks were not repeated.
- Human listening and actual phone/Safari/weak-network checks remain manual;
  detailed device-specific results were not reported with the merge request.
  Automated checks are not proof of multiplayer latency or real-device frame rates.

## Smoke

Используй обычный локальный frontend: [демо](http://localhost:5173/demo).
Если он не запущен, из корня репозитория выполни
`docker compose up --build -d frontend`; backend для демо не нужен.
После деплоя адрес будет `/chgka/demo` на адресе приложения.

1. Открой `/demo` в приватном окне: только стол и «Вращать», без логина,
   подписей, настроек и ссылки на игру. Звук сам не играет.
2. Нажми «Вращать»: быстрый старт, затем замедление, музыка во второй половине
   плавно затихает. Через 5–10 секунд локально (10–20 в production) всё
   останавливается и снова доступна «Вращать». Повтори запуск: звук начинается
   с обычной громкости и не накладывается на предыдущий.
3. Проверь «Остановить» во время вращения. Отдельно запусти снова, перейди на
   другую вкладку и вернись: всё остановлено и не запускается само. Если
   возникла ошибка звука, повтори той же кнопкой.
4. На телефоне в той же Wi-Fi сети открой `http://<IP-ноутбука>:5173/demo`:
   стол и кнопка помещаются в портретной и альбомной ориентации, вращение
   плавное, звук играет и останавливается.
5. В обычной тестовой игре проверь одно вращение: оно по-прежнему заканчивается
   само, звук затихает. Открытие демо отдельно не меняет игроков или ход игры.
