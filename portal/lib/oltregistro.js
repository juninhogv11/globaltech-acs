"use strict";
// Registrar ONU (Huawei MA5608T / MA5800): ONUs não autorizadas (autofind), Autorizar, Mover e Resync.
// Resync também na V-SOL EPON e na ZTE C610 (formatos mais abaixo).
// Formatos conferidos (só leitura) na OLT-SABINOPOLIS (MA5800-X17 V100R021) em 02/12/2026:
//   "display current-configuration section gpon" (399 ONTs) + "section bbs-config" (400 service-ports) em ~4 s:
//     interface gpon 0/3
//     ont add 0 1 sn-auth "48575443XXXXXXXX" omci ont-lineprofile-id 1 ont-srvprofile-id 7 desc "NOME_zone_..."
//     ont port native-vlan 0 1 eth 1 vlan 1001 priority 0      (bridge)   |   ont port route 0 5 eth 1 enable (roteador)
//     service-port 3210 vlan 1001 gpon 0/3/0 ont 1 gemport 1 multi-service user-vlan 1001 tag-transform translate inbound ...
//   As linhas quebram em ~80 colunas (até no meio da descrição) e a paginação deixa recuo: juntarLinhas() remonta.
//   Perfis de serviço com o nome do modelo da ONU (EG8145V5, HG8310M...): o modelo do autofind escolhe o perfil.
//   "display ont autofind all" sem ONUs: "Failure: The automatically found ONTs do not exist" (o formato com ONUs
//   — blocos "Number / F/S/P / Ont SN / Ont EquipmentID" — é o da documentação; ainda sem ONU pendente na OLT real).
// A ONU nova COPIA a configuração de uma ONU já registrada do mesmo perfil (de preferência na mesma PON), trocando
// porta, ID (a OLT escolhe), serial, descrição e a VLAN. Linhas com dados do cliente (PPPoE, IP, senha) nunca são copiadas.
// Toda ação mostra os comandos antes (plano) e guarda a configuração antiga em data/onu-backups.json antes de apagar.
const fs = require("fs");
const path = require("path");
const { USERS_FILE } = require("./env");
const olts = require("./olts");
const oltcoleta = require("./oltcoleta");
const { rodar, erroDe, lerVlanAll } = require("./oltdetalhe");

const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
const BK_FILE = path.join(path.dirname(USERS_FILE), "onu-backups.json");

function oltDe(id) {
  const o = olts.listar().find((x) => x.id === id);
  if (!o) throw bad("OLT não encontrada.", 404);
  return o;
}
// Autorizar e Mover: só Huawei. Resync: Huawei, V-SOL (EPON) e ZTE C610.
const suportada = (o) => olts.ehHuawei(o.tipo);
const RESYNC_TIPOS = new Set(["vsol", "zte"]);
const exigirHuawei = (o) => { if (!suportada(o)) throw bad(`Autorizar/Mover ONU ainda não é feito para ${o.tipoNome} (só Huawei).`); };

