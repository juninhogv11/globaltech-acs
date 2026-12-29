"use strict";
// Login com usuários locais (data/users.json, senha em scrypt). Sessões em memória e gravadas em data/sessions.json
// (só o hash SHA-256 do cookie), para que reiniciar/atualizar o portal não desconecte quem está usando.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { USERS_FILE, SESSION_HOURS, COOKIE_SECURE, VERIFICAR } = require("./env");

const COOKIE = "gp_sid";
const sessions = new Map(); // hash do cookie -> { user, name, expires }
const SESS_FILE = path.join(path.dirname(USERS_FILE), "sessions.json");
const hashSid = (sid) => crypto.createHash("sha256").update(String(sid)).digest("hex");
try {
  for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(SESS_FILE, "utf8")))) if (v && v.expires > Date.now()) sessions.set(k, v);
} catch {}
function saveSessions() {
  if (VERIFICAR) return;
  try {
    fs.writeFileSync(SESS_FILE + ".tmp", JSON.stringify(Object.fromEntries(sessions)), { mode: 0o600 });
    fs.renameSync(SESS_FILE + ".tmp", SESS_FILE);
  } catch (e) {
    console.error("sessões: não gravou", e.message);
  }
}
const failures = new Map();
const MAX_FAILS = 5;
const BLOCK_MS = 15 * 60000;

// Lido a cada pedido (o perfil e a exclusão valem na hora); guardado enquanto o arquivo não muda
let cacheUsers = { mtime: 0, users: {} };
function loadUsers() {
  try {
    const m = fs.statSync(USERS_FILE).mtimeMs;
    if (m !== cacheUsers.mtime) cacheUsers = { mtime: m, users: JSON.parse(fs.readFileSync(USERS_FILE, "utf8")) };
    return JSON.parse(JSON.stringify(cacheUsers.users));
  } catch {
    return {};
  }
}

function saveUsers(users) {
  fs.mkdirSync(path.dirname(USERS_FILE), { recursive: true });
  fs.writeFileSync(USERS_FILE + ".tmp", JSON.stringify(users, null, 2), { mode: 0o600 });
  fs.renameSync(USERS_FILE + ".tmp", USERS_FILE);
  cacheUsers = { mtime: 0, users: {} };
}

// ---------- Perfis ----------
// admin: tudo. suporte: vê tudo e só pode o que está nesta lista (POST): ler/atualizar, diagnóstico, reiniciar,
// reprovisionar, Wi-Fi/canal/PPPoE do roteador, autorizar/mover/resync de ONU e trocar a própria senha.
// Usuário antigo sem "perfil" no users.json = admin.
const perfilDe = (u) => (u && u.perfil === "suporte" ? "suporte" : "admin");
const SUPORTE_PODE = [
  /^\/api\/olts\/coletar$/,
  /^\/api\/devices\/[^/]+\/(assistente|read-lan|set-channel|wifi|pppoe|speedtest|wifi-scan|refresh|reboot|reprovision)$/,
  /^\/api\/registro\/(plano|executar)$/,
  /^\/api\/olts\/[^/]+\/(testar|ler|snmpwalk)$/,
  /^\/api\/me\/senha$/,
];
// Leituras só do admin: usuários, tokens da API, IA e arquivos de backup (têm senhas)
const SO_ADMIN_GET = [/^\/api\/usuarios(\/|$)/, /^\/api\/tokens(\/|$)/, /^\/api\/ia(\/|$)/, /^\/api\/backups\/./];
function permitido(perfil, metodo, caminho) {
  if (perfil === "admin") return true;
  if (metodo === "GET") return !SO_ADMIN_GET.some((r) => r.test(caminho));
  return metodo === "POST" && SUPORTE_PODE.some((r) => r.test(caminho));
}

