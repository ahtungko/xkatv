import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@/app/styles/main.css'
import { ThemeProvider } from 'next-themes'
import AppRouter from './router'
import { AppErrorBoundary } from './router/AppErrorBoundary'
import { Toaster } from '@/shared/components/ui/sonner'
import { TooltipProvider } from '@/shared/components/ui/tooltip'

import { Analytics } from '@vercel/analytics/react'
import { SpeedInsights } from '@vercel/speed-insights/react'
import { PROJECT } from '@/shared/config/project'
import { getPublicEnv } from '@/shared/config/runtimeEnv'
import { registerPreloadRecovery } from '@/shared/lib/preloadRecovery'
import { registerPwa } from '@/shared/lib/pwa'

registerPreloadRecovery()
registerPwa({ currentBuildId: `${PROJECT.version}@${PROJECT.builtAt}` })

// Capture QR pairing before route/login navigation removes the query string.
try {
  const pin = new URLSearchParams(window.location.search).get('cast_pin')
  if (pin && /^\d{4}$/.test(pin)) {
    sessionStorage.setItem('tv_cast_intent', JSON.stringify({ pin, time: Date.now() }))
  }
} catch {
  /* Storage can be unavailable in private browsers. */
}

const root = document.getElementById('root')!

const app = (
  <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
    <TooltipProvider>
      <AppErrorBoundary>
        <AppRouter />
      </AppErrorBoundary>
      <Toaster richColors position="top-center" />
      {getPublicEnv('XKA_DISABLE_ANALYTICS') !== 'true' && (
        <>
          <Analytics />
          <SpeedInsights />
        </>
      )}
    </TooltipProvider>
  </ThemeProvider>
)

createRoot(root).render(import.meta.env.DEVELOPMENT ? <StrictMode>{app}</StrictMode> : app)
