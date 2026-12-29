"use strict";
// API de consulta (/api/v0), no estilo do LibreNMS: só leitura, token no cabeçalho X-Auth-Token.
// Responde com o que a coleta já guardou, sem abrir sessão na OLT nem no aparelho (menos /pendentes, que lê a OLT). Não expõe IP, usuário ou senha de OLT/aparelho.
const devices = require("./devices");
const olts = require("./olts");
const oltcoleta = require("./oltcoleta");
const onunomes = require("./onunomes");
const oltregistro = require("./oltregistro");
const alertas = require("./alertas");
const tokens = require("./apitokens");

const erro = (msg, status = 400, extra = {}) => Object.assign(new Error(msg), { status, extra });
const limpo = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
// Texto de erro da leitura pode trazer o IP da OLT
const semIp = (s) => (s ? String(s).replace(/\b\d{1,3}(\.\d{1,3}){3}(:\d+)?\b/g, "(IP)") : null);
const NIVEL = { good: "bom", warn: "limite", bad: "ruim", none: "sem_leitura" };
const ESTADOS = ["online", "energia", "fibra", "offline", "off"];

// ---------- OLT e PON pelo jeito que a pessoa fala: "centro", "1" ----------
function acharOlt(v) {
  const todas = olts.listar(), q = limpo(v);
  const exata = todas.find((o) => o.id === v) || todas.filter((o) => limpo(o.descricao) === q);
  if (!Array.isArray(exata)) return exata;
  const achadas = exata.length ? exata : q ? todas.filter((o) => limpo(o.descricao).includes(q)) : [];
  if (achadas.length === 1) return achadas[0];
  if (achadas.length) throw erro(`Mais de uma OLT com "${v}". Use o nome completo ou o id.`, 409, { opcoes: achadas.map((o) => ({ id: o.id, nome: o.descricao })) });
  throw erro(`OLT "${v}" não encontrada. Veja os nomes em /api/v0/olts.`, 404);
}
// "0/1" ou só a última parte ("1"), se não houver outra igual em outra placa
function acharPon(pons, v) {
  const p = String(v).trim();
  if (pons.includes(p)) return p;
  const fim = /^\d+$/.test(p) ? pons.filter((x) => Number(x.split("/").pop()) === Number(p)) : [];
  if (fim.length === 1) return fim[0];
  if (fim.length) throw erro(`Há mais de uma PON ${p} nesta OLT. Use o nome completo.`, 409, { opcoes: fim });
  throw erro(`PON "${v}" sem ONU nesta OLT na última leitura.`, 404, { opcoes: pons });
}

// ---------- Formato das respostas ----------
const LISTA_TODA = 1e6;
const buscar = (f) => oltcoleta.listarOnus({ porPagina: LISTA_TODA, ...f }, onunomes.clienteDe);
const verOnu = (x) => ({
  olt: x.oltNome, olt_id: x.olt, pon: x.pon, onu: x.index, serial: x.sn || null, mac: x.mac || null, modelo: x.modelo || null,
  descricao: x.descricao || null, cliente: x.cliente ? { id: x.cliente.id, nome: x.cliente.nome, login: x.cliente.login } : null,
  estado: x.estado, motivo: x.estado === "online" ? null : x.motivo || null,
  sinal: x.sinal, sinal_medido_na: x.sinal === null ? null : x.sinalLado, sinal_em: x.sinal === null ? null : x.sinalEm, nivel: NIVEL[x.nivel],
  distancia_m: x.distancia, desde: x.desde, visto: x.visto,
});
const contar = (c) => ({ total: c.total, online: c.online, offline: c.total - c.online, sem_energia: c.energia, sem_fibra: c.fibra,
  sinal: { bom: c.good, limite: c.warn, ruim: c.bad, sem_leitura: c.none } });
function verOlt(o) {
  const r = oltcoleta.resumo(), c = r.coletas[o.id] || {}, s = r.status[o.id] || {};
  return { id: o.id, nome: o.descricao, tipo: o.tipoNome, consulta_ativa: !!o.ativo, onus: contar(buscar({ olt: o.id }).contagem),
    leitura: { em: c.em || null, ok: c.em ? !!c.ok : null, erro: c.ok ? null : semIp(c.erro) },
    temperatura: s.temp ?? null, ligada_ha_s: s.ligadoSeg ?? null };
}

// ---------- Rotas ----------
function listaOnus(q) {
  const f = { q: q.get("q"), estado: q.get("estado"), ordem: q.get("ordem") };
  if (f.estado && !ESTADOS.includes(f.estado)) throw erro(`estado: use ${ESTADOS.join(", ")}.`);
  if (q.get("sinal")) {
    f.sinal = (Object.entries(NIVEL).find(([, v]) => v === q.get("sinal")) || [])[0];
    if (!f.sinal) throw erro(`sinal: use ${Object.values(NIVEL).join(", ")}.`);
  }
  if (q.get("olt")) f.olt = acharOlt(q.get("olt")).id;
  if (q.get("pon")) {
    if (!f.olt) throw erro("Para filtrar por pon, informe também a olt.");
    f.pon = acharPon(buscar({ olt: f.olt }).pons, q.get("pon"));
  }
  const num = (nome, padrao, max) => {
    if (q.get(nome) === null) return padrao;
    const n = Number(q.get(nome));
    if (!Number.isInteger(n) || n < 1 || n > max) throw erro(`${nome}: use um número de 1 a ${max}.`);
    return n;
  };
  const r = buscar({ ...f, porPagina: num("limite", 100, 1000), pagina: num("pagina", 1, LISTA_TODA) });
  return { count: r.onus.length, total: r.filtradas, pagina: r.pagina, paginas: r.paginas, onus: r.onus.map(verOnu) };
}

