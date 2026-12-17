import { APP_BASE_PATH, appPath } from './appPaths.js';

export const ENTRYPOINT_PLAYER = 'player';
export const ENTRYPOINT_ADMIN = 'admin';
export const ENTRYPOINT_ADMIN_HISTORY = 'admin-history';
export const ENTRYPOINT_PLAYER_VIEW = 'player-view';
export const ENTRYPOINT_DEMO = 'demo';

export const PLAYER_ENTRY_PATH = appPath('play', APP_BASE_PATH);
export const ADMIN_ENTRY_PATH = appPath('admin', APP_BASE_PATH);
export const ADMIN_HISTORY_PATH = appPath('admin/history', APP_BASE_PATH);
export const PLAYER_VIEW_PATH = appPath('admin/player-view', APP_BASE_PATH);
export const DEMO_ENTRY_PATH = appPath('demo', APP_BASE_PATH);

const BASE_DOCUMENT_TITLE = 'Что? Где? Когда?';


export function entrypointDocumentTitle(entrypoint) {
  if (entrypoint === ENTRYPOINT_DEMO) return `${BASE_DOCUMENT_TITLE} — Демо`;
  if (entrypoint === ENTRYPOINT_ADMIN) return `${BASE_DOCUMENT_TITLE} — Ведущий`;
  if (entrypoint === ENTRYPOINT_PLAYER_VIEW) return `${BASE_DOCUMENT_TITLE} — Вид игрока`;
  if (entrypoint === ENTRYPOINT_ADMIN_HISTORY) {
    return `${BASE_DOCUMENT_TITLE} — История игр`;
  }
  return BASE_DOCUMENT_TITLE;
}


export function entrypointLoginSubtitle(entrypoint) {
  if (entrypoint === ENTRYPOINT_ADMIN) return '[ведущий]';
  if (entrypoint === ENTRYPOINT_ADMIN_HISTORY) return '[история игр]';
  return null;
}


export function isAdminEntrypoint(entrypoint) {
  return entrypoint === ENTRYPOINT_ADMIN || entrypoint === ENTRYPOINT_ADMIN_HISTORY;
}


export function resolveEntrypoint(pathname, basePath = APP_BASE_PATH) {
  const path = typeof pathname === 'string' ? pathname : '';
  const playerPath = appPath('play', basePath);
  const adminPath = appPath('admin', basePath);
  const adminHistoryPath = appPath('admin/history', basePath);
  const playerViewPath = appPath('admin/player-view', basePath);
  const demoPath = appPath('demo', basePath);

  if (path === demoPath || path === `${demoPath}/`) {
    return { entrypoint: ENTRYPOINT_DEMO, canonicalPath: demoPath };
  }
  if (path === playerViewPath || path === `${playerViewPath}/`) {
    return { entrypoint: ENTRYPOINT_PLAYER_VIEW, canonicalPath: playerViewPath };
  }

  if (path === adminHistoryPath || path === `${adminHistoryPath}/`) {
    return {
      entrypoint: ENTRYPOINT_ADMIN_HISTORY,
      canonicalPath: adminHistoryPath,
    };
  }
  if (path === adminPath || path === `${adminPath}/`) {
    return {
      entrypoint: ENTRYPOINT_ADMIN,
      canonicalPath: adminPath,
    };
  }
  if (path === playerPath || path === `${playerPath}/`) {
    return {
      entrypoint: ENTRYPOINT_PLAYER,
      canonicalPath: playerPath,
    };
  }
  return {
    entrypoint: ENTRYPOINT_PLAYER,
    canonicalPath: playerPath,
  };
}
