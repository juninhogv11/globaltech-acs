"use strict";
// Mapa da Rede: camadas para ligar/desligar como no Google Earth.
//  - KMZ/KML enviado pelo provedor (projeto da rede): vira GeoJSON em data/mapa/<id>.json, com as pastas do KML;
//  - Clientes: localização do SGP (campo endereco_ll "lat,long") ou do Hubsoft, só dos clientes ligados a aparelhos do ACS;
//    o ponto mostra a ONU online/offline (leitura da OLT) ou, sem ONU, o aparelho no ACS.
// Sem npm: o KMZ é aberto com zlib e o KML lido por um leitor de XML simples (só o que o mapa usa).
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");
const env = require("./env");
const hubsoft = require("./hubsoft");
const oltcoleta = require("./oltcoleta");
const olts = require("./olts");
const onunomes = require("./onunomes");

const DIR = path.join(path.dirname(env.USERS_FILE), "mapa");
const INDICE = path.join(DIR, "camadas.json");
const CLIENTES = path.join(DIR, "clientes.json");
const MAX_ARQUIVO = 30 * 1024 * 1024; // KMZ/KML enviado
const MAX_KML = 150 * 1024 * 1024;    // KML dentro do KMZ, já aberto
const MAX_ITENS = 200000;
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

function lerJson(f, padrao) { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return padrao; } }
function gravar(f, obj) {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(f + ".tmp", JSON.stringify(obj), { mode: 0o600 });
  fs.renameSync(f + ".tmp", f);
}

// ---------- KMZ (zip) ----------
function entradasZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw bad("KMZ inválido (não é um arquivo zip)");
  const n = buf.readUInt16LE(eocd + 10), out = [];
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < n && p + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const ln = buf.readUInt16LE(p + 28), le = buf.readUInt16LE(p + 30), lc = buf.readUInt16LE(p + 32);
    out.push({ nome: buf.toString("utf8", p + 46, p + 46 + ln), metodo: buf.readUInt16LE(p + 10), tam: buf.readUInt32LE(p + 20),
      aberto: buf.readUInt32LE(p + 24), off: buf.readUInt32LE(p + 42) });
    p += 46 + ln + le + lc;
  }
  return out;
}
function extrair(buf, e, max) {
  if (e.aberto > max) throw bad(`${e.nome}: grande demais`);
  const ini = e.off + 30 + buf.readUInt16LE(e.off + 26) + buf.readUInt16LE(e.off + 28);
  const dados = buf.subarray(ini, ini + e.tam);
  if (e.metodo === 0) return Buffer.from(dados);
  if (e.metodo !== 8) throw bad("KMZ com compressão não suportada");
  return zlib.inflateRawSync(dados, { maxOutputLength: max });
}
// -> { kml (texto), entradas (arquivos do zip, para os ícones) }
function abrirKmz(buf) {
  const entradas = entradasZip(buf);
  const kmls = entradas.filter((x) => /\.kml$/i.test(x.nome));
  const e = kmls.find((k) => /(^|\/)doc\.kml$/i.test(k.nome)) || kmls[0];
  if (!e) throw bad("O KMZ não tem nenhum arquivo .kml dentro");
  try { return { kml: extrair(buf, e, MAX_KML).toString("utf8"), entradas }; }
  catch (x) { throw x.status ? x : bad("Não consegui abrir o KML dentro do KMZ (arquivo corrompido ou grande demais)"); }
}

