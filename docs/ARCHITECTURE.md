# CHGKA Web Architecture

## Product boundary

This repository contains the target web application at its root. The removed Pyglet/VLC application is legacy, is not part of the maintained runtime, and remains available from the annotated Git tag `legacy-pyglet-final`.

The application is published to the public internet under `/chgka/`; its real hostname is intentionally kept outside the repository, and examples use the reserved `example.com` domain. The repository keeps separate development and production topologies: split localhost Vite/backend servers for development, and a hardened two-container Compose stack behind the existing host Nginx for production.

## Runtime map

```text
React clients
    |
    | Socket.IO events and state_update payloads
    v
FastAPI + python-socketio (backend/main.py)
    |-- AppState in memory
    |-- synchronous game transitions (backend/transitions.py)
    |-- synchronous post-game award voting (backend/award_voting.py)
    |-- synchronous admin recovery operations (backend/live_ops.py)
    |-- participant groups and session tokens in memory
    |-- question pack loaded from the filesystem
    |-- temporary media tokens -> GET /media/{media_id}
    `-- durable game/event journal -> SQLite at CHGKA_DB_PATH
```

### Frontend

- `frontend/src/App.jsx` owns only top-level phase routing and the main page layout.
- `frontend/src/entrypoint.js` resolves the exact `/play`, `/admin`, `/admin/history` and public `/demo` entrypoints before React renders and owns their document titles/login subtitles. `/`, trailing-slash aliases, and unknown paths are canonicalized without adding a routing dependency.
- `frontend/src/main.jsx` lazy-loads either the live `App` or `DemoScreen`.
  `/demo` never imports the eager Socket.IO singleton or session restoration;
  saved host/player tokens remain untouched. `demo.js` creates only local
  synthetic wheel snapshots, consumed by the unchanged `GameTable` and shared
  `wheelSpinTimeline`. Each spin uses the game's five full turns plus target
  angle, deceleration, and second-half audio fade. Random duration matches the
  game's ranges: 5–10 seconds in development, 34–42 seconds in production. In live games the host can select either range in the lobby or between rounds. The server broadcasts `spin_mode` (short/tv) in settings, independently of journal mode. Like volume it lasts until changed or the server restarts.
  Demo owns a local HTMLAudio instance, starting at 50% gain; its fade and
  late-download seek use the shared timeline/audio-offset functions. A local
  deadline ends the spin and makes the single button ready to spin again.
  The button also allows early stop. `GameTable` and `useGameSound` have no
  demo-specific modes or behavioral changes.
  Playback starts directly in the click handler; failures stop the demo and
  can be retried with the same button. Hidden tabs/page exit/unmount stop and
  release audio and timers; stale callbacks cannot affect newer attempts. No game state,
  question data or SQLite writes are involved.
  This is a rendering/audio/static-delivery check, not a multiplayer latency
  benchmark. `/chgka/demo` uses the existing production SPA fallback.
- `frontend/src/socket.js` owns the single Socket.IO client plus backend/media URL construction.
- `frontend/src/hooks/useGameSession.js` owns session restore, shared server state, the current player-group identity, players, pack/admin data, notifications, logout, and non-audio socket listeners. It stamps server timer snapshots with their local receipt time; captain permissions still come only from the backend.
- The live host can open the separate `/admin/player-view` window (`/chgka/admin/player-view` in production). It lazy-loads the same `PlayerView` presentation as an admitted non-captain and never imports the live App or Socket.IO singleton. The opener's `usePlayerMirror` forwards only presentation fields from existing `state_update` snapshots, using `postMessage` with exact origin and window checks in both directions. The mirror has no login or roster entry, never receives private host content, and receives no live sound commands. Shared video is muted; audio-only broadcasts keep their visible playback status without a second audio download. Wheel and video timing keep the original snapshot receipt time. Losing the host connection clears stale content until reauthorization; logging out or leaving the host document closes the mirror. Opening the address by itself only shows instructions.
- `frontend/src/hooks/useDiscussionTimer.js` owns the admin countdown and one-shot local ten-second notification; `useSocketSoundEvents.js` bridges sound events to `useGameSound.js`.
- `frontend/src/hooks/useSoundFade.js` derives one reconnect-aware emergency fade multiplier from the server sound-control snapshot. Shared media, effects, and the wheel consume that multiplier; the wheel also retains its intrinsic end-of-spin fade.
- `frontend/src/hooks/useAdminQuestionMedia.js` owns host-only preview selection,
  image resolution and answer-media confirmation, scoped by spin/round/part.
  `AdminQuestionPanel` renders only question text and inline thumbnails;
  `AdminMediaPanel` renders the private preview and the independently mounted
  current broadcast. Choosing a preview never replaces or interrupts the
  synchronized broadcast element. Both consume the same controller and the
  existing socket; no extra connection is created.
- `frontend/src/components/` contains the shared intro screen with host-only speech/navigation, the admin question/media panel with private inline image thumbnails and black-box controls, synchronized black-box audio/static player screen, the shared respondent and team-resource banners, captain strategy controls, grouped participant roster, the shared final/award presentation, the central host-only award ballot, the persistent collapsed personal-question panel immediately above recovery controls, normal admin controls with the director-sound block, the standalone admin-only `/admin/history` screen with its own teal page/login background, the separate danger-styled Live Ops recovery panel containing the in-game regular/debug correction control, shared-media renderer, header/notifications, table, login, waiting room, score, and log views.
- Runtime UI does not use browser-native `confirm`, `alert`, or `prompt`. Ordinary actions emit immediately; early publication of answer-section media uses a token-bound inline confirmation in the admin media panel, while a kicked player receives the server explanation through the persistent login `sessionNotice`. The captain-request modal remains application-owned game UI.
- `frontend/src/participants.js` owns pure participant-group counts and the approved physical-participant options used by the host selector.
- `frontend/src/intro.js` owns the static `00`/`13` boundary, fallback author asset, host next-step labels, and reconnect-aware music countdown math. Author photos for slides 1–12 come from the backend origin.
- `frontend/src/inlineMedia.js` safely turns resolved image placeholders into host-only thumbnail markup. Non-image and unknown placeholders remain unchanged.
- `frontend/src/blackbox.js` owns the static image/music sources and converts the public black-box timeline into the existing synchronized playback shape.
- `frontend/src/gameMinutes.js` owns reconnect-aware timer projection and pure visibility rules for early answer, earned minutes, credit and repayment controls. These rules are only presentation hints; every action is revalidated synchronously by the backend.
- `frontend/src/appPaths.js` normalizes the Vite base and is the single source for entrypoints plus static image/sound URLs. `frontend/src/backendUrls.js` builds the corresponding media/intro and Socket.IO transport paths. Development still connects directly to root routes on `http://localhost:8000`; production uses the current origin under the configured base (`/` by default, `/chgka/` for the temporary public path).
- `frontend/src/tableAssets.js` owns the two responsive table candidate sets and
  slot-size hints. The browser, rather than resize listeners or client-device
  heuristics, chooses the concrete width from `srcset`.
