"use strict";
// Abas da página da OLT: Slots (placas), Portas PON, Uplink e VLANs.
//   Todas as OLTs com community: portas PON e uplink pelo IF-MIB (nome, descrição, estado, MTU, velocidade) e
//   ONUs por PON pela última coleta. Huawei (MA5608T / MA5800): completa pelo Telnet:
//     display board 0                      -> slots (placa, estado, papel)
//     display version                      -> versão do software
//     interface gpon 0/S + display port state all  -> estado e TX de cada PON
//     display vlan all                     -> VLANs, tipo e nº de service-ports (ONUs)
//     display current-configuration section vlan-config -> descrição e "port vlan" (VLANs de cada uplink)
//   Escrita (só Huawei, com confirmação na tela e registro no log): criar VLAN (+ marcar nas uplinks) e reiniciar placa.
// Os formatos de saída da CLI Huawei foram escritos pela documentação e por saídas conhecidas: os leitores aceitam variações
// (colunas, maiúsculas) e o que não reconhecem vira aviso, nunca erro da página.
const olts = require("./olts");
const oltcoleta = require("./oltcoleta");
const fhcli = require("./fhcli");

const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const num = (v) => { const m = String(v ?? "").match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : null; };
const normFsp = (s) => (String(s || "").match(/\d+/g) || []).join("/");
const cmpFsp = (a, b) => { const x = normFsp(a).split("/").map(Number), y = normFsp(b).split("/").map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };

function oltPublica(id) {
  const o = olts.listar().find((x) => x.id === id);
  if (!o) throw bad("OLT não encontrada.", 404);
  return o;
}

// ---------- Cache curto (a página pede de novo ao trocar de aba; "Atualizar" força a leitura) ----------
const cache = new Map();
async function guardado(chave, ms, forcar, fn) {
  const c = cache.get(chave);
  if (!forcar && c && Date.now() - c.em < ms) return c.v;
  const v = await fn();
  cache.set(chave, { em: Date.now(), v });
  return v;
}
const esquecer = (id) => { for (const k of cache.keys()) if (k.startsWith(id + ":")) cache.delete(k); };

// ---------- IF-MIB (todas as marcas) ----------
const IF = {
  descr: "1.3.6.1.2.1.2.2.1.2", tipo: "1.3.6.1.2.1.2.2.1.3", mtu: "1.3.6.1.2.1.2.2.1.4",
  admin: "1.3.6.1.2.1.2.2.1.7", oper: "1.3.6.1.2.1.2.2.1.8",
  nome: "1.3.6.1.2.1.31.1.1.1.1", mbps: "1.3.6.1.2.1.31.1.1.1.15", alias: "1.3.6.1.2.1.31.1.1.1.18",
};
const OPER = { 1: "up", 2: "down", 3: "teste", 5: "inativa", 6: "sem módulo", 7: "down" };
// Interfaces de ONU, VLAN, loopback, gerência etc. ficam fora das abas.
// V-SOL: a interface da ONU tem o nome "EPON02ONU32" (ONU colado no número)
const IGNORAR_IF = /(:\d|\bonu\b|onu_|onu ?\d|\bont ?\d|gpon-onu|epon-onu|\bont\b|vlan|loop|null|meth|mgmt|manage|console|aux|tunnel|virtual|nve|cpu|inband|bridge|sub-?if|\.\d+$)/i;
const EH_PON = /(xgs-?pon|xg-?pon|gpon|epon|\bpon\b|^pon\d+\/)/i; // C-DATA: "pon0/0/1"
const EH_ETH = /(ether|\bge\b|xge|gei|xgei|10ge|40ge|100ge|giga|uplink|\beth\b|eth\d|^ge\d|^xg\d)/i;

// Nome curto da porta: "Huawei-MA5600-V800R015-GPON_UNI 0/1/3" -> "GPON_UNI 0/1/3"
const nomeCurto = (x) => {
  const n = x.nome && String(x.nome).length < 40 && !/^\d+$/.test(x.nome) ? String(x.nome) : String(x.descr || "");
  return n.replace(/^Huawei-[^ ]*-(?=[A-Za-z_]+ ?\d)/i, "").trim();
};

// V-SOL: o agente SNMP dela perde pedidos e já travou com leituras grandes (Córrego Preto, 20/11/2026: só voltou com
// "no snmp-server" + "snmp-server start" na OLT). As abas não varrem o IF-MIB dela; a coleta da V-SOL já é só pelo Telnet.
const SEM_SNMP_IF = new Set(["vsol", "vsol_gpon"]);
const ehVsol = (o) => o.tipo === "vsol" || o.tipo === "vsol_gpon";
async function ifTabela(o, forcar) {
  if (SEM_SNMP_IF.has(o.tipo)) throw bad(`a ${o.tipoNome} não é consultada por SNMP (o agente SNMP dela trava com leituras grandes); portas pelo Telnet ainda não feitas para este modelo`);
  return guardado(`${o.id}:if`, 60000, forcar, async () => {
    const t = await olts.snmpColunas(o.id, Object.values(IF), 4000);
    const por = {};
    for (const [campo, oid] of Object.entries(IF)) for (const vb of t[oid] || []) {
      const ifx = vb.oid.slice(oid.length + 1);
      (por[ifx] = por[ifx] || { ifIndex: ifx })[campo] = vb.value;
    }
    return Object.values(por).map((x) => {
      const texto = `${x.nome || ""} ${x.descr || ""}`;
      const fsp = (texto.match(/\d+\/\d+(\/\d+)?(?!.*\d+\/\d+)/) || [""])[0];
      // Tipo ethernet só conta como uplink com nome de porta "x/y": a Cianet lista interfaces internas (cpm0, motfec0) como ethernet
      const classe = IGNORAR_IF.test(texto) ? null : EH_PON.test(texto) ? "pon" : (EH_ETH.test(texto) || ([6, 62, 69, 117].includes(Number(x.tipo)) && fsp)) ? "uplink" : null;
      return {
        ifIndex: x.ifIndex, classe, fsp, nome: nomeCurto(x), descricao: typeof x.alias === "string" ? x.alias.trim() : "",
        admin: Number(x.admin) === 1 ? "ligada" : Number(x.admin) === 2 ? "desligada" : null,
        status: OPER[x.oper] || null, mtu: typeof x.mtu === "number" ? x.mtu : null,
        mbps: typeof x.mbps === "number" && x.mbps > 0 ? x.mbps : null, ifTipo: x.tipo,
      };
    }).filter((x) => x.classe);
  });
}

