'use strict';

// Frame rates and timecode, as a Resolve timeline states them.

/**
 * A timeline's frame rate setting ("25", 23.976, "29.97 DF") as
 * `{fps, base}`: the real rate (24000/1001 for 23.976) and the timecode base
 * (24), the number of frames a timecode second counts.
 */
function parseFrameRate(value) {
  const n = parseFloat(String(value));
  if (!Number.isFinite(n) || n <= 0) throw new Error(`Not a frame rate: ${value}`);
  const base = Math.round(n);
  const fps = Math.abs(n - base) < 0.001 ? base : (base * 1000) / 1001;
  return { fps, base };
}

function dropCount(base) {
  // 2 frame numbers a minute at 29.97, 4 at 59.94.
  return Math.round(base / 15);
}

/** A frame count as timecode. Drop-frame uses `;` before the frames. */
function framesToTimecode(frame, base, dropFrame = false) {
  let f = Math.max(0, Math.round(frame));
  if (dropFrame) {
    const drop = dropCount(base);
    const perMinute = base * 60 - drop;
    const perTenMinutes = base * 600 - drop * 9;
    const tens = Math.floor(f / perTenMinutes);
    const rest = f % perTenMinutes;
    f += drop * 9 * tens;
    if (rest > drop) f += drop * Math.floor((rest - drop) / perMinute);
  }
  const pad = (v) => String(v).padStart(2, '0');
  const frames = f % base;
  const seconds = Math.floor(f / base);
  return [
    pad(Math.floor(seconds / 3600) % 24),
    pad(Math.floor(seconds / 60) % 60),
    pad(seconds % 60),
  ].join(':') + (dropFrame ? ';' : ':') + pad(frames);
}

/** Timecode ("01:00:00:00", "00:59:58;28") as a frame count, or null. */
function timecodeToFrames(timecode, base, dropFrame = false) {
  const m = /^(\d+)[:;.](\d+)[:;.](\d+)[:;.](\d+)$/.exec(String(timecode || '').trim());
  if (!m) return null;
  const [h, min, s, f] = m.slice(1).map(Number);
  let frames = base * (h * 3600 + min * 60 + s) + f;
  if (dropFrame) {
    const minutes = h * 60 + min;
    frames -= dropCount(base) * (minutes - Math.floor(minutes / 10));
  }
  return frames;
}

module.exports = { parseFrameRate, framesToTimecode, timecodeToFrames };
