"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const profiles = require("../PremiereHub/engine/resource-profiles");

test("resource profiles bound real CPU, RAM and concurrency settings", () => {
  const lowRam = profiles.resolve("desempenho", 16, 8 * 1024 ** 3);
  const highRam = profiles.resolve("desempenho", 16, 16 * 1024 ** 3);
  const economy = profiles.resolve("economico", 4, 8 * 1024 ** 3);
  const balanced = profiles.resolve("equilibrado", 16, 8 * 1024 ** 3);
  assert.equal(lowRam.maxConcurrent, 1);
  assert.equal(highRam.maxConcurrent, 2);
  assert.equal(economy.ffmpegThreads, 1);
  assert.ok(economy.whisperThreads < balanced.whisperThreads);
  assert.ok(balanced.maxRamMB <= balanced.memoryMB * 0.35);
});
