"use strict";
// Normaliza os documentos do GenieACS para o formato usado pelo portal
const nbi = require("./nbi");
const sinal = require("./sinal");
const { ONLINE_MINUTES } = require("./env");

// Potência óptica em décimos de µW: TP-Link XX530v (TR-181) e ONUs padrão China Telecom (TR-098 "X_CT-COM",
// ex.: Realtek FW323DAC — conferido 25/11/2026: RX 16 = -27,96 dBm, igual ao que a OLT FiberHome mediu)
const CTCOM_GPON = "InternetGatewayDevice.WANDevice.1.X_CT-COM_GponInterfaceConfig";
// ONUs EPON padrão China Telecom (ex.: OLT Cianet EPON, que não informa o RX por SNMP). Mesmo formato do GPON;
// ainda não conferido num aparelho real (26/11/2026: nenhuma ONU da Cianet informando ao ACS da Superi).
const CTCOM_EPON = "InternetGatewayDevice.WANDevice.1.X_CT-COM_EponInterfaceConfig";
const RX_PATHS = ["Device.Optical.Interface.1.X_TP_GPON_Config.RXPower", `${CTCOM_GPON}.RXPower`, `${CTCOM_EPON}.RXPower`];
const TX_PATHS = ["Device.Optical.Interface.1.X_TP_GPON_Config.TXPower", `${CTCOM_GPON}.TXPower`, `${CTCOM_EPON}.TXPower`];
// Nome do Wi-Fi: o "SSID" nem sempre é calculado pela provision; SSID24/SSID58 servem de reserva
const SSID_PATHS = ["VirtualParameters.SSID", "VirtualParameters.SSID24", "VirtualParameters.SSID58"];

// Versão do firmware: o virtual parameter não é recalculado depois de uma atualização,
// então usa a leitura mais recente entre ele e os parâmetros do próprio equipamento
const SOFTWARE_PATHS = ["Device.DeviceInfo.SoftwareVersion", "InternetGatewayDevice.DeviceInfo.SoftwareVersion", "VirtualParameters.SoftwareVersion"];
// Placa de hardware (decide qual firmware o equipamento aceita). XX530v: vale o TR-181.
const HARDWARE_PATHS = ["Device.DeviceInfo.HardwareVersion", "InternetGatewayDevice.DeviceInfo.HardwareVersion", "VirtualParameters.HardwareVersion"];

const PROJECTION = [
  "_id", "_deviceId", "_lastInform", "_registered", "_tags",
  "VirtualParameters.IP", "VirtualParameters.WANIP", "VirtualParameters.LANIP",
  "VirtualParameters.MAC", ...SSID_PATHS, ...SOFTWARE_PATHS, ...HARDWARE_PATHS,
  ...RX_PATHS, ...TX_PATHS,
].join(",");

function get(doc, path) {
  let o = doc;
  for (const k of path.split(".")) {
    if (o == null) return undefined;
    o = o[k];
  }
  return o;
}

function val(doc, path) {
  const o = get(doc, path);
  return o && o._value !== undefined ? o._value : undefined;
}

// Valor com a data de leitura mais recente entre vários caminhos
function freshest(doc, paths) {
  let best = null;
  for (const p of paths) {
    const o = get(doc, p);
    if (!o || o._value === undefined || o._value === "") continue;
    const t = o._timestamp ? Date.parse(o._timestamp) : 0;
    if (!best || t > best.t) best = { v: String(o._value), t };
  }
  return best ? best.v : "";
}

function first(doc, paths) {
  for (const p of paths) {
    const v = val(doc, p);
    if (v !== undefined && v !== "") return v;
  }
  return undefined;
}

// décimos de µW -> dBm (0 = sem luz / sem leitura)
function toDbm(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(10 * Math.log10(n / 10000) * 100) / 100;
}

// RX e TX em dBm. A maioria informa em décimos de µW, mas algumas (ex.: V-SOL V2802DAC) já mandam em dBm
// no mesmo campo X_CT-COM (RX -23, TX 3). Laser de TX em décimos de µW passa de ~3000 (-5 dBm); um TX entre
// -15 e 10, ou um RX negativo, só pode estar em dBm.
function opticos(doc) {
  const rxRaw = first(doc, RX_PATHS), txRaw = first(doc, TX_PATHS);
  const rxN = Number(rxRaw), txN = Number(txRaw);
  const emDbm = (rxRaw !== undefined && Number.isFinite(rxN) && rxN < 0) ||
    (txRaw !== undefined && txRaw !== "" && Number.isFinite(txN) && txN > -15 && txN < 10 && txN !== 0);
  if (!emDbm) return { rx: toDbm(rxRaw), tx: toDbm(txRaw) };
  // Em dBm: -40 ou menos (ou 0 no RX) = sem luz
  const dbm = (raw, semLuz0) => {
    const n = Number(raw);
    if (raw === undefined || raw === "" || !Number.isFinite(n) || n <= -40 || (semLuz0 && n === 0)) return null;
    return Math.round(n * 100) / 100;
  };
  return { rx: dbm(rxRaw, true), tx: dbm(txRaw, false) };
}

