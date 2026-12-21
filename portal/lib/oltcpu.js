"use strict";
// Uso de CPU (e memória) da OLT, medido a cada coleta e guardado 7 dias em data/olt-cpu.json. Só leitura.
// Conferido em OLTs reais em 21/12/2026:
//   FiberHome RP700/RP1200 (SNMP): 5875.800.3.9.8.1.1.<col>.<slot da controladora>: .3 nome, .5 CPU e .6 memória em centésimos de %
//   ZTE C610 (Telnet): "show processor" -> placa, CPU(5s) CPU(1m) CPU(5m) Peak PhyMem FreeMem Mem
//   V-SOL (Telnet, modo config): "show sys cpu-usage" -> "Current CPU Usage: 39%" ou, nas antigas, a coluna %idle.
//     Existe no SNMP (37950.1.1.5.10.12.3), mas o agente da V-SOL já travou: aqui é só Telnet.
//   Nokia ISAM (SNMP): 637.61.1.9.29.1.1 .2 estado do medidor (0 = parado, o padrão), .4 média
//   Cianet EPON: não informa (nem CLI nem SNMP)
// Sem conferência em OLT real: Huawei (mesma tabela da temperatura, .5 CPU e .6 memória), ZTE C220 e C-DATA.
const fs = require("fs");
const path = require("path");
const olts = require("./olts");
const { USERS_FILE } = require("./env");

const FILE = path.join(path.dirname(USERS_FILE), "olt-cpu.json");
const DIAS = 7;
const NAO_INFORMA = "Esta OLT não informa o uso de CPU.";
const REPETIR_MS = 24 * 3600000; // modelo que não informa: tenta de novo uma vez por dia

