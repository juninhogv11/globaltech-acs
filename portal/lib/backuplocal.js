"use strict";
// Cópias de segurança guardadas no próprio portal (data/backups-locais), sem depender do ACS nem do FTP.
// Conteúdo: a pasta data/ do portal e a configuração do ACS lida pela NBI (provisions, presets, virtual parameters).
// Guardada como .json.gz (só o usuário portal lê). O arquivo BAIXADO sai cifrado com uma senha escolhida na hora,
// porque tem senhas de OLT, Wi-Fi e PPPoE:
//   "GTBKP1\n" | sal (16) | iv (12) | tag (16) | AES-256-GCM do .json.gz, chave = scrypt(senha, sal)
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");
const { promisify } = require("util");
const env = require("./env");
const nbi = require("./nbi");
const marca = require("./marca");
const backup = require("./backup");
const { lerArquivo } = require("./mapa");

const gzip = promisify(zlib.gzip), gunzip = promisify(zlib.gunzip), scrypt = promisify(crypto.scrypt);
const DIR = path.join(path.dirname(env.USERS_FILE), backup.DIR_LOCAIS);
const NOME = /^portal-backup-(\d{4}-\d{2}-\d{2})_(\d{2})(\d{2})(\d{2})-(diario|manual|antes-de-restaurar|enviado)\.json\.gz$/;
const MAGICA = Buffer.from("GTBKP1\n");
const MANTER = { diario: 7, "antes-de-restaurar": 3 }; // manual e enviado só saem pelo botão Apagar
const MAX_GUARDADOS = 20; // manual + enviado
const MAX_ENVIO = 200 * 1048576, MAX_PEDACO = 900 * 1024, MAX_ABERTO = 500 * 1048576;
const HORA_DIARIA = 3;
const COLECOES = ["provisions", "virtual_parameters", "presets"];

const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const p2 = (n) => String(n).padStart(2, "0");
const diaLocal = (d = new Date()) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const tipoDe = (nome) => NOME.exec(nome)[5];
const pasta = () => fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
const nomes = () => { try { return fs.readdirSync(DIR).filter((n) => NOME.test(n)).sort().reverse(); } catch { return []; } };

function arquivo(nome) {
  if (!NOME.test(String(nome || ""))) throw bad("Nome de backup inválido.");
  const f = path.join(DIR, nome);
  if (!fs.existsSync(f)) throw bad("Backup não encontrado.", 404);
  return f;
}

let ocupado = null, ultimoErro = "";
async function exclusivo(oque, fn) {
  if (ocupado) throw bad(`Aguarde: ${ocupado} em andamento.`, 409);
  ocupado = oque;
  try { return await fn(); } finally { ocupado = null; }
}

function gravar(destino, dados) {
  fs.writeFileSync(destino + ".tmp", dados, { mode: 0o600 });
  fs.renameSync(destino + ".tmp", destino);
}

function apagarArquivo(nome) {
  for (const f of [nome, nome + ".meta"]) fs.rmSync(path.join(DIR, f), { force: true });
}
function temVaga() {
  if (nomes().filter((n) => !MANTER[tipoDe(n)]).length >= MAX_GUARDADOS) {
    throw bad(`Já há ${MAX_GUARDADOS} backups manuais/enviados guardados. Baixe e apague algum antes.`, 409);
  }
}

async function guardar(tipo, bundle, gz, por) {
  pasta();
  const d = new Date();
  const nome = `portal-backup-${diaLocal(d)}_${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}-${tipo}.json.gz`;
  const f = path.join(DIR, nome);
  if (fs.existsSync(f)) throw bad("Já há um backup deste segundo. Tente de novo.", 409);
  gravar(f, gz);
  const meta = { por, criado: bundle.criado, provedor: bundle.provedor || "", portal: bundle.portal || "",
    arquivos: Object.keys(bundle.arquivos).length, acs: !!bundle.acs, aviso: bundle.aviso || "" };
  gravar(f + ".meta", JSON.stringify(meta));
  if (MANTER[tipo]) for (const n of nomes().filter((x) => tipoDe(x) === tipo).slice(MANTER[tipo])) apagarArquivo(n);
  return { nome, tamanho: gz.length, ...meta };
}

