# Task 0048: public device-check demo

Branch: `task/demo-mode`, based on `main` (`7357d31`).
Status: implemented and locally verified; waiting for user smoke, 2026-11-14.

## Scope and decisions

- A public `/demo` entrypoint (`/chgka/demo` in production), no login, names,
  admission, session restoration, question packs or history writes.
- Load the demo separately from `App` so even the eager Socket.IO singleton is
  never imported. Existing host/player/history routes keep their semantics.
- Reuse `GameTable`, the real wheel timeline/easing, `useGameSound` and the
  shipped versioned image/audio assets. A local 15-second spin is representative
  of the production 10–20-second range; no simulated network/game server.
- Explicit buttons for spinning and built-in music (intro / musical break),
  shared volume and stop-all. No autoplay and no sound overlap. Allow retries
  when browser audio permission or loading fails. Stop on leaving/hidden tab.
- Responsive desktop/phone layout without scaling text. This page checks local
  rendering, audio and static asset delivery, not multiplayer latency or video
  calls. It does not guarantee smooth gameplay under every condition.
- No new dependencies, backend endpoints, production deployment or push. Local
  development/preview servers are temporary, not persistent registry entries.

## Remote verification

On 2026-11-14, a direct read-only `git ls-remote` against GitHub reported remote
`main` at `0ad784aca4244cf25d994503e3e7c0e8bda42bc1`. Local `main` is `7357d31`,
eight commits ahead. Previous changes were not pushed; no push is authorized
by the request to check this status.

## Implementation and verification

- `main.jsx` lazy-loads the demo separately; `entrypoint.js` retains exact-path
  matching, prefix/query/hash handling and existing login behavior.
- `DemoScreen`/`demo.js` own synthetic state and timers, not game rules. The real
  `GameTable` and `useGameSound` retain wheel easing, five full turns, timeline,
  looped audio and second-half fade. Music choices use `meeting.ogg` and
  `tea.ogg`; no originals or question/media files were changed.
- Shared sound hook adds optional start/end/error callbacks, explicit wheel
  retry and unmount cleanup. Stopping discards callbacks from pending audio
  attempts. Demo stops on visibility/pagehide and never resumes automatically.
- `npm test`: 31 test files passed.
- `npm run test:browser`: 40 Chromium tests passed, including 12 new demo/route
  regressions. Production builds for both bases run in isolated temporary
  directories; tests use shipped image/audio files and the real animation and
  media APIs, not a fake wheel. They assert no live App chunk, socket traffic,
  backend media requests, autoplay or token modifications. Normal live login
  routes are also checked with backend connections intercepted.
- Visual inspection: desktop 1366×768 and narrow 390×844 screenshots; no
  horizontal overflow, table/control layout usable at both widths.
- `git diff --check` passed. No backend changes/tests, Docker/VPS changes,
  permanent local server, push, main merge or deployment in this task.
- Human listening and actual phone/Safari/weak-network acceptance are still
  manual. This is not proof of multiplayer latency or real-device frame rates.

## Smoke

Используй обычный локальный frontend: [демо](http://localhost:5173/demo).
Если frontend не запущен, из его каталога выполни `npm run dev`; backend для
демо не нужен. После деплоя адрес будет `/chgka/demo` на адресе приложения.

1. Открой `/demo` в приватном окне: нет логина, стол виден, звук сам не играет.
2. Нажми «Крутить волчок»: вращение длится около 15 секунд, звук плавно затихает.
   Повтори запуск; проверь «Остановить всё» во время вращения.
3. Включи обе мелодии по очереди. Проверь громкость, включая 0, и остановку.
   Переключение между музыкой и волчком не должно накладывать звуки.
4. Во время воспроизведения перейди на другую вкладку, затем вернись: всё
   остановлено и не возобновляется само. Если браузер запретил звук, проверь
   появившуюся кнопку «Включить звук волчка».
5. Повтори вращение и музыку на телефоне. До деплоя можно открыть
   `http://<IP-ноутбука>:5173/demo` в той же Wi-Fi сети; проверь отсутствие
   горизонтальной прокрутки, плавность стрелки и звук.
6. В обычной тестовой игре проверь один запуск волчка и игровой звук: они
   работают как раньше. Открытие демо отдельно не меняет состав игроков или
   состояние игры.
