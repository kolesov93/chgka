import React from 'react'
import ReactDOM from 'react-dom/client'
import { ENTRYPOINT_DEMO, entrypointDocumentTitle, resolveEntrypoint } from './entrypoint.js'
import './index.css'

// App imports the live Socket.IO singleton. Do not even load that module on
// the public demo route, including when this browser has saved game tokens.
const App = React.lazy(() => import('./App.jsx'))
const DemoScreen = React.lazy(() => import('./components/DemoScreen.jsx'))

const { entrypoint, canonicalPath } = resolveEntrypoint(window.location.pathname)
document.title = entrypointDocumentTitle(entrypoint)
if (window.location.pathname !== canonicalPath) {
  window.history.replaceState(
    window.history.state,
    '',
    `${canonicalPath}${window.location.search}${window.location.hash}`,
  )
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <React.Suspense fallback={<div role="status" className="min-h-screen bg-slate-900 p-8 text-slate-200">Загрузка…</div>}>
      {entrypoint === ENTRYPOINT_DEMO ? <DemoScreen /> : <App entrypoint={entrypoint} />}
    </React.Suspense>
  </React.StrictMode>,
)
