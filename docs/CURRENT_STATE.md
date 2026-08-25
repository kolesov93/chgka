# CHGKA Web Current State

- Snapshot date: 2026-08-26
- Latest completed task: `docs/tasks/0038-pack-studio.md`.
- Current branch: `task/audio-compression`, stacked on `task/performance-hardening`,
  which is stacked on
  `task/media-prefetch`, `task/optimize-sample-pack-media`, `task/responsive-table-assets`,
  `task/static-asset-delivery` and the still-unmerged `task/performance-baseline`
  from local `main` after Pack Studio closure.
- Status: the first practical-release milestone, its UX/layout follow-ups,
  question lead-ins and the separate local Pack Studio are implemented,
  verified, accepted and merged into `main`. Task 0039 is implementing a local
  repeatable weak-network/weak-client performance baseline without changing
  production behavior. Task 0040 uses that baseline to optimize versioned
  built-in static delivery. Task 0041 then serves responsive table variants;
  task 0042 applies the already reviewed Pack Studio recommendations to the
  repository fixture. Task 0043 adds bounded author prefetch during intro and
  exact selected-round prefetch during spin. Task 0044 runs the benchmark on
  exact production images, enables text gzip, prioritizes the next-screen
  table, adds long-state/AV audits and gives Pack Studio a warning-only output
  budget. One combined 0039–0044 smoke is ready for user acceptance before the
  stacked merges. Task 0045 then applies the user's per-track A/B decisions to
  the built-in audio while preserving the former MP3 files outside public
  assets.
  The decisive-round task is deferred because the product does not yet model a
  series of games.

## Repository checkpoint

- Task 0045 preserves all 16 former public MP3 files under
  `assets/audio-originals/` and serves only the reviewed encodings: MP3 96
  Kbit/s for `sig1`–`sig3`, stereo Ogg Opus 64 Kbit/s VBR for the remaining 13
  tracks. Public audio falls from `9 803 417` to `4 122 033` bytes (`−57.95%`).
  A centralized tested path catalog prevents codec drift; intro and black-box
  countdowns follow the new measured durations. A smoke-found reconnect bug is
  fixed with a server-authoritative wheel start/snapshot timeline: both arrow
  and looped audio seek to elapsed time, including the intrinsic second-half
  fade. All selected files decode cleanly; 326 backend tests, 29 frontend
  test-files, both Vite builds, pack validation and versioned MIME/cache checks
  pass. Exact Docker verification remains in the user smoke because local Snap
  blocks Docker before Compose; VPS was not used. Exact acceptance steps are in
  task 0045.

- Task 0044 builds the exact production containers for every benchmark sample
  and records protocol, encoding, cache, Range and body-transfer facts. Text
  gzip reduces the representative weak-network HTTP total from `4.15` to
  `3.69 MiB`, while JS/CSS transfer falls from about `605/75` to `180/14 KiB`.
  After intro slide 00, responsive table prefetch runs before author photos;
  a five-second intro pause reduces the remaining table transition from about
  `8.8` to `4.1 s` at 1 Mbit/s without blocking immediate skip. A worst-state
  audit (`6:5`, 11 used sectors, 50 live-log rows) stays bounded at `4447 B`;
  the final CPU×4/1-Mbit/s pass has player p95 receive→two-paints `31.7 ms`
  and host p95 `80.4 ms`. Exact sector-03 MP3 and sector-06 MP4 journeys are
  ready by spin end, reuse Range cache with zero repeated body bytes, and reach
  `playing` in `164/154 ms` on that profile. No additional runtime cache or
  state abstraction is justified. Pack Studio now continuously displays the
  selected output's bytes, largest file and 1-Mbit/s estimate, warning above
  1 MiB per asset or 10 MiB total without blocking a reviewed original. Clean
  verification passes 324 backend tests, 27 frontend test-files, pack
  validation, both builds and the combined production audit without browser
  errors. VPS was not touched; exact acceptance steps are in task 0044.

- Task 0043 gives all real author photos stable SHA-256 URLs with immutable
  browser caching. Their concurrency-two queue starts only after the intro
  boundary image is ready and is cancelled by intro exit or urgent round work.
  Spin now sends active clients tokens only for the selected round's media;
  tokens remain bound to its `spin_id`/round and are reused by normal admin
  render and share. The clean `3×4` benchmark completed `12/12` samples without
  browser errors: all three selected sector-02 images were ready before spin end
  in every profile, with only `284 848` transferred bytes across prefetch and
  cached render. On 1 Mbit/s immediate intro skip author traffic stops after
  one `143 762`-byte file. Weak/combined question readiness improves by
  `9.89%`/`8.88%` against task 0042, while table/start and ≈60 FPS spin remain
  stable. All 323 backend tests, 26 frontend test-files, pack validation, root
  and `/chgka/` builds and production Nginx config pass locally. VPS was not
  touched; exact combined acceptance smoke is in task 0043.

- Task 0042 replaces the 12 sample-pack author JPEGs with the exact `compact`
  candidates already reviewed by the user in Pack Studio. All five question
  images select `lossless` and remain byte-identical. The 17 parsed images fall
  from `28 512 884` to `3 368 079` bytes (`−88.2%`); paths, extensions,
  Markdown, question IDs, audio/video and pack structure are unchanged, and no
  Studio manifest is copied. The clean `3×4` benchmark completed `12/12`
  samples without browser errors: against task 0041, HTTP body traffic falls
  from `5.24` to `3.55 MiB` (`32.15%`) and weak/combined question readiness
  from `25.83/25.89` to `11.70/11.72 s` (`54.70/54.71%`). Table readiness,
  zero-byte warm reload and ≈60 FPS spin remain stable. Against the original
  task-0039 baseline, total HTTP falls `53.39–57.10%` and weak/combined table
  readiness remains about `54%` faster. Pack Studio build, exact output hashes,
  contact-sheet decode, production parser, all 320 backend and 25 frontend
  test-files and both builds pass locally. VPS was not touched.

- Task 0041 adds lossless `800/1200/1600` px candidates for both table states
  while retaining the task-0040 `2000px` files as high-density fallback.
  Browser-native `srcset`/`sizes` chooses the resource; the benchmark records
  the actual `currentSrc`, source width, rendered width and DPR. The clean
  `3×4` run completed `12/12` samples without browser errors and selected
  `800w` for every DPR 1 client. Against task 0040, HTTP body traffic falls
  from `6.57` to `5.24 MiB` (`20.31%`), weak-network table readiness from
  `14.70` to `8.63 s` (`41.30%`), and combined from `14.69` to `8.89 s`
  (`39.49%`). Against the original task-0039 baseline, the weak/combined table
  improvement is `54.89%`/`53.83%`. A separate DPR 2 Chromium run selected
  `1600w` and covered both slots. Spin remains about 60 FPS, question readiness
  remains pack-media-bound, root and `/chgka/` builds plus all 320 backend and
  25 frontend test-files pass. Visual acceptance of both table states remains
  in the combined user smoke; question-pack media is untouched.

