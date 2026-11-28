import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

type SwListener = (event: Record<string, unknown>) => void

interface MockResponse {
  ok: boolean
  status: number
  type: string
  body: string
  clone: () => MockResponse
}

function createMockResponse(body: string, init: Partial<MockResponse> = {}): MockResponse {
  const res: MockResponse = {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    type: init.type ?? 'basic',
    body,
    clone: () => createMockResponse(body, init),
  }
  return res
}

function loadServiceWorker(overrides?: {
  caches?: Record<string, unknown>
  fetch?: ReturnType<typeof vi.fn>
  buildAssets?: string[]
}) {
  const listeners = new Map<string, SwListener>()
  const skipWaiting = vi.fn()
  const claim = vi.fn().mockResolvedValue(undefined)
  const fetchMock = overrides?.fetch ?? vi.fn()

  const cacheStore = new Map<string, MockResponse>()
  const cacheObj = {
    addAll: vi.fn().mockResolvedValue(undefined),
    put: vi.fn(async (key: unknown, value: MockResponse) => {
      const normalized = typeof key === 'string' ? key : (key as { url: string }).url
      cacheStore.set(normalized, value)
    }),
  }

  const cachesMock = {
    open: vi.fn().mockResolvedValue(cacheObj),
    match: vi.fn(async (key: unknown) => {
      const normalized = typeof key === 'string' ? key : (key as { url: string }).url
      return cacheStore.get(normalized)
    }),
    keys: vi.fn().mockResolvedValue(['xkatv-old', 'xkatv-test']),
    delete: vi.fn().mockResolvedValue(true),
    ...overrides?.caches,
  }

  const selfMock = {
    location: { origin: 'https://example.com' },
    clients: { claim },
    skipWaiting,
    addEventListener: vi.fn((type: string, listener: SwListener) => {
      listeners.set(type, listener)
    }),
  }

  const templatePath = path.resolve(process.cwd(), 'scripts/sw.template.js')
  const source = readFileSync(templatePath, 'utf8')
    .replace(/__CACHE_VERSION__/g, 'xkatv-test')
    .replace(/__BUILD_ID__/g, '1.3.0+git.abc1234@2026-11-29T00:00:00.000Z')
    .replace(/__BUILD_ASSETS__/g, (overrides?.buildAssets ?? []).join(','))

  vm.runInNewContext(source, {
    self: selfMock,
    caches: cachesMock,
    fetch: fetchMock,
    URL,
    Response,
  })

  return {
    listeners,
    selfMock,
    cachesMock,
    cacheObj,
    cacheStore,
    fetchMock,
    skipWaiting,
    claim,
  }
}