let db = null;
function load() {
  if (!db) { try { db = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { db = {}; } }
  return db;
}
function save() {
  fs.writeFileSync(FILE + ".tmp", JSON.stringify(db), { mode: 0o600 });
  fs.renameSync(FILE + ".tmp", FILE);
}

const pct = (v) => (typeof v === "number" && v >= 0 && v <= 100 ? Math.round(v * 10) / 10 : null);
const semDado = (motivo) => Object.assign(new Error(motivo), { semDado: true });
const maior = (l) => (l.length ? Math.max(...l) : null);
function resumir(pontos) {
  const bons = pontos.filter((p) => p.cpu != null);
  if (!bons.length) throw semDado(NAO_INFORMA);
  return { cpu: maior(bons.map((p) => p.cpu)), mem: maior(bons.map((p) => p.mem).filter((v) => v != null)), pontos: bons };
}
async function colunas(o, base, cols) {
  const t = await olts.snmpColunas(o.id, cols.map((c) => `${base}.${c}`), 100);
  const linhas = {};
  for (const c of cols) for (const vb of t[`${base}.${c}`]) (linhas[vb.oid.slice(base.length + String(c).length + 2)] ||= {})[c] = vb.value;
  return Object.entries(linhas);
}

// ---------- Leitores de texto ----------
const lerProcessorZte = (t) => [...String(t).matchAll(/^\s*(\S+)\s+(?:MSC|SSC|N\/A)\s+\d+%\s+\d+%\s+(\d+)%\s+\d+%\s+\d+\s+\d+\s+([\d.]+)%/gm)]
  .map((m) => ({ nome: m[1], cpu: pct(+m[2]), mem: pct(+m[3]) }));
function lerCpuVsol(t) {
  const a = String(t).match(/Current CPU Usage\s*:\s*([\d.]+)\s*%/i);
  if (a) return pct(+a[1]);
  const cab = String(t).match(/^.*%idle.*$/m), media = String(t).match(/^\s*Average:\s+all\s+(.+)$/m);
  if (!cab || !media) return null;
  const livre = Number(media[1].trim().split(/\s+/).pop());
  return Number.isFinite(livre) ? pct(100 - livre) : null;
}
function lerMemVsol(t) {
  const a = String(t).match(/Current Memory Usage\s*:\s*([\d.]+)\s*%/i);
  if (a) return pct(+a[1]);
  const kb = (n) => Number((String(t).match(new RegExp(`^\\s*${n}:\\s*(\\d+)`, "m")) || [])[1]);
  const total = kb("MemTotal"), livre = kb("MemFree") + (kb("Buffers") || 0) + (kb("Cached") || 0);
  return total > 0 && Number.isFinite(livre) ? pct(100 * (1 - livre / total)) : null;
}
// Texto desconhecido: só vale linha que fala de CPU e tem uma porcentagem
function lerCpuTexto(t) {
  for (const l of String(t).split("\n")) {
    const m = /cpu/i.test(l) && !/threshold|limit|alarm/i.test(l) && l.match(/(\d+(?:\.\d+)?)\s*%/);
    if (m) return pct(+m[1]);
  }
  return null;
}

// ---------- Leitura por marca ----------
async function lerFh(o) {
  const l = await colunas(o, "1.3.6.1.4.1.5875.800.3.9.8.1.1", [3, 5, 6]);
  return resumir(l.filter(([, v]) => v[3]).map(([slot, v]) => ({ nome: `controladora ${slot}`, cpu: pct(v[5] / 100), mem: pct(v[6] / 100) })));
}
async function lerHuawei(o) {
  const l = (await colunas(o, "1.3.6.1.4.1.2011.2.6.7.1.1.2.1", [5, 6, 7]))
    .map(([k, v]) => ({ nome: `placa ${k.replace(/^0\./, "")} ${String(v[7] || "").trim()}`.trim(), cpu: pct(v[5]), mem: pct(v[6]) }));
  // O processamento da OLT é o da controladora; sem reconhecer o nome dela, vale a placa mais ocupada
  const ctl = l.filter((p) => p.cpu != null && /(MCU|SCU|MPL|MPS)/i.test(p.nome));
  return resumir(ctl.length ? ctl : l);
}
async function lerNokia(o) {
  const l = await colunas(o, "1.3.6.1.4.1.637.61.1.9.29.1.1", [2, 4]);
  const ligados = l.filter(([, v]) => v[2]);
  if (l.length && !ligados.length) throw semDado("O medidor de CPU está parado nesta Nokia (\"show system cpu-load\" = idle). Ele precisa ser iniciado na OLT.");
  return resumir(ligados.map(([k, v]) => ({ nome: `placa ${k}`, cpu: pct(v[4]), mem: null })));
}
async function lerZte(o) {
  return resumir(lerProcessorZte((await olts.lerComandos(o.id, ["show processor"])).saidas[0].saida));
}
async function lerC220(o) {
  if (o.temCommunity) {
    try { return resumir((await colunas(o, "1.3.6.1.4.1.3902.1015.2.1.1.3.1", [9])).filter(([, v]) => v[9] > 0).map(([k, v]) => ({ nome: `placa ${k}`, cpu: pct(v[9]), mem: null }))); } catch {}
  }
  return lerZte(o);
}
async function lerVsol(o) {
  const r = await olts.lerComandos(o.id, ["configure terminal", "show sys cpu-usage", "show sys mem"]);
  return resumir([{ nome: "OLT", cpu: lerCpuVsol(r.saidas[1].saida), mem: lerMemVsol(r.saidas[2].saida) }]);
}
async function lerCdata(o) {
  const r = await olts.lerComandos(o.id, ["show cpu", "show cpu-usage", "show system cpu-usage"]);
  return resumir(r.saidas.map((x) => ({ nome: "OLT", cpu: lerCpuTexto(x.saida), mem: null })));
}
function leitor(o) {
  if (olts.ehFh(o.tipo)) return o.temCommunity && lerFh;
  if (olts.ehHuawei(o.tipo)) return o.temCommunity && lerHuawei;
  if (o.tipo === "nokia") return o.temCommunity && lerNokia;
  if (!o.temSenha) return null;
  return { zte: lerZte, zte_c220: lerC220, vsol: lerVsol, vsol_gpon: lerVsol, cdata_epon: lerCdata }[o.tipo];
}

// Chamada pela coleta, depois de ler as ONUs. Falha aqui nunca atrapalha a coleta.
async function medir(o) {
  load();
  const agora = Date.now(), d = (db[o.id] ||= { pts: [] });
  if (d.tipo !== o.tipo) Object.assign(d, { tipo: o.tipo, motivo: null, tentou: 0 });
  if (d.motivo && agora - d.tentou < REPETIR_MS) return;
  const ler = leitor(o);
  try {
    if (!ler) throw semDado(o.tipo === "cianet_epon" ? NAO_INFORMA : "Falta o acesso SNMP ou Telnet no cadastro para ler a CPU.");
    const r = await ler(o);
    d.pts.push([agora, r.cpu, r.mem]);
    Object.assign(d, { pontos: r.pontos, motivo: null, erro: null });
  } catch (e) {
    // Só espera um dia o modelo que nunca informou; cadastro incompleto ou OLT que já respondeu tenta na próxima coleta
    if (e.semDado) Object.assign(d, { motivo: e.message, tentou: (ler && !d.pts.length) || o.tipo === "cianet_epon" ? agora : 0 });
    else d.erro = e.message;
  }
  const limite = agora - DIAS * 86400000;
  d.pts = d.pts.filter((p) => p[0] >= limite);
  save();
}
function serie(id, horas) {
  const d = load()[id] || { pts: [] }, h = Math.min(Math.max(Number(horas) || 24, 1), DIAS * 24);
  const ult = d.pts[d.pts.length - 1] || null, desde = Date.now() - h * 3600000;
  return { horas: h, pts: d.pts.filter((p) => p[0] >= desde), atual: ult && { em: new Date(ult[0]).toISOString(), cpu: ult[1], mem: ult[2] },
    pontos: d.pontos || [], motivo: d.motivo || null, erro: d.erro || null };
}
function limparOrfaos(ids) {
  load();
  const fora = Object.keys(db).filter((k) => !ids.has(k));
  for (const k of fora) delete db[k];
  if (fora.length) save();
}

module.exports = { medir, serie, limparOrfaos, _teste: { lerProcessorZte, lerCpuVsol, lerMemVsol, lerCpuTexto, leitor } };
