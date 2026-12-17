# 0055 — Rehearsal improvements

Branch `codex/rehearsal-improvements`, based on `21ebbac`.

## Goal and scope

Address feedback from a local rehearsal on 2026-12-17. Add optional host reading steps with reminders and stronger focus, improve media on player screens, coordinate blitz and sector 13 cues, and offer short or TV-length (34–42 s) spins independently of journal mode. Preserve random sector selection, manual controls, live host authority, reconnect and audio settings. No changes to public deployment, real packs, history or credentials belong in this task.

## Decisions and verification

- The host can mark a block as read and override a reminder. The selected
  superblitz player precedes the shared introduction. Review media are
  tracked separately. A full reload clears manual marks and previously
  hidden media history. Active broadcasts are recognized again.
- Audio leaves the table visible. Images open in a local zoom viewer.
  Intermediate successes get one of three CC0 applause recordings. The
  next part gets a gong. Only a public sector 13 card starts its cue.
- An authorized host sets spin duration in the lobby or between rounds.
  The setting survives reconnects and resets until server restart.
  TV timing fits a single play of the existing wheel recording.
- Backend 380 passed. Frontend 132 passed. Chromium 56 passed.
  Root and /chgka/ builds, production images and Compose validation passed.
  Final subjective sound and reading checks remain with the host.

## Проверка на репетиции

1. Сравнить 5–10 и 34–42 с, дослушать длинное вращение до остановки.
2. В суперблице выбрать игрока, пройти подводку и вступление. Во второй части они не повторяются.
3. В блице пропустить картинку, проверить напоминание и «Всё равно начать». Послушать аплодисменты и гонг.
4. У игрока увеличить оценки киноклуба. На аудио ответа убедиться, что стол остаётся виден.
5. В 13-м секторе показать заставку дважды. Музыка должна прозвучать только при первом показе.
