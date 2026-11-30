import { useEffect, useRef } from 'react'
import type Artplayer from 'artplayer'

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const

export interface PlayerShortcutItem {
  keys: string[]
  label: string
  category: 'playback' | 'view' | 'navigation'
}

export const PLAYER_SHORTCUTS: PlayerShortcutItem[] = [
  { keys: ['Space', 'K'], label: '播放 / 暂停', category: 'playback' },
  { keys: ['←', '→'], label: '后退 / 快进 5 秒（播放器聚焦时）', category: 'playback' },
  { keys: ['J', 'L'], label: '后退 / 快进 10 秒', category: 'playback' },
  { keys: ['↑', '↓'], label: '增大 / 减小音量（播放器聚焦时）', category: 'playback' },
  { keys: ['M'], label: '静音 / 取消静音', category: 'playback' },
  { keys: ['[', ']'], label: '减速 / 加速播放倍率', category: 'playback' },
  { keys: ['\\'], label: '恢复 1.0x 正常倍速', category: 'playback' },
  { keys: ['F'], label: '切换系统全屏', category: 'view' },
  { keys: ['W'], label: '切换网页全屏', category: 'view' },
  { keys: ['P'], label: '切换画中画', category: 'view' },
  { keys: ['Shift + P'], label: '上一集', category: 'navigation' },
  { keys: ['Shift + N'], label: '下一集', category: 'navigation' },
  { keys: ['?'], label: '打开 / 关闭快捷键说明', category: 'navigation' },
]

export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (target.isContentEditable) return true
  return Boolean(target.closest('[contenteditable="true"], [role="textbox"]'))
}

interface UsePlayerShortcutsOptions {
  enabled: boolean
  playerRef: React.RefObject<Artplayer | null>
  isHelpOpen?: boolean
  isPlaybackLocked?: boolean
  isPipEnabled: boolean
  canPrevEpisode: boolean
  canNextEpisode: boolean
  onPrevEpisode: () => void
  onNextEpisode: () => void
  onToggleHelp: () => void
  onNotice?: (message: string) => void
}

export function exitPlayerFullscreen(art: Artplayer | null | undefined) {
  if (art?.fullscreen) art.fullscreen = false
  if (art?.fullscreenWeb) art.fullscreenWeb = false
  if (typeof document !== 'undefined' && document.fullscreenElement && document.exitFullscreen) {
    void document.exitFullscreen().catch(() => {})
  }
}

export function usePlayerShortcuts({
  enabled,
  playerRef,
  isHelpOpen = false,
  isPlaybackLocked = false,
  isPipEnabled,
  canPrevEpisode,
  canNextEpisode,
  onPrevEpisode,
  onNextEpisode,
  onToggleHelp,
  onNotice,
}: UsePlayerShortcutsOptions) {
  const callbacksRef = useRef({
    isHelpOpen,
    isPlaybackLocked,
    isPipEnabled,
    canPrevEpisode,
    canNextEpisode,
    onPrevEpisode,
    onNextEpisode,
    onToggleHelp,
    onNotice,
  })

  useEffect(() => {
    callbacksRef.current = {
      isHelpOpen,
      isPlaybackLocked,
      isPipEnabled,
      canPrevEpisode,
      canNextEpisode,
      onPrevEpisode,
      onNextEpisode,
      onToggleHelp,
      onNotice,
    }
  }, [
    isHelpOpen,
    isPlaybackLocked,
    isPipEnabled,
    canPrevEpisode,
    canNextEpisode,
    onPrevEpisode,
    onNextEpisode,
    onToggleHelp,
    onNotice,
  ])

  useEffect(() => {
    if (!enabled) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (isEditableEventTarget(event.target)) return

      const state = callbacksRef.current

      // '?' opens/closes shortcut cheatsheet; exit fullscreen first when opening
      // so the dialog portaled to document.body is actually visible.
      if (event.key === '?' || (event.shiftKey && event.code === 'Slash')) {
        event.preventDefault()
        if (!state.isHelpOpen) {
          exitPlayerFullscreen(playerRef.current)
        }
        state.onToggleHelp()
        return
      }

      // Skip player control hotkeys while any modal dialog is open
      if (document.querySelector('[role="dialog"]')) return

      const art = playerRef.current
      if (!art) return

      const key = event.key.toLowerCase()

      if (event.shiftKey && key === 'n') {
        if (!state.isPlaybackLocked && state.canNextEpisode) {
          event.preventDefault()
          state.onNextEpisode()
        }
        return
      }

      if (event.shiftKey && key === 'p') {
        if (!state.isPlaybackLocked && state.canPrevEpisode) {
          event.preventDefault()
          state.onPrevEpisode()
        }
        return
      }

      if (event.shiftKey) return

      switch (key) {
        case 'k':
          if (!state.isPlaybackLocked) {
            event.preventDefault()
            art.toggle()
          }
          break
        case 'j':
          if (!state.isPlaybackLocked) {
            event.preventDefault()
            art.seek = Math.max(0, (art.currentTime || 0) - 10)
            state.onNotice?.('后退 10 秒')
          }
          break
        case 'l':
          if (!state.isPlaybackLocked) {
            event.preventDefault()
            const duration = art.duration || Infinity
            art.seek = Math.min(duration, (art.currentTime || 0) + 10)
            state.onNotice?.('快进 10 秒')
          }
          break
        case 'm':
          event.preventDefault()
          art.muted = !art.muted
          state.onNotice?.(art.muted ? '已静音' : '已取消静音')
          break
        case 'f':
          event.preventDefault()
          art.fullscreen = !art.fullscreen
          break
        case 'w':
          event.preventDefault()
          art.fullscreenWeb = !art.fullscreenWeb
          break
        case 'p':
          if (state.isPipEnabled) {
            event.preventDefault()
            art.pip = !art.pip
          }
          break
        case '[':
        case ']': {
          if (state.isPlaybackLocked) break
          event.preventDefault()
          const current = art.playbackRate || 1
          let currentIndex = 2
          for (let i = 0; i < PLAYBACK_RATES.length; i++) {
            if (Math.abs(PLAYBACK_RATES[i] - current) < Math.abs(PLAYBACK_RATES[currentIndex] - current)) {
              currentIndex = i
            }
          }
          const nextIdx =
            key === ']'
              ? Math.min(PLAYBACK_RATES.length - 1, currentIndex + 1)
              : Math.max(0, currentIndex - 1)
          const nextRate = PLAYBACK_RATES[nextIdx]
          art.playbackRate = nextRate
          state.onNotice?.(`播放倍速 ${nextRate}x`)
          break
        }
        case '\\':
          if (!state.isPlaybackLocked) {
            event.preventDefault()
            art.playbackRate = 1
            state.onNotice?.('播放倍速 1x')
          }
          break
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [enabled, playerRef])
}