- Task 0040 automatically fingerprints built-in image/sound URLs from their
  content, applies long immutable caching only to versioned public resources
  and Vite-hashed build assets, and leaves HTML/unversioned resources
  revalidatable. Both table images are pixel-identical lossless WebP at about
  `1.04 MB` instead of `1.60 MB`; question-pack media is untouched. The wheel
  audio uses a normal cacheable fetch plus a page-local Blob URL, with direct
  playback fallback, because Chromium otherwise repeated the complete 692 KB
  Range transfer on reload. The clean implementation run completed `12/12`
  samples without browser errors: HTTP body traffic falls from `8.28` to `6.57`
  MiB in the unconstrained profile (`20.66%`), median warm transfer from about
  `695 KB` to `0`, and 1 Mbit/s table readiness from `19.13` to `14.70` seconds
  (`23.15%`). Question readiness remains about `25.82` seconds because the
  unchanged sample sector is dominated by its 1.91 MB pack author photo. Spin
  remains about 60 FPS. Preview headers, a locally built production Nginx image
  including `nginx -t`, comparison report and exact checks pass; VPS was not
  touched. Details and acceptance smoke are in task 0040.

- Task 0039 adds a Playwright/CDP benchmark around a real production build,
  temporary backend/Vite preview and independent host/player Socket.IO
  sessions. Its deterministic journey covers login, join, start, intro skip,
  wheel animation, fully loaded question images and reconnect. Four profiles
  separate baseline, CPU ×4, 1 Mbit/s with 180 ms RTT and their combination;
  reports retain raw samples, medians, timings, observed encoded HTTP body
  bytes, WebSocket frames, largest resources, cache reuse, long tasks and rAF
  frame gaps. Results are local ignored JSON rather than a hardware-sensitive
  CI gate, and a separate command compares matching profiles between two
  revisions. The final committed-code run completed three samples for each
  profile (`12/12`, no browser errors): baseline/combined spin medians are
  `59.01`/`59.99` FPS, while 1 Mbit/s increases full table readiness to about
  `19.1` seconds and the sector-02 question with three images to about `25.8`
  seconds. The journey observes roughly `8.28` MiB HTTP body traffic versus
  `35.8` KiB incoming WebSocket frames; table, repeated wheel audio and
  tokenized question media dominate. All 320 backend tests, 22 frontend
  test-files, npm audit, both production builds, report comparison and
  structural smoke pass. Exact acceptance steps are in task 0039.

- Task 0038 implementation commit `fe87be3` and merge commit `be97299` add the
  root `pack-studio` launcher and loopback-only graphical
  optimizer under `backend/pack_studio/`. Both source and output are explicit,
  non-overlapping paths; source is never mutated, foreign nonempty output is
  refused, and resumable decisions are bound to source-image SHA-256 without
  exposing the absolute source path in the generated marker. The UI discovers
  only parsed author/question images, preserves filenames/extensions, offers
  original/lossless/careful/compact variants, role-aware recommendations,
  side-by-side/shutter/A-B/diff inspection, synchronized zoom and fullscreen
  fallback, and atomically rebuilds an output that passes the production pack
  parser. Pillow is a tools/CI dependency only. Verification passes 320 backend
  tests with warnings as errors, 21 frontend test-files, root and `/chgka/`
  builds, sample validation, JS/launcher syntax and `git diff --check`. A real
  local browser pass covered discovery, filtering, comparison, decision,
  reload/resume and a complete validated build; the exact acceptance smoke is
  in `docs/tasks/0038-pack-studio.md`; the user completed that smoke before the
  merge. Local installation is documented through an ignored root `.venv`, not
  through the system Python environment.

- Tasks 0033–0035 implement full meeting termination, pack-backed personal
  questions and host-recorded post-game award voting. Source commits are
  `ebac281`, `4f841a6` and `3e300dc`; integration commit `23422db` also fixes a
  stale offline player token after a missed `session_ended` and corrects
  structured reset events to report their actual `PRE_ROUND` target. UX
  follow-up `30d4613` moves the private host ballot into the central final
  screen, removes the explanatory video-call copy, and replaces repeated
  per-question participant buttons with one persistent collapsed balance/recipient
  selector plus a scrollable question list. Personal-question mark/unmark is
  now available throughout the active meeting rather than only during spin.
  Layout follow-up `3c76d68` places that panel immediately above Live Ops and
  moves the in-game regular/debug correction inside the recovery panel while
  preserving the normal waiting-room choice.
  Local verification passes 309 backend tests with warnings as errors, 81 frontend tests, sample-pack
  validation, root and `/chgka/` production builds and `git diff --check`.
  Native Compose validation remains blocked only by the known local Snap
  `snap-confine` capability defect; Compose files were not changed. A focused
  in-app browser pass covered six physical participants, assignment
  during `INTRO`, centered host voting, the player-only candidate view and clean
  browser consoles. The user accepted the integrated result and authorized its
  merge into `main`; the full reproducible smoke remains documented in task 0036.

- Task 0037 implementation commit `359c45f` adds optional `# Подводка` Markdown
  before `# Вопрос`, including independent parent/part lead-ins for blitz and
  superblitz. The content remains admin-only, appears as a separate card only
  in `QUESTION_READING`, uses the existing sanitizer and managed-media flow,
  and leaves old packs compatible. The sample pack demonstrates normal and
  parent/part blitz variants. Verification passes 309 backend tests, 81
  frontend tests, root and `/chgka/` builds, sample-pack validation and clean
  browser checks for host/player visibility, phase hiding and reconnect. It was
  merged into `task/practical-release` as `2a6ea37` after focused acceptance.

- Task 0032 implementation commit is `803d1d8`, task merge is `e549922`, and remote-integration merge is `beaf31f`. It corrects the new-release runbook to require a committed `main` revision with green GitHub CI and to run `git switch main` before pulling and archiving. The stale branch-specific wording is gone; this is documentation-only and requires no browser smoke.

- Task 0031 rewritten planning commit is `ed07bb2`, documentation follow-up is `6670e3d`, and closure commit is `e5e6d5c`. A guarded force-with-lease replaced GitHub `main` from `ee67137` with verified redacted tip `def103e`; a read-only remote check confirmed that tip and the unchanged tag. The task replaces the private deployment hostname with the reserved `example.com` placeholder throughout the rewritten lineage and makes current documentation explicit that the real origin is external configuration. All affected documentation SHA references resolve to the rewritten commits. The legacy tag remains at tag object `ce8130a` and peeled commit `970ebc9`. Verification: exhaustive history/message scan, 265 backend tests with warnings as errors, 72 frontend tests, root and `/chgka/` builds, zero npm vulnerabilities, and Compose validation all pass locally. GitHub exposes no pull-request refs, but its API still resolves the unreachable pre-redaction commit objects by known SHA; deleting Actions runs was intentionally not attempted because it is destructive and cannot guarantee cache removal. Manual browser smoke is not required.

