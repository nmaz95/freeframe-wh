import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { api } from '@/lib/api'
import type { MediaTiming, TimeFormat, TimeOrigin } from '@/lib/timecode'
import { useAuthStore } from './auth-store'

/**
 * How the player shows a time: the format (timecode, M:SS, frames) and, for
 * timecode, whether it counts from the file's embedded timecode or from zero.
 *
 * Saved to the signed-in user's account (`preferences.player_time`) so it
 * follows them across devices, and cached in localStorage, which is also all a
 * share-link guest has. As in the Projects view store, the cache is not read
 * when the store is created: `useTimeDisplaySync` reads it once mounted.
 *
 * `timings` is not a preference: it is what share-link pages know about each
 * version's file (frame rate, embedded timecode), which for a signed-in user
 * comes with the version itself.
 */
interface TimeDisplayStore {
  timeFormat: TimeFormat
  timeOrigin: TimeOrigin
  timings: Record<string, MediaTiming>
  setTimeFormat: (format: TimeFormat) => void
  setTimeOrigin: (origin: TimeOrigin) => void
  setVersionTiming: (versionId: string, timing: MediaTiming) => void
  /** Apply the account's saved value, if it has a valid one. */
  syncFromServer: (preferences: Record<string, unknown> | undefined) => void
}

export const TIME_DISPLAY_STORAGE_KEY = 'freeframe-player-time'

const FORMATS: TimeFormat[] = ['timecode', 'standard', 'frames']
const ORIGINS: TimeOrigin[] = ['source', 'zero']

type PlayerTimePreference = { format: TimeFormat; origin: TimeOrigin }

// One PATCH at a time: the endpoint merges the whole preferences document
// without a lock, so two in flight can land out of order.
let saving = false
let queued: PlayerTimePreference | null = null

function sendToAccount(player_time: PlayerTimePreference) {
  if (saving) {
    queued = player_time
    return
  }
  saving = true
  api.patch('/auth/me/preferences', { player_time })
    .catch(() => {})
    .finally(() => {
      saving = false
      const next = queued
      queued = null
      if (next) sendToAccount(next)
    })
}

function saveToAccount(player_time: PlayerTimePreference) {
  // Guests have no account: the localStorage copy is their whole memory.
  const { user, setUser } = useAuthStore.getState()
  if (!user) return
  setUser({ ...user, preferences: { ...user.preferences, player_time } })
  sendToAccount(player_time)
}

export const useTimeDisplayStore = create<TimeDisplayStore>()(
  persist(
    (set, get) => ({
      timeFormat: 'timecode',
      timeOrigin: 'source',
      timings: {},

      setTimeFormat: (timeFormat) => {
        set({ timeFormat })
        saveToAccount({ format: timeFormat, origin: get().timeOrigin })
      },
      setTimeOrigin: (timeOrigin) => {
        set({ timeOrigin })
        saveToAccount({ format: get().timeFormat, origin: timeOrigin })
      },
      setVersionTiming: (versionId, timing) =>
        set((s) => ({ timings: { ...s.timings, [versionId]: timing } })),

      syncFromServer: (preferences) => {
        const saved = preferences?.player_time as { format?: unknown; origin?: unknown } | undefined
        if (!saved) return
        const patch: Partial<Pick<TimeDisplayStore, 'timeFormat' | 'timeOrigin'>> = {}
        if (FORMATS.includes(saved.format as TimeFormat)) patch.timeFormat = saved.format as TimeFormat
        if (ORIGINS.includes(saved.origin as TimeOrigin)) patch.timeOrigin = saved.origin as TimeOrigin
        set(patch)
      },
    }),
    {
      name: TIME_DISPLAY_STORAGE_KEY,
      skipHydration: true,
      partialize: (s) => ({ timeFormat: s.timeFormat, timeOrigin: s.timeOrigin }),
    },
  ),
)
