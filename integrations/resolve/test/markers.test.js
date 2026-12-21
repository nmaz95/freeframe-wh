'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { parseFrameRate, framesToTimecode, timecodeToFrames } = require('../plugin/lib/timecode');
const { planSync, desiredMarkers, markerNote } = require('../plugin/lib/markers');
const bridge = require('../plugin/lib/resolve');

const comment = (id, seconds, extra = {}) => ({
  id, timecode_start: seconds, timecode_end: null, body: `body ${id}`, resolved: false,
  created_at: `2026-12-01T10:00:0${id.length}Z`, author: { id: 'u1', name: 'Ada' }, replies: [], ...extra,
});

test('parseFrameRate reads what a timeline setting says', () => {
  assert.deepEqual(parseFrameRate('25'), { fps: 25, base: 25 });
  assert.deepEqual(parseFrameRate(24.0), { fps: 24, base: 24 });
  assert.equal(parseFrameRate('23.976').base, 24);
  assert.ok(Math.abs(parseFrameRate('23.976').fps - 24000 / 1001) < 1e-9);
  assert.ok(Math.abs(parseFrameRate('29.97 DF').fps - 30000 / 1001) < 1e-9);
  assert.throws(() => parseFrameRate(''), /frame rate/);
});

test('timecode round-trips, non-drop and drop-frame', () => {
  assert.equal(framesToTimecode(90000, 25), '01:00:00:00');
  assert.equal(timecodeToFrames('01:00:00:00', 25), 90000);
  assert.equal(framesToTimecode(90000 + 62, 25), '01:00:02:12');
  // 29.97 drop-frame: frame numbers 00 and 01 are skipped each minute but every tenth.
  assert.equal(framesToTimecode(1800, 30, true), '00:01:00;02');
  assert.equal(framesToTimecode(17982, 30, true), '00:10:00;00');
  assert.equal(framesToTimecode(107892, 30, true), '01:00:00;00');
  for (const f of [0, 1799, 1800, 17981, 17982, 107892, 123456]) {
    assert.equal(timecodeToFrames(framesToTimecode(f, 30, true), 30, true), f);
    assert.equal(timecodeToFrames(framesToTimecode(f, 60, true), 60, true), f);
  }
  assert.equal(timecodeToFrames('nonsense', 25), null);
});

test('a comment lands on its frame, a range gets a duration, resolved is green', () => {
  const { markers } = desiredMarkers([
    comment('a', 2.48),
    comment('b', 10, { timecode_end: 12, resolved: true, author: null, guest_author: { name: 'Client' } }),
    comment('c', null),
  ], { fps: 25 });
  assert.deepEqual(markers, [
    { frame: 62, color: 'Blue', name: 'Ada', note: 'body a', duration: 1, customData: 'freeframe:a' },
    { frame: 250, color: 'Green', name: 'Client', note: 'body b', duration: 50, customData: 'freeframe:b' },
  ]);
});

test('replies are folded into the note', () => {
  const note = markerNote(comment('a', 1, {
    replies: [{ body: 'fixed', author: { name: 'Ed' }, replies: [{ body: 'thanks', guest_author: { name: 'Client' }, replies: [] }] }],
  }));
  assert.equal(note, 'body a\n\nEd: fixed\n\nClient: thanks');
});

test('two comments on one frame, or one on an editor marker, take the next free frame', () => {
  const plan = planSync(
    { 50: { color: 'Red', name: 'mine', note: '', duration: 1, customData: '' } },
    [comment('a', 2), comment('bb', 2), comment('ccc', 2.04)],
    { fps: 25, frameCount: 1000 },
  );
  assert.deepEqual(plan.add.map((m) => [m.customData, m.frame]), [
    ['freeframe:a', 51], ['freeframe:bb', 52], ['freeframe:ccc', 53],
  ]);
  assert.deepEqual(plan.remove, []);
});

test('a comment after the end of the timeline is skipped, not forced in', () => {
  const plan = planSync({}, [comment('a', 2), comment('b', 100)], { fps: 25, frameCount: 500 });
  assert.equal(plan.add.length, 1);
  assert.deepEqual(plan.skipped, [{ commentId: 'b', reason: 'after the end of the timeline' }]);
});

test('a second sync changes only what changed, and never the editor\'s markers', () => {
  const table = {
    10: { color: 'Red', name: 'mine', note: 'keep me', duration: 1, customData: '' },
    50: { color: 'Blue', name: 'Ada', note: 'body a', duration: 1, customData: 'freeframe:a' },
    75: { color: 'Blue', name: 'Ada', note: 'body b', duration: 1, customData: 'freeframe:b' },
    100: { color: 'Blue', name: 'Ada', note: 'body gone', duration: 1, customData: 'freeframe:gone' },
    // A copy of a's marker pasted elsewhere.
    300: { color: 'Blue', name: 'Ada', note: 'body a', duration: 1, customData: 'freeframe:a' },
  };
  const plan = planSync(table, [comment('a', 2), comment('b', 3, { resolved: true }), comment('new', 8)], {
    fps: 25, frameCount: 1000,
  });
  assert.deepEqual(plan.remove.sort((x, y) => x - y), [75, 100, 300]);
  assert.deepEqual(plan.add.map((m) => [m.customData, m.frame, m.color]), [
    ['freeframe:b', 75, 'Green'], ['freeframe:new', 200, 'Blue'],
  ]);
  assert.equal(plan.kept, 1);
});