- `frontend/performance/` is local tooling outside the production bundle. It
  builds the production frontend, starts an isolated development-config backend
  plus Vite preview on random loopback ports, then drives real admin/player
  Socket.IO sessions through Playwright. CDP owns CPU/network emulation and
  HTTP/WebSocket counters; an injected observer owns long-task and rAF spin
  samples. Table diagnostics retain `currentSrc`, selected source pixels,
  rendered CSS width and DPR; an optional `--device-scale-factor` validates
  HiDPI selection separately from the comparable DPR 1 baseline. Reports live
  under the ignored `performance-results/` directory and are compared
  relatively on the same machine. `VITE_PREVIEW_BACKEND_ORIGIN` changes only
  the preview proxy target used by this harness.

The frontend receives the shared game snapshot through `state_update`. Admin-only data uses separate events such as `players_update`, `pack_info`, `admin_question`, and `admin_award_update`; the latter is the only live transport for individual award votes and tally.

`admin_question` may carry `lead_in_html` for the exact normal question/blitz
part and `round_lead_in_html` for a blitz/superblitz parent. Both remain outside
the public snapshot and are rendered only during `QUESTION_READING`: the parent
lead-in precedes the shared blitz introduction, and the part lead-in sits
immediately before its question. Their Markdown, sanitization and local media
references use the same parser and tokenized admin media flow as other question
sections.

`/play` renders the participant-group form and restores only `chgka_player_token`; one login can declare up to twelve fixed physical participants. `/admin` renders the live host application, while `/admin/history` renders only history. Under a non-root Vite base the same routes are prefixed, for example `/chgka/play`, without changing their role semantics. Both admin entrypoints use the host-password form and restore only `chgka_admin_token`. Their login screens are distinguished by `[ведущий]` / `[история игр]` subtitles and route-specific document titles; the player login keeps the unqualified product title and no subtitle. The other stored token is ignored rather than treated as a fallback. A history-only socket is authorized but is not inserted into the live host/player roster, does not create a journal session merely by logging in, and does not take over the live host record when restoring the same token. Logout and expiry stay on the current path. These paths are a UX boundary only: all privileged events still require backend role-plus-token authorization.

UI components may emit existing user actions through the shared socket, but they do not create connections or own session restoration. The decomposition preserves the existing Socket.IO event names, payloads, and flat `state_update` contract.

During ordinary player gameplay, desktop viewports use a two-column stage: the height-constrained square table/shared presentation is on the left, while score, team resources, respondent and captain controls form a right information rail. The table uses available `dvh` rather than scaling the entire application. Below the desktop breakpoint the same semantic blocks return to one vertical column with normal scrolling; text and controls are never transformed or browser-zoomed to force a fit.

During host question reading, discussion, team answer and post-round review,
`HostQuestionLayout` puts the text on the left and a 420px console on the right.
The console contains compact graphical score/current phase, phase actions,
media, sound, collapsed participant administration, personal questions and
recovery. `ResizeObserver` and viewport resize enable sticky positioning only
when the whole console fits between 16px viewport margins; taller consoles
and viewports below 1024px use normal page scrolling, without a clipped or
independently scrolling sidebar. Participant admission counts remain visible
when collapsed; respondent selection remains in the main phase actions. Wheel
controls exist only in `PRE_ROUND`, while the live log is inside the recovery
disclosure. These visibility changes do not change logging or game rules.

### Backend