- Task 0030 planning commit is `eba6089`, implementation commit is `28cb33c`, closure commit is `8bad914`, and merge commit into `main` is `59ef4e4`. It fixes the red main-branch backend CI caused by Python 3.14 reporting unclosed SQLite backup connections. Production and test-helper connections now close explicitly, and a regression test verifies all three connections opened by `create_backup()` are closed before return. Local verification passes all 265 tests with warnings as errors. A one-off Python 3.14 reproduction also passed before the environment boundary was clarified; all future development and tests stay local or in CI, while the VPS is reserved for releases and deployments. Production remains stopped.

- Task 0029 implementation commit is `c16c467`, closure commit is `fa753ef`, merge into `web` is `a301552`, and replacement merge into `main` is `f08f4ea`. The repository root now contains the web application; CI, documentation and release archives use root paths. The legacy Pyglet/VLC tree remains reachable through annotated tag `legacy-pyglet-final` at `970ebc9`.
- Untracked legacy data was moved without deletion to `/home/kolesov93/Programming/chgka2-legacy-local-files-20260813/`. A checksum-verified copy of the Docker-owned local SQLite is stored there as `web-runtime-data`; its original remains under the active workspace mount until the user removes it with `sudo` after this task.
- Task 0029 verification passes: 264 backend tests with warnings-as-errors, sample-pack validation, 72 frontend tests, root and `/chgka/` builds, npm audit with zero vulnerabilities, YAML parsing, real development/production Compose validation on the VPS, tracked-tree assertions and release-archive assertions. `nanoid` was compatibly updated from `3.3.17` to `3.3.18` in the lockfile after a new advisory appeared.

- Task 0028 planning commit is `bfb1260`, production stack commit is `89ec499`, VPS-discovered edge-network fix is `6662be5`, closure commit is `8ba582a`, and merge commit into `web` is `5afacdd`.
- Docker Engine/Compose are installed on the VPS. The stopped release directory retains its pre-redaction name `3c09e41d3df3`; this is external filesystem state, not a current Git commit identifier. The user intentionally stopped and removed the CHGKA containers; do not start them merely to verify repository-only work. When running, only `127.0.0.1:18080` is published and backend has no host port.
- Public HTTPS routes, WSS `101`, exact CORS, wrong-origin rejection, static assets, SPA entrypoints, container hardening, sample-pack validation, SQLite persistence/backup, daily cron backup and unchanged legacy-route status codes are verified.
- The installed deployment uses the repository sample pack. Replace it only through the documented validator/deploy flow. Task 0029 changes repository layout only and must not start or redeploy the intentionally stopped production release.

- Task 0027 starts from synchronized `web` commit `a085633` on `codex/configurable-base-path`; planning commit is `30e6aad`, implementation commit is `cc45211`.
- Task 0027 closure commit is `3cbec46`; merge commit into `web` is `2a516b2`.
- Vite base is now the single frontend deployment prefix. Root development behavior is unchanged, while a `VITE_BASE_PATH=/chgka/` production build uses prefixed player/admin/history, static assets, media/intro URLs and Socket.IO transport path.
- Vite preview provides a local prefix-stripping HTTP/WebSocket proxy to the unchanged backend, and development Compose allows its exact `http://localhost:4173` origin. Task 0027 intentionally left Nginx/TLS/VPS work to the now-active deployment task 0028.
- Local verification passes: clean npm install/audit, all 17 frontend test-files, root and `/chgka/` builds, 260 warnings-as-errors backend tests, prefixed HTTP/static/proxy/Engine.IO checks and `git diff --check`. Native Compose validation remains blocked by the known local Snap `snap-confine` capability defect and is covered by merged-branch CI.
- Focused seven-step root/`/chgka/` browser smoke passed on 2026-08-13.