/** A Resolve timeline that keeps markers the way Resolve does: one per frame. */
function fakeResolve({ frameRate = '25', start = '01:00:00:00', length = 1000, markers = {} } = {}) {
  const { base } = parseFrameRate(frameRate);
  const state = { markers: { ...markers }, playhead: start };
  const startFrame = timecodeToFrames(start, base);
  const timeline = {
    GetName: () => 'Timeline 1',
    GetUniqueId: () => 'tl-1',
    GetSetting: (key) => (key === 'timelineFrameRate' ? frameRate : '0'),
    GetStartTimecode: () => start,
    GetStartFrame: () => startFrame,
    GetEndFrame: () => startFrame + length,
    GetMarkers: () => state.markers,
    AddMarker: (frame, color, name, note, duration, customData) => {
      if (state.markers[frame]) return false;
      state.markers[frame] = { color, name, note, duration, customData };
      return true;
    },
    DeleteMarkerAtFrame: (frame) => {
      if (!state.markers[frame]) return false;
      delete state.markers[frame];
      return true;
    },
    // Promises on purpose: the bridge has to work with either kind of answer.
    GetCurrentTimecode: async () => state.playhead,
    SetCurrentTimecode: async (tc) => {
      state.playhead = tc;
      return true;
    },
  };
  const project = { GetName: () => 'Spot', GetCurrentTimeline: () => timeline };
  const resolve = {
    GetVersionString: () => '21.1.2.10',
    GetProjectManager: () => ({ GetCurrentProject: () => project }),
  };
  return { resolve, state };
}

test('sync puts markers on the timeline, a second sync is a no-op, remove leaves the editor\'s', async () => {
  const { resolve, state } = fakeResolve({
    markers: { 10: { color: 'Red', name: 'mine', note: '', duration: 1, customData: '' } },
  });
  const comments = [comment('a', 2), comment('b', 4, { resolved: true })];

  const first = await bridge.syncMarkers(resolve, comments);
  assert.deepEqual([first.added, first.removed, first.kept, first.failed], [2, 0, 0, 0]);
  assert.equal(state.markers[50].customData, 'freeframe:a');
  assert.equal(state.markers[100].color, 'Green');
  assert.equal(first.timeline.id, 'tl-1');

  const second = await bridge.syncMarkers(resolve, comments);
  assert.deepEqual([second.added, second.removed, second.kept], [0, 0, 2]);

  assert.deepEqual(await bridge.removeMarkers(resolve), { removed: 2 });
  assert.deepEqual(Object.keys(state.markers), ['10']);
});

test('the playhead moves to a comment and reads back as seconds into the cut', async () => {
  const { resolve, state } = fakeResolve();
  assert.deepEqual(await bridge.goToSeconds(resolve, 2.48), { timecode: '01:00:02:12' });
  assert.equal(state.playhead, '01:00:02:12');
  const at = await bridge.playhead(resolve);
  assert.equal(at.seconds, 62 / 25);
});

test('with no timeline open the bridge says so', async () => {
  const resolve = {
    GetVersionString: () => '21',
    GetProjectManager: () => ({ GetCurrentProject: () => ({ GetName: () => 'Spot', GetCurrentTimeline: () => null }) }),
  };
  await assert.rejects(bridge.syncMarkers(resolve, []), /Open a timeline/);
  assert.deepEqual(await bridge.describe(resolve), { version: '21', project: 'Spot', timeline: null });
});

// A reel exported from further along a timeline: 00:02:30:00 after its start.
const REEL = '01:02:30:00';
const REEL_OFFSET = 150 * 25;

test('placement reads where the file starts on the timeline', async () => {
  const { resolve } = fakeResolve({ length: 10000 });
  const { info } = await bridge.timelineContext(resolve);
  assert.deepEqual(bridge.placement(info, REEL), { offset: REEL_OFFSET, sourceTimecode: REEL, note: null });
  assert.deepEqual(bridge.placement(info, '01:00:00:00'), { offset: 0, sourceTimecode: '01:00:00:00', note: null });
  assert.deepEqual(bridge.placement(info, null), { offset: 0, sourceTimecode: null, note: null });
  // An export set to start at zero, or a file from another timeline: from the start, and say so.
  assert.equal(bridge.placement(info, '00:00:00:00').offset, 0);
  assert.match(bridge.placement(info, '00:00:00:00').note, /not in this timeline/);
  assert.match(bridge.placement(info, '05:00:00:00').note, /not in this timeline/);
});

test('a reel\'s comments land on its part of the timeline, not at the start', async () => {
  const { resolve, state } = fakeResolve({ length: 10000 });
  const result = await bridge.syncMarkers(resolve, [comment('a', 2), comment('b', 4)], REEL);
  assert.equal(result.added, 2);
  assert.deepEqual(Object.keys(state.markers).map(Number), [REEL_OFFSET + 50, REEL_OFFSET + 100]);
  assert.equal(result.placement.offset, REEL_OFFSET);

  // The same comments again, same place: nothing to do.
  const again = await bridge.syncMarkers(resolve, [comment('a', 2), comment('b', 4)], REEL);
  assert.deepEqual([again.added, again.removed, again.kept], [0, 0, 2]);
});

test('the playhead maps to and from the reel\'s own seconds', async () => {
  const { resolve, state } = fakeResolve({ length: 10000 });
  assert.deepEqual(await bridge.goToSeconds(resolve, 2, REEL), { timecode: '01:02:32:00' });
  assert.equal((await bridge.playhead(resolve, REEL, 60)).seconds, 2);

  // Before the reel, or after its end: a comment there would be on no frame.
  state.playhead = '01:01:00:00';
  await assert.rejects(bridge.playhead(resolve, REEL, 60), /outside this video/);
  state.playhead = '01:04:00:00';
  await assert.rejects(bridge.playhead(resolve, REEL, 60), /outside this video/);
});
