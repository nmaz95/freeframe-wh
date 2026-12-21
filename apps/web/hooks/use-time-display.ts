'use client'

import * as React from 'react'
import { useAuthStore } from '@/stores/auth-store'
import { useReviewStore } from '@/stores/review-store'
import { useTimeDisplayStore } from '@/stores/time-display-store'
import {
  formatMediaTime,
  hasSourceTimecode,
  NO_TIMING,
  type MediaTiming,
  type TimeFormat,
  type TimeOrigin,
} from '@/lib/timecode'
import type { AssetVersion } from '@/types'

/** What is known of a version's file: from the version, else from a share link's stream. */
export function timingOfVersion(
  version: AssetVersion | null | undefined,
  timings: Record<string, MediaTiming>,
): MediaTiming {
  const file = version?.files?.[0]
  if (file) return { fps: file.fps ?? null, startTimecode: file.start_timecode ?? null }
  return (version && timings[version.id]) || NO_TIMING
}

/**
 * A part of the page that shows another file than the version under review,
 * or counts from its own origin: each side of the compare view. Inside it,
 * `useTimeDisplay` uses this timing and origin instead of the saved ones.
 */
export interface TimeDisplayScopeValue {
  timing: MediaTiming
  origin: TimeOrigin
}

export const TimeDisplayScope = React.createContext<TimeDisplayScopeValue | null>(null)

export interface TimeDisplayApi {
  /** A time in seconds from the start of the file, as the player shows it. */
  formatTime: (seconds: number) => string
  timeFormat: TimeFormat
  timeOrigin: TimeOrigin
  setTimeFormat: (format: TimeFormat) => void
  setTimeOrigin: (origin: TimeOrigin) => void
  /** Whether the file has a timecode of its own, so the origin is a real choice. */
  hasSourceTimecode: boolean
  /** Whether times are being shown from the file's own timecode right now. */
  showsSourceTimecode: boolean
  timing: MediaTiming
}

/**
 * How to show a time for the version under review. Every place that prints a
 * time goes through `formatTime`, so the player, the scrubber and the comments
 * always agree.
 */
export function useTimeDisplay(): TimeDisplayApi {
  const timeFormat = useTimeDisplayStore((s) => s.timeFormat)
  const savedOrigin = useTimeDisplayStore((s) => s.timeOrigin)
  const scope = React.useContext(TimeDisplayScope)
  const setTimeFormat = useTimeDisplayStore((s) => s.setTimeFormat)
  const setTimeOrigin = useTimeDisplayStore((s) => s.setTimeOrigin)
  const timings = useTimeDisplayStore((s) => s.timings)
  const version = useReviewStore((s) => s.currentVersion)

  const ownTiming = React.useMemo(() => timingOfVersion(version, timings), [version, timings])
  const timing = scope?.timing ?? ownTiming
  const timeOrigin = scope?.origin ?? savedOrigin
  const formatTime = React.useCallback(
    (seconds: number) =>
      formatMediaTime(seconds, { format: timeFormat, origin: timeOrigin, timing }),
    [timeFormat, timeOrigin, timing],
  )
  const has = hasSourceTimecode(timing)

  return {
    formatTime,
    timeFormat,
    timeOrigin,
    setTimeFormat,
    setTimeOrigin,
    hasSourceTimecode: has,
    showsSourceTimecode: has && timeFormat === 'timecode' && timeOrigin === 'source',
    timing,
  }
}

/**
 * Loads the saved time format and origin: this browser's copy once mounted
 * (not at store creation, so the first client render matches the server's),
 * then the account's, which wins. Call once per review page.
 */
export function useTimeDisplaySync(): void {
  const preferences = useAuthStore((s) => s.user?.preferences)
  const syncFromServer = useTimeDisplayStore((s) => s.syncFromServer)

  React.useEffect(() => {
    void useTimeDisplayStore.persist.rehydrate()
  }, [])

  React.useEffect(() => {
    if (preferences) syncFromServer(preferences)
  }, [preferences, syncFromServer])
}