// ---------- CLI (Telnet) ----------
const YN_RE = /\((y\/n|yes\/no)\)\s*(\[[yYnN]\])?\s*:?\s*$/;
// V-SOL também responde "% There is no matched command."; ZTE "%Error 140305: Incomplete command."
const ERRO_CLI = /^\s*(% ?.*(unknown command|error|incomplete|invalid|parameter|not exist|failure|no matched).*|failure:.*|error\s*:.*)$/im; // Nokia ISAM: "Error : invalid token"
// Executa um comando; responde "y" às confirmações (y/n) quando sim = true (senão responde "n" e falha)
async function rodar(s, cmd, { ms = 30000, sim = false } = {}) {
  // "quit" fora de um modo (config...) desconecta a Huawei ("Are you sure to log out? (y/n)"): só sai de modo
  // (vale também para o "exit" da V-SOL, que no modo enable encerra a sessão)
  // Submodo = prompt com "(" — inclusive os que não têm "config", como o "(gpon-onu-mng-1/3/1:1)#" da ZTE
  if ((cmd === "quit" || cmd === "exit") && s.ultimoPrompt && !/\(/.test(s.ultimoPrompt)) return "";
  s.enviar(cmd);
  const pr = s.promptRe || /[>#]\s*$/;
  const fim = new RegExp(`${pr.source}|${YN_RE.source}`);
  let t = await s.esperar(fim, ms), todo = t;
  for (let i = 0; i < 3 && YN_RE.test(t.trimEnd()) && !pr.test(t); i++) {
    s.enviar(sim ? "y" : "n");
    t = await s.esperar(fim, ms);
    todo += "\n" + t;
    if (!sim) throw new Error(`a OLT pediu confirmação para "${cmd}" e o portal respondeu não`);
  }
  // V-SOL apaga o "--More--" com retrocessos (\b) e espaços, que ficam no começo da linha seguinte (ex.: "\b\b…vlan 3999")
  const linhas = todo.replace(/\x08/g, "").split("\n");
  if (linhas.length && linhas[0].includes(cmd.trim())) linhas.shift();
  s.ultimoPrompt = (linhas.pop() || "").trim(); // ex.: "MA5608T(config-if-mcu-0/2)#"
  return linhas.join("\n");
}
const erroDe = (txt) => { const m = String(txt || "").match(ERRO_CLI); return m ? m[0].trim() : null; };

// ---------- Huawei: leitores ----------
// "display board 0": SlotID  BoardName  Status  SubType0 SubType1  Online/Offline
function lerBoard(txt) {
  const out = [];
  let cabecalho = false;
  for (const l of String(txt).split("\n")) {
    if (/slot\s*id/i.test(l) && /board\s*name/i.test(l)) { cabecalho = true; continue; }
    if (!cabecalho) continue;
    const m = l.match(/^\s*(\d{1,2})(?:\s+(\S+))?(?:\s+(\S+))?(?:\s+(.*?))?\s*$/);
    if (!m) continue;
    const placa = m[2] && /^[A-Z0-9_-]{4,}$/i.test(m[2]) ? m[2] : null;
    const status = placa ? m[3] || "" : "";
    const resto = placa && m[4] ? m[4].split(/\s+/) : [];
    out.push({ slot: Number(m[1]), placa, status, sub: resto.filter((x) => !/^(online|offline)$/i.test(x)) });
  }
  return out;
}
// "display version": VERSION : MA5600V800R015C00 / PRODUCT : MA5608T / Uptime is ...
function lerVersao(txt) {
  const t = String(txt);
  const v = (re) => { const m = t.match(re); return m ? m[1].trim() : null; };
  return { versao: v(/VERSION\s*:\s*(\S+)/i), patch: v(/PATCH\s*:\s*(\S+)/i), produto: v(/PRODUCT\s*:?\s*(\S+)/i), ligada: v(/uptime is\s*([^\n]+)/i) };
}
// "display port state all" (interface gpon): blocos "F/S/P  0/1/0" + "chave   valor" (vertical);
// algumas versões põem várias portas lado a lado (colunas separadas por 2+ espaços)
function lerPortState(txt) {
  const out = [];
  let atual = [];
  for (const l of String(txt).split("\n")) {
    const m = l.match(/^\s*([A-Za-z][^\n]*?)\s{2,}(\S.*?)\s*$/);
    if (!m) continue;
    const k = m[1].trim().toLowerCase().replace(/\s+/g, " ");
    if (/^f ?\/ ?s ?\/ ?p$/.test(k)) {
      const fsps = m[2].match(/\d+ ?\/ ?\d+ ?\/ ?\d+/g) || [];
      atual = fsps.map((f) => ({ fsp: f.replace(/\s/g, "") }));
      out.push(...atual);
      continue;
    }
    if (!atual.length) continue;
    const vals = atual.length === 1 ? [m[2]] : m[2].split(/\s{2,}/).length === atual.length ? m[2].split(/\s{2,}/) : m[2].split(/\s+/);
    atual.forEach((p, i) => { if (vals[i] !== undefined) p[k] = vals[i].trim(); });
  }
  const pega = (p, re) => { const k = Object.keys(p).find((x) => re.test(x)); return k ? p[k] : null; };
  return out.map((p) => ({
    fsp: p.fsp, estado: pega(p, /^port state/), laser: pega(p, /^laser state/), modulo: pega(p, /^optical module status/),
    tx: num(pega(p, /^tx power/)), temp: num(pega(p, /^temperature/)), onda: num(pega(p, /^wave ?length/)),
    distanciaMax: num(pega(p, /^max distance/)), banda: num(pega(p, /^available bandwidth/)),
  }));
}
// "display vlan all": VLAN  Type  Attribute  STND-Port NUM  SERV-Port NUM  VLAN-Con NUM
function lerVlanAll(txt) {
  const out = [];
  for (const l of String(txt).split("\n")) {
    const m = l.match(/^\s*(\d{1,4})\s+(smart|mux|standard|super)\s+(\S+)\s+(\d+|-)\s+(\d+|-)/i);
    if (m) out.push({ vlan: Number(m[1]), tipo: m[2].toLowerCase(), atributo: m[3], portas: num(m[4]), servicePorts: num(m[5]) });
  }
  return out;
}
// Lista Huawei de portas "0-1,3" ou "2"
const expandir = (s) => String(s).split(",").flatMap((p) => { const [a, b] = p.split("-").map(Number); return Number.isFinite(b) ? Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i) : Number.isFinite(a) ? [a] : []; });
// "display current-configuration section vlan-config" (ou a configuração inteira)
function lerVlanConfig(txt) {
  const vlans = {}, portas = {}, nativa = {};
  const faixa = (a, b) => { const x = Number(a), y = Number(b || a); return Array.from({ length: Math.min(4094, y) - x + 1 }, (_, i) => x + i); };
  const vl = (v) => (vlans[v] = vlans[v] || { vlan: v });
  for (const l of String(txt).split("\n")) {
    let m;
    if ((m = l.match(/^\s*vlan (\d+)(?: to (\d+))? (smart|mux|standard|super)\b/i))) for (const v of faixa(m[1], m[2])) vl(v).tipo = m[3].toLowerCase();
    else if ((m = l.match(/^\s*vlan desc (\d+) description\s+"?(.*?)"?\s*$/i))) vl(Number(m[1])).descricao = m[2];
    else if ((m = l.match(/^\s*vlan name (\d+) (?:name\s+)?"?(.*?)"?\s*$/i))) vl(Number(m[1])).nome = m[2];
    else if ((m = l.match(/^\s*port vlan (\d+)(?: to (\d+))? (\d+)\/(\d+) (\S+)/i))) {
      for (const p of expandir(m[5])) { const k = `${m[3]}/${m[4]}/${p}`; for (const v of faixa(m[1], m[2])) (portas[k] = portas[k] || new Set()).add(v); }
    } else if ((m = l.match(/^\s*native-vlan (\d+) vlan (\d+)/i))) nativa[m[1]] = Number(m[2]); // dentro de "interface mcu 0/S"
  }
  return { vlans, portas: Object.fromEntries(Object.entries(portas).map(([k, s]) => [k, [...s].sort((a, b) => a - b)])), nativa };
}
// Faixas para mostrar: [1000,1001,1002,1005] -> "1000-1002, 1005"
function faixas(lista) {
  const v = [...new Set(lista)].sort((a, b) => a - b), out = [];
  for (let i = 0; i < v.length; i++) { let j = i; while (j + 1 < v.length && v[j + 1] === v[j] + 1) j++; out.push(j > i ? `${v[i]}-${v[j]}` : `${v[i]}`); i = j; }
  return out.join(", ");
}
// Modo da porta pela marcação das VLANs (padrão de switch): só a nativa sem tag = Access; com tag = Trunk;
// tag + nativa diferente da 1 = Hybrid
function modoPorta(tagged, nativa) {
  const t = tagged.filter((v) => v !== nativa);
  if (!t.length) return "Access";
  return nativa && nativa !== 1 ? "Hybrid" : "Trunk";
}
// Óptica da uplink (texto livre: "TX power", "RX power", "Temperature", "Wave length")
function lerOptica(txt) {
  const t = String(txt);
  if (erroDe(t)) return null;
  const v = (re) => { const m = t.match(re); return m ? Number(m[1]) : null; };
  const r = {
    tx: v(/tx\s*(?:optical\s*)?power[^\n\d-]*(-?\d+(?:\.\d+)?)/i), rx: v(/rx\s*(?:optical\s*)?power[^\n\d-]*(-?\d+(?:\.\d+)?)/i),
    temp: v(/temperature[^\n\d-]*(-?\d+(?:\.\d+)?)/i), onda: v(/wave\s*length[^\n\d]*(\d+)/i),
  };
  return Object.values(r).some((x) => x != null) ? r : null;
}

// ---------- Huawei: leituras feitas dentro de uma sessão já aberta ----------
// Placas, versão e estado/TX das PONs
async function sPlacas(s) {
  const r = { avisos: [] };
  const tb = await rodar(s, "display board 0", { ms: 30000 });
  r.placas = lerBoard(tb);
  if (!r.placas.length) r.avisos.push(`"display board 0" sem placas reconhecidas: ${(erroDe(tb) || tb.trim().split("\n").slice(-2).join(" ")).slice(0, 160)}`);
  try { r.versao = lerVersao(await rodar(s, "display version")); } catch (e) { r.avisos.push("display version: " + e.message); }
  r.pons = [];
  // Estado/TX das PONs: uma placa PON de cada vez (placa com falha/desligada fica de fora)
  const placasPon = r.placas.filter((x) => x.placa && /^PON/.test(funcaoPlaca(x.placa) || "") && !/(fail|offline|absence)/i.test(x.status));
  if (!placasPon.length) return r;
  try { await rodar(s, "config"); } catch (e) { r.avisos.push("config: " + e.message); return r; }
  for (const p of placasPon) {
    const modo = funcaoPlaca(p.placa) === "PON EPON" ? "epon" : "gpon";
    try {
      const e = await rodar(s, `interface ${modo} 0/${p.slot}`);
      if (erroDe(e) || !/config-if/i.test(s.ultimoPrompt || "")) { r.avisos.push(`interface ${modo} 0/${p.slot}: ${erroDe(e) || "não entrou"}`); continue; }
      const ps = lerPortState(await rodar(s, "display port state all", { ms: 90000 }));
      if (!ps.length) r.avisos.push(`slot ${p.slot} (${p.placa}): "display port state all" sem portas reconhecidas`);
      r.pons.push(...ps);
      await rodar(s, "quit");
    } catch (e) { r.avisos.push(`slot ${p.slot}: ${e.message}`); }
  }
  try { await rodar(s, "quit"); } catch {}
  return r;
}
// VLANs e "port vlan"
async function sVlans(s) {
  const r = { avisos: [] };
  const va = await rodar(s, "display vlan all", { ms: 90000 });
  r.lista = lerVlanAll(va);
  if (!r.lista.length) r.avisos.push(`"display vlan all" sem VLANs reconhecidas: ${(erroDe(va) || "").slice(0, 160)}`);
  let cfg = await rodar(s, "display current-configuration section vlan-config", { ms: 120000 });
  if (erroDe(cfg) || !/vlan/i.test(cfg)) {
    r.avisos.push("Esta versão não aceita \"section vlan-config\": lida a configuração inteira.");
    cfg = await rodar(s, "display current-configuration", { ms: 300000 });
  }
  r.cfg = lerVlanConfig(cfg);
  return r;
}
// Óptica das uplinks: entra na interface da placa e tenta os comandos conhecidos de cada geração
async function sOptica(s, uplinks, placas) {
  const r = {}, avisos = [];
  const porSlot = {};
  for (const u of uplinks) { const [, sl, p] = normFsp(u.fsp).split("/"); if (p != null) (porSlot[sl] = porSlot[sl] || []).push(p); }
  if (!Object.keys(porSlot).length) return { optica: r, avisos };
  await rodar(s, "config");
  for (const [sl, portas] of Object.entries(porSlot)) {
    const placa = ((placas || []).find((x) => String(x.slot) === sl) || {}).placa || "";
    const modos = /MCU/i.test(placa) ? ["mcu"] : /MP[A-Z]/i.test(placa) ? ["mpu", "eth"] : ["giu", "eth", "mcu", "mpu"];
    let entrou = false;
    for (const m of modos) {
      const e = await rodar(s, `interface ${m} 0/${sl}`);
      if (!erroDe(e) && /config-if/i.test(s.ultimoPrompt || "")) { entrou = true; break; }
    }
    if (!entrou) { avisos.push(`slot ${sl}: não achei o modo de interface da placa ${placa}`); continue; }
    for (const p of portas) {
      for (const c of OPTICA_CMDS) {
        const op = lerOptica(await rodar(s, c(p)));
        if (op) { r[`0/${sl}/${p}`] = op; break; }
      }
    }
    await rodar(s, "quit");
  }
  await rodar(s, "quit").catch(() => {});
  return { optica: r, avisos };
}
const OPTICA_CMDS = [(p) => `display port ddm-info ${p}`, (p) => `display optic-module info ${p}`];

// Lê numa sessão Telnet só as partes que não estão no cache (a Huawei bloqueia o IP por alguns minutos
// depois de muitos logins seguidos, então cada aba abre no máximo uma sessão)
async function huaweiLer(o, partes, forcar, uplinks = []) {
  const ms = { placas: 120000, vlans: 120000, optica: 300000 };
  const out = {}, falta = [];
  for (const p of partes) {
    const c = cache.get(`${o.id}:hw:${p}`);
    if (!forcar && c && Date.now() - c.em < ms[p]) out[p] = c.v; else falta.push(p);
  }
  if (!falta.length) return out;
  await olts.sessaoCli(o.id, async (s) => {
    for (const p of falta) {
      if (p === "placas") out.placas = await sPlacas(s);
      else if (p === "vlans") out.vlans = await sVlans(s);
      else if (p === "optica") {
        // A óptica precisa saber em que placa está cada uplink (do cache ou um "display board 0" rápido)
        const pl = out.placas || (cache.get(`${o.id}:hw:placas`) || {}).v;
        out.optica = await sOptica(s, uplinks, pl ? pl.placas : lerBoard(await rodar(s, "display board 0")));
      }
      cache.set(`${o.id}:hw:${p}`, { em: Date.now(), v: out[p] });
    }
  });
  return out;
}

// ---------- V-SOL (1600D): portas pelo Telnet (sem SNMP; conferido na Córrego Preto e na Sapucaia em 02/12/2026) ----------
// Lista de VLANs da V-SOL: "401 - 403", "80", "67   2067", "10,20-30"
const vlansDeTexto = (t) => String(t || "").replace(/\s*-\s*/g, "-").split(/[\s,]+/).filter(Boolean)
  .flatMap((p) => { const [a, b] = p.split("-").map(Number); return Number.isFinite(b) ? Array.from({ length: Math.max(0, Math.min(b, 4094) - a + 1) }, (_, i) => a + i) : Number.isFinite(a) ? [a] : []; });
// "show running-config": blocos "interface gigabitethernet 0/1" / "interface epon 0/1" (a mesma porta aparece em vários
// blocos: junta) e "vlan N" (+ "description"); "!" fecha o bloco
function lerVsolConfig(txt) {
  const portas = {}, pons = {}, vlans = {};
  let cur = null;
  for (const bruta of String(txt).split("\n")) {
    const l = bruta.replace(//g, "").trim();
    let m;
    if (!l || l === "!" || l === "exit") { cur = null; continue; }
    if ((m = l.match(/^interface (gigabitethernet|xgigabitethernet|tengigabitethernet|ethernet|ge|xge) (\d+\/\d+)$/i))) {
      cur = portas[m[2]] = portas[m[2]] || { porta: m[2], nome: `GE${m[2]}`, tagged: [], untagged: [] };
      if (/^(x|ten)/i.test(m[1])) cur.nome = `XGE${m[2]}`;
      continue;
    }
    if ((m = l.match(/^interface (?:epon|gpon) (\d+\/\d+)$/i))) { cur = pons[m[1]] = pons[m[1]] || { porta: m[1] }; continue; }
    if (/^interface /i.test(l)) { cur = null; continue; }
    if ((m = l.match(/^vlan ([\d\s,-]+)$/i))) {
      const lista = vlansDeTexto(m[1]);
      for (const v of lista) vlans[v] = vlans[v] || { vlan: v };
      cur = lista.length === 1 ? vlans[lista[0]] : null;
      continue;
    }
    if (!cur) continue;
    // Blocos de PON e de VLAN também têm "switchport ...": as listas de VLAN só valem para as portas ethernet
    if (!cur.tagged) cur.tagged = [], cur.untagged = [], cur.semLista = true;
    if ((m = l.match(/^description (.+)$/i))) cur.descricao = m[1].trim();
    else if ((m = l.match(/^switchport mode (\w+)/i))) cur.modo = m[1].toLowerCase();
    else if ((m = l.match(/^switchport (?:hybrid|trunk) pvid vlan (\d+)/i))) cur.pvid = Number(m[1]);
    else if ((m = l.match(/^switchport access vlan (\d+)/i))) cur.pvid = Number(m[1]);
    else if ((m = l.match(/^switchport hybrid vlan ([\d\s,-]+?) (tagged|untagged)$/i))) cur[m[2].toLowerCase()].push(...vlansDeTexto(m[1]));
    else if ((m = l.match(/^switchport trunk (?:allowed )?vlan (?:add )?([\d\s,-]+)$/i))) cur.tagged.push(...vlansDeTexto(m[1]));
    else if (/^shutdown$/i.test(l)) cur.desligada = true;
    else if (/^no shutdown$/i.test(l)) cur.desligada = false;
  }
  return { portas, pons, vlans };
}
// "show interface gigabitethernet 0/1"
function lerVsolInterface(txt) {
  const t = String(txt);
  const v = (re) => { const m = t.match(re); return m ? m[1].trim() : null; };
  if (!/current state/i.test(t)) return null;
  return {
    status: (v(/current state\s*:\s*(\w+)/i) || "").toLowerCase() || null,
    mtu: num(v(/Maximum Transmit Unit is (\d+)/i)),
    // Velocidade só com a porta no ar (desligada, a V-SOL mostra a configurada, ex.: 10000)
    mbps: /current state\s*:\s*up/i.test(t) ? num(v(/Current link speed:\s*(\d+)\s*Mbps/i)) : null,
    hardware: v(/Port hardware type is (\S+)/i),
    modo: (v(/Port link-type:\s*(\w+)/i) || "").toLowerCase() || null,
    pvid: num(v(/PVID:\s*(\d+)/i)),
    // [ \t]* e não \s*: com a lista vazia o \s* passava para a linha de baixo ("Last 60 seconds input: 0 ...")
    untagged: vlansDeTexto(v(/Untagged VLAN ID[ \t]*:[ \t]*([^\n]*)/i)),
    tagged: vlansDeTexto(v(/\bTagged VLAN ID[ \t]*:[ \t]*([^\n]*)/i)),
  };
}
// Uma sessão: configuração + (se pedir) o estado de cada porta ethernet. Cache de 2 min.
async function vsolLer(o, forcar, comPortas) {
  const k = `${o.id}:vsol:${comPortas ? "portas" : "cfg"}`;
  const c = cache.get(k);
  if (!forcar && c && Date.now() - c.em < 120000) return c.v;
  const r = await olts.sessaoCli(o.id, async (s) => {
    const out = { avisos: [], estado: {} };
    out.cfg = lerVsolConfig(await rodar(s, "show running-config", { ms: 120000 }));
    if (!Object.keys(out.cfg.portas).length) out.avisos.push("\"show running-config\" sem portas ethernet reconhecidas");
    if (comPortas) for (const p of Object.keys(out.cfg.portas)) {
      try {
        const e = lerVsolInterface(await rodar(s, `show interface gigabitethernet ${p}`));
        if (e) out.estado[p] = e; else out.avisos.push(`show interface gigabitethernet ${p}: resposta não reconhecida`);
      } catch (e) { out.avisos.push(`porta ${p}: ${e.message}`); }
    }
    return out;
  });
  cache.set(k, { em: Date.now(), v: r });
  if (comPortas) cache.set(`${o.id}:vsol:cfg`, { em: Date.now(), v: r });
  return r;
}

// V-SOL GPON: estado, TX e temperatura do módulo de cada PON ("show interface" / "show pon optical transceiver")
async function vsolGponPons(o, pons, forcar) {
  return guardado(o.id + ":vsol:gpon", 120000, forcar, () => olts.sessaoCli(o.id, async (s) => {
    const out = {};
    await rodar(s, "configure terminal");
    for (const p of pons) {
      await rodar(s, "interface gpon " + p);
      const i = await rodar(s, "show interface"), t = await rodar(s, "show pon optical transceiver");
      out[p] = { estadoOlt: (i.match(/current state\s*:\s*(\w+)/i) || [])[1] || null,
        tx: num((t.match(/TxPower:\s*(-?[\d.]+)/i) || [])[1]), temp: num((t.match(/Temperature:\s*(-?[\d.]+)/i) || [])[1]) };
      await rodar(s, "exit");
    }
    await rodar(s, "exit");
    return out;
  }));
}

// ---------- Abas ----------
const PORTAS_PLACA = { GPFD: 16, GPHF: 16, CGHF: 16, GPSF: 16, GPLF: 16, GPUF: 16, GPBD: 8, GPBH: 8, GPMD: 8, XGHD: 8, XSHD: 8, XGSF: 16, EPBD: 8, EPFD: 16 };
const papelPlaca = (p) => /^active/i.test(p.status) ? "Principal" : /^standby/i.test(p.status) ? "Reserva" : null;
const funcaoPlaca = (nome) => {
  const n = String(nome || "").replace(/^H\d{3}/i, "");
  if (/^(GP|XG|XS|CG)/i.test(n)) return "PON GPON"; // CGHF = combo GPON/XG-PON (MA5800)
  if (/^EP/i.test(n)) return "PON EPON";
  // Energia antes da controladora: H801MPWC (energia) também começa com "MP"
  if (/^(MPW|PIL|PRT|POW|PW)/i.test(n)) return "Energia";
  if (/^(MCU|MP|SCU|SCN|CCU)/i.test(n)) return "Controladora";
  if (/^(GIC|GIU|X1C|X2C|GSC|CSH|ETH|GE)/i.test(n)) return "Uplink";
  if (/^FAN|^FCB/i.test(n)) return "Ventilação";
  return null;
};

// ---------- Placas: ZTE C610 e Nokia ISAM (só leitura; conferido na Joao de Barro e na Tumiritinga em 02/12/2026) ----------
// ZTE "show card": "1     3    GVGH    GVGH         16   V1.0.0  INSERVICE" (shelf, slot, tipo configurado, placa, portas, hw, status);
//   placa configurada e ausente vem sem CardName ("1  2  CVCT  0  OFFLINE"). A C610 não tem "show version".
const FUNCAO_ZTE = (p, portas) => /^GM[A-Z]A$/.test(p) ? "Controladora + uplink" : /^(CVC|SCX|SMX)/.test(p) ? "Controladora" : /^PUM/.test(p) ? "Fonte"
  : /^FUM/.test(p) ? "Ventilação" : /^G[A-Z]{2}[HO]$/.test(p) || portas >= 8 ? "PON (GPON)" : /^(HU|GU|XU)/.test(p) ? "Uplink" : "";
function lerZteCard(txt) {
  const out = [];
  for (const l of String(txt || "").replace(/\r/g, "").split("\n")) {
    let m = l.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\d+)\s+(\S+)\s+([A-Z][A-Z_-]*)\s*$/);
    if (m) { out.push({ slot: Number(m[2]), cfg: m[3], placa: m[4], portas: Number(m[5]), hw: m[6], status: m[7] }); continue; }
    if ((m = l.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+([A-Z][A-Z_-]*)\s*$/))) out.push({ slot: Number(m[2]), cfg: m[3], placa: "", portas: Number(m[4]), hw: "", status: m[5] });
  }
  return out;
}
// Nokia "show equipment slot": "lt:1/1/1  fglt-d  yes  no-error  available  0" (slot, tipo, ligada, erro, disponibilidade, reinícios);
//   "show equipment protection-element": "nt-a  providing-service ..." (ativa) / "nt-b  idle ..." (reserva);
//   "show software-mngt oswp": "1  L6GPAA62.656  enabled  active  committed" (versão ativa). vlt: (placa virtual) fica fora.
const PORTAS_NOKIA = { "fglt-d": 16, "fglt-b": 8, "fwlt-b": 16, "fwlt-c": 16, "fglt-a": 4 };
function lerNokiaSlot(slot, prot, oswp) {
  const papel = {};
  for (const m of String(prot || "").matchAll(/^\s*(nt-[ab])\s+(\S+)/gm)) papel[m[1]] = m[2] === "providing-service" ? "Principal" : "Reserva";
  const sw = ((String(oswp || "").match(/^\s*\d+\s+(\S+)\s+\S+\s+active\b/m)) || [])[1] || null;
  const out = [];
  for (const m of String(slot || "").matchAll(/^\s*((?:acu|nt|lt|ntio)[:\-]\S*|nt-[ab])\s+(\S+)\s+(yes|no)\s+(\S+)\s+(\S+)\s+(\d+)/gm)) {
    const vazio = m[2] === "empty" || m[5] === "not-installed";
    const tipo = m[1].replace(/:.*$/, "").replace(/-[ab]$/, "");
    out.push({
      slot: m[1], placa: vazio ? "" : m[2], status: vazio ? "vazio" : m[4] === "no-error" && m[5] === "available" ? "Normal" : `${m[4]} / ${m[5]}`,
      funcao: tipo === "nt" ? "Controladora + uplink" : tipo === "lt" ? "PON (GPON)" : tipo === "acu" ? "Alarmes" : "",
      papel: papel[m[1]] || "", portas: vazio ? null : PORTAS_NOKIA[m[2]] ?? null, reinicios: Number(m[6]),
      sw: /^nt-/.test(m[1]) && !vazio ? sw : null,
    });
  }
  return { slots: out, sw };
}
async function slotsZteNokia(o, forcar) {
  const r = await guardado(`${o.id}:placas-${o.tipo}`, 120000, forcar, () => olts.sessaoCli(o.id, async (s) => {
    if (o.tipo === "zte") return { zte: lerZteCard(await rodar(s, "show card", { ms: 60000 })) };
    s.promptRe = new RegExp(s.promptRe.source.replace("{0,40}", "{0,160}"));
    await rodar(s, "environment inhibit-alarms mode batch", { ms: 30000 });
    return { nokia: lerNokiaSlot(await rodar(s, "show equipment slot", { ms: 60000 }), await rodar(s, "show equipment protection-element", { ms: 60000 }),
      await rodar(s, "show software-mngt oswp", { ms: 60000 })) };
  }));
  const base = { suportado: true, em: new Date().toISOString(), avisos: [] };
  if (r.zte) {
    if (!r.zte.length) base.avisos.push("\"show card\" sem placas reconhecidas.");
    return { ...base, versao: null, slots: r.zte.map((p) => ({ slot: p.slot, placa: p.placa || (p.cfg ? `${p.cfg} (configurada, ausente)` : ""),
      status: p.status === "INSERVICE" ? "Normal" : p.status.charAt(0) + p.status.slice(1).toLowerCase(), funcao: FUNCAO_ZTE(p.placa || p.cfg, p.portas),
      portas: p.portas || null, sw: null, papel: "", pon: FUNCAO_ZTE(p.placa || p.cfg, p.portas).startsWith("PON"), podeReiniciar: false })) };
  }
  const n = r.nokia;
  if (!n.slots.length) base.avisos.push("\"show equipment slot\" sem placas reconhecidas.");
  return { ...base, versao: n.sw ? { produto: "Nokia ISAM", versao: n.sw } : null,
    slots: n.slots.map((p) => ({ ...p, status: p.status === "vazio" ? "" : p.status, pon: p.funcao.startsWith("PON"), podeReiniciar: false })) };
}

