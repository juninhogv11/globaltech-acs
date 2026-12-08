"use strict";
// Perfis das OLTs: importados da OLT (só leitura) e guardados em data/olt-perfis.json para o Autorizar/Mover usar depois.
//   Huawei (MA5608T/MA5800): perfis de linha, de serviço e DBA ("display ont-lineprofile/ont-srvprofile gpon all",
//     "display dba-profile all" e o detalhe "... profile-id N" de cada um). Conferido na OLT-SABINOPOLIS (MA5800-X17) em 02/12/2026.
//   V-SOL 1600D: "profile srv id N" do show running-config (modify name / lan_count / ctc eth N vlan mode|default ...);
//     a ONU usa com "onu N profile srv id X". Conferido na V-SOL Porto em 02/12/2026.
//   ZTE C610: "profile tcont NOME type T ...", "onu-type NOME gpon ..." (+ "onu-type-if") e "onu profile vlan NOME ..."
//     do show running-config. Conferido na ZTE Joao de Barro em 02/12/2026.
// Senhas e usuários que aparecem nos perfis (ex.: V-SOL "modify pri username ... <senha>") são mascarados antes de gravar.
const fs = require("fs");
const path = require("path");
const { USERS_FILE } = require("./env");
const olts = require("./olts");
const { rodar, erroDe } = require("./oltdetalhe");

const FILE = path.join(path.dirname(USERS_FILE), "olt-perfis.json");
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const num = (v) => { const m = String(v ?? "").match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : null; };

function load() { try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return {}; } }
function save(db) {
  fs.writeFileSync(FILE + ".tmp", JSON.stringify(db), { mode: 0o600 });
  fs.renameSync(FILE + ".tmp", FILE);
}
function oltDe(id) {
  const o = olts.listar().find((x) => x.id === id);
  if (!o) throw bad("OLT não encontrada.", 404);
  return o;
}
const suportada = (o) => olts.ehHuawei(o.tipo) || ["vsol", "vsol_gpon", "zte", "nokia"].includes(o.tipo);

// Tudo o que vem depois de usuário/senha/chave vai embora (a senha pode ter espaços e ser o último campo)
const SEGREDO = /\b(username|user-name|password|passwd|pwd|cipher|secret|community|key|shared-key|pppoe|loid|psk)\b\s+.*$/i;
const mascarar = (l) => String(l).replace(SEGREDO, "$1 ******");
const limparTexto = (t) => String(t || "").replace(/\x08/g, "").replace(/\r/g, "").split("\n").map((l) => mascarar(l.replace(/\s+$/, ""))).join("\n").trim();