describe('sw.template.js', () => {
  it('rejects install waitUntil when precaching fails so the existing worker is preserved', async () => {
    const precacheError = new Error('network error during precache')
    const { listeners, cacheObj } = loadServiceWorker()
    cacheObj.addAll.mockRejectedValueOnce(precacheError)

    let waitUntilPromise: Promise<unknown> | undefined
    listeners.get('install')?.({
      waitUntil: (promise: Promise<unknown>) => {
        waitUntilPromise = promise
      },
    })

    await expect(waitUntilPromise).rejects.toThrow('network error during precache')
  })

  it('does not call skipWaiting automatically during install', async () => {
    const { listeners, skipWaiting } = loadServiceWorker()

    let waitUntilPromise: Promise<unknown> | undefined
    listeners.get('install')?.({
      waitUntil: (promise: Promise<unknown>) => {
        waitUntilPromise = promise
      },
    })

    await waitUntilPromise
    expect(skipWaiting).not.toHaveBeenCalled()
  })

  it('cleans up stale caches on activate and supports SKIP_WAITING and GET_BUILD_ID messages', async () => {
    const { listeners, cachesMock, claim, skipWaiting } = loadServiceWorker()

    let waitUntilPromise: Promise<unknown> | undefined
    listeners.get('activate')?.({
      waitUntil: (promise: Promise<unknown>) => {
        waitUntilPromise = promise
      },
    })

    await waitUntilPromise
    expect(cachesMock.delete).toHaveBeenCalledWith('xkatv-old')
    expect(cachesMock.delete).not.toHaveBeenCalledWith('xkatv-test')
    expect(claim).toHaveBeenCalledTimes(1)

    listeners.get('message')?.({ data: { type: 'SKIP_WAITING' } })
    expect(skipWaiting).toHaveBeenCalledTimes(1)

    const replyPort = { postMessage: vi.fn() }
    listeners.get('message')?.({
      data: { type: 'GET_BUILD_ID' },
      ports: [replyPort],
    })
    expect(replyPort.postMessage).toHaveBeenCalledWith({
      type: 'BUILD_ID',
      buildId: '1.3.0+git.abc1234@2026-11-29T00:00:00.000Z',
    })
  })

  it('returns the live network response even when cache writes fail across all strategies', async () => {
    const quotaError = new Error('QuotaExceededError')
    const { listeners, cacheObj, fetchMock } = loadServiceWorker()
    cacheObj.put.mockRejectedValue(quotaError)

    // 1. Navigation request
    const navRes = createMockResponse('<html>live</html>')
    fetchMock.mockResolvedValueOnce(navRes)
    let navPromise: Promise<MockResponse> | undefined
    listeners.get('fetch')?.({
      request: { method: 'GET', url: 'https://example.com/favorites', mode: 'navigate' },
      respondWith: (p: Promise<MockResponse>) => {
        navPromise = p
      },
    })
    await expect(navPromise).resolves.toBe(navRes)

    // 2. Hashed asset (cache-first)
    const assetRes = createMockResponse('console.log(1)')
    fetchMock.mockResolvedValueOnce(assetRes)
    let assetPromise: Promise<MockResponse> | undefined
    listeners.get('fetch')?.({
      request: { method: 'GET', url: 'https://example.com/assets/app-123.js', mode: 'cors' },
      respondWith: (p: Promise<MockResponse>) => {
        assetPromise = p
      },
    })
    await expect(assetPromise).resolves.toBe(assetRes)

    // 3. Runtime config (network-first)
    const configRes = createMockResponse('window.__CONFIG__={}')
    fetchMock.mockResolvedValueOnce(configRes)
    let configPromise: Promise<MockResponse> | undefined
    listeners.get('fetch')?.({
      request: { method: 'GET', url: 'https://example.com/runtime-config.js', mode: 'no-cors' },
      respondWith: (p: Promise<MockResponse>) => {
        configPromise = p
      },
    })
    await expect(configPromise).resolves.toBe(configRes)
  })

  it('falls back to cached shell then offline page when navigation fails offline', async () => {
    const { listeners, cacheStore, fetchMock } = loadServiceWorker()
    fetchMock.mockRejectedValue(new Error('offline'))

    const offlineRes = createMockResponse('<html>offline</html>')
    cacheStore.set('/offline.html', offlineRes)

    let offlinePromise: Promise<MockResponse> | undefined
    listeners.get('fetch')?.({
      request: { method: 'GET', url: 'https://example.com/settings', mode: 'navigate' },
      respondWith: (p: Promise<MockResponse>) => {
        offlinePromise = p
      },
    })
    await expect(offlinePromise).resolves.toBe(offlineRes)

    const shellRes = createMockResponse('<html>shell</html>')
    cacheStore.set('/index.html', shellRes)

    let shellPromise: Promise<MockResponse> | undefined
    listeners.get('fetch')?.({
      request: { method: 'GET', url: 'https://example.com/settings', mode: 'navigate' },
      respondWith: (p: Promise<MockResponse>) => {
        shellPromise = p
      },
    })
    await expect(shellPromise).resolves.toBe(shellRes)
  })

  it('bypasses proxy, api, sw.js, streams, and cross-origin requests', () => {
    const { listeners } = loadServiceWorker()
    const bypassedUrls = [
      'https://example.com/api/accounts',
      'https://example.com/proxy?url=abc',
      'https://example.com/sw.js',
      'https://example.com/assets/live.m3u8',
      'https://other-origin.example/assets/app.js',
    ]

    for (const url of bypassedUrls) {
      const respondWith = vi.fn()
      listeners.get('fetch')?.({
        request: { method: 'GET', url, mode: 'cors' },
        respondWith,
      })
      expect(respondWith).not.toHaveBeenCalled()
    }
  })

  it('migrates current page shell and assets before skipWaiting so offline reload still works after activate deletes old caches', async () => {
    const normalizeKey = (key: unknown) => {
      const raw = typeof key === 'string' ? key : (key as { url: string }).url
      return new URL(raw, 'https://example.com').href
    }

    const stores = new Map<string, Map<string, MockResponse>>()
    const getOrCreateStore = (name: string) => {
      let store = stores.get(name)
      if (!store) {
        store = new Map<string, MockResponse>()
        stores.set(name, store)
      }
      return store
    }

    const oldStore = getOrCreateStore('xkatv-old')
    const newShell = createMockResponse('<html>v2 shell</html>')
    const newAsset = createMockResponse('console.log("v2")')
    const newConfig = createMockResponse('window.__CONFIG__={v:2}')
    const oldUnusedAsset = createMockResponse('console.log("v1")')

    oldStore.set(normalizeKey('/index.html'), newShell)
    oldStore.set(normalizeKey('/assets/index-v2.js'), newAsset)
    oldStore.set(normalizeKey('/runtime-config.js'), newConfig)
    oldStore.set(normalizeKey('/assets/index-v1.js'), oldUnusedAsset)

    const newStore = getOrCreateStore('xkatv-test')
    const offlinePage = createMockResponse('<html>offline</html>')
    newStore.set(normalizeKey('/offline.html'), offlinePage)

    const cachesMock = {
      open: vi.fn(async (name: string) => {
        const store = getOrCreateStore(name)
        return {
          addAll: vi.fn().mockResolvedValue(undefined),
          match: vi.fn(async (key: unknown) => store.get(normalizeKey(key))),
          put: vi.fn(async (key: unknown, value: MockResponse) => {
            store.set(normalizeKey(key), value)
          }),
        }
      }),
      keys: vi.fn(async () => Array.from(stores.keys())),
      delete: vi.fn(async (name: string) => stores.delete(name)),
      match: vi.fn(async (key: unknown) => {
        const normalized = normalizeKey(key)
        for (const store of stores.values()) {
          const hit = store.get(normalized)
          if (hit) return hit
        }
        return undefined
      }),
    }

    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'))
    const { listeners, skipWaiting } = loadServiceWorker({ caches: cachesMock, fetch: fetchMock })

    let messageWaitUntil: Promise<unknown> | undefined
    listeners.get('message')?.({
      data: {
        type: 'SKIP_WAITING',
        migrateUrls: [
          '/index.html',
          '/runtime-config.js',
          '/assets/index-v2.js',
          'https://other-origin.example/assets/evil.js',
        ],
      },
      waitUntil: (promise: Promise<unknown>) => {
        messageWaitUntil = promise
      },
    })

    await messageWaitUntil
    expect(skipWaiting).toHaveBeenCalledTimes(1)

    let activateWaitUntil: Promise<unknown> | undefined
    listeners.get('activate')?.({
      waitUntil: (promise: Promise<unknown>) => {
        activateWaitUntil = promise
      },
    })
    await activateWaitUntil

    expect(stores.has('xkatv-old')).toBe(false)
    expect(newStore.has(normalizeKey('/assets/index-v1.js'))).toBe(false)

    // Going offline immediately after silent activation still serves the migrated v2 app shell and JS.
    let navPromise: Promise<MockResponse> | undefined
    listeners.get('fetch')?.({
      request: { method: 'GET', url: 'https://example.com/favorites', mode: 'navigate' },
      respondWith: (p: Promise<MockResponse>) => {
        navPromise = p
      },
    })
    await expect(navPromise).resolves.toMatchObject({ body: '<html>v2 shell</html>' })

    let assetPromise: Promise<MockResponse> | undefined
    listeners.get('fetch')?.({
      request: { method: 'GET', url: 'https://example.com/assets/index-v2.js', mode: 'cors' },
      respondWith: (p: Promise<MockResponse>) => {
        assetPromise = p
      },
    })
    await expect(assetPromise).resolves.toMatchObject({ body: 'console.log("v2")' })
  })

  it('still calls skipWaiting when cache migration fails', async () => {
    const cachesMock = {
      open: vi.fn().mockRejectedValue(new Error('storage failure')),
      keys: vi.fn().mockResolvedValue(['xkatv-old']),
      delete: vi.fn().mockResolvedValue(true),
      match: vi.fn().mockResolvedValue(undefined),
    }

    const { listeners, skipWaiting } = loadServiceWorker({ caches: cachesMock })

    let messageWaitUntil: Promise<unknown> | undefined
    listeners.get('message')?.({
      data: {
        type: 'SKIP_WAITING',
        migrateUrls: ['/index.html', '/assets/index-v2.js'],
      },
      waitUntil: (promise: Promise<unknown>) => {
        messageWaitUntil = promise
      },
    })

    await messageWaitUntil
    expect(skipWaiting).toHaveBeenCalledTimes(1)
  })

  it('preserves lazy-loaded route assets that were still downloading during migration or cached before activate', async () => {
    const normalizeKey = (key: unknown) => {
      const raw = typeof key === 'string' ? key : (key as { url: string }).url
      return new URL(raw, 'https://example.com').href
    }

    const stores = new Map<string, Map<string, MockResponse>>()
    const getOrCreateStore = (name: string) => {
      let store = stores.get(name)
      if (!store) {
        store = new Map<string, MockResponse>()
        stores.set(name, store)
      }
      return store
    }

    const oldStore = getOrCreateStore('xkatv-old')
    oldStore.set(normalizeKey('/index.html'), createMockResponse('<html>v2 shell</html>'))
    oldStore.set(normalizeKey('/assets/index-v1.js'), createMockResponse('console.log("v1")'))

    const newStore = getOrCreateStore('xkatv-test')
    newStore.set(normalizeKey('/offline.html'), createMockResponse('<html>offline</html>'))

    const cachesMock = {
      open: vi.fn(async (name: string) => {
        const store = getOrCreateStore(name)
        return {
          addAll: vi.fn().mockResolvedValue(undefined),
          keys: vi.fn(async () => Array.from(store.keys()).map(url => ({ url }))),
          match: vi.fn(async (key: unknown) => store.get(normalizeKey(key))),
          put: vi.fn(async (key: unknown, value: MockResponse) => {
            store.set(normalizeKey(key), value)
          }),
        }
      }),
      keys: vi.fn(async () => Array.from(stores.keys())),
      delete: vi.fn(async (name: string) => stores.delete(name)),
      match: vi.fn(async (key: unknown) => {
        const normalized = normalizeKey(key)
        for (const store of stores.values()) {
          const hit = store.get(normalized)
          if (hit) return hit
        }
        return undefined
      }),
    }

    const lazyRouteResponse = createMockResponse('export default "LazyRoute-v2"')
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = typeof input === 'string' ? input : (input as { url: string }).url
      if (url === 'https://example.com/assets/LazyRoute-v2.js') {
        return lazyRouteResponse
      }
      throw new Error('offline')
    })

    const { listeners, skipWaiting } = loadServiceWorker({
      caches: cachesMock,
      fetch: fetchMock,
      buildAssets: ['/assets/LazyRoute-v2.js', '/assets/LateChunk-v2.js'],
    })

    // 1. LazyRoute-v2.js is in migrateUrls but still downloading (not in oldStore yet).
    let messageWaitUntil: Promise<unknown> | undefined
    listeners.get('message')?.({
      data: {
        type: 'SKIP_WAITING',
        migrateUrls: ['/index.html', '/assets/LazyRoute-v2.js'],
      },
      waitUntil: (promise: Promise<unknown>) => {
        messageWaitUntil = promise
      },
    })
    await messageWaitUntil
    expect(skipWaiting).toHaveBeenCalledTimes(1)

    // 2. Another current-build lazy chunk finishes into oldStore right before activate deletes it.
    oldStore.set(
      normalizeKey('/assets/LateChunk-v2.js'),
      createMockResponse('export default "LateChunk-v2"'),
    )

    let activateWaitUntil: Promise<unknown> | undefined
    listeners.get('activate')?.({
      waitUntil: (promise: Promise<unknown>) => {
        activateWaitUntil = promise
      },
    })
    await activateWaitUntil

    expect(stores.has('xkatv-old')).toBe(false)
    expect(newStore.has(normalizeKey('/assets/index-v1.js'))).toBe(false)

    // 3. Go fully offline: both LazyRoute-v2.js and LateChunk-v2.js are served from xkatv-test!
    fetchMock.mockRejectedValue(new Error('offline'))

    let lazyPromise: Promise<MockResponse> | undefined
    listeners.get('fetch')?.({
      request: { method: 'GET', url: 'https://example.com/assets/LazyRoute-v2.js', mode: 'cors' },
      respondWith: (p: Promise<MockResponse>) => {
        lazyPromise = p
      },
    })
    await expect(lazyPromise).resolves.toMatchObject({ body: 'export default "LazyRoute-v2"' })

    let latePromise: Promise<MockResponse> | undefined
    listeners.get('fetch')?.({
      request: { method: 'GET', url: 'https://example.com/assets/LateChunk-v2.js', mode: 'cors' },
      respondWith: (p: Promise<MockResponse>) => {
        latePromise = p
      },
    })
    await expect(latePromise).resolves.toMatchObject({ body: 'export default "LateChunk-v2"' })
  })
})
