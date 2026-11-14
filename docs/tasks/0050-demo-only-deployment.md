# Task 0050: deploy the accepted release with public demo-only access

Branch: `task/demo-only-deployment`, based on `main` (`1efc1f0`).
Status: prepared; awaiting the user's sudo activation before release switch,
2026-11-14.

## Scope and decisions

- Deploy exactly the committed `main` revision `1efc1f0ad84db10788fbcf77c0daa415e4c7e9b6`.
  The user reports green GitHub CI; read-only `ls-remote` confirms that revision.
- Temporary external host-Nginx policy: allow `/chgka/demo`, built-in assets,
  images and sounds; redirect `/chgka` and `/chgka/` to the demo with uncached
  302 responses. Deny all other CHGKA paths with uncached 404, including game
  logins, history, direct index.html, Socket.IO and private media endpoints.
- Keep the existing HTTPS server, other sites, origins, passwords, packs and
  database unchanged. Frontend stays bound only to host loopback; backend
  stays unpublished. This is deployment configuration, not an application fork.
- Work locally on configuration/tests. Transfer only the accepted application
  release and prepared deployment configuration. No development or tests on VPS;
  production build, pack validation, health checks and deployment smoke only.
- Host changes require the user's sudo terminal; never expose a sudo password
  or use Docker root privileges to bypass sudo. Prepare a narrowly scoped
  activator with a configuration backup and nginx validation/rollback.
- Do not switch the application until the public gate is confirmed. Back up
  SQLite before replacing containers; retain the old release/images for rollback.
- No push, automatic CD, question-pack replacement or application behavior changes.

## Baseline

- Local working tree was clean. Remote main matches the accepted revision.
- VPS `current` points to `releases/0ad784aca424`; both CHGKA containers are
  healthy. Frontend publishes only `127.0.0.1:18080`, backend has no host port.
- SSH works after the user added their key. Noninteractive sudo is unavailable.
- The existing HTTPS server includes `/etc/nginx/snippets/chgka-location.conf`;
  only that include proxies to CHGKA. Its replacement is isolated from other sites.
- Existing unrelated route baseline: `/` and `/movieclub/` return 401,
  `/podcasts/` returns 404. `/books/` and `/books/opds/` time out after 15 seconds
  before any change; this is not a CHGKA deployment regression.

## Verification

- Local real Nginx: syntax validation and 37 HTTP checks passed. Allowed demo
  and assets, temporary uncached redirects, forbidden game/backend routes,
  WebSocket Upgrade, HEAD/POST handling, encoded/traversal paths and unchanged
  unrelated routes were covered. The fixture was isolated from production.
- Frontend Nginx configuration test file (including two new policy guards)
  passed; `sh -n deployment/set-public-mode.sh` and `git diff --check` passed.
- Both production images for accepted revision `1efc1f0ad84d` built on VPS.
  The frontend clean install reports 0 vulnerabilities; Vite 8.2.4 build passed.
- The existing production pack passed the new backend validator in a separate
  temporary Compose project: 13 sectors, 19 authors, 6 parts, 9 media files,
  0 personal questions. That temporary validation project was removed.
- Active application, production env, public Nginx and database have not yet
  changed. Pending sudo activation, SQLite backup, release switch and public smoke.

## Smoke

После деплоя на production-адресе приложения:

1. Открой `/chgka/demo` в приватном окне: только стол и кнопка «Вращать», без
   логина. Обновление страницы работает, звук сам не включается.
2. Запусти волчок: он замедляется, музыка плавно затихает, через 10–20 секунд
   вращение заканчивается. Повторный запуск и «Остановить» работают. После
   переключения на другую вкладку и возврата звук и вращение не возобновляются.
3. Открой демо на телефоне: в портретной и альбомной ориентации стол и кнопка
   помещаются, звук и анимация работают.
4. Прямые `/chgka/play`, `/chgka/admin` и `/chgka/admin/history` возвращают 404;
   `/chgka/` ведёт на демо. Не нужно вводить production-пароль или начинать игру.

Автоматически дополнительно проверяются закрытые Socket.IO, question media,
intro/author endpoints, загрузка статики и сохранность маршрутов других сайтов.
