# CHGKA: current state

Updated 2026-12-19. See `docs/tasks/` for decisions and verification history.

## Current work

- [0056](tasks/0056-host-intro-layout.md) on `codex/host-intro-layout`
  keeps the host script beside the intro controls and compact slide preview.
  Local checks passed. Host reading comfort remains to be confirmed in rehearsal.
  No public deployment.

- Task [0055](tasks/0055-rehearsal-improvements.md) adds host reading
  reminders, synchronized cues, a larger zoomable player image and an
  independent short/TV spin setting. The production default is now 34–42 s.
  Reading marks are local to the current host page. Review the manual
  checklist on a closed game before a release. No public deployment.

- On 2026-12-17, `main` incorporated tasks 0052 and 0053 together in `32fa593`
  and the demo-only deployment policy, documentation and tests from `befc9f5`.
  This integration leaves the deployed release and access policy unchanged.
- Task `0053-player-view-window` (`14bab6a`) adds a silent player mirror to the
  host toolbar. It reuses the ordinary player view without another socket,
  login or participant. Manual acceptance is pending.
- Task `0052-separate-media-volume` (`3ae8d55`) separates in-game sounds from
  question and answer media. Both levels survive reconnects. Fade and Stop
  affect both channels and preserve the slider settings. Manual acceptance
  is pending.
- Task `0051-discussion-sound-cues` (`04db01d`) passed manual acceptance and
  was merged on 2026-12-06. Discussion starts with `sig1` and team answers
  with `sig3`. The 10-second cue is unchanged.
- Task `0050-demo-only-deployment` deployed `1efc1f0` on 2026-11-14. The host
  policy allowed the demo and built-in assets, redirected the base path to
  the demo and returned uncached 404 responses for game logins, history,
  direct index.html, Socket.IO, question media, intro and author endpoints.
  The policy persists across container updates. See task 0050 for the
  recorded rollout checks and pending phone and audio checks.
- Task `0049-frontend-audit-fix` (`10da601`, branch `task/frontend-audit-fix`)
  is merged into local `main` at the user's request on 2026-11-14.
  The user's GitHub screenshot was reproduced: `npm audit` failed with 3 findings
  (1 moderate, 2 high). Vite is now 8.2.4, selector-parser 6.1.6, source-map-js
  1.2.2; related build dependencies were refreshed within supported ranges.
  Clean install and full audit now report 0 vulnerabilities. CI audit remains
  unchanged; no game logic, backend, packs or deployment configuration changed.
- Task 0049 checks used Node 24.22.3 (same major as CI): clean `npm ci`, 122
  frontend tests in 31 files, all 45 Chromium regressions, and root + `/chgka/`
  production builds passed. The merge adds only documentation updates; runtime
  code and dependencies match the verified revision. No push or deployment was
  performed during the merge; the user subsequently pushed and reported green
  CI. See task 0049 for the preserved
  smoke and Docker command that also renews the frontend dependency volume.
- Task `0048-public-demo` (`80cafbc`, branch `task/demo-mode`) is merged into
  local `main` at the user's request on 2026-11-14. Public `/demo` (`/chgka/demo` in
  production) reuses the real table, animation and sound assets without loading
  the live App/socket, reading saved sessions or accessing question packs.
  Per user feedback, the page now has only the table and one spin/stop button:
  finite game rotation with deceleration and audio fade, followed by another
  «Вращать» action. Durations match development (5–10s) and production (10–20s).
  No captions, music menu, volume control or game link. Early stop remains
  available; leaving/hiding the page stops playback. Failed
  audio can be retried with the same button. No backend/API/dependency changes.
  No runtime changes were introduced during merge; only the handoff/task status
  was updated. No push or deployment was performed.
- GitHub verification on 2026-11-14, before deployment:
  remote `main` was `1efc1f0ad84db10788fbcf77c0daa415e4c7e9b6`; the user
  reported green CI. No Git credentials, SSH configuration or remote settings
  were changed.
- Task 0048 checks: 31 frontend test files and 45 Chromium regressions passed,
  including isolated production builds/routes under `/` and `/chgka/`, no
  backend requests/App chunk/session changes on demo, real finite animation,
  audio fade/completion/restart, slow-download seek, blocked/failed audio retries,
  stale callbacks/timers, hidden-page stop, mobile layout and unchanged login
  routes. Production builds run in separate processes to avoid the Vite dev
  server's NODE_ENV affecting their mode. The live GameTable and sound hook
  match pre-task `main` (`7357d31`) exactly; no demo-specific animation mode remains.
  Inspected 1366×768, 390×844 and 667×375 screenshots. Backend
  is unchanged and its tests were not rerun for this frontend-only task. These
  checks cover `80cafbc`; the merge changes documentation only and does not
  require another feature smoke. The checklist is preserved in task 0048.
- Tasks `0046-review-fixes` (`08f06e4`) and `0047-host-question-console`
  (`6de3a42`) are merged into local `main`. On 2026-10-31 the user accepted
  the host console and requested merging the stacked branch. No new runtime
  changes were introduced during merge; the handoff/task statuses were updated.
- Task 0046: shared-media replacements
  preserve volume, login forms recover after disconnect/15-second timeout,
  password attempts have a bounded per-source cooldown, and history has
  50-session pages with stale-response guards. See task 0046 for the original
  verification record and focused smoke checklist; separate completion of its
  manual checklist was not explicitly recorded before the combined merge.