// ---------- Huawei ----------
// Lista: "ID  nome  uso" (linha e serviço)
function lerListaHw(txt) {
  const out = [];
  for (const l of String(txt || "").split("\n")) {
    // O nome pode ter espaço: ID no começo, uso no fim
    const m = l.match(/^\s*(\d+)\s+(\S.*?)\s+(\d+)\s*$/);
    if (m) out.push({ id: Number(m[1]), nome: m[2], uso: Number(m[3]) });
  }
  return out;
}
// "display dba-profile all": ID type compensation fix assure max bind
function lerDbaHw(txt) {
  const TIPOS = { 1: "fixa", 2: "garantida", 3: "garantida + máxima", 4: "máxima", 5: "fixa + garantida + máxima" };
  const out = [];
  for (const l of String(txt || "").split("\n")) {
    const m = l.match(/^\s*(\d+)\s+(\d)\s+(Yes|No)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*$/i);
    if (m) out.push({ categoria: "dba", id: Number(m[1]), nome: `DBA ${m[1]}`, uso: Number(m[7]),
      resumo: { tipo: Number(m[2]), tipoNome: TIPOS[m[2]] || `tipo ${m[2]}`, fixaKbps: Number(m[4]), garantidaKbps: Number(m[5]), maximaKbps: Number(m[6]) } });
  }
  return out;
}
// Detalhe do perfil de linha: T-CONTs (DBA), GEMs e o mapeamento de VLAN/prioridade de cada GEM
function lerLinhaHw(txt) {
  const t = String(txt || "");
  const v = (re) => { const m = t.match(re); return m ? m[1].trim() : null; };
  const tconts = [...t.matchAll(/<T-CONT\s+(\d+)>\s+DBA Profile-ID:\s*(\d+)/gi)].map((m) => ({ tcont: Number(m[1]), dba: Number(m[2]) }));
  const gems = [];
  for (const bloco of t.split(/<Gem Index\s+/i).slice(1)) {
    const g = { gem: num(bloco), servico: (bloco.match(/Serv-Type:(\w+)/i) || [])[1] || null, mapas: [] };
    let tabela = false;
    for (const l of bloco.split("\n")) {
      if (/Mapping\s+VLAN\s+Priority/i.test(l)) { tabela = true; continue; }
      const m = tabela && l.match(/^\s*(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)/);
      if (m) g.mapas.push({ indice: Number(m[1]), vlan: m[2] === "-" ? null : Number(m[2]), prioridade: m[3] === "-" ? null : Number(m[3]), porta: m[4] === "-" ? null : `${m[4]} ${m[5]}` });
    }
    gems.push(g);
  }
  return { tconts, gems, mapeamento: v(/Mapping mode\s*:\s*([^\n]+)/i), tr069: v(/TR069 management\s*:\s*(\S+)/i), fec: v(/FEC upstream switch\s*:\s*(\S+)/i) };
}
// Detalhe do perfil de serviço: portas da ONU (POTS/ETH/CATV...) e opções principais
function lerServicoHw(txt) {
  const t = String(txt || "");
  const portas = {};
  for (const m of t.matchAll(/^\s*(POTS|ETH|VDSL|TDM|MOCA|CATV)\s+(\d+|adaptive)\b/gim)) portas[m[1].toUpperCase()] = m[2] === "adaptive" ? "adaptive" : Number(m[2]);
  const v = (re) => { const m = t.match(re); return m ? m[1].trim() : null; };
  return { portas, nativeVlan: v(/Native VLAN option\s*:\s*(\S+)/i), macLearning: v(/MAC learning function switch\s*:\s*(\S+)/i), transparente: v(/ONT transparent function switch\s*:\s*(\S+)/i) };
}
async function importarHuawei(o, s) {
  await rodar(s, "config");
  const linhas = lerListaHw(await rodar(s, "display ont-lineprofile gpon all", { ms: 60000 }));
  const servicos = lerListaHw(await rodar(s, "display ont-srvprofile gpon all", { ms: 60000 }));
  const dba = lerDbaHw(await rodar(s, "display dba-profile all", { ms: 60000 }));
  if (!linhas.length && !servicos.length) throw bad("A OLT não devolveu perfis de linha nem de serviço.");
  const perfis = [...dba];
  for (const p of linhas) {
    const t = await rodar(s, `display ont-lineprofile gpon profile-id ${p.id}`, { ms: 60000 });
    perfis.push({ categoria: "linha", ...p, resumo: lerLinhaHw(t), texto: limparTexto(t) });
  }
  for (const p of servicos) {
    const t = await rodar(s, `display ont-srvprofile gpon profile-id ${p.id}`, { ms: 60000 });
    perfis.push({ categoria: "servico", ...p, resumo: lerServicoHw(t), texto: limparTexto(t) });
  }
  await rodar(s, "quit");
  return perfis;
}

// ---------- V-SOL ----------
// "profile srv add N" / "profile srv id N" + "modify ..." até "exit"/"!"; o "--More--" deixa espaços/\b no começo
function lerPerfisVsol(txt) {
  const perfis = new Map(), uso = {};
  let cur = null;
  for (const bruta of String(txt || "").replace(/\x08/g, "").replace(/\r/g, "").split("\n")) {
    const l = bruta.trim();
    let m;
    if ((m = l.match(/^onu \d+ profile (\w+) id (\d+)$/))) { const k = `${m[1]}:${m[2]}`; uso[k] = (uso[k] || 0) + 1; continue; }
    if ((m = l.match(/^profile (\w+) add (\d+)$/))) { const k = `${m[1]}:${m[2]}`; if (!perfis.has(k)) perfis.set(k, { tipo: m[1], id: Number(m[2]), linhas: [] }); continue; }
    if ((m = l.match(/^profile (\w+) id (\d+)$/))) {
      const k = `${m[1]}:${m[2]}`;
      if (!perfis.has(k)) perfis.set(k, { tipo: m[1], id: Number(m[2]), linhas: [] });
      cur = perfis.get(k);
      continue;
    }
    if (!cur) continue;
    if (l === "exit" || l === "!" || /^(interface|profile|vlan) /.test(l)) { cur = null; continue; }
    cur.linhas.push(mascarar(l));
  }
  return [...perfis.values()].map((p) => {
    const t = p.linhas.join("\n");
    const v = (re) => { const m = t.match(re); return m ? m[1] : null; };
    const vlans = [...t.matchAll(/ctc eth (\d+) vlan default (\d+)/g)].map((m) => ({ porta: Number(m[1]), vlan: Number(m[2]) }));
    return { categoria: p.tipo === "srv" ? "servico" : p.tipo, id: p.id, nome: v(/^modify name (.+)$/m) || `${p.tipo} ${p.id}`, uso: uso[`${p.tipo}:${p.id}`] || 0,
      resumo: { portasLan: num(v(/^modify lan_count (\d+)/m)), modoVlan: v(/ctc eth \d+ vlan mode (\w+)/), vlans, temSenha: /\*{6}/.test(t) },
      texto: [`profile ${p.tipo} id ${p.id}`, ...p.linhas].join("\n") };
  }).sort((a, b) => a.id - b.id);
}