- Before task 0027, `web` and `origin/web` were synchronized at `a085633`.
- Task 0023 starts from `8dd4aa2` on `task/earned-minutes-credit`.
- Accepted product choices: captain-driven strategic actions with host fallbacks; captain early-answer window of 5 seconds versus the full base minute for the host; sequential spending of multiple earned minutes; exact `X:5` single-use credit; voluntary future repayment forced at `5:5`; television-style blitz/superblitz restrictions.
- The captain is one physical participant selected by the host. A shared player login necessarily shares captain controls with the whole participant group on that browser.
- The accepted state transitions, timer segmentation, race/reconnect/Live Ops handling, typed journal events and verification summary are recorded in `docs/tasks/0023-earned-minutes-credit.md`.
- Task 0023 implementation commit: `4034ef4` (`Implement earned minutes and credit mechanics`).
- Smoke-feedback follow-up commit: `079339d` (`Refine captain requests and player layout`).
- Repayment-request follow-up commit: `b8591e6` (`Route repayment requests through host`).
- Task 0023 closure commit: `5d86869` (`Close earned minutes and credit task`).
- Task 0023 merge commit: `0e36d43` (`Merge earned minutes and credit task`).
- The implementation adds public captain/team/credit state, generation-guarded base/earned/credit timer segments, host/captain Socket.IO actions, normal and blitz/superblitz repayment rules, roster/player/Live Ops controls, reconnect-aware countdowns, and question-context journal events.
- Smoke feedback changed the interaction point without changing the game resources: early answer is available during reading and through the asymmetric base window; captain early/credit/repayment actions are reconnect-safe requests resolved by a host modal; earned/credit minutes start from `TEAM_ANSWER`, so the host timer is directional rather than an eligibility gate. The desktop player stage now uses a height-constrained table plus right information rail, with a one-column mobile fallback.
- A captain's voluntary repayment request no longer opens a browser confirm. It is stored in the public credit lifecycle, blocks normal round-end/spin progress until the reconnect-safe host modal accepts or rejects it, and is normalized away by relevant Live Ops recovery actions.
- Local verification passes: 234 backend tests with warnings treated as errors, all 13 frontend tests, the production build, sample-pack validation, and native Compose configuration validation.
- Browser acceptance: the complete 13-step host/two-player smoke passed on 2026-08-13, including the repayment-request follow-up.
- Roadmap item 23 records a separate mini-task for a host button that skips the remaining intro author photos and goes directly to `PRE_ROUND`.
- Task 0024 starts from `a1a185a` on `task/skip-intro`. It adds one confirmed host-only skip action in the stable intro panel, backed by an atomic expected-slide transition; exact scope and smoke are in `docs/tasks/0024-skip-intro.md`.
- Task 0024 planning commit: `b244f87` (`Plan skip intro task`).
- Task 0024 implementation commit: `fa5f501` (`Add host intro skip action`).
- The implementation adds `admin_skip_intro`, a synchronous expected-slide transition, `intro_skipped` journal event, immediate synchronized sound stop, and a reserved secondary `Перейти к игре` slot on slides `00`–`12`; the duplicate action is hidden on slide `13`.
- Local in-app browser verification confirms the button layout, cancel path and synchronized accepted transition for both host and player from slide `00`.
- Local verification passes: `npm ci`, 251 backend tests with warnings treated as errors, all 13 frontend tests, the production build, sample-pack validation, native Compose configuration validation and `git diff --check`.
- Browser acceptance: the exact five-step skip-intro smoke passed on 2026-08-13.
- Task 0024 closure commit: `82dacc6` (`Close skip intro task`).
- Task 0024 merge commit: `152e53d` (`Merge skip intro task`).
- Task 0024 merge handoff commit: `96cdb9c` (`Record skip intro merge handoff`).
- The unmerged `task/host-end-game` prototype was discarded at the user's request: existing Live Ops `Сбросить до интро` already solves the immediate new-game need and remains unchanged.
- Roadmap item 24 records a separate future `Завершить встречу` flow that must invalidate every host/player session and return all clients to their route-specific login forms.
- Task 0025 starts from `3245804` on `task/author-media-presentation`. It reuses the managed-media panel/presentation for an independently validated author token, with private preselection, explicit host show, automatic hide on leaving reading, per-part blitz authors and static sector 13; exact scope and smoke are in `docs/tasks/0025-author-media-presentation.md`.
- Task 0025 planning commit: `0026204` (`Plan author media presentation task`).
- Task 0025 implementation commit: `e47b7ce` (`Implement author media presentation`).
- Task 0025 implementation handoff commit: `1f83e86` (`Record author media implementation handoff`).
- Task 0025 closure commit: `8a30e10` (`Close author media presentation task`).
- Task 0025 merge commit: `2e9c857` (`Merge author media presentation task`).
- The implementation adds an admin-only pre-resolved author token, exact round/part/spin/UUID validation, reconnect-safe safe public metadata, pack/fallback/sector-13 rendering, private re-selection and transition-level auto-hide without changing ordinary media sequencing.
- Local verification passes: 260 backend tests, all 14 frontend test files, the production build, `git diff --check`, and native Compose configuration validation. In-app browser verification passed for normal photo/city, explicit share, player reload, hide/re-show, inline-media switching, discussion/early-answer cleanup, blitz fallback and sector 13.
- Browser acceptance: the exact six-step author-media smoke passed on 2026-08-13.
- Roadmap item 25 records the next proposed task: remove browser-native dialogs, retaining the answer-media safety check as an in-app confirmation and the kicked-player explanation as an in-app notice.
- Task 0026 starts from local `web` commit `f2e9659` on `task/remove-browser-dialogs`. It removes every runtime browser-native dialog, keeps answer-media disclosure behind an in-app confirmation, and routes the kicked-player explanation through the existing login notice.
- Task 0026 planning commit: `ef3f07b` (`Plan browser dialog removal task`).
- Task 0026 implementation commit: `9b92cd2` (`Remove browser-native dialogs`).
- Task 0026 implementation handoff commit: `b3e3fc9` (`Record browser dialog implementation handoff`).
- Task 0026 closure commit: `5f61506` (`Close browser dialog removal task`).
- Task 0026 merge commit: `bc9ebe8` (`Merge browser dialog removal task`).
- The implementation removes all 20 native-dialog call sites without changing Socket.IO contracts, adds a token-bound inline answer-media guard, routes kicked-player copy through `sessionNotice`, and adds a structural regression test against browser-native dialogs.
- Local verification passes: all 15 frontend test files, production build, `git diff --check`, runtime source audit, and focused in-app browser checks for direct actions, answer-media cancel/stale/accept flows, kicked notice and player logout.
- Browser acceptance: the exact six-step native-dialog smoke passed on 2026-08-13.
- Next continuation point: push `web`, confirm GitHub CI, then choose the next roadmap task.

- Task 0022 starts from local `web` commit `0438766`.
- One player login will own a stable 1–N participant group; admission, reconnect and kick are group-level, while respondent attribution uses physical participant IDs.
- Ordinary questions and blitz parts require one respondent after «Ответ команды»; superblitz requires one respondent before discussion and retains that participant for all parts. The future decisive round follows the same pre-question exception.
- The implementation adds 1–12-person login groups, group-level reconnect/admission/kick, alternating group roster rows, one-click respondent buttons, public reconnect-safe respondent display, scoring guards, and exact question/part journal attribution.
- Local verification: 214 backend tests pass with warnings as errors, all 12 frontend test files and the production build pass, and the sample pack validates. Native Compose validation remains blocked by the known installed Snap `snap-confine` capability defect.
- Focused browser smoke passed and was accepted on 2026-08-11, including grouped login/admission/kick/reconnect, one-click ordinary/blitz attribution, fixed superblitz attribution, and history display.
- Task 0022 closure commit: `3fffa2f` (`Close participant respondent task`).
- Task 0022 merge commit: `e97597b` (`Merge participant respondent task`).
- Roadmap item 22 later became task 0025 after its presentation lifecycle and relation to managed media were agreed.

- Task 0021 planning commit: `a093068` (`Plan stable intro controls task`).
- Task 0021 implementation commit: `afaed4e` (`Stabilize intro host controls`).
- Backend CI regression fix: `700f1d5` (`Close journal resources in backend tests`) closes every SQLite journal created by the game-journal tests. This resolves the Python 3.14 `ResourceWarning` that failed Web CI runs 37 and 38; runtime journal ownership was already correct.
- Task 0021 closure commit: `6c9da5d` (`Close stable intro controls task`).
- Task 0021 merge commit: `9e0838b` (`Merge stable intro controls task`).
- Intro navigation now lives in a fixed-height section near the top of the existing sticky host sidebar; the slide, one/three author cards and intro speech no longer participate in its geometry.
- The music action keeps its reserved slot after start/completion, so the primary next-slide button remains at one desktop position while only its label changes.
- Local verification: all 11 frontend test files, the production build, and all 207 backend tests pass; the backend suite also passes under the exact Python 3.14.6 `-W error` CI conditions.
- GitHub Web CI run 39 passed all jobs on task handoff commit `5972b2e`; the focused host/player smoke was accepted on 2026-08-11.
- Local `web` contains the accepted merge and is ahead of `origin/web`; push `web` to publish the task and trigger the merged-branch CI gate.
- Next continuation point: after the `web` push is green, choose the next P2 roadmap item.

