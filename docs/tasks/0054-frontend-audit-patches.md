# 0054 — Frontend dependency patches

Branch `codex/frontend-audit-patches`, based on `89f522c`.

## Goal and scope

The full npm audit on the merged tree reported three findings involving Vite,
engine.io-client and ws. Keep Vite on 8.2 and use compatible patch versions
for the existing Socket.IO client dependency chain. Preserve all CI checks,
game behavior, deployment settings and private content.

## Changes and checks on 2026-12-17

The Vite minimum and lockfile now use 8.2.6. Socket.IO's existing dependency
range allows engine.io-client 6.6.9, which accepts ws 8.23.3. All other
package versions remain unchanged. No overrides or audit exclusions were added.

- Node 24.13.0, clean `npm ci`, full `npm audit` with zero findings.
- 127 frontend tests and 48 Chromium tests passed. Both production builds
  passed for `/` and `/chgka/`.
- 367 tests passed under Python 3.14.6 with warnings treated as errors.
  Compose configuration and shell syntax checks also passed.

The dependency update adds no manual steps. The feature checks for tasks
0050, 0052 and 0053 remain separate.
