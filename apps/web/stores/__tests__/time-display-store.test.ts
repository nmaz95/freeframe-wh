import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { useTimeDisplayStore } from '../time-display-store'
import { useAuthStore } from '../auth-store'
import type { User } from '@/types'

vi.mock('@/lib/api', () => ({
  api: {
    patch: vi.fn(),
  },
}))

import { api } from '@/lib/api'

const mockUser: User = {
  id: 'user-1',
  email: 'test@example.com',
  name: 'Test User',
  avatar_url: null,
  avatar_color: null,
  status: 'active',
  is_superadmin: false,
  email_verified: true,
  preferences: { theme: 'light' },
  created_at: '2024-01-01T00:00:00Z',
  deleted_at: null,
}

describe('useTimeDisplayStore', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(api.patch).mockResolvedValue(undefined)
    useTimeDisplayStore.setState({ timeFormat: 'timecode', timeOrigin: 'source', timings: {} })
    useAuthStore.setState({ user: { ...mockUser }, isAuthenticated: true })
  })

  // Saves go out one at a time; let the one in flight settle before the next test.
  afterEach(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

  it('starts on the file\'s own timecode', () => {
    expect(useTimeDisplayStore.getState().timeFormat).toBe('timecode')
    expect(useTimeDisplayStore.getState().timeOrigin).toBe('source')
  })

  it('saves a change of origin to the account, format included', () => {
    useTimeDisplayStore.getState().setTimeOrigin('zero')
    expect(api.patch).toHaveBeenCalledWith('/auth/me/preferences', {
      player_time: { format: 'timecode', origin: 'zero' },
    })
    expect(useAuthStore.getState().user?.preferences).toMatchObject({
      theme: 'light',
      player_time: { format: 'timecode', origin: 'zero' },
    })
  })

  it('saves a change of format to the account, origin included', () => {
    useTimeDisplayStore.getState().setTimeFormat('frames')
    expect(api.patch).toHaveBeenCalledWith('/auth/me/preferences', {
      player_time: { format: 'frames', origin: 'source' },
    })
  })

  it('keeps a guest\'s choice in the browser only', () => {
    useAuthStore.setState({ user: null, isAuthenticated: false })
    useTimeDisplayStore.getState().setTimeOrigin('zero')
    expect(useTimeDisplayStore.getState().timeOrigin).toBe('zero')
    expect(api.patch).not.toHaveBeenCalled()
  })

  it('applies what the account has saved', () => {
    useTimeDisplayStore.getState().syncFromServer({ player_time: { format: 'standard', origin: 'zero' } })
    expect(useTimeDisplayStore.getState()).toMatchObject({ timeFormat: 'standard', timeOrigin: 'zero' })
  })

  it('leaves the current choice alone when the account has none, or a bad one', () => {
    useTimeDisplayStore.setState({ timeFormat: 'frames', timeOrigin: 'zero' })
    useTimeDisplayStore.getState().syncFromServer({ theme: 'dark' })
    useTimeDisplayStore.getState().syncFromServer({ player_time: { format: 'nope', origin: 7 } })
    expect(useTimeDisplayStore.getState()).toMatchObject({ timeFormat: 'frames', timeOrigin: 'zero' })
  })

  it('remembers a share link\'s timing per version', () => {
    useTimeDisplayStore.getState().setVersionTiming('v1', { fps: 25, startTimecode: '01:00:00:00' })
    useTimeDisplayStore.getState().setVersionTiming('v2', { fps: 50, startTimecode: null })
    expect(useTimeDisplayStore.getState().timings).toEqual({
      v1: { fps: 25, startTimecode: '01:00:00:00' },
      v2: { fps: 50, startTimecode: null },
    })
  })
})