- `backend/main.py` creates the FastAPI/Socket.IO application and currently contains authentication, participant-group lifecycle, respondent resolution, phase handlers, scoring, spin orchestration, media access, logging, and emits.
- `backend/config.py` validates the explicit development/production environment, admin password, exact browser-origin allowlist, admin-token TTL, and SQLite path before the application starts.
- `backend/auth.py` owns the single active opaque admin token and its fixed in-memory expiry/revocation lifecycle; every privileged Socket.IO action validates the role plus current token.
- `backend/safe_html.py` owns the `nh3` allowlist used after Markdown conversion for question sections and intro speech.
- `backend/state.py` defines the typed internal `AppState` and serializes it to the flat public payload expected by the frontend.
- `backend/transitions.py` owns synchronous intro, black-box presentation, captain selection, early-answer/game-minute/credit strategy, respondent timing, phase, spin, scoring, blitz, round-end, and reset rules. It mutates `AppState` before network awaits and returns typed events plus transport effects such as sounds, media-token cleanup, and admin-question refresh.
- `backend/award_voting.py` owns the synchronous post-game award mode, immutable candidate/voter snapshots, host-recorded votes, self-vote guard, tally, tie-break validation and final result. Vote state remains in memory; each accepted change and result is durably journaled.
- `backend/live_ops.py` owns exceptional admin recovery rules: exact score/sector/team-resource edits, direct round opening, normalized phase forcing, stuck-spin cancellation, and timer repair. It uses the same transport effects without weakening normal transition guards; in particular it cannot add discussion to a credit-repayment round.
- `backend/sound_control.py` owns the pure generation-based `normal`/`fading`/`stopped` lifecycle and synchronized fade progress math.
- `backend/questions.py` parses and validates filesystem question packs, mandatory unique UUIDs, required author/optional city/direct author-photo/strict black-box metadata, optional admin-only `Подводка` Markdown before each question, the optional plain-text personal-question bank, section-aware opaque question-media references, and Markdown sections. `backend/assign_question_ids.py` performs the one-time migration of an otherwise valid old pack.
- `backend/game_journal.py` owns the SQLite schema, game-session lifecycle, regular/debug classification, ordered structured events, played-question history and personal-question history projection. `respondent_selected` stores physical/group IDs plus the name snapshot and is joined to the exact opened question/part in session detail. It does not restore `AppState`.
- `backend/media.py` builds the media catalog for the exact current round/blitz part, creates and validates media-token context, and owns synchronous playback-state transitions.
- `backend/validate_pack.py` exposes that same parser as the pre-start `python -m validate_pack` CLI; it does not define separate validation rules.

The backend is authoritative. Clients request actions; they do not calculate scores or advance phases locally.

## Game state

Internal state is split by responsibility:

- `game`: phase, score, used questions, current round, public team resources (captain, earned-minute bank, credit lifecycle), and award mode/voting state;
- `wheel`: sector and spin animation state;
- `timer`: discussion deadline, original segment start, `base|earned|credit` type, and monotonic generation;
- `presentation`: intro progress/timeline, shared media, and the synchronized black-box timeline/generation;
- `pack`: question types plus public intro-author metadata needed by the UI;
- `logs`: the latest 50 display entries for the live snapshot; the complete log is kept separately in SQLite.

`public_game_state()` flattens these sections into the existing `state_update` contract. This compatibility layer allows the backend internals to evolve without combining a state refactor with a frontend protocol migration.

`wheel.spin_id` is the monotonic spin generation. Reset increments it, so a
sleeping async spin handler cannot apply an obsolete completion to the reset
game; the public projection also sends it so the browser can key one animation
to one spin. An active spin additionally exposes its server start timestamp,
serialization timestamp and explicit starting angle. The browser records local
receipt time and seeks a Web Animations timeline to the elapsed point. The
wheel loop seeks to the same point and resumes the intrinsic second-half fade
at its current gain, so reconnect does not restart either arrow or audio.

The server sets a monotonic spin deadline before sending prefetch data.
The arrow makes five full turns during a short spin and 17–21 in TV mode,
then covers the same remaining sweep to the raw target. The duration
determines the turn count on every client, including after reconnect.

The host page derives a reading plan from the current question and phase.
Local read marks can be toggled. Public media confirmation comes from
shared media identity and playback state. Preview alone never counts.
The host can always override missing reading steps subject to existing
game rules. Each player controls zoom independently. An audio-only
broadcast uses the shared playback engine while leaving the table visible.

The server picks one of three applause cues without consecutive repeats
on correct intermediate blitz answers, then sounds the gong on advance.
The first public sector 13 author card during reading claims its cue for
the round. The intro, sector selection and private previews stay silent
with respect to that cue.

Current phases are:

```text
LOGIN -> INTRO -> PRE_ROUND -> QUESTION_READING -> DISCUSSION
                                             -> TEAM_ANSWER -> POST_ROUND
                                                               |-> PRE_ROUND
                                                               `-> GAME_OVER
