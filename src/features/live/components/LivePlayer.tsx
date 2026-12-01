import { useEffect, useRef, useState, useCallback } from 'react'
import Artplayer from 'artplayer'
import type Hls from 'hls.js'
import type { LiveChannel } from '@/shared/types/live'
import { buildProxyRequestUrl } from '@/shared/config/api.config'
import { loadFullHlsConstructor } from '@/shared/lib/hls'
import { getLiveProxyUrl, useSettingStore } from '@/shared/store/settingStore'
import { Tv, RefreshCw, AlertCircle } from 'lucide-react'
import { Button } from '@/shared/components/ui/button'

interface LivePlayerProps {
  channel: LiveChannel | null
  className?: string
  reloadNonce?: number
  onPlaybackModeChange?: (mode: 'direct' | 'proxy') => void
}

type ArtplayerWithHls = Artplayer & {
  hls?: Hls
}

function isAlreadyProxiedUrl(url: string, proxyConfig: string): boolean {
  try {
    const base = typeof window !== 'undefined' ? window.location.href : 'http://localhost'
    const parsed = new URL(url, base)
    if (parsed.pathname === '/proxy' && parsed.searchParams.has('url')) {
      return true
    }
    const endpoints = proxyConfig
      .split(/[\n,]/)
      .map(s => s.trim())
      .filter(Boolean)
    for (const ep of endpoints) {
      const cleanEp = ep.replace('{url}', '')
      try {
        const epUrl = new URL(cleanEp, parsed.origin)
        if (parsed.origin === epUrl.origin && parsed.searchParams.has('url')) {
          return true
        }
      } catch {
        // Ignore malformed proxy entry
      }
    }
  } catch {
    return false
  }
  return false
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function createLiveHlsLoader(HlsClass: any, forceProxy: boolean): any {
  return class LiveHlsLoader extends HlsClass.DefaultConfig.loader {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    load(context: any, config: any, callbacks: any) {
      const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:'
      const originalUrl = context.url

      if (originalUrl && typeof originalUrl === 'string') {
        const proxyConfig = getLiveProxyUrl()
        const shouldProxyHttp = isHttps && originalUrl.startsWith('http://')
        const shouldProxyForced =
          forceProxy &&
          (originalUrl.startsWith('http://') || originalUrl.startsWith('https://')) &&
          !isAlreadyProxiedUrl(originalUrl, proxyConfig)

        if (shouldProxyHttp || shouldProxyForced) {
          context.url = buildProxyRequestUrl(originalUrl, proxyConfig)
        }
      }

      super.load(context, config, callbacks)
    }
  }
}

export function LivePlayer({
  channel,
  className,
  reloadNonce = 0,
  onPlaybackModeChange,
}: LivePlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const artRef = useRef<ArtplayerWithHls | null>(null)
  const onPlaybackModeChangeRef = useRef(onPlaybackModeChange)
  const [hasError, setHasError] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  useEffect(() => {
    onPlaybackModeChangeRef.current = onPlaybackModeChange
  }, [onPlaybackModeChange])

  const [retryAttempt, setRetryAttempt] = useState(0)
  const handleRetry = useCallback(() => {
    setRetryAttempt(attempt => attempt + 1)
  }, [])

  useEffect(() => {
    if (!containerRef.current) return

    setHasError(false)
    setErrorMessage('')

    const { playback } = useSettingStore.getState()
    const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:'
    const initialUsesProxy = Boolean(channel && isHttps && channel.url.startsWith('http://'))

    if (channel) {
      onPlaybackModeChangeRef.current?.(initialUsesProxy ? 'proxy' : 'direct')
    }

    const initialUrl = channel
      ? initialUsesProxy
        ? buildProxyRequestUrl(channel.url, getLiveProxyUrl())
        : channel.url
      : ''

    let isActive = true

    const fallbackToNativeHls = (video: HTMLMediaElement, player: Artplayer) => {
      if (video.canPlayType('application/vnd.apple.mpegurl')) {
        // Native HLS has no custom loader: nested resources must stay proxied.
        const nativeUrl = new URL(
          buildProxyRequestUrl(channel!.url, getLiveProxyUrl()),
          window.location.href,
        )
        nativeUrl.searchParams.set('native', '1')
        video.src = nativeUrl.href
      } else {
        player.notice.show = '当前浏览器不支持播放此直播流'
      }
    }

    const playM3u8 = (video: HTMLMediaElement, url: string, player: Artplayer) => {
      const playerWithHls = player as ArtplayerWithHls
      void (async () => {
        try {
          const HlsClass = await loadFullHlsConstructor()
          if (!isActive) return

          if (HlsClass.isSupported()) {
            const attachHls = (sourceUrl: string, forceProxy: boolean) => {
              if (!isActive) return
              if (playerWithHls.hls) {
                playerWithHls.hls.destroy()
              }

              const LiveLoader = createLiveHlsLoader(HlsClass, forceProxy)
              const hls = new HlsClass({
                enableWorker: true,
                lowLatencyMode: false,
                backBufferLength: 30,
                liveSyncDurationCount: 6,
                liveMaxLatencyDurationCount: 15,
                maxBufferLength: 30,
                maxMaxBufferLength: 60,
                maxBufferHole: 0.5,
                highBufferWatchdogPeriod: 2,
                loader: LiveLoader as unknown as typeof HlsClass.DefaultConfig.loader,
              })

              hls.loadSource(sourceUrl)
              hls.attachMedia(video)
              playerWithHls.hls = hls

              hls.on(HlsClass.Events.ERROR, (_event, data) => {
                if (!isActive) return
                if (data.fatal) {
                  switch (data.type) {
                    case HlsClass.ErrorTypes.NETWORK_ERROR: {
                      const proxyConfig = getLiveProxyUrl()
                      const canFallbackToProxy =
                        !forceProxy &&
                        Boolean(channel?.url?.startsWith('https://')) &&
                        Boolean(proxyConfig) &&
                        !isAlreadyProxiedUrl(sourceUrl, proxyConfig)

                      if (canFallbackToProxy && channel) {
                        console.warn(
                          '[LivePlayer] HTTPS 直连失败（可能受 CORS 限制），自动切换直播代理重试...',
                        )
                        onPlaybackModeChangeRef.current?.('proxy')
                        attachHls(buildProxyRequestUrl(channel.url, proxyConfig), true)
                        return
                      }

                      setHasError(true)
                      setErrorMessage('无法加载直播信号，请重试连接')
                      hls.destroy()
                      break
                    }
                    case HlsClass.ErrorTypes.MEDIA_ERROR:
                      console.warn('[LivePlayer] 遇到媒体错误，尝试恢复...', data)
                      hls.recoverMediaError()
                      break
                    default:
                      console.error('[LivePlayer] 严重播放错误:', data)
                      setHasError(true)
                      setErrorMessage('直播信号解析中断或源不可用')
                      hls.destroy()
                      break
                  }
                }
              })
            }

            attachHls(url, false)

            player.on('destroy', () => {
              playerWithHls.hls?.destroy()
            })
          } else {
            fallbackToNativeHls(video, player)
          }
        } catch (loadError) {
          if (!isActive) return
          console.error('[LivePlayer] 加载 HLS 播放内核失败:', loadError)
          if (video.canPlayType('application/vnd.apple.mpegurl')) {
            fallbackToNativeHls(video, player)
          } else {
            setHasError(true)
            setErrorMessage('播放内核加载失败，请重试连接')
          }
        }
      })()
    }

    const art = new Artplayer({
      container: containerRef.current,
      url: initialUrl,
      type: 'm3u8',
      isLive: true,
      autoplay: true,
      autoSize: false,
      autoMini: false,
      pip: playback.isPipEnabled,
      screenshot: false,
      setting: true,
      loop: false,
      flip: false,
      playbackRate: false,
      aspectRatio: true,
      fullscreen: true,
      fullscreenWeb: true,
      miniProgressBar: false,
      mutex: true,
      backdrop: true,
      playsInline: true,
      volume: playback.defaultVolume,
      theme: playback.playerThemeColor || '#ef4444',
      lang: 'zh-cn',
      moreVideoAttr: {
        crossOrigin: 'anonymous',
        playsInline: true,
      },
      customType: {
        m3u8: playM3u8,
        hls: playM3u8,
      },
    }) as ArtplayerWithHls

    art.on('error', err => {
      console.warn('[LivePlayer] Artplayer 错误:', err)
      setHasError(true)
      setErrorMessage('无法连接到该直播源或格式不支持')
    })

    artRef.current = art

    return () => {
      isActive = false
      if (artRef.current) {
        if (artRef.current.hls) {
          artRef.current.hls.destroy()
        }
        artRef.current.destroy()
        artRef.current = null
      }
    }
  }, [channel, retryAttempt, reloadNonce])

  return (
    <div className={`relative overflow-hidden bg-black ${className || ''}`}>
      <div ref={containerRef} className="size-full min-h-[220px]" />

      {!channel && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-zinc-950/90 p-6 text-center text-zinc-400">
          <div className="mb-3 flex size-14 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04]">
            <Tv className="size-7 opacity-75" />
          </div>
          <p className="text-sm font-medium text-zinc-200">请从频道列表选择直播频道</p>
          <p className="mt-1 text-xs text-zinc-500">支持台标预览、分类筛选与收藏常看频道</p>
        </div>
      )}

      {hasError && channel && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/90 p-6 text-center backdrop-blur-sm">
          <div className="mb-3 flex size-12 items-center justify-center rounded-2xl border border-red-500/30 bg-red-500/10 text-red-400">
            <AlertCircle className="size-6" />
          </div>
          <p className="text-sm font-semibold text-white">{errorMessage || '播放失败'}</p>
          <p className="mt-1 max-w-xs text-xs text-zinc-400">
            该频道信号可能已失效、存在地区限制，或代理节点暂时不可达
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={handleRetry}
            className="mt-4 gap-1.5 rounded-full border-zinc-700 bg-zinc-800/90 px-4 text-zinc-100 hover:bg-zinc-700 hover:text-white"
          >
            <RefreshCw className="size-3.5" />
            重试连接
          </Button>
        </div>
      )}
    </div>
  )
}