// Ícones: os que vêm dentro do KMZ são guardados ao lado da camada (data/mapa/<id>-i<n>.<ext>, só imagens comuns;
// SVG fica de fora porque pode ter script); os da internet ficam como link (o navegador busca direto).
const ICONE_EXT = /\.(png|jpe?g|gif|bmp|webp)$/i;
const MAX_ICONE = 512 * 1024, MAX_ICONES = 300;
function guardarIcones(id, geo, buf, entradas) {
  const porNome = new Map();
  for (const e of entradas || []) if (ICONE_EXT.test(e.nome)) porNome.set(e.nome.toLowerCase(), e);
  const feitos = new Map();
  for (const est of geo.estilos) {
    const href = String(est.icone || "").trim();
    if (!href) continue;
    if (/^https?:\/\//i.test(href)) { est.icone = href.replace(/^http:\/\/maps\.google\.com\//i, "https://maps.google.com/"); continue; }
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) { delete est.icone; continue; } // data:, file:, etc.
    const nome = href.replace(/^\.\//, "").replace(/\\/g, "/").toLowerCase();
    if (feitos.has(nome)) { est.icone = feitos.get(nome); continue; }
    const e = porNome.get(nome) || [...porNome.values()].find((x) => x.nome.toLowerCase().endsWith("/" + nome.split("/").pop()));
    if (!e || !buf || feitos.size >= MAX_ICONES) { delete est.icone; continue; }
    try {
      const arq = `i${feitos.size}${e.nome.match(ICONE_EXT)[0].toLowerCase()}`;
      fs.writeFileSync(path.join(DIR, `${id}-${arq}`), extrair(buf, e, MAX_ICONE), { mode: 0o644 });
      est.icone = `/api/mapa/camadas/${id}/icones/${arq}`;
      feitos.set(nome, est.icone);
    } catch { delete est.icone; }
  }
}
function icone(id, arq) {
  if (!/^i\d{1,3}\.(png|jpe?g|gif|bmp|webp)$/.test(arq)) throw bad("Ícone não encontrado", 404);
  camada(id);
  return path.join(DIR, `${id}-${arq}`);
}

// ---------- XML -> árvore simples { n: nome sem prefixo, f: filhos, t: texto, a: atributos } ----------
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const desescapar = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === "#"
  ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] ?? m);
function lerXml(xml) {
  const raiz = { n: "#", f: [], t: "" }, pilha = [raiz];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([\w:.-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(xml))) {
    const topo = pilha[pilha.length - 1];
    if (m[1] !== undefined) topo.t += m[1];
    else if (m[6] !== undefined) topo.t += desescapar(m[6]);
    else if (m[3]) {
      const nome = m[3].replace(/^.*:/, "");
      if (m[2]) { while (pilha.length > 1 && pilha.pop().n !== nome); continue; }
      const el = { n: nome, f: [], t: "", a: {} };
      for (const at of m[4].matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) el.a[at[1]] = desescapar(at[3] ?? at[4]);
      topo.f.push(el);
      if (!m[5]) pilha.push(el);
    }
  }
  return raiz;
}
const filho = (el, n) => el && el.f.find((x) => x.n === n);
const filhos = (el, n) => (el ? el.f.filter((x) => x.n === n) : []);
const texto = (el, n) => { const x = n ? filho(el, n) : el; return x ? x.t.trim() : ""; };

// ---------- KML -> GeoJSON ----------
// Cor do KML: aabbggrr (hexa) -> { cor: "#rrggbb", op: 0..1 }
function corKml(s) {
  const h = String(s || "").trim().replace(/^#/, "");
  if (!/^[0-9a-f]{8}$/i.test(h)) return null;
  return { cor: "#" + h.slice(6, 8) + h.slice(4, 6) + h.slice(2, 4), op: Math.round((parseInt(h.slice(0, 2), 16) / 255) * 100) / 100 };
}
function lerEstilo(st) {
  const r = {};
  const ls = filho(st, "LineStyle"), ps = filho(st, "PolyStyle"), is = filho(st, "IconStyle");
  const cl = corKml(texto(ls, "color")), cp = corKml(texto(ps, "color")), ci = corKml(texto(is, "color"));
  if (cl) { r.linha = cl.cor; r.linhaOp = cl.op; }
  const w = Number(texto(ls, "width"));
  if (w > 0) r.largura = Math.min(w, 12);
  if (cp) { r.area = cp.cor; r.areaOp = cp.op; }
  if (ps && texto(ps, "fill") === "0") r.semArea = true;
  if (ci) r.ponto = ci.cor;
  const href = texto(filho(is, "Icon"), "href");
  if (href) r.icone = href;
  const esc = Number(texto(is, "scale"));
  if (esc > 0 && esc !== 1) r.escala = Math.min(Math.max(esc, 0.3), 3);
  const hs = filho(is, "hotSpot");
  if (hs && hs.a.xunits === "fraction" && hs.a.yunits === "fraction") r.ancora = [Number(hs.a.x) || 0.5, Number(hs.a.y) || 0];
  return r;
}
const coords = (s) => s.trim().split(/\s+/).map((c) => c.split(",").map(Number)).filter((c) => c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]))
  .map((c) => [Math.round(c[0] * 1e6) / 1e6, Math.round(c[1] * 1e6) / 1e6]);