- Task 0020 closure commit: `233e590` (`Close game event journal task`).
- Task 0020 merge commit: `51214c5` (`Merge game event journal task`).
- Local `web` contains the accepted merge; `origin/web` remains at the pre-task commit `67df9a4` until the user pushes it.
- Task 0020 adds durable structured game-session history without changing the existing in-memory recovery boundary.
- Required explicit question UUIDs, part-level blitz history, one regular/debug mode and a mounted SQLite file are accepted decisions.
- Task 0020 planning commit: `b5e324d` (`Plan game event journal task`).
- Question-ID commit: `b28cf8e` (`Add persistent question identifiers`).
- Implementation commit: `d0b2bb5` (`Implement durable game event journal`) adds versioned SQLite sessions/events, typed transition logging, exact `question_opened` metadata, regular-only history queries, mode correction, admin-only history UI, and durable Compose storage.
- History-route follow-up: `8a12ddf` (`Move game history to separate admin page`) removes history/mode from all `/admin` game phases and adds the password-protected `/admin/history` entrypoint with a non-roster history socket.
- History-filter follow-up: `7ce0f1c` (`Filter game history sessions by mode`) adds server-side «Обычные / Тестовые / Все» filtering before the session limit; `/admin/history` defaults to ordinary games.
- Current-mode UI follow-up: `6387980` (`Move current game mode to host panel`) keeps the mode visible in the `/admin` waiting room and live panel, removes its dedicated block from `/admin/history`, and synchronizes mode changes/reset through an admin-only socket event.
- History-theme follow-up: `9fc92bb` (`Give game history a distinct background`) gives `/admin/history` and its login screen a dark teal background distinct from both player and live-host surfaces.
- Entrypoint-label follow-up: `1dc5d73` (`Label admin entrypoints in login and title`) adds `[ведущий]` / `[история игр]` login subtitles and route-specific document titles while leaving `/play` unchanged.
- Local verification: 207 backend tests with warnings as errors, 11 frontend test files, production frontend build, direct `/admin/history` SPA response, and sample-pack validation pass. Native Compose validation remains blocked by the installed Snap `snap-confine` capability failure; independent YAML/mount assertions pass.
- The focused host/player smoke, including history filters, current-mode synchronization, persistence, distinct entrypoint backgrounds, subtitles and document titles, was accepted by the user on 2026-08-10.
- Roadmap item 19 records future support for early answers, earned extra minutes and a distinct minute-on-credit mechanic; exact television rules must be agreed before implementation.
- Next continuation point: choose the next roadmap task; the remaining P1 item is stable intro-control layout.

- `web` and `origin/web` are synchronized at `e086f39` before task 0019.
- Task 0019 translates rendered copy, display labels, server messages and logs while preserving all internal English identifiers and wire contracts.
- Accepted terminology includes «Восстановление игры», «Отключить», «Затухание 3 с», «Выключить звук» and explicit Russian mappings for phases, question kinds and media sections.
- Task 0019 planning commit: `9192e6d` (`Plan UI Russian localization task`).
- Task 0019 implementation commit: `f27146f` (`Implement Russian user interface`).
- Task 0019 closure commit: `fc750d1` (`Close UI Russian localization task`).
- Task 0019 merge commit: `9c4429b` (`Merge UI Russian localization task`).
- Local verification: 192 backend tests with warnings as errors, 10 frontend test files, production frontend build and Compose validation pass.
- The user approved local integration on 2026-08-09. `origin/web` remains at `e086f39` until the merged branch is pushed.

- `web` and `origin/web` are synchronized at `68edc87` before task 0018.
- Task 0018 preserves both 2000×2000 table canvases and runtime paths, replacing only the white exterior with a clean alpha edge.
- The final assets contain no generated pixels: an image-model draft was rejected for geometry drift, then the installed alpha helper plus an original-pixel protection mask produced the accepted candidates.
- Task 0018 planning commit: `6d55db3` (`Plan transparent table background task`).
- Task 0018 implementation commit: `f22727d` (`Remove table image backgrounds`).
- Task 0018 closure commit: `79a0d9f` (`Close transparent table background task`).
- Task 0018 merge commit: `9ff59ab` (`Merge transparent table background task`).
- Task 0018 local verification: both RGBA assets have transparent corners and identical `1940×1940+30+30` content bounds, protected interiors have zero pixel difference, dark-background previews are clean, and frontend tests/build pass.
- Focused player/host browser smoke for the normal and post-sector-13 table variants is accepted.
- Roadmap item 16 records full user-facing UI localization as a separate future task; internal event/API/code identifiers remain out of scope for translation.

- `web` and `origin/web` are synchronized at `7db38dc` before task 0017.
- Login-entrypoint decisions: `/play` is player-only, `/admin` is host-only, every host screen uses a distinct indigo page background, `/` defaults to `/play`, route-scoped restore ignores the other role's stored token, forms have no redundant visible labels, user-facing copy says «ведущий», and backend authorization remains unchanged.
- Login-entrypoint implementation commits: `8e0bbd8`, `74ec133`, `64219dc`, and `39aadbd`.
- Login-entrypoint closure commit: `1aa198c` (`Close separate login entrypoints task`).
- Login-entrypoint merge commit: `ff341d6` (`Merge separate login entrypoints task`).
- Task 0017 local verification: 189 backend tests, 39 frontend tests across 9 files, production build, and direct Vite SPA responses for root/player/admin/trailing-slash/unknown paths pass.

- `web` and `origin/web` are synchronized at `8673c25` before black-box work.
- Black-box decisions are `1B + 2A`: show the static black-box image while its static music plays; dedicated Stop, Silence, natural completion, and completed Fade end the presentation; every ending returns to the table without restoring prior shared media. The host card also shows a reconnect-aware countdown for the measured 31.488-second track.
- The implementation working tree adds strict pack metadata, admin-only effective flags, a reconnect-aware generation-guarded presentation timeline, host Start/Stop, natural-end reporting, global Silence/Fade integration, the static transparent PNG, and sample sector 09 coverage.
- Black-box implementation commits: `dff34b5` (`Implement black box presentation`) and `f5a86dd` (`Add black box countdown`).
- Black-box closure commit: `f4699c8` (`Close black box task`).
- Black-box merge commit: `722065a` (`Merge black box task`).
- Full local verification passes: 189 backend tests with warnings as errors, 36 frontend assertions across 8 test files, production build, and sample-pack CLI validation. Native Compose validation remains blocked by the installed `snap-confine` capability failure.

