"use strict";

const fs = require("node:fs");

// The Engine produces mono 16 kHz PCM for Whisper. Only skip contiguous
// digital silence. Unsupported WAV formats keep the original offset.
function leadingSilenceMs(wav) {
  const fd = fs.openSync(wav, "r");
  try {
    const prefix = Buffer.alloc(321024);
    const count = fs.readSync(fd, prefix, 0, prefix.length, 0);
    if (prefix.toString("ascii", 0, 4) !== "RIFF" || prefix.toString("ascii", 8, 12) !== "WAVE") return 0;
    let pcm = false;
    for (let pos = 12; pos + 8 <= count;) {
      const type = prefix.toString("ascii", pos, pos + 4);
      const size = prefix.readUInt32LE(pos + 4);
      pos += 8;
      if (type === "fmt " && size >= 16 && pos + 16 <= count) {
        pcm = prefix.readUInt16LE(pos) === 1 && prefix.readUInt16LE(pos + 2) === 1 &&
          prefix.readUInt32LE(pos + 4) === 16000 && prefix.readUInt16LE(pos + 14) === 16;
      }
      if (type === "data" && pcm) {
        const end = Math.min(count, pos + size);
        for (let sample = pos; sample + 1 < end; sample += 2) {
          if (prefix.readInt16LE(sample) !== 0) {
            const ms = Math.floor((sample - pos) / 32);
            return ms >= 250 ? ms : 0;
          }
        }
        return 0;
      }
      pos += size + (size % 2);
    }
    return 0;
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { leadingSilenceMs };