async function slots(id, forcar) {
  const o = oltPublica(id);
  if ((o.tipo === "zte" || o.tipo === "nokia") && o.temSenha) return slotsZteNokia(o, forcar);
  if (o.tipo === "cdata_epon" && o.temSenha) return slotsCdata(o, forcar);
  if (ehFh(o)) return slotsFh(o, forcar);
  if (!olts.ehHuawei(o.tipo)) return { suportado: false, motivo: `A leitura das placas ainda não foi feita para ${o.tipoNome}.` };
  if (!o.temSenha) return { suportado: false, motivo: "Cadastre usuário e senha Telnet da OLT para ler as placas." };
  const hw = (await huaweiLer(o, ["placas"], forcar)).placas;
  let ifs = [];
  try { if (o.temCommunity) ifs = await ifTabela(o, false); } catch {}
  const contar = (slot) => ifs.filter((x) => normFsp(x.fsp).split("/")[1] === String(slot)).length;
  return {
    suportado: true, em: new Date().toISOString(), versao: hw.versao || null, avisos: hw.avisos,
    slots: hw.placas.map((p) => ({
      slot: p.slot, placa: p.placa, status: p.status || (p.placa ? "" : "vazio"), sub: p.sub, papel: papelPlaca(p), funcao: funcaoPlaca(p.placa),
      portas: contar(p.slot) || PORTAS_PLACA[String(p.placa || "").replace(/^H\d{3}/i, "")] || null,
      sw: papelPlaca(p) === "Principal" && hw.versao ? hw.versao.versao : null,
      pon: /^PON/.test(funcaoPlaca(p.placa) || ""), podeReiniciar: !!p.placa,
    })),
  };
}

