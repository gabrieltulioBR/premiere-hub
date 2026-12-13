"use strict";
(function (root) {
  function parse(raw) {
    return String(raw || "").split(";").filter(Boolean).map(function (range) {
      var values = range.split(",");
      var start = Number(values[0]); var end = Number(values[1]);
      if (!isFinite(start) || !isFinite(end) || start < 0 || end <= start || end > 14400) return null;
      return { start: start, end: end, enabled: true };
    }).filter(Boolean);
  }
  function selected(items) { return (items || []).filter(function (item) { return item.enabled; }).slice().sort(function (a, b) { return a.start - b.start; }); }
  function serialize(items) {
    var ranges = selected(items);
    for (var i = 0; i < ranges.length; i++) {
      if (!isFinite(ranges[i].start) || !isFinite(ranges[i].end) || ranges[i].start < 0 || ranges[i].end <= ranges[i].start || ranges[i].end > 14400 || (i && ranges[i].start < ranges[i - 1].end)) {
        throw new Error("Revise os intervalos: limites inválidos ou sobrepostos.");
      }
    }
    if (!ranges.length) throw new Error("Selecione ao menos um intervalo para aplicar.");
    return ranges.map(function (item) { return item.start.toFixed(3) + "," + item.end.toFixed(3); }).join(";");
  }
  function estimate(items, duration) {
    var ranges = selected(items).filter(function (item) { return isFinite(item.start) && isFinite(item.end) && item.start >= 0 && item.end > item.start; });
    var removed = ranges.reduce(function (sum, item) { return sum + item.end - item.start; }, 0);
    return { count: ranges.length, removed: removed, finalDuration: Math.max(0, (Number(duration) || 0) - removed) };
  }
  var api = { parse: parse, selected: selected, serialize: serialize, estimate: estimate };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.PHAutoCutIntervals = api;
}(typeof window !== "undefined" ? window : this));
