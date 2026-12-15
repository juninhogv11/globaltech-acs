"use strict";
// Nome do cliente de cada ONU (menu "ONUs"), procurado no SGP ou Hubsoft em segundo plano. Só leitura: nada é gravado na OLT.
// Pistas, nesta ordem: descrição da OLT ("contrato - login" ou só o login), MACs dos roteadores atrás da ONU, MAC/serial da ONU
// e, na C-DATA/Cianet EPON, o MAC do roteador calculado a partir do da ONU (macsCalculados).
// ONU que já tem um nome escrito na OLT não é procurada. Guarda em data/onu-nomes.json.
const fs = require("fs");
const path = require("path");
const { USERS_FILE } = require("./env");
const olts = require("./olts");
const oltcoleta = require("./oltcoleta");
const { rodar } = require("./oltdetalhe");
const clientes = require("./clientes");
const vg = require("./vsolgpon");

const FILE = path.join(path.dirname(USERS_FILE), "onu-nomes.json");
const HORA = 3600000;
const MACS_H = 6, ACHADO_H = 7 * 24, NAO_ACHADO_H = 24;
const PAUSA_MS = 150, MAX_ERROS = 3;

let db = null;
function load() {
  if (!db) try { db = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { db = {}; }
  return db;
}
function save() {
  fs.writeFileSync(FILE + ".tmp", JSON.stringify(db), { mode: 0o600 });
  fs.renameSync(FILE + ".tmp", FILE);
}

// null = a OLT já tem um nome de verdade
function pistas(desc) {
  if (!desc) return {};
  const m = desc.match(/^(\d{1,9}) - (\S+)$/);
  if (m) return { contratos: [m[1]], logins: [m[2]] };
  return /^\S+$/.test(desc) && /[\d@]/.test(desc) ? { logins: [desc] } : null;
}

// ---------- MACs aprendidos atrás das ONUs: Map "índice da ONU" -> [mac] ----------
const hex = (m) => m.toLowerCase().replace(/[^0-9a-f]/g, "");
// Cada regex: grupos mac, vlan e onu (índice como na coleta)
const LINHA = {
  // "1  401  00:00:00:00:00:00  EPON0/1  5  249"
  vsol: (l) => { const m = l.match(/^\d+\s+(\d+)\s+((?:[0-9a-f]{2}:){5}[0-9a-f]{2})\s+EPON(\d+\/\d+)\s+(\d+)\b/i); return m && [`${m[3]}:${m[4]}`, m[2], m[1]]; },
  // "0000.0000.0000  401  Dynamic  vport-1/3/1.5:1"
  zte: (l) => { const m = l.match(/^((?:[0-9a-f]{4}\.){2}[0-9a-f]{4})\s+(\d+)\s+\S+\s+vport-(\d+\/\d+\/\d+)\.(\d+):/i); return m && [`${m[3]}:${m[4]}`, m[1], m[2]]; },
  // "1/1/1/1/4/1/1  401  00:00:00:00:00:00  401  learned ..."
  // "00:00:00:00:00:00  150  pon0/0/1  2  dynamic"
  cdata_epon: (l) => { const m = l.match(/^((?:[0-9a-f]{2}:){5}[0-9a-f]{2})\s+(\d+)\s+pon(\d+\/\d+\/\d+)\s+(\d+)\s+\S+/i); return m && [`${m[3]}:${m[4]}`, m[1], m[2]]; },
  nokia: (l) => { const m = l.match(/^(\d+(?:\/\d+){4})\/\d+\/\d+\s+(\d+)\s+((?:[0-9a-f]{2}:){5}[0-9a-f]{2})\b/i); return m && [m[1], m[3], m[2]]; },
};
function lerMacs(tipo, txt, out = new Map()) {
  const achados = String(txt || "").replace(/[\r\x08]/g, "").split("\n").map((l) => LINHA[tipo](l.trim())).filter(Boolean);
  // VLAN 1 = gerência da própria ONU na V-SOL: vai para o fim (a busca usa os 4 primeiros)
  for (const [onu, mac] of achados.sort((a, b) => (a[2] === "1") - (b[2] === "1"))) {
    if (!out.has(onu)) out.set(onu, []);
    if (!out.get(onu).includes(hex(mac))) out.get(onu).push(hex(mac));
  }
  return out;
}
async function macsDaOlt(o, onus) {
  const out = new Map();
  if (o.tipo === "zte") return lerMacs("zte", await olts.sessaoCli(o.id, (s) => rodar(s, "show mac", { ms: 120000 })));
  if (o.tipo === "nokia") return lerMacs("nokia", await olts.sessaoCli(o.id, (s) => rodar(s, "show vlan bridge-port-fdb", { ms: 120000 })));
  if (o.tipo === "vsol") await olts.sessaoCli(o.id, async (s) => {
    await rodar(s, "configure terminal");
    for (const pon of new Set(onus.map((x) => x.index.split(":")[0]))) {
      await rodar(s, `interface epon ${pon}`);
      lerMacs("vsol", await rodar(s, "show pon mac-address-table", { ms: 60000 }), out);
      await rodar(s, "exit");
    }
    await rodar(s, "exit");
  });
  // C-DATA: um comando por ONU (0,4 s cada na Infonet)
  const cd = o.tipo === "cdata_epon" ? onus.filter((x) => x.online && pistas(x.descricao) && /^\d+\/\d+\/\d+:\d+$/.test(x.index)) : [];
  if (cd.length) await olts.sessaoCli(o.id, async (s) => {
    await rodar(s, "config");
    for (const x of cd) lerMacs("cdata_epon", await rodar(s, `show mac-address ont ${x.index.replace(":", " ")}`), out);
  });
  // V-SOL GPON: um comando por ONU, só das que estão sem nome
  const semNome = o.tipo === "vsol_gpon" ? onus.filter((x) => x.online && pistas(x.descricao)).slice(0, 40) : [];
  if (semNome.length) await olts.sessaoCli(o.id, async (s) => {
    await rodar(s, "configure terminal");
    for (const x of semNome) {
      const [pon, id] = x.index.split(":");
      out.set(x.index, vg.lerMacs(await rodar(s, `show mac address-table pon ${pon.split("/")[1]} ${id}`, { ms: 30000 }), pon, Number(id)));
    }
    await rodar(s, "exit");
  });
  return out;
}

// ONU com roteador embutido: o MAC do roteador (o que o SGP guarda) é o da ONU + 1 a 4. Infonet, 15/12/2026: 69 de 105 ONUs da
// C-DATA assim; nas 25 em que o MAC lido e o calculado acharam cliente, sempre o mesmo. Para no MAC de outra ONU.
const CALCULA = new Set(["cdata_epon", "cianet_epon"]);
function macsCalculados(mac, deOnu) {
  const m = hex(String(mac || "")), out = [];
  if (!/^[0-9a-f]{12}$/.test(m)) return out;
  for (let d = 1; d <= 4; d++) {
    const v = (parseInt(m, 16) + d).toString(16).padStart(12, "0");
    if (v.length > 12 || deOnu.has(v)) break;
    out.push(v);
  }
  return out;
}

// ---------- Busca ----------
const ident = (x) => x.sn || x.mac || "";
function precisa(r, x, macs, forcar, calcula = false) {
  if (!r || r.ident !== ident(x) || r.desc !== (x.descricao || "")) return true;
  const horas = (Date.now() - Date.parse(r.em)) / HORA;
  if (r.nome) return horas > ACHADO_H;
  return forcar || horas > NAO_ACHADO_H || (macs.length > 0 && !r.comMac) || (calcula && !r.calc);
}

const lidas = {}; // OLT -> { proxima, macs } (só em memória)
let rodando = false;
async function passar(forcar = false) {
  if (rodando || !clientes.ativo()) return;
  rodando = true;
  let erros = 0;
  try {
    load();
    const todas = oltcoleta.todasOnus(), existe = new Set(todas.map(([k]) => k));
    const deOnu = new Set(todas.map(([, x]) => hex(String(x.mac || ""))));
    for (const k of Object.keys(db)) if (!existe.has(k)) delete db[k];
    for (const o of olts.listar().filter((x) => x.ativo)) {
      const onus = todas.filter(([, x]) => x.olt === o.id);
      let l = lidas[o.id];
      if (onus.length && (forcar || !l || Date.now() > l.proxima)) {
        try { l = { proxima: Date.now() + MACS_H * HORA, macs: await macsDaOlt(o, onus.map(([, x]) => x)) }; }
        catch (e) {
          console.error(new Date().toISOString(), `nome das ONUs, MACs da OLT ${o.descricao}: ${e.message}`);
          l = { proxima: Date.now() + HORA, macs: l ? l.macs : new Map() };
        }
        lidas[o.id] = l;
      }
      let n = 0;
      for (const [key, x] of onus) {
        const p = pistas(x.descricao || ""), macs = (l && l.macs.get(x.index)) || [];
        if (!p) { delete db[key]; continue; }
        const calcula = CALCULA.has(o.tipo);
        if (!precisa(db[key], x, macs, forcar, calcula)) continue;
        let c = null;
        try {
          c = await clientes.buscar({ ...p, macs: [...macs.slice(0, 3), ...(x.mac ? [x.mac] : [])], seriais: x.sn ? [x.sn] : [] });
          const calc = !c && calcula ? macsCalculados(x.mac, deOnu) : [];
          if (calc.length && (c = await clientes.buscar({ macs: calc }))) c.por = "MAC calculado";
          erros = 0;
        } catch (e) {
          if (++erros < MAX_ERROS) continue;
          throw e; // sistema fora do ar: tenta de novo na próxima passada
        }
        db[key] = { ident: ident(x), desc: x.descricao || "", em: new Date().toISOString(), comMac: macs.length > 0, ...(calcula ? { calc: true } : {}), ...(c ? { id: c.id, nome: c.nome, login: c.login, por: c.por } : {}) };
        if (++n % 50 === 0) save();
        await new Promise((ok) => setTimeout(ok, PAUSA_MS));
      }
      save();
    }
  } catch (e) {
    console.error(new Date().toISOString(), `nome das ONUs (${clientes.sistema()}): ${e.message}`);
    save();
  } finally { rodando = false; }
}

// Cliente da ONU, se o registro ainda for da mesma ONU (a posição pode ter sido reaproveitada)
function clienteDe(key, x) {
  const r = load()[key];
  return r && r.nome && r.ident === ident(x) ? { id: r.id, nome: r.nome, login: r.login } : null;
}

function iniciar() {
  setTimeout(passar, 120000).unref();
  setInterval(passar, 600000).unref();
}

module.exports = { iniciar, passar, clienteDe, pistas, _teste: { pistas, lerMacs, precisa, macsCalculados } };
