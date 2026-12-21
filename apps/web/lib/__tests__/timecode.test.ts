import { describe, expect, it } from 'vitest'
import { formatTimecode } from '../utils'
import {
  formatMediaTime,
  formatSourceTimecode,
  framesToTimecode,
  hasSourceTimecode,
  parseTimecode,
  timecodeToFrames,
} from '../timecode'

describe('formatTimecode with the file\'s real rate', () => {
  it('counts 25 frames to the second at 25 fps', () => {
    // At the old fixed 24 this read 00:00:01:00 one frame early.
    expect(formatTimecode(0.96, 25)).toBe('00:00:00:24')
    expect(formatTimecode(1, 25)).toBe('00:00:01:00')
  })

  it('labels a fractional rate at the whole rate above it', () => {
    // 23.976: frame 24 is the first of the second second.
    expect(formatTimecode(24 / (24000 / 1001), 24000 / 1001)).toBe('00:00:01:00')
    expect(formatTimecode(1, 24000 / 1001)).toBe('00:00:00:23')
  })
})

describe('parseTimecode', () => {
  it('reads non-drop and drop-frame', () => {
    expect(parseTimecode('01:02:30:00')).toMatchObject({ hours: 1, minutes: 2, seconds: 30, frames: 0, dropFrame: false })
    expect(parseTimecode('01:00:00;02')?.dropFrame).toBe(true)
  })

  it('refuses what is not a timecode', () => {
    for (const bad of ['', '1:02:30:00', '01:02:30', '25:00:00:00', '01:60:00:00', 'abc', null, undefined]) {
      expect(parseTimecode(bad as string)).toBeNull()
    }
  })
})

describe('drop-frame arithmetic', () => {
  const tc = (s: string) => parseTimecode(s)!

  it('skips labels 00 and 01 each minute except every tenth', () => {
    expect(framesToTimecode(1799, 30, true)).toBe('00:00:59;29')
    expect(framesToTimecode(1800, 30, true)).toBe('00:01:00;02')
    expect(framesToTimecode(17982, 30, true)).toBe('00:10:00;00')
  })

  it('round-trips', () => {
    for (const value of ['00:01:00;02', '00:09:59;29', '00:10:00;00', '01:00:00;00', '23:59:59;29']) {
      expect(framesToTimecode(timecodeToFrames(tc(value), 30), 30, true)).toBe(value)
    }
    expect(framesToTimecode(timecodeToFrames(tc('00:01:00;04'), 60), 60, true)).toBe('00:01:00;04')
  })

  it('is plain counting at a rate that has no drop-frame', () => {
    expect(framesToTimecode(timecodeToFrames(tc('01:00:00;00'), 25), 25, true)).toBe('01:00:00:00')
  })
})

describe('formatSourceTimecode', () => {
  it('counts from the timecode the file starts at', () => {
    const timing = { fps: 25, startTimecode: '01:02:30:00' }
    expect(formatSourceTimecode(0, timing)).toBe('01:02:30:00')
    expect(formatSourceTimecode(2, timing)).toBe('01:02:32:00')
    expect(formatSourceTimecode(2.48, timing)).toBe('01:02:32:12')
  })

  it('keeps drop-frame for a drop-frame file', () => {
    const timing = { fps: 30000 / 1001, startTimecode: '00:00:59;28' }
    // Two frames on is the first label of the next minute, 00 and 01 skipped.
    expect(formatSourceTimecode(2 / (30000 / 1001), timing)).toBe('00:01:00;02')
  })

  it('wraps past midnight', () => {
    expect(formatSourceTimecode(2, { fps: 25, startTimecode: '23:59:59:00' })).toBe('00:00:01:00')
  })

  it('has nothing to say without a usable timecode', () => {
    expect(formatSourceTimecode(1, { fps: 25, startTimecode: null })).toBeNull()
    // Frame 29 does not exist at 25 fps.
    expect(formatSourceTimecode(1, { fps: 25, startTimecode: '01:00:00:29' })).toBeNull()
    expect(hasSourceTimecode({ fps: 25, startTimecode: '01:00:00:29' })).toBe(false)
    expect(hasSourceTimecode({ fps: 25, startTimecode: '01:00:00:10' })).toBe(true)
  })
})

describe('formatMediaTime', () => {
  const timing = { fps: 25, startTimecode: '01:00:00:00' }

  it('uses the file\'s timecode only for the timecode format from source', () => {
    expect(formatMediaTime(2, { format: 'timecode', origin: 'source', timing })).toBe('01:00:02:00')
    expect(formatMediaTime(2, { format: 'timecode', origin: 'zero', timing })).toBe('00:00:02:00')
    expect(formatMediaTime(2, { format: 'frames', origin: 'source', timing })).toBe('50')
    expect(formatMediaTime(62, { format: 'standard', origin: 'source', timing })).toBe('1:02')
  })

  it('counts from zero when the file has no timecode', () => {
    expect(
      formatMediaTime(2, { format: 'timecode', origin: 'source', timing: { fps: 25, startTimecode: null } }),
    ).toBe('00:00:02:00')
  })

  it('falls back to 24 fps when the rate is unknown', () => {
    expect(
      formatMediaTime(1.5, { format: 'timecode', origin: 'zero', timing: { fps: null, startTimecode: null } }),
    ).toBe('00:00:01:12')
  })
})
