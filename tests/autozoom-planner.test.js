"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const planner = require("../PremiereHub/engine/autozoom-planner");
const jsx = fs.readFileSync(path.join(__dirname, "../PremiereHub/jsx/premiere.jsx"), "utf8");

test("Auto-Zoom plan follows clip cuts/pauses, minimum interval, track and intensity controls", () => {
  const clips = [
    { track: 0, start: 0, end: 3 }, { track: 0, start: 3, end: 5 },
    { track: 1, start: 7, end: 9 }, { track: 1, start: 14, end: 16 }
  ];
  const result = planner.plan(clips, 20, { duration: 2, minInterval: 4, baseScale: 120, trigger: "both" });
  assert.deepEqual(result.intervals.map((item) => item.type), ["cut", "pause", "pause"]);
  assert.deepEqual(result.intervals.map((item) => item.scale), [115, 120, 120]);
  const onlyTrack = planner.plan(clips.filter((item) => item.track === 1), 20, { trigger: "pauses" });
  assert.equal(onlyTrack.intervals.length, 1);
  assert.match(onlyTrack.intervalsData, /^14\.000\|/);
});

test("Auto-Zoom plan rejects excessive duration by clamping and tolerates invalid user values", () => {
  const result = planner.plan([{ start: 0, end: 1 }, { start: 2, end: 3 }], 3, { duration: 99, minInterval: 0, baseScale: 300 });
  assert.equal(result.intervals.length, 1);
  assert.equal(result.intervals[0].end, 3);
  assert.equal(result.zoomDuration, 12);
  assert.equal(result.baseScale, 250);
  assert.equal(result.intervals[0].type, "pause");
  // A one-second pause uses 0.55 + 1/3 intensity rather than the fixed 0.75 for a cut.
  assert.equal(result.intervals[0].scale, 233);
});

function mockPremiere() {
  const ticks = 254016000000;
  class Time {
    constructor(seconds = 0) { this.seconds = seconds; }
    get ticks() { return String(Math.round(this.seconds * ticks)); }
  }
  const writes = [];
  function clip(start, end, track) {
    const keys = [0.25];
    const scale = {
      displayName: "Scale", getKeys: () => keys,
      setTimeVarying() {}, addKey(t) { keys.push(t); },
      setValueAtKey(t, value) { writes.push([track, start + t, value]); },
      setInterpolationTypeAtKey(t) { if (t === 0.25) writes.push(["unrelated key"]); }
    };
    const effect = { displayName: "Transform", properties: { 0: scale, numItems: 1 } };
    return { start: new Time(start), end: new Time(end), components: { 0: effect, numItems: 1 } };
  }
  const v1 = { isLocked: () => false, clips: { 0: clip(0, 20, 1), numItems: 1 } };
  const v2 = {
    isLocked: () => false, clips: { numItems: 0 },
    overwriteClip(item, start) {
      this.clips[this.clips.numItems++] = clip(Number(start) / ticks, 20, 2);
      return true;
    }
  };
  const seq = { sequenceID: "test", timebase: String(ticks / 25), videoTracks: { 0: v1, 1: v2, numTracks: 2 } };
  const host = vm.createContext({ app: { project: { activeSequence: seq } }, Time });
  vm.runInContext(jsx, host);
  host.phGetSequenceAudioLayout = () => "OK:current";
  host._phFindAdjustmentLayer = () => ({ name: "Camada de ajuste" });
  return { host, writes, v1, v2 };
}

test("Auto-Zoom sends the previewed timing and per-interval intensity to JSX, preserving legacy pairs", () => {
  const { host, writes } = mockPremiere();
  const result = planner.plan([{ start: 0, end: 3 }, { start: 3, end: 5 }, { start: 9, end: 15 }],
    15, { duration: 2, minInterval: 4, baseScale: 120 });
  assert.match(host.phApplyAutoZoom("clip", "smooth", 120, result.intervalsData, "", "current"), /^OK:/);
  assert.deepEqual(writes.map(([track, , scale]) => [track, scale]),
    [100, 115, 115, 100, 100, 120, 120, 100].map(scale => [1, scale]));
  assert.deepEqual([writes[0][1], writes[3][1], writes[4][1], writes[7][1]], [3, 5, 9, 11]);
  writes.length = 0;
  assert.match(host.phApplyAutoZoom("clip", "smooth", 112, "12.000|14.000", ""), /^OK:/);
  assert.deepEqual(writes.map(w => w[2]), [100, 112, 112, 100]);
});

test("Auto-Zoom keeps a frame between serialized adjustment clips even when the requested duration exceeds the interval", () => {
  const { host, writes, v2 } = mockPremiere();
  const clips = [0, 2, 3, 5.039, 5.040, 9].map(start => ({ start, end: start + 1 }));
  const result = planner.plan(clips, 16, { duration: 3, minInterval: 1, frameSeconds: 1 / 25 });
  assert.deepEqual(result.intervals.map(i => i.start), [2, 5.04, 9]);
  assert.match(host.phApplyAutoZoom("adjustment", "smooth", 118, result.intervalsData, "", "current"), /^OK:.*V2/);
  assert.equal(v2.clips.numItems, 3);
  assert.equal(writes.length, 12);
  assert.ok(writes.every(w => w[0] === 2));
});

test("Auto-Zoom rejects malformed or stale plans before editing and never redirects an adjustment to V1", () => {
  const { host, writes, v1, v2 } = mockPremiere();
  for (const data of ["", "1|2|117;3|4|251", "1|2|110|120", "|3|112", "2|Infinity|115", "1|3;2|4", "1|2;2.039|3"]) {
    assert.match(host.phApplyAutoZoom("adjustment", "smooth", 118, data, "", "current"), /^ERR:/);
  }
  assert.match(host.phApplyAutoZoom("clip", "smooth", 118, "1|2|118", "", "old"), /^ERR:/);
  assert.match(host.phApplyAutoZoom("clip", "smooth", 118, "1|2|118;19|21|120", "", "current"), /^ERR:/);
  host._phFindAdjustmentLayer = () => null;
  assert.match(host.phApplyAutoZoom("adjustment", "smooth", 118, "1|2|118", "", "current"), /^ERR:/);
  v1.isLocked = () => true;
  assert.match(host.phApplyAutoZoom("clip", "smooth", 118, "1|2|118", "", "current"), /^ERR:/);
  assert.equal(v2.clips.numItems, 0);
  assert.deepEqual(writes, []);
});
