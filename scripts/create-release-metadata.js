"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { packageUrl, signRelease, verifyRelease } = require("../PremiereHub/engine/release-metadata");

const root = path.resolve(__dirname, "..");
const version = process.env.PH_RELEASE_VERSION || "";
const sha256 = process.env.PH_RELEASE_SHA256 || "";
const privateKey = process.env.PH_UPDATE_SIGNING_PRIVATE_KEY || "";
if (!privateKey) throw new Error("Chave Ed25519 de publicação ausente; publicação interrompida.");
if (!/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version) || !/^[a-f0-9]{64}$/.test(sha256)) {
  throw new Error("Versão ou SHA-256 de publicação inválido.");
}

const manifest = JSON.parse(fs.readFileSync(path.join(root, "PremiereHub/version.json"), "utf8"));
if (manifest.version !== version) throw new Error("A versão do manifesto não corresponde à tag.");
const release = signRelease({
  version,
  zipUrl: packageUrl(version),
  sha256,
  notes: String(manifest.notes || ""),
  features: Array.isArray(manifest.features) ? manifest.features : [],
  publishedAt: new Date().toISOString()
}, privateKey);
const trustedKey = process.env.PH_UPDATE_SIGNING_PUBLIC_KEY || manifest.updatePublicKey;
if (!trustedKey || !verifyRelease(release, trustedKey)) {
  throw new Error("A chave pública do cliente não corresponde à chave privada de publicação.");
}
const outPath = path.resolve(process.env.PH_RELEASE_METADATA_OUTPUT || path.join(root, "docs/latest.json"));
fs.writeFileSync(outPath, JSON.stringify(release, null, 2) + "\n", { mode: 0o600 });
