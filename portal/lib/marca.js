"use strict";
// Personalização: nome do provedor (barra lateral e aba do navegador) e logo (no lugar do "G" e como ícone da aba).
// Guardado em data/marca.json e data/marca-logo.<ext> (entra no backup diário com o resto de data/).
const fs = require("fs");
const path = require("path");
const { USERS_FILE } = require("./env");
const models = require("./models");

const DATA = path.dirname(USERS_FILE);
const FILE = path.join(DATA, "marca.json");
const MAX_BYTES = 512 * 1024;
const EXT = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });

function load() {
  try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return {}; }
}
function save(m) {
  fs.writeFileSync(FILE + ".tmp", JSON.stringify(m, null, 2), { mode: 0o644 });
  fs.renameSync(FILE + ".tmp", FILE);
}
const logoPath = (m = load()) => (m.logo ? path.join(DATA, m.logo) : null);

// O que a tela precisa (sem login: aparece também antes de entrar)
function publico() {
  const m = load();
  const temLogo = !!(m.logo && fs.existsSync(logoPath(m)));
  return { nome: m.nome || "", logo: temLogo ? `/marca/logo?v=${m.logoEm || 0}` : "" };
}

function setNome(nome) {
  const n = String(nome || "").replace(/[\x00-\x1f<>]/g, "").trim().slice(0, 40);
  const m = load();
  m.nome = n;
  save(m);
  return publico();
}

// dataUrl "data:image/png;base64,...": só PNG, JPEG ou WEBP, conferido pela assinatura do arquivo (SVG não: pode ter script)
function setLogo(dataUrl) {
  const mm = String(dataUrl || "").match(/^data:[^;,]*;base64,([A-Za-z0-9+/=\s]+)$/);
  if (!mm) throw bad("Arquivo inválido.");
  const buf = Buffer.from(mm[1], "base64");
  if (buf.length > MAX_BYTES) throw bad("Logo muito grande (máximo 512 KB).");
  const tipo = models.sniff(buf);
  if (!tipo) throw bad("Use PNG, JPG ou WEBP.");
  const m = load();
  const novo = "marca-logo." + EXT[tipo];
  fs.writeFileSync(path.join(DATA, novo + ".tmp"), buf, { mode: 0o644 });
  fs.renameSync(path.join(DATA, novo + ".tmp"), path.join(DATA, novo));
  if (m.logo && m.logo !== novo) fs.rmSync(path.join(DATA, m.logo), { force: true });
  m.logo = novo;
  m.logoEm = Date.now();
  save(m);
  return publico();
}

function removerLogo() {
  const m = load();
  if (m.logo) fs.rmSync(path.join(DATA, m.logo), { force: true });
  delete m.logo;
  m.logoEm = Date.now();
  save(m);
  return publico();
}

module.exports = { publico, setNome, setLogo, removerLogo, logoPath };
