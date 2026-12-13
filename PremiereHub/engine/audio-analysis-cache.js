"use strict";
var fs = require("fs");
var path = require("path");
var crypto = require("crypto");

function AudioAnalysisCache(root, maxBytes) {
  this.root = root;
  this.maxBytes = Math.max(64 * 1024 * 1024, Number(maxBytes) || 1024 * 1024 * 1024);
  fs.mkdirSync(root, { recursive: true });
}

AudioAnalysisCache.prototype.sequenceKey = function (clips, profile) {
  var sources = (clips || []).map(function (clip) {
    var stats = fs.statSync(clip.mediaPath);
    if (!stats.isFile()) throw new Error("Mídia de origem inválida para cache.");
    return { path: path.resolve(clip.mediaPath).toLowerCase(), size: stats.size, mtimeMs: stats.mtimeMs, ctimeMs: stats.ctimeMs, fileId: String(stats.dev) + ":" + String(stats.ino),
      start: clip.start, end: clip.end, inPt: clip.inPt, outPt: clip.outPt };
  });
  var canonical = JSON.stringify({ schema: 1, algorithm: "sequence-mix-v1", profile: profile || {}, sources: sources });
  return crypto.createHash("sha256").update(canonical).digest("hex");
};

AudioAnalysisCache.prototype.filePath = function (key) {
  if (typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key)) return null;
  return path.join(this.root, key + ".wav");
};

AudioAnalysisCache.prototype.get = function (key) {
  var file = this.filePath(key);
  if (!file) return null;
  try {
    var stats = fs.statSync(file);
    if (!stats.isFile() || stats.size <= 44) return null;
    var now = new Date(); fs.utimesSync(file, now, now);
    return { key: key, path: file, size: stats.size };
  } catch (e) { return null; }
};

AudioAnalysisCache.prototype.prune = function (incomingBytes, exceptKey) {
  var entries = [];
  var total = 0;
  var freed = 0;
  try { entries = fs.readdirSync(this.root).filter(function (name) { return /^[a-f0-9]{64}\.wav$/.test(name); }).map(function (name) {
    var file = path.join(this.root, name); var stats = fs.statSync(file);
    total += stats.size; return { file: file, key: name.slice(0, 64), size: stats.size, mtime: stats.mtimeMs };
  }); } catch (e) { return; }
  entries.sort(function (a, b) { return a.mtime - b.mtime; });
  for (var i = 0; total + incomingBytes > this.maxBytes && i < entries.length; i++) {
    if (entries[i].key === exceptKey) continue;
    try { fs.unlinkSync(entries[i].file); total -= entries[i].size; freed += entries[i].size; } catch (e) {}
  }
  return freed;
};

AudioAnalysisCache.prototype.put = function (key, sourceFile) {
  var destination = this.filePath(key);
  if (!destination) throw new Error("Chave de cache inválida.");
  var stats = fs.statSync(sourceFile);
  if (!stats.isFile() || stats.size <= 44 || stats.size > this.maxBytes) return null;
  var existing = this.get(key);
  if (existing) return existing;
  this.prune(stats.size, key);
  var temporary = destination + ".tmp-" + process.pid + "-" + Date.now();
  try {
    fs.copyFileSync(sourceFile, temporary);
    fs.renameSync(temporary, destination);
    return { key: key, path: destination, size: stats.size };
  } catch (e) {
    try { fs.unlinkSync(temporary); } catch (ignore) {}
    return null;
  }
};

module.exports = AudioAnalysisCache;
