"use strict";
// VLAN de serviço da WAN criada pelo ACS (provision wan_servico): WAN_VLAN_BASE (padrão 400) + número da porta PON
// onde a ONU está (último número da porta: V-SOL "0/1" = 1, ZTE "1/3/2" = 2; a Huawei conta a partir de 0, então
// "0/3/0" = 1). Ex.: PON 1 = VLAN 401.
// Atenção: em OLT com mais de uma placa, a PON 1 de cada placa dá a mesma VLAN.
const oltcoleta = require("./oltcoleta");

const BASE = () => {
  const n = Number(process.env.WAN_VLAN_BASE || 400);
  return Number.isInteger(n) && n >= 0 && n <= 4000 ? n : 400;
};

function vlanDaOnu(onu) {
  if (!onu) return null;
  const pon = oltcoleta.ponDoIndex(onu.index, onu.oltTipo);
  const m = String(pon).match(/(\d+)\D*$/);
  if (!m) return null;
  const num = Number(m[1]) + (/^huawei/.test(String(onu.oltTipo || "")) ? 1 : 0);
  const vlan = BASE() + num;
  return num >= 1 && vlan >= 2 && vlan <= 4094 ? { vlan, pon, olt: onu.olt, oltNome: onu.oltNome, index: onu.index } : null;
}

module.exports = { vlanDaOnu, BASE };
