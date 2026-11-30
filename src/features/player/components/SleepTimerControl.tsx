import { useState } from 'react'
import { Check, Clock, Moon, Plus, X } from 'lucide-react'
import { Button } from '@/shared/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/components/ui/popover'
import { cn } from '@/shared/lib/utils'
import { SLEEP_TIMER_PRESETS, type SleepTimerMode } from '../hooks/useSleepTimer'

interface SleepTimerControlProps {
  mode: SleepTimerMode
  formattedRemaining: string
  hasMultipleEpisodes: boolean
  onStartCountdown: (minutes: number) => void
  onExtendCountdown: (minutes: number) => void
  onStartEndOfEpisode: () => void
  onCancel: () => void
}

export function SleepTimerControl({
  mode,
  formattedRemaining,
  hasMultipleEpisodes,
  onStartCountdown,
  onExtendCountdown,
  onStartEndOfEpisode,
  onCancel,
}: SleepTimerControlProps) {
  const [open, setOpen] = useState(false)
  const isActive = mode !== 'off'

  const label =
    mode === 'countdown'
      ? formattedRemaining
      : mode === 'end_of_episode'
        ? '本集后停'
        : '定时关闭'

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant={isActive ? 'default' : 'ghost'}
          className={cn(
            'h-8 gap-1.5 rounded-full px-2.5 text-xs sm:px-3 transition-colors',
            isActive
              ? 'bg-indigo-600 hover:bg-indigo-700 text-white font-medium shadow-sm'
              : 'hover:bg-white/10 text-muted-foreground hover:text-foreground',
          )}
          aria-label="睡眠定时器"
          title="睡眠定时器"
        >
          <Moon className={cn('size-3.5', isActive ? 'text-white' : 'text-indigo-400')} />
          <span className={cn(!isActive && 'hidden sm:inline', isActive && 'tabular-nums')}>
            {label}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-3">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-sm font-semibold">
              <Clock className="size-4 text-indigo-500" />
              <span>睡眠定时器</span>
            </div>
            {isActive && (
              <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-500 tabular-nums">
                {mode === 'countdown' ? `剩余 ${formattedRemaining}` : '本集播完后停止'}
              </span>
            )}
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {SLEEP_TIMER_PRESETS.map(minutes => (
              <Button
                key={minutes}
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                onClick={() => {
                  onStartCountdown(minutes)
                  setOpen(false)
                }}
              >
                {minutes} 分钟
              </Button>
            ))}
          </div>

          <Button
            type="button"
            size="sm"
            variant={mode === 'end_of_episode' ? 'secondary' : 'outline'}
            className="h-8 w-full justify-between text-xs"
            onClick={() => {
              onStartEndOfEpisode()
              setOpen(false)
            }}
          >
            <span>{hasMultipleEpisodes ? '本集播完后停止续播' : '播完当前视频后停止'}</span>
            {mode === 'end_of_episode' && <Check className="size-3.5 text-indigo-500" />}
          </Button>

          {isActive && (
            <div className="flex items-center gap-1.5 border-t border-border/50 pt-2">
              {mode === 'countdown' && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 flex-1 gap-1 text-xs"
                  onClick={() => onExtendCountdown(10)}
                >
                  <Plus className="size-3" />
                  加 10 分钟
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="text-destructive hover:text-destructive h-7 flex-1 gap-1 text-xs"
                onClick={() => {
                  onCancel()
                  setOpen(false)
                }}
              >
                <X className="size-3" />
                取消定时
              </Button>
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
