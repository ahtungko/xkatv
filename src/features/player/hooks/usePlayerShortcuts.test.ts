import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Artplayer from 'artplayer'
import { usePlayerShortcuts } from './usePlayerShortcuts'

describe('usePlayerShortcuts', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  it('handles playback, speed, mute, fullscreen, episode switch, and help hotkeys', async () => {
    const art = {
      currentTime: 30,
      duration: 120,
      seek: 30,
      muted: false,
      fullscreen: false,
      fullscreenWeb: false,
      pip: false,
      playbackRate: 1,
      toggle: vi.fn(),
    }
    const playerRef = { current: art as unknown as Artplayer }
    const onPrevEpisode = vi.fn()
    const onNextEpisode = vi.fn()
    const onToggleHelp = vi.fn()
    const onNotice = vi.fn()

    function Harness() {
      usePlayerShortcuts({
        enabled: true,
        playerRef,
        isPipEnabled: true,
        canPrevEpisode: true,
        canNextEpisode: true,
        onPrevEpisode,
        onNextEpisode,
        onToggleHelp,
        onNotice,
      })
      return null
    }

    await act(async () => {
      root.render(createElement(Harness))
    })

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k' }))
    expect(art.toggle).toHaveBeenCalledTimes(1)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l' }))
    expect(art.seek).toBe(40)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }))
    expect(art.seek).toBe(20)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm' }))
    expect(art.muted).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: ']' }))
    expect(art.playbackRate).toBe(1.25)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '\\' }))
    expect(art.playbackRate).toBe(1)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f' }))
    expect(art.fullscreen).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w' }))
    expect(art.fullscreenWeb).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'N', shiftKey: true }))
    expect(onNextEpisode).toHaveBeenCalledTimes(1)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'P', shiftKey: true }))
    expect(onPrevEpisode).toHaveBeenCalledTimes(1)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '?', shiftKey: true }))
    expect(onToggleHelp).toHaveBeenCalledTimes(1)
  })

  it('ignores shortcuts when typing in an input element', async () => {
    const art = { toggle: vi.fn() }
    const playerRef = { current: art as unknown as Artplayer }
    const onToggleHelp = vi.fn()

    function Harness() {
      usePlayerShortcuts({
        enabled: true,
        playerRef,
        isPipEnabled: true,
        canPrevEpisode: false,
        canNextEpisode: false,
        onPrevEpisode: vi.fn(),
        onNextEpisode: vi.fn(),
        onToggleHelp,
      })
      return createElement('input', { id: 'chat-box' })
    }

    await act(async () => {
      root.render(createElement(Harness))
    })

    const input = container.querySelector('input')!
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: '?', shiftKey: true, bubbles: true }))
    expect(art.toggle).not.toHaveBeenCalled()
    expect(onToggleHelp).not.toHaveBeenCalled()
  })

  it('exits native and web fullscreen before opening shortcut help on ?', async () => {
    const art = { fullscreen: true, fullscreenWeb: true }
    const playerRef = { current: art as unknown as Artplayer }
    const onToggleHelp = vi.fn()

    function Harness() {
      usePlayerShortcuts({
        enabled: true,
        playerRef,
        isHelpOpen: false,
        isPipEnabled: true,
        canPrevEpisode: false,
        canNextEpisode: false,
        onPrevEpisode: vi.fn(),
        onNextEpisode: vi.fn(),
        onToggleHelp,
      })
      return null
    }

    await act(async () => {
      root.render(createElement(Harness))
    })

    window.dispatchEvent(new KeyboardEvent('keydown', { key: '?', shiftKey: true }))
    expect(art.fullscreen).toBe(false)
    expect(art.fullscreenWeb).toBe(false)
    expect(onToggleHelp).toHaveBeenCalledTimes(1)
  })
})
