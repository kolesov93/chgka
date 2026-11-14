# Task 0049: frontend dependency audit fixes

Branch: `task/frontend-audit-fix`, based on `main` (`3adaf52`).
Status: merged into local `main` at the user's request on 2026-11-14.
Implementation: `10da601`. No push or deployment was performed.

## Goal and evidence

The user reported a failing GitHub CI `npm audit` step after the demo merge.
The original lockfile reproduced 3 findings: 1 moderate and 2 high, affecting
`postcss-selector-parser` 6.1.4, `source-map-js` 1.2.1 and Vite 8.2.0.
The first two arrive through Tailwind/PostCSS; all three are development/build
dependencies. Production serves the compiled frontend with Nginx, not Vite.
This is not a claim that the public site or developer machine was compromised.

## Scope and decisions

- Upgrade Vite to the patched 8.2.4 release, keeping the existing major/minor
  line. Raise the declared minimum to `^8.2.4` and regenerate the lockfile.
- Update transitive selector-parser/source-map-js within their parents'
  supported ranges; no new direct dependencies, overrides or forced upgrades.
- Keep the full CI audit gate. Do not suppress findings or use `--force`.
- Verify clean `npm ci`, full `npm audit`, frontend tests, browser regressions,
  and production builds for `/` and `/chgka/`.
- No game logic, backend, packs, production configuration, push or deployment
  changes. Development and checks stay local; no VPS work.

## Upstream references

- [Vite 8.2.4 release](https://github.com/vitejs/vite/releases/tag/v8.2.4)
- [PostCSS selector-parser advisory](https://github.com/advisories/GHSA-rj75-hqrm-r3gf)
- [source-map-js advisory](https://github.com/advisories/GHSA-68fv-2mgg-jv7q)
- [Vite filesystem advisory](https://github.com/advisories/GHSA-rq7h-c2jc-7f22)

## Verification

- Lockfile now resolves Vite 8.2.4, `postcss-selector-parser` 6.1.6 and
  `source-map-js` 1.2.2. Vite's raised dependency minimums also refresh PostCSS
  to 8.5.33 and Rolldown to 1.2.19 with their related packages/platform bindings.
  No application dependency or major-version upgrade, overrides or audit
  exclusions were introduced. The CI workflow is unchanged.
- Used temporary Node 24.22.3 via `npm exec --package=node@24`, matching the CI
  major version without changing the machine's system Node installation.
- Clean `npm ci`: passed. Full `npm audit --json`: **0 vulnerabilities**, down
  from the reproduced 3 findings; dev dependencies remain included.
- `npm test`: 122 tests passed across 31 files under Node 24.
- `npm run test:browser`: all 45 Chromium regressions passed, including actual
  production builds/routes under `/` and `/chgka/`, demo playback, host layout,
  media, history and login behavior.
- Explicit root and `/chgka/` production builds: passed on Vite 8.2.4 / Node 24.
- `git diff --check`: passed. No backend source changes; backend tests, Docker
  image builds and VPS operations were not run for this dependency-only fix.
- Read-only GitHub verification: remote `main` is `3adaf52` on 2026-11-14, so
  the demo merge was pushed. The provided screenshot reports its failed audit;
  CI for the new fix has not run remotely yet.
- Documented frontend dependency-volume renewal for local Docker acceptance:
  the existing anonymous `/app/node_modules` volume otherwise survives normal
  container recreation. No user containers or volumes were changed by this task.
- Merge follow-up: only task/handoff documentation changed after the verified
  implementation. Runtime code and dependencies remain identical to `10da601`;
  the merge requires no additional smoke steps. The user authorized the merge
  without separately reporting completion of the manual checklist below.

## Smoke

Обнови frontend-зависимости: из корня репозитория выполни
`docker compose up --build --force-recreate --renew-anon-volumes -d frontend`
(или `npm ci` в `frontend/`, если запускаешь без Docker). Обновляется только
frontend и его том зависимостей; пакет вопросов и база данных не затрагиваются.

1. Открой `/demo`: стол и кнопка «Вращать» отображаются. Запусти вращение:
   стрелка замедляется, звук затихает, затем можно запустить снова.
2. Открой `/play`, `/admin` и `/admin/history`: формы входа и оформление
   отображаются корректно; обновление страницы не даёт пустой экран или 404.

Полную игру заново прогонять не требуется: игровая логика не меняется.