function verPon(o, v) {
  const pon = acharPon(buscar({ olt: o.id }).pons, v), r = buscar({ olt: o.id, pon });
  return { olt: o.descricao, olt_id: o.id, pon, leitura_em: (oltcoleta.resumo().coletas[o.id] || {}).em || null, ...contar(r.contagem), count: r.onus.length, onus: r.onus.map(verOnu) };
}
function pons(o) {
  const lista = buscar({ olt: o.id }).pons.map((pon) => ({ pon, ...contar(buscar({ olt: o.id, pon }).contagem) }));
  return { olt: o.descricao, olt_id: o.id, count: lista.length, pons: lista };
}

// ONUs do cliente ou do contrato, com o sinal dos dois lados quando o aparelho também está no ACS
async function doCliente(tipo, id) {
  if (!/^\d{1,12}$/.test(id)) throw erro(`O ${tipo} é só o número.`);
  let aparelhos = [], aviso = null;
  try { aparelhos = await devices.all(); } catch { aviso = "O ACS não respondeu: só há dados da OLT."; }
  const meus = aparelhos.filter((d) => String((tipo === "cliente" ? d.sgpCliente : d.sgpContrato) || "") === id);
  const porOnu = new Map(), soltos = [];
  for (const d of meus) { const u = oltcoleta.acharOnu(d); if (u) porOnu.set(u.key, d); else soltos.push(d); }
  const onus = buscar({}).onus.filter((x) => porOnu.has(x.key) || (tipo === "cliente"
    ? String((x.cliente || {}).id ?? "") === id || String((x.aparelho || {}).cliente || "") === id
    : ((onunomes.pistas(x.descricao) || {}).contratos || []).includes(id)));
  const acs = (d) => ({ modelo: d.model || null, serial: d.serial || null, online: d.online, ultimo_contato: d.lastInform, sinal: d.rx, nivel: NIVEL[d.signal] });
  const lista = [];
  for (const x of onus) {
    const d = porOnu.get(x.key) || aparelhos.find((a) => x.aparelho && a.id === x.aparelho.id);
    const u = d ? await oltcoleta.onuDoAparelho(d) : null, i = u && u.instalacao;
    lista.push({ ...verOnu(x), sinal_na_onu: d && d.rx != null ? d.rx : x.sinalLado === "onu" ? x.sinal : null,
      sinal_na_olt: u && u.rxOlt != null ? u.rxOlt : x.sinalLado === "olt" ? x.sinal : null, instalacao: i ? i.nota : null, aparelho: d ? acs(d) : null });
  }
  if (!lista.length && !soltos.length) throw erro(`Nenhuma ONU ligada ao ${tipo} ${id}.${aviso ? " " + aviso : ""}`, aviso ? 503 : 404);
  return { [tipo]: id, count: lista.length, onus: lista, ...(soltos.length ? { aparelhos_sem_onu: soltos.map(acs) } : {}), ...(aviso ? { aviso } : {}) };
}

function verAlertas() {
  const a = alertas.lista().ativos.map((x) => ({ tipo: x.tipo, olt: x.oltNome || null, olt_id: x.olt, pon: x.pon || null, texto: semIp(x.texto), inicio: x.inicio }));
  return { count: a.length, alertas: a };
}

