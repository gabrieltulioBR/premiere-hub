"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const waveform = require("../PremiereHub/engine/waveform");

function pcm16(samples, sampleRate = 16000, channels = 1) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, i) => data.writeInt16LE(sample, i * 2));
  const out = Buffer.alloc(44 + data.length);
  out.write("RIFF", 0); out.writeUInt32LE(36 + data.length, 4); out.write("WAVE", 8);
  out.write("fmt ", 12); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20);
  out.writeUInt16LE(channels, 22); out.writeUInt32LE(sampleRate, 24);
  out.writeUInt32LE(sampleRate * channels * 2, 28); out.writeUInt16LE(channels * 2, 32);
  out.writeUInt16LE(16, 34); out.write("data", 36); out.writeUInt32LE(data.length, 40);
  data.copy(out, 44);
  return out;
}

test("PCM waveform uses measured peaks and clamps the bin count", () => {
  const result = waveform.pcm16Waveform(pcm16([0, 16384, 0, -32768]), 1);
  assert.equal(result.sampleRate, 16000);
  assert.equal(result.duration, 4 / 16000);
  assert.equal(result.peaks.length, 4);
  assert.deepEqual(result.peaks, [0, 0.5, 0, 1]);
});

test("waveform rejects malformed and non-PCM audio", () => {
  assert.throws(() => waveform.pcm16Waveform(Buffer.from("bad")), /WAV PCM invalido/);
  const wav = pcm16([1]);
  wav.writeUInt16LE(3, 20);
  assert.throws(() => waveform.pcm16Waveform(wav), /WAV PCM 16-bit/);
});

test("streaming waveform file reader matches in-memory PCM results", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ph-wave-") );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "fixture.wav");
  fs.writeFileSync(file, pcm16([0, 16384, 0, -32768, 8192, -4096]));
  assert.deepEqual(waveform.pcm16WaveformFile(file, 32), waveform.pcm16Waveform(fs.readFileSync(file), 32));
});
