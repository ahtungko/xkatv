import { Keyboard } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/shared/components/ui/dialog'
import { PLAYER_SHORTCUTS, type PlayerShortcutItem } from '../hooks/usePlayerShortcuts'

interface PlayerShortcutsModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

const CATEGORY_META: Array<{ key: PlayerShortcutItem['category']; title: string }> = [
  { key: 'playback', title: '播放控制' },
  { key: 'view', title: '画面与窗口' },
  { key: 'navigation', title: '剧集与帮助' },
]

export function PlayerShortcutsModal({ open, onOpenChange }: PlayerShortcutsModalProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <Keyboard className="size-4 text-primary" />
            <span>桌面快捷键速查</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            在播放页非输入框状态下可用，随时按 <kbd className="rounded border px-1 py-0.5 font-mono text-[11px]">?</kbd> 打开或关闭此窗口。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 pt-1">
          {CATEGORY_META.map(group => {
            const items = PLAYER_SHORTCUTS.filter(item => item.category === group.key)
            return (
              <div key={group.key} className="space-y-2">
                <h4 className="text-muted-foreground text-xs font-semibold tracking-wide">
                  {group.title}
                </h4>
                <div className="divide-y divide-border/50 rounded-xl border border-border/50 bg-muted/20">
                  {items.map(item => (
                    <div
                      key={item.label}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                    >
                      <span className="text-foreground/90">{item.label}</span>
                      <div className="flex shrink-0 items-center gap-1">
                        {item.keys.map((keyLabel, idx) => (
                          <span key={keyLabel} className="flex items-center gap-1">
                            {idx > 0 && <span className="text-muted-foreground">/</span>}
                            <kbd className="rounded-md border border-border bg-background px-1.5 py-0.5 font-mono text-[11px] font-medium shadow-2xs">
                              {keyLabel}
                            </kbd>
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      </DialogContent>
    </Dialog>
  )
}
