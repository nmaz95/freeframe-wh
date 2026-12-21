'use client'

import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { TimeOrigin } from '@/lib/timecode'

const ORIGINS: { id: TimeOrigin; label: string }[] = [
  { id: 'source', label: 'Source timecode' },
  { id: 'zero', label: 'From zero' },
]

/**
 * The second half of the player's Time Format menu: whether timecode counts
 * from the file's embedded timecode or from zero. Rendered only for a file
 * that has one. The choice only shows in the Timecode format, so it is dimmed
 * in the others rather than hidden: it is still what Timecode will use.
 */
export function TimeOriginMenu({
  origin,
  active,
  onSelect,
}: {
  origin: TimeOrigin
  /** False while the format is not Timecode. */
  active: boolean
  onSelect: (origin: TimeOrigin) => void
}) {
  return (
    <div className="mt-1.5 border-t border-white/10 pt-1.5" role="group" aria-label="Timecode start">
      <div className="px-3 py-2 text-[11px] text-text-tertiary uppercase tracking-wider font-medium">
        Timecode start
      </div>
      {ORIGINS.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitemradio"
          aria-checked={origin === item.id}
          className={cn(
            'flex w-full items-center justify-between px-3 py-2 text-[13px] transition-colors',
            origin === item.id ? 'text-text-primary' : 'text-text-secondary hover:bg-white/5',
            !active && 'opacity-60',
          )}
          onClick={() => onSelect(item.id)}
        >
          {item.label}
          {origin === item.id && <Check className="h-4 w-4 text-accent" />}
        </button>
      ))}
    </div>
  )
}
