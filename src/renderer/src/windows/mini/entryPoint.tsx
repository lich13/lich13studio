import '@renderer/assets/styles/index.css'
import '@renderer/assets/styles/tailwind.css'
import '@renderer/tauri-shim'

import { loggerService } from '@logger'
import { initializeMobileCredentials } from '@renderer/services/mobile/credentials'
import { ensureLegacyCoreJsPolyfills } from '@renderer/services/mobile/webviewCompatibility'
import { ensureMemoryKeyv } from '@renderer/utils/memoryKeyv'
import { lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'

const MiniWindowApp = lazy(async () => {
  await ensureLegacyCoreJsPolyfills()
  await initializeMobileCredentials()
  return import('./MiniWindowApp')
})

loggerService.initWindowSource('MiniWindow')

ensureMemoryKeyv()

const root = createRoot(document.getElementById('root') as HTMLElement)
root.render(
  <Suspense fallback={null}>
    <MiniWindowApp />
  </Suspense>
)