// RX veio do campo EPON (saturação em -3 dBm) ou do GPON (-8)?
const faixaDoAparelho = (doc) => sinal.faixaOnu(first(doc, RX_PATHS.slice(0, -1)) === undefined && first(doc, RX_PATHS.slice(-1)) !== undefined);

// Tempo ligado agora = UpTime lido + tempo desde a leitura (só faz sentido se ainda online)
function uptimeNow(doc, online) {
  for (const p of ["Device.DeviceInfo.UpTime", "InternetGatewayDevice.DeviceInfo.UpTime"]) {
    const o = get(doc, p);
    if (!o || o._value === undefined || o._value === "") continue;
    const base = Number(o._value);
    if (!Number.isFinite(base)) continue;
    const since = o._timestamp ? (Date.now() - new Date(o._timestamp).getTime()) / 1000 : 0;
    return Math.round(online ? base + Math.max(0, since) : base);
  }
  return null;
}

function sgpTag(tags, kind) {
  const t = (tags || []).find((x) => x.startsWith(`SGP_${kind}_`));
  return t ? t.slice(`SGP_${kind}_`.length) : "";
}

function normalize(doc) {
  const id = doc._deviceId || {};
  const lastInform = doc._lastInform ? new Date(doc._lastInform) : null;
  const { rx, tx } = opticos(doc);
  const online = !!lastInform && Date.now() - lastInform.getTime() < ONLINE_MINUTES * 60000;
  return {
    id: doc._id,
    serial: id._SerialNumber || "",
    manufacturer: id._Manufacturer || "Desconhecido",
    model: id._ProductClass || "",
    oui: id._OUI || "",
    mac: val(doc, "VirtualParameters.MAC") || "",
    wanIp: val(doc, "VirtualParameters.IP") || val(doc, "VirtualParameters.WANIP") || "",
    lanIp: val(doc, "VirtualParameters.LANIP") || "",
    ssid: String(first(doc, SSID_PATHS) || ""),
    software: freshest(doc, SOFTWARE_PATHS),
    hardware: String(first(doc, HARDWARE_PATHS) || ""),
    rx,
    tx,
    signal: sinal.nivel(rx, faixaDoAparelho(doc)),
    faixaRx: faixaDoAparelho(doc),
    lastInform: lastInform ? lastInform.toISOString() : null,
    registered: doc._registered || null,
    online,
    uptime: uptimeNow(doc, online),
    // Tem fibra (ONU/ONT)? MikroTik e roteadores TR-098 comuns não têm Device.Optical nem X_CT-COM_GponInterfaceConfig
    hasOptical: rx !== null || !!get(doc, "Device.Optical.Interface.1") || !!get(doc, CTCOM_GPON) || !!get(doc, CTCOM_EPON),
    // Gravados pela provision_ipoe como tags SGP_CLIENTE_<id> / SGP_CONTRATO_<id>
    sgpCliente: sgpTag(doc._tags, "CLIENTE"),
    sgpContrato: sgpTag(doc._tags, "CONTRATO"),
    tags: doc._tags || [],
  };
}

// Lista completa em cache curto: a frota é pequena e evita martelar o NBI
let cache = { at: 0, list: null, pending: null };
const CACHE_MS = 20000;

async function all() {
  if (cache.list && Date.now() - cache.at < CACHE_MS) return cache.list;
  if (!cache.pending) {
    cache.pending = nbi.devices({}, PROJECTION)
      .then((docs) => {
        cache = { at: Date.now(), list: docs.map(normalize), pending: null };
        return cache.list;
      })
      .catch((e) => {
        cache.pending = null;
        throw e;
      });
  }
  return cache.pending;
}

function invalidate() {
  cache.at = 0;
}

// Achata a árvore de parâmetros para a tabela "Parâmetros" do detalhe
function flatten(doc) {
  const out = [];
  (function walk(o, path) {
    for (const [k, v] of Object.entries(o)) {
      if (k.startsWith("_") || v === null || typeof v !== "object") continue;
      const p = path ? path + "." + k : k;
      if (v._value !== undefined) {
        out.push({ path: p, value: v._value, type: v._type || "", writable: !!v._writable, timestamp: v._timestamp || null });
      }
      walk(v, p);
    }
  })(doc, "");
  return out;
}

function rootOf(doc) {
  return doc.Device ? "Device" : "InternetGatewayDevice";
}

module.exports = { all, invalidate, normalize, flatten, rootOf, PROJECTION };