// ---------- V-SOL GPON (V1600G1B) ----------
// "profile dba|srv|line|onu|pri id N name X" + linhas até "exit"; a ONU usa "onu N profile line|srv name X" e
// "onu add N profile X sn ...". O perfil "pri" pode ter usuário/senha de PPPoE e da ONU: mascarados.
const VSOLG_CAT = { dba: "dba", srv: "servico", line: "linha" };
function lerPerfisVsolGpon(txt) {
  const out = [], uso = {};
  let cur = null;
  const usa = (k) => { uso[k] = (uso[k] || 0) + 1; };
  for (const bruta of String(txt || "").replace(/\x08/g, "").replace(/\r/g, "").split("\n")) {
    const l = bruta.trim();
    let m;
    if ((m = l.match(/^onu \d+ profile (\w+) name (.+)$/))) { usa(m[1] + ":" + m[2]); continue; }
    if ((m = l.match(/^onu add \d+ profile (\S+) /))) { usa("onu:" + m[1]); continue; }
    if ((m = l.match(/^profile (\w+) id (\d+)(?: name (.+))?$/))) { cur = { tipo: m[1], id: Number(m[2]), nome: m[3] || m[1] + " " + m[2], linhas: [l] }; out.push(cur); continue; }
    if (!cur) continue;
    if (l === "exit" || l === "!" || /^interface /.test(l)) { cur = null; continue; }
    if (l && l !== "commit") cur.linhas.push(mascarar(l));
  }
  // DBA não é ligado à ONU: conta as ONUs dos perfis de linha que o usam
  for (const p of out.filter((x) => x.tipo === "line"))
    for (const d of new Set([...p.linhas.join("\n").matchAll(/^tcont \d+.*? dba (\S+)/gm)].map((m) => m[1]))) uso["dba:" + d] = (uso["dba:" + d] || 0) + (uso["line:" + p.nome] || 0);
  return out.map((p) => {
    const t = p.linhas.join("\n");
    let resumo = {};
    if (p.tipo === "dba") resumo = { tipo: num((t.match(/^type (\d+)/m) || [])[1]), fixaKbps: num((t.match(/fixed (\d+)/) || [])[1]), garantidaKbps: num((t.match(/assured (\d+)/) || [])[1]), maximaKbps: num((t.match(/maximum (\d+)/) || [])[1]) };
    else if (p.tipo === "line") resumo = {
      tconts: [...t.matchAll(/^tcont (\d+).*? dba (\S+)/gm)].map((m) => ({ tcont: Number(m[1]), dba: m[2] })),
      gems: [...t.matchAll(/^service \S+ gemport (\d+) vlan (\d+)/gm)].map((m) => ({ gem: Number(m[1]), mapas: [{ vlan: Number(m[2]), prioridade: null }] })) };
    else if (p.tipo === "srv") resumo = { modoVlan: (t.match(/^portvlan eth \d+ mode (\w+)/m) || [])[1] || null,
      vlans: [...t.matchAll(/^portvlan eth (\d+) mode \w+ vlan (\d+)/gm)].map((m) => ({ porta: Number(m[1]), vlan: Number(m[2]) })) };
    else resumo = { temSenha: /\*{6}/.test(t) };
    return { categoria: VSOLG_CAT[p.tipo] || "onu", id: p.id, nome: p.nome, uso: uso[p.tipo + ":" + p.nome] || 0, resumo, texto: t };
  });
}

