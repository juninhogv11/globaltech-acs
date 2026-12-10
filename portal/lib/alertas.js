"use strict";
// Alertas da rede (Dashboard e menu Alertas), calculados a cada leitura de OLT (oltcoleta.aoColetar):
//  - pon: porta PON que tinha cliente online e ficou com 0 online (possível rompimento de fibra ou falta de energia)
//  - energia: muitas ONUs caíram por falta de energia (dying gasp) de uma leitura para a outra na mesma OLT
//  - coleta: a leitura da OLT (Telnet e/ou SNMP) falhou coletaMin vezes seguidas (OLT fora do ar, senha, community...)
// Cada tipo tem chave liga/desliga (desligado = não gera e encerra os abertos). Guardado em data/alertas.json.
const fs = require("fs");
const path = require("path");
const { USERS_FILE } = require("./env");
const olts = require("./olts");
const oltcoleta = require("./oltcoleta");

const FILE = path.join(path.dirname(USERS_FILE), "alertas.json");
const PADRAO = { pon: true, energia: true, coleta: true, ponMin: 1, energiaMin: 5, coletaMin: 2 };
const TIPOS = ["pon", "energia", "coleta"];
const ENERGIA_HORAS = 12; // alerta de energia que não se resolve sozinho sai depois disso
const HIST = 100;