async function criarJa(tipo, por) {
  const bundle = { ...backup.portalBundle(), provedor: marca.publico().nome, portal: env.VERSAO };
  // Sem o ACS o backup do portal sai mesmo assim, com aviso
  try {
    const acs = {};
    for (const c of COLECOES) acs[c] = await nbi.list(c);
    bundle.acs = acs;
  } catch (e) { bundle.aviso = `Configuração do ACS não incluída: ${e.message}`; }
  return guardar(tipo, bundle, await gzip(Buffer.from(JSON.stringify(bundle))), por);
}
const criar = (por) => exclusivo("backup", () => { temVaga(); return criarJa("manual", por); });

function listar() {
  return {
    ocupado, erroDiario: ultimoErro, manterDiarios: MANTER.diario,
    backups: nomes().map((nome) => {
      const m = NOME.exec(nome), f = path.join(DIR, nome);
      let meta = {};
      try { meta = JSON.parse(fs.readFileSync(f + ".meta", "utf8")); } catch {}
      return { ...meta, nome, data: `${m[1]} ${m[2]}:${m[3]}`, tipo: m[5], tamanho: fs.statSync(f).size };
    }),
  };
}

const apagar = (nome) => exclusivo("exclusão", async () => { arquivo(nome); apagarArquivo(nome); });

// ---------- baixar / enviar ----------
function conferirSenha(senha) {
  if (typeof senha !== "string" || senha.length < 8 || senha.length > 200) throw bad("A senha do arquivo precisa ter de 8 a 200 caracteres.");
}
const chave = (senha, sal) => scrypt(senha, sal, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1048576 });

async function cifrar(gz, senha) {
  conferirSenha(senha);
  const sal = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", await chave(senha, sal), iv);
  const corpo = Buffer.concat([c.update(gz), c.final()]);
  return Buffer.concat([MAGICA, sal, iv, c.getAuthTag(), corpo]);
}
async function decifrar(buf, senha) {
  const i = MAGICA.length;
  if (buf.length < i + 44 || !buf.subarray(0, i).equals(MAGICA)) {
    throw bad("Este arquivo não é um backup baixado desta página (.gtbackup), ou está incompleto.");
  }
  conferirSenha(senha);
  const d = crypto.createDecipheriv("aes-256-gcm", await chave(senha, buf.subarray(i, i + 16)), buf.subarray(i + 16, i + 28), { authTagLength: 16 });
  d.setAuthTag(buf.subarray(i + 28, i + 44));
  try { return Buffer.concat([d.update(buf.subarray(i + 44)), d.final()]); } catch { throw bad("Senha errada ou arquivo danificado."); }
}
const baixar = async (nome, senha) => cifrar(fs.readFileSync(arquivo(nome)), senha);

const ehObjeto = (x) => !!x && typeof x === "object" && !Array.isArray(x);
async function abrir(gz) {
  let b;
  try { b = JSON.parse((await gunzip(gz, { maxOutputLength: MAX_ABERTO })).toString("utf8")); } catch { throw bad("Conteúdo do backup ilegível."); }
  if (!ehObjeto(b) || b.versao !== 1 || !ehObjeto(b.arquivos)) throw bad("Conteúdo do backup inválido.");
  for (const [rel, v] of Object.entries(b.arquivos)) {
    if (typeof v !== "string") throw bad(`Arquivo inválido no backup: ${rel}`);
    if (rel.endsWith(".json")) try { JSON.parse(Buffer.from(v, "base64").toString("utf8")); } catch { throw bad(`Arquivo danificado no backup: ${rel}`); }
  }
  if (b.acs !== undefined) {
    if (!ehObjeto(b.acs)) throw bad("Configuração do ACS inválida no backup.");
    for (const c of COLECOES) for (const it of b.acs[c] || []) {
      if (!ehObjeto(it) || typeof it._id !== "string" || !it._id || (c !== "presets" && typeof it.script !== "string")) throw bad(`Item inválido no backup: ${c}`);
    }
  }
  return b;
}

