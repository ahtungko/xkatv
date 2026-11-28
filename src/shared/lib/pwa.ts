import { toast } from 'sonner'

const DEFAULT_UPDATE_INTERVAL_MS = 30 * 60 * 1000
const DEFAULT_BUILD_ID_TIMEOUT_MS = 500
const UPDATE_TOAST_ID = 'pwa-update-available'

export interface PwaUpdateNotifier {
  showUpdatePrompt: (onConfirm: () => void) => void
  dismissUpdatePrompt?: () => void
}

export interface RegisterPwaOptions {
  swUrl?: string
  enabled?: boolean
  updateIntervalMs?: number
  currentBuildId?: string
  buildIdTimeoutMs?: number
  notifier?: PwaUpdateNotifier
  reloadFn?: () => void
  onError?: (error: unknown) => void
}

const defaultNotifier: PwaUpdateNotifier = {
  showUpdatePrompt: onConfirm => {
    toast('发现新版本', {
      id: UPDATE_TOAST_ID,
      description: '新版本已准备就绪，刷新页面即可应用更新。',
      duration: Infinity,
      action: {
        label: '立即刷新',
        onClick: onConfirm,
      },
    })
  },
  dismissUpdatePrompt: () => {
    toast.dismiss(UPDATE_TOAST_ID)
  },
}

function collectCurrentPageCacheUrls(): string[] {
  const urls = new Set<string>(['/index.html', '/runtime-config.js'])
  if (typeof window === 'undefined') return Array.from(urls)

  const origin = window.location.origin
  const addIfAsset = (rawUrl: string | null | undefined) => {
    if (!rawUrl) return
    try {
      const parsed = new URL(rawUrl, origin)
      if (parsed.origin === origin && parsed.pathname.startsWith('/assets/')) {
        urls.add(`${parsed.pathname}${parsed.search}`)
      }
    } catch {
      /* 忽略非法资源地址 */
    }
  }

  if (typeof document !== 'undefined') {
    for (const el of document.querySelectorAll('script[src], link[href]')) {
      addIfAsset(el.getAttribute('src') ?? el.getAttribute('href'))
    }
  }

  if (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
    for (const entry of performance.getEntriesByType('resource')) {
      addIfAsset(entry.name)
    }
  }

  return Array.from(urls)
}

function queryWorkerBuildId(worker: ServiceWorker, timeoutMs: number): Promise<string | null> {
  if (typeof MessageChannel === 'undefined') {
    return Promise.resolve(null)
  }

  return new Promise(resolve => {
    let settled = false
    const channel = new MessageChannel()

    const finish = (value: string | null) => {
      if (settled) return
      settled = true
      window.clearTimeout(timerId)
      channel.port1.onmessage = null
      channel.port1.close()
      resolve(value)
    }

    const timerId = window.setTimeout(() => finish(null), timeoutMs)

    channel.port1.onmessage = event => {
      const data = event.data as { type?: unknown; buildId?: unknown } | null
      if (data && data.type === 'BUILD_ID' && typeof data.buildId === 'string') {
        finish(data.buildId)
      } else {
        finish(null)
      }
    }

    try {
      worker.postMessage({ type: 'GET_BUILD_ID' }, [channel.port2])
    } catch {
      finish(null)
    }
  })
}

/**
 * 注册 PWA Service Worker 并在检测到新版本等待激活时弹出刷新提示。
 */
