"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Scheduler = require("../PremiereHub/engine/task-scheduler");

function job(id) {
  let status = "queued";
  return { id, progress: 0, stage: "", error: null, get status() { return status; }, set status(value) { if (status !== "cancelled") status = value; } };
}

test("scheduler serializes work and cancels a queued job before it starts", async () => {
  const scheduler = new Scheduler(1, 2);
  const first = job("one");
  const second = job("two");
  let release;
  let secondStarted = false;
  scheduler.enqueue(first, () => new Promise((resolve) => { release = resolve; }), (j, fn) => fn());
  scheduler.enqueue(second, () => { secondStarted = true; }, (j, fn) => fn());
  assert.equal(first.status, "running");
  assert.equal(second.status, "queued");
  assert.equal(scheduler.cancel(second.id), true);
  assert.equal(second.status, "cancelled");
  await new Promise((resolve) => setImmediate(resolve));
  release();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(first.status, "done");
  assert.equal(secondStarted, false);
  assert.equal(scheduler.active, 0);
});

test("scheduler caps pending work and records runner errors", async () => {
  const scheduler = new Scheduler(1, 1);
  const first = job("first");
  const next = job("next");
  const overflow = job("overflow");
  let release;
  scheduler.enqueue(first, () => new Promise((resolve) => { release = resolve; }), (j, fn) => fn());
  scheduler.enqueue(next, () => { throw new Error("expected failure"); }, (j, fn) => fn());
  assert.equal(scheduler.enqueue(overflow, () => {}, (j, fn) => fn()), false);
  await new Promise((resolve) => setImmediate(resolve));
  release();
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(first.status, "done");
  assert.equal(next.status, "error");
  assert.equal(next.error, "expected failure");
});
