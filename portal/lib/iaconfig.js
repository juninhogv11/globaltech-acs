"use strict";
// Serviços de IA do assistente (menu Configurações > IA), em data/ia.json, com a chave cifrada (lib/olts.js).
// Enquanto o arquivo não existe valem os IA_* / IA2_* / IA3_* do .env; no primeiro "Salvar" eles são copiados para cá e o .env deixa de valer.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { USERS_FILE } = require("./env");
const { cifrar, decifrar } = require("./olts");

const FILE = path.join(path.dirname(USERS_FILE), "ia.json");
const MAX = 6, TESTE_MS = 45000;
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const separar = (v) => [...new Set((Array.isArray(v) ? v : String(v || "").split(",")).map((s) => String(s).trim()).filter(Boolean))];
const nomeDaUrl = (url) => { try { return new URL(url).hostname.replace(/^(api|www|generativelanguage)\./, ""); } catch { return url; } };

function doEnv() {
  const servicos = ["", "2", "3"].map((n) => {
    const v = (c) => process.env[`IA${n}_${c}`] || "", url = v("URL").replace(/\/+$/, "");
    return { id: `env${n || 1}`, nome: v("NOME") || nomeDaUrl(url), url, chave: v("CHAVE"), modelos: separar(v("MODELO")), ativo: true };
  }).filter((p) => p.url && p.chave && p.modelos.length);
  return { doEnv: true, limiteDia: Number(process.env.IA_LIMITE_DIA) || 300, servicos };
}

let cache = { mtime: 0, dados: null };
function carregar() {
  let mtime;
  try { mtime = fs.statSync(FILE).mtimeMs; } catch { return doEnv(); }
  if (mtime !== cache.mtime) {
    const j = JSON.parse(fs.readFileSync(FILE, "utf8"));
    // Chave que não abre (ex.: .olt-key trocada) = vazia: a tela pede para digitar de novo
    const abrir = (c) => { try { return decifrar(c); } catch { return ""; } };
    cache = { mtime, dados: { limiteDia: j.limiteDia, servicos: j.servicos.map((s) => ({ ...s, chave: abrir(s.chave) })) } };
  }
  return structuredClone(cache.dados);
}
function gravar(d) {
  const j = { limiteDia: d.limiteDia, servicos: d.servicos.map((s) => ({ ...s, chave: s.chave ? cifrar(s.chave) : "" })) };
  fs.writeFileSync(FILE + ".tmp", JSON.stringify(j, null, 2), { mode: 0o600 });
  fs.renameSync(FILE + ".tmp", FILE);
  cache = { mtime: 0, dados: null };
}

function publico() {
  const d = carregar();
  return { doEnv: !!d.doEnv, limiteDia: d.limiteDia, max: MAX,
    servicos: d.servicos.map(({ chave, ...s }) => ({ ...s, temChave: !!chave, fimChave: chave.length >= 12 ? chave.slice(-4) : "" })) };
}
// ia.json estragado não pode derrubar o diagnóstico: fica como "não configurado"
function provedores() {
  try {
    return carregar().servicos.filter((s) => s.ativo && s.url && s.chave && s.modelos.length).map((s) => ({ ...s, openai: /api\.openai\.com/.test(s.url) }));
  } catch (e) { console.error(new Date().toISOString(), "IA: não li data/ia.json:", e.message); return []; }
}

// "http://10.0.0.5:3001" -> "http://10.0.0.5:3001/v1"; aceita também o endereço completo de /chat/completions
function limparUrl(v) {
  let u;
  try { u = new URL(String(v || "").trim()); } catch { throw bad("Endereço inválido. Ex.: http://192.168.0.10:3001/v1"); }
  if (!/^https?:$/.test(u.protocol)) throw bad("O endereço precisa começar com http:// ou https://.");
  if (u.username || u.password || u.search) throw bad("Coloque o token no campo Token, não no endereço.");
  const p = u.pathname.replace(/\/+$/, "").replace(/\/(chat\/completions|models)$/, "");
  return u.origin + (p || "/v1");
}
// Token do formulário; vazio = o que já está guardado, mas só para o mesmo servidor (não manda a chave de um para outro)
function chaveDe(b, atual, url) {
  const nova = String(b.chave || "").trim();
  if (nova) {
    if (!/^[\x21-\x7e]{1,500}$/.test(nova)) throw bad("Token inválido: tem espaço ou caractere estranho.");
    return nova;
  }
  if (!atual || !atual.chave) throw bad("Informe o token.");
  if (new URL(atual.url).origin !== new URL(url).origin) throw bad("O endereço mudou: informe o token desse servidor.");
  return atual.chave;
}
function doFormulario(b) {
  const atual = b.id ? carregar().servicos.find((s) => s.id === b.id) : null;
  if (b.id && !atual) throw bad("Serviço não encontrado.", 404);
  const url = limparUrl(b.url);
  return { atual, url, chave: chaveDe(b, atual, url) };
}

