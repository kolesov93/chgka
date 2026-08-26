# Task 0045: compress built-in audio

Implemented on `task/audio-compression` and accepted with the combined
performance work; merged into `main` as `8a1ada8`.

## Goal

Reduce cold-client traffic from built-in music and effects without losing the
pre-compression files or choosing audio quality automatically.

## Decisions

- The user reviewed every track on a local A/B page at the same playback
  position.
- `sig1`, `sig2` and `sig3` use the reviewed MP3 96 Kbit/s candidates.
- `final`, `gong1`–`gong3`, `meeting`, `no1`–`no2`, `sector13`, `tea`,
  `volchok`, `yashik` and `yes1`–`yes2` use the reviewed stereo Ogg Opus
  64 Kbit/s VBR candidates.
- No normalization, channel conversion or runtime transcoding is introduced.
- Exact former public MP3 files remain under `assets/audio-originals/`, outside
  the frontend Docker build context. Only the selected encodings are public.
- Runtime paths live in one tested catalog. The intro and black-box countdowns
  follow the measured durations of the selected files.

## Verification

- The 16 former public files total `9 803 417` bytes.
- The 16 selected public files total `4 122 033` bytes: `5 681 384` bytes or
  `57.95%` less.
- Every selected file must decode without an FFmpeg error.
- Frontend tests assert the complete codec/path matrix, the public file set,
  the public-size budget and preservation of all originals.
- Backend/frontend tests, root and `/chgka/` builds, pack validation and the
  production frontend image must pass.

## Implementation verification

- All 16 archived files match the pre-task Git blobs by SHA-256.
- FFmpeg decodes all 16 selected runtime files with zero errors or warnings.
- After the reconnect follow-up, `326` backend tests and all `29` frontend
  test-files pass.
- Root and `/chgka/` Vite production builds pass; the built `dist/sounds`
  contains only the selected encodings and not the archived originals.
- Versioned preview responses return `audio/ogg` or `audio/mpeg` with one-year
  immutable cache headers and exact selected content lengths.
- The sample pack remains valid with 13 questions, 19 authors and 9 media.
- Exact Docker-image verification is deferred to the user smoke because the
  local Codex Docker command is blocked by the existing Snap `snap-confine`
  capability defect before Compose starts; no VPS was used.

## Reconnect follow-up

Smoke testing found that a player reconnecting during a spin restarted both
the local arrow transition and `volchok` loop. The spin now carries an
authoritative server start time, snapshot time, starting angle and public
generation. Both the Web Animations timeline and wheel audio seek to the
already elapsed point; reconnect during the second half also resumes from the
current fade level rather than returning to full volume.

Regression coverage checks the reconnect payload, elapsed/remaining animation
projection, exact final angle, looped audio offset, late-state clamping and
second-half fade level.

The user accepted the local result after the reconnect follow-up. Commit
`49ed73b` and the preceding tasks 0039–0045 were merged into `main` by
`8a1ada8`.

## Smoke checklist

This is the audio addendum to the combined tasks 0039–0044 smoke in
`docs/tasks/0044-performance-hardening.md`; it does not replace that
table/media/Pack Studio coverage and remains the release regression checklist.
Keep the same local stack running and perform the audio steps below before
`docker compose down`.

1. From the repository root start the ordinary local stack:

   ```bash
   docker compose up --build -d
   docker compose ps
   ```

   Both services must be `Up`.

2. Open `http://localhost:5173/admin` and `http://localhost:5173/play`, join the
   player, start the game and press `Запустить музыку`. Confirm on both clients
   that intro music starts cleanly and the host countdown begins near `1:28`.

3. Skip intro, force any ordinary sector and spin. Confirm on both clients that
   the wheel music starts immediately, loops without a gap, fades smoothly and
   stops at the end of the spin. During discussion, listen to the ten-second
   and answer signals; they must remain short and clean.

4. Disconnect the player before another spin, start the spin on the host and
   reconnect the player while the arrow is moving. The reconnected arrow must
   appear at the already elapsed position, remain aligned with the host and
   stop at the same moment. The wheel sound must continue from the matching
   position instead of restarting. Repeat once by reconnecting during the
   quieter second half: the sound must enter already faded and continue fading
   smoothly without a loud jump.

5. Score the answer and finish the round. Confirm that the verdict music and
   gong play on both clients and that volume, `Затухание 3 с` and
   `Выключить звук` still affect playback.

6. Force sector 09 and start the black box. Confirm that its music starts on
   both clients, the host countdown begins near `0:32`, and natural completion
   restores the table. Force sector 13 once and confirm its music also plays.

7. In Live Ops set the score to `5:5`, play and score one ordinary question,
   finish the round and complete the game. Confirm that final music plays on
   both clients. Reload the player and verify that the already cached built-in
   sounds do not visibly download again and the console has no media errors.

8. Stop the local stack when finished:

   ```bash
   docker compose down
   ```

Report which browser/phone was used and any track that clicks, truncates,
starts late or sounds audibly worse than on the review page.
