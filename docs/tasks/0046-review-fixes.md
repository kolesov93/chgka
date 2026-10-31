# Task 0046: review follow-up fixes

Branch: `task/review-fixes`.
Status: locally verified and merged into `main` with task 0047 at the user's
request (2026-10-31). Separate completion of this task's manual checklist was
not explicitly recorded; keep it for release acceptance. No push or deployment.

## Context and scope

The user accepted four findings from the fresh review of `0ad784a`: preserve
shared-media volume across source changes; recover login forms after lost
responses; add simple admin-login throttling; make older history sessions
reachable beyond the initial 50. This task also replaces the accumulated stale
handoff in `CURRENT_STATE.md` with a current concise checkpoint.

The user explicitly reaffirmed the selected-round prefetch trade-off: this is
a friendly game, and downloading selected question/answer media in advance is
intentional for weak networks. A player can inspect those bytes before the
host shows them. Keep this behavior and record the accepted trust boundary;
do not add encryption or restrict this prefetch as part of this task.

## Decisions

- Apply the host volume to every newly mounted shared audio/video element,
  including zero volume; preserve playback and timeline behavior.
- Release pending player/host login forms on disconnect and bounded timeout.
  Do not automatically retry a potentially accepted join and create duplicate
  participant groups. Retain the existing token-based reconnect flow.
- Limit failed password attempts in memory with a bounded cooldown scoped to
  the source (with a connection fallback), without a global host lockout or
  external service. Ordinary valid-token restore stays independent.
- Add bounded history pagination to the existing filtered list. SQLite keeps
  all events and aggregate question history unchanged.
- Development and validation stay local. No deployment, push, or main merge
  until the normal acceptance workflow.

## Implementation

- A ref callback applies the current volume before each new HTML audio/video
  element can play. Source/type changes preserve zero as well as partial volume.
- Player and both host login entrypoints share a bounded request lifecycle:
  success/failure/disconnect/connection error or 15 seconds without a response
  releases the form. Offline attempts are not queued and accepted joins are
  not automatically replayed. Existing token restore is unchanged.
- Five wrong passwords within 60 seconds trigger a fixed 60-second cooldown.
  It is scoped to the direct development IP or the trusted production proxy
  IP, with SID fallback if unavailable; there is no global host lockout.
  Records are capped at 4096 and expire in memory. Existing token restores
  and authorized actions are unaffected. One NAT shares one limit; no new
  service, dependency or environment variable was introduced. Container Nginx
  now overwrites a dedicated header from the host proxy's existing X-Real-IP;
  preserve the loopback/internal deployment boundary (see deployment runbook).
- History lists 50 sessions per page inside the existing mode filter. Page
  counts, back/next controls and server-side last-page clamping expose older
  games. Request generations ignore stale list/detail responses. Full logs
  and aggregated question history remain complete and independent of pages.
- Updated architecture, deployment notes and agent instructions. Replaced
  stale cumulative CURRENT_STATE with a dated handoff that distinguishes
  historical deployment checks from current unverified production status.

## Verification

On the combined branch, locally on 2026-10-31:

- `backend/`: `PYTHONDONTWRITEBYTECODE=1 python3 -W error -m pytest -q -p no:cacheprovider`
  — **361 passed**, including cooldown/source isolation, expiry, 1000 concurrent
  password attempts (only five comparisons), token restore during cooldown,
  filtered pagination, equal timestamps and full event logs beyond 50 lines.
- `backend/`: `python3 -m validate_pack ../fixtures/sample_questions` — VALID,
  13 sectors, 19 authors, three personal questions and nine media files.
- `frontend/`: `npm test` — **30 test files passed**.
- `frontend/`: `npm run test:browser` — **10 passed** in headless Chromium:
  new audio/video elements at volume 0/0.23 before play; login loss, disconnect,
  offline/no replay and cooldown messaging; 51st session, full detail, filter
  reset, stale replies and last-page reclassification. Real React components
  and DOM media elements; controlled Socket.IO, not a live backend/browser
  end-to-end game. Added this suite to GitHub CI.
- `frontend/`: `npm run build` and `VITE_BASE_PATH=/chgka/ npm run build` passed.
- Development and production `docker compose ... config --quiet` passed using
  nonsecret test values and `/dev/null` env. The unchanged Compose files were
  validated from the main checkout because Snap Docker cannot see `/tmp`
  worktrees. No containers or VPS operations were used for these checks.
- `git diff --check` passed. Remote CI and this task's manual acceptance are
  not explicitly verified in the conversation. The stacked implementation was
  subsequently merged with task 0047 at the user's request; no push or deployment.

## Focused smoke (local, test game)

1. Из корня репозитория: `docker compose up --build -d`. В отдельных профилях
   браузера открой `/admin` и `/play` на `http://localhost:5173`, пока оставаясь
   на формах входа. Выполни `docker compose stop backend`, дождись отключения
   и попробуй войти на обеих формах: есть понятная ошибка, кнопки не зависают.
   Затем `docker compose start backend`, дождись подключения и повтори вход
   вручную — он работает. Перезапуск делаем до игры: live-состояние теряется.
2. Допусти игрока, начни тестовую игру. Установи громкость около 25%. Через
   «Восстановление игры» открой сектор 03 и покажи/проиграй аудио; затем сектор
   06 с видео и сектор 08 с видео из ответа (после раскрытия ответа). Проверь
   звук у ведущего и игрока. Повтори смену при громкости 0: нет краткого звука;
   после увеличения громкости звук возвращается. Если браузер просит разрешить
   воспроизведение, используй штатную кнопку. Точные замены audio→audio и
   video→video без размонтирования панели отдельно покрыты браузерными тестами.
3. В том же профиле ведущего открой `http://localhost:5173/admin/history`:
   работают фильтры обычных/тестовых/всех игр и открытие журнала. Если записей
   больше 50 — проверь «Далее» и «Назад»; специально создавать 51 игру не нужно,
   этот сценарий и гонки ответов уже проверяются автоматически.

Лимит паролей, 15-секундный таймаут и запоздалые ответы проверяются тестами:
вручную ждать паузу, перехватывать пакеты или повторять эти сценарии не нужно.
