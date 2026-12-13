"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const captions = require("../PremiereHub/engine/caption-segments");

test("caption search and replace is literal, case-insensitive, and keeps timing", () => {
  const original = [{ start: 1, end: 2, text: "Eco eco (eco)" }];
  const result = captions.replaceText(original, "eco", "voz");
  assert.equal(result.count, 3);
  assert.equal(result.segments[0].text, "voz voz (voz)");
  assert.deepEqual([result.segments[0].start, result.segments[0].end], [1, 2]);
  assert.equal(original[0].text, "Eco eco (eco)");
});

test("caption segment validation rejects invalid and unordered timings", () => {
  assert.equal(captions.validate([{ start: 0.2, end: 0.5, text: "a" }, { start: 0.1, end: 0.4, text: "b" }]).ok, false);
  assert.equal(captions.validate([{ start: 1, end: 1, text: "bad" }]).ok, false);
  assert.equal(captions.validate([{ start: 0, end: 1, text: "ok" }]).ok, true);
});

test("caption split uses the user supplied time and merge preserves surrounding timing", () => {
  const source = [{ start: 1, end: 3, text: "Um dois três quatro" }, { start: 4, end: 5, text: "final" }];
  const split = captions.splitSegment(source, 0, 2.25);
  assert.deepEqual(split, [
    { start: 1, end: 2.25, text: "Um dois" },
    { start: 2.25, end: 3, text: "três quatro" },
    { start: 4, end: 5, text: "final" }
  ]);
  assert.equal(captions.validate(split).ok, true);
  assert.deepEqual(captions.mergeWithPrevious(split, 1), [{ start: 1, end: 3, text: "Um dois três quatro" }, source[1]]);
  assert.throws(() => captions.splitSegment(source, 0, 1), /ponto de divisão/);
});