```

`start_game` enters `INTRO` on static slide `00` without autoplay. A separate guarded host action records the start timestamp and broadcasts the one-shot `meeting.ogg`; until then the timeline is explicitly not started. Slides 1–12 use pack-backed author cards: one top-level card for a normal question, or three part cards in one row for blitz/superblitz. Every card has its own optional city and pack photo or static fallback. Slide 13 is the existing special-sector graphic. The action after `13` stops intro sound and enters `PRE_ROUND`. A separate confirmed host-only skip action can make that same phase/sound transition from any current intro slide without synthesizing intermediate slide events; its expected-slide guard makes repeated or concurrent requests harmless, and it records `intro_skipped` instead of `intro_completed`. Music and ordinary slide actions remain independent. Reconnecting clients recover the current slide/authors/countdown snapshot, but the one-shot audio is deliberately not replayed or seeked after reconnect.

Blitz and superblitz use the later game phases plus `round.part_index` and the temporary `advance_next_part` flag. `round.respondent` is an immutable `{participant_id, group_id, name}` snapshot exposed in `state_update`: normal questions and each blitz part set it in `TEAM_ANSWER`, while superblitz sets it in `QUESTION_READING`, requires it before discussion, and retains it for all three parts. Scoring is rejected without the required snapshot. The snapshot survives browser reconnect and remains meaningful if the source group later disconnects or is kicked.

The in-memory roster stores one record per browser group, not per person. Its player-token, SID, online/pending status, admission and kick lifecycle are group-level; nested participants have separate opaque IDs and fixed display names. `players_update` remains admin-only and contains the group boundary, allowing the UI to render one row per person with alternating group backgrounds. Duplicate display names are valid because all actions use IDs. A selected respondent may come from an approved offline group but never from a pending group.

The host selects one physical participant as captain; the public state stores an immutable participant/group/name snapshot. A captain action is accepted only from the active admitted Socket.IO session of that snapshot's group, so reconnect replaces the usable socket and kick clears the role. Everyone sees the captain and team resources, while only that browser group receives active strategy controls. Multiple people sharing one player login necessarily share those controls.

The backend timer is a reconnect-aware sequence of `base -> TEAM_ANSWER -> earned ... -> TEAM_ANSWER -> credit` segments. Its generation rejects stale browser commands after another timer action or Live Ops repair. The host may declare an early answer directly during normal-question reading and until the base deadline. The captain may request it throughout reading or in `[base.started_at, +5s)`; the request is public round state and requires an explicit host decision before discussion/answer transitions can continue. A correct accepted early answer awards one banked minute inside scoring.

`Ответ команды` is the synchronization point for team resources, not the timer reaching zero. It records the preceding base/earned/credit segment, clears the timer and enters `TEAM_ANSWER`. An earned minute immediately spends one banked unit and returns to `DISCUSSION` with a new host-only 60-second director timer; the host may end that segment before or after zero. Blitz variants still lock earned spending to one part. At `X:5`, the captain's credit button creates a pending request without consuming credit; a reconnect-safe host modal accepts or rejects it. Acceptance starts the credit segment, while a direct host fallback remains available. Credit creates debt only after winning the whole round and cannot be followed by an earned segment.

Pending early/credit requests contain a captain snapshot, request phase/time and timer generation. A voluntary repayment request uses the same public captain snapshot and phase/time but lives in the credit lifecycle because it can exist in `PRE_ROUND` without a round context. Approve/reject is synchronous, journaled and race-safe. Early/credit stale approval leaves the request intact for an explicit later rejection; repayment blocks normal round-end/spin transitions until the host decides. Live Ops phase/open-round recovery clears pending requests as part of normalization.

Credit repayment is scheduled before spin, automatically at `5:5`, and attached to the next opened round. A captain's voluntary scheduling action is only a request; the reconnect-safe host modal approves or rejects it, while the host retains a confirmed direct fallback. Repayment has no discussion timer or minute actions: the host takes each answer directly from `QUESTION_READING`. Normal repayment clears debt when its answer is presented; blitz/superblitz clear it after the third answer, or terminate it when an earlier wrong answer ends the game. Reset creates a fresh captain/bank/credit lifecycle, while reconnect receives all active state through `state_update`.

The sixth point still enters `POST_ROUND`, preserving the host's answer/commentary review. The following end-round action enters `GAME_OVER` instead of `PRE_ROUND`, clears round/media/timer/wheel context, stops older effects, and then broadcasts the one-shot `final` sound. `GAME_OVER` is stable in the public snapshot, so reconnecting clients recover the final score/winner screen without replaying the sound. Normal game actions remain guarded by their expected phases; reset starts a new `PRE_ROUND` game with the same pack and connected players.

The waiting-room award mode is either `best` (default) or `none` and locks at game start. The backend snapshots all then-admitted physical participants and retains later admissions even if their group subsequently disconnects, leaves, or is kicked. A viewers' point snapshots the exact normal question or losing blitz/superblitz part. After a normal `GAME_OVER`, host-started voting uses all eligible physical participants as candidates when experts won, or only point-winning question snapshots when viewers won. The public award projection exposes mode/status/candidates/final winner but never votes or tally. The host records one mutable vote per physical participant through the private award snapshot; self-votes are rejected, missing voters do not block completion, and a tied result requires the host to choose among exact tally leaders. The player keeps the central candidate/result presentation, while the host uses that same central game-over slot for the full private ballot instead of duplicating it in the side controls. Individual votes and finalization are structured SQLite events and display naturally in history, while backend restart recovery remains out of scope.

`Завершить встречу` is the physical-meeting lifecycle boundary and is distinct
from reset/new-game actions. From `INTRO` onward it atomically returns the
authoritative state to `LOGIN`, advances delayed-callback generations, clears
media, sound, roster, tokens, personal-question meeting marks and award runtime,
then broadcasts `session_ended`. Every route removes its local token/private
state and returns to its own login form. A meeting stopped before normal
completion is journaled as `ended` with its actual score; ending an already
completed `GAME_OVER` session does not replace its `completed` status.

## Live Ops recovery

The admin has a separate collapsed recovery panel; it is not part of the normal game flow. New actions use explicit Socket.IO events rather than accepting arbitrary state patches:

- `admin_set_score` and `admin_set_sector_used` repair exact progress values;
- `admin_open_round` derives question kind from the loaded pack and enters `QUESTION_READING` without a spin;
- `admin_force_phase` accepts only the five recoverable non-final game phases and normalizes round, timer, spin, media, and admin-question context;
- `admin_reset_to_intro` performs an explicit full progress reset, invalidates active runtime context, stops audio, and restores intro slide `00` with music waiting for the host command;
- `admin_cancel_spin` increments `spin_id`, so a sleeping spin handler cannot overwrite recovered state;
- `admin_set_timer` sets or stops the deadline only in `DISCUSSION`.
- `admin_set_team_resources` normalizes the earned-minute bank and credit lifecycle; the host can also clear the captain from recovery and select a replacement in the normal participant roster.

After admin authorization, every operation validates its complete input before mutation, mutates synchronously before any network emit await, logs the recovery, and then broadcasts authoritative state. Hide media reuses its existing event and remains in this panel. Recovery does not play normal phase/scoring sounds; reset-to-intro stops existing audio and leaves the explicit music start to the host. Recovery does not introduce arbitrary state editing, snapshots, or undo.

## Sound control

Game-sound volume (`volume`), question/answer audio and video volume (`media_volume`), and the server-authoritative sound-control snapshot travel through `settings_update`, separately from the flat game-state compatibility payload. Both volumes start at 100% and are set independently by the host. A wheel loop, cues, music and the black-box track use the game-sound level; question/answer media, including private host previews, use the media level. Settings are sent before game state on connect so a reconnecting browser keeps both levels and cannot briefly restart audible shared audio or a wheel loop that is fading/stopped.

The normal admin panel keeps both sliders, `Fade 3s`, and `Silence` together in one always-visible director sound block. Fade and Silence act on both channels without overwriting the slider settings. They are routine live-production actions and do not require opening the Live Ops recovery panel.

`admin_fade_sounds` starts a three-second fade and captures its generation. Its snapshot contains a monotonically increasing generation, mode, optional fade start/duration, fade starting level, and current server time. Clients combine server progress with local time since receipt and apply the same multiplier on top of each channel's level. Gain follows a uniform 60 dB reduction (exponential amplitude) with 25 ms browser updates, leaving the sound effectively silent before final Stop. Repeated Fade starts from the current multiplier. At completion the backend stops shared-media playback, ends an active black-box presentation, and emits `stop_sound` for effects and the wheel.

Every later server playback command advances the generation synchronously before its first emit. Play/effect/spin restores normal output; Silence and transition recovery stops select stopped output; explicit shared-media Play/Pause/Stop cancels pending global completion. A sleeping fade checks its captured generation before stopping anything, so it cannot affect newer audio. Private admin preview follows the effective media volume without sharing its playback state with the room.

The host's normal «Начать обсуждение» broadcasts `sig1` once when the base timer
starts (including blitz/superblitz parts). The manual ten-second warning keeps
`sig2`; entry to «Ответ команды» broadcasts `sig3`, including direct early and
credit-repayment answers. Timer expiry itself does not advance the phase.
Starting supplementary or borrowed minutes keeps its existing behavior.

## Question packs

A pack contains 13 required sector directories named `01` through `13`. Each sector and every blitz part requires an author; city and a direct sibling author photo are optional. Question media remain under local `media/`. An optional root `intro.md` contains Markdown speech shown only to the admin through `pack_info`; media in that file are unsupported. An optional root `personal_questions.yaml` is a strict list of unique `{id, text}` objects; its plain text is sent only to the live host through a separate admin event.

Every top-level question and every blitz/superblitz part has a unique canonical UUID in frontmatter. IDs remain stable when wording or media are corrected. The ordered ID set identifies the pack in journal sessions, while a `question_opened` event points at the exact normal question or blitz part. Re-sending `admin_question` after reconnect does not create an opening event.

Supported question kinds are `normal`, `blitz`, and `superblitz`. Blitz variants contain three nested parts, also named `01` through `03`. Optional strict `blackbox: true|false` metadata can mark a normal question, a whole blitz/superblitz from its top-level file, or an individual nested part.

The parser validates required sectors and sections, section order, media existence and usage, supported extensions, local media-path containment, and blitz structure. Extra two-digit numeric sector directories are rejected; named root-level auxiliary directories are ignored. It intentionally supports only simple `key: value` frontmatter rather than the full YAML language. The authoring contract and validator usage are documented in `docs/QUESTION_PACKS.md`.

`backend/pack_studio/` is separate local authoring tooling, not part of the
production runtime or containers. The root `pack-studio` launcher requires
explicit non-overlapping source/output directories, binds its FastAPI UI only
to `127.0.0.1`, and exposes filesystem-backed image variants only through
opaque discovered asset IDs plus a random session token. It reuses
`parse_question_pack` for discovery and final validation. Candidate files live
in a process-temporary cache; output preserves every relative filename and
extension, stores only the selected bytes plus `.chgka-pack-studio.json`, and
is rebuilt atomically from source. The manifest contains no absolute source
path, and each decision is restored only while its source-image SHA-256 still
matches. Source `.git` metadata and an old Studio marker are deliberately not
hashed or copied into deploy-output. Pillow is therefore a local/CI tools
dependency, not a production backend dependency.

Every Studio response also projects a warning-only budget for the bytes that
are currently present in output: decided candidate/original bytes plus original
bytes for pending images. The UI shows total image size, the largest selected
asset and sequential transfer time at 1 Mbit/s. A selected file above 1 MiB or
the selected image set above 10 MiB is highlighted but never changes review or
build eligibility; visual correctness can still justify an original.

The repository `fixtures/sample_questions` pack contains the user's reviewed
Pack Studio recommendations as ordinary source images, not as a Studio output
directory: its 12 author photos use the selected compact JPEGs, while its five
already-small question images retain their original bytes. The Studio manifest
is deliberately absent. Runtime parsing and serving do not compress or resize
pack media, so another pack remains fully controlled by its authoring workflow.

## Static frontend asset delivery

Vite computes one deterministic SHA-256-derived fingerprint from every file
under `frontend/public/images` and `frontend/public/sounds`. Runtime URLs built
through `currentAppPath` include that fingerprint as `?v=`, so a changed
built-in image or sound always has a new browser cache key without a manual
release variable. Container Nginx gives only those versioned public URLs and
Vite's content-hashed `/assets/` a one-year `immutable` policy; unversioned
public URLs remain `no-cache`, and HTML is never made immutable. Vite Preview
mirrors this policy for reproducible benchmark comparisons.

Production Nginx gzip-compresses textual JS/CSS/JSON/XML/SVG responses while
leaving images, audio and video byte-identical. The local performance harness
builds and runs these exact production backend/frontend images, records
protocol/encoding/cache headers and cleans its isolated containers, network
and SQLite directory after every sample.

The two 2000×2000 table PNGs are stored as pixel-identical lossless WebP. Each
state additionally has lossless `800`, `1200` and `1600` px variants. The
`2000w` file remains both normal `src` fallback and the highest-density
candidate; `srcset`/`sizes` let the browser account for the rendered slot, DPR
and zoom without downloading every variant. Width/height attributes preserve
the square intrinsic ratio before the selected file loads.

The wheel sound is the only built-in audio fetched eagerly, matching its
previous early `Audio` construction: a normal cacheable fetch creates a
page-local Blob URL, avoiding Chromium's repeated full media Range transfer on
reload. If the spin beats preload, playback falls back to the versioned direct
URL. Playback waits for metadata before applying the server-derived seek; a
finite track duration is used to wrap the offset for looped playback. Other
effects remain event-loaded. Question-pack media and temporary backend tokens
use the separate prioritized flow below rather than this static cache layer.

Markdown is converted to HTML on the backend and then sanitized through a strict allowlist. Safe formatting and links remain available; executable/embedded content, event/style attributes, unsafe URL schemes, and raw image elements are removed. Generated `span.media-placeholder[data-media-ref]` elements remain available to the managed admin media flow.

## Black-box presentation

The pack is authoritative for whether the current normal question or blitz part offers black-box controls. `pack_info` contains separate top-level/part flags, while `admin_question.blackbox` contains the effective flag for the exact current reading context. Players never choose or infer this state.

`admin_start_blackbox` is allowed only for an enabled question in `QUESTION_READING`. The synchronous transition removes shared media, advances a monotonic presentation generation, stores the start timestamp, restores normal shared sound output, and broadcasts the public reconnect-aware timeline. Every client plays the static `/sounds/yashik.ogg`; players see `/images/blackbox.png`, while the host retains the question card, dedicated Stop, and a countdown based on the measured static-track duration (31.563 seconds), server serialization time, and local receipt time. Discussion and new shared-media presentation are guarded until the black box ends.

The authenticated host reports natural completion with the current generation. Dedicated Stop clears only the black-box presentation; global Silence clears it immediately, and Fade keeps the image/music active through the three-second curve and clears it only at completion. Stale completion/stop commands cannot affect a later start. Every ending returns players to the normal game table and never restores the shared media replaced at start. Live Ops/reset operations also clear and invalidate this state.

## Media flow

The parser recognizes images, audio, and video. Each Markdown occurrence receives an opaque `media_ref`, source section, and order. A file referenced in both question and answer therefore has two different references. Question HTML contains only the opaque reference; paths and inferred types are not trusted from the browser.

Author photos are deliberately separate from managed question media. Every real pack photo is registered by SHA-256 at pack load; the flat intro snapshot exposes only the current sector's ordered author cards with sector, slot, name, city, `has_photo` and optional content ID, while filesystem paths remain in `QuestionPack`. `GET /author-assets/{sha256}` serves registered photos with a one-year immutable policy because every admitted client may already see them in intro. The legacy slide-bound `GET /intro/author-photo/{sector}/{slot}` remains a guarded fallback. Normal questions have slot 1; blitz variants map slots 1–3 to their nested parts. Missing/failed photos independently use the static generated fallback. The special sector 13 never requests an author photo.

After the start slide is fully loaded, each active admitted browser first asks
the browser to fetch the one responsive table candidate appropriate for its
viewport/DPR. Only after that request settles does it consume the author-photo
manifest with concurrency two. Neither queue gates intro controls; the author
queue is aborted when the client leaves intro or selected-round media becomes
urgent, while an in-flight table request may finish for the immediately next
screen. A later table/intro/author presentation uses the same stable URL and
ordinary HTTP cache; an abort, eviction or failed fetch simply falls back to
normal image loading.

Question-reading author cards reuse the managed presentation boundary without entering the ordinary attachment catalog. On every admin-only `admin_question` emitted in `QUESTION_READING`, the backend pre-resolves one special `presentation_kind: author` token for the exact normal question or current blitz/superblitz part. The token is bound to the round key, spin generation, question UUID, scope, author metadata, optional pack photo and expiry. It is absent outside reading, cannot be selected through `admin_resolve_media`, and is never reachable through `Следующее медиа`.

The host UI privately preselects that token in the existing media panel. `admin_share_media` may publish it only during reading; the public `shared_media` projection carries the opaque token plus safe author name/city/asset flags, never a filesystem path, internal media reference or filename. This makes the card reconnect-safe for players and host. Missing photos render the static fallback, while sector 13 renders the existing static special image without an author caption. Hiding preserves the private token for a same-question re-show, but discussion, early answer, credit-repayment answer, black-box replacement, part/round change and spin invalidation remove or reject public presentation. Ordinary shared question media retains its previous lifecycle.

The managed image/audio/video flow is:

1. `admin_question` sends the admin the current round/part HTML and admin-only media descriptors.
2. The admin UI automatically resolves current image refs through `admin_resolve_media` and renders their temporary URLs as compact inline thumbnails. Audio and video refs remain click-to-resolve placeholders; video gets a private browser-controlled preview in the existing media block.
3. The backend looks each requested reference up in the current catalog and creates a temporary `media_id` token.
4. The token is bound to its expiry, spin generation, sector/kind/part, round/part scope, section, exact reference, type, name, and file. The same validation runs on share, playback commands, and `GET /media/{media_id}`.
5. Clicking an inline thumbnail only selects the same private token in the existing admin media block. `admin_share_media` remains the explicit action that puts an image or stopped audio/video item into shared presentation state. The public serializer removes the internal reference, section, and filename; clients receive only the type/token/playback/sequence fields and fetch the file from the backend origin.
6. Audio/video play/pause/stop actions mutate server-authoritative playback state. `state_update` includes the stored position, playback start timestamp, serialization time, and playback generation so current and reconnecting clients align their local media elements.
7. If the current source section has another ordered attachment, an explicit host-only next action asks the backend to derive it from the current shared token. The replacement cannot cross round/part scope or source section, does not wrap, and puts playable media into stopped state.
8. Natural completion is reported only by the synchronized admin element with the current media id and playback generation. The backend rejects stale completions, records stopped position zero, and keeps the media visible; it never automatically advances or hides it.

When spin starts, the backend already knows `playing_sector` and emits opaque
tokens only for media belonging to that exact top-level round/first blitz part.
Those tokens carry the expected round key and current `spin_id`, are valid
during that spin and after opening the same round, and are rejected after a
different spin/context. Active admitted clients fetch them with concurrency
three while the wheel runs. Admin inline resolution, selection and sharing
reuse the same token URL; `/media/{token}` is private immutable for ten minutes,
so browser cache can reuse accepted bytes. Prefetch failure never changes the
existing on-demand render fallback, and future/unselected question content is
not included in the manifest.

The selected-round catalog deliberately includes answer and other section
media. Admitted players receive usable bytes before the host presents them;
they could inspect those bytes through browser tools. This is the user's
explicitly accepted trade-off for a trusted friends-only game on weak networks
(reaffirmed 2026-10-31), not an anti-cheating guarantee. Question/answer HTML
remains admin-only, and unselected questions are not prefetched.

Players receive no native playback controls. Browser autoplay restrictions are handled by a local permission button, which does not change server playback state. Stop and natural completion reset audio/video to the beginning while keeping it visible; hide removes it. Shared audio/video participates in the global server-synchronized sound fade; private preview does not. A shared token remains fetchable beyond the normal ten-minute private TTL only while it is the exact active item in the exact current round/part context; hide, replacement, and context transitions revoke that exception. Inline image thumbnails and the larger media block reuse one private token and never change player presentation without the explicit share action. Duration extraction, server-side end timers, and automatic playlists remain out of scope.

## Persistence and concurrency

The history session list is paginated server-side in batches of 50, ordered
by `created_at DESC, id DESC`, within the selected mode filter. Responses
include `page`, `page_size`, `total` and `total_pages`; an out-of-range positive
page is clamped to the last available page. Filter changes reset to page one.
Request generations discard stale list/detail replies, including while a
session is being reclassified. Aggregates and complete session event detail
are independent of this list pagination.

The complete game-session/event journal is durable SQLite data at `CHGKA_DB_PATH`. The first journaled lobby event creates a session, game start/opening marks it active, final score marks it completed, reset closes it and starts a new session, and a host-ended unfinished meeting is marked `ended`. On process startup, an older lobby/active session is marked interrupted. Each accepted event is inserted and committed before its Socket.IO broadcast. The live 50-line log is only a projection of these durable events.

Sessions have one `regular|debug` mode. Development creates each new session as debug by default; production uses regular. The `/admin` waiting room shows the current mode as a normal pre-game choice; after start, the same correction control moves inside the collapsed Live Ops panel. Mode updates are sent separately from the public game-state contract and reset immediately restores the configured default. `/admin/history` has no separate current-mode control, but the host can correct the classification of any listed session. Its session list has server-side `regular|debug|all` filtering and defaults to regular, so a large number of recent debug sessions cannot displace regular games before frontend filtering. Both modes retain their full logs, but only question openings from regular sessions contribute to the aggregated played-question history. Repeated openings remain in the event log while the summary deduplicates by `question_id` and retains an open count. Personal-question history likewise starts only from regular `asked` events. Every `unasked` event points at one exact asked session/sequence, so it can cancel the current meeting mark after reset-to-intro rotates the journal without erasing any older independent regular fact. From `INTRO` through `GAME_OVER`, the host has one normally collapsed personal-question panel immediately above Live Ops: a single participant balance/recipient selector sits above an independently scrollable question list, and mark/unmark actions are not coupled to wheel animation. The current physical meeting's recipient snapshots and per-participant balance are process-local, survive reset-to-intro, and are cleared only by the full meeting-end lifecycle; participant identities are not linked across meetings.

All other mutable runtime data remains process-local. A backend restart still loses the current game state, players, connection/admin tokens, media tokens, volume, sound-control generation, and the live log projection. It does not resume an interrupted game from SQLite.

Admin authentication is also process-local. The backend accepts one active opaque token with a fixed, non-sliding TTL (12 hours by default); a new password login, explicit logout, expiry, or backend restart revokes the old session. The browser stores it in `localStorage` for reconnect, but the backend validates the token again for every privileged event. Player reconnect tokens keep their previous untimed in-memory lifecycle and never grant admin rights.

`AdminLoginLimiter` permits five failed password comparisons within 60 seconds
per source, then rejects new attempts for a fixed 60-second cooldown. Success
clears that source's failures; blocked requests do not extend the cooldown.
At most 4096 source records are retained. Token restore and authorized actions
do not pass through this limiter. Development uses the direct ASGI peer;
production uses only the validated `X-CHGKA-Client-IP` overwritten by container
Nginx from the host's overwritten `X-Real-IP`. Missing metadata falls back to
the Socket.IO SID. This assumes loopback-only frontend and internal backend;
devices behind one NAT share the password limit.

Both login forms share `useLoginRequest`/`createLoginRequest`: a pending
attempt ends on success, failure, connection loss or a 15-second response
timeout. Offline submits are not buffered, and no automatic retry can replay
an already accepted join. Token-based session restoration remains separate.
Shared audio/video applies the current volume in its React ref callback,
before playback effects run on each newly mounted source/type, including at
zero volume. Headless Chromium regression tests mount the real login, media,
history and host console components (including the host App composition) with
a controlled socket; `npm run test:browser` runs
locally and in CI, without a live game database.

Socket.IO handlers are asynchronous and can overlap. UI button disabling is not a concurrency boundary. Core game and recovery handlers therefore call synchronous transitions before their first network await. Repeated scoring is rejected by the changed phase, strategic timer actions validate the current timer generation before an atomic phase/bank mutation, intro navigation validates the expected slide index, and spin completion is accepted only for the current `spin_id`; reset and recovery cancellation both advance that generation.

## Deployment status

`docker-compose.yml` and the ordinary Dockerfiles remain development-only: they bind-mount source, keep SQLite in `./runtime-data`, run Uvicorn with `--reload`, and serve the Vite development server. The exact local preview origin `http://localhost:4173` allows a `/chgka/` production-like smoke through Vite's prefix-stripping proxy.

