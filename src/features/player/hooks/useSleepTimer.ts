import { useCallback, useEffect, useRef, useState } from 'react'

export type SleepTimerMode = 'off' | 'countdown' | 'end_of_episode'

export const SLEEP_TIMER_PRESETS = [15, 30, 45, 60, 90] as const

export function formatSleepCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.ceil(totalSeconds))
  const hours = Math.floor(safe / 3600)
  const mins = Math.floor((safe % 3600) / 60)
  const secs = safe % 60
  if (hours > 0) {
    return `${hours}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
  }
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

export interface SleepTimerPlayerLike {
  video?: { loop: boolean } | null
  option?: { loop?: boolean }
}

interface UseSleepTimerOptions {
  art?: SleepTimerPlayerLike | null
  preferredLoop?: boolean
  onCountdownExpired: () => void
  onEndOfEpisodeStopped?: () => void
}

export function useSleepTimer({
  art,
  preferredLoop = false,
  onCountdownExpired,
  onEndOfEpisodeStopped,
}: UseSleepTimerOptions) {
  const [mode, setMode] = useState<SleepTimerMode>('off')
  const [endsAt, setEndsAt] = useState<number | null>(null)
  const [remainingSeconds, setRemainingSeconds] = useState(0)

  const modeRef = useRef<SleepTimerMode>('off')
  const savedLoopRef = useRef<boolean | null>(null)
  const onExpiredRef = useRef(onCountdownExpired)
  const onEndOfEpisodeRef = useRef(onEndOfEpisodeStopped)

  useEffect(() => {
    modeRef.current = mode
  }, [mode])

  // Temporarily disable video looping while end-of-episode sleep mode is active so
  // the browser fires `ended`, then restore the prior loop state when leaving it.
  useEffect(() => {
    if (!art) return
    if (mode === 'end_of_episode') {
      if (savedLoopRef.current === null) {
        savedLoopRef.current = Boolean(art.video?.loop || preferredLoop)
      }
      if (art.video) art.video.loop = false
      if (art.option) art.option.loop = false
    } else if (savedLoopRef.current !== null) {
      const restoreLoop = savedLoopRef.current
      savedLoopRef.current = null
      if (art.video) art.video.loop = restoreLoop
      if (art.option) art.option.loop = restoreLoop
    }
  }, [art, mode, preferredLoop])

  useEffect(() => {
    onExpiredRef.current = onCountdownExpired
    onEndOfEpisodeRef.current = onEndOfEpisodeStopped
  }, [onCountdownExpired, onEndOfEpisodeStopped])

  const cancelTimer = useCallback(() => {
    modeRef.current = 'off'
    setMode('off')
    setEndsAt(null)
    setRemainingSeconds(0)
  }, [])

  const startCountdown = useCallback((minutes: number) => {
    const safeMinutes = Math.max(1, Math.min(480, Math.round(minutes)))
    const target = Date.now() + safeMinutes * 60_000
    modeRef.current = 'countdown'
    setMode('countdown')
    setEndsAt(target)
    setRemainingSeconds(safeMinutes * 60)
  }, [])

  const extendCountdown = useCallback((extraMinutes: number) => {
    setEndsAt(prev => {
      const base = prev && prev > Date.now() ? prev : Date.now()
      const next = base + extraMinutes * 60_000
      setRemainingSeconds(Math.max(1, Math.ceil((next - Date.now()) / 1000)))
      return next
    })
    modeRef.current = 'countdown'
    setMode('countdown')
  }, [])

  const startEndOfEpisode = useCallback(() => {
    modeRef.current = 'end_of_episode'
    setMode('end_of_episode')
    setEndsAt(null)
    setRemainingSeconds(0)
  }, [])

  /**
   * Called from video:ended. Returns true if sleep timer intercepted playback
   * (so caller should NOT auto-play the next episode).
   */
  const consumeEndOfEpisode = useCallback((): boolean => {
    if (modeRef.current !== 'end_of_episode') return false
    modeRef.current = 'off'
    setMode('off')
    setEndsAt(null)
    setRemainingSeconds(0)
    onEndOfEpisodeRef.current?.()
    return true
  }, [])

  useEffect(() => {
    if (mode !== 'countdown' || endsAt === null) return

    const tick = () => {
      const diffMs = endsAt - Date.now()
      if (diffMs <= 0) {
        modeRef.current = 'off'
        setMode('off')
        setEndsAt(null)
        setRemainingSeconds(0)
        onExpiredRef.current()
        return true
      }
      setRemainingSeconds(Math.ceil(diffMs / 1000))
      return false
    }

    if (tick()) return
    const interval = window.setInterval(() => {
      if (tick()) window.clearInterval(interval)
    }, 1000)

    return () => window.clearInterval(interval)
  }, [mode, endsAt])

  return {
    mode,
    isActive: mode !== 'off',
    remainingSeconds,
    formattedRemaining: mode === 'countdown' ? formatSleepCountdown(remainingSeconds) : '',
    startCountdown,
    extendCountdown,
    startEndOfEpisode,
    cancelTimer,
    consumeEndOfEpisode,
  }
}
