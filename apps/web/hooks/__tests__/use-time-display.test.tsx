import * as React from 'react'
import { describe, it, expect, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { TimeDisplayScope, useTimeDisplay } from '../use-time-display'
import { useReviewStore } from '@/stores/review-store'
import { useTimeDisplayStore } from '@/stores/time-display-store'
import type { AssetVersion } from '@/types'

function version(id: string, file?: { fps: number | null; start_timecode?: string | null }): AssetVersion {
  return {
    id, asset_id: 'a1', version_number: 1, processing_status: 'ready',
    created_by: 'u1', created_at: '', deleted_at: null,
    files: file ? [file] : [],
  } as unknown as AssetVersion
}

describe('useTimeDisplay', () => {
  beforeEach(() => {
    useReviewStore.getState().reset()
    useTimeDisplayStore.setState({ timeFormat: 'timecode', timeOrigin: 'source', timings: {} })
  })

  it('counts from the timecode of the version\'s file', () => {
    useReviewStore.setState({ currentVersion: version('v1', { fps: 25, start_timecode: '01:02:30:00' }) })
    const { result } = renderHook(() => useTimeDisplay())
    expect(result.current.hasSourceTimecode).toBe(true)
    expect(result.current.showsSourceTimecode).toBe(true)
    expect(result.current.formatTime(2)).toBe('01:02:32:00')
  })

  it('counts from zero when asked to, at the file\'s rate', () => {
    useReviewStore.setState({ currentVersion: version('v1', { fps: 25, start_timecode: '01:02:30:00' }) })
    useTimeDisplayStore.setState({ timeOrigin: 'zero' })
    const { result } = renderHook(() => useTimeDisplay())
    expect(result.current.showsSourceTimecode).toBe(false)
    expect(result.current.formatTime(0.96)).toBe('00:00:00:24')
  })

  it('offers no origin for a file without a timecode', () => {
    useReviewStore.setState({ currentVersion: version('v1', { fps: 25, start_timecode: null }) })
    const { result } = renderHook(() => useTimeDisplay())
    expect(result.current.hasSourceTimecode).toBe(false)
    expect(result.current.formatTime(2)).toBe('00:00:02:00')
  })

  it('uses what a share link\'s stream said, for a version that came without its file', () => {
    useReviewStore.setState({ currentVersion: version('v9') })
    useTimeDisplayStore.getState().setVersionTiming('v9', { fps: 25, startTimecode: '10:00:00:00' })
    const { result } = renderHook(() => useTimeDisplay())
    expect(result.current.formatTime(1)).toBe('10:00:01:00')
  })

  it('follows the scope it is rendered in rather than the saved origin', () => {
    useReviewStore.setState({ currentVersion: version('v1', { fps: 25, start_timecode: '01:00:00:00' }) })
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <TimeDisplayScope.Provider
        value={{ timing: { fps: 50, startTimecode: '02:00:00:00' }, origin: 'zero' }}
      >
        {children}
      </TimeDisplayScope.Provider>
    )
    const { result } = renderHook(() => useTimeDisplay(), { wrapper })
    // The other side's file, from zero: 50 fps, not this version's 25.
    expect(result.current.formatTime(0.5)).toBe('00:00:00:25')
  })
})
