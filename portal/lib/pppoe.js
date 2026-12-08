"use strict";
// WAN PPPoE criada pelo ACS (provision wan_pppoe, tag WAN_PPPOE).
// O técnico pode deixar login/senha (e a VLAN, se precisar) na página do aparelho: o ACS usa antes do SGP/Hubsoft.
// Guardado em data/pppoe.json (0600) pelo ID do aparelho no ACS. A senha nunca volta para o navegador nem vai para o log.
// VLAN: a do portal (se o técnico preencheu) ou a do perfil da ONU na OLT (perfis importados em OLTs → Perfis).
const fs = require("fs");
const path = require("path");
const { USERS_FILE } = require("./env");
const oltcoleta = require("./oltcoleta");
const oltperfis = require("./oltperfis");
const olts = require("./olts");

const FILE = path.join(path.dirname(USERS_FILE), "pppoe.json");
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });

function load() { try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return {}; } }
function save(db) {
  fs.writeFileSync(FILE + ".tmp", JSON.stringify(db, null, 2), { mode: 0o600 });
  fs.renameSync(FILE + ".tmp", FILE);
}

const vlanOk = (v) => Number.isInteger(v) && v >= 1 && v <= 4094;

// VLAN do perfil da OLT para a ONU deste aparelho ({ vlan, perfil, oltNome, index } ou null)
function vlanOlt(ap) {
  const onu = oltcoleta.acharOnu(ap);
  if (!onu) return null;
  const v = oltperfis.vlanDoPerfil(onu.olt, onu.index);
  const cad = olts.listar().find((o) => o.id === onu.olt);
  // conexao: tipo de conexão dos clientes marcado no cadastro da OLT ([] = não informado)
  return { ...(v || { vlan: null, perfil: null }), olt: onu.olt, oltNome: onu.oltNome, index: onu.index, conexao: cad ? cad.conexao : [] };
}

// Para a página do aparelho (sem a senha)
function ver(devId, ap) {
  const e = load()[devId];
  return {
    salvo: e ? { login: e.login, temSenha: !!e.senha, vlan: e.vlan || null, por: e.por, em: e.em } : null,
    olt: vlanOlt(ap),
  };
}

function salvar(devId, dados, usuario) {
  const login = String(dados.login || "").trim();
  if (!login || login.length > 64 || /[\s\x00-\x1f]/.test(login)) throw bad("Login PPPoE inválido (sem espaços, até 64 caracteres).");
  const vlan = dados.vlan === "" || dados.vlan == null ? null : Number(dados.vlan);
  if (vlan !== null && !vlanOk(vlan)) throw bad("VLAN inválida (1 a 4094).");
  const db = load();
  const antes = db[devId];
  let senha = String(dados.senha ?? "");
  // Senha em branco mantém a guardada (o navegador nunca recebe a senha)
  if (!senha && antes && antes.login === login) senha = antes.senha;
  if (!senha || senha.length > 64 || /[\x00-\x1f]/.test(senha)) throw bad("Senha PPPoE inválida (até 64 caracteres).");
  db[devId] = { login, senha, vlan, por: usuario, em: new Date().toISOString() };
  save(db);
  console.log(new Date().toISOString(), `PPPoE do aparelho ${devId} guardado por ${usuario} (login ${login}${vlan ? `, VLAN ${vlan}` : ""})`);
  return true;
}

function apagar(devId, usuario) {
  const db = load();
  if (!db[devId]) return false;
  delete db[devId];
  save(db);
  console.log(new Date().toISOString(), `PPPoE do aparelho ${devId} apagado por ${usuario}`);
  return true;
}

// Para a extensão do ACS: { login, senha, vlan, vlanOrigem, origem, oltNome, index } (login/senha só se o técnico guardou)
function paraAcs(devId, ap) {
  const e = load()[devId];
  const o = vlanOlt(ap);
  const out = { oltNome: o ? o.oltNome : null, index: o ? o.index : null, vlan: null, vlanOrigem: null };
  if (e && e.vlan) Object.assign(out, { vlan: e.vlan, vlanOrigem: "portal" });
  else if (o && o.vlan) Object.assign(out, { vlan: o.vlan, vlanOrigem: `perfil ${o.perfil} da OLT` });
  if (e) Object.assign(out, { login: e.login, senha: e.senha, origem: "portal" });
  return out;
}

module.exports = { ver, salvar, apagar, paraAcs };
