import { useEffect, useState } from 'react'
import { cn } from '@/shared/lib'

interface ChannelLogoProps {
  logo?: string
  name: string
  monogram: string
  active?: boolean
  size?: 'sm' | 'md'
  className?: string
}

export function ChannelLogo({
  logo,
  name,
  monogram,
  active = false,
  size = 'sm',
  className,
}: ChannelLogoProps) {
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setFailed(false)
  }, [logo])

  const showImage = Boolean(logo && !failed)

  return (
    <div
      className={cn(
        'relative flex shrink-0 items-center justify-center overflow-hidden rounded-xl border transition-colors',
        size === 'md' ? 'size-10' : 'size-9',
        active
          ? 'border-red-500/40 bg-red-500/15 text-red-400'
          : 'border-border/50 bg-muted/50 text-muted-foreground',
        className,
      )}
    >
      {showImage ? (
        <img
          src={logo}
          alt={name}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="size-full object-contain p-1"
        />
      ) : (
        <span
          className={cn(
            'select-none font-semibold tracking-tight',
            size === 'md' ? 'text-xs' : 'text-[11px]',
          )}
        >
          {monogram}
        </span>
      )}

      {active && (
        <span
          aria-hidden="true"
          className="absolute right-0.5 bottom-0.5 flex size-2 items-center justify-center"
        >
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-red-500 opacity-75" />
          <span className="relative inline-flex size-1.5 rounded-full bg-red-500" />
        </span>
      )}
    </div>
  )
}
