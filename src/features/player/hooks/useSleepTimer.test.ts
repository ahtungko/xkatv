import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatSleepCountdown, useSleepTimer } from './useSleepTimer'

describe('useSleepTimer', () => {
  let container: HTMLDivElement
  let root: ReturnType<typeof createRoot>
  let latest: ReturnType<typeof useSleepTimer>

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function mount(onExpired: () => void, onEndOfEpisode?: () => void) {
    function Harness() {
      latest = useSleepTimer({
        onCountdownExpired: onExpired,
        onEndOfEpisodeStopped: onEndOfEpisode,
      })
      return null
    }
    return act(async () => {
      root.render(createElement(Harness))
    })
  }

  it('formats countdown strings cleanly for minutes and hours', () => {
    expect(formatSleepCountdown(0)).toBe('0:00')
    expect(formatSleepCountdown(65)).toBe('1:05')
    expect(formatSleepCountdown(3661)).toBe('1:01:01')
  })

  it('counts down, supports extending, and triggers onCountdownExpired at zero', async () => {
    const onExpired = vi.fn()
    await mount(onExpired)

    await act(async () => {
      latest.startCountdown(1)
    })
    expect(latest.mode).toBe('countdown')
    expect(latest.remainingSeconds).toBe(60)

    await act(async () => {
      vi.advanceTimersByTime(30_000)
    })
    expect(latest.remainingSeconds).toBe(30)
    expect(onExpired).not.toHaveBeenCalled()

    await act(async () => {
      latest.extendCountdown(1)
    })
    expect(latest.remainingSeconds).toBe(90)

    await act(async () => {
      vi.advanceTimersByTime(91_000)
    })
    expect(onExpired).toHaveBeenCalledTimes(1)
    expect(latest.mode).toBe('off')
    expect(latest.isActive).toBe(false)
  })

  it('intercepts end-of-episode once and resets to off', async () => {
    const onExpired = vi.fn()
    const onEnd = vi.fn()
    await mount(onExpired, onEnd)

    expect(latest.consumeEndOfEpisode()).toBe(false)

    await act(async () => {
      latest.startEndOfEpisode()
    })
    expect(latest.mode).toBe('end_of_episode')

    let intercepted = false
    await act(async () => {
      intercepted = latest.consumeEndOfEpisode()
    })
    expect(intercepted).toBe(true)
    expect(onEnd).toHaveBeenCalledTimes(1)
    expect(latest.mode).toBe('off')
    expect(latest.consumeEndOfEpisode()).toBe(false)
  })

  it('temporarily disables looping during end-of-episode mode and restores it on cancel or completion', async () => {
    const art = { video: { loop: true }, option: { loop: true } }
    function LoopHarness() {
      latest = useSleepTimer({
        art,
        preferredLoop: true,
        onCountdownExpired: vi.fn(),
        onEndOfEpisodeStopped: vi.fn(),
      })
      return null
    }
    await act(async () => {
      root.render(createElement(LoopHarness))
    })
    expect(art.video.loop).toBe(true)

    await act(async () => {
      latest.startEndOfEpisode()
    })
    expect(art.video.loop).toBe(false)
    expect(art.option.loop).toBe(false)

    await act(async () => {
      latest.cancelTimer()
    })
    expect(art.video.loop).toBe(true)
    expect(art.option.loop).toBe(true)

    await act(async () => {
      latest.startEndOfEpisode()
    })
    expect(art.video.loop).toBe(false)

    await act(async () => {
      latest.consumeEndOfEpisode()
    })
    expect(art.video.loop).toBe(true)
    expect(art.option.loop).toBe(true)
  })
})
