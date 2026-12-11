// Medições de OTDR (.sor, padrão Telcordia SR-4731 v1/v2) no Mapa da Rede: lê os eventos (emendas, conectores,
// fim da fibra) e guarda onde o técnico disse que a medição começou, sobre uma linha do KMZ.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const env = require("./env");

const DIR = path.join(path.dirname(env.USERS_FILE), "mapa");
const ARQ = path.join(DIR, "otdr.json");
const MAX_SOR = 8 * 1024 * 1024, MAX_MEDICOES = 500, MAX_LINHA = 50000;
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

function lista() { try { return JSON.parse(fs.readFileSync(ARQ, "utf8")); } catch { return []; } }
function gravar(l) {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(ARQ + ".tmp", JSON.stringify(l), { mode: 0o600 });
  fs.renameSync(ARQ + ".tmp", ARQ);
}

// ---------- leitura do .sor ----------
function lerSor(b) {
  if (b.length < 64) throw bad("Arquivo .sor vazio ou incompleto");
  const cstr = (p) => { const e = b.indexOf(0, p); if (e < 0 || e - p > 64) throw bad("Arquivo .sor inválido"); return [b.toString("latin1", p, e), e + 1]; };
  // Bloco "Map": na v2 começa com o nome "Map\0"; na v1 começa direto na versão
  const v2 = b.toString("latin1", 0, 4) === "Map\0";
  let p = v2 ? 4 : 0;
  const versao = b.readUInt16LE(p), tamMapa = b.readUInt32LE(p + 2), n = b.readUInt16LE(p + 6);
  p += 8;
  if (n < 2 || n > 64 || tamMapa > b.length) throw bad("Arquivo .sor inválido (não é uma medição de OTDR)");
  const blocos = {};
  let off = tamMapa;
  for (let i = 0; i < n - 1; i++) {
    const [nome, q] = cstr(p);
    const tam = b.readUInt32LE(q + 2);
    blocos[nome] = { ini: off + (v2 ? nome.length + 1 : 0), fim: Math.min(off + tam, b.length) };
    off += tam; p = q + 6;
  }
  const fx = blocos.FxdParams, ke = blocos.KeyEvents;
  if (!fx || !ke) throw bad("O .sor não tem a tabela de eventos (KeyEvents)");

  // FxdParams: data, unidade, comprimento de onda, deslocamento, [v2: deslocamento em distância], nº de pulsos, pulsos,
  // espaçamento, nº de pontos, índice de refração (grupo)
  let q = fx.ini;
  const data = b.readUInt32LE(q); q += 4 + 2;
  const lambda = b.readUInt16LE(q) / 10; q += 2 + 4 + (v2 ? 4 : 0);
  const np = b.readUInt16LE(q); q += 2;
  if (np < 1 || np > 16) throw bad("Arquivo .sor inválido (parâmetros)");
  const pulso = b.readUInt16LE(q); q += 2 * np + 4 * np + 4 * np;
  const ior = b.readUInt32LE(q) / 1e5;
  if (!(ior > 1.3 && ior < 1.7)) throw bad("Arquivo .sor inválido (índice de refração)");
  const kmPor = 299792.458 / ior / 2 * 1e-10; // tempo em 100 ps, ida e volta

  q = ke.ini;
  const ne = b.readUInt16LE(q); q += 2;
  if (ne > 500) throw bad("Arquivo .sor inválido (eventos)");
  const eventos = [];
  for (let i = 0; i < ne; i++) {
    const t = b.readUInt32LE(q + 2), perda = b.readInt16LE(q + 8) / 1000, refl = b.readInt32LE(q + 10) / 1000;
    const cod = b.toString("latin1", q + 14, q + 20);
    q += 22 + (v2 ? 20 : 0);
    const [coment, q2] = cstr(q); q = q2;
    const tipo = cod[1] === "E" ? "fim" : i === 0 && t === 0 ? "inicio" : cod[0] === "1" ? "conector" : "emenda";
    eventos.push({ km: Math.round(t * kmPor * 1e4) / 1e4, perda, refl, tipo, coment: coment.trim().slice(0, 80) });
  }
  let total = null;
  if (q + 4 <= ke.fim) total = b.readInt32LE(q) / 1000;
  const fim = eventos.find((e) => e.tipo === "fim") || eventos[eventos.length - 1];
  return { versao: v2 ? 2 : 1, data: data ? new Date(data * 1000).toISOString() : null, lambda, pulso, ior, total,
    km: fim ? fim.km : 0, eventos };
}

// ---------- armazenamento ----------
function importar(buf, nomeArq, usuario) {
  if (!buf.length) throw bad("Arquivo vazio");
  if (buf.length > MAX_SOR) throw bad("Arquivo .sor grande demais");
  let med;
  try { med = lerSor(buf); } catch (e) { throw e.status ? e : bad("Arquivo .sor inválido ou de formato desconhecido"); }
  const l = lista();
  if (l.length >= MAX_MEDICOES) throw bad(`Limite de ${MAX_MEDICOES} medições: apague as antigas`);
  const m = { id: crypto.randomBytes(6).toString("hex"), nome: String(nomeArq || "OTDR").replace(/\.sor$/i, "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 80) || "OTDR",
    em: new Date().toISOString(), por: usuario, med, pos: null };
  l.push(m);
  gravar(l);
  return m;
}
const achar = (l, id) => { const m = l.find((x) => x.id === id); if (!m) throw bad("Medição não encontrada", 404); return m; };
const num = (x, min, max) => { const v = Number(x); if (!Number.isFinite(v) || v < min || v > max) throw bad("Posição inválida"); return v; };
// pos: a linha do KMZ (copiada da camada, para a marcação não sumir se a camada for reimportada), o trecho e a fração
// onde o técnico clicou, o sentido e a sobra técnica (%)
function posicionar(id, b, lerCamada) {
  const l = lista(), m = achar(l, id);
  if (b.limpar) { m.pos = null; gravar(l); return m; }
  const pos = m.pos || {};
  if (b.camada !== undefined) {
    let geo;
    try { geo = JSON.parse(fs.readFileSync(lerCamada(String(b.camada)), "utf8")); } catch (e) { throw e.status ? e : bad("Camada não encontrada", 404); }
    const f = geo.features[Math.trunc(num(b.f, 0, geo.features.length - 1))];
    if (!f || f.geometry.type !== "LineString") throw bad("Clique sobre uma linha (cabo) do KMZ");
    const linha = f.geometry.coordinates;
    if (linha.length > MAX_LINHA) throw bad("Linha grande demais");
    Object.assign(pos, { linha, camada: String(b.camada), cabo: String(f.properties.nome || "").slice(0, 200),
      i: Math.trunc(num(b.i, 0, linha.length - 2)), t: num(b.t, 0, 1) });
  }
  if (!pos.linha) throw bad("Marque primeiro o início da medição no mapa");
  if (b.sentido !== undefined) pos.sentido = b.sentido === -1 ? -1 : 1;
  if (b.sobra !== undefined) pos.sobra = num(b.sobra, 0, 50);
  pos.sentido = pos.sentido || 1;
  pos.sobra = pos.sobra ?? 8;
  m.pos = pos;
  gravar(l);
  return m;
}
function renomear(id, nome) {
  const l = lista(), m = achar(l, id);
  m.nome = String(nome || "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 80) || m.nome;
  gravar(l);
  return m;
}
function apagar(id) {
  const l = lista(), m = achar(l, id);
  gravar(l.filter((x) => x !== m));
  return m;
}

module.exports = { lista, importar, posicionar, renomear, apagar, MAX_SOR, _teste: { lerSor } };
