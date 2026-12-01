import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Star,
  Tv,
  Wifi,
} from 'lucide-react'
import { Button } from '@/shared/components/ui/button'
import { Badge } from '@/shared/components/ui/badge'
import { Switch } from '@/shared/components/ui/switch'
import { useLiveStore } from '@/shared/store/liveStore'
import { useAuthStore } from '@/shared/store/authStore'
import { useSettingStore } from '@/shared/store/settingStore'
import { setGlobalLiveStreamEnabled } from '../services/liveSettingService'
import { LivePlayer } from '../components/LivePlayer'
import { ChannelLogo } from '../components/ChannelLogo'
import { ChannelSidebar } from '../components/ChannelSidebar'
import { parseChannelMeta } from '../lib/channelMeta'
import type { LiveChannel } from '@/shared/types/live'
import { cn } from '@/shared/lib'
import { toast } from 'sonner'

const LIVE_SUBSCRIPTION_STALE_MS = 12 * 60 * 60 * 1000

export default function LiveView() {
  const {
    subscriptions,
    cachedChannels,
    favoriteChannelUrls,
    activeChannel,
    setActiveChannel,
    toggleFavoriteChannel,
    refreshAllSubscriptions,
    isLoading,
  } = useLiveStore()

  const isAdmin = useAuthStore(state => state.account?.role === 'admin')
  const isLiveStreamEnabled = useSettingStore(state => state.system.isLiveStreamEnabled)
  const [isTogglingGlobal, setIsTogglingGlobal] = useState(false)
  const [playbackMode, setPlaybackMode] = useState<'direct' | 'proxy'>('direct')
  const [reloadNonce, setReloadNonce] = useState(0)
  const [navChannels, setNavChannels] = useState<LiveChannel[]>(cachedChannels)
  const attemptedSignatureRef = useRef<string | null>(null)

  const handleFilteredChannelsChange = useCallback((list: LiveChannel[]) => {
    setNavChannels(list)
  }, [])

  // Auto select first channel if none active
  useEffect(() => {
    if (!activeChannel && cachedChannels.length > 0) {
      setActiveChannel(cachedChannels[0])
    }
  }, [activeChannel, cachedChannels, setActiveChannel])

  const subscriptionsSignature = useMemo(
    () =>
      subscriptions
        .filter(s => s.isEnabled)
        .map(s => `${s.id}:${s.url}`)
        .join('|'),
    [subscriptions],
  )

  // 首次进入、全站订阅同步到达、或缓存超过 12 小时时，自动拉取并刷新已启用订阅
  useEffect(() => {
    const state = useLiveStore.getState()
    if (state.isLoading) return

    if (state.subscriptions.length === 0) {
      if (state.cachedChannels.length === 0 && attemptedSignatureRef.current !== '__empty__') {
        attemptedSignatureRef.current = '__empty__'
        void state.initializeEnvSubscriptions()
      }
      return
    }

    const enabledSubs = state.subscriptions.filter(s => s.isEnabled)
    if (enabledSubs.length === 0) return

    const now = Date.now()
    const needsRefresh = enabledSubs.some(sub => {
      if ((sub.channels?.length ?? 0) === 0) return true
      const updatedMs = sub.updatedAt ? Date.parse(sub.updatedAt) : NaN
      return !Number.isFinite(updatedMs) || now - updatedMs > LIVE_SUBSCRIPTION_STALE_MS
    })

    if (needsRefresh && attemptedSignatureRef.current !== subscriptionsSignature) {
      attemptedSignatureRef.current = subscriptionsSignature
      void refreshAllSubscriptions().catch(() => {
        // Silent background refresh failure keeps any existing cached channels
      })
    }
  }, [subscriptionsSignature, refreshAllSubscriptions])

  const activeMeta = useMemo(
    () => (activeChannel ? parseChannelMeta(activeChannel) : null),
    [activeChannel],
  )
  const isActiveFavorite = Boolean(
    activeChannel && favoriteChannelUrls.includes(activeChannel.url),
  )

  const zapList = navChannels.length > 0 ? navChannels : cachedChannels
  const currentZapIndex = useMemo(() => {
    if (!activeChannel) return -1
    return zapList.findIndex(ch => ch.id === activeChannel.id)
  }, [activeChannel, zapList])

  const handleStepChannel = (delta: -1 | 1) => {
    if (zapList.length === 0) return
    const nextIndex =
      currentZapIndex === -1
        ? 0
        : (currentZapIndex + delta + zapList.length) % zapList.length
    setActiveChannel(zapList[nextIndex])
  }

  const handleRefresh = async () => {
    toast.info('正在刷新直播频道列表...')
    try {
      await refreshAllSubscriptions()
      toast.success('直播频道列表已更新')
    } catch {
      toast.error('刷新直播频道列表失败')
    }
  }

  const handleToggleGlobal = async (checked: boolean) => {
    setIsTogglingGlobal(true)
    try {
      await setGlobalLiveStreamEnabled(checked)
      toast.success(checked ? '已开启全站电视直播' : '已关闭全站电视直播（普通用户不可见）')
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : '更新状态失败')
    } finally {
      setIsTogglingGlobal(false)
    }
  }

  // 非管理员在直播关闭时显示友好提示
  if (!isLiveStreamEnabled && !isAdmin) {
    return (
      <div className="flex min-h-[65vh] flex-col items-center justify-center p-8 text-center">
        <div className="bg-muted/60 text-muted-foreground mb-4 flex size-16 items-center justify-center rounded-2xl border border-border/50">
          <Tv className="size-8" />
        </div>
        <h2 className="text-xl font-semibold">电视直播暂未开放</h2>
        <p className="text-muted-foreground mt-2 max-w-sm text-sm">
          全站电视直播功能已由管理员暂时关闭，请稍后再来。
        </p>
        <Button asChild className="mt-6 rounded-full px-6" variant="default">
          <Link to="/">返回首页</Link>
        </Button>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Admin Closed Banner */}
      {!isLiveStreamEnabled && isAdmin && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/25 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-400">
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-4 shrink-0" />
            <span>全站电视直播当前已对普通用户关闭（仅管理员可见预览）。</span>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={isTogglingGlobal}
            className="h-7 rounded-full border-amber-500/35 px-3 text-xs text-amber-300 hover:bg-amber-500/20"
            onClick={() => void handleToggleGlobal(true)}
          >
            一键对全员开放
          </Button>
        </div>
      )}

      {/* Compact Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="relative flex size-9 items-center justify-center rounded-xl border border-red-500/25 bg-red-500/10 text-red-500">
            <Tv className="size-4" />
            <span className="absolute -top-0.5 -right-0.5 flex size-2.5">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-red-500 opacity-70" />
              <span className="relative inline-flex size-2.5 rounded-full bg-red-500" />
            </span>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-semibold leading-none tracking-tight">电视直播</h1>
              <span className="bg-muted/70 text-muted-foreground rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums">
                {cachedChannels.length} 频道
              </span>
              {!isLiveStreamEnabled && isAdmin && (
                <Badge
                  variant="secondary"
                  className="border-amber-500/30 bg-amber-500/10 text-[10px] text-amber-400"
                >
                  仅管理员可见
                </Badge>
              )}
            </div>
            <p className="text-muted-foreground mt-1 text-xs">
              实时信号直连与代理自适应加速
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isAdmin && (
            <div className="bg-card/60 flex items-center gap-2 rounded-full border border-border/50 px-3 py-1.5 text-xs">
              <span className="text-muted-foreground hidden sm:inline">全站开放</span>
              <Switch
                checked={isLiveStreamEnabled}
                disabled={isTogglingGlobal}
                onCheckedChange={handleToggleGlobal}
                aria-label="全站电视直播开关"
              />
            </div>
          )}

          <Button
            variant="outline"
            size="sm"
            onClick={handleRefresh}
            disabled={isLoading}
            className="h-8 gap-1.5 rounded-full px-3 text-xs"
          >
            <RefreshCw className={cn('size-3.5', isLoading && 'animate-spin')} />
            <span className="hidden sm:inline">刷新频道</span>
          </Button>

          {isAdmin && (
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="h-8 gap-1.5 rounded-full px-3 text-xs"
            >
              <Link to="/settings/source">
                <span className="hidden sm:inline">源设置</span>
                <ExternalLink className="size-3.5" />
              </Link>
            </Button>
          )}
        </div>
      </header>

      {/* Main Content */}
      {isLoading && cachedChannels.length === 0 ? (
        <div className="flex min-h-[55vh] flex-col items-center justify-center rounded-2xl border border-border/40 bg-card/40 p-8 text-center">
          <div className="mb-4 flex size-14 items-center justify-center rounded-2xl border border-red-500/20 bg-red-500/10 text-red-500">
            <RefreshCw className="size-6 animate-spin" />
          </div>
          <h2 className="text-base font-semibold">正在同步直播频道...</h2>
          <p className="text-muted-foreground mt-1 max-w-sm text-xs">
            正在拉取并解析最新的 M3U 频道列表，请稍候。
          </p>
        </div>
      ) : cachedChannels.length === 0 ? (
        <div className="flex min-h-[55vh] flex-col items-center justify-center rounded-2xl border border-border/40 bg-card/40 p-8 text-center">
          <div className="bg-muted/60 text-muted-foreground mb-4 flex size-14 items-center justify-center rounded-2xl">
            <Tv className="size-7" />
          </div>
          <h2 className="text-base font-semibold">暂无可用直播频道</h2>
          <p className="text-muted-foreground mt-1 max-w-sm text-xs">
            {isAdmin
              ? '尚未添加 M3U 直播源或频道为空，请在源管理中导入订阅。'
              : '暂未加载到可用直播频道，请点击右上角「刷新频道」重试。'}
          </p>
          {isAdmin && (
            <Button asChild className="mt-5 gap-2 rounded-full px-5" size="sm">
              <Link to="/settings/source">
                前往「源管理」配置直播源
                <ExternalLink className="size-3.5" />
              </Link>
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:h-[calc(100vh-11rem)] lg:min-h-[540px] lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px]">
          {/* Theatre Player Column */}
          <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/50 bg-black shadow-lg">
            <div className="relative aspect-video w-full lg:aspect-auto lg:flex-1">
              <LivePlayer
                channel={activeChannel}
                reloadNonce={reloadNonce}
                onPlaybackModeChange={setPlaybackMode}
                className="absolute inset-0 size-full"
              />
            </div>

            {/* Now Playing Control Strip */}
            {activeChannel && activeMeta && (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-zinc-950/95 px-4 py-3 text-zinc-100">
                <div className="flex min-w-0 items-center gap-3">
                  <ChannelLogo
                    logo={activeChannel.logo}
                    name={activeMeta.displayName}
                    monogram={activeMeta.monogram}
                    active
                    size="md"
                    className="border-white/15 bg-white/[0.06]"
                  />

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-semibold text-white">
                        {activeMeta.displayName}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-full bg-red-500/20 px-2 py-0.5 text-[10px] font-semibold tracking-wider text-red-400">
                        <span className="size-1.5 animate-pulse rounded-full bg-red-500" />
                        LIVE
                      </span>
                      {activeMeta.resolution && (
                        <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                          {activeMeta.resolution}
                        </span>
                      )}
                      {activeMeta.isGeoBlocked && (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-400">
                          地区限制
                        </span>
                      )}
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                      <span>{activeMeta.normalizedGroup}</span>
                      <span className="text-zinc-600">•</span>
                      {playbackMode === 'proxy' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <ShieldCheck className="size-3" />
                          直播代理加速中
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-zinc-400">
                          <Wifi className="size-3" />
                          直连播放
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Quick Zapping & Favorite Controls */}
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-8 rounded-full text-zinc-300 hover:bg-white/10 hover:text-white"
                    onClick={() => handleStepChannel(-1)}
                    disabled={zapList.length <= 1}
                    title="上一频道"
                    aria-label="上一频道"
                  >
                    <ChevronLeft className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-8 rounded-full text-zinc-300 hover:bg-white/10 hover:text-white"
                    onClick={() => handleStepChannel(1)}
                    disabled={zapList.length <= 1}
                    title="下一频道"
                    aria-label="下一频道"
                  >
                    <ChevronRight className="size-4" />
                  </Button>

                  <div className="mx-0.5 h-4 w-px bg-white/10" />

                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className={cn(
                      'size-8 rounded-full hover:bg-white/10',
                      isActiveFavorite ? 'text-amber-400' : 'text-zinc-300 hover:text-white',
                    )}
                    onClick={() => {
                      toggleFavoriteChannel(activeChannel.url)
                      toast.success(isActiveFavorite ? '已取消收藏频道' : '已收藏该频道')
                    }}
                    title={isActiveFavorite ? '取消收藏' : '收藏频道'}
                    aria-label={isActiveFavorite ? '取消收藏' : '收藏频道'}
                  >
                    <Star className={cn('size-4', isActiveFavorite && 'fill-amber-400')} />
                  </Button>

                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-8 rounded-full text-zinc-300 hover:bg-white/10 hover:text-white"
                    onClick={() => setReloadNonce(n => n + 1)}
                    title="重新连接当前频道"
                    aria-label="重新连接当前频道"
                  >
                    <RotateCw className="size-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </section>

          {/* Redesigned Channel Drawer / Sidebar */}
          <ChannelSidebar
            channels={cachedChannels}
            activeChannel={activeChannel}
            favoriteUrls={favoriteChannelUrls}
            onSelectChannel={setActiveChannel}
            onToggleFavorite={toggleFavoriteChannel}
            onFilteredChannelsChange={handleFilteredChannelsChange}
            className="h-[58vh] min-h-[400px] lg:h-full lg:min-h-0"
          />
        </div>
      )}
    </div>
  )
}
