"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Cache = require("../PremiereHub/engine/audio-analysis-cache");

test("audio analysis cache keys include media identity and edit ranges and reuse bounded WAVs", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ph-cache-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sourceDir = path.join(root, "source"); fs.mkdirSync(sourceDir);
  const cache = new Cache(path.join(root, "cache"), 1024 * 1024);
  const media = path.join(sourceDir, "source.wav");
  fs.writeFileSync(media, Buffer.alloc(128, 7));
  const clip = { mediaPath: media, start: 0, end: 1, inPt: 0, outPt: 1 };
  const key = cache.sequenceKey([clip], { rate: 16000 });
  assert.equal(cache.sequenceKey([{ ...clip, inPt: 0.1 }], { rate: 16000 }) === key, false);
  const wav = path.join(root, "mixed.wav"); fs.writeFileSync(wav, Buffer.alloc(64, 9));
  const stored = cache.put(key, wav);
  assert.ok(stored);
  assert.equal(cache.get(key).size, 64);
  fs.utimesSync(media, new Date(), new Date(Date.now() + 3000));
  assert.notEqual(cache.sequenceKey([clip], { rate: 16000 }), key);
  assert.equal(cache.get("../bad"), null);
});
