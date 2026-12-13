"use strict";

function validate(segments) {
  if (!Array.isArray(segments) || segments.length > 10000) return { ok: false, error: "Quantidade de segmentos invalida." };
  var previousStart = -1;
  for (var i = 0; i < segments.length; i++) {
    var seg = segments[i];
    if (!seg || !Number.isFinite(Number(seg.start)) || !Number.isFinite(Number(seg.end)) ||
        Number(seg.start) < 0 || Number(seg.end) <= Number(seg.start) || Number(seg.end) > 14400 ||
        Number(seg.start) < previousStart || typeof seg.text !== "string" || seg.text.length > 4096) {
      return { ok: false, index: i, error: "Revise a ordem, os horários e o texto dos segmentos." };
    }
    previousStart = Number(seg.start);
  }
  return { ok: true };
}

function replaceText(segments, find, replacement) {
  if (typeof find !== "string" || !find.length) throw new Error("Digite o texto que deseja buscar.");
  replacement = String(replacement == null ? "" : replacement);
  var needle = find.toLowerCase();
  var count = 0;
  var updated = (segments || []).map(function (segment) {
    var source = String(segment.text || "");
    var lower = source.toLowerCase();
    var cursor = 0;
    var at = lower.indexOf(needle, cursor);
    if (at < 0) return Object.assign({}, segment);
    var output = "";
    while (at >= 0) {
      output += source.slice(cursor, at) + replacement;
      cursor = at + find.length;
      count++;
      at = lower.indexOf(needle, cursor);
    }
    output += source.slice(cursor);
    return Object.assign({}, segment, { text: output });
  });
  return { segments: updated, count: count };
}

function splitSegment(segments, index, atTime) {
  var source = segments[index];
  var splitTime = Number(atTime);
  if (!source || !Number.isFinite(splitTime) || splitTime <= Number(source.start) || splitTime >= Number(source.end)) throw new Error("O ponto de divisão deve ficar dentro do segmento.");
  var words = String(source.text || "").trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) throw new Error("O segmento precisa ter pelo menos duas palavras para dividir o texto.");
  var pivot = Math.ceil(words.length / 2);
  return segments.slice(0, index).concat([
    Object.assign({}, source, { end: splitTime, text: words.slice(0, pivot).join(" ") }),
    Object.assign({}, source, { start: splitTime, text: words.slice(pivot).join(" ") })
  ], segments.slice(index + 1));
}

function mergeWithPrevious(segments, index) {
  if (index <= 0 || index >= segments.length) throw new Error("Selecione um segmento posterior ao primeiro para unir.");
  var previous = segments[index - 1]; var current = segments[index];
  var merged = Object.assign({}, previous, { end: Math.max(Number(previous.end), Number(current.end)), text: [String(previous.text || "").trim(), String(current.text || "").trim()].filter(Boolean).join(" ") });
  return segments.slice(0, index - 1).concat([merged], segments.slice(index + 1));
}

module.exports = { validate: validate, replaceText: replaceText, splitSegment: splitSegment, mergeWithPrevious: mergeWithPrevious };
