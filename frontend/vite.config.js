import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { staticAssetVersion } from './staticAssetVersion.js'

function normalizeBasePath(value = '/') {
  const segments = String(value).trim().split('/').filter(Boolean)
  return segments.length ? `/${segments.join('/')}/` : '/'
}

const base = normalizeBasePath(process.env.VITE_BASE_PATH)
const basePrefix = base === '/' ? '' : base.slice(0, -1)
const previewBackendOrigin = process.env.VITE_PREVIEW_BACKEND_ORIGIN || 'http://localhost:8000'
const configDirectory = dirname(fileURLToPath(import.meta.url))
const assetVersion = staticAssetVersion(join(configDirectory, 'public'))
const immutableCacheControl = 'public, max-age=31536000, immutable'

function versionedStaticPreviewCache() {
  return {
    name: 'chgka-versioned-static-preview-cache',
    configurePreviewServer(server) {
      server.middlewares.use((request, response, next) => {
        const requestUrl = new URL(request.url || '/', 'http://localhost')
        const path = basePrefix && requestUrl.pathname.startsWith(basePrefix)
          ? requestUrl.pathname.slice(basePrefix.length)
          : requestUrl.pathname
        const isVersionedPublicAsset = /^\/(?:images|sounds)\//.test(path)
          && requestUrl.searchParams.get('v') === assetVersion
        const isHashedBuildAsset = /^\/assets\//.test(path)
        if (isVersionedPublicAsset || isHashedBuildAsset) {
          const setHeader = response.setHeader.bind(response)
          response.setHeader = (name, value) => {
            if (String(name).toLowerCase() === 'cache-control') {
              setHeader('Cache-Control', immutableCacheControl)
              return response
            }
            return setHeader(name, value)
          }
          response.setHeader('Cache-Control', immutableCacheControl)
        }
        next()
      })
    },
  }
}

function backendPreviewProxy(path) {
  return {
    target: previewBackendOrigin,
    changeOrigin: true,
    ws: path === 'socket.io',
    rewrite: (requestPath) => (
      basePrefix && requestPath.startsWith(basePrefix)
        ? requestPath.slice(basePrefix.length) || '/'
        : requestPath
    ),
  }
}

const previewProxy = Object.fromEntries(
  ['socket.io', 'media', 'intro', 'author-assets'].map((path) => [
    `${basePrefix}/${path}`,
    backendPreviewProxy(path),
  ]),
)

// https://vitejs.dev/config/
export default defineConfig({
  base,
  define: {
    __CHGKA_STATIC_ASSET_VERSION__: JSON.stringify(assetVersion),
  },
  plugins: [react(), versionedStaticPreviewCache()],
  server: {
    host: true, // Позволяет слушать на 0.0.0.0 (нужно для Docker)
    port: 5173
  },
  preview: {
    host: true,
    port: 4173,
    strictPort: true,
    proxy: previewProxy,
  }
})