function salvar(b) {
  const { atual, url, chave } = doFormulario(b), modelos = separar(b.modelos);
  if (!modelos.length) throw bad("Informe pelo menos um modelo.");
  if (modelos.length > 10 || modelos.some((m) => m.length > 120)) throw bad("Use até 10 modelos.");
  const d = carregar();
  const s = { id: atual ? atual.id : crypto.randomBytes(6).toString("hex"), nome: String(b.nome || "").trim().slice(0, 60) || nomeDaUrl(url), url, chave, modelos, ativo: atual ? atual.ativo : true };
  if (atual) d.servicos = d.servicos.map((x) => (x.id === s.id ? s : x));
  else {
    if (d.servicos.length >= MAX) throw bad(`Limite de ${MAX} serviços. Remova um que não usa.`);
    d.servicos.push(s);
  }
  gravar(d);
  return s.nome;
}
function mudar(id, acao) {
  const d = carregar(), i = d.servicos.findIndex((s) => s.id === id);
  if (i < 0) throw bad("Serviço não encontrado.", 404);
  const s = d.servicos[i];
  if (acao === "ligar" || acao === "desligar") s.ativo = acao === "ligar";
  else if (acao === "primeiro") { d.servicos.splice(i, 1); d.servicos.unshift(s); }
  else if (acao === "remover") d.servicos.splice(i, 1);
  else throw bad("Ação inválida.");
  gravar(d);
  return s.nome;
}
function limite(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 100000) throw bad("Limite por dia: use um número de 1 a 100000.");
  gravar({ ...carregar(), limiteDia: n });
}

async function pedir(url, chave, caminho, corpo) {
  let r;
  try {
    r = await fetch(url + caminho, { method: corpo ? "POST" : "GET", signal: AbortSignal.timeout(TESTE_MS), redirect: "manual",
      headers: { Authorization: `Bearer ${chave}`, ...(corpo ? { "Content-Type": "application/json" } : {}) }, ...(corpo ? { body: JSON.stringify(corpo) } : {}) });
  } catch (e) {
    throw bad(e.name === "TimeoutError" ? `O servidor não respondeu em ${TESTE_MS / 1000} s.` : `Não consegui conectar em ${new URL(url).host}. Confira o endereço, a porta e o firewall.`, 424);
  }
  const j = await r.json().catch(() => null);
  if (!r.ok) {
    const err = (Array.isArray(j) ? (j[0] || {}).error : (j || {}).error) || {}, msg = String(err.message || err || "").split(chave).join("***").slice(0, 160);
    const dica = [401, 403].includes(r.status) ? "Token recusado." : r.status === 404 ? "Endereço ou modelo não encontrado (o endereço costuma terminar em /v1)." : r.status === 429 ? "Sem cota agora." : r.status >= 300 && r.status < 400 ? "O servidor redirecionou: use o endereço final." : "O servidor devolveu erro.";
    throw bad(`${dica} HTTP ${r.status}${msg && msg !== "[object Object]" ? `: ${msg}` : ""}`, 424);
  }
  if (!j) throw bad("O servidor respondeu, mas não é uma API compatível com OpenAI. Confira o endereço.", 424);
  return j;
}
async function modelos(b) {
  const { url, chave } = doFormulario(b), j = await pedir(url, chave, "/models");
  // O Gemini devolve "models/gemini-..."
  return { url, modelos: separar((Array.isArray(j.data) ? j.data : []).map((m) => (m && m.id ? String(m.id).replace(/^models\//, "") : ""))).slice(0, 500) };
}

module.exports = { publico, provedores, limiteDia: () => carregar().limiteDia, salvar, mudar, limite, modelos, doFormulario, pedir, separar, _teste: { limparUrl } };