async function pons(id, forcar) {
  const o = oltPublica(id);
  const r = { em: new Date().toISOString(), avisos: [], pons: [] };
  let ifs = [];
  let fh = null;
  if (SEM_SNMP_IF.has(o.tipo)) { /* V-SOL: PONs pela coleta + descrição pelo Telnet (abaixo) */ }
  else if (ehFh(o)) {
    try {
      fh = await fhLer(o, forcar);
      ifs = [...fh.pon].map(([, nome]) => ({ classe: "pon", fsp: normFsp(nome), nome, descricao: "", admin: null, status: OPER[fh.oper.get(nome)] || null }));
    } catch (e) { r.avisos.push("SNMP: " + e.message); }
  }
  else if (o.temCommunity) { try { ifs = await ifTabela(o, forcar); } catch (e) { r.avisos.push("SNMP (IF-MIB): " + e.message); } }
  else r.avisos.push("Sem community SNMP: estado e descrição das portas não são lidos.");
  const { pons: cont, coleta } = oltcoleta.onusPorPon(o.id);
  r.coletaEm = coleta && coleta.em;
  const usados = new Set();
  const achar = (fsp) => {
    const n = normFsp(fsp);
    const k = Object.keys(cont).find((x) => normFsp(x) === n) || Object.keys(cont).find((x) => n && (normFsp(x).endsWith("/" + n) || n.endsWith("/" + normFsp(x))));
    if (k) usados.add(k);
    return k ? cont[k] : null;
  };
  for (const x of ifs.filter((i) => i.classe === "pon")) {
    r.pons.push({ fsp: x.fsp, nome: x.nome, descricao: x.descricao, admin: x.admin, status: x.status, onus: achar(x.fsp), tx: null });
  }
  // PONs vistas só na coleta (sem SNMP ou nome diferente)
  // "?" = ONUs autorizadas que a OLT não diz em qual PON estão (Cianet: só aparecem na PON quando registradas)
  for (const [k, c] of Object.entries(cont)) if (!usados.has(k)) {
    r.pons.push(k === "?" ? { fsp: "?", nome: "PON não informada", descricao: "ONUs autorizadas que a OLT não liga a uma PON (em geral offline)", admin: null, status: null, onus: c, tx: null, semPon: true }
      : { fsp: k, nome: k, descricao: "", admin: null, status: null, onus: c, tx: null });
  }
  if (fh) for (const [i, nome] of fh.pon) {
    const x = r.pons.find((p) => p.fsp === normFsp(nome));
    if (x) Object.assign(x, { tx: fhCem(fh.ponTx.get(i), -4000), temp: fhCem(fh.ponTemp.get(i), 0) });
  }
  // Huawei: estado da porta e TX pelo Telnet
  if (olts.ehHuawei(o.tipo) && o.temSenha) {
    try {
      const hw = (await huaweiLer(o, ["placas"], forcar)).placas;
      r.avisos.push(...hw.avisos);
      for (const p of hw.pons) {
        let alvo = r.pons.find((x) => normFsp(x.fsp) === normFsp(p.fsp));
        if (!alvo) { alvo = { fsp: p.fsp, nome: `GPON ${p.fsp}`, descricao: "", admin: null, status: null, onus: achar(p.fsp) }; r.pons.push(alvo); }
        Object.assign(alvo, { tx: p.tx, estadoOlt: p.estado, laser: p.laser, temp: p.temp, modulo: p.modulo, distanciaMax: p.distanciaMax });
      }
    } catch (e) { r.avisos.push("Telnet (estado/TX das PONs): " + e.message); }
  } else if (ehVsol(o) && o.temSenha) {
    // V-SOL: nome "EPON0/1", descrição e "shutdown" pela configuração; a CLI dela não informa estado nem TX da PON
    try {
      const v = await vsolLer(o, forcar, false);
      r.avisos.push(...v.avisos);
      for (const [k, p] of Object.entries(v.cfg.pons)) if (!r.pons.some((x) => normFsp(x.fsp) === k)) r.pons.push({ fsp: k, nome: k, descricao: "", admin: null, status: null, onus: achar(k), tx: null });
      for (const x of r.pons) {
        const p = v.cfg.pons[normFsp(x.fsp)];
        if (x.semPon) continue;
        x.nome = `${o.tipo === "vsol" ? "EPON" : "GPON"}${normFsp(x.fsp)}`;
        if (p) Object.assign(x, { descricao: p.descricao || x.descricao, admin: p.desligada ? "desligada" : "ligada" });
      }
      if (o.tipo === "vsol_gpon") {
        const g = await vsolGponPons(o, Object.keys(v.cfg.pons), forcar);
        for (const x of r.pons) Object.assign(x, g[normFsp(x.fsp)] || {});
      }
    } catch (e) { r.avisos.push("Telnet (configuração das PONs): " + e.message); }
  } else if (o.tipo === "cdata_epon" && o.temSenha) {
    // C-DATA: TX e temperatura do módulo de cada PON ("show ddm-info all")
    try {
      const d = lerCdataDdm((await cdataLer(o, forcar)).ddm);
      for (const [k, v] of Object.entries(d)) {
        let alvo = r.pons.find((x) => normFsp(x.fsp) === k);
        if (!alvo) { alvo = { fsp: k, nome: `pon${k}`, descricao: "", admin: null, status: null, onus: achar(k) }; r.pons.push(alvo); }
        Object.assign(alvo, { tx: v.tx, temp: v.temp });
      }
    } catch (e) { r.avisos.push("Telnet (óptica das PONs): " + e.message); }
  } else if (!olts.ehHuawei(o.tipo) && !fh) r.avisos.push(`TX das PONs: ainda não lido para ${o.tipoNome}.`);
  r.pons.sort((a, b) => (a.semPon ? 1 : 0) - (b.semPon ? 1 : 0) || cmpFsp(a.fsp, b.fsp));
  return r;
}

async function uplinks(id, forcar) {
  const o = oltPublica(id);
  const r = { em: new Date().toISOString(), avisos: [], uplinks: [] };
  if (ehVsol(o)) return uplinksVsol(o, r, forcar);
  if (o.tipo === "zte" || o.tipo === "nokia") return uplinksZteNokia(o, r, forcar);
  if (o.tipo === "cdata_epon") return uplinksCdata(o, r, forcar);
  if (ehFh(o)) return uplinksFh(o, r, forcar);
  let ifs = [];
  if (o.temCommunity) { try { ifs = await ifTabela(o, forcar); } catch (e) { r.avisos.push("SNMP (IF-MIB): " + e.message); } }
  else r.avisos.push("Sem community SNMP: estado, MTU e velocidade das portas não são lidos.");
  r.uplinks = ifs.filter((x) => x.classe === "uplink").map((x) => ({ fsp: x.fsp, nome: x.nome, descricao: x.descricao, admin: x.admin, status: x.status, mtu: x.mtu, mbps: x.mbps }));
  if (olts.ehHuawei(o.tipo) && o.temSenha) {
    // Uma sessão só: VLANs das portas + óptica
    let hv = null, op = null;
    try {
      const h = await huaweiLer(o, ["vlans", "optica"], forcar, r.uplinks);
      hv = h.vlans; op = h.optica;
      r.avisos.push(...hv.avisos, ...op.avisos);
    } catch (e) { r.avisos.push("Telnet (VLANs e óptica das uplinks): " + e.message); }
    // Uplink que só aparece na configuração (sem SNMP)
    if (hv) for (const k of Object.keys(hv.cfg.portas)) if (!r.uplinks.some((u) => normFsp(u.fsp) === k)) r.uplinks.push({ fsp: k, nome: `ethernet${k}`, descricao: "", admin: null, status: null, mtu: null, mbps: null });
    for (const u of r.uplinks) {
      const tag = hv ? hv.cfg.portas[normFsp(u.fsp)] || [] : null;
      if (!tag) continue;
      const nat = hv.cfg.nativa[normFsp(u.fsp).split("/")[2]] || 1;
      // Sem "port vlan": a porta fica só na VLAN nativa (1, sem tag) = Access
      u.vlans = tag.length ? tag.map((v) => ({ vlan: v, modo: v === nat ? "untag" : "tag" })) : [{ vlan: nat, modo: "untag" }];
      u.vlansTxt = faixas(tag);
      u.nativa = nat;
      u.modo = modoPorta(tag, nat);
    }
    if (op) for (const u of r.uplinks) Object.assign(u, op.optica[normFsp(u.fsp)] || {});
  } else if (!olts.ehHuawei(o.tipo)) r.avisos.push(`VLANs e óptica das uplinks: ainda não lidas para ${o.tipoNome}.`);
  r.uplinks.sort((a, b) => cmpFsp(a.fsp, b.fsp));
  return r;
}

