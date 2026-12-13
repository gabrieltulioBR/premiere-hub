"use strict";
function normalize(name) { return ["economico", "equilibrado", "desempenho"].indexOf(name) !== -1 ? name : "equilibrado"; }
function resolve(name, cpuCount, memoryBytes) {
  var profile = normalize(name);
  var cpus = Math.max(1, Number(cpuCount) || 1);
  var memoryMB = Math.max(512, (Number(memoryBytes) || 4 * 1024 * 1024 * 1024) / 1048576);
  var config;
  if (profile === "economico") {
    config = { maxConcurrent: 1, ffmpegThreads: 1, whisperThreads: Math.min(2, cpus), cacheBytes: 512 * 1024 * 1024 };
  } else if (profile === "desempenho") {
    config = { maxConcurrent: memoryMB >= 12288 ? 2 : 1, ffmpegThreads: Math.max(2, Math.min(4, cpus - 2)), whisperThreads: Math.max(2, Math.min(6, cpus - 2)), cacheBytes: 2 * 1024 * 1024 * 1024 };
  } else {
    config = { maxConcurrent: 1, ffmpegThreads: Math.max(1, Math.min(2, cpus - 2)), whisperThreads: Math.max(2, Math.min(4, cpus - 2)), cacheBytes: 1024 * 1024 * 1024 };
  }
  config.profile = profile;
  config.cpuCount = cpus;
  config.memoryMB = Math.round(memoryMB);
  config.maxRamMB = Math.round(Math.min(memoryMB * 0.35, profile === "economico" ? 1024 : profile === "desempenho" ? 3072 : 2048));
  return config;
}
module.exports = { normalize: normalize, resolve: resolve };
