"use strict";
// Data em que a ONU foi autorizada. As OLTs não guardam essa data (a V-SOL EPON só tem o último registro), então:
//   - Autorizar/Mover/Cianet pelo portal: guarda aqui a hora exata e quem fez (data/onu-autorizadas.json);
//   - fora do portal (CLI da OLT, auto-learn da V-SOL GPON): a coleta grava a primeira vez que viu o serial na posição.
// Chave: "<id da OLT>|<serial ou MAC só com letras e números, maiúsculo>".
const fs = require("fs");
const path = require("path");
const { USERS_FILE } = require("./env");

const FILE = path.join(path.dirname(USERS_FILE), "onu-autorizadas.json");
const MAX = 20000;
const norm = (v) => String(v || "").toUpperCase().replace(/[^0-9A-Z]/g, "");

let cache = null;
function load() {
  if (!cache) { try { cache = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { cache = {}; } }
  return cache;
}
function save(db) {
  const ks = Object.keys(db);
  if (ks.length > MAX) ks.sort((a, b) => Date.parse(db[a].em) - Date.parse(db[b].em)).slice(0, ks.length - MAX).forEach((k) => delete db[k]);
  fs.writeFileSync(FILE + ".tmp", JSON.stringify(db), { mode: 0o600 });
  fs.renameSync(FILE + ".tmp", FILE);
}

// ids: serial (texto ou hexa), MAC... (os vazios são ignorados)
function registrar(olt, ids, usuario) {
  const db = load(), em = new Date().toISOString();
  let n = 0;
  for (const id of new Set(ids.map(norm).filter((x) => x.length >= 6))) { db[`${olt}|${id}`] = { em, por: usuario }; n++; }
  if (n) save(db);
}

// { em, por } da última autorização pelo portal desta ONU nesta OLT, ou null
function achar(olt, sn, mac) {
  const db = load();
  const xs = [sn, mac].map(norm).filter((x) => x.length >= 6).map((x) => db[`${olt}|${x}`]).filter(Boolean);
  return xs.sort((a, b) => Date.parse(b.em) - Date.parse(a.em))[0] || null;
}

module.exports = { registrar, achar, _teste: { norm, limpar: () => { cache = null; } } };
