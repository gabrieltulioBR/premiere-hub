"use strict";

const crypto = require("node:crypto");

function packageUrl(version) {
  return "https://github.com/gabrieltulioBR/premiere-hub/releases/download/v" + version +
    "/premiere-hub-v" + version + ".zip";
}

function signedBytes(release) {
  if (!release || typeof release.version !== "string" || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(release.version) ||
      release.zipUrl !== packageUrl(release.version) || typeof release.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(release.sha256) || release.signatureFormat !== "premiere-hub-release-v2" ||
      typeof release.notes !== "string" || release.notes.length > 10000 || !Array.isArray(release.features) ||
      release.features.length > 64 || release.features.some((item) => typeof item !== "string" || item.length > 500) ||
      typeof release.publishedAt !== "string" || !/^\d{4}-\d\d-\d\dT/.test(release.publishedAt) ||
      !Number.isFinite(Date.parse(release.publishedAt))) {
    throw new Error("Metadados de pacote invalidos.");
  }
  return Buffer.from(JSON.stringify(["premiere-hub-release-v2", release.version, release.zipUrl, release.sha256,
    release.notes, release.features, release.publishedAt]), "utf8");
}

function verifyRelease(release, publicKey) {
  try {
    const key = crypto.createPublicKey(publicKey);
    if (key.asymmetricKeyType !== "ed25519" || typeof release.signature !== "string" ||
        !/^[A-Za-z0-9+/]{86}==$/.test(release.signature)) return false;
    return crypto.verify(null, signedBytes(release), key, Buffer.from(release.signature, "base64"));
  } catch (_) {
    return false;
  }
}

function signRelease(release, privateKey) {
  const key = privateKey && privateKey.type === "private" ? privateKey : crypto.createPrivateKey(privateKey);
  if (key.asymmetricKeyType !== "ed25519") throw new Error("A chave de assinatura precisa ser Ed25519.");
  const signed = Object.assign({ notes: "", features: [], publishedAt: new Date().toISOString() }, release,
    { signatureFormat: "premiere-hub-release-v2" });
  return Object.assign(signed, { signature: crypto.sign(null, signedBytes(signed), key).toString("base64") });
}

module.exports = { packageUrl, signedBytes, signRelease, verifyRelease };
