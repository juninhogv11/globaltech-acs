"use strict";
// Tokens da API de consulta (menu Configurações > API). data/api-tokens.json guarda só o SHA-256: o token aparece uma vez, ao criar.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { USERS_FILE, VERIFICAR } = require("./env");

const FILE = path.join(path.dirname(USERS_FILE), "api-tokens.json");
const MAX_TOKENS = 50, USO_MS = 5 * 60000;
const MAX_FALHAS = 20, BLOQUEIO_MS = 15 * 60000;
const hash = (t) => crypto.createHash("sha256").update(String(t)).digest("hex");
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

let db = null; // id -> { nome, hash, fim, criadoEm, criadoPor, ultimoUso, ultimoIp }
function load() {
  if (db) return db;
  try { db = JSON.parse(fs.readFileSync(FILE, "utf8")); }
  catch (e) {
    if (e.code !== "ENOENT") throw bad("Não consegui ler o arquivo de tokens da API (data/api-tokens.json).", 500);
    db = {};
  }
  return db;
}
function save() {
  fs.writeFileSync(FILE + ".tmp", JSON.stringify(db, null, 2), { mode: 0o600 });
  fs.renameSync(FILE + ".tmp", FILE);
}

const publico = ([id, t]) => ({ id, nome: t.nome, fim: t.fim, criadoEm: t.criadoEm, criadoPor: t.criadoPor, ultimoUso: t.ultimoUso || null, ultimoIp: t.ultimoIp || null });
const listar = () => Object.entries(load()).map(publico).sort((a, b) => a.nome.localeCompare(b.nome));

function criar(nome, por) {
  nome = String(nome || "").trim().slice(0, 60);
  if (!nome) throw bad("Dê um nome ao token (ex.: Zabbix, planilha, WhatsApp).");
  load();
  if (Object.values(db).some((t) => t.nome.toLowerCase() === nome.toLowerCase())) throw bad("Já existe um token com esse nome.", 409);
  if (Object.keys(db).length >= MAX_TOKENS) throw bad(`Limite de ${MAX_TOKENS} tokens. Remova os que não usa.`);
  const token = crypto.randomBytes(20).toString("hex"), id = crypto.randomBytes(6).toString("hex");
  db[id] = { nome, hash: hash(token), fim: token.slice(-4), criadoEm: new Date().toISOString(), criadoPor: por };
  save();
  return { ...publico([id, db[id]]), token };
}
function remover(id) {
  load();
  if (!Object.hasOwn(db, id)) throw bad("Token não encontrado.", 404);
  const { nome } = db[id];
  delete db[id];
  save();
  return nome;
}

const falhas = new Map(); // IP -> { n, em }
setInterval(() => { for (const [ip, f] of falhas) if (Date.now() - f.em > BLOQUEIO_MS) falhas.delete(ip); }, BLOQUEIO_MS).unref();

// Confere o token do pedido; erro 401 (faltando/errado) ou 429 (muitos errados do mesmo IP)
function conferir(token, ip) {
  if (!token) throw bad("Falta o token. Mande no cabeçalho X-Auth-Token.", 401);
  const h = hash(token), t = Object.values(load()).find((x) => x.hash === h);
  // Token certo passa sempre: um script com token velho não derruba os outros do mesmo IP
  if (!t) {
    const f = falhas.get(ip), n = f && Date.now() - f.em < BLOQUEIO_MS ? f.n : 0;
    if (n >= MAX_FALHAS) throw bad("Muitos tokens errados. Aguarde 15 minutos.", 429);
    falhas.set(ip, { n: n + 1, em: Date.now() });
    throw bad("Token inválido.", 401);
  }
  if (!VERIFICAR && (t.ultimoIp !== ip || Date.now() - Date.parse(t.ultimoUso || 0) > USO_MS)) {
    t.ultimoUso = new Date().toISOString(); t.ultimoIp = ip;
    try { save(); } catch (e) { console.error("api-tokens: não gravou o último uso", e.message); }
  }
  return t;
}

module.exports = { listar, criar, remover, conferir };
