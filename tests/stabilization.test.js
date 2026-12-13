"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const http = require("node:http");
const vm = require("node:vm");
const { spawn, spawnSync } = require("node:child_process");
const { once } = require("node:events");
const manifest = require("../PremiereHub/version.json");

const root = path.join(__dirname, "..");
let data, port, child, token;
let logs = "";

function request(route, options = {}) {
  return new Promise((resolve, reject) => {
    const headers = { ...options.headers };
    if (options.auth !== false) headers.Authorization = "Bearer " + token;
    if (options.body !== undefined) {
      headers["Content-Type"] ||= "application/json";
      headers["Content-Length"] = Buffer.byteLength(options.body);
    }
    const req = http.request({ hostname: "127.0.0.1", port, path: route, method: options.method || "GET", headers, timeout: 5000 }, (res) => {
      let raw = "";
      res.on("data", (chunk) => { raw += chunk; });
      res.on("error", reject);
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, data: JSON.parse(raw) }));
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("HTTP timeout")));
    req.end(options.body);
  });
}

before(async () => {
  data = fs.mkdtempSync(path.join(root, "tests", ".scratch-"));
  const probe = net.createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  child = spawn(process.execPath, [path.join(root, "PremiereHub", "engine", "server.js")], {
    env: { ...process.env, PREMIERE_HUB_DATA_DIR: data, PREMIERE_HUB_PORT: String(port) },
    windowsHide: true
  });
  child.stderr.on("data", (chunk) => { logs += chunk; });
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      token = fs.readFileSync(path.join(data, "engine-token"), "utf8");
      if ((await request("/health")).status === 200) return;
    } catch (_) {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Engine startup failed: " + logs);
});

after(async () => {
  if (child && child.exitCode === null) {
    const closed = once(child, "close");
    try { await request("/engine/shutdown", { method: "POST", body: "{}" }); }
    catch (_) { child.kill(); }
    await closed;
  }
  if (data) fs.rmSync(data, { recursive: true, force: true });
});

test("Engine version and authenticated health", async () => {
  const { status, data: health } = await request("/health");
  assert.equal(status, 200);
  assert.equal(health.version, manifest.version);
  assert.equal(health.engine, manifest.engine);
  assert.equal(health.service, "premiere-hub");
  assert.equal(health.updateTrustConfigured, !!manifest.updatePublicKey);
  if (health.updateTrustConfigured) {
    assert.equal(require("node:crypto").createPublicKey(manifest.updatePublicKey).asymmetricKeyType, "ed25519");
  }
  assert.equal(health.updateInstallerAvailable, true);
});

test("Engine resource profile changes persisted CPU/cache limits", async () => {
  const changed = await request("/engine/performance", { method: "POST", body: JSON.stringify({ profile: "economico" }) });
  assert.equal(changed.status, 200, JSON.stringify(changed.data));
  assert.equal(changed.data.profile, "economico");
  assert.equal(changed.data.resources.ffmpegThreads, 1);
  const current = await request("/engine/performance");
  assert.equal(current.data.profile, "economico");
  const restored = await request("/engine/performance", { method: "POST", body: JSON.stringify({ profile: "equilibrado" }) });
  assert.equal(restored.status, 200, JSON.stringify(restored.data));
});

test("Local authorization and no browser CORS", async () => {
  const result = await request("/health", { auth: false });
  assert.equal(result.status, 401);
  assert.equal(result.headers["access-control-allow-origin"], undefined);
  assert.equal((await request("/health", { method: "OPTIONS" })).status, 405);
});

test("Bounded JSON and malformed input leave service online", async () => {
  for (const body of ["{", "[]", JSON.stringify({ value: "x".repeat(1024 * 1024) })]) {
    const result = await request("/terms/accept", { method: "POST", body });
    assert.equal(result.status, 400);
  }
  assert.equal((await request("/terms/status")).data.accepted, false);
});

test("Unsigned update install is unavailable", async () => {
  const unavailable = await request("/update/apply", { method: "POST", body: "{}" });
  if (manifest.updatePublicKey) {
    assert.equal(unavailable.status, 400);
    assert.match(unavailable.data.error, /sem assinatura confiável/);
  } else {
    assert.equal(unavailable.status, 503);
    assert.match(unavailable.data.error, /chave de confiança não configurada/);
  }
  assert.equal((await request("/update/last-status")).data.update, null);
  assert.equal((await request("/jobs/unknown/cancel", { method: "POST", body: "{}" })).status, 409);
});

