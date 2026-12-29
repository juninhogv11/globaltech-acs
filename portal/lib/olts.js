"use strict";
// Cadastro de OLTs (data/olts.json). Senha Telnet e community SNMP ficam criptografadas (AES-256-GCM)
// com a chave data/.olt-key (criada na primeira vez) e NUNCA são devolvidas ao navegador.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { USERS_FILE } = require("./env");
const snmp = require("./snmp");
const telnet = require("./telnet");

const DATA = path.dirname(USERS_FILE);
const FILE = path.join(DATA, "olts.json");
const KEY_FILE = path.join(DATA, ".olt-key");
const TIPOS = {
  vsol: "V-SOL 1600D",
  vsol_gpon: "V-SOL V1600G1B (GPON)",
  zte: "ZTE C610",
  nokia: "Nokia 7362 ISAM DF-16GW",
  zte_c220: "ZTE C220",
  fh_an5516: "FiberHome AN5516 (RP700)",
  fh_an5516_rp1200: "FiberHome AN5516 (RP1200)",
  fh_an6000: "FiberHome AN6000",
  cianet_epon: "Cianet EPON (4 PON)",
  cdata_epon: "C-DATA EPON (firmware V1.4)",
  huawei_ma5608t: "Huawei MA5608T",
  huawei_ma5800_x2: "Huawei MA5800-X2",
  huawei_ma5800_x15: "Huawei MA5800-X15",
  huawei_ma5800_x17: "Huawei MA5800-X17",
};
// Huawei MA5600T/MA5800: todos os modelos usam a mesma MIB (HUAWEI-XPON-MIB) e a mesma CLI
const ehHuawei = (tipo) => String(tipo || "").startsWith("huawei_");
// FiberHome: o SNMP é igual em todas; a CLI muda com a versão da controladora. Conferido em 2 OLTs reais (21/12/2026):
// o comando de uma dá "Unknown command" na outra. Todo comando Telnet da FiberHome sai daqui.
const ehFh = (tipo) => String(tipo || "").startsWith("fh_");
const FH_CLI = {
  fh_an5516: { versao: 700, pasta: "gpononu", pon: "link" },      // show ... slot 1 link 1 onu 1
  fh_an5516_rp1200: { versao: 1200, pasta: "onu", pon: "pon" },   // show ... slot 1 pon 1 onu 1
};
const FH_CTL = "1.3.6.1.4.1.5875.800.3.9.8.1.1.3"; // nome da controladora: "RP0700", "RP1200"
// Aviso quando o tipo cadastrado não bate com a controladora ("" = bate, ou versão que não conhecemos)
function fhTipoErrado(tipo, controladoras) {
  const cli = FH_CLI[tipo];
  const v = controladoras.map((n) => Number((String(n || "").match(/^RP0*(\d+)$/i) || [])[1])).find(Boolean);
  const certo = v && Object.keys(FH_CLI).find((t) => FH_CLI[t].versao === v);
  return cli && certo && certo !== tipo ? `Esta OLT é uma RP${v}: troque o tipo no cadastro para "${TIPOS[certo]}" (os comandos são diferentes).` : "";
}
// Tipos que entram com prompt de usuário (">") e pedem "enable" com a senha admin (a Huawei entra sem senha)
const COM_ENABLE = new Set(["vsol", "vsol_gpon", "fh_an5516", "fh_an5516_rp1200", "fh_an6000", "cianet_epon", "cdata_epon", ...Object.keys(TIPOS).filter(ehHuawei)]);
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