function geometrias(el, out) {
  for (const g of el.f) {
    if (g.n === "Point") { const c = coords(texto(g, "coordinates")); if (c[0]) out.push({ type: "Point", coordinates: c[0] }); }
    else if (g.n === "LineString" || g.n === "LinearRing") { const c = coords(texto(g, "coordinates")); if (c.length > 1) out.push({ type: "LineString", coordinates: c }); }
    else if (g.n === "Polygon") {
      const anel = (b) => coords(texto(filho(b, "LinearRing"), "coordinates"));
      const ext = anel(filho(g, "outerBoundaryIs"));
      if (ext.length > 2) out.push({ type: "Polygon", coordinates: [ext, ...filhos(g, "innerBoundaryIs").map(anel).filter((x) => x.length > 2)] });
    } else if (g.n === "MultiGeometry") geometrias(g, out);
  }
}
const limparHtml = (s) => s.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/[ \t]+/g, " ").replace(/\n\s+/g, "\n").trim().slice(0, 1000);

function kmlParaGeo(xml) {
  const raiz = lerXml(xml);
  // Estilos com id (em qualquer lugar) e StyleMap (usa o "normal")
  const estilosId = {}, mapas = {};
  (function juntar(el) {
    for (const x of el.f) {
      if (x.n === "Style" && x.a.id) estilosId[x.a.id] = lerEstilo(x);
      else if (x.n === "StyleMap" && x.a.id) {
        const par = filhos(x, "Pair").find((p) => texto(p, "key") === "normal") || filho(x, "Pair");
        if (par) mapas[x.a.id] = texto(par, "styleUrl").replace(/^.*#/, "");
      } else if (x.f.length && x.n !== "Placemark") juntar(x);
    }
  })(raiz);
  const estiloPor = (url) => { let id = String(url || "").replace(/^.*#/, ""); if (mapas[id]) id = mapas[id]; return estilosId[id] || null; };

  const pastas = [], estilos = [], chaveEstilo = new Map(), features = [];
  const idEstilo = (e) => {
    if (!e || !Object.keys(e).length) return null;
    const k = JSON.stringify(e);
    if (!chaveEstilo.has(k)) { chaveEstilo.set(k, estilos.length); estilos.push(e); }
    return chaveEstilo.get(k);
  };
  (function andar(el, pasta) {
    for (const x of el.f) {
      if (x.n === "Folder" || (x.n === "Document" && pasta !== null)) {
        pastas.push({ nome: texto(x, "name") || "(sem nome)", pai: pasta });
        andar(x, pastas.length - 1);
      } else if (x.n === "Document" || x.n === "kml") andar(x, pasta);
      else if (x.n === "Placemark") {
        if (features.length >= MAX_ITENS) throw bad(`O arquivo tem mais de ${MAX_ITENS} itens`);
        const gs = [];
        geometrias(x, gs);
        if (!gs.length) continue;
        const inl = filho(x, "Style");
        const est = idEstilo({ ...(estiloPor(texto(x, "styleUrl")) || {}), ...(inl ? lerEstilo(inl) : {}) });
        const nome = texto(x, "name").slice(0, 200), desc = limparHtml(texto(x, "description"));
        for (const g of gs) features.push({ type: "Feature", geometry: g, properties: { nome, desc, pasta: pasta ?? -1, estilo: est } });
      }
    }
  })(raiz, null);
  if (!features.length) throw bad("Nenhum ponto, linha ou área encontrado no arquivo");
  return { type: "FeatureCollection", features, pastas, estilos };
}

// ---------- Camadas ----------
const indice = () => lerJson(INDICE, []);
function lerArquivo(req, max) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers["content-length"] || 0) > max) return reject(bad(`Arquivo muito grande (máximo ${max / 1048576} MB)`, 413));
    const partes = [];
    let tam = 0;
    req.on("data", (c) => { tam += c.length; if (tam > max) { reject(bad(`Arquivo muito grande (máximo ${max / 1048576} MB)`, 413)); req.destroy(); } else partes.push(c); });
    req.on("end", () => resolve(Buffer.concat(partes)));
    req.on("error", reject);
  });
}