// V-SOL: uplinks pela configuração + "show interface gigabitethernet" de cada porta (uma sessão)
const MODO_NOME = { hybrid: "Hybrid", trunk: "Trunk", access: "Access" };
async function uplinksVsol(o, r, forcar) {
  if (!o.temSenha) { r.avisos.push("Cadastre usuário e senha Telnet da OLT para ler as portas da V-SOL."); return r; }
  let v;
  try { v = await vsolLer(o, forcar, true); } catch (e) { r.avisos.push("Telnet: " + e.message); return r; }
  r.avisos.push(...v.avisos);
  for (const p of Object.values(v.cfg.portas)) {
    const e = v.estado[p.porta] || {};
    const tagged = e.tagged && e.tagged.length ? e.tagged : [...new Set(p.tagged)];
    const untagged = [...new Set([...(e.untagged || []), ...p.untagged])];
    const nativa = e.pvid ?? p.pvid ?? 1;
    const modo = e.modo || p.modo || null;
    const lista = [...tagged.map((x) => ({ vlan: x, modo: "tag" })), ...untagged.filter((x) => !tagged.includes(x)).map((x) => ({ vlan: x, modo: "untag" }))];
    if (!lista.some((x) => x.vlan === nativa)) lista.push({ vlan: nativa, modo: "untag" });
    r.uplinks.push({
      fsp: p.porta, nome: p.nome, descricao: p.descricao || "", admin: p.desligada ? "desligada" : "ligada",
      status: e.status || null, mtu: e.mtu ?? null, mbps: e.mbps ?? null, hardware: e.hardware || null,
      modo: MODO_NOME[modo] || (modo ? modo : null), nativa, vlans: lista.sort((a, b) => a.vlan - b.vlan), vlansTxt: faixas(tagged),
    });
  }
  r.uplinks.sort((a, b) => cmpFsp(a.fsp, b.fsp));
  return r;
}
async function vlansVsol(o, forcar) {
  const v = await vsolLer(o, forcar, false);
  const porVlan = {};
  for (const p of Object.values(v.cfg.portas)) for (const x of new Set([...p.tagged, ...p.untagged])) (porVlan[x] = porVlan[x] || []).push(p.porta);
  return {
    suportado: true, podeCriar: o.tipo === "vsol", formulario: "vsol", em: new Date().toISOString(), avisos: v.avisos,
    uplinks: Object.values(v.cfg.portas).map((p) => ({ fsp: p.porta, nome: p.nome, status: null, descricao: p.descricao || "", modo: p.modo || null })),
    vlans: Object.values(v.cfg.vlans).sort((a, b) => a.vlan - b.vlan).map((x) => ({ vlan: x.vlan, descricao: x.descricao || "", tipo: "", atributo: "",
      servicePorts: null, uplinks: (porVlan[x.vlan] || []).sort(cmpFsp) })),
  };
}

