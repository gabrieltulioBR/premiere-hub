"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { generateKeyPairSync } = require("node:crypto");

const out = process.argv[2];
if (!out) throw new Error("Uso: node scripts/generate_update_key.js <diretório-fora-do-repositório>");
const destination = path.resolve(out);
const repo = path.resolve(__dirname, "..");
const relativeToRepo = path.relative(repo, destination);
if (!relativeToRepo || (relativeToRepo.split(path.sep)[0] !== ".." && !path.isAbsolute(relativeToRepo))) {
  throw new Error("Chaves privadas não podem ser gravadas no repositório.");
}
if (fs.existsSync(destination) && fs.readdirSync(destination).length) {
  throw new Error("O diretório de destino não está vazio; nenhuma chave foi sobrescrita.");
}
fs.mkdirSync(destination, { recursive: true, mode: 0o700 });
const physical = path.relative(fs.realpathSync(repo), fs.realpathSync(destination));
if (!physical || (physical.split(path.sep)[0] !== ".." && !path.isAbsolute(physical))) {
  throw new Error("O destino aponta para o repositório.");
}
let identity;
if (process.platform === "win32") {
  const account = spawnSync("whoami.exe", ["/user", "/fo", "csv", "/nh"], { windowsHide: true, encoding: "utf8" });
  const sid = account.status === 0 && account.stdout.match(/S-1-\d+(?:-\d+)+/);
  if (!sid) throw new Error("Não foi possível identificar o usuário Windows.");
  identity = "*" + sid[0];
  const acl = spawnSync("icacls.exe", [destination, "/inheritance:r", "/grant:r",
    identity + ":(OI)(CI)F", "*S-1-5-18:(OI)(CI)F"], { windowsHide: true, encoding: "utf8" });
  if (acl.status !== 0) throw new Error("Não foi possível proteger o diretório antes da criação do par.");
} else {
  fs.chmodSync(destination, 0o700);
}
const { publicKey, privateKey } = generateKeyPairSync("ed25519", {
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" }
});
const privatePath = path.join(destination, "update-private.pem");
const publicPath = path.join(destination, "update-public.pem");
fs.writeFileSync(privatePath, privateKey, { flag: "wx", mode: 0o600 });
fs.writeFileSync(publicPath, publicKey, { flag: "wx", mode: 0o644 });

if (process.platform === "win32") {
  const fileAcl = spawnSync("icacls.exe", [privatePath, "/inheritance:r", "/grant:r",
    identity + ":F", "*S-1-5-18:F"], { windowsHide: true, encoding: "utf8" });
  if (fileAcl.status !== 0) {
    fs.rmSync(privatePath, { force: true });
    fs.rmSync(publicPath, { force: true });
    throw new Error("Não foi possível restringir a ACL da chave privada; os arquivos foram removidos.");
  }
} else {
  fs.chmodSync(destination, 0o700);
  fs.chmodSync(privatePath, 0o600);
  fs.chmodSync(publicPath, 0o644);
}

process.stdout.write("Par Ed25519 criado com ACL restrita. Chave privada: " + privatePath + "\nChave pública: " + publicPath + "\n");