- `web` and `origin/web` were synchronized at `2e48860` before the next task was prepared.
- Played-question history is recorded as a problem without a chosen solution in local `web` commit `343af00`; runtime recovery is no longer P0.
- The media task starts from `343af00` on `task/media-video-sequence`.
- Media decisions are `1B + 2A + 3B + 4C`: explicit shared Next, host-reported completion, reset-to-start on end, and shared-token validity tied to the active context.
- Local media verification: 177 backend tests pass with warnings as errors; all 7 frontend test files and the production build pass. Native Compose validation is currently blocked by a broken snap-confine capability in this environment, not by a reported Compose configuration error.
- Media implementation commit `2415f5f` passed the focused two-browser smoke and is accepted.
- Media closure commit: `f60e6ac` (`Close video media sequence task`).
- Media merge commit: `aa91be0` (`Merge video media sequence task`).
- Base branch: `web`, synchronized with `origin/web` at `3d5dfca` before task work.
- Auth/security planning commit: `00a5d04` (`Plan authentication security task`).
- Auth/security implementation commit: `c371ad2` (`Implement authentication security layer`), published on `origin/task/auth-security` and browser-accepted.
- Auth/security origin-regression commit: `dc924bc` (`Automate origin acceptance checks`), published on `origin/task/auth-security`; GitHub reports no check-runs for this SHA.
- Auth/security acceptance commit: `1d3e257` (`Record auth security acceptance`), published on `origin/task/auth-security`; its push also created no Web CI run.
- Auth/security closure commit: `e9874ac` (`Close authentication security task`).
- Auth/security merge commit: `dd8b229` (`Merge authentication security task`).
- Live Ops merge commit: `1708f1d` (`Merge live ops recovery task`).
- The task closure commit `8d104f4` and implementation commit `7a1ee91` are both reachable from local `web`.
- Live Ops implementation commit `7a1ee91` is published on `origin/task/live-ops-recovery` and accepted.
- Media/audio merge commit: `ae484f9` (`Merge managed audio media task`).
- The previous publication checkpoint is resolved: `origin/web` contains the Live Ops merge and handoff.
- Sound fade implementation commits `9c3ba27` and `bdd225e` are published on `origin/task/sound-fade` and accepted.
- Sound fade closure commit: `8cc7e96` (`Close synchronized sound fade task`).
- Sound fade merge commit: `3c6cccb` (`Merge synchronized sound fade task`).
- `origin/web` contains the accepted sound-fade merge and handoff at `218aa2a`.
- Director sound controls commit `2fda870` is published on `origin/task/director-sound-controls` and accepted.
- Director sound controls closure commit: `fd63ff3` (`Close director sound controls task`).
- Director sound controls merge commit: `1ee7156` (`Merge director sound controls task`).
- Director sound controls handoff commit: `c64d548` (`Record director sound controls handoff`).
- `origin/web` contains the accepted director sound controls merge and handoff at `c64d548`.
- Inline image previews commit `280f930` is published on `origin/task/inline-image-previews` and accepted.
- Inline image previews closure commit: `2a8aeeb` (`Close inline image preview task`).
- Inline image previews merge commit: `f8503e3` (`Merge inline image preview task`).
- Inline image previews handoff commit: `c829311` (`Record inline image preview handoff`).
- `origin/web` contains the accepted inline image preview merge and handoff at `c829311`.
- Game-over implementation commit `1e8a2aa` is published, remotely verified, and accepted; the temporary remote branch ref has since been removed.
- Game-over closure commit: `aef4553` (`Close explicit game over task`).
- Game-over merge commit: `ea46a55` (`Merge explicit game over task`).
- Intro implementation commits: `1b417a4`, `e7b7ad8`, `d18a57a`, `c6b0e70`, and `de4e847`; the latest commit includes accepted pack-backed normal/blitz author presentation.
- Intro closure commit: `3f3632a` (`Close managed intro task`).
- Intro merge commit: `e16f8c9` (`Merge managed intro task`).
- `origin/web` contains the accepted intro merge and handoff at `3d5dfca`.

## Product decisions

- The web version is the target product.
- The parent Pyglet/VLC application is legacy and does not need continued support.
- The target environment is the public internet.
- Keeping the current localhost connection during development is acceptable. Production connectivity, HTTPS, origins, and secret management belong to a dedicated deployment task.
- Completed task branches are integrated into `web` only after automated checks and manual browser acceptance.

## Verified baseline

- Backend: 177 tests pass with warnings treated as errors, including config, admin-token lifecycle, HTML sanitization, FastAPI preflight, real Engine.IO origin handshakes, video playback, bounded media sequencing, stale completion, and shared-token lifetime.
- A clean temporary Python environment passed the then-current full suite and `pip check` without broken requirements.
- Frontend: 31 pure playback/live-ops/sound-fade/inline-media/game-over/intro/session assertions pass after `npm ci`; production build and the previous full npm audit pass with zero vulnerabilities.
- Backend startup loads the sample pack with all 13 questions and reaches application startup completion.
- `docker compose config --quiet` succeeds without warnings.
- The last full development-image baseline (before tasks 0011–0012) built successfully: Python 3.14 passed `pip check` and 113 backend tests; Node 24 passed 13 frontend tests and the production build. The current source-only changes pass native tests/build and Compose validation; images were not rebuilt for task 0012.

All three GitHub Actions jobs and the focused admin/player browser smoke passed for tasks 0007, 0008, 0009, 0010, 0011, and 0012.

## Completed task: video media and sequence control

Implemented:

- resolve and privately preview pack-backed video, then share it through the existing context-bound media flow;
- render synchronized shared video with host-only Play/Pause/Stop and no native player controls;
- let the host explicitly replace shared media with the next ordered item without crossing a section, round scope, or blitz part;
- accept natural completion only from the authenticated host and only for the current playback generation, then reset the visible item to stopped position zero;
- keep an expired token usable only while it remains the exact active shared item, revoking it on Hide, replacement, or context change;
- restore shared media rendering and host controls after reconnect.

Verification: 177 backend tests with warnings as errors, 31 frontend assertions, and the production build pass. The focused sectors 02/06/08 two-browser smoke, playback completion, Next behavior, and reconnect passed. Remote CI remains the publication gate.

## Completed task: authorization and security

Implemented:

- require explicit development/production configuration, an admin password, and exact allowed browser origins; production rejects the development password, short secrets, non-HTTPS origins, and wildcard/path origins;
- use one opaque admin token with a fixed 12-hour default TTL, replacement/revoke/logout behavior, and role-plus-token validation on every privileged Socket.IO event;
- keep one active host session intentionally: a new password login revokes the older or stuck host session instead of creating independent parallel admin sessions;
- carry the original expiry through reconnect and automatically clear the browser's admin role/private data with an explicit re-login message;
- apply the same exact-origin allowlist to FastAPI CORS and Socket.IO/WebSocket handshakes;
- sanitize every Markdown-derived question and intro fragment through a pinned `nh3` allowlist while retaining managed media placeholders;
- document development startup, production env injection, local CORS checks, and the remaining deployment boundary.

Verification: the full baseline above passes, and focused browser smoke passed on `c371ad2`. FastAPI preflight and actual Engine.IO allowed/denied-origin handshakes are automated and no longer belong to manual smoke. GitHub created no Web CI run for any of the three task-branch pushes despite the matching active workflow; the merged `web` push is the remaining remote gate.

## Completed task: intro

Implemented:

