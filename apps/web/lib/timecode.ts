import { formatFrames, formatTime, formatTimecode, frameIndex } from './utils'

/**
 * A media file's own timecode.
 *
 * Comments and the playhead are seconds from the start of the file. A file
 * exported from part of a longer timeline carries the timecode it started at,
 * and showing times from it is what makes the player read like the editor's
 * timeline. It is display only: nothing here changes what is stored.
 */

export type TimeFormat = 'standard' | 'timecode' | 'frames'
/** Where a timecode counts from: the file's embedded timecode, or zero. */
export type TimeOrigin = 'source' | 'zero'

/** What a time needs to be shown as the file's timecode. */
export interface MediaTiming {
  fps: number | null
  /** "HH:MM:SS:FF", ";FF" for drop-frame; null when the file has none. */
  startTimecode: string | null
}

export const NO_TIMING: MediaTiming = { fps: null, startTimecode: null }

const TIMECODE_RE = /^(\d{2})[:;](\d{2})[:;](\d{2})([:;])(\d{2})$/

interface ParsedTimecode {
  hours: number
  minutes: number
  seconds: number
  frames: number
  dropFrame: boolean
}

export function parseTimecode(value: string | null | undefined): ParsedTimecode | null {
  const m = typeof value === 'string' ? TIMECODE_RE.exec(value.trim()) : null
  if (!m) return null
  const [hours, minutes, seconds, frames] = [m[1], m[2], m[3], m[5]].map(Number)
  if (hours > 23 || minutes > 59 || seconds > 59) return null
  return { hours, minutes, seconds, frames, dropFrame: m[4] === ';' }
}

/** Frame labels per timecode second: 24 for 23.976, 30 for 29.97. */
export function timebase(fps: number | null | undefined): number {
  return fps && fps > 0 ? Math.max(1, Math.round(fps)) : 24
}

/** Labels skipped each minute (except every tenth) in drop-frame: 2 at 30, 4 at 60. */
function dropped(base: number, dropFrame: boolean): number {
  return dropFrame && (base === 30 || base === 60) ? base / 15 : 0
}

export function timecodeToFrames(tc: ParsedTimecode, base: number): number {
  const drop = dropped(base, tc.dropFrame)
  const totalMinutes = tc.hours * 60 + tc.minutes
  return (
    base * (tc.hours * 3600 + tc.minutes * 60 + tc.seconds) +
    tc.frames -
    drop * (totalMinutes - Math.floor(totalMinutes / 10))
  )
}

export function framesToTimecode(frameCount: number, base: number, dropFrame: boolean): string {
  const drop = dropped(base, dropFrame)
  const perDay = base * 86400 - drop * (24 * 60 - 24 * 6)
  let n = ((Math.floor(frameCount) % perDay) + perDay) % perDay
  if (drop) {
    const per10 = base * 600 - drop * 9
    const perMinute = base * 60 - drop
    const tens = Math.floor(n / per10)
    const rest = n % per10
    n += drop * 9 * tens
    if (rest > drop) n += drop * Math.floor((rest - drop) / perMinute)
  }
  const frames = n % base
  const totalSeconds = Math.floor(n / base)
  const pad = (v: number) => String(v).padStart(2, '0')
  return (
    `${pad(Math.floor(totalSeconds / 3600))}:${pad(Math.floor(totalSeconds / 60) % 60)}:` +
    `${pad(totalSeconds % 60)}${drop ? ';' : ':'}${pad(frames)}`
  )
}

/** Whether `timing` has a timecode this rate can hold. */
export function hasSourceTimecode(timing: MediaTiming | null | undefined): boolean {
  const tc = parseTimecode(timing?.startTimecode)
  return tc !== null && tc.frames < timebase(timing?.fps)
}

/** `seconds` into the file, as the file's own timecode; null when it has none. */
export function formatSourceTimecode(seconds: number, timing: MediaTiming): string | null {
  const start = parseTimecode(timing.startTimecode)
  const base = timebase(timing.fps)
  if (!start || start.frames >= base) return null
  const rate = timing.fps && timing.fps > 0 ? timing.fps : base
  return framesToTimecode(
    timecodeToFrames(start, base) + frameIndex(Math.max(0, seconds), rate),
    base,
    start.dropFrame,
  )
}

export interface TimeDisplay {
  format: TimeFormat
  origin: TimeOrigin
  timing: MediaTiming
}

/**
 * A time as the player shows it. The origin only matters in the timecode
 * format: frames and M:SS always count from the start of the file.
 */
export function formatMediaTime(seconds: number, { format, origin, timing }: TimeDisplay): string {
  const fps = timing.fps && timing.fps > 0 ? timing.fps : 24
  if (format === 'frames') return formatFrames(seconds, fps)
  if (format === 'standard') return formatTime(seconds)
  if (origin === 'source') {
    const own = formatSourceTimecode(seconds, timing)
    if (own !== null) return own
  }
  return formatTimecode(seconds, fps)
}