// Perfis de cada ONU na V-SOL ("interface epon|gpon 0/N" + "onu M profile srv id X" | "onu M profile line|srv name X"):
// { "0/1:5": { srv: "9", line: "PON01" } } — o mesmo índice que a leitura das ONUs usa
function lerLigacoesVsol(txt) {
  const out = {};
  let pon = null;
  for (const bruta of String(txt || "").replace(/\x08/g, "").replace(/\r/g, "").split("\n")) {
    const l = bruta.trim();
    let m;
    if ((m = l.match(/^interface (?:epon|gpon) (\d+\/\d+)$/))) { pon = m[1]; continue; }
    if (l === "exit" || /^interface /.test(l)) { pon = null; continue; }
    if (pon && (m = l.match(/^onu (\d+) profile (srv|line) (?:id|name) (.+)$/))) (out[`${pon}:${m[1]}`] = out[`${pon}:${m[1]}`] || {})[m[2]] = m[3].trim();
  }
  return out;
}

// VLAN de serviço que a OLT define para a ONU no perfil (para a WAN PPPoE criada pelo ACS).
// Ordem: VLAN da WAN no perfil srv ("wan_vlan N"), VLAN do GEM no perfil de linha (GPON, se for uma só) e VLAN da porta
// no perfil srv. Precisa dos perfis importados (OLTs → Perfis → Importar). null = não definido.
function vlanDoPerfil(oltId, index) {
  const reg = load()[oltId];
  const lig = reg && reg.ligacoes && reg.ligacoes[index];
  if (!lig) return null;
  const achar = (cat, chave) => chave == null ? null : reg.perfis.find((p) => p.categoria === cat && (String(p.id) === String(chave) || p.nome === chave));
  const srv = achar("servico", lig.srv), linha = achar("linha", lig.line);
  const ok = (v) => Number.isInteger(v) && v >= 1 && v <= 4094;
  const wan = srv && num((String(srv.texto || "").match(/wan_vlan (\d+)/) || [])[1]);
  if (ok(wan)) return { vlan: wan, perfil: `srv ${srv.nome}` };
  const gems = linha ? [...new Set(((linha.resumo || {}).gems || []).flatMap((g) => g.mapas.map((x) => x.vlan)))] : [];
  if (gems.length === 1 && ok(gems[0])) return { vlan: gems[0], perfil: `linha ${linha.nome}` };
  const porta = srv && ((srv.resumo || {}).vlans || [])[0];
  if (porta && ok(porta.vlan)) return { vlan: porta.vlan, perfil: `srv ${srv.nome}` };
  return null;
}

// ---------- ZTE C610 ----------
// Linhas quebram em 80 colunas (continuação sem recuo) e o "--More--" deixa 10 espaços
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
function lerPerfisZte(txt) {
  const linhas = linhasZte(txt);
  const uso = { tcont: {}, tipo: {}, vlan: {} };
  const tcont = [], tipos = new Map(), vlan = [];
  for (const l of linhas) {
    let m;
    if ((m = l.match(/^tcont \d+ (?:name \S+ )?profile (\S+)/))) uso.tcont[m[1]] = (uso.tcont[m[1]] || 0) + 1;
    if ((m = l.match(/^onu \d+ type (\S+) sn /))) uso.tipo[m[1]] = (uso.tipo[m[1]] || 0) + 1;
    if ((m = l.match(/\bvlan-profile (\S+)/))) uso.vlan[m[1]] = (uso.vlan[m[1]] || 0) + 1;
    if ((m = l.match(/^profile tcont (\S+) (.*)$/))) {
      const r = m[2], k = (re) => num((r.match(re) || [])[1]);
      tcont.push({ categoria: "tcont", id: m[1], nome: m[1], resumo: { tipo: k(/type (\d+)/), fixaKbps: k(/fixed (\d+)/), garantidaKbps: k(/assured (\d+)/), maximaKbps: k(/maximum (\d+)/) }, texto: mascarar(l) });
    } else if ((m = l.match(/^onu-type (\S+) (gpon|epon) (.*)$/))) {
      tipos.set(m[1], { categoria: "tipo-onu", id: m[1], nome: m[1], resumo: { descricao: (m[3].match(/description (\S+)/) || [])[1] || "", portas: [] }, texto: mascarar(l) });
    } else if ((m = l.match(/^onu-type-if (\S+) (\S+)$/)) && tipos.has(m[1])) {
      const t = tipos.get(m[1]); t.resumo.portas.push(m[2]); t.texto += "\n" + l;
    } else if ((m = l.match(/^onu profile vlan (\S+) (.*)$/))) {
      const r = m[2];
      vlan.push({ categoria: "vlan", id: m[1], nome: m[1], resumo: { modo: (r.match(/tag-mode (\S+)/) || [])[1] || null, cvlan: num((r.match(/cvlan (\d+)/) || [])[1]), svlan: num((r.match(/svlan (\d+)/) || [])[1]) }, texto: mascarar(l) });
    }
  }
  for (const p of tcont) p.uso = uso.tcont[p.id] || 0;
  for (const p of tipos.values()) p.uso = uso.tipo[p.id] || 0;
  for (const p of vlan) p.uso = uso.vlan[p.id] || 0;
  return [...tcont, ...tipos.values(), ...vlan];
}

