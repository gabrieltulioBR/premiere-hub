"use strict";

const fs = require("node:fs");
const https = require("node:https");
const { URL } = require("node:url");
const { packageUrl } = require("./release-metadata");

const MAX_DOWNLOAD = 128 * 1024 * 1024;
const REDIRECT_HOSTS = new Set([
  "github.com",
  "release-assets.githubusercontent.com",
  "objects.githubusercontent.com"
]);

function allowedUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password &&
      (!parsed.port || parsed.port === "443") && REDIRECT_HOSTS.has(parsed.hostname.toLowerCase());
  } catch (_) { return false; }
}

function downloadRelease(release, destination, onProgress, requestImpl, redirectsLeft) {
  requestImpl = requestImpl || https.get;
  redirectsLeft = typeof redirectsLeft === "number" ? redirectsLeft : 5;
  if (!release || release.zipUrl !== packageUrl(release.version) || !allowedUrl(release.zipUrl)) {
    return Promise.reject(new Error("Origem do pacote de atualização inválida."));
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    let file = null;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      if (file) { try { file.destroy(); } catch (_) {} }
      try { fs.rmSync(destination, { force: true }); } catch (_) {}
      reject(error);
    };
    function requestAt(target, remaining) {
      let req;
      try {
        req = requestImpl(target, {
          headers: { "User-Agent": "PremiereHub-Updater", Accept: "application/zip" },
          timeout: 30000
        }, (response) => {
        const status = response.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && response.headers.location && remaining > 0) {
          response.resume();
          let next;
          try { next = new URL(response.headers.location, target); }
          catch (_) { return fail(new Error("Redirect do pacote inválido.")); }
          if (!allowedUrl(next.href)) return fail(new Error("Redirect para origem não permitida."));
          return requestAt(next.href, remaining - 1);
        }
        if (status !== 200) { response.resume(); return fail(new Error("Download do pacote retornou HTTP " + status + ".")); }
        const announced = Number(response.headers["content-length"] || 0);
        if (announced > MAX_DOWNLOAD) { response.destroy(); return fail(new Error("Pacote maior que o limite permitido.")); }
        let size = 0;
        file = fs.createWriteStream(destination, { flags: "wx", mode: 0o600 });
        file.on("error", fail);
        response.on("data", (chunk) => {
          size += chunk.length;
          if (size > MAX_DOWNLOAD) { response.destroy(new Error("Pacote maior que o limite permitido.")); return; }
          if (file.write(chunk) && onProgress) onProgress(announced > 0 ? Math.min(1, size / announced) : 0);
        });
        response.on("error", fail);
        response.on("end", () => {
          if (announced > 0 && size !== announced) return fail(new Error("Download incompleto."));
          file.end();
        });
        file.on("finish", () => {
          if (settled) return;
          settled = true;
          if (onProgress) onProgress(1);
          resolve({ bytes: size, path: destination });
        });
        });
        if (req && typeof req.setTimeout === "function") req.setTimeout(30000, () => req.destroy(new Error("Tempo limite de download.")));
        req.on("error", fail);
      } catch (error) { fail(error); }
    }
    requestAt(release.zipUrl, redirectsLeft);
  });
}

module.exports = { MAX_DOWNLOAD, REDIRECT_HOSTS, allowedUrl, downloadRelease };
