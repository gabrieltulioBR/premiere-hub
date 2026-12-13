"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { verifyRelease } = require("../PremiereHub/engine/release-metadata");

const file = process.argv[2];
if (!file) throw new Error("Uso: node scripts/verify-release-metadata.js <latest.json>");
const release = JSON.parse(fs.readFileSync(path.resolve(file), "utf8"));
const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../PremiereHub/version.json"), "utf8"));
const trustedKey = process.env.PH_UPDATE_SIGNING_PUBLIC_KEY || manifest.updatePublicKey;
if (!verifyRelease(release, trustedKey)) throw new Error("Metadados de atualização sem assinatura confiável.");
process.stdout.write("Metadados Ed25519 válidos para v" + release.version + ".\n");
