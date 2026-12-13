"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { allowedUrl, downloadRelease, MAX_DOWNLOAD } = require("../PremiereHub/engine/update-download");
const { packageUrl } = require("../PremiereHub/engine/release-metadata");

test("Remote package redirects stay on HTTPS GitHub asset hosts", () => {
  assert.equal(allowedUrl(packageUrl("1.1.7")), true);
  assert.equal(allowedUrl("https://release-assets.githubusercontent.com/package.zip"), true);
  assert.equal(allowedUrl("https://objects.githubusercontent.com/package.zip"), true);
  assert.equal(allowedUrl("http://github.com/package.zip"), false);
  assert.equal(allowedUrl("https://github.com.evil.invalid/package.zip"), false);
  assert.equal(allowedUrl("https://user:password@github.com/package.zip"), false);
});

test("Signed release downloader writes bounded bytes and reports progress", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "premiere-hub-download-test-"));
  try {
    const output = path.join(folder, "release.zip");
    const payload = Buffer.from("zip fixture bytes");
    const progress = [];
    const fakeGet = (_url, _options, callback) => {
      const request = new EventEmitter();
      request.setTimeout = () => {};
      request.destroy = (error) => request.emit("error", error || new Error("destroyed"));
      process.nextTick(() => {
        const response = new PassThrough();
        response.statusCode = 200;
        response.headers = { "content-length": String(payload.length) };
        callback(response);
        response.end(payload);
      });
      return request;
    };
    const result = await downloadRelease({ version: "1.1.7", zipUrl: packageUrl("1.1.7") }, output,
      (value) => progress.push(value), fakeGet);
    assert.equal(result.bytes, payload.length);
    assert.deepEqual(fs.readFileSync(output), payload);
    assert.equal(progress.at(-1), 1);
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});

test("Downloader rejects unapproved redirects and oversized content", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "premiere-hub-download-test-"));
  try {
    const release = { version: "1.1.7", zipUrl: packageUrl("1.1.7") };
    const destination = path.join(folder, "reject.zip");
    const redirectGet = (_url, _options, callback) => {
      const request = new EventEmitter(); request.setTimeout = () => {}; request.destroy = () => {};
      process.nextTick(() => {
        const response = new PassThrough(); response.statusCode = 302;
        response.headers = { location: "https://evil.invalid/payload.zip" };
        callback(response); response.end();
      });
      return request;
    };
    await assert.rejects(downloadRelease(release, destination, null, redirectGet), /Redirect para origem não permitida/);
    const largeGet = (_url, _options, callback) => {
      const request = new EventEmitter(); request.setTimeout = () => {}; request.destroy = () => {};
      process.nextTick(() => {
        const response = new PassThrough(); response.statusCode = 200;
        response.headers = { "content-length": String(MAX_DOWNLOAD + 1) };
        callback(response); response.end();
      });
      return request;
    };
    await assert.rejects(downloadRelease(release, destination, null, largeGet), /maior que o limite/);
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
});
