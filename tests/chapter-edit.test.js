"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const chapters = require("../PremiereHub/engine/chapter-edit");

test("chapter editor validates YouTube timestamps and rebuilds marker positions", () => {
  const parsed = chapters.parseYoutubeChapterText("00:00 Intro\n00:18 Novo assunto\n1:02:03 Final");
  assert.deepEqual(parsed.chapters.map((item) => item.start), [0, 18, 3723]);
  assert.equal(parsed.markersData, "0|Intro;;18|Novo assunto;;3723|Final");
  assert.equal(parsed.text, "00:00 Intro\n00:18 Novo assunto\n1:02:03 Final");
});

test("chapter editor requires first-at-zero and ten-second spacing", () => {
  assert.throws(() => chapters.parseYoutubeChapterText("00:01 First"), /00:00/);
  assert.throws(() => chapters.parseYoutubeChapterText("00:00 Intro\n00:09 Too soon"), /10 segundos/);
  assert.throws(() => chapters.parseYoutubeChapterText("00:00"), /cada linha/i);
});
