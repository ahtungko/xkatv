import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Globe, Search, Star, Tv, X } from 'lucide-react'
import { Input } from '@/shared/components/ui/input'
import { Button } from '@/shared/components/ui/button'
import { cn } from '@/shared/lib'
import type { LiveChannel } from '@/shared/types/live'
import { parseChannelMeta, type ParsedChannelMeta } from '../lib/channelMeta'
import { ChannelLogo } from './ChannelLogo'

interface ChannelSidebarProps {
  channels: LiveChannel[]
  activeChannel: LiveChannel | null
  favoriteUrls: string[]
  onSelectChannel: (channel: LiveChannel) => void
  onToggleFavorite: (channelUrl: string) => void
  onFilteredChannelsChange?: (channels: LiveChannel[]) => void
  className?: string
}

interface EnrichedChannel {
  channel: LiveChannel
  meta: ParsedChannelMeta
  isFavorite: boolean
}

const INITIAL_RENDER_COUNT = 80
const RENDER_STEP = 80

export function ChannelSidebar({
  channels,
  activeChannel,
  favoriteUrls,
  onSelectChannel,
  onToggleFavorite,
  onFilteredChannelsChange,
  className,
}: ChannelSidebarProps) {
  const [selectedGroup, setSelectedGroup] = useState<string>('all')
  const [searchTerm, setSearchTerm] = useState('')
  const [hideGeoBlocked, setHideGeoBlocked] = useState(false)
  const [visibleCount, setVisibleCount] = useState(INITIAL_RENDER_COUNT)
  const [canScrollLeft, setCanScrollLeft] = useState(false)
  const [canScrollRight, setCanScrollRight] = useState(false)
  const [isDraggingCategories, setIsDraggingCategories] = useState(false)
  const categoryBarRef = useRef<HTMLDivElement>(null)
  const dragStateRef = useRef({
    active: false,
    startX: 0,
    startScrollLeft: 0,
    moved: false,
  })

  const favoriteSet = useMemo(() => new Set(favoriteUrls), [favoriteUrls])

  const enrichedChannels = useMemo<EnrichedChannel[]>(
    () =>
      channels.map(channel => ({
        channel,
        meta: parseChannelMeta(channel),
        isFavorite: favoriteSet.has(channel.url),
      })),
    [channels, favoriteSet],
  )

  const geoBlockedCount = useMemo(
    () => enrichedChannels.filter(item => item.meta.isGeoBlocked).length,
    [enrichedChannels],
  )

  const favoriteCount = useMemo(
    () => enrichedChannels.filter(item => item.isFavorite).length,
    [enrichedChannels],
  )

  const groups = useMemo(() => {
    const map = new Map<string, number>()
    for (const item of enrichedChannels) {
      if (hideGeoBlocked && item.meta.isGeoBlocked) continue
      const g = item.meta.normalizedGroup
      map.set(g, (map.get(g) || 0) + 1)
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => {
        if (a.name === '未分类') return 1
        if (b.name === '未分类') return -1
        return b.count - a.count
      })
  }, [enrichedChannels, hideGeoBlocked])

  // Reset selected group if it disappears after filtering/refresh
  useEffect(() => {
    if (
      selectedGroup !== 'all' &&
      selectedGroup !== '__favorites__' &&
      !groups.some(g => g.name === selectedGroup)
    ) {
      setSelectedGroup('all')
    }
  }, [groups, selectedGroup])

  const filteredItems = useMemo(() => {
    const keyword = searchTerm.trim().toLowerCase()
    return enrichedChannels.filter(item => {
      if (hideGeoBlocked && item.meta.isGeoBlocked) return false
      if (selectedGroup === '__favorites__' && !item.isFavorite) return false
      if (
        selectedGroup !== 'all' &&
        selectedGroup !== '__favorites__' &&
        item.meta.normalizedGroup !== selectedGroup
      ) {
        return false
      }
      if (!keyword) return true
      return (
        item.meta.displayName.toLowerCase().includes(keyword) ||
        item.channel.name.toLowerCase().includes(keyword) ||
        item.meta.normalizedGroup.toLowerCase().includes(keyword)
      )
    })
  }, [enrichedChannels, hideGeoBlocked, selectedGroup, searchTerm])

  useEffect(() => {
    setVisibleCount(INITIAL_RENDER_COUNT)
  }, [selectedGroup, searchTerm, hideGeoBlocked, channels])

  useEffect(() => {
    onFilteredChannelsChange?.(filteredItems.map(item => item.channel))
  }, [filteredItems, onFilteredChannelsChange])

  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleCount),
    [filteredItems, visibleCount],
  )
  const hasMore = visibleItems.length < filteredItems.length

  const updateCategoryScrollButtons = useCallback(() => {
    const el = categoryBarRef.current
    if (!el) return
    setCanScrollLeft(el.scrollLeft > 4)
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4)
  }, [])

  useEffect(() => {
    updateCategoryScrollButtons()
    const el = categoryBarRef.current
    if (!el) return

    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollWidth > el.clientWidth) {
        e.preventDefault()
        el.scrollLeft += e.deltaY
      }
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('resize', updateCategoryScrollButtons)
    return () => {
      el.removeEventListener('wheel', onWheel)
      window.removeEventListener('resize', updateCategoryScrollButtons)
    }
  }, [groups, updateCategoryScrollButtons])

  const scrollCategoriesBy = (delta: number) => {
    const el = categoryBarRef.current
    if (!el) return
    el.scrollBy({ left: delta, behavior: 'smooth' })
  }

  const handleCategoryMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const el = categoryBarRef.current
    if (!el) return
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startScrollLeft: el.scrollLeft,
      moved: false,
    }
  }

  const handleCategoryMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current
    const el = categoryBarRef.current
    if (!drag.active || !el) return
    const dx = e.clientX - drag.startX
    if (!drag.moved && Math.abs(dx) > 4) {
      drag.moved = true
      setIsDraggingCategories(true)
    }
    if (drag.moved) {
      e.preventDefault()
      el.scrollLeft = drag.startScrollLeft - dx
    }
  }

  const endCategoryDrag = () => {
    if (!dragStateRef.current.active) return
    dragStateRef.current.active = false
    if (dragStateRef.current.moved) {
      setIsDraggingCategories(false)
      // Keep moved=true through the click event in the same tick, then reset
      window.setTimeout(() => {
        dragStateRef.current.moved = false
      }, 0)
    }
  }

  const handleCategoryClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dragStateRef.current.moved) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  return (
    <aside
      aria-label="直播频道列表"
      className={cn(
        'flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border/50 bg-card/60 shadow-sm backdrop-blur-xl',
        className,
      )}
    >
      {/* Search + Quick Filters */}
      <div className="shrink-0 space-y-2.5 border-b border-border/40 p-3.5">
        <div className="relative">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2" />
          <Input
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            placeholder="搜索频道名或分类..."
            className="h-9 rounded-xl border-border/60 bg-background/70 pr-8 pl-9 text-xs shadow-none focus-visible:ring-1"
          />
          {searchTerm && (
            <button
              type="button"
              onClick={() => setSearchTerm('')}
              aria-label="清空搜索"
              className="text-muted-foreground hover:text-foreground absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-0.5 transition-colors"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>

        {/* Filter Meta Bar */}
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="text-muted-foreground tabular-nums">
            显示 <span className="text-foreground font-medium">{filteredItems.length}</span> /{' '}
            {channels.length} 个频道
          </span>

          {geoBlockedCount > 0 && (
            <button
              type="button"
              onClick={() => setHideGeoBlocked(prev => !prev)}
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition-colors',
                hideGeoBlocked
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-400'
                  : 'border-border/50 bg-background/40 text-muted-foreground hover:text-foreground',
              )}
            >
              <Globe className="size-3" />
              <span>{hideGeoBlocked ? '已隐藏地区限制' : `隐藏地区限制 (${geoBlockedCount})`}</span>
            </button>
          )}
        </div>

        {/* Horizontally Scrollable / Draggable Category Pills */}
        <div className="relative">
          {canScrollLeft && (
            <div className="from-card via-card/90 absolute top-0 bottom-0 left-0 z-10 flex items-center bg-gradient-to-r to-transparent pr-3">
              <button
                type="button"
                onClick={() => scrollCategoriesBy(-180)}
                aria-label="向左滚动分类"
                className="bg-background/90 text-muted-foreground hover:text-foreground flex size-6 items-center justify-center rounded-full border border-border/60 shadow-xs transition-colors"
              >
                <ChevronLeft className="size-3.5" />
              </button>
            </div>
          )}

          <div
            ref={categoryBarRef}
            onScroll={updateCategoryScrollButtons}
            onMouseDown={handleCategoryMouseDown}
            onMouseMove={handleCategoryMouseMove}
            onMouseUp={endCategoryDrag}
            onMouseLeave={endCategoryDrag}
            onClickCapture={handleCategoryClickCapture}
            className={cn(
              'flex select-none items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
              canScrollLeft && 'pl-7',
              canScrollRight && 'pr-7',
              isDraggingCategories ? 'cursor-grabbing' : 'cursor-grab',
            )}
          >
            <button
              type="button"
              onClick={() => setSelectedGroup('all')}
              className={cn(
                'shrink-0 rounded-full px-3 py-1 text-xs font-medium transition-all',
                selectedGroup === 'all'
                  ? 'bg-foreground text-background shadow-xs'
                  : 'bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              全部
              <span className="ml-1 opacity-70 tabular-nums">
                {hideGeoBlocked ? channels.length - geoBlockedCount : channels.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSelectedGroup('__favorites__')}
              className={cn(
                'inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-all',
                selectedGroup === '__favorites__'
                  ? 'bg-amber-500 text-zinc-950 shadow-xs'
                  : 'bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              <Star
                className={cn(
                  'size-3',
                  selectedGroup === '__favorites__'
                    ? 'fill-zinc-950'
                    : favoriteCount > 0 && 'fill-amber-400 text-amber-400',
                )}
              />
              <span>收藏</span>
              <span className="opacity-70 tabular-nums">{favoriteCount}</span>
            </button>

            {groups.map(group => {
              const active = selectedGroup === group.name
              return (
                <button
                  key={group.name}
                  type="button"
                  onClick={() => setSelectedGroup(group.name)}
                  className={cn(
                    'shrink-0 rounded-full px-3 py-1 text-xs font-medium transition-all',
                    active
                      ? 'bg-foreground text-background shadow-xs'
                      : 'bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  {group.name}
                  <span className="ml-1 opacity-70 tabular-nums">{group.count}</span>
                </button>
              )
            })}
          </div>

          {canScrollRight && (
            <div className="from-card via-card/90 absolute top-0 right-0 bottom-0 z-10 flex items-center bg-gradient-to-l to-transparent pl-3">
              <button
                type="button"
                onClick={() => scrollCategoriesBy(180)}
                aria-label="向右滚动分类"
                className="bg-background/90 text-muted-foreground hover:text-foreground flex size-6 items-center justify-center rounded-full border border-border/60 shadow-xs transition-colors"
              >
                <ChevronRight className="size-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Channel List */}
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {filteredItems.length === 0 ? (
          <div className="text-muted-foreground flex h-44 flex-col items-center justify-center gap-2 text-center text-xs">
            <div className="bg-muted/50 flex size-10 items-center justify-center rounded-xl">
              {selectedGroup === '__favorites__' ? (
                <Star className="size-4 opacity-60" />
              ) : (
                <Tv className="size-4 opacity-60" />
              )}
            </div>
            <p>
              {selectedGroup === '__favorites__'
                ? '还没有收藏频道，点击频道右侧星标即可置顶收藏'
                : '未找到匹配的直播频道'}
            </p>
            {(searchTerm || selectedGroup !== 'all' || hideGeoBlocked) && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 text-xs"
                onClick={() => {
                  setSearchTerm('')
                  setSelectedGroup('all')
                  setHideGeoBlocked(false)
                }}
              >
                重置筛选
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-1">
            {visibleItems.map(({ channel, meta, isFavorite }) => {
              const isSelected = activeChannel?.id === channel.id
              const showGroupPill =
                selectedGroup === 'all' || selectedGroup === '__favorites__'

              return (
                <div
                  key={channel.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectChannel(channel)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onSelectChannel(channel)
                    }
                  }}
                  className={cn(
                    'group flex w-full cursor-pointer items-center gap-3 rounded-xl border px-2.5 py-2 text-left transition-all outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
                    isSelected
                      ? 'border-red-500/30 bg-red-500/10 shadow-xs'
                      : 'border-transparent hover:border-border/50 hover:bg-muted/50',
                  )}
                >
                  <ChannelLogo
                    logo={channel.logo}
                    name={meta.displayName}
                    monogram={meta.monogram}
                    active={isSelected}
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          'truncate text-[13px] leading-snug',
                          isSelected
                            ? 'font-semibold text-red-400'
                            : 'text-foreground font-medium',
                        )}
                      >
                        {meta.displayName}
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] leading-none">
                      {meta.resolution && (
                        <span
                          className={cn(
                            'rounded px-1.5 py-0.5 font-mono font-medium',
                            isSelected
                              ? 'bg-red-500/20 text-red-300'
                              : 'bg-muted text-muted-foreground',
                          )}
                        >
                          {meta.resolution}
                        </span>
                      )}

                      {showGroupPill && (
                        <span className="text-muted-foreground/85 truncate max-w-[130px]">
                          {meta.normalizedGroup}
                        </span>
                      )}

                      {meta.isGeoBlocked && (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-400">
                          地区限制
                        </span>
                      )}

                      {meta.isNot247 && (
                        <span className="rounded bg-zinc-500/15 px-1.5 py-0.5 text-zinc-400">
                          非24h
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {isSelected && (
                      <div
                        aria-label="正在播放"
                        className="mr-0.5 flex h-3.5 items-end gap-0.5"
                      >
                        <span className="h-2 w-0.5 animate-pulse rounded-full bg-red-500" />
                        <span className="h-3.5 w-0.5 animate-pulse rounded-full bg-red-500 [animation-delay:150ms]" />
                        <span className="h-2.5 w-0.5 animate-pulse rounded-full bg-red-500 [animation-delay:300ms]" />
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation()
                        onToggleFavorite(channel.url)
                      }}
                      aria-label={isFavorite ? '取消收藏频道' : '收藏频道'}
                      title={isFavorite ? '取消收藏' : '收藏频道'}
                      className={cn(
                        'flex size-7 items-center justify-center rounded-lg transition-all',
                        isFavorite
                          ? 'text-amber-400 hover:bg-amber-500/15'
                          : 'text-muted-foreground/50 opacity-0 hover:bg-muted hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100',
                      )}
                    >
                      <Star className={cn('size-3.5', isFavorite && 'fill-amber-400')} />
                    </button>
                  </div>
                </div>
              )
            })}

            {hasMore && (
              <div className="pt-2 pb-1 text-center">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 w-full rounded-xl text-xs"
                  onClick={() => setVisibleCount(count => count + RENDER_STEP)}
                >
                  加载更多频道（剩余 {filteredItems.length - visibleItems.length} 个）
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  )
}
