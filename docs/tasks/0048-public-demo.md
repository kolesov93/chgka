# Task 0048: public device-check demo

Branch: `task/demo-mode`, based on `main` (`7357d31`).
Status: implemented and locally verified; waiting for user smoke, 2026-11-14.

## Scope and decisions

- A public `/demo` entrypoint (`/chgka/demo` in production), no login, names,
  admission, session restoration, question packs or history writes.
- Load the demo separately from `App` so even the eager Socket.IO singleton is
  never imported. Existing host/player/history routes keep their semantics.
- Per user feedback, show only the table and a single spin/stop button. Remove
  the heading, explanatory captions, game link, volume and separate music controls.
- Reuse `GameTable` and the shipped versioned image/audio assets. Demo rotation
  is deliberately indefinite: a linear WAAPI loop with one turn per 3 seconds,
  plus looped wheel music at fixed 50% gain without fade. Stop freezes the arrow
  in place and stops audio immediately; restarting continues from that angle.
  The ordinary game's finite server timeline, easing and sound are unchanged.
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
`main` at `0ad784aca4244cf25d994503e3e7c0e8bda42bc1`. Local `main` is `7357d31`,
eight commits ahead. Previous changes were not pushed; no push is authorized
by the request to check this status.

## Implementation and verification

- `main.jsx` lazy-loads the demo separately; `entrypoint.js` retains exact-path
  matching, prefix/query/hash handling and existing login behavior.
- `DemoScreen`/`demo.js` own synthetic state, not game rules. `GameTable` adds an
  opt-in continuous mode used only by demo; no backend wire fields changed.
  Demo owns a single active HTMLAudio instance using `volchok.ogg`; source and
  callbacks are released on stop. Stale callbacks cannot stop a later spin.
- The initial demo-only changes to `useGameSound` were removed: this hook now
  matches `main` exactly. No originals or question/media files were changed.
- Demo stops on visibility/pagehide and never resumes automatically.
- `npm test`: 31 test files passed.
- `npm run test:browser`: 43 Chromium tests passed, including 15 demo/route/wheel
  regressions. Production builds for both bases run in isolated temporary
  directories; tests use shipped image/audio files and the real animation and
  media APIs, not a fake wheel. They cover looping across the audio seam,
  frozen angle/restart, failures/retry, stopping pending audio, stale rejection,
  hidden-page stop, and the normal finite wheel/reconnect offset. They assert
  no live App chunk, socket traffic,
  backend media requests, autoplay or token modifications. Normal live login
  routes are also checked with backend connections intercepted.
- Visual inspection: desktop 1366×768, phone 390×844 and landscape 667×375
  screenshots; table/button fit without scrolling in the normal state.
- `git diff --check` passed. No backend changes/tests, Docker/VPS changes,
  permanent local server, push, main merge or deployment in this task.
- Human listening and actual phone/Safari/weak-network acceptance are still
  manual. This is not proof of multiplayer latency or real-device frame rates.

## Smoke

Используй обычный локальный frontend: [демо](http://localhost:5173/demo).
Если он не запущен, из корня репозитория выполни
`docker compose up --build -d frontend`; backend для демо не нужен.
После деплоя адрес будет `/chgka/demo` на адресе приложения.

1. Открой `/demo` в приватном окне: только стол и «Крутить волчок», без логина,
   подписей, настроек и ссылки на игру. Звук сам не играет.
2. Запусти волчок и подожди хотя бы 30 секунд: вращение и музыка продолжаются
   без затухания. Кнопка стала «Остановить»: нажми её — стрелка и звук сразу
   останавливаются. Повторный запуск работает без наложения звука.
3. Во время вращения перейди на другую вкладку и вернись: всё остановлено и
   не запускается само. Если возникла ошибка звука, повтори той же кнопкой.
4. На телефоне в той же Wi-Fi сети открой `http://<IP-ноутбука>:5173/demo`:
   стол и кнопка помещаются в портретной и альбомной ориентации, вращение
   плавное, звук играет и останавливается.
5. В обычной тестовой игре проверь одно вращение: оно по-прежнему заканчивается
   само, звук затихает. Открытие демо отдельно не меняет игроков или ход игры.