`docker-compose.production.yml` builds immutable backend and frontend images. The frontend is a multi-stage Node build served by an unprivileged Nginx process; the backend is one unprivileged Uvicorn process without reload or additional workers. Both containers use read-only roots, dropped Linux capabilities, `no-new-privileges`, health checks, restart policies and bounded `local` logging. Backend and frontend share the internal `app` network; only frontend also joins `edge` and publishes `127.0.0.1:18080`. Backend port `8000` is never published on the host.

The existing host Nginx remains the only listener on public `80/443` and terminates Certbot-managed TLS. Its exact `/chgka/` locations proxy to loopback frontend; container Nginx performs SPA fallback and strips the prefix only for Socket.IO, media and intro forwarding to unchanged backend routes. The host Socket.IO location applies per-IP handshake and connection limits. Exact validation of the externally configured HTTPS origin still protects both FastAPI CORS and Socket.IO; pathname separation is not an authorization boundary.

An optional host-Nginx demo-only policy replaces the full-game CHGKA include,
without changing application images. It proxies only the exact `/chgka/demo`
page and built-in assets/images/sounds; other CHGKA paths, including all backend
transports and question media, return uncached 404. Base-path redirects to the
demo are temporary and uncached. The operator's `set-public-mode.sh` switches
the include with a backup, syntax validation and reload/rollback; it needs sudo
and does not touch other sites. The external policy survives container updates.
An Nginx graceful reload does not immediately terminate existing WebSockets;
the release switch's backend replacement closes old game sessions. The current
public mode and release are recorded in `docs/CURRENT_STATE.md`.

The VPS stores immutable releases under `~/apps/chgka/releases`, points `current` at one release, and keeps the mode-`0600` env, read-only question pack, SQLite and backups outside release directories. SQLite online backup runs daily through the user crontab, verifies each copy with `PRAGMA quick_check`, and retains 30 days. Release transfer uses `git archive` over SSH rather than a GitHub private key on the VPS. Deployment/update/rollback are manual and documented in `deployment/README.md`; registry-based images, zero-downtime multi-worker operation and GitHub CD are not implemented.
