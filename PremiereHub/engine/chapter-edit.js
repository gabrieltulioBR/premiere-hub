"use strict";

function parseTimestamp(value) {
  var match = String(value || "").match(/^(?:(\d{1,3}):)?([0-5]?\d):([0-5]?\d)$/);
  if (!match) return null;
  var hours = match[1] ? Number(match[1]) : 0;
  var minutes = Number(match[2]); var seconds = Number(match[3]);
  return hours * 3600 + minutes * 60 + seconds;
}

function parseYoutubeChapterText(raw) {
  var lines = String(raw || "").split(/\r?\n/).map(function (line) { return line.trim(); }).filter(Boolean);
  if (!lines.length || lines.length > 100) throw new Error("Informe entre 1 e 100 capítulos.");
  var chapters = lines.map(function (line) {
    var match = line.match(/^((?:\d{1,3}:)?[0-5]?\d:[0-5]?\d)\s+(.{1,120})$/);
    var start = match ? parseTimestamp(match[1]) : null;
    var title = match ? match[2].replace(/[|\r\n]+/g, " ").trim() : "";
    if (start === null || !title) throw new Error("Cada linha deve conter horário MM:SS (ou H:MM:SS) e título.");
    return { start: start, title: title };
  });
  if (chapters[0].start !== 0) throw new Error("O primeiro capítulo deve começar em 00:00.");
  for (var i = 1; i < chapters.length; i++) {
    if (chapters[i].start - chapters[i - 1].start < 10) throw new Error("Os horários devem crescer com intervalo mínimo de 10 segundos.");
  }
  return { chapters: chapters, markersData: chapters.map(function (item) { return item.start + "|" + item.title.replace(/;;/g, "-"); }).join(";;"), text: chapters.map(function (item) {
    var hours = Math.floor(item.start / 3600); var mins = Math.floor((item.start % 3600) / 60); var sec = item.start % 60;
    var stamp = hours ? hours + ":" + String(mins).padStart(2, "0") + ":" + String(sec).padStart(2, "0") : String(mins).padStart(2, "0") + ":" + String(sec).padStart(2, "0");
    return stamp + " " + item.title;
  }).join("\n") };
}

module.exports = { parseTimestamp: parseTimestamp, parseYoutubeChapterText: parseYoutubeChapterText };
