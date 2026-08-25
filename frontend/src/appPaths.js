export function normalizeBasePath(value = '/') {
  if (typeof value !== 'string') return '/';

  const segments = value.trim().split('/').filter(Boolean);
  return segments.length ? `/${segments.join('/')}/` : '/';
}


export function appPath(path = '', basePath = '/') {
  const normalizedBase = normalizeBasePath(basePath);
  const suffix = typeof path === 'string'
    ? path.trim().replace(/^\/+|\/+$/g, '')
    : '';

  if (!suffix) return normalizedBase;
  return normalizedBase === '/' ? `/${suffix}` : `${normalizedBase}${suffix}`;
}


export const APP_BASE_PATH = normalizeBasePath(import.meta.env?.BASE_URL || '/');

const STATIC_ASSET_VERSION = typeof __CHGKA_STATIC_ASSET_VERSION__ === 'string'
  ? __CHGKA_STATIC_ASSET_VERSION__
  : '';


export function versionedAppPath(path = '', basePath = '/', version = '') {
  const resolved = appPath(path, basePath);
  const normalizedVersion = typeof version === 'string' ? version.trim() : '';
  if (!normalizedVersion) return resolved;
  const separator = resolved.includes('?') ? '&' : '?';
  return `${resolved}${separator}v=${encodeURIComponent(normalizedVersion)}`;
}


export function currentAppPath(path = '') {
  return versionedAppPath(path, APP_BASE_PATH, STATIC_ASSET_VERSION);
}
