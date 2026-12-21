'use strict';

// What the panel does in DaVinci Resolve, given the scripting object that
// WorkflowIntegration.node hands out. Every call is awaited: the module returns
// plain values in some Resolve versions and promises in others.

const { parseFrameRate, framesToTimecode, timecodeToFrames } = require('./timecode');
const { planSync, listMarkers, isOurs } = require('./markers');

class ResolveError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ResolveError';
    this.code = 'resolve';
  }
}

async function currentProject(resolve) {
  const manager = await resolve.GetProjectManager();
  return manager ? manager.GetCurrentProject() : null;
}

async function currentTimeline(resolve) {
  const project = await currentProject(resolve);
  const timeline = project ? await project.GetCurrentTimeline() : null;
  if (!timeline) throw new ResolveError('Open a timeline in DaVinci Resolve first');
  return timeline;
}

/**
 * The open timeline and what placing a comment on it needs: its real frame
 * rate, its timecode base and start, and its length.
 */
async function timelineContext(resolve) {
  const timeline = await currentTimeline(resolve);
  const { fps, base } = parseFrameRate(await timeline.GetSetting('timelineFrameRate'));
  const startTimecode = String(await timeline.GetStartTimecode());
  const dropSetting = String(await timeline.GetSetting('timelineDropFrameTimecode'));
  const dropFrame = dropSetting === '1' || startTimecode.includes(';');
  const startFrame = Number(await timeline.GetStartFrame());
  const endFrame = Number(await timeline.GetEndFrame());
  const frameCount = Number.isFinite(endFrame - startFrame) && endFrame > startFrame
    ? endFrame - startFrame
    : Infinity;
  let id = null;
  try {
    id = (await timeline.GetUniqueId()) || null;
  } catch (err) {
    id = null;
  }
  return {
    timeline,
    info: {
      id,
      name: await timeline.GetName(),
      fps,
      base,
      dropFrame,
      startTimecode,
      startOffset: timecodeToFrames(startTimecode, base, dropFrame) || 0,
      frameCount: Number.isFinite(frameCount) ? frameCount : null,
    },
  };
}

/**
 * Where a version's first frame sits on the timeline, from the timecode its
 * uploaded file starts at.
 *
 * A reel exported from part of a longer timeline carries that part's timecode;
 * its comments, timed from the start of the file, belong that far along the
 * timeline. A file with no timecode, or one that is not inside this timeline
 * (an export set to start at 00:00:00:00), is placed from the timeline's start.
 *
 * @returns {{offset: number, sourceTimecode: string|null, note: string|null}}
 *   `sourceTimecode` is set when the file's timecode was used; `note` says why
 *   one that exists was not.
 */
function placement(info, sourceTimecode) {
  const fromStart = (note) => ({ offset: 0, sourceTimecode: null, note });
  if (!sourceTimecode) return fromStart(null);
  const frames = timecodeToFrames(sourceTimecode, info.base, info.dropFrame);
  if (frames === null || frames % 1 !== 0) return fromStart(null);
  const offset = frames - info.startOffset;
  if (offset === 0) return { offset: 0, sourceTimecode, note: null };
  if (offset < 0 || (info.frameCount !== null && offset >= info.frameCount)) {
    return fromStart(`the file starts at ${sourceTimecode}, which is not in this timeline`);
  }
  return { offset, sourceTimecode, note: null };
}

/** Seconds into the version, as the timeline's own timecode at that frame. */
function secondsToTimecode(info, seconds, offset = 0) {
  const frame = Math.max(0, Math.round(seconds * info.fps));
  return framesToTimecode(info.startOffset + offset + frame, info.base, info.dropFrame);
}

/** What the status bar shows; never throws for "nothing open". */
async function describe(resolve) {
  const out = { version: await resolve.GetVersionString(), project: null, timeline: null };
  const project = await currentProject(resolve);
  if (!project) return out;
  out.project = await project.GetName();
  try {
    out.timeline = (await timelineContext(resolve)).info;
  } catch (err) {
    out.timeline = null;
  }
  return out;
}

/**
 * Make the open timeline's markers say what `comments` say. Returns counts:
 * `{added, removed, kept, failed, skipped}`.
 */
async function syncMarkers(resolve, comments, sourceTimecode = null) {
  const { timeline, info } = await timelineContext(resolve);
  const placed = placement(info, sourceTimecode);
  const plan = planSync(await timeline.GetMarkers(), comments, {
    fps: info.fps,
    frameCount: info.frameCount === null ? Infinity : info.frameCount,
    offset: placed.offset,
  });
  let removed = 0;
  for (const frame of plan.remove) {
    if (await timeline.DeleteMarkerAtFrame(frame)) removed += 1;
  }
  let added = 0;
  let failed = 0;
  for (const m of plan.add) {
    const ok = await timeline.AddMarker(m.frame, m.color, m.name, m.note, m.duration, m.customData);
    if (ok) added += 1;
    else failed += 1;
  }
  return { added, removed, kept: plan.kept, failed, skipped: plan.skipped.length, timeline: info, placement: placed };
}

/** Delete every marker the panel added to the open timeline; the editor's stay. */
async function removeMarkers(resolve) {
  const { timeline } = await timelineContext(resolve);
  const ours = listMarkers(await timeline.GetMarkers()).filter(isOurs);
  let removed = 0;
  for (const marker of ours) {
    if (await timeline.DeleteMarkerAtFrame(marker.frame)) removed += 1;
  }
  return { removed };
}

/** Move the playhead to `seconds` into the version. */
async function goToSeconds(resolve, seconds, sourceTimecode = null) {
  const { timeline, info } = await timelineContext(resolve);
  const timecode = secondsToTimecode(info, seconds, placement(info, sourceTimecode).offset);
  if (!(await timeline.SetCurrentTimecode(timecode))) {
    throw new ResolveError('Resolve did not move the playhead. Open the Edit, Cut or Color page and try again.');
  }
  return { timecode };
}

/**
 * Where the playhead is, as `{seconds, timecode}`: seconds into the version.
 * Throws when the playhead is before the version's first frame, or past
 * `durationSeconds` when that is given: a comment there would be on no frame.
 */
async function playhead(resolve, sourceTimecode = null, durationSeconds = null) {
  const { timeline, info } = await timelineContext(resolve);
  const timecode = String(await timeline.GetCurrentTimecode());
  const frames = timecodeToFrames(timecode, info.base, info.dropFrame);
  if (frames === null) {
    throw new ResolveError('Resolve did not say where the playhead is. Open the Edit, Cut or Color page and try again.');
  }
  const seconds = (frames - info.startOffset - placement(info, sourceTimecode).offset) / info.fps;
  if (seconds < 0 || (typeof durationSeconds === 'number' && durationSeconds > 0 && seconds > durationSeconds)) {
    throw new ResolveError(`The playhead (${timecode}) is outside this video's part of the timeline`);
  }
  return { seconds, timecode };
}

module.exports = {
  ResolveError, timelineContext, placement, secondsToTimecode, describe,
  syncMarkers, removeMarkers, goToSeconds, playhead,
};
