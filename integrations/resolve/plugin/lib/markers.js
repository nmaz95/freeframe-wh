'use strict';

// FreeFrame comments as Resolve timeline markers: what to add and remove so a
// timeline shows the comments of one version. Pure, so it is tested without
// Resolve; lib/resolve.js applies the plan.

// Every marker the panel adds carries `freeframe:<comment id>` as its custom
// data. That is how a later sync finds its own markers again, updates them in
// place, and never touches a marker the editor made.
const CUSTOM_DATA_PREFIX = 'freeframe:';

const COLOR_OPEN = 'Blue';
const COLOR_RESOLVED = 'Green';

// A marker note is read in Resolve's small marker dialog; a long thread is
// better read in the panel.
const NOTE_MAX_CHARS = 2000;

function isOurs(marker) {
  return typeof marker.customData === 'string' && marker.customData.startsWith(CUSTOM_DATA_PREFIX);
}

function authorName(comment) {
  if (comment.author && comment.author.name) return comment.author.name;
  if (comment.guest_author && comment.guest_author.name) return comment.guest_author.name;
  return 'Guest';
}

/** The comment and its replies as one note, replies as "Name: text" lines. */
function markerNote(comment) {
  const lines = [comment.body || ''];
  const walk = (replies) => {
    (replies || []).forEach((reply) => {
      lines.push(`${authorName(reply)}: ${reply.body || ''}`);
      walk(reply.replies);
    });
  };
  walk(comment.replies);
  const note = lines.join('\n\n');
  return note.length > NOTE_MAX_CHARS ? `${note.slice(0, NOTE_MAX_CHARS - 1)}…` : note;
}

/** Resolve's marker table (`{frame: {...}}`) as a list with numeric frames. */
function listMarkers(table) {
  return Object.entries(table || {}).map(([frame, marker]) => ({
    frame: Math.round(Number(frame)),
    color: marker.color,
    name: marker.name || '',
    note: marker.note || '',
    duration: Math.max(1, Math.round(Number(marker.duration) || 1)),
    customData: marker.customData || '',
  }));
}

/**
 * The markers a timeline should carry for `comments` (top-level, replies
 * nested, as the API lists them).
 *
 * @param {object[]} comments
 * @param {object} opts
 * @param {number} opts.fps the timeline's real frame rate
 * @param {number} [opts.frameCount] timeline length in frames, when known
 * @param {number} [opts.offset] the timeline frame the version's first frame
 *   sits on: 0 for a cut that is the whole timeline, more for a reel exported
 *   from further along it
 * @param {Set<number>} [opts.taken] frames holding the editor's own markers
 * @returns {{markers: object[], skipped: {commentId: string, reason: string}[]}}
 */
function desiredMarkers(comments, { fps, frameCount = Infinity, offset = 0, taken = new Set() }) {
  const used = new Set(taken);
  const markers = [];
  const skipped = [];
  const timed = comments
    .filter((c) => typeof c.timecode_start === 'number')
    .sort((a, b) => a.timecode_start - b.timecode_start || String(a.created_at).localeCompare(String(b.created_at)));

  timed.forEach((comment) => {
    let frame = offset + Math.max(0, Math.round(comment.timecode_start * fps));
    if (frame >= frameCount) {
      skipped.push({ commentId: comment.id, reason: 'after the end of the timeline' });
      return;
    }
    // Resolve holds one marker per frame: a second comment on the same frame,
    // or one on a frame the editor marked, takes the next free one.
    while (used.has(frame)) frame += 1;
    if (frame >= frameCount) {
      skipped.push({ commentId: comment.id, reason: 'no free frame left before the end of the timeline' });
      return;
    }
    used.add(frame);
    let duration = 1;
    if (typeof comment.timecode_end === 'number' && comment.timecode_end > comment.timecode_start) {
      duration = Math.max(1, Math.round((comment.timecode_end - comment.timecode_start) * fps));
    }
    if (Number.isFinite(frameCount)) duration = Math.min(duration, frameCount - frame);
    markers.push({
      frame,
      color: comment.resolved ? COLOR_RESOLVED : COLOR_OPEN,
      name: authorName(comment),
      note: markerNote(comment),
      duration,
      customData: `${CUSTOM_DATA_PREFIX}${comment.id}`,
    });
  });
  return { markers, skipped };
}

function sameMarker(a, b) {
  return a.frame === b.frame && a.color === b.color && a.name === b.name
    && a.note === b.note && a.duration === b.duration;
}

/**
 * What a sync changes on a timeline.
 *
 * @param {object} table the timeline's markers, as Resolve's GetMarkers gives them
 * @returns {{remove: number[], add: object[], kept: number, skipped: object[]}}
 *   `remove` lists the frames of markers to delete (before adding), `add` the
 *   markers to create. A marker that already says what its comment says stays.
 */
function planSync(table, comments, { fps, frameCount, offset = 0 }) {
  const existing = listMarkers(table);
  const ours = existing.filter(isOurs);
  const taken = new Set(existing.filter((m) => !isOurs(m)).map((m) => m.frame));
  const { markers, skipped } = desiredMarkers(comments, { fps, frameCount, offset, taken });

  const wanted = new Map(markers.map((m) => [m.customData, m]));
  const remove = [];
  const settled = new Set();
  ours.forEach((marker) => {
    const want = wanted.get(marker.customData);
    if (want && sameMarker(marker, want)) settled.add(marker.customData);
    // By frame, so that a stale or duplicated marker goes and the good one stays.
    else remove.push(marker.frame);
  });
  const add = markers.filter((m) => !settled.has(m.customData));
  return { remove, add, kept: markers.length - add.length, skipped };
}

module.exports = {
  CUSTOM_DATA_PREFIX, COLOR_OPEN, COLOR_RESOLVED,
  authorName, markerNote, listMarkers, isOurs, desiredMarkers, planSync,
};
