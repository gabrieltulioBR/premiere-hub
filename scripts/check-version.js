"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const version = require("../PremiereHub/version.json");
const xml = fs.readFileSync(path.join(root, "PremiereHub", "CSXS", "manifest.xml"), "utf8");
assert.match(version.version, /^\d+\.\d+\.\d+$/);
assert.match(version.engine, /^\d+\.\d+\.\d+$/);
assert.equal(xml.match(/ExtensionBundleVersion="([^"]+)"/)[1], version.version);
assert.equal(xml.match(/<Extension Id="com\.premierehub\.panel\.main" Version="([^"]+)"/)[1], version.version);
console.log("Versionamento: painel " + version.version + ", Engine " + version.engine);
