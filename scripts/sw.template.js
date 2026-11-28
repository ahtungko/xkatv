const CACHE_VERSION = '__CACHE_VERSION__'
const BUILD_ID = '__BUILD_ID__'
const OFFLINE_URL = '/offline.html'
const SHELL_URL = '/index.html'
const BUILD_ASSET_PATHS = new Set(
  '__BUILD_ASSETS__'.split(',').filter(item => item.startsWith('/assets/')),
)

const PRECACHE_URLS = [
  OFFLINE_URL,
  '/site.webmanifest',
  '/favicon.svg',
  '/web-app-manifest-192x192.png',
  '/web-app-manifest-512x512.png',
]

const BYPASS_PREFIXES = ['/api/', '/proxy', '/.netlify/', '/sw.js']
const STREAM_EXTENSION_RE = /\.(m3u8|ts|m4s|mp4|mkv|flv)(\?|$)/i

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_VERSION).then(cache => cache.addAll(PRECACHE_URLS)))
})

self.addEventListener('activate', event => {
  event.waitUntil(
    preserveCurrentBuildAssets()
      .then(() => caches.keys())
      .then(keys =>
        Promise.all(keys.filter(key => key !== CACHE_VERSION).map(key => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  )
})

function resolveMigratableCacheKey(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return null
  try {
    const parsed = new URL(rawUrl, self.location.origin)
    if (parsed.origin !== self.location.origin) return null
    if (parsed.pathname === SHELL_URL) return SHELL_URL
    if (parsed.pathname === '/runtime-config.js' || parsed.pathname.startsWith('/assets/')) {
      return parsed.href
    }
    return null
  } catch {
    return null
  }
}

async function preserveCurrentBuildAssets() {
  if (BUILD_ASSET_PATHS.size === 0) return

  let targetCache
  let sourceCaches = []
  try {
    targetCache = await caches.open(CACHE_VERSION)
    const keys = await caches.keys()
    const oldKeys = keys.filter(key => key !== CACHE_VERSION).reverse()
    sourceCaches = await Promise.all(oldKeys.map(key => caches.open(key)))
  } catch {
    return
  }

  for (const sourceCache of sourceCaches) {
    if (typeof sourceCache.keys !== 'function' || typeof sourceCache.match !== 'function') continue
    try {
      const requests = await sourceCache.keys()
      for (const req of requests) {
        const rawUrl = typeof req === 'string' ? req : req && req.url
        if (!rawUrl) continue
        const parsed = new URL(rawUrl, self.location.origin)
        if (parsed.origin !== self.location.origin || !BUILD_ASSET_PATHS.has(parsed.pathname)) {
          continue
        }

        const cacheKey = parsed.href
        if (typeof targetCache.match === 'function') {
          const existing = await targetCache.match(cacheKey)
          if (existing) continue
        }

        const matched = await sourceCache.match(req)
        if (matched && matched.ok && matched.type === 'basic') {
          await targetCache.put(cacheKey, matched.clone())
        }
      }
    } catch {
      // 保留当前构建资源失败不应阻断 activate 清理旧缓存。
    }
  }
}

async function migrateCachedResources(urls) {
  if (!Array.isArray(urls) || urls.length === 0) return

  let targetCache
  let sourceCaches = []
  try {
    targetCache = await caches.open(CACHE_VERSION)
    const keys = await caches.keys()
    const oldKeys = keys.filter(key => key !== CACHE_VERSION).reverse()
    sourceCaches = await Promise.all(oldKeys.map(key => caches.open(key)))
  } catch {
    return
  }

  for (const rawUrl of urls) {
    const cacheKey = resolveMigratableCacheKey(rawUrl)
    if (!cacheKey) continue

    try {
      if (typeof targetCache.match === 'function') {
        const existing = await targetCache.match(cacheKey)
        if (existing) continue
      }

      let matched
      for (const sourceCache of sourceCaches) {
        if (typeof sourceCache.match !== 'function') continue
        matched = await sourceCache.match(cacheKey)
        if (matched) break
      }

      if (!matched) {
        const fetched = await fetch(cacheKey)
        if (fetched && fetched.ok && fetched.type === 'basic') {
          matched = fetched
        }
      }

      if (matched && matched.ok && matched.type === 'basic') {
        await targetCache.put(cacheKey, matched.clone())
      }
    } catch {
      // 迁移失败不应阻断新 Service Worker 激活。
    }
  }
}

self.addEventListener('message', event => {
  if (!event.data || typeof event.data !== 'object') return

  if (event.data.type === 'SKIP_WAITING') {
    const migrateUrls = Array.isArray(event.data.migrateUrls) ? event.data.migrateUrls : []
    if (migrateUrls.length === 0) {
      const result = self.skipWaiting()
      if (typeof event.waitUntil === 'function' && result) {
        event.waitUntil(result)
      }
      return
    }

    const task = migrateCachedResources(migrateUrls).finally(() => self.skipWaiting())
    if (typeof event.waitUntil === 'function') {
      event.waitUntil(task)
    }
    return
  }

  if (event.data.type === 'GET_BUILD_ID') {
    const replyPort = event.ports && event.ports[0]
    if (replyPort) {
      replyPort.postMessage({ type: 'BUILD_ID', buildId: BUILD_ID })
    }
  }
})

async function safeCacheMatch(key) {
  try {
    return await caches.match(key)
  } catch {
    return undefined
  }
}

async function safeCachePut(key, response) {
  try {
    const cache = await caches.open(CACHE_VERSION)
    await cache.put(key, response)
  } catch {
    // 缓存写入失败（如存储空间不足）不应阻断正常的网络响应。
  }
}

async function handleNavigation(request) {
  let response
  try {
    response = await fetch(request)
  } catch {
    const cachedShell = await safeCacheMatch(SHELL_URL)
    if (cachedShell) return cachedShell
    const offlinePage = await safeCacheMatch(OFFLINE_URL)
    if (offlinePage) return offlinePage
    return new Response('Offline', { status: 503, statusText: 'Service Unavailable' })
  }

  if (response && response.ok && response.type === 'basic') {
    await safeCachePut(SHELL_URL, response.clone())
  }
  return response
}

async function handleCacheFirst(request) {
  const cached = await safeCacheMatch(request)
  if (cached) return cached

  const response = await fetch(request)
  if (response && response.ok && response.type === 'basic') {
    await safeCachePut(request, response.clone())
  }
  return response
}

async function handleNetworkFirst(request) {
  let response
  try {
    response = await fetch(request)
  } catch (error) {
    const cached = await safeCacheMatch(request)
    if (cached) return cached
    throw error
  }

  if (response && response.ok && response.type === 'basic') {
    await safeCachePut(request, response.clone())
  }
  return response
}

self.addEventListener('fetch', event => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (BYPASS_PREFIXES.some(prefix => url.pathname.startsWith(prefix))) return
  if (STREAM_EXTENSION_RE.test(url.pathname)) return

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request))
    return
  }

  if (url.pathname === '/runtime-config.js') {
    event.respondWith(handleNetworkFirst(request))
    return
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(handleCacheFirst(request))
  }
})