// ---------- ZTE C610 e Nokia ISAM: VLANs e uplinks (só leitura) ----------
// ZTE (conferido na Joao de Barro, 02/12/2026): blocos do "show running-config" terminam em "$" e o paginador às vezes
// recua o cabeçalho ("          vlan 1636"): o cabeçalho é a 1ª linha depois de "$", com ou sem recuo.
//   "vlan list 1,400-416,1612" / "vlan 401" (com "name"/"description" se houver)
//   "interface xgei-1/1/1" + "description ..." / "shutdown" e, noutro bloco, "switchport mode trunk" e
//   "switchport vlan 400-416,1612,1636 tag" (ou "untag"); ONUs: "service-port N ... vlan V" nos blocos "interface vport-...".
//   "show interface brief": "xgei-1/1/1  optical  Duplex/full  10000  up  up  up  DESCRIÇÃO" (admin, phy, prot).
const UPLINK_ZTE = /^(?:xgei|gei|xgei_|gei_|smartgroup)[-_]?\S*$/i;
function lerZteVlans(cfg) {
  const vlans = new Map(), portas = new Map(), onus = {};
  const vl = (v) => { if (!vlans.has(v)) vlans.set(v, { vlan: v, descricao: "" }); return vlans.get(v); };
  const pt = (n) => { if (!portas.has(n)) portas.set(n, { nome: n, descricao: "", desligada: false, modo: null, tag: new Set(), untag: new Set() }); return portas.get(n); };
  let cab = null;
  for (const bruta of String(cfg || "").replace(/\r/g, "").split("\n")) {
    const l = bruta.trim();
    if (!l) continue;
    if (l === "$" || l === "!") { cab = null; continue; }
    let m;
    if ((m = l.match(/^vlan list (.+)$/))) { for (const v of vlansDeTexto(m[1])) vl(Number(v)); if (!cab) cab = l; continue; }
    // "interface X" sempre abre bloco (às vezes vem colado no bloco anterior, sem "$")
    if (!cab || /^interface \S+$/.test(l)) { cab = l; if ((m = l.match(/^vlan (\d+)$/))) vl(Number(m[1])); continue; }
    if ((m = cab.match(/^vlan (\d+)$/)) && (m = [m[1], l.match(/^(name|description) (.+)$/)]) && m[1]) { if (m[1][2] !== "********") vl(Number(m[0])).descricao = m[1][2]; continue; }
    const pi = cab.match(/^interface (\S+)$/);
    if (pi && UPLINK_ZTE.test(pi[1])) {
      const p = pt(pi[1]);
      if ((m = l.match(/^description (.+)$/))) p.descricao = m[1];
      else if (l === "shutdown") p.desligada = true;
      else if ((m = l.match(/^switchport mode (\S+)/))) p.modo = m[1];
      else if ((m = l.match(/^switchport vlan (\S+) (tag|untag)\b/))) for (const v of vlansDeTexto(m[1])) p[m[2]].add(Number(v));
    } else if (pi && /^vport-/i.test(pi[1]) && (m = l.match(/^service-port \d+ .*\bvlan (\d+)\b/))) onus[m[1]] = (onus[m[1]] || 0) + 1;
  }
  return { vlans: [...vlans.values()], portas: [...portas.values()], onus };
}
function lerZteBrief(txt) {
  const e = {};
  for (const l of String(txt || "").split("\n")) {
    const m = l.match(/^\s*(\S+)\s+\S+\s+\S+\s+(\d+)\s+(up|down)\s+(up|down)\s+(up|down)\b/i);
    if (m && UPLINK_ZTE.test(m[1])) e[m[1]] = { mbps: Number(m[2]), admin: m[3].toLowerCase(), status: m[4].toLowerCase() };
  }
  return e;
}
// Nokia ISAM (Tumiritinga, 02/12/2026): "info configure vlan flat" -> "configure vlan id 401 mode residential-bridge name "Dados PON 1" ...";
//   "info configure service flat" (vem em árvore): "vpls 401 customer 1 v-vpls vlan 401 create" / "description ..." /
//   "sap nt-a:eth:1:401 create" (uplink) e "sap lt:1/1/1:401 create" (placa PON, não é uplink);
//   "show port": "nt-a:eth:1  Up  Yes  Up  9212 9212  -  accs dotq xcme" (admin, link, estado, MTU);
//   ONUs: "configure bridge port 1/1/1/1/2/1/1 vlan-id 401" (uma por porta de ONT).
function lerNokiaVlans(vlanCfg, svc, port, bridge) {
  const vlans = new Map(), portas = new Map(), onus = {};
  for (const m of String(vlanCfg || "").matchAll(/^\s*configure vlan id (\d+)\b(?:.*?\bname "([^"]*)")?/gm)) vlans.set(Number(m[1]), { vlan: Number(m[1]), descricao: m[2] || "" });
  let cur = null;
  for (const bruta of String(svc || "").replace(/\r/g, "").split("\n")) {
    const l = bruta.trim();
    let m;
    if ((m = l.match(/^vpls \d+ .*?\bvlan (\d+)\b/))) { cur = Number(m[1]); if (!vlans.has(cur)) vlans.set(cur, { vlan: cur, descricao: "" }); continue; }
    if (/^(ies|vprn|epipe|customer|mirror) /.test(l)) { cur = null; continue; }
    if (cur == null) continue;
    if ((m = l.match(/^description "([^"]*)"/)) && !vlans.get(cur).descricao) vlans.get(cur).descricao = m[1];
    else if ((m = l.match(/^sap (\S+):(\d+|\*) create$/)) && !/^lt:/.test(m[1])) {
      if (!portas.has(m[1])) portas.set(m[1], { nome: m[1], descricao: "", desligada: false, modo: null, tag: new Set(), untag: new Set() });
      portas.get(m[1]).tag.add(cur);
    }
  }
  const estado = {};
  for (const m of String(port || "").matchAll(/^\s*(nt-[ab]:(?:eth|xfp|sfp)\S*|lag-\d+)\s+(Up|Down)\s+(Yes|No)\s+(Up|Down)\s+(\d+)/gim)) {
    estado[m[1]] = { admin: m[2].toLowerCase(), status: m[4].toLowerCase(), mtu: Number(m[5]) };
    if (!portas.has(m[1])) portas.set(m[1], { nome: m[1], descricao: "", desligada: false, modo: null, tag: new Set(), untag: new Set() });
  }
  for (const m of String(bridge || "").matchAll(/^\s*[\-\\|/ ]*configure bridge port \S+ vlan-id (\d+)\b/gm)) onus[m[1]] = (onus[m[1]] || 0) + 1;
  return { vlans: [...vlans.values()], portas: [...portas.values()], onus, estado };
}
// Uma sessão; cache de 2 min (a aba Uplinks e a aba VLANs usam o mesmo)
function zteNokiaLer(o, forcar) {
  return guardado(`${o.id}:vlans-${o.tipo}`, 120000, forcar, () => olts.sessaoCli(o.id, async (s) => {
    if (o.tipo === "zte") {
      const r = lerZteVlans(await rodar(s, "show running-config", { ms: 240000 }));
      r.estado = lerZteBrief(await rodar(s, "show interface brief", { ms: 60000 }));
      return r;
    }
    s.promptRe = new RegExp(s.promptRe.source.replace("{0,40}", "{0,160}"));
    await rodar(s, "environment inhibit-alarms mode batch", { ms: 30000 });
    return lerNokiaVlans(await rodar(s, "info configure vlan flat", { ms: 120000 }), await rodar(s, "info configure service flat", { ms: 120000 }),
      await rodar(s, "show port", { ms: 60000 }), await rodar(s, "info configure bridge flat", { ms: 120000 }));
  }));
}
async function vlansZteNokia(o, forcar) {
  const r = await zteNokiaLer(o, forcar);
  const porVlan = {};
  for (const p of r.portas) for (const v of new Set([...p.tag, ...p.untag])) (porVlan[v] = porVlan[v] || []).push(p.nome);
  const fonte = o.tipo === "zte" ? "show running-config e show interface brief" : "info configure vlan/service/bridge e show port";
  return {
    suportado: true, podeCriar: false, formulario: o.tipo, em: new Date().toISOString(), fonte,
    avisos: r.vlans.length ? [] : ["Nenhuma VLAN reconhecida na configuração da OLT."],
    uplinks: r.portas.map((p) => ({ fsp: p.nome, nome: p.nome, status: (r.estado[p.nome] || {}).status || null, descricao: p.descricao, modo: p.modo })),
    vlans: r.vlans.sort((a, b) => a.vlan - b.vlan).map((x) => ({ vlan: x.vlan, descricao: x.descricao, tipo: "", atributo: "",
      servicePorts: r.onus[x.vlan] || 0, uplinks: (porVlan[x.vlan] || []).sort() })),
  };
}
async function uplinksZteNokia(o, r, forcar) {
  if (!o.temSenha) { r.avisos.push("Cadastre usuário e senha Telnet da OLT para ler as portas."); return r; }
  let v;
  try { v = await zteNokiaLer(o, forcar); } catch (e) { r.avisos.push("Telnet: " + e.message); return r; }
  for (const p of v.portas) {
    const e = v.estado[p.nome] || {};
    const tag = [...p.tag].sort((a, b) => a - b), untag = [...p.untag].filter((x) => !p.tag.has(x));
    r.uplinks.push({ fsp: p.nome, nome: p.nome, descricao: p.descricao, admin: e.admin ? (e.admin === "up" ? "ligada" : "desligada") : (p.desligada ? "desligada" : null),
      status: e.status || null, mtu: e.mtu ?? null, mbps: e.mbps ?? null, modo: p.modo ? MODO_NOME[p.modo] || p.modo : null,
      vlans: [...tag.map((x) => ({ vlan: x, modo: "tag" })), ...untag.map((x) => ({ vlan: x, modo: "untag" }))].sort((a, b) => a.vlan - b.vlan), vlansTxt: faixas(tag) });
  }
  r.uplinks.sort((a, b) => a.nome.localeCompare(b.nome, "pt", { numeric: true }));
  return r;
}

// Cianet EPON (OLT SERTAO da Superi, 02/12/2026): a CLI só tem "show vlan"/"show trunk". "show vlan":
//   "VLAN-1:" e, embaixo, "    GE-1   untagged" (uma linha por porta); "show trunk" veio vazio.
function lerCianetVlan(txt) {
  const vlans = [];
  let cur = null, m;
  for (const l of String(txt || "").replace(/\r/g, "").split("\n")) {
    if ((m = l.match(/^\s*VLAN-(\d+)\s*:/i))) { cur = { vlan: Number(m[1]), portas: [] }; vlans.push(cur); }
    else if (cur && (m = l.match(/^\s*(GE-\d+|PON-?\d+|\S+-\d+)\s+(tagged|untagged)\b/i))) cur.portas.push({ porta: m[1], modo: m[2].toLowerCase() === "tagged" ? "tag" : "untag" });
  }
  return vlans;
}
async function vlansCianet(o, forcar) {
  const v = await guardado(`${o.id}:vlans-cianet`, 120000, forcar, () => olts.sessaoCli(o.id, (s) => rodar(s, "show vlan", { ms: 60000 })));
  const lista = lerCianetVlan(v);
  const portas = [...new Set(lista.flatMap((x) => x.portas.map((p) => p.porta)))];
  return {
    suportado: true, podeCriar: false, formulario: "cianet", em: new Date().toISOString(), fonte: "show vlan",
    avisos: lista.length ? [] : ["\"show vlan\" sem VLANs reconhecidas."],
    uplinks: portas.map((p) => ({ fsp: p, nome: p, status: null, descricao: "", modo: null })),
    vlans: lista.map((x) => ({ vlan: x.vlan, descricao: "", tipo: "", atributo: x.portas.every((p) => p.modo === "untag") ? "sem tag" : "",
      servicePorts: null, uplinks: x.portas.map((p) => `${p.porta}${p.modo === "tag" ? " (tag)" : ""}`) })),
  };
}

// ---------- C-DATA EPON FD1204 (firmware V1.4.1; Infonet, conferido em 14/12/2026) ----------
// Telnet (modo config): "show board" (Slot-ID Name Plugged-Time Status), "show ddm-info all" (óptica das PONs:
// "0/0 pon1  53.1  3.28  14  6.00  -"), "show vlan all" (blocos "Vlan-ID: 150 ..." com Untagged-/Tagged-Ports,
// portas ge0/0/1, xge0/0/1, pon0/0/1, lag1) e, em "interface ge 0/0" / "interface xge 0/0", "show port state all"
// ("ge0/0/1 absence 1 enable 1000 full off enable enable on 1526": Pvid, Speed, Enable, Link, Frame Max).
// SNMP IF-MIB: ifName das uplinks é a descrição dada pelo provedor ("LINK", "LIVRE"), na ordem ge0/0/1..4, xge0/0/1..2.
function lerCdataBoard(txt) {
  const out = [];
  for (const l of String(txt).split("\n")) {
    const m = l.match(/^\s*(\d+)\s+(\S+)\s+(\d+:\d+:\d+:\d+|--)\s+(\S+)/);
    if (m) out.push({ slot: Number(m[1]), placa: m[2], ligada: m[3], status: m[4] });
  }
  return out;
}
function lerCdataDdm(txt) {
  const out = {};
  for (const l of String(txt).split("\n")) {
    const m = l.match(/(\d+\/\d+)\s+pon(\d+)\s+(-?[\d.]+)\s+[\d.]+\s+[\d.]+\s+(-?[\d.]+)/i);
    if (m) out[`${m[1]}/${m[2]}`] = { temp: Number(m[3]), tx: Number(m[4]) };
  }
  return out;
}
function lerCdataVlans(txt) {
  const vlans = [];
  let cur = null, modo = null;
  for (const l of String(txt).split("\n")) {
    let m;
    if ((m = l.match(/Vlan-ID:\s*(\d+)(?:\s+Vlan-Name:\s*(\S+))?/i))) { cur = { vlan: Number(m[1]), nome: m[2] || "", portas: [] }; vlans.push(cur); modo = null; continue; }
    if (!cur) continue;
    if (/Untagged-Ports/i.test(l)) modo = "untag"; else if (/Tagged-Ports/i.test(l)) modo = "tag";
    if (modo) for (const p of l.replace(/^.*Ports:/i, "").match(/\b(?:x?ge|pon)\d+\/\d+\/\d+|\blag\w+/gi) || []) cur.portas.push({ porta: p.toLowerCase(), modo });
  }
  return vlans;
}
function lerCdataPortas(txt) {
  const out = [];
  for (const l of String(txt).split("\n")) {
    const m = l.match(/\b((?:x?ge)\d+\/\d+\/\d+)\s+(\S+)\s+(\d+)\s+\S+\s+(\d+|auto|-+)\s+\S+\s+\S+\s+\S+\s+(enable|disable)\s+(on|off)\s+(\d+)/i);
    if (m) out.push({ porta: m[1].toLowerCase(), optica: m[2], pvid: Number(m[3]), mbps: /^\d+$/.test(m[4]) ? Number(m[4]) : null,
      admin: m[5] === "enable" ? "ligada" : "desligada", status: m[6] === "on" ? "up" : "down", mtu: Number(m[7]) });
  }
  return out;
}
const cdataLer = (o, forcar) => guardado(`${o.id}:cdata`, 120000, forcar, () => olts.sessaoCli(o.id, async (s) => {
  const r = {};
  await rodar(s, "config");
  r.board = await rodar(s, "show board");
  r.ddm = await rodar(s, "show ddm-info all");
  r.vlans = await rodar(s, "show vlan all", { ms: 60000 });
  r.portas = "";
  for (const i of ["ge", "xge"]) {
    const e = await rodar(s, `interface ${i} 0/0`);
    if (erroDe(e)) continue;
    r.portas += "\n" + await rodar(s, "show port state all");
    await rodar(s, "exit");
  }
  return r;
}));
async function slotsCdata(o, forcar) {
  const r = await cdataLer(o, forcar);
  const placas = lerCdataBoard(r.board);
  return { suportado: true, em: new Date().toISOString(), versao: null, avisos: placas.length ? [] : ["\"show board\" sem placas reconhecidas."],
    slots: placas.map((p) => ({ slot: p.slot, placa: p.placa, status: p.status, sub: "", papel: "Principal", funcao: "Controladora + PON (EPON) + uplink",
      portas: null, sw: null, pon: true, podeReiniciar: false })) };
}
async function uplinksCdata(o, r, forcar) {
  if (!o.temSenha) { r.avisos.push("Cadastre usuário e senha Telnet da OLT para ler as portas."); return r; }
  let c;
  try { c = await cdataLer(o, forcar); } catch (e) { r.avisos.push("Telnet: " + e.message); return r; }
  const portas = lerCdataPortas(c.portas), vlans = lerCdataVlans(c.vlans);
  // Descrição pelo IF-MIB (ifName = texto do provedor), na mesma ordem das portas
  let nomes = [];
  try { if (o.temCommunity) nomes = (await olts.snmpColunas(o.id, [IF.nome], 100))[IF.nome].filter((vb) => !/^pon/i.test(String(vb.value))).map((vb) => String(vb.value).trim()); } catch {}
  const usaNomes = nomes.length === portas.length;
  portas.forEach((p, i) => {
    const lista = vlans.flatMap((v) => v.portas.filter((x) => x.porta === p.porta).map((x) => ({ vlan: v.vlan, modo: x.modo })));
    const tag = lista.filter((x) => x.modo === "tag").map((x) => x.vlan);
    r.uplinks.push({ fsp: p.porta, nome: p.porta, descricao: usaNomes ? nomes[i] : "", admin: p.admin, status: p.status,
      mtu: p.mtu, mbps: p.status === "up" ? p.mbps : null, hardware: /^absence$/i.test(p.optica) ? null : p.optica,
      modo: modoPorta(tag, p.pvid), nativa: p.pvid, vlans: lista.sort((a, b) => a.vlan - b.vlan), vlansTxt: faixas(tag) });
  });
  if (!portas.length) r.avisos.push("\"show port state all\" sem portas reconhecidas.");
  return r;
}
async function vlansCdata(o, forcar) {
  const c = await cdataLer(o, forcar);
  const lista = lerCdataVlans(c.vlans);
  // ge antes de xge; dentro de cada uma, pelo número
  const ordem = (a, b) => (/^xge/.test(a) ? 1 : 0) - (/^xge/.test(b) ? 1 : 0) || cmpFsp(a, b);
  const ups = [...new Set(lista.flatMap((v) => v.portas.map((p) => p.porta)).filter((p) => /^x?ge/.test(p)))].sort(ordem);
  return {
    suportado: true, podeCriar: false, formulario: "cdata", em: new Date().toISOString(), fonte: "show vlan all",
    avisos: lista.length ? [] : ["\"show vlan all\" sem VLANs reconhecidas."],
    uplinks: ups.map((p) => ({ fsp: p, nome: p, status: null })),
    vlans: lista.map((v) => {
      const pons = v.portas.filter((p) => /^pon/.test(p.porta));
      return { vlan: v.vlan, descricao: v.nome && v.nome !== `vlan${v.vlan}` ? v.nome : "", tipo: pons.length ? `PON: ${pons.map((p) => p.porta.replace(/^pon/, "")).join(", ")}` : "",
        atributo: "", servicePorts: null, uplinks: v.portas.filter((p) => /^x?ge/.test(p.porta)).sort((a, b) => ordem(a.porta, b.porta)).map((p) => `${p.porta}${p.modo === "tag" ? " (tag)" : ""}`) };
    }),
  };
}

// ---------- FiberHome AN5516 (placas RP700/RP1000/RP1200): só SNMP, tabelas próprias 5875.800.3.9 ----------
// Conferido em 2 OLTs reais (21/12/2026) com "showcard". Não varrer o IF-MIB dela: tem uma linha por porta de cada ONU
// (milhares) e a gerência já travou. Índice da PON = slot·2^25 + PON·2^19; nomes "PON 1/1", "XFP 19/2".
const FH = "1.3.6.1.4.1.5875.800.3.9";
const ehFh = (o) => olts.ehFh(o.tipo);
const FH_COL = {
  placa: `${FH}.2.1.1.4`, versao: `${FH}.2.1.1.3`, ok: `${FH}.2.1.1.5`, portas: `${FH}.2.1.1.6`, // por slot
  ctlVersao: `${FH}.8.1.1.2`, ctlPlaca: `${FH}.8.1.1.3`, ctlOk: `${FH}.8.1.1.4`, // controladoras (slots 9 e 10)
  pon: `${FH}.3.4.1.2`, ponTx: `${FH}.3.4.1.8`, ponTemp: `${FH}.3.4.1.11`, // centésimos de dBm e de °C (0 = sem módulo)
  up: `${FH}.3.5.1.2`, upTx: `${FH}.3.5.1.7`, upRx: `${FH}.3.5.1.8`, upTemp: `${FH}.3.5.1.9`, // -4000 = sem sinal
};
const fhLer = (o, forcar) => guardado(`${o.id}:fh`, 120000, forcar, async () => {
  if (!o.temCommunity) throw bad("Cadastre a community SNMP da OLT.");
  const t = await olts.snmpColunas(o.id, Object.values(FH_COL), 200), r = {};
  for (const [k, oid] of Object.entries(FH_COL)) r[k] = new Map(t[oid].map((vb) => [Number(vb.oid.split(".").pop()), vb.value]));
  // Estado das PONs e uplinks: só os índices deles (os uplinks vêm primeiro no IF-MIB)
  const ups = new Set(r.up.values());
  const ifs = [...r.pon].map(([i, n]) => [i, n]);
  for (const vb of await olts.snmpWalk(o.id, IF.descr, r.up.size + 8)) if (ups.has(vb.value)) ifs.push([Number(vb.oid.split(".").pop()), vb.value]);
  const get = async (oid) => new Map((await olts.snmpGetLote(o.id, ifs.map(([i]) => `${oid}.${i}`))).map((vb, n) => [ifs[n][1], vb.value]));
  r.oper = await get(IF.oper); r.mbps = await get(IF.mbps); r.mtu = await get(IF.mtu);
  return r;
});
const fhCem = (v, min) => (typeof v === "number" && v > min && v !== 0 ? v / 100 : null);
async function slotsFh(o, forcar) {
  const r = await fhLer(o, forcar);
  const linha = (slot, placa, ok, versao, papel, funcao, portas) => ({ slot, placa: placa || "configurada, ausente", status: ok === 1 ? "Normal" : "Ausente",
    sub: "", papel, funcao, portas: portas || null, sw: ok === 1 && versao ? String(versao) : null, pon: /^PON/.test(funcao), podeReiniciar: false });
  const pons = new Set([...r.pon.keys()].map((i) => i >>> 25));
  const l = [...r.placa].map(([s, p]) => linha(s, p, r.ok.get(s), r.versao.get(s), "", pons.has(s) ? "PON (GPON)" : s >= 19 && s <= 20 ? "Uplink" : "", r.portas.get(s)));
  const ctl = [...r.ctlPlaca].filter(([s, p]) => p || r.ctlOk.get(s) === 1);
  for (const [s, p] of ctl) l.push(linha(s, p, r.ctlOk.get(s), r.ctlVersao.get(s), "", "Controladora", null));
  return { suportado: true, em: new Date().toISOString(), versao: null,
    avisos: [l.length ? "" : "A OLT não listou as placas por SNMP.", olts.fhTipoErrado(o.tipo, [...r.ctlPlaca.values()])].filter(Boolean), slots: l.sort((a, b) => a.slot - b.slot) };
}
async function uplinksFh(o, r, forcar) {
  let c;
  try { c = await fhLer(o, forcar); } catch (e) { r.avisos.push("SNMP: " + e.message); return r; }
  for (const [i, nome] of c.up) {
    const status = OPER[c.oper.get(nome)] || null, mtu = c.mtu.get(nome), mbps = c.mbps.get(nome);
    r.uplinks.push({ fsp: normFsp(nome), nome, descricao: "", admin: null, status, mtu: typeof mtu === "number" ? mtu : null,
      mbps: status === "up" && mbps > 0 ? mbps : null, tx: fhCem(c.upTx.get(i), -4000), rx: fhCem(c.upRx.get(i), -4000), temp: fhCem(c.upTemp.get(i), 0) });
  }
  r.avisos.push(olts.FH_CLI[o.tipo] ? "As VLANs de cada uplink estão na aba VLANs." : `VLANs das uplinks: ainda não lidas para ${o.tipoNome}.`);
  r.uplinks.sort((a, b) => cmpFsp(a.fsp, b.fsp));
  return r;
}

// VLANs pela CLI, na sessão aberta (raiz da CLI): faixas de serviço com as uplinks por onde passam.
// Na RP1200 as uplinks vêm de cada porta; faixa que está na porta mas não é serviço entra com servico = false.
async function vlansFhCli(o, s) {
  await rodar(s, "cd vlan");
  const novo = o.tipo === "fh_an5516_rp1200";
  const t = await rodar(s, novo ? "show service_vlan all" : "show service vlan");
  if (erroDe(t)) throw bad(`A OLT não aceitou o comando da ${o.tipoNome}: confira o tipo no cadastro (${erroDe(t)}).`);
  const faixas = fhcli.lerFaixas(t).map((x) => ({ ...x, servico: true }));
  // O que passa em cada uplink, como a OLT informa
  const portas = novo ? [] : faixas.flatMap((x) => x.uplinks.map((u) => ({ ...u, ini: x.ini, fim: x.fim })));
  if (novo) {
    // Uplinks: slots 19 e 20, até 6 portas (porta inexistente não traz faixa). Sem SNMP aqui: ele espera a mesma fila desta sessão
    for (const sl of [19, 20]) for (let p = 1; p <= 6; p++) {
      const porta = `${sl}/${p}`;
      for (const f of fhcli.lerPortaVlan(await rodar(s, `show port_vlan slot ${sl} port ${p}`))) {
        portas.push({ porta, ...f });
        const dentro = faixas.filter((x) => x.ini <= f.fim && x.fim >= f.ini);
        if (!dentro.length) faixas.push({ nome: "", tipo: "", ini: f.ini, fim: f.fim, servico: false, uplinks: [{ porta, modo: f.modo }] });
        else for (const x of dentro) x.uplinks.push({ porta, modo: f.modo, parte: f.ini > x.ini || f.fim < x.fim });
      }
    }
  }
  await rodar(s, "cd ..");
  return Object.assign(faixas, { portas });
}
async function vlansFh(o, forcar) {
  // 10 min: na RP1200 a leitura das ONUs leva ~1 s por PON (só as PONs com ONU, uma por vez, para não prender a gerência)
  const r = await guardado(`${o.id}:vlans-${o.tipo}`, 600000, forcar, () => olts.sessaoCli(o.id, async (s) => {
    const faixas = await vlansFhCli(o, s), novo = o.tipo === "fh_an5516_rp1200", pastas = novo ? ["onu", "lan"] : ["epononu", "qinq"];
    const pons = Object.keys(oltcoleta.onusPorPon(o.id).pons).filter((k) => /^\d+\/\d+$/.test(k)).sort(cmpFsp);
    const alvos = novo && pons.length ? pons.map((k) => k.split("/")) : [["all", "all"]];
    for (const p of pastas) await rodar(s, `cd ${p}`);
    const servicos = [];
    for (const [sl, p] of alvos) servicos.push(...fhcli.lerServicos(await rodar(s, `show onufe_service slot ${sl} ${olts.FH_CLI[o.tipo].pon} ${p} onu all`, { ms: 60000 })));
    for (const _ of pastas) await rodar(s, "cd ..");
    return { em: new Date().toISOString(), faixas, servicos };
  }));
  const ups = new Map(r.faixas.flatMap((x) => x.uplinks.map((u) => [u.porta, { fsp: u.porta, nome: u.porta, status: null }])));
  try { if (o.temCommunity) for (const u of (await uplinks(o.id, false)).uplinks) ups.set(normFsp(u.fsp), { fsp: normFsp(u.fsp), nome: u.nome, status: u.status }); } catch {}
  const usadas = new Map();
  for (const x of r.servicos) {
    const u = usadas.get(x.vlan) || { onus: new Set(), pons: {}, transp: 0 };
    u.onus.add(`${x.fsp}:${x.id}`);
    (u.pons[x.fsp] = u.pons[x.fsp] || new Set()).add(x.id);
    if (/^tran/i.test(x.modo)) u.transp++;
    usadas.set(x.vlan, u);
  }
  const nomes = (l) => l.map((u) => `${u.porta}${u.modo === "tag" ? " (tag)" : ""}${u.parte ? " (parte)" : ""}`);
  const nasPons = (u) => `PON: ${Object.entries(u.pons).sort((a, b) => cmpFsp(a[0], b[0])).map(([k, l]) => `${k} (${l.size})`).join(", ")}`;
  const lista = r.faixas.map((x) => {
    const n = x.fim - x.ini + 1, dela = [...usadas].filter(([v]) => v >= x.ini && v <= x.fim);
    return { vlan: x.ini, ate: x.fim, descricao: x.nome, tipo: n === 1 && dela.length ? nasPons(dela[0][1]) : x.tipo, atributo: `${x.servico ? "serviço" : "só na uplink"}${n > 1 ? `, ${n} VLANs` : ""}`,
      servicePorts: new Set(dela.flatMap(([, u]) => [...u.onus])).size, uplinks: nomes(x.uplinks) };
  });
  const semUplink = [];
  for (const [v, u] of usadas) {
    const f = r.faixas.filter((x) => v >= x.ini && v <= x.fim);
    if (!f.some((x) => x.uplinks.length)) semUplink.push(v);
    if (f.some((x) => x.ini === x.fim)) continue;
    lista.push({ vlan: v, descricao: "", tipo: nasPons(u), atributo: `em uso${u.transp ? `, ${u.transp} transparente(s)` : ""}`, servicePorts: u.onus.size, uplinks: nomes(f.flatMap((x) => x.uplinks)) });
  }
  const comServico = new Set(r.servicos.map((x) => `${x.fsp}:${x.id}`));
  const semServico = r.servicos.length ? oltcoleta.todasOnus().map(([, x]) => x).filter((x) => x.olt === o.id && !comServico.has(x.index)).map((x) => x.index) : [];
  const paradas = r.faixas.filter((x) => !x.uplinks.length).map((x) => `${x.nome} (${x.ini}${x.fim > x.ini ? ` a ${x.fim}` : ""})`);
  return {
    suportado: true, podeCriar: true, umaUplink: o.tipo !== "fh_an5516_rp1200", formulario: "fiberhome", em: r.em, fonte: "VLANs de serviço, portas uplink e serviço de cada ONU", contagem: usadas.size,
    avisos: [r.faixas.length ? "" : "A OLT não listou VLANs de serviço.",
      semUplink.length ? `VLANs usadas por ONUs que não passam por nenhuma uplink: ${semUplink.sort((a, b) => a - b).join(", ")}. Esses clientes podem estar sem internet.` : "",
      semServico.length ? `${semServico.length} ONU(s) sem VLAN na porta LAN (podem usar VEIP ou estar sem serviço): ${semServico.slice(0, 20).join(", ")}${semServico.length > 20 ? "…" : ""}.` : "",
      paradas.length ? `Faixas de serviço sem uplink: ${paradas.join(", ")}.` : ""].filter(Boolean),
    uplinks: [...ups.values()].sort((a, b) => cmpFsp(a.fsp, b.fsp)),
    // A faixa vem antes das VLANs em uso dela
    vlans: lista.sort((a, b) => a.vlan - b.vlan || (b.ate || 0) - (a.ate || 0)),
  };
}

async function vlans(id, forcar) {
  const o = oltPublica(id);
  if (o.tipo === "cianet_epon" && o.temSenha) return vlansCianet(o, forcar);
  if (o.tipo === "cdata_epon" && o.temSenha) return vlansCdata(o, forcar);
  if (olts.FH_CLI[o.tipo] && o.temSenha) return vlansFh(o, forcar);
  if (ehVsol(o) && o.temSenha) return vlansVsol(o, forcar);
  if ((o.tipo === "zte" || o.tipo === "nokia") && o.temSenha) return vlansZteNokia(o, forcar);
  if (!olts.ehHuawei(o.tipo)) return { suportado: false, motivo: `As VLANs ainda não são lidas para ${o.tipoNome}.` };
  if (!o.temSenha) return { suportado: false, motivo: "Cadastre usuário e senha Telnet da OLT para ler as VLANs." };
  const hv = (await huaweiLer(o, ["vlans"], forcar)).vlans;
  const porVlan = {};
  for (const [porta, lista] of Object.entries(hv.cfg.portas)) for (const v of lista) (porVlan[v] = porVlan[v] || []).push(porta);
  const todas = new Map(hv.lista.map((x) => [x.vlan, { ...x }]));
  for (const [v, c] of Object.entries(hv.cfg.vlans)) if (!todas.has(Number(v))) todas.set(Number(v), { vlan: Number(v), tipo: c.tipo, servicePorts: null });
  let ups = [];
  try { if (o.temCommunity) ups = (await ifTabela(o, false)).filter((x) => x.classe === "uplink").map((x) => ({ fsp: normFsp(x.fsp), nome: x.nome, status: x.status })); } catch {}
  for (const k of Object.keys(hv.cfg.portas)) if (!ups.some((u) => u.fsp === k)) ups.push({ fsp: k, nome: `ethernet${k}`, status: null });
  return {
    suportado: true, podeCriar: true, formulario: "huawei", em: new Date().toISOString(), avisos: hv.avisos,
    uplinks: ups.sort((a, b) => cmpFsp(a.fsp, b.fsp)),
    vlans: [...todas.values()].sort((a, b) => a.vlan - b.vlan).map((x) => ({
      ...x, descricao: (hv.cfg.vlans[x.vlan] || {}).descricao || (hv.cfg.vlans[x.vlan] || {}).nome || "",
      uplinks: (porVlan[x.vlan] || []).sort(cmpFsp),
    })),
  };
}

// ---------- Escrita (Huawei) ----------
// Cada ação abre a sua sessão, roda só comandos montados aqui (nada vem pronto do navegador) e devolve a saída.
// V-SOL: configure terminal / vlan N / description / exit / interface gigabitethernet 0/P / switchport hybrid vlan N tagged|untagged
// / exit ... / exit / write. Comandos conferidos na ajuda da CLI da Córrego Preto (02/12/2026); só portas em modo hybrid.
async function criarVlanVsol(o, dados, usuario) {
  const vlan = Number(dados.vlan);
  if (!Number.isInteger(vlan) || vlan < 2 || vlan > 4094) throw bad("VLAN deve ser um número de 2 a 4094.");
  const descricao = String(dados.descricao || "").trim();
  if (descricao && !/^[\w.\-]{1,32}$/.test(descricao)) throw bad("Descrição: até 32 letras, números, ponto, hífen ou sublinhado (sem espaço).");
  const modoTag = dados.tipo === "untagged" ? "untagged" : "tagged";
  const pedidas = [...new Set((Array.isArray(dados.uplinks) ? dados.uplinks : []).map(normFsp))];
  if (pedidas.some((u) => !/^\d+\/\d+$/.test(u))) throw bad("Interface inválida.");
  const v = await vsolLer(o, true, false);
  const jaExiste = !!v.cfg.vlans[vlan];
  for (const u of pedidas) {
    const p = v.cfg.portas[u];
    if (!p) throw bad(`A interface ${u} não é uma porta ethernet desta OLT.`);
    if (p.modo && p.modo !== "hybrid") throw bad(`A interface GE${u} está em modo ${p.modo}: o portal só marca VLAN em porta hybrid.`);
  }
  if (jaExiste && !pedidas.length) throw bad(`A VLAN ${vlan} já existe nesta OLT.`);
  const passos = [];
  const res = await olts.sessaoCli(o.id, async (s) => {
    const cmd = async (c, opt) => { const t = await rodar(s, c, opt); passos.push({ comando: c, saida: t.trim().slice(0, 600), erro: erroDe(t) }); return t; };
    await cmd("configure terminal");
    if (!/\(config/i.test(s.ultimoPrompt || "")) return { ok: false };
    const pConfig = s.ultimoPrompt;
    const cv = await cmd(`vlan ${vlan}`);
    if (erroDe(cv)) return { ok: false };
    // "vlan N" entra no submodo da VLAN (prompt muda); só então a descrição e o "exit" (senão o exit sairia do config)
    if (s.ultimoPrompt !== pConfig) {
      if (descricao) await cmd(`description ${descricao}`);
      await cmd("exit");
    } else if (descricao) passos.push({ comando: `description ${descricao}`, saida: "não enviada: a OLT não entrou no modo da VLAN", erro: null });
    for (const u of pedidas) {
      const e = await cmd(`interface gigabitethernet ${u}`);
      if (erroDe(e) || !/config-if/i.test(s.ultimoPrompt || "")) continue;
      await cmd(`switchport hybrid vlan ${vlan} ${modoTag}`);
      await cmd("exit");
    }
    await cmd("exit");
    const ok = !passos.some((p) => p.erro);
    // Só grava se tudo deu certo (com erro, a configuração fica só na memória e some se a OLT reiniciar)
    if (ok && dados.salvar !== false) await cmd("write", { ms: 120000, sim: true });
    return { ok: !passos.some((p) => p.erro), jaExiste };
  });
  esquecer(o.id);
  console.log(new Date().toISOString(), `OLT ${o.descricao} (${o.ip}): VLAN ${vlan} ${res.jaExiste ? "(já existia) " : ""}criada por ${usuario}` +
    `${pedidas.length ? ` nas interfaces ${pedidas.map((u) => "GE" + u).join(", ")} (${modoTag})` : ""}${res.ok ? "" : " — com erro: " + (passos.find((p) => p.erro) || {}).erro}`);
  return { ...res, passos };
}

async function criarVlanFh(o, dados, usuario) {
  const fhvlan = require("./fhvlan"); // aqui dentro: fhvlan.js usa este módulo
  const conhecidas = new Set((await vlans(o.id, false)).uplinks.map((u) => u.fsp));
  const fora = (Array.isArray(dados.uplinks) ? dados.uplinks : []).find((u) => !conhecidas.has(String(u)));
  if (fora) throw bad(`Porta ${fora} não é uma uplink desta OLT.`);
  if (dados.simular) return fhvlan.planejar(o, dados);
  let res;
  try { res = await fhvlan.criar(o, dados); } finally { esquecer(o.id); }
  console.log(new Date().toISOString(), `OLT ${o.descricao} (${o.ip}): VLAN ${dados.vlan}${dados.ate ? ` a ${dados.ate}` : ""} ${res.jaExiste ? "(já existia) " : ""}criada por ${usuario} na uplink ${dados.uplinks.join(", ")}${res.ok ? "" : " — com erro: " + res.motivo}`);
  return res;
}
async function criarVlan(id, dados, usuario) {
  const o = oltPublica(id);
  if (o.tipo === "vsol") return criarVlanVsol(o, dados, usuario);
  if (olts.FH_CLI[o.tipo] && o.temSenha) return criarVlanFh(o, dados, usuario);
  if (!olts.ehHuawei(o.tipo)) throw bad(`Criar VLAN ainda não é suportado para ${o.tipoNome}.`);
  const vlan = Number(dados.vlan);
  if (!Number.isInteger(vlan) || vlan < 2 || vlan > 4093) throw bad("VLAN deve ser um número de 2 a 4093.");
  const descricao = String(dados.descricao || "").trim();
  if (descricao && !/^[\w.\-]{1,32}$/.test(descricao)) throw bad("Descrição: até 32 letras, números, ponto, hífen ou sublinhado (sem espaço).");
  const tipo = ["smart", "standard", "mux"].includes(dados.tipo) ? dados.tipo : "smart";
  const uplinksPed = [...new Set((Array.isArray(dados.uplinks) ? dados.uplinks : []).map(normFsp))];
  if (uplinksPed.some((u) => !/^\d+\/\d+\/\d+$/.test(u))) throw bad("Porta uplink inválida.");
  // Só portas uplink que a OLT mostrou (nunca PON)
  if (uplinksPed.length) {
    const conhecidas = new Set((await vlans(id, false)).uplinks.map((u) => u.fsp));
    const fora = uplinksPed.find((u) => !conhecidas.has(u));
    if (fora) throw bad(`Porta ${fora} não é uma uplink desta OLT.`);
  }
  const passos = [];
  const res = await olts.sessaoCli(o.id, async (s) => {
    const cmd = async (c, opt) => { const t = await rodar(s, c, opt); passos.push({ comando: c, saida: t.trim().slice(0, 600), erro: erroDe(t) }); return t; };
    await cmd("config");
    const cv = await cmd(`vlan ${vlan} ${tipo}`);
    const jaExiste = /already exist/i.test(cv);
    if (erroDe(cv) && !jaExiste) return { ok: false };
    if (descricao) await cmd(`vlan desc ${vlan} description ${descricao}`);
    for (const u of uplinksPed) { const [f, sl, p] = u.split("/"); await cmd(`port vlan ${vlan} ${f}/${sl} ${p}`); }
    await cmd("quit");
    if (dados.salvar !== false) await cmd("save", { ms: 180000 });
    return { ok: !passos.some((p) => p.erro && !/already exist/i.test(p.erro)), jaExiste };
  });
  esquecer(o.id);
  console.log(new Date().toISOString(), `OLT ${o.descricao} (${o.ip}): VLAN ${vlan} ${res.jaExiste ? "(já existia) " : ""}criada por ${usuario}` +
    `${uplinksPed.length ? ` nas uplinks ${uplinksPed.join(", ")}` : ""}${res.ok ? "" : " — com erro: " + (passos.find((p) => p.erro) || {}).erro}`);
  return { ...res, passos };
}

async function reiniciarPlaca(id, slot, usuario) {
  const o = oltPublica(id);
  if (!olts.ehHuawei(o.tipo)) throw bad(`Reiniciar placa ainda não é suportado para ${o.tipoNome}.`);
  const sl = Number(slot);
  const atual = await slots(id, true);
  const p = atual.slots && atual.slots.find((x) => x.slot === sl);
  if (!p || !p.placa) throw bad(`Slot ${slot} sem placa nesta OLT.`);
  const passos = [];
  await olts.sessaoCli(o.id, async (s) => {
    const cmd = async (c, opt) => { const t = await rodar(s, c, opt); passos.push({ comando: c, saida: t.trim().slice(0, 600), erro: erroDe(t) }); return t; };
    await cmd("config");
    try { await cmd(`board reset 0/${sl}`, { sim: true, ms: 60000 }); }
    catch (e) {
      // Reiniciar a controladora derruba a própria sessão Telnet: é o esperado
      if (/fechada|closed/i.test(e.message)) { passos.push({ comando: `board reset 0/${sl}`, saida: "a OLT fechou a conexão (esperado ao reiniciar a controladora)" }); return; }
      throw e;
    }
    await cmd("quit").catch(() => {});
  });
  esquecer(o.id);
  const erro = (passos.find((x) => x.erro) || {}).erro;
  console.log(new Date().toISOString(), `OLT ${o.descricao} (${o.ip}): placa 0/${sl} ${p.placa} reiniciada por ${usuario}${erro ? " — erro: " + erro : ""}`);
  return { ok: !erro, placa: p.placa, passos };
}

module.exports = { slots, pons, uplinks, vlans, vlansFhCli, criarVlan, reiniciarPlaca, rodar, erroDe, lerVlanAll, lerVsolConfig, vlansDeTexto,
  _teste: { rodar, huaweiLer, lerVsolConfig, lerVsolInterface, lerZteVlans, lerZteBrief, lerNokiaVlans, lerCianetVlan, lerZteCard, lerNokiaSlot, vlansDeTexto, lerBoard, lerVersao, lerPortState, lerVlanAll, lerVlanConfig, lerOptica, faixas, modoPorta, expandir, normFsp, nomeCurto } };
