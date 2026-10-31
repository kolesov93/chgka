# Task 0046: review follow-up fixes

Branch: `task/review-fixes`.
Status: in progress (2026-10-31).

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

## Verification and acceptance

Pending implementation. Record regression tests, build results and the exact
focused smoke checklist here before handing the branch back to the user.