const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const USUARIO_OK = /^[A-Za-z0-9_.-]{2,32}$/;
function validarSenha(senha) {
  if (typeof senha !== "string" || senha.length < 8) throw bad("A senha precisa ter pelo menos 8 caracteres.");
  if (senha.length > 200) throw bad("Senha grande demais.");
}
function listarUsuarios() {
  const agora = Date.now(), ultimo = {};
  for (const s of sessions.values()) if (s.expires > agora && (!ultimo[s.user] || s.inicio > ultimo[s.user])) ultimo[s.user] = s.inicio || null;
  return Object.entries(loadUsers()).map(([usuario, u]) => ({ usuario, nome: u.name || usuario, perfil: perfilDe(u),
    criadoEm: u.criadoEm || null, criadoPor: u.criadoPor || null, ultimoLogin: u.ultimoLogin || null, conectado: usuario in ultimo }))
    .sort((a, b) => a.usuario.localeCompare(b.usuario));
}
const admins = (users) => Object.values(users).filter((u) => perfilDe(u) === "admin").length;
function encerrarSessoes(usuario, exceto) {
  let mudou = false;
  for (const [k, s] of sessions) if (s.user === usuario && k !== exceto) { sessions.delete(k); mudou = true; }
  if (mudou) saveSessions();
}
function criarUsuario(d, por) {
  const usuario = String(d.usuario || "").trim();
  if (!USUARIO_OK.test(usuario)) throw bad("Usuário: de 2 a 32 letras, números, ponto, traço ou sublinhado, sem espaço.");
  const users = loadUsers();
  if (users[usuario]) throw bad("Já existe um usuário com esse nome.", 409);
  validarSenha(d.senha);
  users[usuario] = { name: String(d.nome || "").trim().slice(0, 80) || usuario, perfil: d.perfil === "suporte" ? "suporte" : "admin",
    hash: hashPassword(d.senha), criadoEm: new Date().toISOString(), criadoPor: por };
  saveUsers(users);
  return listarUsuarios().find((x) => x.usuario === usuario);
}
function alterarUsuario(usuario, d, por) {
  const users = loadUsers(), u = users[usuario];
  if (!u) throw bad("Usuário não encontrado.", 404);
  if (d.nome !== undefined) u.name = String(d.nome || "").trim().slice(0, 80) || usuario;
  if (d.perfil !== undefined) {
    const novo = d.perfil === "suporte" ? "suporte" : "admin";
    if (novo === "suporte" && perfilDe(u) === "admin" && admins(users) <= 1) throw bad("Precisa sobrar pelo menos um administrador.");
    if (novo === "suporte" && usuario === por) throw bad("Você não pode tirar o seu próprio perfil de administrador.");
    u.perfil = novo;
  }
  if (d.senha) { validarSenha(d.senha); u.hash = hashPassword(d.senha); }
  saveUsers(users);
  if (d.senha && usuario !== por) encerrarSessoes(usuario);
  return listarUsuarios().find((x) => x.usuario === usuario);
}
function removerUsuario(usuario, por) {
  const users = loadUsers();
  if (!users[usuario]) throw bad("Usuário não encontrado.", 404);
  if (usuario === por) throw bad("Você não pode remover o seu próprio usuário.");
  if (perfilDe(users[usuario]) === "admin" && admins(users) <= 1) throw bad("Precisa sobrar pelo menos um administrador.");
  delete users[usuario];
  saveUsers(users);
  encerrarSessoes(usuario);
}
function trocarMinhaSenha(req, d) {
  const users = loadUsers(), u = users[req.user.user];
  if (!u || typeof d.atual !== "string" || !checkPassword(d.atual, u.hash)) throw bad("Senha atual errada.", 403);
  validarSenha(d.nova);
  u.hash = hashPassword(d.nova);
  saveUsers(users);
  encerrarSessoes(req.user.user, req.user.sid);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

function checkPassword(password, stored) {
  const [alg, saltHex, hashHex] = String(stored || "").split("$");
  if (alg !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function setCookie(res, value, maxAge) {
  const attrs = [`${COOKIE}=${value}`, "Path=/", "HttpOnly", "SameSite=Strict", `Max-Age=${maxAge}`];
  if (COOKIE_SECURE) attrs.push("Secure");
  res.setHeader("Set-Cookie", attrs.join("; "));
}

function session(req) {
  const cookie = parseCookies(req.headers.cookie)[COOKIE];
  const sid = cookie && hashSid(cookie);
  const s = sid && sessions.get(sid);
  if (!s) return null;
  if (s.expires < Date.now()) {
    sessions.delete(sid);
    saveSessions();
    return null;
  }
  return { sid, ...s };
}

function login(req, res) {
  const ip = req.ip;
  const f = failures.get(ip);
  if (f && f.count >= MAX_FAILS && Date.now() - f.at < BLOCK_MS) {
    return res.status(429).json({ error: "Muitas tentativas. Aguarde 15 minutos." });
  }
  const { username, password } = req.body || {};
  const user = loadUsers()[String(username || "")];
  if (!user || typeof password !== "string" || !checkPassword(password, user.hash)) {
    const cur = f && Date.now() - f.at < BLOCK_MS ? f : { count: 0 };
    failures.set(ip, { count: cur.count + 1, at: Date.now() });
    return res.status(401).json({ error: "Usuário ou senha inválidos" });
  }
  failures.delete(ip);
  const sid = crypto.randomBytes(32).toString("hex");
  sessions.set(hashSid(sid), { user: username, name: user.name || username, inicio: Date.now(), expires: Date.now() + SESSION_HOURS * 3600000 });
  saveSessions();
  try { const us = loadUsers(); if (us[username]) { us[username].ultimoLogin = new Date().toISOString(); saveUsers(us); } } catch {}
  setCookie(res, sid, SESSION_HOURS * 3600);
  res.json({ user: username, name: user.name || username });
}

function logout(req, res) {
  const s = session(req);
  if (s) { sessions.delete(s.sid); saveSessions(); }
  setCookie(res, "", 0);
  res.json({ ok: true });
}

function requireAuth(req, res, next) {
  const s = session(req);
  if (!s) return res.status(401).json({ error: "Não autenticado" });
  // Proteção CSRF: navegadores não enviam este cabeçalho em requisições de outros sites
  if (req.method !== "GET" && req.get("X-Requested-With") !== "portal") {
    return res.status(403).json({ error: "Requisição bloqueada" });
  }
  // Usuário removido: a sessão acaba na hora
  const u = loadUsers()[s.user];
  if (!u) { sessions.delete(s.sid); saveSessions(); return res.status(401).json({ error: "Não autenticado" }); }
  req.user = { user: s.user, name: u.name || s.user, perfil: perfilDe(u), sid: s.sid };
  next();
}

// Limpeza periódica: sessões vencidas e bloqueios de login antigos não ficam acumulando na memória
setInterval(() => {
  const now = Date.now();
  let mudou = false;
  for (const [sid, s] of sessions) if (s.expires < now) { sessions.delete(sid); mudou = true; }
  if (mudou) saveSessions();
  for (const [ip, f] of failures) if (now - f.at > BLOCK_MS) failures.delete(ip);
}, 10 * 60000).unref();

module.exports = { login, logout, requireAuth, loadUsers, saveUsers, hashPassword, permitido,
  listarUsuarios, criarUsuario, alterarUsuario, removerUsuario, trocarMinhaSenha };