- add the authoritative `INTRO` phase between lobby and the first `PRE_ROUND`;
- enter intro silently, let the host start the existing meeting track once, and show static `00`, pack-backed author cards for sectors 1–12, then special static `13`;
- give the host current/next slide context, reconnect-aware remaining-track time, and guarded one-step navigation;
- parse optional root `intro.md` speech and expose it only through admin-only `pack_info`;
- transition after slide `13` to the real score/table view at 0:0 and stop any remaining intro sound.
- offer a dedicated Live Ops full reset to intro that clears progress/runtime context, stops audio, and restores silent slide `00` plus the manual music button.
- require author metadata across the pack, support optional city/direct author photos, show one card for a normal sector and three part-author cards in one row for blitz/superblitz, and independently use a generated static silhouette where a pack photo is absent.
- keep the twelve previous intro photos in the sample pack: normal-sector photos beside their questions, and the old sector 04/07 photos beside the first parts of the blitz/superblitz; EXIF/GPS metadata is removed.

Verification: all 139 backend tests with warnings treated as errors, all 25 frontend tests, the production build, sample-pack CLI validation, and Compose configuration pass locally. The focused admin/player smoke passed on `de4e847`; remote CI will run after integration into `web`.

## Completed task: game over

Implemented:

- add the authoritative `GAME_OVER` phase after the host completes review of a six-point round;
- clear active round/media/timer/wheel context and play the existing final sound once;
- show all clients the graphical final score and a winner card, including after reconnect;
- replace normal host actions with a new-game reset while retaining director controls and recovery access.

Verification: all 118 backend tests with warnings treated as errors, all 20 frontend tests, the production build, and Compose validation pass locally; all three GitHub Actions jobs and the focused two-browser smoke passed on `1e8a2aa`.

## Completed task: inline image previews

Implemented:

- privately resolve current image refs through the existing context-bound admin media-token flow;
- replace blank image placeholders in host-only question HTML with compact lazy-loaded thumbnails and visible pending/error fallbacks;
- make thumbnail clicks reuse the private token in the existing media control block without changing player presentation;
- retry failed resolution on click and ignore late callbacks after the question/part changes;
- preserve non-image placeholders, backend token validation, sharing state, and the player UI.

Verification: all 17 frontend tests and the production build pass locally; all three GitHub Actions jobs and the focused sample-question-02 browser smoke passed on `280f930`.

## Completed task: director sound controls

Implemented:

- one always-visible director sound block containing master volume, `Fade 3s`, and `Silence`;
- unchanged sound events and local immediate-stop behavior for Silence;
- `Hide media` retained as the only media action at the bottom of Live Ops.

Verification: frontend assertions and the production build pass locally; all three GitHub Actions jobs and the focused browser check passed on `2fda870`.

## Completed task: synchronized sound fade

Implemented:

- a reconnect-aware `settings_update.sound_control` snapshot with `normal`, `fading`, and `stopped` modes;
- generation guards preventing sleeping Fade completion from stopping later effect, Silence, spin, media playback, or repeated Fade commands;
- smooth repeated Fade from the current level and a persistent stopped mode for reconnect;
- a shared 0 to -60 dB curve with 25 ms updates, avoiding the perceived end-cutoff of linear amplitude fading;
- one frontend multiplier shared by managed audio, effects, and the wheel's existing intrinsic fade;
- a `Fade 3s` button beside Silence in Live Ops and authoritative shared-audio stop at completion.

Verification: clean install/audit, 113 backend tests, 13 frontend assertions, production build, Compose validation, both image builds, Python 3.14 dependency/tests, and Node 24 tests/build pass.

Acceptance: all three GitHub Actions jobs passed on `bdd225e`; the focused two-browser smoke passed, including the perceptual fade of the wheel sound.

## Completed task: live-ops recovery

Implemented:

- exact 0–6 score repair and played/available sector toggles;
- direct normal/blitz/superblitz opening with selected blitz part and played marking;
- invariant-preserving force phase controls for all five implemented phases;
- stuck-spin cancellation protected by `spin_id` generation;
- discussion timer presets, custom 1–600 seconds, and stop;
- a separate collapsible danger-styled admin panel reusing Hide media and Silence;
- acknowledgements, admin notifications, authoritative state updates, and old-to-new logs.

Acceptance: all three GitHub Actions jobs and the focused two-browser recovery smoke passed on implementation commit `7a1ee91`.

## Completed task: managed media flow — audio

Implemented:

- section-aware opaque `media_ref` values replace client-supplied media paths/types;
- current-round catalogs isolate normal questions and current blitz parts;
- temporary tokens are bound to expiry, spin generation, round/part, scope, section, exact reference, type, name, and file;
- image sharing is migrated to the same contract;
- sample question 03 audio can be privately previewed, shown, and controlled by the admin through server-authoritative play/pause/stop state;
- current and reconnecting clients align playback using server timestamps; players have no native playback controls;
- inline image preview remains deliberately separate as roadmap item 16.

Acceptance: all GitHub Actions jobs and the focused two-browser smoke passed, including sample question 03 audio and the existing question 02 image flow.

## Completed task: pack validator

The task is documented in `docs/tasks/0006-pack-validator.md` on branch `task/pack-validator`. Implementation, automated verification, remote CI, and minimal browser acceptance are complete.

Implemented:

- added `python -m validate_pack /path/to/pack` with stable human-readable output and exit codes 0/1/2;
- reused the backend startup parser instead of creating a second validation path;
- rejected extra two-digit numeric sectors, absolute media paths, traversal, and symlinks escaping a question folder;
- documented pack structure, frontmatter, sections, blitz/superblitz, media rules, CLI usage, and raw-HTML trust limitations.

Local verification:

- all 80 backend tests pass with warnings treated as errors;
- sample-pack CLI output reports the expected question, part, and media counts;
- clean frontend install, full npm audit, and production build pass with zero vulnerabilities;
- backend image build, CLI, dependency check, all tests, and sample-pack startup pass in Python 3.14;
- Compose configuration validates without warnings.

Acceptance: all three GitHub Actions jobs and the minimal two-browser sample-pack smoke pass.

## Completed task: dependency and toolchain refresh

The task is documented in `docs/tasks/0005-dependency-toolchain-refresh.md` on branch `task/dependency-toolchain-refresh`. Implementation, automated verification, remote CI, and focused browser regression acceptance are complete.

Implemented:

- upgraded Vite/plugin-react to 8.2.0/6.0.5 while keeping React 18 and Tailwind CSS 3;
- upgraded FastAPI/Uvicorn/Python Socket.IO to 0.141.1/0.52.1/5.16.3 while leaving Starlette and AnyIO transitively managed by FastAPI;
- added full npm audit, pip dependency checks, and Python warnings-as-errors to CI.

Local verification:

