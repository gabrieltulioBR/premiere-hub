"use strict";
var fs = require("fs");

function pcm16Waveform(buffer, bins) {
  bins = Math.max(32, Math.min(2000, Number(bins) || 600));
  if (!Buffer.isBuffer(buffer) || buffer.length < 44 || buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("WAV PCM invalido.");
  }
  var offset = 12;
  var format = null;
  var channels = 0;
  var sampleRate = 0;
  var bits = 0;
  var dataOffset = -1;
  var dataLength = 0;
  while (offset + 8 <= buffer.length) {
    var id = buffer.toString("ascii", offset, offset + 4);
    var size = buffer.readUInt32LE(offset + 4);
    var start = offset + 8;
    if (start + size > buffer.length) throw new Error("Chunk WAV truncado.");
    if (id === "fmt " && size >= 16) {
      format = buffer.readUInt16LE(start);
      channels = buffer.readUInt16LE(start + 2);
      sampleRate = buffer.readUInt32LE(start + 4);
      bits = buffer.readUInt16LE(start + 14);
    } else if (id === "data") {
      dataOffset = start;
      dataLength = size;
      break;
    }
    offset = start + size + (size % 2);
  }
  if (format !== 1 || channels < 1 || channels > 8 || bits !== 16 || dataOffset < 0 || !sampleRate) {
    throw new Error("Waveform requer WAV PCM 16-bit intercalado.");
  }
  var frameBytes = channels * 2;
  var frames = Math.floor(dataLength / frameBytes);
  if (!frames) throw new Error("WAV sem amostras.");
  var count = Math.min(bins, frames);
  var peaks = new Array(count);
  for (var b = 0; b < count; b++) {
    var from = Math.floor(b * frames / count);
    var to = Math.max(from + 1, Math.floor((b + 1) * frames / count));
    var peak = 0;
    for (var frame = from; frame < to; frame++) {
      for (var channel = 0; channel < channels; channel++) {
        var sample = buffer.readInt16LE(dataOffset + frame * frameBytes + channel * 2) / 32768;
        var magnitude = Math.abs(sample);
        if (magnitude > peak) peak = magnitude;
      }
    }
    peaks[b] = Math.round(peak * 1000) / 1000;
  }
  return { sampleRate: sampleRate, channels: channels, duration: frames / sampleRate, peaks: peaks };
}

function pcm16WaveformFile(filePath, bins) {
  bins = Math.max(32, Math.min(2000, Number(bins) || 600));
  var fd = fs.openSync(filePath, "r");
  try {
    var header = Buffer.alloc(12);
    if (fs.readSync(fd, header, 0, 12, 0) !== 12 || header.toString("ascii", 0, 4) !== "RIFF" || header.toString("ascii", 8, 12) !== "WAVE") throw new Error("WAV PCM invalido.");
    var fileSize = fs.fstatSync(fd).size;
    var offset = 12; var format = null; var channels = 0; var sampleRate = 0; var bits = 0; var dataOffset = -1; var dataLength = 0;
    while (offset + 8 <= fileSize) {
      var chunkHeader = Buffer.alloc(8);
      if (fs.readSync(fd, chunkHeader, 0, 8, offset) !== 8) break;
      var id = chunkHeader.toString("ascii", 0, 4); var size = chunkHeader.readUInt32LE(4); var start = offset + 8;
      if (start + size > fileSize) throw new Error("Chunk WAV truncado.");
      if (id === "fmt " && size >= 16) {
        var fmt = Buffer.alloc(16);
        if (fs.readSync(fd, fmt, 0, 16, start) !== 16) throw new Error("Formato WAV truncado.");
        format = fmt.readUInt16LE(0); channels = fmt.readUInt16LE(2); sampleRate = fmt.readUInt32LE(4); bits = fmt.readUInt16LE(14);
      } else if (id === "data") { dataOffset = start; dataLength = size; break; }
      offset = start + size + (size % 2);
    }
    if (format !== 1 || channels < 1 || channels > 8 || bits !== 16 || dataOffset < 0 || !sampleRate) throw new Error("Waveform requer WAV PCM 16-bit intercalado.");
    var frameBytes = channels * 2; var frames = Math.floor(dataLength / frameBytes);
    if (!frames) throw new Error("WAV sem amostras.");
    var count = Math.min(bins, frames); var peaks = new Array(count); var block = Buffer.allocUnsafe(256 * 1024);
    for (var b = 0; b < count; b++) {
      var from = Math.floor(b * frames / count); var to = Math.max(from + 1, Math.floor((b + 1) * frames / count));
      var cursor = from; var peak = 0;
      while (cursor < to) {
        var takeFrames = Math.min(to - cursor, Math.floor(block.length / frameBytes)); var bytes = takeFrames * frameBytes;
        var read = fs.readSync(fd, block, 0, bytes, dataOffset + cursor * frameBytes);
        if (read !== bytes) throw new Error("Dados WAV truncados.");
        for (var sample = 0; sample < bytes; sample += 2) {
          var magnitude = Math.abs(block.readInt16LE(sample) / 32768);
          if (magnitude > peak) peak = magnitude;
        }
        cursor += takeFrames;
      }
      peaks[b] = Math.round(peak * 1000) / 1000;
    }
    return { sampleRate: sampleRate, channels: channels, duration: frames / sampleRate, peaks: peaks };
  } finally { fs.closeSync(fd); }
}

module.exports = { pcm16Waveform: pcm16Waveform, pcm16WaveformFile: pcm16WaveformFile };