- Task 0047: the host question text occupies the left column; compact
  score/phase, actions and media occupy a 420px right console. The console sticks
  only when its full height fits. Participant administration is collapsed by
  default, pending counts remain visible, wheel controls appear only between
  questions, and the live log is inside recovery. Private preview selection
  is independent of the current broadcast. Backend, player layout and private
  packs are unchanged by this UI task.
- Combined local checks for tasks 0046–0047: 361 backend tests, 30 frontend
  test files, 28 Chromium regressions, root and `/chgka/` production builds.
  The actual host App's standard reading console fits 1366×768; expanded/tall
  states and narrower windows fall back to normal scrolling. See task 0047
  for verification details and the exact current smoke checklist.
- Local sample-pack validation and both Compose config checks also passed
  during task 0046. Browser regressions are included in CI; the latest reported
  frontend CI failure is the dependency audit tracked by task 0049.
- Selected-round prefetch, including answer media, is intentional. The user
  reaffirmed this on 2026-10-31: weak-network responsiveness takes precedence
  over preventing friends from inspecting prefetched bytes in DevTools. Do
  not repeatedly report that accepted trade-off as an unresolved defect.

## Implemented product

- Separate player, host and history entrypoints; grouped physical participants,
  group admission/kick/reconnect, captain and per-question respondent.
- Public isolated device-check demo is deployed under `/chgka/demo`; no
  authentication, questions or live-game connection. Full-game public access
  is temporarily disabled by host Nginx at the user's request.
- Intro with optional music, pack-backed authors, skip-to-game; normal, blitz
  and superblitz rounds; synchronized wheel and audio timeline after reconnect.
- Host-controlled media and author presentation, a silent player mirror,
  black box, separate sound and media levels, shared fade/stop, early-answer
  requests, earned minutes and credit repayment.
- Live Ops recovery, full meeting termination, optional host-only lead-ins,
  persistent personal-question marks with recipient balance, and host-recorded
  post-game best-player/question voting.
- SQLite records complete session/event history, exact question/part UUIDs,
  regular/debug mode, respondents and award results. Only the live snapshot's
  log projection is limited to 50 lines; durable event logs are not truncated.
- Local graphical Pack Studio accepts explicit source/output paths and supports
  reviewed image optimization without modifying the source. Real packs stay
  outside application Git and are updated independently of application releases.
- Tasks 0039–0045 cover repeatable CPU/network benchmarks, immutable versioned
  assets, responsive table images, optimized sample photos, prioritized media
  prefetch and reviewed compressed audio. Original built-in MP3 files remain
  in `assets/audio-originals/`; served audio is about 58% smaller.

## Deployment and release acceptance

- Last deployment: 2026-11-14, exact commit
  `1efc1f0ad84db10788fbcf77c0daa415e4c7e9b6`, release `1efc1f0ad84d`.
  Both containers were healthy; public demo/static delivery and blocked game/
  API routes, SQLite integrity and backup checks passed. This records that
  deployment's verification, not continuous monitoring of live VPS status.
- Pre-deploy backup: `backups/chgka-20261114T203246Z.sqlite3`; previous release
  `0ad784aca424` and its images were retained for rollback. The existing pack
  was not replaced: validation reports 13 sectors and no personal questions.
- Host policy bundle: `ops/demo-only-1efc1f0ad84d/deployment/`, from `810e07e`.
  Its `set-public-mode.sh full` explicitly reopens the game with operator sudo;
  do not run it without the user's request. Current host policy is demo-only.
  Manual demo smoke is pending. Full-game public acceptance and `v0.1.0` remain
  deferred until the user requests reopening; no tag was created.
- Production routes are `/chgka/play`, `/chgka/admin` and
  `/chgka/admin/history`. `/chgka/history` is not a history entrypoint.
- The real hostname, password, persistent pack and SQLite are external
  configuration and must not appear in public Git. Follow `deployment/README.md`
  for committed releases, backup, update, rollback and logs.
- The VPS is a release/deploy target only. All development and pre-release
  tests stay local or in CI. Tasks 0046–0049 do not deploy or change the VPS.

## Intentional limits and backlog

- Runtime state and all tokens are process-local; one backend worker only.
  A restart preserves SQLite history but does not recover the active game.
  Recovery persistence remains deferred until there is a practical need.
- Admin tokens have a fixed 12-hour default TTL, no sliding reconnect renewal,
  and one active token. A fresh password login replaces the previous admin
  session. Player reconnect tokens have no TTL and end with the meeting/runtime.
- Desktop is the primary experience. Root-path development connects to
  `localhost:8000`; production uses same-origin HTTPS/WSS under `/chgka/`.
- Remaining roadmap: integrated video calls, player-only mobile UI; decisive
  round after game-series semantics exist; runtime restart recovery deferred.
- No automatic CD or multi-worker/zero-downtime game migration. No lint/type
  gate. Browser benchmarks supplement, rather than replace, human audio/visual
  checks on real devices.

## Next continuation

1. Rehearse locally with a real player session to verify both volume controls
   and the silent player mirror. See tasks 0052 and 0053. Task 0050 also
   records the remaining manual demo checks.
2. Keep demo-only public access until explicitly asked to reopen the game.
   Full-game production acceptance and any `v0.1.0` tag remain deferred.
3. Choose further work from `ROADMAP.md`; no new feature blocks the practical
   release beyond the accepted fixes and release acceptance above.

Read `AGENTS.md`, this file, `ROADMAP.md` and the active task before resuming.
The maintained app is at the repository root, not `web_chgka/`. Removed legacy
code is preserved by `legacy-pyglet-final`. Old ignored runtime/dependency
directories are local artifacts and must not be committed.