- clean npm install, full audit, and production build pass with zero vulnerabilities;
- clean Python install, `pip check`, and all 71 warnings-as-errors tests pass;
- both Docker images build;
- the frontend build passes in Node.js 24;
- backend dependency checks, all tests, and sample-pack startup pass in Python 3.14;
- an isolated cross-container Socket.IO websocket handshake succeeds;
- Compose configuration validates without warnings.

Acceptance: all three remote GitHub Actions jobs and the focused two-browser smoke pass.

## Completed task: frontend decomposition

The task is documented in `docs/tasks/0004-frontend-decomposition.md` on branch `task/frontend-decomposition`. The implementation, automated checks, remote CI, and focused browser regression smoke are complete.

Implemented:

- reduced `frontend/src/App.jsx` from 899 to 156 lines, leaving phase routing and layout at the top level;
- centralized backend/media URLs and the Socket.IO singleton in `frontend/src/socket.js`;
- moved session state/event wiring, discussion timing, and sound-event bridging into dedicated hooks;
- extracted admin question/media, admin controls, shared media, header, and notification components;
- preserved existing Socket.IO event names, payloads, storage keys, confirmations, and state ownership.

Verification:

- clean frontend install and production build pass;
- all 71 backend tests pass;
- Compose validation passes without warnings.
- all three GitHub Actions jobs pass;
- the focused two-browser smoke covering login/session restore, normal and blitz controls, discussion timing/sounds, media preview/share/hide, moderation/logout, and reset during spin passes.

## Completed task: Build and CI

The task is documented in `docs/tasks/0003-build-ci.md` on branch `task/build-ci`. Local clean-environment checks, container checks, and the remote backend/frontend/Compose CI jobs all pass.

Implemented:

- committed `frontend/package-lock.json` and standardized clean frontend installs on `npm ci`;
- refreshed dependencies within existing semver ranges, removing all production `npm audit` findings;
- declared backend test dependencies in `backend/requirements-dev.txt`;
- added path-filtered GitHub Actions jobs for backend tests, frontend build, and Compose validation;
- moved development images to Node.js 24 and Python 3.14;
- added backend/frontend `.dockerignore` files and removed the obsolete Compose `version` field;
- kept Docker/Compose explicitly development-only.

Local verification:

- clean frontend install and production build pass;
- clean backend install and all 71 tests pass;
- both Docker images build;
- frontend build passes in the Node.js 24 image;
- all 71 backend tests pass in the Python 3.14 image with fixtures mounted read-only;
- Compose validation passes without warnings.

The Vite/esbuild audit findings and Python 3.14 dependency warnings discovered in this task are resolved by the completed dependency/toolchain refresh.

## Implemented

- Player and admin login, session tokens, reconnect, pending approval, kick, and logout.
- Shared server-authoritative game state and phase-based UI.
- Wheel animation, random/forced selection, used-sector skipping, and sector 13 handling.
- Normal, blitz, and superblitz rounds.
- Scoring, discussion deadline, shared sounds, and admin logs.
- Strict parsing of 13-question packs with Markdown sections and media validation.
- Admin question card and managed image/audio preview/share through context-bound temporary media tokens.
- Server-authoritative audio play/pause/stop state with reconnect synchronization and no player controls.
- Internal state split into `game`, `wheel`, `timer`, `presentation`, `pack`, and `logs`, while retaining the current flat frontend payload.

## Completed task: game transitions

The task is documented in `docs/tasks/0002-game-transitions.md`. Implementation, automated verification, and the complete two-browser smoke test have passed.

Completed:

- introduced the domain-oriented `AppState`;
- migrated `backend/main.py` to the new state shape;
- retained frontend wire compatibility;
- covered state construction, reset, and serialization helpers.
- added synchronous transitions for start, spin start/completion, discussion, answer, scoring, blitz progression, round end, and reset;
- added explicit transport effects for logs, sounds, media-token cleanup, state broadcasts, and admin-question refresh;
- added internal `spin_id` generation so reset invalidates sleeping spin completion;
- made scoring phase mutation happen before any network await;
- fixed pending-player reconnect to remain pending;
- added pure transition and handler-level concurrency/session tests.

Scope decision: task 0002 built the transition layer while preserving the then-current product behavior. Task 0012 now adds `GAME_OVER` through that transition API without moving game rules back into Socket.IO handlers.

## Resolved defects

The first three scenarios were reproduced against the old handlers and now have regression tests. The fourth was found during manual browser acceptance:

1. Concurrent `admin_score` calls now award one point; the later transition is rejected after the first moves the phase to `POST_ROUND`.
2. Reset increments `spin_id`; obsolete spin completion is ignored and the game remains reset.
3. A pending player who reconnects receives `join_pending` and keeps the pending flag.
4. Admin media previews and shared player images now use the backend origin in development; previously relative `/media/...` URLs were incorrectly requested from Vite on port 5173.

Additional known gaps:

- all runtime state is lost on backend restart;
- admin/player/media tokens and game state remain process-local and support only one backend worker;
- player reconnect tokens still have no TTL/rotation;
- production deployment exists at a private HTTPS origin under `/chgka/`; current runtime state still is not restart-persistent and deployment remains manual;
- frontend development uses `localhost:8000`, so it does not yet support browsers running on other machines;
- video sharing/playback, media queue/next, duration extraction, and automatic ended state remain unimplemented;
- frontend coverage is limited to pure playback/live-ops/sound-fade/inline-media/game-over/intro/session helpers; there are no automated browser/component tests, full Socket.IO session integration tests, or lint/typecheck.

## Repository artifacts

No Cursor-specific files remain. The useful continuity artifacts are `ROADMAP.md` and `docs/tasks/`.

During task 0029, untracked legacy files were moved without deletion to `/home/kolesov93/Programming/chgka2-legacy-local-files-20260813/`. The old Docker-owned `web_chgka/runtime-data` remains locally until its ownership/move is resolved; it is ignored and is not part of Git. Ignored root `runtime-data`, `frontend/node_modules`, `frontend/dist`, and Python/pytest caches are local artifacts. `frontend/package-lock.json` is the committed source of truth for reproducible frontend installs.

## Recommended continuation

1. Push `main` and annotated tag `legacy-pyglet-final`; confirm CHGKA CI on `main` and that GitHub's default branch is `main`.
2. Remove merged local/remote `web` and task branches only after the user confirms GitHub state.
3. Production remains intentionally stopped until the user starts it.

## Resume checklist

```bash
git status --short --branch
```

Then read, in order:

1. `AGENTS.md`;
2. this file;
3. the next item in `ROADMAP.md`;
4. completed tasks 0018, 0017, 0016, 0015, 0014, 0013, 0012, 0011, 0010, 0009, 0008, 0007, 0006, 0005, 0004, 0003, and 0002 for the latest work;
5. `backend/state.py` and the game handlers in `backend/main.py`.

Before changing code, rerun:

```bash
cd backend && python3 -m pytest -q
cd ../frontend && npm ci && npm test && npm run build
```
