"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createUpdateSocket } = require("../PremiereHub/js/cloud-socket");

test("Cloudflare socket sends hello and heartbeat, then reconnects after close", () => {
  const sockets = [];
  const timeouts = new Map();
  const intervals = new Map();
  const states = [];
  const releases = [];
  let nextId = 1;
  class MockSocket {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
    send(value) { this.sent.push(JSON.parse(value)); }
    open() { this.readyState = 1; this.onopen(); }
    message(value) { this.onmessage({ data: JSON.stringify(value) }); }
    close() { this.readyState = 3; if (this.onclose) this.onclose(); }
  }
  const controller = createUpdateSocket({
    WebSocket: MockSocket,
    url: "wss://example.invalid/ws",
    version: "1.1.7",
    onState: (value) => states.push(value),
    onRelease: (value) => releases.push(value),
    setTimeout: (fn, ms) => { const id = nextId++; timeouts.set(id, { fn, ms }); return id; },
    clearTimeout: (id) => timeouts.delete(id),
    setInterval: (fn, ms) => { const id = nextId++; intervals.set(id, { fn, ms }); return id; },
    clearInterval: (id) => intervals.delete(id)
  });

  controller.connect();
  assert.equal(sockets.length, 1);
  sockets[0].open();
  assert.deepEqual(sockets[0].sent[0], { type: "hello", version: "1.1.7" });
  assert.ok([...intervals.values()].some((timer) => timer.ms === 25000));
  [...intervals.values()][0].fn();
  assert.equal(sockets[0].sent[1].type, "ping");
  sockets[0].message({ type: "pong" });
  assert.equal(states.at(-1), "Conectado");
  const release = { version: "1.1.8", sha256: "a".repeat(64) };
  sockets[0].message({ type: "update_available", release });
  assert.deepEqual(releases, [release]);

  sockets[0].close();
  assert.equal(states.at(-1), "Desconectado; tentando reconectar");
  const retry = [...timeouts.entries()].find(([, timer]) => timer.ms === 8000);
  assert.ok(retry, "retry uses capped exponential backoff after the first disconnect");
  timeouts.delete(retry[0]);
  retry[1].fn();
  assert.equal(sockets.length, 2);
  controller.close();
  assert.equal(states.at(-1), "Desconectado");
});

test("Cloudflare socket reports network failure and stops retry timers on panel close", () => {
  const timeouts = new Map();
  const states = [];
  const intervals = new Map();
  let id = 0;
  const controller = createUpdateSocket({
    WebSocket: function () { throw new Error("offline"); },
    url: "wss://example.invalid/ws",
    onState: (value) => states.push(value),
    setTimeout: (fn, ms) => { const key = ++id; timeouts.set(key, { fn, ms }); return key; },
    clearTimeout: (key) => timeouts.delete(key),
    setInterval: (fn, ms) => { const key = ++id; intervals.set(key, { fn, ms }); return key; },
    clearInterval: (key) => intervals.delete(key)
  });
  controller.connect();
  assert.equal(states[0], "Falha ao abrir conexão");
  assert.ok([...timeouts.values()].some((timer) => timer.ms === 8000));
  controller.close();
  assert.equal(timeouts.size, 0);
  assert.equal(intervals.size, 0);
  assert.equal(states.at(-1), "Desconectado");
});

test("Cloudflare socket closes a connection when its heartbeat is not answered", () => {
  const timeouts = new Map();
  const intervals = new Map();
  const states = [];
  const socketInstances = [];
  let nextId = 0;
  class MockSocket {
    constructor() { this.readyState = 0; socketInstances.push(this); }
    send() {}
    open() { this.readyState = 1; this.onopen(); }
    close() { this.readyState = 3; if (this.onclose) this.onclose(); }
  }
  const controller = createUpdateSocket({
    WebSocket: MockSocket,
    url: "wss://example.invalid/ws",
    onState: (value) => states.push(value),
    setTimeout: (fn, ms) => { const id = ++nextId; timeouts.set(id, { fn, ms }); return id; },
    clearTimeout: (id) => timeouts.delete(id),
    setInterval: (fn, ms) => { const id = ++nextId; intervals.set(id, { fn, ms }); return id; },
    clearInterval: (id) => intervals.delete(id)
  });
  controller.connect();
  const socket = socketInstances[0];
  socket.open();
  [...intervals.values()][0].fn();
  const deadline = [...timeouts.entries()].find(([, timer]) => timer.ms === 15000);
  assert.ok(deadline, "heartbeat response deadline is set");
  timeouts.delete(deadline[0]);
  deadline[1].fn();
  assert.equal(socket.readyState, 3);
  assert.ok(states.includes("Sem heartbeat; reconectando"));
  assert.ok([...timeouts.values()].some((timer) => timer.ms === 8000));
  controller.close();
});