test("FFmpeg silence detection on synthetic audio", { timeout: 20000 }, async (t) => {
  const media = path.join(data, "synthetic.wav");
  const run = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-t", "2", media], { windowsHide: true });
  if (run.error?.code === "ENOENT") return t.skip("FFmpeg ausente");
  assert.equal(run.status, 0, run.stderr?.toString());
  const body = JSON.stringify({ layout: "Teste\n0|0|2|0|2|" + media, thresholdDb: -32, margin: 0.1 });
  const start = await request("/ai/autocut-sequence", { method: "POST", body });
  assert.equal(start.status, 200, JSON.stringify(start.data));
  for (let i = 0; i < 40; i++) {
    const result = (await request("/jobs/" + start.data.jobId)).data;
    assert.notEqual(result.status, "error", result.error);
    if (result.status === "done") {
      assert.equal(result.result.count, 1);
      assert.equal(result.result.cutsData, "0.100,1.900");
      assert.equal(result.type, "autocut");
      assert.equal(result.progress, 100);
      assert.equal(result.result.waveform.sampleRate, 16000);
      assert.equal(result.result.waveform.peaks.length, 800);
      assert.ok(result.result.waveform.peaks.every((peak) => peak === 0));
      assert.match(result.result.cacheId, /^[a-f0-9]{64}$/);
      fs.utimesSync(media, new Date(), new Date(Date.now() + 5000));
      const recalc = await request("/ai/autocut-recalculate", { method: "POST", body: JSON.stringify({ cacheId: result.result.cacheId, thresholdDb: -32, minDuration: 0.45, margin: 0.2 }) });
      assert.equal(recalc.status, 200, JSON.stringify(recalc.data));
      for (let j = 0; j < 40; j++) {
        const recalculated = (await request("/jobs/" + recalc.data.jobId)).data;
        assert.notEqual(recalculated.status, "error", recalculated.error);
        if (recalculated.status === "done") {
          assert.equal(recalculated.result.cacheId, result.result.cacheId);
          assert.equal(recalculated.result.cutsData, "0.200,1.800");
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.fail("Recalculo a partir do cache excedeu o timeout");
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.fail("Tempo de processamento excedido");
});

test("Mock CEP refuses occupied or locked tracks and inserts on free A2", () => {
  const projectItem = { getMediaPath: () => "C:/nivelado.wav", type: 1 };
  const bin = { name: "_HubAudio", children: [projectItem] };
  bin.children.numItems = 1;
  const bins = [bin];
  bins.numItems = 1;
  let writes = 0;
  const track = (count, locked) => ({
    clips: { numItems: count }, isLocked: () => locked,
    overwriteClip() { writes++; this.clips.numItems++; return true; }
  });
  const audioTracks = [track(1, false), track(1, false), track(0, true)];
  audioTracks.numTracks = audioTracks.length;
  const context = vm.createContext({
    ProjectItemType: { BIN: 2 },
    app: { project: {
      importFiles: () => true,
      rootItem: { children: bins, createBin: () => bin },
      activeSequence: { audioTracks }
    } }
  });
  vm.runInContext(fs.readFileSync(path.join(root, "PremiereHub", "jsx", "premiere.jsx"), "utf8"), context);
  assert.match(context.phImportLeveledAudioToTimeline("C:/nivelado.wav", "_HubAudio"), /^ERR:/);
  assert.equal(writes, 0);
  audioTracks[1] = track(0, false);
  assert.match(context.phImportLeveledAudioToTimeline("C:/nivelado.wav", "_HubAudio"), /^OK:.*A2/);
  assert.equal(writes, 1);
});
test("Release metadata binds approved origin, version and digest to signature", () => {
  const crypto = require("node:crypto");
  const { packageUrl, signedBytes, signRelease, verifyRelease } = require("../PremiereHub/engine/release-metadata");
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const pem = publicKey.export({ type: "spki", format: "pem" });
  const unsigned = { version: "1.1.6", sha256: "a".repeat(64), zipUrl: packageUrl("1.1.6"), notes: "Release note",
    features: ["Recurso"], publishedAt: new Date().toISOString() };
  const release = signRelease(unsigned, privateKey);
  assert.equal(verifyRelease(release, pem), true);
  assert.equal(verifyRelease({ ...release, sha256: "b".repeat(64) }, pem), false);
  assert.equal(verifyRelease({ ...release, zipUrl: packageUrl("1.1.7") }, pem), false);
  assert.equal(verifyRelease({ ...release, notes: "nota adulterada" }, pem), false);
  assert.equal(verifyRelease({ ...release, features: ["Recurso alterado"] }, pem), false);
  assert.equal(verifyRelease({ ...release, signature: "A".repeat(88) }, pem), false);
  assert.equal(verifyRelease(release), false);
  assert.equal(verifyRelease(release, manifest.updatePublicKey), false);
});

test("Release metadata generation signs with a disposable Ed25519 key and refuses mismatches", () => {
  const crypto = require("node:crypto");
  const { spawnSync } = require("node:child_process");
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const pem = publicKey.export({ type: "spki", format: "pem" });
  const secret = privateKey.export({ type: "pkcs8", format: "pem" });
  const output = path.join(data, "signed-latest.json");
  const env = { ...process.env, PH_RELEASE_VERSION: manifest.version, PH_RELEASE_SHA256: "d".repeat(64),
    PH_UPDATE_SIGNING_PRIVATE_KEY: secret, PH_UPDATE_SIGNING_PUBLIC_KEY: pem, PH_RELEASE_METADATA_OUTPUT: output };
  const build = spawnSync(process.execPath, [path.join(root, "scripts/create-release-metadata.js")], { env, windowsHide: true });
  assert.equal(build.status, 0, build.stderr.toString());
  const release = JSON.parse(fs.readFileSync(output, "utf8"));
  const { packageUrl, verifyRelease } = require("../PremiereHub/engine/release-metadata");
  assert.equal(release.zipUrl, packageUrl(manifest.version));
  assert.equal(verifyRelease(release, pem), true);
  release.sha256 = "e".repeat(64);
  fs.writeFileSync(output, JSON.stringify(release));
  const verify = spawnSync(process.execPath, [path.join(root, "scripts/verify-release-metadata.js"), output], {
    env: { ...env, PH_UPDATE_SIGNING_PRIVATE_KEY: "" }, windowsHide: true
  });
  assert.notEqual(verify.status, 0);
  const noTrust = spawnSync(process.execPath, [path.join(root, "scripts/create-release-metadata.js")], {
    env: { ...env, PH_UPDATE_SIGNING_PUBLIC_KEY: "", PH_RELEASE_METADATA_OUTPUT: path.join(data, "must-not-exist.json") }, windowsHide: true
  });
  assert.notEqual(noTrust.status, 0, "publicação local sem chave pública deve falhar fechada");
  assert.equal(fs.existsSync(path.join(data, "must-not-exist.json")), false);
});

test("Cancelling a running analysis prevents a completed result", { timeout: 20000 }, async (t) => {
  const media = path.join(data, "synthetic.wav");
  if (!fs.existsSync(media)) return t.skip("Sem fixture FFmpeg");
  const lines = Array.from({ length: 40 }, () => "0|0|2|0|2|" + media);
  const body = JSON.stringify({ layout: ["Cancelamento", ...lines].join("\n") });
  const start = await request("/ai/autocut-sequence", { method: "POST", body });
  assert.equal(start.status, 200, JSON.stringify(start.data));
  const route = "/jobs/" + start.data.jobId;
  assert.equal((await request(route + "/cancel", { method: "POST", body: "{}" })).status, 200);
  await new Promise((resolve) => setTimeout(resolve, 500));
  const cancelled = (await request(route)).data;
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.result, null);
});
test("Nivelador FFmpeg preserves a previous render and writes measurable WAV", { timeout: 30000 }, async (t) => {
  const media = path.join(data, "speech-tone.wav");
  const fixture = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=f=440:r=48000", "-t", "4", media], { windowsHide: true });
  if (fixture.error?.code === "ENOENT") return t.skip("FFmpeg ausente");
  assert.equal(fixture.status, 0, fixture.stderr?.toString());
  async function level() {
    const body = JSON.stringify({ mode: "file", filePath: media, projectDir: data, targetLufs: -16 });
    let start;
    for (let attempt = 0; attempt < 10; attempt++) {
      start = await request("/audio/leveler", { method: "POST", body });
      if (start.status === 200) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    assert.equal(start.status, 200, JSON.stringify(start.data));
    for (let i = 0; i < 75; i++) {
      const job = (await request("/jobs/" + start.data.jobId)).data;
      assert.notEqual(job.status, "error", job.error);
      if (job.status === "done") return job.result;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    assert.fail("Nivelador excedeu o timeout");
  }
  const first = await level();
  const second = await level();
  assert.notEqual(first.outputPath, second.outputPath);
  assert.ok(fs.statSync(first.outputPath).size > 1000);
  assert.ok(fs.statSync(second.outputPath).size > 1000);
  assert.ok(Math.abs(Number(second.afterLufs) + 16) < 1.5);
});
test("Engine validates local Host and rejects requests with browser Origin", () => {
  const access = require("../PremiereHub/engine/local-access");
  const localToken = "a".repeat(64);
  const req = { url: "/health", method: "GET", headers: { host: "127.0.0.1:47821", authorization: "Bearer " + localToken } };
  assert.equal(access.authorize(req, 47821, localToken), 0);
  assert.equal(access.authorize({ ...req, headers: { ...req.headers, origin: "null" } }, 47821, localToken), 403);
  assert.equal(access.authorize({ ...req, headers: { ...req.headers, host: "localhost:47821" } }, 47821, localToken), 403);
});
test("Caption rerender validates input and writes SRT plus transparent MOV", { timeout: 30000 }, async (t) => {
  const probe = spawnSync("ffmpeg", ["-version"], { windowsHide: true });
  if (probe.error?.code === "ENOENT") return t.skip("FFmpeg ausente");
  const endpoint = "/ai/rerender-captions";
  assert.equal((await request(endpoint, { method: "POST", body: "{" })).status, 400);
  const payload = { segments: [{ start: 1.25, end: 1.85, text: "Legenda sintetica" }],
    outDir: data, delivery: "animated", seqWidth: 320, seqHeight: 180, seqFps: 24 };
  const start = await request(endpoint, { method: "POST", body: JSON.stringify(payload) });
  assert.equal(start.status, 200, JSON.stringify(start.data));
  for (let i = 0; i < 75; i++) {
    const job = (await request("/jobs/" + start.data.jobId)).data;
    assert.notEqual(job.status, "error", job.error);
    if (job.status === "done") {
      const srt = fs.readFileSync(job.result.srtPath, "utf8");
      assert.match(srt, /00:00:01,250 --> 00:00:01,850/);
      assert.match(srt, /Legenda sintetica/);
      assert.ok(fs.statSync(job.result.movPath).size > 1000);
      const inspect = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=pix_fmt", "-of", "csv=p=0", job.result.movPath], { windowsHide: true });
      assert.equal(inspect.status, 0, inspect.stderr?.toString());
      assert.equal(inspect.stdout.toString().trim(), "argb");
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.fail("Overlay excedeu o timeout");
});
test("Auto-Cut uses the same frame boundaries for razor and gap duration", () => {
  const host = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(root, "PremiereHub/jsx/premiere.jsx"), "utf8"), host);
  for (const fps of [24000 / 1001, 30000 / 1001, 60]) {
    const frame = 1 / fps;
    const cuts = host._phFrameCuts("0.123,1.643;2.017,3.251", frame);
    const removed = cuts.reduce((sum, cut) => sum + cut.end - cut.start, 0);
    const frames = Math.round(1.643 * fps) - Math.round(0.123 * fps) +
      Math.round(3.251 * fps) - Math.round(2.017 * fps);
    assert.ok(Math.abs(removed - frames / fps) < 1e-9);
    assert.throws(() => host._phFrameCuts("0,1.5;1,2", frame));
  }
});
test("Whisper offset skips only the silent prefix of supported PCM", () => {
  const { leadingSilenceMs } = require("../PremiereHub/engine/whisper-offset");
  const buffer = Buffer.alloc(44 + 32004);
  buffer.write("RIFF"); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(16000, 24); buffer.writeUInt32LE(32000, 28);
  buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36); buffer.writeUInt32LE(32004, 40); buffer.writeInt16LE(1, 44 + 32000);
  const wav = path.join(data, "offset.wav");
  fs.writeFileSync(wav, buffer);
  assert.equal(leadingSilenceMs(wav), 1000);
  buffer.writeInt16LE(-1, 44); fs.writeFileSync(wav, buffer);
  assert.equal(leadingSilenceMs(wav), 0);
});