function chave() {
  if (!fs.existsSync(KEY_FILE)) fs.writeFileSync(KEY_FILE, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
  return Buffer.from(fs.readFileSync(KEY_FILE, "utf8").trim(), "hex");
}
function cifrar(txt) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", chave(), iv);
  const enc = Buffer.concat([c.update(String(txt), "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64")).join(".");
}
function decifrar(s) {
  if (!s) return "";
  const [iv, tag, enc] = s.split(".").map((x) => Buffer.from(x, "base64"));
  const d = crypto.createDecipheriv("aes-256-gcm", chave(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}

function load() {
  try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return []; }
}
function save(list) {
  fs.writeFileSync(FILE + ".tmp", JSON.stringify(list, null, 2), { mode: 0o600 });
  fs.renameSync(FILE + ".tmp", FILE);
}
// Versão para o navegador: sem segredos, só se estão preenchidos
// Opções de coleta por OLT (cadastro antigo sem os campos = padrão: ativa, 10 min, RX pelo Telnet como era antes)
const INTERVALOS = [5, 10, 20];
// Quem tem leitura do RX da ONU pelo Telnet: V-SOL (show onu opm-diag; sempre foi assim) e FiberHome AN5516
// (show optic_module, só das ONUs ligadas a aparelhos do ACS e só quando o SNMP não trouxe o RX)
const RX_TELNET = { vsol: true, vsol_gpon: true, fh_an5516: false, fh_an5516_rp1200: false, cdata_epon: true };
// Tipo de conexão dos clientes nesta OLT: só mostra nos aparelhos o que serve (ex.: quadro "WAN PPPoE").
// Lista vazia (cadastro antigo) = não informado: mostra tudo como antes.
const CONEXOES = ["pppoe", "ipoe"];
const conexoes = (v) => CONEXOES.filter((c) => (Array.isArray(v) ? v : String(v || "").split(",")).map((x) => String(x).trim().toLowerCase()).includes(c));
const opcoes = (o) => ({
  ativo: o.ativo !== false,
  conexao: conexoes(o.conexao),
  intervaloMin: INTERVALOS.includes(Number(o.intervaloMin)) ? Number(o.intervaloMin) : 10,
  rxTelnet: o.tipo in RX_TELNET ? (typeof o.rxTelnet === "boolean" ? o.rxTelnet : RX_TELNET[o.tipo]) : false,
});
const publica = (o) => {
  const { senha, community, communityEscrita, senhaAdmin, ...resto } = o;
  return { protocolo: "telnet", snmpVersao: "2c", ...resto, ...opcoes(o), temSenha: !!senha, temCommunity: !!community, temCommunityEscrita: !!communityEscrita, temSenhaAdmin: !!senhaAdmin, tipoNome: TIPOS[o.tipo] || o.tipo };
};
const versaoSnmp = (o) => (o.snmpVersao === "1" ? 0 : 1);

function listar() {
  return load().map(publica);
}

function salvar(dados, usuarioPortal) {
  const list = load();
  const ip = String(dados.ip || "").trim();
  if (!/^[0-9a-f.:]{3,45}$/i.test(ip)) throw bad("IP inválido.");
  if (!TIPOS[dados.tipo]) throw bad("Escolha o tipo da OLT.");
  const porta = (v, d) => { const n = Number(v || d); if (!(n >= 1 && n <= 65535)) throw bad("Porta inválida."); return n; };
  let o = dados.id ? list.find((x) => x.id === dados.id) : null;
  if (dados.id && !o) throw bad("OLT não encontrada.", 404);
  if (!o) { o = { id: crypto.randomBytes(6).toString("hex"), criado: new Date().toISOString() }; list.push(o); }
  Object.assign(o, {
    descricao: String(dados.descricao || "").trim().slice(0, 80) || ip,
    tipo: dados.tipo,
    ip,
    snmpPorta: porta(dados.snmpPorta, 161),
    telnetPorta: porta(dados.telnetPorta, 23),
    usuario: String(dados.usuario || "").trim().slice(0, 64),
    protocolo: dados.protocolo === "ssh" ? "ssh" : "telnet",
    snmpVersao: dados.snmpVersao === "1" ? "1" : "2c",
    // Checkbox do formulário: "on"/true = marcado; ausente = desmarcado (o formulário sempre manda os campos)
    ativo: dados.ativo === undefined ? o.ativo !== false : dados.ativo === true || dados.ativo === "on",
    conexao: dados.conexao === undefined ? conexoes(o.conexao) : conexoes(dados.conexao),
    intervaloMin: INTERVALOS.includes(Number(dados.intervaloMin)) ? Number(dados.intervaloMin) : opcoes(o).intervaloMin,
    rxTelnet: !(dados.tipo in RX_TELNET) ? false
      : dados.rxTelnet === undefined ? (typeof o.rxTelnet === "boolean" ? o.rxTelnet : RX_TELNET[dados.tipo])
      : dados.rxTelnet === true || dados.rxTelnet === "on",
    alterado: new Date().toISOString(),
    alteradoPor: usuarioPortal,
  });
  // Campo vazio = mantém o que já estava gravado
  if (dados.senha) o.senha = cifrar(dados.senha);
  if (dados.community) o.community = cifrar(dados.community);
  if (dados.communityEscrita) o.communityEscrita = cifrar(dados.communityEscrita);
  if (dados.senhaAdmin) o.senhaAdmin = cifrar(dados.senhaAdmin);
  save(list);
  return publica(o);
}

// Liga/desliga a consulta da OLT (botão da lista, sem abrir o formulário)
function ativar(id, ativo, usuarioPortal) {
  const list = load();
  const o = list.find((x) => x.id === id);
  if (!o) throw bad("OLT não encontrada.", 404);
  Object.assign(o, { ativo: !!ativo, alterado: new Date().toISOString(), alteradoPor: usuarioPortal });
  save(list);
  return publica(o);
}

function remover(id) {
  const list = load();
  const i = list.findIndex((x) => x.id === id);
  if (i < 0) throw bad("OLT não encontrada.", 404);
  list.splice(i, 1);
  save(list);
}

function buscar(id) {
  const o = load().find((x) => x.id === id);
  if (!o) throw bad("OLT não encontrada.", 404);
  return o;
}

// No máximo UMA sessão Telnet do portal por OLT de cada vez (coleta, página do aparelho e teste
// entram numa fila por OLT): algumas OLTs aceitam poucas sessões e o técnico/SGP não pode ficar sem vaga.
const filas = new Map();
function naFila(id, fn) {
  const anterior = filas.get(id) || Promise.resolve();
  const p = anterior.catch(() => {}).then(fn);
  filas.set(id, p.catch(() => {}));
  return p;
}
const promptUsuario = (p) => /[^#]>\s*$/.test(p); // V-SOL/FiberHome sem enable terminam em ">" (ex.: "User>")

// Testa SNMP (nome, descrição e tempo ligado) e Telnet (login). Não muda nada na OLT.
async function testar(id) {
  const o = buscar(id);
  const r = { snmp: null, telnet: null, em: new Date().toISOString() };
  if (o.community) {
    try {
      const v = await snmp.get(o.ip, o.snmpPorta, decifrar(o.community), ["1.3.6.1.2.1.1.1.0", "1.3.6.1.2.1.1.5.0", "1.3.6.1.2.1.1.3.0"], 3000, versaoSnmp(o));
      r.snmp = { ok: true, descricao: String(v[0].value || "").slice(0, 200), nome: v[1].value, ligadoDias: Math.round((v[2].value / 100 / 86400) * 10) / 10 };
      if (FH_CLI[o.tipo]) try { r.snmp.aviso = fhTipoErrado(o.tipo, (await snmpWalk(o.id, FH_CTL, 4)).map((x) => x.value)); } catch {}
    } catch (e) { r.snmp = { ok: false, erro: e.message }; }
  } else r.snmp = { ok: false, erro: "community não cadastrada" };
  if (o.protocolo === "ssh") r.telnet = { ok: false, erro: "SSH ainda não é suportado pelo portal; use Telnet" };
  else if (o.usuario && o.senha) {
    await naFila(o.id, async () => {
      let s;
      try {
        const l = await telnet.login(o.ip, o.telnetPorta, o.usuario, decifrar(o.senha));
        s = l.sessao;
        r.telnet = { ok: true, prompt: l.prompt, banner: l.banner };
        // V-SOL e FiberHome (prompt ">"): confere também o modo privilegiado com a senha admin
        if (COM_ENABLE.has(o.tipo) && promptUsuario(l.prompt)) {
          try { await telnet.enable(s, o.senhaAdmin ? decifrar(o.senhaAdmin) : decifrar(o.senha)); r.telnet.enable = "ok"; }
          catch (e) { r.telnet.enable = e.message; }
        }
      } catch (e) { r.telnet = { ok: false, erro: e.message }; } finally { if (s) s.fechar(); }
    });
  } else r.telnet = { ok: false, erro: "usuário/senha não cadastrados" };
  const list = load();
  const x = list.find((y) => y.id === id);
  if (x) { x.ultimoTeste = r; save(list); }
  return r;
}

// Comandos SOMENTE de leitura (para levantar o formato das saídas de cada fabricante)
const LEITURA_RE = /^(show|display|info)\b[^;|&`$]*$|^(enable|en|exit|end|quit|terminal length \d+|screen-length \d+( temporary)?|configure terminal|conf t|config|interface (gpon|epon) \S+|environment inhibit-alarms|cd [\w.]+|list|scroll( \d+)?)$/i; // "cd"/"list": CLI FiberHome AN5516 (list = comandos da pasta); "scroll": paginação Huawei
async function lerComandos(id, comandos) {
  const o = buscar(id);
  const lista = (Array.isArray(comandos) ? comandos : []).map((c) => String(c).trim()).filter(Boolean).slice(0, 40);
  if (!lista.length) throw bad("Informe os comandos.");
  const proibido = lista.find((c) => !LEITURA_RE.test(c));
  if (proibido) throw bad(`Comando não permitido (só leitura): ${proibido}`);
  if (!o.usuario || !o.senha) throw bad("Usuário/senha Telnet não cadastrados.");
  return naFila(o.id, async () => {
    const l = await telnet.login(o.ip, o.telnetPorta, o.usuario, decifrar(o.senha));
    try {
      if (COM_ENABLE.has(o.tipo) && promptUsuario(l.prompt)) await telnet.enable(l.sessao, o.senhaAdmin ? decifrar(o.senhaAdmin) : decifrar(o.senha));
      return { prompt: l.prompt, saidas: await telnet.executar(l.sessao, lista, 60000) };
    } finally { l.sessao.fechar(); }
  });
}

// Abre uma sessão de CLI (login + enable quando preciso) na fila da OLT e entrega a fn(sessao, prompt).
// Usado pelas abas da OLT (slots, PON, uplink, VLANs); quem chama decide os comandos.
async function sessaoCli(id, fn) {
  const o = buscar(id);
  if (o.protocolo === "ssh") throw bad("SSH ainda não é suportado pelo portal; use Telnet.");
  if (!o.usuario || !o.senha) throw bad("Usuário/senha Telnet não cadastrados.");
  return naFila(o.id, async () => {
    const l = await telnet.login(o.ip, o.telnetPorta, o.usuario, decifrar(o.senha));
    try {
      let prompt = l.prompt;
      if (COM_ENABLE.has(o.tipo) && promptUsuario(l.prompt)) prompt = await telnet.enable(l.sessao, o.senhaAdmin ? decifrar(o.senhaAdmin) : decifrar(o.senha));
      return await fn(l.sessao, prompt);
    } finally { l.sessao.fechar(); }
  });
}

async function snmpWalk(id, oid, max = 300) {
  const o = buscar(id);
  if (!/^\.?\d+(\.\d+)+$/.test(String(oid || ""))) throw bad("OID inválido.");
  if (!o.community) throw bad("Community não cadastrada.");
  return snmp.walk(o.ip, o.snmpPorta, decifrar(o.community), String(oid), Math.min(Number(max) || 300, 5000), versaoSnmp(o));
}

// Coleta por SNMP (só leitura, GETBULK no v2c): lê colunas inteiras de tabelas. Passa pela mesma fila
// da OLT para não somar com Telnet/teste ao mesmo tempo.
async function snmpColunas(id, oids, max = 20000) {
  const o = buscar(id);
  if (!o.community) throw bad("Community não cadastrada.");
  return naFila(o.id, async () => {
    const out = {};
    for (const oid of oids) out[oid] = await snmp.bulkWalk(o.ip, o.snmpPorta, decifrar(o.community), oid, max, versaoSnmp(o));
    return out;
  });
}
// SET por SNMP (Cianet: autorizar/remover MAC) com a community de gravação; na mesma fila da OLT
async function snmpSet(id, vbs) {
  const o = buscar(id);
  if (!o.communityEscrita) throw bad("Community de gravação (SNMP) não cadastrada nesta OLT: preencha em Configuração → OLTs.");
  return naFila(o.id, () => snmp.set(o.ip, o.snmpPorta, decifrar(o.communityEscrita), vbs, 5000, versaoSnmp(o)));
}
// GET em lotes de 20 OIDs por pacote
async function snmpGetLote(id, oids) {
  const o = buscar(id);
  if (!o.community) throw bad("Community não cadastrada.");
  return naFila(o.id, async () => {
    const out = [];
    for (let i = 0; i < oids.length; i += 20) out.push(...await snmp.get(o.ip, o.snmpPorta, decifrar(o.community), oids.slice(i, i + 20), 4000, versaoSnmp(o)));
    return out;
  });
}

module.exports = { cifrar, decifrar, TIPOS, INTERVALOS, RX_TELNET, ehHuawei, ehFh, FH_CLI, fhTipoErrado, ativar, listar, salvar, remover, testar, lerComandos, sessaoCli, snmpWalk, snmpColunas, snmpGetLote, snmpSet };