async function importar(req, nomeArq, usuario) {
  const buf = await lerArquivo(req, MAX_ARQUIVO);
  if (!buf.length) throw bad("Arquivo vazio");
  const ehZip = buf.readUInt32LE(0) === 0x04034b50;
  if (!ehZip && !/^\s*(<\?xml|<kml)/i.test(buf.toString("utf8", 0, 200).replace(/^﻿/, ""))) throw bad("Envie um arquivo .kmz ou .kml");
  const kmz = ehZip ? abrirKmz(buf) : null;
  const geo = kmlParaGeo(kmz ? kmz.kml : buf.toString("utf8"));
  const id = crypto.randomBytes(6).toString("hex");
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  guardarIcones(id, geo, kmz && buf, kmz && kmz.entradas);
  const nome = String(nomeArq || "Rede").replace(/\.(kmz|kml)$/i, "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 80) || "Rede";
  const c = { id, nome, tipo: "kml", em: new Date().toISOString(), por: usuario, itens: geo.features.length, pastas: geo.pastas.length };
  gravar(path.join(DIR, id + ".json"), geo);
  gravar(INDICE, [...indice(), c]);
  return c;
}
function camada(id) {
  if (!/^[0-9a-f]{12}$/.test(id) || !indice().some((c) => c.id === id)) throw bad("Camada não encontrada", 404);
  return path.join(DIR, id + ".json");
}
function renomear(id, nome) {
  const l = indice(), c = l.find((x) => x.id === id);
  if (!c) throw bad("Camada não encontrada", 404);
  c.nome = String(nome || "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 80) || c.nome;
  gravar(INDICE, l);
  return c;
}
function apagar(id) {
  const f = camada(id), c = indice().find((x) => x.id === id);
  gravar(INDICE, indice().filter((x) => x.id !== id));
  try { fs.unlinkSync(f); } catch {}
  for (const x of fs.readdirSync(DIR)) if (x.startsWith(id + "-i")) try { fs.unlinkSync(path.join(DIR, x)); } catch {}
  return c;
}

// ---------- Clientes (SGP/Hubsoft) ----------
// "lat,long" (endereco_ll do SGP) ou par de números -> [lat, lng] dentro do Brasil e arredores, senão null
function latLng(a, b) {
  let lat, lng;
  if (b === undefined) { const m = String(a || "").match(/(-?\d+(?:\.\d+)?)\s*[,; ]\s*(-?\d+(?:\.\d+)?)/); if (!m) return null; lat = Number(m[1]); lng = Number(m[2]); }
  else { lat = Number(String(a).replace(",", ".")); lng = Number(String(b).replace(",", ".")); }
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return null;
  if (lat < -35 || lat > 7 || lng < -75 || lng > -30) return null;
  return [Math.round(lat * 1e6) / 1e6, Math.round(lng * 1e6) / 1e6];
}

const sgpAtivo = () => !!(env.SGP_URL && process.env.SGP_APP && process.env.SGP_TOKEN);
let trabalho = null; // importação de clientes em andamento (uma por vez)
const arqOlt = (id) => path.join(DIR, `clientes-olt-${String(id).replace(/[^\w-]/g, "")}.json`);
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- localização da ONU no SGP/Hubsoft ----------
async function sgpContratos(filtro) {
  const r = await fetch(`${env.SGP_URL}/api/ura/consultacliente`, {
    method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ ...filtro, app: process.env.SGP_APP, token: process.env.SGP_TOKEN }),
  });
  if (r.status !== 200) throw new Error(`SGP: HTTP ${r.status}`);
  const j = await r.json();
  return (j.contratos || []).filter((c) => Number(c.contratoStatus) !== 3 && !/cancelad/i.test(String(c.contratoStatusDisplay || "")));
}
// Só código, nome e endereço saem daqui (a resposta do SGP traz senhas)
const sgpItem = (c) => ({ ll: latLng(c.endereco_ll), contrato: String(c.contratoId || ""), cliente: String(c.clienteId || ""), nome: String(c.razaoSocial || "").trim(),
  endereco: [c.endereco_logradouro, c.endereco_numero, c.endereco_bairro, c.endereco_cidade].filter(Boolean).join(", ") });
