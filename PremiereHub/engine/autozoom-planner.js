"use strict";

function plan(clips, duration, options) {
  options = options || {};
  var total = Number(duration) || 0;
  var hold = Math.max(0.6, Math.min(12, Number(options.duration) || 2.6));
  var minGap = Math.max(1, Math.min(60, Number(options.minInterval) || 6));
  // The host requires a full frame between adjustment clips. Older layouts omit the timebase.
  var frameSeconds = Number(options.frameSeconds);
  if (!(frameSeconds > 0 && isFinite(frameSeconds))) frameSeconds = 0.1;
  var frameMs = Math.ceil(frameSeconds * 1000);
  var baseScale = Math.max(100, Math.min(250, Number(options.baseScale) || 118));
  var trigger = options.trigger === "pauses" || options.trigger === "cuts" ? options.trigger : "both";
  var ordered = (clips || []).slice().sort(function (a, b) { return a.start - b.start; });
  var candidates = [];
  for (var i = 1; i < ordered.length; i++) {
    var previous = ordered[i - 1]; var current = ordered[i];
    if (current.start <= 1 || current.start >= total - 0.4) continue;
    var pause = current.start - previous.end;
    var type = pause >= 0.25 ? "pause" : "cut";
    if (trigger === "pauses" && type !== "pause") continue;
    if (trigger === "cuts" && type !== "cut") continue;
    candidates.push({ at: current.start, type: type, track: current.track, strength: type === "pause" ? Math.min(1, 0.55 + pause / 3) : 0.75 });
  }
  var selected = [];
  for (var c = 0; c < candidates.length; c++) {
    var candidate = candidates[c];
    // Validate the same millisecond boundaries the JSX consumer receives.
    var startMs = Math.round(candidate.at * 1000);
    var endMs = Math.round(Math.min(total, candidate.at + hold) * 1000);
    var last = selected[selected.length - 1];
    if (last && (startMs < Math.round(last.start * 1000) + Math.ceil(minGap * 1000) ||
        startMs < Math.round(last.end * 1000) + frameMs)) continue;
    if (endMs - startMs < 600) continue;
    var start = startMs / 1000;
    var end = endMs / 1000;
    selected.push({ start: start, end: end, at: candidate.at, type: candidate.type, track: candidate.track, strength: candidate.strength,
      scale: Math.round(100 + (baseScale - 100) * candidate.strength) });
  }
  return { duration: total, intensity: baseScale - 100, baseScale: baseScale, minInterval: minGap, zoomDuration: hold,
    intervals: selected, intervalsData: selected.map(function (item) { return item.start.toFixed(3) + "|" + item.end.toFixed(3) + "|" + item.scale; }).join(";") };
}

module.exports = { plan: plan };