// ---------- Serial ----------
// "48575443AABBCCDD" <-> "HWTCAABBCCDD"
function snDeHex(hex) {
  const h = String(hex || "").toUpperCase();
  if (!/^[0-9A-F]{16}$/.test(h)) return h;
  const v = Buffer.from(h.slice(0, 8), "hex").toString("latin1");
  return /^[A-Z0-9]{4}$/.test(v) ? v + h.slice(8) : h;
}
function snParaHex(sn) {
  const s = String(sn || "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  if (/^[0-9A-F]{16}$/.test(s)) return s;
  if (/^[A-Z0-9]{4}[0-9A-F]{8}$/.test(s)) return Buffer.from(s.slice(0, 4), "latin1").toString("hex").toUpperCase() + s.slice(4);
  return null;
}

// ---------- Leitores ----------
function lerAutofind(txt) {
  const out = [];
  for (const bloco of String(txt || "").split(/^\s*Number\s*:/im).slice(1)) {
    const campo = (nome) => { const m = bloco.match(new RegExp(`^\\s*${nome}\\s*:[ \\t]*(.*?)\\s*$`, "im")); return m ? m[1] : ""; };
    const fsp = campo("F/S/P").replace(/\s/g, ""), snTxt = campo("Ont SN");
    if (!/^\d+\/\d+\/\d+$/.test(fsp) || !snTxt) continue;
    const hex = (snTxt.match(/^([0-9A-F]{16})\b/i) || [])[1];
    const par = snTxt.match(/\(([A-Z0-9]{4})-?([0-9A-F]{8})\)/i);
    const sn = par ? (par[1] + par[2]).toUpperCase() : hex ? snDeHex(hex) : snTxt.split(/\s/)[0].toUpperCase();
    out.push({ fsp, sn, snHex: hex ? hex.toUpperCase() : snParaHex(sn), modelo: campo("Ont EquipmentID"),
      versao: campo("Ont SoftwareVersion") || campo("Ont Version"), fabricante: campo("VendorID"), quando: campo("Ont autofind time") });
  }
  return out;
}

// Junta as linhas quebradas da configuração (largura do terminal) e tira o recuo deixado pela paginação.
// Linha nova = começa com um comando de configuração; o resto é continuação da anterior (a quebra mantém o espaço no fim).
const NOVA_LINHA = /^(ont |service-port |interface |port |#|return\b|\[|<|monitor |quit\b|undo |vlan |display |Command:|MA\d|Failure|%)/;
function juntarLinhas(txt) {
  const out = [];
  for (const bruta of String(txt || "").replace(/\r/g, "").split("\n")) {
    const l = bruta.replace(/^\s+/, "");
    if (!l.trim()) continue;
    if (!out.length || NOVA_LINHA.test(l)) out.push(l); else out[out.length - 1] += l;
  }
  return out.map((x) => x.replace(/\s+$/, ""));
}

// Configuração das ONTs: [{fsp, id, add, sn, linha, servico, desc, ontCmds[], servicePorts[{index, vlan, raw}]}]
function lerConfig(txt) {
  const onts = new Map();
  let fsAtual = null;
  for (const l of juntarLinhas(txt)) {
    let m;
    if ((m = l.match(/^interface gpon (\d+\/\d+)$/))) { fsAtual = m[1]; continue; }
    if (/^(#|\[|<)/.test(l)) continue;
    if ((m = l.match(/^ont add (\d+) (\d+) (.*)$/)) && fsAtual) {
      const r = m[3];
      onts.set(`${fsAtual}/${m[1]}:${m[2]}`, {
        fsp: `${fsAtual}/${m[1]}`, id: Number(m[2]), add: l, ontCmds: [], servicePorts: [],
        sn: snDeHex((r.match(/sn-auth "?([0-9A-F]{16})"?/i) || [])[1] || ""),
        linha: Number((r.match(/ont-lineprofile-id (\d+)/) || [])[1] ?? NaN),
        servico: Number((r.match(/ont-srvprofile-id (\d+)/) || [])[1] ?? NaN),
        desc: (r.match(/desc "(.*)"\s*$/) || [])[1] || "",
      });
      continue;
    }
    if ((m = l.match(/^ont (?:[a-z][\w-]* )+(\d+) (\d+)(?: |$)/)) && fsAtual) {
      const x = onts.get(`${fsAtual}/${m[1]}:${m[2]}`);
      if (x) x.ontCmds.push(l);
      continue;
    }
    if ((m = l.match(/^service-port (\d+) vlan (\d+) gpon (\d+\/\d+\/\d+) ont (\d+) /))) {
      const x = onts.get(`${m[3]}:${m[4]}`);
      if (x) x.servicePorts.push({ index: Number(m[1]), vlan: Number(m[2]), raw: l });
    }
  }
  return [...onts.values()];
}
function lerPerfis(txt) {
  const out = [];
  for (const l of String(txt || "").split("\n")) {
    const m = l.match(/^\s*(\d+)\s+(\S+)\s+(\d+)\s*$/);
    if (m) out.push({ id: Number(m[1]), nome: m[2], uso: Number(m[3]) });
  }
  return out;
}
const runState = (txt) => ((String(txt).match(/Run state\s*:\s*(\S+)/i) || [])[1] || "").toLowerCase();

// Dados do cliente que não podem ir para outra ONU nem aparecer na tela/log
const PRIVADO = /\b(ipconfig|internet-config|wan-config|policy-route-config)\b|password|username|user-account/i;

// ---------- V-SOL EPON ("show running-config"; conferido na OLT Porto da Globaltech em 02/12/2026) ----------
//   interface epon 0/1
//     confirm onu mac aa:bb:cc:dd:ee:ff onuid 1 auth-mode mac      (vínculo MAC -> ID, num bloco "interface epon" próprio)
//     onu 1 ctc eth 1 vlan pvid 401 pri 1 | onu 1 description NOME | onu 4 profile srv id 401
//   A lista "onu mac-auth add MAC" (MACs liberados) não é mexida. O "--More--" deixa espaços no começo da linha.
//   Remover: "no onu auth onuid N" no modo da PON ("no onu N" sozinho = "Command incomplete"). Conferido na Porto em
//   02/12/2026: a ONU cai na hora e fica RECUSADA ("Rejected by White-list authentication") até o "confirm onu mac ...
//   onuid N"; depois registra em ~10 s e aceita os "onu N ctc ...". Sem pedido de confirmação.
//   ATENÇÃO ao consultar a ajuda da CLI: "comando ?" seguido de Enter EXECUTA o comando quando ele já está completo.
function lerConfigVsol(txt) {
  const onts = new Map();
  let pon = null;
  const onu = (id) => {
    const k = `${pon}:${id}`;
    if (!onts.has(k)) onts.set(k, { fsp: pon, id, sn: "", desc: "", confirm: null, linhas: [] });
    return onts.get(k);
  };
  for (const bruta of String(txt || "").replace(/\x08/g, "").replace(/\r/g, "").split("\n")) {
    const l = bruta.trim();
    let m;
    if ((m = l.match(/^interface epon (\d+\/\d+)$/))) { pon = m[1]; continue; }
    if (/^(interface |exit$|!)/.test(l)) { pon = null; continue; }
    if (!pon) continue;
    if ((m = l.match(/^confirm onu (mac|loid) (\S+) onuid (\d+)\b/))) {
      const x = onu(Number(m[3])); x.confirm = l; x.sn = m[1] === "mac" ? m[2].toLowerCase() : m[2];
    } else if ((m = l.match(/^onu (\d+) (.+)$/))) {
      const x = onu(Number(m[1])); x.linhas.push(l);
      const d = m[2].match(/^description (.*)$/); if (d) x.desc = d[1];
    }
  }
  return [...onts.values()].filter((x) => x.confirm)
    .map((x) => ({ ...x, config: [`interface epon ${x.fsp}`, x.confirm, ...x.linhas], privado: x.linhas.some((c) => PRIVADO.test(c)) }));
}
const ESPERAR_ONLINE = "(espera a ONU voltar online, até 2 min)";
const CONFERIR_VSOL = "(confere no running-config e reenvia o que faltar)";
// A configuração "onu N ctc ..." vai para a ONU pelo OAM: só depois que ela registrar de novo. No 1º teste real
// (Porto 0/1:19, 02/12/2026) as linhas enviadas logo que a ONU apareceu "online" foram aceitas sem erro mas NÃO
// ficaram gravadas (a ONU voltou na VLAN 1); reenviadas depois, "Msg:Config set ok!". Por isso: espera online +
// "Finish" (troca OAM concluída) e, antes do write, confere no running-config e reenvia o que faltar.
const cmdsResyncVsol = (t) => ["configure terminal", `interface epon ${t.fsp}`, `no onu auth onuid ${t.id}`, t.confirm, ESPERAR_ONLINE, ...t.linhas, "exit", "exit", CONFERIR_VSOL, "write"];

// ---------- ZTE C610 ("show running-config"; conferido na OLT Joao de Barro da Globaltech em 02/12/2026) ----------
//   interface gpon_olt-1/3/1 / onu 1 type ALL sn TPLGXXXXXXXX                     (seção xpon)
//   interface gpon_onu-1/3/1:1 / name, description, tcont 1 profile 1G, gemport 1 tcont 1
//   pon-onu-mng gpon_onu-1/3/1:1 / service internet gemport 1 vlan 401, vlan port eth_0/1 mode tag vlan 401
//   interface vport-1/3/1.1:1 / service-port 1 user-vlan 401 vlan 401           (seção MSAN)
//   Blocos terminam em "$". Linhas quebram em 80 colunas (continuação sem recuo); o "--More--" deixa 10 espaços.
//   Remover: "no onu N" no modo gpon_olt (apaga junto gpon_onu, pon-onu-mng e vport).
function linhasZte(txt) {
  const out = [];
  let ant = 0;
  for (let l of String(txt || "").replace(/\x08/g, "").replace(/\r/g, "").split("\n")) {
    if (/^ {10}/.test(l)) l = l.slice(10);
    if (ant >= 80 && out.length) out[out.length - 1] += l; else out.push(l);
    ant = l.length;
  }
  return out.map((x) => x.trim()).filter(Boolean);
}
function lerConfigZte(txt) {
  const onts = new Map();
  let bloco = null;
  const onu = (pon, id) => {
    const k = `${pon}:${id}`;
    if (!onts.has(k)) onts.set(k, { fsp: pon, id, sn: "", desc: "", nome: "", add: null, onuIf: [], mng: [], vports: new Map() });
    return onts.get(k);
  };
  for (const l of linhasZte(txt)) {
    let m;
    if ((m = l.match(/^interface gpon_olt-(\d+\/\d+\/\d+)$/))) { bloco = { tipo: "olt", pon: m[1] }; continue; }
    if ((m = l.match(/^interface gpon_onu-(\d+\/\d+\/\d+):(\d+)$/))) { bloco = { tipo: "if", x: onu(m[1], Number(m[2])) }; continue; }
    if ((m = l.match(/^pon-onu-mng gpon_onu-(\d+\/\d+\/\d+):(\d+)$/))) { bloco = { tipo: "mng", x: onu(m[1], Number(m[2])) }; continue; }
    if ((m = l.match(/^interface (vport-(\d+\/\d+\/\d+)\.(\d+):\d+)$/))) {
      const x = onu(m[2], Number(m[3]));
      if (!x.vports.has(m[1])) x.vports.set(m[1], []);
      bloco = { tipo: "vport", lista: x.vports.get(m[1]) };
      continue;
    }
    if (l === "$" || /^(!|interface |pon-onu-mng )/.test(l)) { bloco = null; continue; }
    if (!bloco) continue;
    if (bloco.tipo === "olt") {
      if ((m = l.match(/^onu (\d+) type (\S+) sn (\S+)/))) { const x = onu(bloco.pon, Number(m[1])); x.add = l; x.sn = m[3].toUpperCase(); x.modelo = m[2]; }
    } else if (bloco.tipo === "if") {
      bloco.x.onuIf.push(l);
      if ((m = l.match(/^description (.*)$/))) bloco.x.desc = m[1];
      else if ((m = l.match(/^name (.*)$/))) bloco.x.nome = m[1];
    } else if (bloco.tipo === "mng") bloco.x.mng.push(l);
    else bloco.lista.push(l);
  }
  return [...onts.values()].filter((x) => x.add).map((x) => {
    const vports = [...x.vports].filter(([, l]) => l.length).map(([nome, linhas]) => ({ nome, linhas }));
    const todas = [...x.onuIf, ...x.mng, ...vports.flatMap((v) => v.linhas)];
    return { fsp: x.fsp, id: x.id, sn: x.sn, modelo: x.modelo, desc: x.desc || x.nome, add: x.add, onuIf: x.onuIf, mng: x.mng, vports,
      servicePorts: vports.flatMap((v) => v.linhas.filter((l) => /^service-port /.test(l))),
      privado: todas.some((c) => PRIVADO.test(c)),
      config: [`interface gpon_olt-${x.fsp}`, x.add, `interface gpon_onu-${x.fsp}:${x.id}`, ...x.onuIf, `pon-onu-mng gpon_onu-${x.fsp}:${x.id}`, ...x.mng,
        ...vports.flatMap((v) => [`interface ${v.nome}`, ...v.linhas])] };
  });
}
// Mesma ordem do running-config: cadastro, interface da ONU (tcont/gemport), pon-onu-mng e por fim os vport (service-port)
const cmdsResyncZte = (t) => ["configure terminal", `interface gpon_olt-${t.fsp}`, `no onu ${t.id}`, t.add, "exit",
  ...(t.onuIf.length ? [`interface gpon_onu-${t.fsp}:${t.id}`, ...t.onuIf, "exit"] : []),
  ...(t.mng.length ? [`pon-onu-mng gpon_onu-${t.fsp}:${t.id}`, ...t.mng, "exit"] : []),
  ...t.vports.flatMap((v) => [`interface ${v.nome}`, ...v.linhas, "exit"]),
  "end", "write"];
// A senha é o último parâmetro da linha e pode ter aspas e espaços dentro: mascara até o fim da linha
const mascarar = (t) => String(t || "").replace(/(\b(?:password|cipher)\s+)[^\n]*/gi, "$1******");

// ---------- Cache ----------
const cache = new Map();
async function guardado(chave, ms, forcar, fn) {
  const c = cache.get(chave);
  if (!forcar && c && Date.now() - c.em < ms) return c.v;
  const v = await fn();
  cache.set(chave, { em: Date.now(), v });
  return v;
}
const esquecer = (id) => { for (const k of cache.keys()) if (k.startsWith(id + ":")) cache.delete(k); };

// Estado da OLT para autorizar: autofind, configuração das ONTs, perfis e VLANs (uma sessão Telnet, ~6 s)
async function lerEstado(o, forcar) {
  if (RESYNC_TIPOS.has(o.tipo)) return guardado(`${o.id}:estado`, 120000, forcar, () => olts.sessaoCli(o.id, async (s) => {
    const t = await rodar(s, "show running-config", { ms: 240000 });
    const onts = o.tipo === "vsol" ? lerConfigVsol(t) : lerConfigZte(t);
    if (!onts.length) throw bad(`Nenhuma ONU reconhecida no "show running-config" da OLT ${o.descricao}${erroDe(t) ? ": " + erroDe(t) : ""}.`);
    return { em: new Date().toISOString(), onts, autofind: [], linhas: [], servicos: [], vlans: [] };
  }));
  if (!suportada(o)) throw bad(`Registrar ONU ainda não é feito para ${o.tipoNome} (Resync: Huawei, V-SOL e ZTE C610).`);
  return guardado(`${o.id}:estado`, 120000, forcar, () => olts.sessaoCli(o.id, async (s) => {
    const af = await rodar(s, "display ont autofind all", { ms: 60000 });
    const gp = await rodar(s, "display current-configuration section gpon", { ms: 240000 });
    const bb = await rodar(s, "display current-configuration section bbs-config", { ms: 240000 });
    const lp = await rodar(s, "display ont-lineprofile gpon all", { ms: 60000 });
    const sp = await rodar(s, "display ont-srvprofile gpon all", { ms: 60000 });
    const va = await rodar(s, "display vlan all", { ms: 90000 });
    const onts = lerConfig(gp + "\n" + bb);
    if (!onts.length && erroDe(gp)) throw bad(`A OLT não aceitou "display current-configuration section gpon": ${erroDe(gp)}`);
    return { em: new Date().toISOString(), autofind: lerAutofind(af), onts, linhas: lerPerfis(lp), servicos: lerPerfis(sp), vlans: lerVlanAll(va) };
  }));
}

// ---------- Lista de não autorizadas (todas as OLTs ativas) ----------
function registradasPorSn() {
  const m = new Map();
  for (const [key, x] of oltcoleta.todasOnus()) if (x.sn) m.set(String(x.sn).toUpperCase(), { key, ...x });
  return m;
}
async function naoAutorizadas(forcar = false) {
  const reg = registradasPorSn();
  const nomes = Object.fromEntries(olts.listar().map((o) => [o.id, o.descricao]));
  const lista = olts.listar().filter((o) => o.ativo);
  const res = await Promise.all(lista.map(async (o) => {
    const base = { olt: o.id, oltNome: o.descricao, tipoNome: o.tipoNome, suportado: suportada(o) };
    if (!base.suportado) return base;
    try {
      const r = await guardado(`${o.id}:autofind`, 60000, forcar, () => olts.sessaoCli(o.id, async (s) =>
        ({ em: new Date().toISOString(), onus: lerAutofind(await rodar(s, "display ont autofind all", { ms: 60000 })) })));
      return { ...base, em: r.em, onus: r.onus.map((x) => {
        const j = reg.get(x.sn);
        // Mesmo serial já registrado (noutra OLT ou noutra PON): a ação é "Mover"
        return { ...x, registrada: j ? { olt: j.olt, oltNome: nomes[j.olt] || j.oltNome, index: j.index, online: j.online, descricao: j.descricao || "", tipo: j.oltTipo } : null };
      }) };
    } catch (e) { return { ...base, erro: e.message }; }
  }));
  return { olts: res };
}

// ---------- Montagem dos comandos ----------
const limparDesc = (d, o) => String(d || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/["?\\]/g, "")
  .trim().replace(/\s+/g, "_").slice(0, o.tipo === "huawei_ma5608t" ? 64 : 120);
const normModelo = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
function servicoDoModelo(est, modelo) {
  const m = normModelo(modelo);
  if (!m) return null;
  const s = est.servicos.filter((x) => x.id !== 0);
  return s.find((x) => normModelo(x.nome) === m) || s.find((x) => normModelo(x.nome).startsWith(m) || m.startsWith(normModelo(x.nome)) && normModelo(x.nome).length >= 4) || null;
}
// ONU modelo: do mesmo perfil de serviço, com a configuração MAIS COMUM entre elas (na OLT real, ONUs do mesmo perfil
// tinham formas diferentes, ex.: roteador com e sem "ont port route"); depois mesma PON > mesma placa. Precisa ter
// service-port; nunca o próprio serial nem ONU com PPPoE/IP feito pela OLT.
const forma = (x) => [...x.ontCmds.map((c) => c.replace(/^(ont (?:[a-z][\w-]* )+)\d+ \d+/, "$1P ID")),
  ...x.servicePorts.map((sp) => sp.raw.replace(/^service-port \d+ /, "").replace(/gpon \S+ ont \d+/, "gpon F ont ID"))]
  .join("|").replace(/\b(user-vlan|vlan) \d+/g, "$1 V");
function escolherModelo(est, fsp, servico, snExcluir) {
  const [f, sl] = fsp.split("/");
  const ok = est.onts.filter((x) => x.servicePorts.length && x.sn !== snExcluir && !x.ontCmds.some((c) => PRIVADO.test(c)));
  const mesmos = ok.filter((x) => x.servico === servico);
  const pool = mesmos.length ? mesmos : ok;
  const freq = {};
  for (const x of pool) { const k = forma(x); freq[k] = (freq[k] || 0) + 1; }
  const nota = (x) => (x.fsp === fsp ? 2 : x.fsp.startsWith(`${f}/${sl}/`) ? 1 : 0);
  return [...pool].sort((a, b) => freq[forma(b)] - freq[forma(a)] || nota(b) - nota(a) || a.id - b.id)[0] || null;
}
// VLAN sugerida: a mais usada nas ONUs da mesma PON (na Superi cada PON tem a sua); PON vazia: a da ONU modelo
function vlanSugerida(est, fsp, modelo) {
  const cont = {};
  for (const x of est.onts) if (x.fsp === fsp) for (const sp of x.servicePorts) cont[sp.vlan] = (cont[sp.vlan] || 0) + 1;
  const top = Object.entries(cont).sort((a, b) => b[1] - a[1])[0];
  if (top) return { vlan: Number(top[0]), motivo: "a mais usada nesta PON" };
  return modelo && modelo.servicePorts[0] ? { vlan: modelo.servicePorts[0].vlan, motivo: `a da ONU modelo ${modelo.fsp}:${modelo.id}; PON sem ONUs` } : { vlan: null, motivo: "" };
}

// Comandos para autorizar o serial snHex na porta fsp copiando a ONU modelo. "{ID}" = ID que a OLT devolver no "ont add".
function cmdsAutorizar(o, est, p) {
  const [f, sl, pt] = p.fsp.split("/");
  const t = p.modelo;
  const vAnt = t.servicePorts[0] ? t.servicePorts[0].vlan : null;
  const troca = (l) => (vAnt != null && p.vlan != null ? l.replace(new RegExp(`\\b(user-vlan|vlan) ${vAnt}\\b`, "g"), `$1 ${p.vlan}`) : l);
  const ont = t.ontCmds.filter((c) => !PRIVADO.test(c))
    .map((c) => troca(c.replace(/^(ont (?:[a-z][\w-]* )+)\d+ \d+/, `$1${pt} {ID}`)));
  const sps = t.servicePorts.map((sp) => troca(sp.raw.replace(/^service-port \d+ /, "service-port ").replace(/gpon \d+\/\d+\/\d+ ont \d+/, `gpon ${p.fsp} ont {ID}`)));
  return ["config", `interface gpon ${f}/${sl}`,
    `ont add ${pt} sn-auth "${p.snHex}" omci ont-lineprofile-id ${p.linha} ont-srvprofile-id ${p.servico} desc "${p.descricao}"`,
    ...ont, "quit", ...sps, "quit", "save"];
}
function cmdsRemover(t) {
  const [f, sl, pt] = t.fsp.split("/");
  return ["config", ...t.servicePorts.map((sp) => `undo service-port ${sp.index}`), `interface gpon ${f}/${sl}`, `ont delete ${pt} ${t.id}`, "quit", "quit", "save"];
}
function cmdsResync(t) {
  const [f, sl, pt] = t.fsp.split("/");
  return ["config", ...t.servicePorts.map((sp) => `undo service-port ${sp.index}`), `interface gpon ${f}/${sl}`, `ont delete ${pt} ${t.id}`,
    t.add, ...t.ontCmds, "quit", ...t.servicePorts.map((sp) => sp.raw), "quit", "save"];
}

// Opções do diálogo Autorizar/Mover: VLANs, perfis e sugestões (modelo, VLAN, perfis, descrição)
async function opcoes(oltId, fsp, sn, forcar) {
  const o = oltDe(oltId);
  exigirHuawei(o);
  const est = await lerEstado(o, forcar);
  const onu = est.autofind.find((x) => x.fsp === fsp && x.sn === String(sn || "").toUpperCase());
  if (!onu) throw bad(`A ONU ${sn} não está mais entre as não autorizadas da porta ${fsp} (já autorizada ou desligada).`);
  const sv = servicoDoModelo(est, onu.modelo);
  const modelo = escolherModelo(est, fsp, sv ? sv.id : NaN, onu.sn);
  return {
    onu, estadoEm: est.em,
    vlans: est.vlans.map((v) => ({ vlan: v.vlan, tipo: v.tipo, servicePorts: v.servicePorts })),
    linhas: est.linhas, servicos: est.servicos,
    sugestao: {
      servico: sv ? sv.id : modelo ? modelo.servico : null, servicoPeloModelo: !!sv,
      linha: modelo ? modelo.linha : (est.linhas.slice().sort((a, b) => b.uso - a.uso)[0] || {}).id ?? null,
      ...(({ vlan, motivo }) => ({ vlan, vlanMotivo: motivo }))(vlanSugerida(est, fsp, modelo)),
    },
  };
}

// ---------- Plano (comandos que serão enviados) ----------
function validarPedido(d) {
  const p = { acao: String(d.acao || ""), olt: String(d.olt || ""), fsp: String(d.fsp || ""), sn: String(d.sn || "").toUpperCase() };
  if (!["autorizar", "mover", "resync"].includes(p.acao)) throw bad("Ação inválida.");
  // V-SOL EPON: "0/1" (sem placa); Huawei e ZTE: F/S/P
  if (!/^\d+\/\d+(\/\d+)?$/.test(p.fsp)) throw bad("Porta PON inválida.");
  if (p.acao !== "resync") {
    for (const k of ["vlan", "linha", "servico"]) {
      const n = Number(d[k]);
      if (!Number.isInteger(n) || n < 0 || n > 4095) throw bad(`Escolha ${k === "vlan" ? "a VLAN" : k === "linha" ? "o perfil de linha" : "o perfil de serviço"}.`);
      p[k] = n;
    }
    if (p.vlan < 1 || p.vlan > 4093) throw bad("VLAN deve ser de 1 a 4093.");
    p.descricao = String(d.descricao || "");
  } else p.id = Number(d.id);
  return p;
}

async function plano(d, forcar = false) {
  const p = validarPedido(d);
  const o = oltDe(p.olt);
  const est = await lerEstado(o, forcar);
  const etapas = [], avisos = [];
  if (p.acao === "resync") {
    const t = est.onts.find((x) => x.fsp === p.fsp && x.id === p.id);
    if (!t) throw bad(`ONU ${p.fsp}:${p.id} não encontrada na configuração da OLT ${o.descricao}.`);
    if (RESYNC_TIPOS.has(o.tipo)) {
      // Senha do ACS (tr069-mgmt), PPPoE etc. aparecem cifradas: reenviar a linha gravaria a senha errada
      if (t.privado) throw bad("Esta ONU tem usuário/senha gravados pela OLT (PPPoE, ACS/TR-069...). O Resync não é feito pelo portal: a senha aparece cifrada na OLT e seria regravada errada.");
      if (o.tipo === "zte" && !t.servicePorts.length) avisos.push("Esta ONU não tem service-port: só o cadastro dela será refeito.");
      if (o.tipo === "vsol") avisos.push("V-SOL: depois do \"confirm onu\" o portal espera a ONU registrar de novo (até 2 min) para reenviar a configuração dela.");
      etapas.push({ olt: o.id, oltNome: o.descricao, marca: o.tipo, titulo: `Resync da ONU ${p.fsp}:${p.id} (${t.sn || "sem serial"})`,
        comandos: o.tipo === "vsol" ? cmdsResyncVsol(t) : cmdsResyncZte(t), backup: t, esperar: o.tipo === "vsol" ? { fsp: t.fsp, id: t.id, linhas: t.linhas } : null });
      return { acao: p.acao, etapas, avisos, onu: { fsp: t.fsp, id: t.id, sn: t.sn, desc: t.desc } };
    }
    if (!t.servicePorts.length) avisos.push("Esta ONU não tem service-port: só o cadastro dela será refeito.");
    // A OLT mostra a senha do PPPoE cifrada: reenviar a linha trocaria a senha do cliente pelo texto cifrado
    if (t.ontCmds.some((c) => PRIVADO.test(c))) throw bad("Esta ONU tem PPPoE/IP configurado pela própria OLT (ont ipconfig/wan-config). O Resync não é feito pelo portal: a senha aparece cifrada na OLT e seria regravada errada.");
    etapas.push({ olt: o.id, oltNome: o.descricao, titulo: `Resync da ONU ${p.fsp}:${p.id} (${snDeHex(t.sn) || "sem serial"})`, comandos: cmdsResync(t), backup: t });
    return { acao: p.acao, etapas, avisos, onu: { fsp: t.fsp, id: t.id, sn: t.sn, desc: t.desc } };
  }
  exigirHuawei(o);
  const onu = est.autofind.find((x) => x.fsp === p.fsp && x.sn === p.sn);
  if (!onu) throw bad(`A ONU ${p.sn} não está mais entre as não autorizadas da porta ${p.fsp} da OLT ${o.descricao}.`);
  if (!onu.snHex) throw bad(`Serial ${p.sn} em formato desconhecido.`);
  if (!est.linhas.some((x) => x.id === p.linha)) throw bad(`Perfil de linha ${p.linha} não existe na OLT.`);
  if (!est.servicos.some((x) => x.id === p.servico)) throw bad(`Perfil de serviço ${p.servico} não existe na OLT.`);
  if (!est.vlans.some((x) => x.vlan === p.vlan)) throw bad(`A VLAN ${p.vlan} não existe na OLT ${o.descricao}.`);
  const modelo = escolherModelo(est, p.fsp, p.servico, onu.sn);
  if (!modelo) throw bad("Nenhuma ONU registrada nesta OLT para servir de modelo (é preciso ao menos uma com service-port).");
  if (modelo.servico !== p.servico) avisos.push(`Nenhuma ONU registrada com o perfil de serviço ${p.servico}: a configuração vem de uma ONU com o perfil ${modelo.servico}. Confira os comandos.`);

  // Mover: o mesmo serial já está registrado (outra OLT ou outra PON) -> apaga lá antes, se estiver offline
  let origem = null;
  const jaReg = registradasPorSn().get(onu.sn);
  if (p.acao === "autorizar" && jaReg) throw bad(`O serial ${onu.sn} já está registrado na OLT ${oltDe(jaReg.olt).descricao} (${jaReg.index}): use Mover.`);
  if (p.acao === "mover") {
    const reg = jaReg;
    if (!reg) throw bad(`O serial ${onu.sn} não está registrado em outra OLT: use Autorizar.`);
    const oa = oltDe(reg.olt);
    exigirHuawei(oa);
    const estA = oa.id === o.id ? est : await lerEstado(oa, forcar);
    const t = estA.onts.find((x) => x.sn === onu.sn);
    if (!t) throw bad(`O serial ${onu.sn} não foi achado na configuração da OLT ${oa.descricao} (talvez já removido): use Autorizar.`);
    if (reg.online) avisos.push(`Na última leitura a ONU estava ONLINE na OLT ${oa.descricao}: a remoção só acontece se ela estiver offline na hora.`);
    origem = { olt: oa.id, oltNome: oa.descricao, fsp: t.fsp, id: t.id, desc: t.desc };
    if (!p.descricao) p.descricao = t.desc;
    etapas.push({ olt: oa.id, oltNome: oa.descricao, titulo: `Remover da OLT ${oa.descricao} (${t.fsp}:${t.id})`, comandos: cmdsRemover(t), backup: t, conferirOffline: { fsp: t.fsp, id: t.id } });
  }
  const descricao = limparDesc(p.descricao || onu.sn, o);
  etapas.push({ olt: o.id, oltNome: o.descricao, titulo: `Autorizar ${onu.sn} na OLT ${o.descricao} (${p.fsp}), VLAN ${p.vlan}`,
    comandos: cmdsAutorizar(o, est, { ...p, snHex: onu.snHex, descricao, modelo }), conferirAutofind: { fsp: p.fsp, sn: onu.sn } });
  return { acao: p.acao, etapas, avisos, onu, origem,
    modelo: { fsp: modelo.fsp, id: modelo.id, desc: modelo.desc, servico: modelo.servico } };
}
// Versão para a tela: comandos mascarados, sem a configuração guardada
const planoPublico = (r) => ({ ...r, etapas: r.etapas.map(({ backup, ...e }) => ({ ...e, comandos: e.comandos.map(mascarar) })) });

// ---------- Execução ----------
function guardarBackup(reg) {
  let l = [];
  try { l = JSON.parse(fs.readFileSync(BK_FILE, "utf8")); } catch {}
  l.unshift(reg);
  fs.writeFileSync(BK_FILE + ".tmp", JSON.stringify(l.slice(0, 1000), null, 1), { mode: 0o600 });
  fs.renameSync(BK_FILE + ".tmp", BK_FILE);
}

async function rodarEtapa(e, usuario) {
  const passos = [];
  let id = null;
  const r = await olts.sessaoCli(e.olt, async (s) => {
    const cmd = async (c, opt) => {
      const t = await rodar(s, c.replace("{ID}", id), { ms: 60000, ...opt });
      const erro = erroDe(t);
      passos.push({ comando: mascarar(c.replace("{ID}", id ?? "{ID}")), saida: mascarar(t.trim()).slice(0, 800), erro });
      return { t, erro };
    };
    const sair = async () => {
      if (e.marca) { await rodar(s, "end").catch(() => {}); return; } // V-SOL / ZTE
      await rodar(s, "quit").catch(() => {}); await rodar(s, "quit").catch(() => {});
    };
    // Conferências na hora, antes de mexer
    if (e.conferirOffline) {
      const [f, sl, pt] = e.conferirOffline.fsp.split("/");
      await cmd("config"); await cmd(`interface gpon ${f}/${sl}`);
      const { t } = await cmd(`display ont info ${pt} ${e.conferirOffline.id}`);
      await sair();
      const st = runState(t);
      if (st !== "offline") return { ok: false, motivo: `A ONU está ${st || "em estado desconhecido"} na OLT ${e.oltNome}: só é removida offline.` };
    }
    if (e.conferirAutofind) {
      const { t } = await cmd("display ont autofind all");
      if (!lerAutofind(t).some((x) => x.fsp === e.conferirAutofind.fsp && x.sn === e.conferirAutofind.sn)) return { ok: false, motivo: `A ONU ${e.conferirAutofind.sn} não está mais pendente na porta ${e.conferirAutofind.fsp}.` };
    }
    for (const c of e.comandos) {
      if (c === ESPERAR_ONLINE) {
        // V-SOL: "show onu auth-info" no modo da PON -> "EPON0/1:19  8  online  c0:7e:..  752  N/A  1GE  N:N:Auth  Finish  MAC"
        const re = new RegExp(`^\\s*EPON${e.esperar.fsp.replace("/", "\\/")}:${e.esperar.id}\\s.*$`, "im");
        const ate = Date.now() + 120000, t0 = Date.now();
        let linha = "";
        while (Date.now() < ate) {
          await espera(5000);
          linha = ((await rodar(s, "show onu auth-info", { ms: 30000 })).match(re) || [])[0] || "";
          if (/\bonline\b/i.test(linha) && /\bFinish\b/i.test(linha)) break;
        }
        await espera(5000);
        const st = /\bonline\b/i.test(linha) ? (/\bFinish\b/i.test(linha) ? "online" : "online (troca OAM não concluída)") : "não voltou";
        passos.push({ comando: c, saida: `ONU ${st} depois de ${Math.round((Date.now() - t0) / 1000)} s`, erro: null });
        continue;
      }
      if (c === CONFERIR_VSOL) {
        // Já no modo enable (depois dos dois "exit"): lê o running-config; o que faltar é reenviado (até 3 vezes, 10 s entre elas)
        const { fsp, id, linhas } = e.esperar;
        let faltam = linhas;
        for (let i = 0; i < 4; i++) {
          const x = lerConfigVsol(await rodar(s, "show running-config", { ms: 120000 })).find((y) => y.fsp === fsp && y.id === id);
          const tem = new Set(x ? x.linhas : []);
          faltam = x ? linhas.filter((l) => !tem.has(l)) : linhas;
          if (!faltam.length || i === 3) break;
          await espera(10000);
          await cmd("configure terminal"); await cmd(`interface epon ${fsp}`);
          for (const l of faltam) await cmd(l);
          await cmd("exit"); await cmd("exit");
        }
        passos.push({ comando: c, saida: faltam.length ? `faltando: ${faltam.join(" | ")}` : "configuração da ONU conferida", erro: faltam.length ? "configuração incompleta" : null });
        if (faltam.length) return { ok: false, motivo: `A OLT não gravou ${faltam.length} linha(s) da ONU (sem "write"): ${faltam.join(" | ")}` };
        continue;
      }
      // "{ID}" só existe depois do "ont add" sem ID: a OLT responde "PortID :0, ONTID :12"
      if (c.includes("{ID}") && id == null) return { ok: false, motivo: "A OLT não informou o ID da ONU depois do ont add." };
      const { t, erro } = await cmd(c, /^(ont delete|save|no onu|write)\b/.test(c) ? { sim: true, ms: 180000 } : {});
      if (/^ont add /.test(c) && !/^ont add \d+ \d+ /.test(c)) { const m = t.match(/ONTID\s*:\s*(\d+)/i); if (m) id = Number(m[1]); }
      if (erro && !(c.startsWith("undo service-port") && /not exist/i.test(erro))) { await sair(); return { ok: false, motivo: `A OLT recusou "${mascarar(c.replace("{ID}", id ?? "{ID}"))}": ${erro}` }; }
    }
    return { ok: true };
  });
  return { ...r, passos, id };
}

async function executar(d, usuario) {
  // Plano refeito com a OLT lida AGORA (autofind, configuração e perfis atuais)
  const pl = await plano(d, true);
  const resultado = { acao: pl.acao, etapas: [], ok: true };
  for (const e of pl.etapas) {
    if (e.backup) guardarBackup({ em: new Date().toISOString(), usuario, acao: pl.acao, olt: e.olt, oltNome: e.oltNome, fsp: e.backup.fsp, id: e.backup.id,
      sn: e.backup.sn, config: e.backup.config || [e.backup.add, ...e.backup.ontCmds, ...e.backup.servicePorts.map((x) => x.raw)] });
    let r;
    try { r = await rodarEtapa(e, usuario); }
    catch (err) { r = { ok: false, motivo: err.message, passos: [] }; }
    resultado.etapas.push({ titulo: e.titulo, oltNome: e.oltNome, ...r });
    esquecer(e.olt);
    console.log(new Date().toISOString(), `Registrar ONU (${pl.acao}) por ${usuario}: ${e.titulo} — ${r.ok ? "ok" + (r.id != null ? `, ONT ID ${r.id}` : "") : "falhou: " + r.motivo}`);
    if (!r.ok) { resultado.ok = false; break; }
  }
  return resultado;
}

module.exports = { naoAutorizadas, opcoes, plano: async (d) => planoPublico(await plano(d)), executar,
  _teste: { lerConfigVsol, lerConfigZte, linhasZte, cmdsResyncVsol, cmdsResyncZte, lerAutofind, lerConfig, juntarLinhas, lerPerfis, snDeHex, snParaHex, cmdsAutorizar, cmdsResync, cmdsRemover, escolherModelo, servicoDoModelo, vlanSugerida, mascarar, limparDesc } };