async function sgpLocal(contrato) {
  const c = (await sgpContratos({ contrato })).find((x) => String(x.contratoId) === String(contrato));
  return c ? sgpItem(c) : null;
}

// Hubsoft: o nome do campo de coordenadas não está na documentação pública; procura lat/long em qualquer nível
// do serviço (endereço de instalação) e depois do cliente. Ainda não testado com um Hubsoft real.
function acharLatLng(o, prof = 0) {
  if (!o || typeof o !== "object" || prof > 4) return null;
  const ks = Object.keys(o);
  const kl = ks.find((k) => /^lat(itude)?$/i.test(k)), kg = ks.find((k) => /^(lng|lon|long|longitude)$/i.test(k));
  if (kl && kg) { const r = latLng(o[kl], o[kg]); if (r) return r; }
  for (const k of ks) if (/coordenada|geoloc|_ll$|latlng|lat_lng/i.test(k) && typeof o[k] === "string") { const r = latLng(o[k]); if (r) return r; }
  for (const k of ks) { const r = acharLatLng(o[k], prof + 1); if (r) return r; }
  return null;
}
async function hubsoftBusca(busca, termo, filtro) {
  const j = await hubsoft.consultar(`/cliente?busca=${busca}&termo_busca=${encodeURIComponent(termo)}&cancelado=nao&limit=5`);
  return (j.clientes || []).flatMap((c) => (c.servicos || []).filter(filtro).map((s) => {
    const e = s.endereco_instalacao || {};
    return { ll: acharLatLng(s) || acharLatLng(c), contrato: String(s.id_cliente_servico || ""), cliente: String(c.id_cliente || ""), nome: String(c.nome_razaosocial || "").trim(),
      endereco: [e.endereco, e.numero, e.bairro, e.cidade && (e.cidade.nome || e.cidade)].filter((x) => typeof x === "string" && x).join(", ") };
  }));
}
const hubsoftLocal = async (idServico) => (await hubsoftBusca("id_cliente_servico", idServico, (s) => String(s.id_cliente_servico) === String(idServico)))[0] || null;

// Pistas da ONU, nesta ordem: contrato do aparelho do ACS ligado a ela, descrição na OLT ("contrato - login" ou login),
// login achado pelo menu "ONUs" (onunomes), serial e MAC da ONU (só SGP). Resultado ambíguo (vários contratos) = sem local.
async function localOnu(x, key, contratoAcs) {
  const usaHub = hubsoft.ativo();
  const p = onunomes.pistas(x.descricao || "") || {};
  const nomeOnu = onunomes.clienteDe(key, x);
  const contratos = [...new Set([contratoAcs, ...(p.contratos || [])].filter(Boolean))];
  const logins = [...new Set([...(p.logins || []), nomeOnu && nomeOnu.login].filter(Boolean))];
  const unico = (l) => { const m = new Map(l.map((c) => [c.contrato, c])); return m.size === 1 ? [...m.values()][0] : null; };
  for (const c of contratos) { const r = await (usaHub ? hubsoftLocal(c) : sgpLocal(c)); if (r) return { ...r, por: "contrato" }; }
  for (const l of logins) {
    const igual = (a) => String(a || "").toLowerCase() === l.toLowerCase();
    const r = usaHub ? unico(await hubsoftBusca("login_radius", l, (s) => igual(s.login)))
      : unico((await sgpContratos({ login: l })).filter((c) => !c.servico_login || igual(c.servico_login)).map(sgpItem));
    if (r) return { ...r, por: "login" };
  }
  if (usaHub) return null;
  if (x.sn) { const r = unico((await sgpContratos({ servico_serial: x.sn })).map(sgpItem)); if (r) return { ...r, por: "serial" }; }
  if (x.mac && /^[0-9a-f]{12}$/i.test(x.mac)) {
    const login = x.mac.toLowerCase().match(/.{4}/g).join("-");
    const r = unico((await sgpContratos({ login })).map(sgpItem));
    if (r) return { ...r, por: "MAC" };
  }
  return null;
}