// ---------- Nokia ISAM (7362 DF-16GW / 7360 FX) ----------
// "info configure qos profiles flat": uma linha por perfil, "configure qos profiles <tipo> <nome> <chave valor ...>";
// "info configure pon flat": uri-prof / auth-sec-prof / sec-uri-profile (TR-069; o auth-sec-prof tem usuário e senha).
// Uso: "name:<perfil>" em "info configure qos interface flat" e "securi-prof N" em "info configure tr069serv flat".
// A ISAM desenha um "girador" (-\|/) antes de algumas linhas. Conferido na Nokia Tumiritinga em 02/12/2026.
const NOKIA_CAT = { bandwidth: "banda", shaper: "shaper", session: "sessao", policer: "policer", "ingress-qos": "ingress-qos", queue: "fila" };
const pares = (r) => { const o = {}; const t = String(r || "").split(/\s+/).filter(Boolean); for (let i = 0; i + 1 < t.length; i += 2) o[t[i]] = t[i + 1]; return o; };
function lerPerfisNokia(qos, pon, usoQos, usoTr069) {
  const out = [];
  const limpar = (t) => String(t || "").replace(/\x08/g, "").replace(/\r/g, "").split("\n").map((l) => l.replace(/^[\s\-\\|/]+(?=configure )/, "").trim());
  const conta = (texto, re) => (String(texto || "").match(re) || []).length;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const l of limpar(qos)) {
    const m = l.match(/^configure qos profiles (\S+) (\S+)(?: (.*))?$/);
    if (!m) continue;
    const [, tipo, nome, resto] = m;
    const kv = pares(resto);
    const resumo = { tipo };
    if (tipo === "bandwidth") Object.assign(resumo, { fixaKbps: num(kv["committed-info-rate"]), garantidaKbps: num(kv["assured-info-rate"]), maximaKbps: num(kv["excessive-info-rate"]) });
    else if (tipo === "shaper") Object.assign(resumo, { fixaKbps: num(kv["committed-info-rate"]), maximaKbps: num(kv["excess-info-rate"]) });
    else if (tipo === "policer") Object.assign(resumo, { fixaKbps: num(kv["committed-info-rate"]) });
    else if (tipo === "session") Object.assign(resumo, { subida: (kv["up-policer"] || "").replace(/^name:/, "") || null, descida: (kv["down-policer"] || "").replace(/^name:/, "") || null });
    else resumo.config = resto || "";
    out.push({ categoria: NOKIA_CAT[tipo] || "qos", id: nome, nome, uso: conta(usoQos, new RegExp(`name:${esc(nome)}(?![\\w-])`, "g")), resumo, texto: mascarar(l) });
  }
  for (const l of limpar(pon)) {
    let m;
    if ((m = l.match(/^configure pon (uri-prof|auth-sec-prof|sec-uri-profile) (\d+)(?: (.*))?$/))) {
      const kv = pares(m[3]);
      const tipo = { "uri-prof": "endereço do ACS", "auth-sec-prof": "autenticação", "sec-uri-profile": "perfil TR-069 (usado na ONT)" }[m[1]];
      const resumo = { tipo, endereco: kv.address || null, esquema: kv["validation-scheme"] || null,
        uri: kv["uri-prof"] || null, autenticacao: kv["auth-securi-prof"] || null, temSenha: /password|user-name/.test(m[3] || "") };
      out.push({ categoria: "tr069", id: `${m[1]} ${m[2]}`, nome: kv.name || `${m[1]} ${m[2]}`,
        uso: m[1] === "sec-uri-profile" ? conta(usoTr069, new RegExp(`securi-prof ${m[2]}(?!\\d)`, "g")) : null, resumo, texto: mascarar(l) });
    }
  }
  return out;
}

