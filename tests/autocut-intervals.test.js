"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const cuts = require("../PremiereHub/js/autocut-intervals");
const vm = require("node:vm");
const app = require("node:fs").readFileSync(require.resolve("../PremiereHub/js/app.js"), "utf8");

test("Auto-Cut clears obsolete results but keeps valid cached audio for a zero-cut review", () => {
  const handlers = {};
  const elements = {};
  function element() { return { style: {}, appendChild() {}, addEventListener() {}, setAttribute() {}, textContent: "" }; }
  const document = { createElement: element, getElementById(id) { return elements[id] ||= element(); } };
  const ctx = vm.createContext({ document, PHAutoCutIntervals: cuts, on(id, event, fn) { handlers[id] = fn; } });
  vm.runInContext(app.slice(app.indexOf("var autoCutReview ="), app.indexOf('on("btn-autocut", "click"')), ctx);
  ctx.showAutoCutReview("1,2", { duration: 5 }, "layout", "cached");
  assert.equal(ctx.autoCutReview.length, 1);
  ctx.showAutoCutReview("", { duration: 5 }, "layout", "cached");
  assert.equal(ctx.autoCutReview.length, 0);
  assert.equal(elements["btn-autocut-apply"].style.display, "none");
  assert.equal(elements["btn-autocut-recalc"].style.display, "");
  handlers["cut-analysis-track"]();
  assert.equal(ctx.autoCutCacheId, null);
  assert.equal(ctx.autoCutLayout, "");
  assert.equal(elements["autocut-review-actions"].style.display, "none");
});

test("queued jobs remain cancellable until completion", async () => {
  let next;
  const queue = ["queued", "running", "done"];
  const ctx = vm.createContext({
    engineCall: async () => ({ ok: true, status: queue.shift() }),
    setTimeout(fn) { next = fn; }
  });
  const start = app.indexOf("var cancellableJob =");
  vm.runInContext(app.slice(start, app.indexOf("\n  }", start) + 4), ctx);
  const done = ctx.pollJob("job1");
  for (let i = 0; i < 2; i++) {
    await new Promise(setImmediate);
    assert.equal(ctx.cancellableJob, "job1");
    next();
  }
  await done;
  assert.equal(ctx.cancellableJob, null);
});

test("Auto-Cut intervals can be excluded, edited and serialized in time order", () => {
  const items = cuts.parse("2,3;5,6");
  items[0].enabled = false;
  items[1].start = 4.125;
  items[1].end = 5.25;
  assert.equal(cuts.serialize(items), "4.125,5.250");
  assert.deepEqual(cuts.estimate(items, 12), { count: 1, removed: 1.125, finalDuration: 10.875 });
});

test("Auto-Cut rejects invalid, overlapping and empty selected intervals", () => {
  assert.throws(() => cuts.serialize([{ start: 1, end: 2, enabled: true }, { start: 1.9, end: 3, enabled: true }]), /sobrepostos/);
  assert.throws(() => cuts.serialize([{ start: 4, end: 4, enabled: true }]), /limites inválidos/);
  assert.throws(() => cuts.serialize([{ start: 1, end: 2, enabled: false }]), /Selecione/);
});