// Importa os clientes por OLT, uma OLT por vez (fila), uma ONU por vez com pausa, para não pesar no SGP/Hubsoft.
// aparelhosFn: lista do ACS (devices.all), lida quando a OLT começa, para usar o contrato do aparelho ligado à ONU.
const fila = [];
function importarClientes(oltId, aparelhosFn, usuario) {
  if (!hubsoft.ativo() && !sgpAtivo()) throw bad("Nem SGP nem Hubsoft configurado no portal");
  const o = olts.listar().find((x) => x.id === oltId);
  if (!o) throw bad("OLT não encontrada", 404);
  if (!oltcoleta.todasOnus().some(([, x]) => x.olt === oltId)) throw bad(`A OLT ${o.descricao} ainda não tem ONUs lidas (veja o menu OLTs)`);
  if ((trabalho && !trabalho.fim && trabalho.olt === oltId) || fila.some((f) => f.olt === oltId)) return estadoFila();
  fila.push({ olt: oltId, nome: o.descricao, usuario });
  if (!trabalho || trabalho.fim) proxima(aparelhosFn);
  return estadoFila();
}
// Sem nada importando devolve null (a tela da versão anterior, aberta durante a atualização, entende null como "parado")
const estadoFila = () => {
  const f = fila.map((x) => ({ olt: x.olt, nome: x.nome }));
  return trabalho ? { ...trabalho, fila: f } : f.length ? { fila: f } : null;
};
async function proxima(aparelhosFn) {
  const f = fila.shift();
  if (!f) return;
  const t = (trabalho = { olt: f.olt, oltNome: f.nome, inicio: new Date().toISOString(), por: f.usuario, sistema: hubsoft.ativo() ? "Hubsoft" : "SGP",
    total: 0, feitos: 0, comLocal: 0, erros: 0, fim: null, erro: null });
  try {
    const onus = oltcoleta.todasOnus().filter(([, x]) => x.olt === f.olt);
    t.total = onus.length;
    let aparelhos = [];
    try { aparelhos = await aparelhosFn(); } catch (e) { console.error("mapa: lista de aparelhos:", e.message); }
    const contratoDe = new Map(aparelhos.filter((d) => d.sgpContrato).map((d) => [d.id, d]));
    console.log(t.inicio, `mapa: importação dos clientes da OLT ${f.nome} (${t.total} ONUs, ${t.sistema}) por ${f.usuario}`);
    const itens = [], vistos = new Set();
    let seguidos = 0;
    for (const [key, x] of onus) {
      const d = x.aparelho && contratoDe.get(x.aparelho.id);
      try {
        const r = await localOnu(x, key, d && d.sgpContrato);
        seguidos = 0;
        if (r && r.ll && !vistos.has(r.contrato)) {
          vistos.add(r.contrato);
          itens.push({ lat: r.ll[0], lng: r.ll[1], contrato: r.contrato, cliente: r.cliente || (d && d.sgpCliente) || "", nome: r.nome, endereco: r.endereco,
            aparelho: d ? d.id : "", onu: key, por: r.por });
          t.comLocal++;
        }
      } catch (e) {
        t.erros++;
        if (++seguidos >= 10) { t.erro = `${t.sistema} falhou 10 vezes seguidas (${e.message})`; break; }
      }
      t.feitos++;
      await pausa(150);
    }
    if (!t.erro || itens.length) gravar(arqOlt(f.olt), { olt: f.olt, oltNome: f.nome, em: new Date().toISOString(), por: f.usuario, sistema: t.sistema, onus: t.total, itens });
  } catch (e) { t.erro = e.message; }
  t.fim = new Date().toISOString();
  console.log(t.fim, `mapa: clientes da OLT ${f.nome}: ${t.comLocal} com localização de ${t.total} ONUs${t.erro ? ` (parou: ${t.erro})` : ""}`);
  // SGP fora do ar: não adianta seguir com as outras OLTs da fila
  if (t.erro && /seguidas/.test(t.erro)) fila.length = 0;
  proxima(aparelhosFn);
}