// Envio em pedaços: o nginx dos servidores já instalados aceita no máximo 1 MB por pedido nesta página
const arqEnvio = (id) => {
  if (!/^[a-f0-9]{32}$/.test(String(id || ""))) throw bad("Envio inválido.");
  return path.join(DIR, `envio-${id}.parte`);
};
async function receberPedaco(req, id, inicio) {
  const f = arqEnvio(id), pos = Number(inicio);
  const buf = await lerArquivo(req, MAX_PEDACO);
  pasta();
  if (pos === 0) {
    for (const n of fs.readdirSync(DIR)) { // envios abandonados
      const x = path.join(DIR, n);
      if (/^envio-.*\.parte$/.test(n) && Date.now() - fs.statSync(x).mtimeMs > 3600000) fs.rmSync(x, { force: true });
    }
    fs.writeFileSync(f, buf, { mode: 0o600 });
    return { recebido: buf.length };
  }
  const tem = fs.existsSync(f) ? fs.statSync(f).size : -1;
  if (tem !== pos) throw bad("O envio foi interrompido. Envie o arquivo de novo.", 409);
  if (pos + buf.length > MAX_ENVIO) { fs.rmSync(f, { force: true }); throw bad(`Arquivo muito grande (máximo ${MAX_ENVIO / 1048576} MB).`, 413); }
  fs.appendFileSync(f, buf);
  return { recebido: pos + buf.length };
}
const concluirEnvio = (id, senha, por) => exclusivo("envio", async () => {
  const f = arqEnvio(id);
  if (!fs.existsSync(f)) throw bad("Envio não encontrado. Envie o arquivo de novo.", 404);
  try {
    temVaga();
    const gz = await decifrar(fs.readFileSync(f), senha);
    return await guardar("enviado", await abrir(gz), gz, por);
  } finally { fs.rmSync(f, { force: true }); }
});

// ---------- restaurar ----------
// O ACS só recebe de volta o que está diferente; itens criados depois do backup ficam
async function restaurarAcs(acs) {
  let n = 0;
  for (const c of COLECOES) {
    const atual = new Map((await nbi.list(c)).map((x) => [x._id, x]));
    for (const it of acs[c] || []) {
      const { _id, ...resto } = it, old = atual.get(_id), preset = c === "presets";
      const igual = old && (preset
        ? JSON.stringify(Object.fromEntries(Object.keys(resto).map((k) => [k, old[k]]))) === JSON.stringify(resto)
        : old.script === it.script);
      if (igual) continue;
      try { await nbi.gravar(c, _id, preset ? JSON.stringify(resto) : it.script, preset); } catch (e) {
        throw bad(`Parou em ${c}/${_id} (${n} item(ns) já restaurados): ${e.message}`);
      }
      n++;
    }
  }
  return n;
}
const restaurar = (nome, escopo, incluirUsuarios, por) => exclusivo("restauração", async () => {
  if (!["portal", "acs"].includes(escopo)) throw bad("Escolha o que restaurar.");
  const b = await abrir(fs.readFileSync(arquivo(nome)));
  if (escopo === "acs" && !b.acs) throw bad("Este backup não tem a configuração do ACS.");
  if (escopo === "portal" && incluirUsuarios) {
    const us = b.arquivos["users.json"] ? JSON.parse(Buffer.from(b.arquivos["users.json"], "base64").toString("utf8")) : {};
    if (!Object.values(us).some((u) => u && u.hash && u.perfil !== "suporte")) throw bad("O backup não tem nenhum administrador: restaure sem os usuários.");
  }
  const antes = await criarJa("antes-de-restaurar", por);
  if (escopo === "acs") {
    // Sem o estado atual do ACS guardado não haveria como desfazer
    if (antes.aviso) throw bad(`Nada foi restaurado. ${antes.aviso}`);
    return { escopo, itens: await restaurarAcs(b.acs), antes: antes.nome };
  }
  return { escopo, gravados: backup.restorePortal(b, { incluirUsuarios }), antes: antes.nome };
});

// ---------- cópia diária ----------
// Confere a cada 30 min: se o portal estava desligado às 3h, faz quando ligar
async function diaria() {
  const d = new Date();
  if (d.getHours() < HORA_DIARIA || nomes().some((n) => n.startsWith(`portal-backup-${diaLocal(d)}_`) && tipoDe(n) === "diario")) return;
  try {
    await exclusivo("backup diário", () => criarJa("diario", "automático"));
    ultimoErro = "";
  } catch (e) {
    if (e.status === 409) return; // outro em andamento: tenta na próxima
    ultimoErro = e.message;
    console.error(new Date().toISOString(), "backup local diário:", e.message);
  }
}
function iniciar() {
  setTimeout(diaria, 5 * 60000).unref();
  setInterval(diaria, 30 * 60000).unref();
}

module.exports = { iniciar, listar, criar, apagar, baixar, receberPedaco, concluirEnvio, restaurar, _teste: { diaria } };