// ONUs pedindo autorização: lidas na OLT (só consulta). Passou de 45 s: responde "lendo" (o nginx corta em 60 s) e a leitura
// termina sozinha; o próximo pedido já pega o resultado.
const ESPERA_MS = 45000;
async function lerPendentes(o) {
  const base = { olt: o.descricao, olt_id: o.id }, nada = { count: null, lida_em: null, onus: [] };
  if (!o.ativo) return { ...base, situacao: "consulta_desligada", ...nada };
  let t;
  const r = await Promise.race([oltregistro.pendentesParaApi(o.id).catch((e) => ({ suportado: true, erro: e.message })),
    new Promise((ok) => { t = setTimeout(ok, ESPERA_MS, null); })]);
  clearTimeout(t);
  if (!r) return { ...base, situacao: "lendo", ...nada };
  if (r.erro) return { ...base, situacao: "erro", erro: semIp(r.erro), ...nada };
  if (!r.suportado || !r.em) return { ...base, situacao: "nao_suportado", ...nada }; // sem "em": Cianet que não lista as recusadas
  const onus = r.onus.map((x) => {
    const id = String(x.sn || ""), mac = /^([0-9a-f]{12}|[0-9a-f]{2}([:.-][0-9a-f]{2}){5})$/i.test(id), j = x.registrada;
    return { pon: x.fsp, serial: mac ? null : id, mac: mac ? id.replace(/[^0-9a-f]/gi, "").toLowerCase().match(/../g).join(":") : null,
      modelo: x.modelo || null, vista_em: x.quando || null, situacao: x.completar ? "autorizada_sem_nome" : "aguardando", // V-SOL GPON autoriza sozinha
      ja_registrada_em: j ? { olt: j.oltNome || null, onu: j.index, online: !!j.online, descricao: j.descricao || null } : null };
  });
  return { ...base, situacao: "ok", count: onus.filter((x) => x.situacao === "aguardando").length, lida_em: r.em, onus };
}
async function pendentesDe(o) {
  const { situacao, ...r } = await lerPendentes(o);
  if (situacao === "consulta_desligada") throw erro(`A consulta da OLT ${o.descricao} está desligada no portal.`, 409, { situacao });
  if (situacao === "nao_suportado") throw erro(`O portal não lista ONUs pendentes na OLT ${o.descricao} (${o.tipoNome}).`, 501, { situacao });
  if (situacao === "lendo") throw erro(`A OLT ${o.descricao} está demorando. A leitura continua: repita em 1 minuto.`, 503, { situacao });
  if (situacao === "erro") throw erro(`Não consegui ler a OLT ${o.descricao}: ${r.erro}`, 503, { situacao });
  return r;
}
// Cianet fica de fora: a gerência dela trava com muitas sessões. Só é lida quando pedem aquela OLT.
async function todasPendentes() {
  const ativas = olts.listar().filter((o) => o.ativo);
  const lista = await Promise.all(ativas.map((o) => (o.tipo === "cianet_epon"
    ? { olt: o.descricao, olt_id: o.id, situacao: "so_individual", count: null, lida_em: null, onus: [] } : lerPendentes(o))));
  return { count: lista.reduce((n, x) => n + (x.count || 0), 0), completo: lista.every((x) => x.situacao === "ok"),
    nao_lidas: lista.filter((x) => x.situacao !== "ok").map(({ olt, olt_id, situacao, erro: e }) => ({ olt, olt_id, situacao, ...(e ? { erro: e } : {}) })),
    olts: lista.filter((x) => x.situacao === "ok") };
}

const ROTAS = [
  [/^\/?$/, () => ({ rotas: ["/olts", "/olts/{olt}", "/olts/{olt}/pons", "/olts/{olt}/pons/{pon}", "/olts/{olt}/pendentes", "/pendentes", "/onus", "/clientes/{id}", "/contratos/{id}", "/alertas"].map((r) => "/api/v0" + r) })],
  [/^\/olts\/?$/, () => { const l = olts.listar().map(verOlt); return { count: l.length, olts: l }; }],
  [/^\/olts\/([^/]+)\/?$/, (q, o) => ({ olt: verOlt(acharOlt(o)) })],
  [/^\/olts\/([^/]+)\/pons\/?$/, (q, o) => pons(acharOlt(o))],
  [/^\/olts\/([^/]+)\/pons\/(.+?)\/?$/, (q, o, p) => verPon(acharOlt(o), p)], // a PON pode ter barras: /pons/1/3/8
  [/^\/olts\/([^/]+)\/pendentes\/?$/, (q, o) => pendentesDe(acharOlt(o))],
  [/^\/pendentes\/?$/, () => todasPendentes()],
  [/^\/onus\/?$/, (q) => listaOnus(q)],
  [/^\/clientes\/([^/]+)\/?$/, (q, id) => doCliente("cliente", id)],
  [/^\/contratos\/([^/]+)\/?$/, (q, id) => doCliente("contrato", id)],
  [/^\/alertas\/?$/, () => verAlertas()],
];

async function atender(req, res, url) {
  try {
    const bearer = String(req.get("authorization") || "").match(/^Bearer\s+(\S+)$/i);
    tokens.conferir(String(req.get("x-auth-token") || (bearer && bearer[1]) || "").trim(), String(req.ip || "").replace(/^::ffff:/, ""));
    if (req.method !== "GET") { res.setHeader("Allow", "GET"); throw erro("Esta API é só de consulta: use GET.", 405); }
    const caminho = url.pathname.slice("/api/v0".length);
    for (const [re, fn] of ROTAS) {
      const m = caminho.match(re);
      if (!m) continue;
      let partes;
      try { partes = m.slice(1).map(decodeURIComponent); } catch { throw erro("Endereço inválido."); }
      return res.json({ status: "ok", ...(await fn(url.searchParams, ...partes)) });
    }
    throw erro("Rota não encontrada. Veja a lista em /api/v0.", 404);
  } catch (e) {
    if (!e.status) console.error(new Date().toISOString(), "API de consulta", url.pathname, e.message);
    res.status(e.status || 500).json({ status: "error", message: e.status ? e.message : "Erro interno do portal.", ...(e.extra || {}) });
  }
}

module.exports = { atender, _teste: { acharOlt, acharPon } };
