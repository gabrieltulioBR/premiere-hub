import assert from "node:assert/strict";
import { test } from "node:test";
import { unstable_dev } from "wrangler";

// Run from cloudflare-worker with node --test tests/socket-close.mjs.
// No production binding or publication secret is required.
test("Worker acknowledges heartbeat and normal WebSocket close", { timeout: 45000 }, async () => {
  const local = await unstable_dev("src/index.ts", {
    config: "wrangler.toml", ip: "127.0.0.1", port: 0, local: true,
    experimental: { disableExperimentalWarning: true }, logLevel: "error"
  });
  try {
    const result = await new Promise((resolve, reject) => {
      const socket = new WebSocket("ws://127.0.0.1:" + local.port + "/ws");
      const timeout = setTimeout(() => reject(new Error("Worker close timed out")), 8000);
      let pong = false;
      socket.onopen = () => socket.send(JSON.stringify({ type: "ping" }));
      socket.onerror = () => { clearTimeout(timeout); reject(new Error("Local socket failed")); };
      socket.onmessage = ({ data }) => {
        if (JSON.parse(data).type === "pong") {
          pong = true;
          socket.close(1000, "diagnostic complete");
        }
      };
      socket.onclose = ({ code, wasClean }) => {
        clearTimeout(timeout);
        resolve({ pong, code, wasClean });
      };
    });
    assert.deepEqual(result, { pong: true, code: 1000, wasClean: true });
  } finally {
    await local.stop();
  }
});