export function registerPwa(options: RegisterPwaOptions = {}): () => void {
  const {
    swUrl = '/sw.js',
    enabled = import.meta.env.PROD,
    updateIntervalMs = DEFAULT_UPDATE_INTERVAL_MS,
    currentBuildId,
    buildIdTimeoutMs = DEFAULT_BUILD_ID_TIMEOUT_MS,
    notifier = defaultNotifier,
    reloadFn = () => window.location.reload(),
    onError,
  } = options

  if (
    !enabled ||
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator)
  ) {
    return () => {}
  }

  let disposed = false
  let reloading = false
  let registrationRef: ServiceWorkerRegistration | null = null
  let activePromptWorker: ServiceWorker | null = null
  let controllerActivatedExternally = false
  const handledWorkers = new WeakSet<ServiceWorker>()
  const promptedWorkers = new WeakSet<ServiceWorker>()
  const observedWorkers = new WeakSet<ServiceWorker>()
  const workerCleanups: Array<() => void> = []

  const container = navigator.serviceWorker

  const promptForWorker = (worker: ServiceWorker | null | undefined) => {
    if (!worker || disposed || promptedWorkers.has(worker)) return
    promptedWorkers.add(worker)
    activePromptWorker = worker
    controllerActivatedExternally = false

    notifier.showUpdatePrompt(() => {
      if (disposed || reloading) return

      const alreadyActivated =
        worker.state === 'activated' ||
        container.controller === worker ||
        (controllerActivatedExternally && activePromptWorker === worker)

      if (alreadyActivated) {
        reloading = true
        reloadFn()
        return
      }

      reloading = true
      worker.postMessage({ type: 'SKIP_WAITING' })
    })
  }

  const handleReadyWorker = (worker: ServiceWorker | null | undefined) => {
    if (!worker || disposed || handledWorkers.has(worker)) return
    handledWorkers.add(worker)

    if (!currentBuildId) {
      promptForWorker(worker)
      return
    }

    void queryWorkerBuildId(worker, buildIdTimeoutMs).then(workerBuildId => {
      if (disposed || worker.state === 'redundant') return

      if (workerBuildId && workerBuildId === currentBuildId) {
        notifier.dismissUpdatePrompt?.()
        if (worker.state !== 'activated' && container.controller !== worker) {
          worker.postMessage({
            type: 'SKIP_WAITING',
            migrateUrls: collectCurrentPageCacheUrls(),
          })
        }
        return
      }

      promptForWorker(worker)
    })
  }

  const handleControllerChange = () => {
    if (disposed) return
    if (reloading) {
      reloading = false
      reloadFn()
      return
    }
    if (activePromptWorker) {
      controllerActivatedExternally = true
    }
  }

  const observeInstallingWorker = (worker: ServiceWorker | null | undefined) => {
    if (!worker || disposed || observedWorkers.has(worker)) return
    observedWorkers.add(worker)

    if (worker.state === 'installed' && container.controller) {
      handleReadyWorker(registrationRef?.waiting ?? worker)
      return
    }

    const handleStateChange = () => {
      if (disposed) {
        worker.removeEventListener('statechange', handleStateChange)
        return
      }

      if (worker.state === 'installed' && container.controller) {
        handleReadyWorker(registrationRef?.waiting ?? worker)
      }

      if (worker.state === 'activated' || worker.state === 'redundant') {
        worker.removeEventListener('statechange', handleStateChange)
      }
    }

    worker.addEventListener('statechange', handleStateChange)
    workerCleanups.push(() => {
      worker.removeEventListener('statechange', handleStateChange)
    })
  }

  const handleUpdateFound = () => {
    observeInstallingWorker(registrationRef?.installing)
  }

  const checkForUpdates = () => {
    if (disposed || !registrationRef) return
    void registrationRef.update().catch(() => {
      /* 离线或网络波动时忽略轮询检查错误 */
    })
  }

  const handleVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      checkForUpdates()
    }
  }

  container.addEventListener('controllerchange', handleControllerChange)
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange)
  }

  const intervalId =
    updateIntervalMs > 0 ? window.setInterval(checkForUpdates, updateIntervalMs) : null

  void container
    .register(swUrl, { updateViaCache: 'none' })
    .then(registration => {
      if (disposed) return
      registrationRef = registration

      registration.addEventListener('updatefound', handleUpdateFound)

      if (registration.waiting && container.controller) {
        handleReadyWorker(registration.waiting)
      }

      if (registration.installing) {
        observeInstallingWorker(registration.installing)
      }
    })
    .catch(error => {
      onError?.(error)
    })

  return () => {
    disposed = true
    container.removeEventListener('controllerchange', handleControllerChange)
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
    if (registrationRef) {
      registrationRef.removeEventListener('updatefound', handleUpdateFound)
    }
    for (const cleanupWorker of workerCleanups) {
      cleanupWorker()
    }
    workerCleanups.length = 0
    if (intervalId !== null) {
      window.clearInterval(intervalId)
    }
  }
}