let db = null;
function load() {
  if (db) return db;
  try { db = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { db = {}; }
  db.config = { ...PADRAO, ...(db.config || {}) };
  db.ativos = db.ativos || [];
  db.historico = db.historico || [];
  db.falhas = db.falhas || {}; // olt -> leituras seguidas com erro
  return db;
}
function save() {
  fs.writeFileSync(FILE + ".tmp", JSON.stringify(db), { mode: 0o600 });
  fs.renameSync(FILE + ".tmp", FILE);
}

function abrir(a, agora) {
  const x = db.ativos.find((y) => y.id === a.id);
  if (x) { Object.assign(x, a, { inicio: x.inicio, atualizado: agora }); return; }
  db.ativos.push({ ...a, inicio: agora, atualizado: agora });
  console.log(agora, `alerta: ${a.texto}`);
}
function fechar(pred, agora, motivo) {
  const fim = db.ativos.filter(pred);
  if (!fim.length) return;
  db.ativos = db.ativos.filter((a) => !fim.includes(a));
  for (const a of fim) { const { chaves, ...r } = a; db.historico.unshift({ ...r, fim: agora, motivo }); }
  db.historico = db.historico.slice(0, HIST);
}

// antes: chave -> registro da leitura anterior; depois: registros desta leitura (só desta OLT)
function avaliar(o, antes, depois) {
  load();
  const cfg = db.config, agora = new Date().toISOString(), chave = (x) => `${o.id}|${x.index}`;
  const nome = o.descricao;

  // ---- PON sem nenhum cliente online ----
  const pons = {};
  for (const x of depois) {
    const p = oltcoleta.ponDoIndex(x.index, x.oltTipo);
    const c = (pons[p] = pons[p] || { total: 0, online: 0, energia: 0, antes: 0 });
    c.total++;
    if (x.online) c.online++; else if (x.causa === "energia") c.energia++;
    if ((antes[chave(x)] || {}).online) c.antes++;
  }
  if (cfg.pon) {
    const caidas = Object.entries(pons).filter(([, c]) => c.online === 0 && c.antes > 0 && c.total >= cfg.ponMin);
    const comCliente = Object.values(pons).filter((c) => c.online > 0 || c.antes > 0).length;
    const motivo = (c) => (c.energia >= c.total / 2 ? "falta de energia" : "rompimento");
    if (caidas.length > 1 && caidas.length === comCliente) {
      // Todas as PONs ao mesmo tempo: um alerta só (problema na OLT ou energia geral)
      const total = caidas.reduce((s, [, c]) => s + c.total, 0), energia = caidas.reduce((s, [, c]) => s + c.energia, 0);
      abrir({ id: `pon|${o.id}|*`, tipo: "pon", olt: o.id, oltNome: nome, pon: "todas", clientes: total,
        texto: `Possível ${motivo({ total, energia })} - todas as PONs - ${nome} - todos os ${total} clientes offline` }, agora);
    } else for (const [p, c] of caidas) {
      abrir({ id: `pon|${o.id}|${p}`, tipo: "pon", olt: o.id, oltNome: nome, pon: p, clientes: c.total,
        texto: `Possível ${motivo(c)} - PON ${p} - ${nome} - todos os ${c.total} clientes offline` }, agora);
    }
    // Volta: a PON tem cliente online de novo (ou sumiu da OLT)
    fechar((a) => a.tipo === "pon" && a.olt === o.id && (a.pon === "*" || a.pon === "todas"
      ? Object.values(pons).some((c) => c.online > 0)
      : !pons[a.pon] || pons[a.pon].online > 0), agora, "clientes online de novo");
  }

  // ---- Falta de energia: muitas quedas por dying gasp desde a leitura anterior ----
  if (cfg.energia) {
    const novas = depois.filter((x) => !x.online && x.causa === "energia" && (antes[chave(x)] || {}).online).map(chave);
    const id = `energia|${o.id}`, at = db.ativos.find((a) => a.id === id);
    if (at && novas.length) at.chaves = [...new Set([...at.chaves, ...novas])];
    if (!at && novas.length >= cfg.energiaMin) {
      abrir({ id, tipo: "energia", olt: o.id, oltNome: nome, chaves: novas, clientes: novas.length,
        texto: `Possível falta de energia na região da ${nome} - ${novas.length} clientes caíram sem energia (dying gasp)` }, agora);
    } else if (at) {
      // Resolve quando 80% das que caíram voltaram (ou depois de ENERGIA_HORAS)
      const por = Object.fromEntries(depois.map((x) => [chave(x), x]));
      const voltaram = at.chaves.filter((k) => !por[k] || por[k].online).length;
      at.clientes = at.chaves.length;
      at.voltaram = voltaram;
      at.texto = `Possível falta de energia na região da ${nome} - ${at.chaves.length} clientes caíram sem energia (dying gasp)${voltaram ? `, ${voltaram} já voltaram` : ""}`;
      at.atualizado = agora;
      if (voltaram >= at.chaves.length * 0.8) fechar((a) => a.id === id, agora, "clientes voltaram");
      else if (Date.now() - Date.parse(at.inicio) > ENERGIA_HORAS * 3600000) fechar((a) => a.id === id, agora, `sem retorno em ${ENERGIA_HORAS} h`);
    }
  }
  save();
}

// Cada tentativa de leitura da OLT (com ou sem sucesso)
function avaliarColeta(o, c) {
  load();
  const agora = new Date().toISOString(), id = `coleta|${o.id}`;
  if (c.ok) {
    if (db.falhas[o.id]) { delete db.falhas[o.id]; fechar((a) => a.id === id, agora, "leitura voltou"); save(); }
    return;
  }
  const n = (db.falhas[o.id] = (db.falhas[o.id] || 0) + 1);
  if (db.config.coleta && n >= db.config.coletaMin) {
    const erro = String(c.erro || "erro desconhecido").replace(/\s+/g, " ").slice(0, 160);
    abrir({ id, tipo: "coleta", olt: o.id, oltNome: o.descricao, falhas: n, erro,
      texto: `Sem leitura da OLT ${o.descricao} (Telnet/SNMP) - ${n} tentativas seguidas falharam: ${erro}` }, agora);
  }
  save();
}

function lista() {
  load();
  const ativas = new Set(olts.listar().filter((o) => o.ativo).map((o) => o.id));
  for (const id of Object.keys(db.falhas)) if (!ativas.has(id)) delete db.falhas[id];
  // OLT apagada ou com a consulta desligada: o alerta não se resolve mais pela leitura
  const velhos = db.ativos.filter((a) => !ativas.has(a.olt));
  if (velhos.length) { fechar((a) => velhos.includes(a), new Date().toISOString(), "OLT sem consulta"); save(); }
  const sem = ({ chaves, ...r }) => r;
  return { config: db.config, ativos: db.ativos.filter((a) => db.config[a.tipo]).map(sem), historico: db.historico.slice(0, 50) };
}

function configurar(b) {
  load();
  const int = (v, min, max, d) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : d; };
  const c = { pon: !!b.pon, energia: !!b.energia, coleta: b.coleta === undefined ? db.config.coleta : !!b.coleta,
    ponMin: int(b.ponMin, 1, 128, db.config.ponMin), energiaMin: int(b.energiaMin, 2, 500, db.config.energiaMin),
    coletaMin: int(b.coletaMin, 1, 50, db.config.coletaMin) };
  const agora = new Date().toISOString();
  for (const t of TIPOS) if (!c[t]) fechar((a) => a.tipo === t, agora, "alerta desligado");
  db.config = c;
  save();
  return lista();
}

function iniciar() { oltcoleta.aoColetar(avaliar); oltcoleta.aoResultado(avaliarColeta); }

module.exports = { iniciar, lista, configurar, _teste: { avaliar, avaliarColeta, reset: () => { db = null; } } };