const estadoOnu = (onu) => (onu.online ? "online" : onu.causa === "energia" ? "energia" : onu.causa === "fibra" ? "fibra" : "offline");
// Clientes com o estado atual da ONU. Um grupo por OLT (data/mapa/clientes-olt-<id>.json) e, se existir, a importação
// antiga pelos aparelhos do ACS (clientes.json; contrato que já veio por uma OLT não se repete)
function clientes(aparelhos) {
  const todas = new Map(oltcoleta.todasOnus());
  const cad = olts.listar();
  let arqs = [];
  try { arqs = fs.readdirSync(DIR).filter((f) => /^clientes-olt-[\w-]+\.json$/.test(f)); } catch {}
  const grupos = arqs.map((f) => lerJson(path.join(DIR, f), null)).filter((g) => g && Array.isArray(g.itens));
  const itens = [], jaTem = new Set();
  for (const g of grupos) for (const x of g.itens) {
    const onu = todas.get(x.onu);
    itens.push({ ...x, grupo: g.olt, estado: onu ? estadoOnu(onu) : "sem", onuTxt: onu ? `${onu.oltNome} ${onu.index}` : "" });
    jaTem.add(x.contrato);
  }
  const antigo = lerJson(CLIENTES, null);
  if (antigo) {
    const porId = new Map(aparelhos.map((d) => [d.id, d]));
    for (const x of antigo.itens) {
      if (jaTem.has(x.contrato)) continue;
      const d = porId.get(x.aparelho), onu = d ? oltcoleta.acharOnu(d) : null;
      itens.push({ ...x, grupo: "acs", estado: onu ? estadoOnu(onu) : d ? (d.online ? "online" : "offline") : "sem", onuTxt: onu ? `${onu.oltNome} ${onu.index}` : "" });
    }
  }
  const nOnus = {};
  for (const x of todas.values()) nOnus[x.olt] = (nOnus[x.olt] || 0) + 1;
  const imp = Object.fromEntries(grupos.map((g) => [g.olt, { em: g.em, por: g.por, sistema: g.sistema, onus: g.onus, comLocal: g.itens.length, nome: g.oltNome }]));
  const lista = cad.filter((o) => o.ativo || imp[o.id]).map((o) => ({ id: o.id, nome: o.descricao, onus: nOnus[o.id] || 0, importado: imp[o.id] || null }));
  for (const [id, g] of Object.entries(imp)) if (!lista.some((o) => o.id === id)) lista.push({ id, nome: g.nome || id, onus: 0, importado: g });
  return { olts: lista, antigo: antigo ? { em: antigo.em, por: antigo.por, sistema: antigo.sistema, contratos: antigo.contratos } : null, itens, trabalho: estadoFila() };
}

function apagarClientes(oltId) {
  try { fs.unlinkSync(oltId ? arqOlt(oltId) : CLIENTES); } catch {}
}

module.exports = { listar: indice, importar, camada, icone, renomear, apagar, importarClientes, clientes, apagarClientes, lerArquivo,
  _teste: { kmlParaGeo, abrirKmz, latLng, acharLatLng } };
