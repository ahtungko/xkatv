/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-function-type */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { LivePlayer } from './LivePlayer'

const mocks = vi.hoisted(() => ({
  options: [] as Record<string, any>[],
  listeners: [] as Function[],
  loadedSources: [] as string[],
  destroyed: vi.fn(),
  native: false,
}))
vi.mock('artplayer', () => ({
  default: class {
    constructor(options: Record<string, any>) {
      mocks.options.push(options)
    }
    on() {}
    destroy() {}
  },
}))
vi.mock('hls.js', () => ({
  default: class {
    static isSupported() {
      return !mocks.native
    }
    static DefaultConfig = { loader: class {} }
    static Events = { ERROR: 'error' }
    static ErrorTypes = { NETWORK_ERROR: 'network', MEDIA_ERROR: 'media' }
    loadSource(src: string) {
      mocks.loadedSources.push(src)
    }
    attachMedia() {}
    on(_event: string, listener: Function) {
      mocks.listeners.push(listener)
    }
    destroy = mocks.destroyed
  },
}))
const container = document.createElement('div')
let root: ReturnType<typeof createRoot>
afterEach(async () => {
  await act(async () => root.unmount())
  mocks.options.length = 0
  mocks.listeners.length = 0
  mocks.loadedSources.length = 0
  mocks.native = false
  vi.unstubAllGlobals()
})
async function mount(url = 'http://origin.test/live.m3u8') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(container)
  await act(async () =>
    root.render(
      createElement(LivePlayer, {
        channel: { id: '1', name: 'Live', group: '', url },
      }),
    ),
  )
}
it('exposes retry after a fatal manifest failure and recreates the player', async () => {
  await mount()
  await act(async () => {
    mocks.options[0].customType.m3u8(
      document.createElement('video'),
      'http://origin.test/live.m3u8',
      { on() {} },
    )
    await Promise.resolve()
  })
  await act(async () => mocks.listeners[0]('error', { fatal: true, type: 'network' }))
  expect(container.textContent).toContain('重试连接')
  await act(async () => container.querySelector('button')!.click())
  expect(mocks.options).toHaveLength(2)
  expect(container.textContent).not.toContain('重试连接')
})
it('requests recursive proxy rewriting for native HLS', async () => {
  mocks.native = true
  await mount()
  const video = { canPlayType: () => 'probably', src: '' }
  await act(async () => {
    mocks.options[0].customType.m3u8(video, 'http://origin.test/live.m3u8', {})
    await Promise.resolve()
  })
  const url = new URL(video.src)
  expect(url.searchParams.get('native')).toBe('1')
  expect(url.searchParams.get('url')).toBe('http://origin.test/live.m3u8')
})
it('automatically falls back to the live proxy when a direct HTTPS stream hits a fatal network/CORS error', async () => {
  await mount('https://cdn.qd.je/163189/ch8')
  await act(async () => {
    mocks.options[0].customType.m3u8(
      document.createElement('video'),
      'https://cdn.qd.je/163189/ch8',
      { on() {} },
    )
    await Promise.resolve()
  })

  expect(mocks.loadedSources).toEqual(['https://cdn.qd.je/163189/ch8'])

  // First fatal network error (e.g. CORS blocked) should auto-fallback to proxy without showing error UI
  await act(async () => mocks.listeners[0]('error', { fatal: true, type: 'network' }))
  expect(mocks.loadedSources).toHaveLength(2)
  expect(mocks.loadedSources[1]).toContain(encodeURIComponent('https://cdn.qd.je/163189/ch8'))
  expect(container.textContent).not.toContain('重试连接')

  // Second fatal network error on the proxied stream should expose retry UI
  await act(async () => mocks.listeners[1]('error', { fatal: true, type: 'network' }))
  expect(container.textContent).toContain('重试连接')
})
