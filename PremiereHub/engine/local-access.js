"use strict";

const crypto = require("crypto");
const fs = require("fs");

function loadToken(file) {
  try {
    const token = fs.readFileSync(file, "utf8").trim();
    if (/^[a-f0-9]{64}$/.test(token)) return token;
    throw new Error("Arquivo de autenticacao local invalido.");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const token = crypto.randomBytes(32).toString("hex");
  try {
    fs.writeFileSync(file, token, { flag: "wx", mode: 0o600 });
    return token;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    return loadToken(file);
  }
}

function authorize(req, port, token) {
  if (req.headers.host !== "127.0.0.1:" + port || req.headers.origin !== undefined ||
      !req.url.startsWith("/") || req.url.startsWith("//")) return 403;
  const expected = "Bearer " + token;
  const actual = req.headers.authorization || "";
  if (Buffer.byteLength(actual) !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected))) return 401;
  if (!["GET", "POST"].includes(req.method)) return 405;
  return 0;
}

async function readJsonBody(req) {
  const limit = 1024 * 1024;
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] || "")) {
    throw new Error("Envie um objeto application/json.");
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      throw new Error("Corpo JSON excede 1 MiB.");
    }
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch (_) {}
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Corpo JSON invalido.");
  }
  return value;
}

module.exports = { loadToken, authorize, readJsonBody };
