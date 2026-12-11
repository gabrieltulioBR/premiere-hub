"use strict";

const crypto = require("node:crypto");

function packageUrl(version) {
  return "https://github.com/gabrieltulioBR/premiere-hub/releases/download/v" + version +
    "/premiere-hub-v" + version + ".zip";
}

function signedBytes(release) {
  if (!release || typeof release.version !== "string" || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(release.version) ||
      release.zipUrl !== packageUrl(release.version) || typeof release.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/.test(release.sha256)) throw new Error("Metadados de pacote invalidos.");
  return Buffer.from(JSON.stringify(["premiere-hub-release-v1", release.version, release.zipUrl, release.sha256]), "utf8");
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

module.exports = { packageUrl, signedBytes, verifyRelease };