// ---------- Importar / listar / apagar ----------
async function importar(oltId, usuario) {
  const o = oltDe(oltId);
  if (!suportada(o)) throw bad(`Importar perfis ainda não é feito para ${o.tipoNome} (Huawei, V-SOL, ZTE C610 e Nokia).`);
  if (!o.temSenha) throw bad("Cadastre usuário e senha Telnet da OLT para importar os perfis.");
  const t0 = Date.now();
  let ligacoes = null;
  const perfis = await olts.sessaoCli(o.id, async (s) => {
    if (olts.ehHuawei(o.tipo)) return importarHuawei(o, s);
    if (o.tipo === "nokia") {
      const qos = await rodar(s, "info configure qos profiles flat", { ms: 120000 });
      if (!/configure qos profiles /.test(qos)) throw bad(`A OLT não devolveu perfis de QoS${erroDe(qos) ? ": " + erroDe(qos) : ""}.`);
      const pon = await rodar(s, "info configure pon flat", { ms: 120000 });
      const usoQos = await rodar(s, "info configure qos interface flat", { ms: 240000 });
      const usoTr = await rodar(s, "info configure tr069serv flat", { ms: 120000 });
      return lerPerfisNokia(qos, pon, usoQos, usoTr);
    }
    const cfg = await rodar(s, "show running-config", { ms: 240000 });
    if (erroDe(cfg) && cfg.length < 500) throw bad(`A OLT não aceitou "show running-config": ${erroDe(cfg)}`);
    if (o.tipo === "vsol" || o.tipo === "vsol_gpon") ligacoes = lerLigacoesVsol(cfg);
    return o.tipo === "vsol" ? lerPerfisVsol(cfg) : o.tipo === "vsol_gpon" ? lerPerfisVsolGpon(cfg) : lerPerfisZte(cfg);
  });
  const db = load();
  const reg = { olt: o.id, oltNome: o.descricao, tipo: o.tipo, importadoEm: new Date().toISOString(), importadoPor: usuario, segundos: Math.round((Date.now() - t0) / 100) / 10, perfis, ...(ligacoes ? { ligacoes } : {}) };
  db[o.id] = reg;
  save(db);
  console.log(new Date().toISOString(), `OLT ${o.descricao} (${o.ip}): ${perfis.length} perfil(is) importado(s) por ${usuario}`);
  return reg;
}
function listar(oltId) {
  const o = oltDe(oltId);
  return { suportado: suportada(o), tipoNome: o.tipoNome, ...(load()[o.id] || { perfis: null }) };
}
function apagar(oltId, usuario) {
  const o = oltDe(oltId);
  const db = load();
  delete db[o.id];
  save(db);
  console.log(new Date().toISOString(), `OLT ${o.descricao}: perfis importados apagados do portal por ${usuario}`);
  return { ok: true };
}
// Para o Autorizar/Mover: perfis guardados de uma categoria (ou [] se nunca importados)
function guardados(oltId, categoria) {
  const r = load()[oltId];
  return r ? r.perfis.filter((p) => !categoria || p.categoria === categoria) : [];
}
// OLT apagada do cadastro: os perfis dela saem junto
function limparOrfaos() {
  const ids = new Set(olts.listar().map((o) => o.id));
  const db = load();
  let n = 0;
  for (const k of Object.keys(db)) if (!ids.has(k)) { delete db[k]; n++; }
  if (n) save(db);
  return n;
}

module.exports = { importar, listar, apagar, guardados, limparOrfaos, vlanDoPerfil,
  _teste: { lerLigacoesVsol,lerPerfisVsolGpon, lerPerfisNokia, lerListaHw, lerDbaHw, lerLinhaHw, lerServicoHw, lerPerfisVsol, lerPerfisZte, mascarar } };
