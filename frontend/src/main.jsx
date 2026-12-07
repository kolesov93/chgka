import React from 'react'
import ReactDOM from 'react-dom/client'
import { ENTRYPOINT_DEMO, ENTRYPOINT_PLAYER_VIEW, entrypointDocumentTitle, resolveEntrypoint } from './entrypoint.js'
import './index.css'

// App imports the live Socket.IO singleton. Do not even load that module on
// the demo or player mirror routes, even if the browser has saved game tokens.
const App = React.lazy(() => import('./App.jsx'))
const DemoScreen = React.lazy(() => import('./components/DemoScreen.jsx'))
const PlayerMirrorScreen = React.lazy(() => import('./components/PlayerMirrorScreen.jsx'))

const { entrypoint, canonicalPath } = resolveEntrypoint(window.location.pathname)
document.title = entrypointDocumentTitle(entrypoint)
if (window.location.pathname !== canonicalPath) {
  window.history.replaceState(
    window.history.state,
    '',
    `${canonicalPath}${window.location.search}${window.location.hash}`,
  )
}
const screen = entrypoint === ENTRYPOINT_DEMO ? <DemoScreen />
  : entrypoint === ENTRYPOINT_PLAYER_VIEW ? <PlayerMirrorScreen />
    : <App entrypoint={entrypoint} />

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <React.Suspense fallback={<div role="status" className="min-h-screen bg-slate-900 p-8 text-slate-200">Загрузка…</div>}>
      {screen}
    </React.Suspense>
  </React.StrictMode>,
)
