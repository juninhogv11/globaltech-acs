"use strict";
// Faixas do sinal óptico (RX em dBm), fonte única para a lista de ONUs, a página do aparelho e os contadores.
// ruim: abaixo disso passa do limite do receptor; limite: daí até "ruim" funciona com pouca folga; satura: acima disso é forte demais.
// Na ONU: GPON -27/-8 (classe B+); EPON -24 (PX20) a -27 (PX20+), satura em -3.
// Na OLT: depende do módulo da PON: B+ -28/-8, C+ -32/-12 (ITU-T); C++ vai de -32 a -35 conforme o fabricante: usa o C+.
const EPON = new Set(["vsol", "cianet_epon", "cdata_epon"]);
const faixaOnu = (epon) => ({ ruim: -27, limite: -24, satura: epon ? -3 : -8 });
const faixaOnuDaOlt = (oltTipo) => faixaOnu(EPON.has(oltTipo));
const faixaOlt = (classe) => (/^C\+/.test(classe || "") ? { ruim: -32, limite: -29, satura: -12, modulo: classe } : { ruim: -28, limite: -25, satura: -8, modulo: classe || null });
const nivel = (rx, f) => (rx == null ? "none" : rx < f.ruim || rx >= f.satura ? "bad" : rx < f.limite ? "warn" : "good");
// ZTE C6xx, "show optical-module-info gpon_olt-1/3/8": "Module-Class   : GPON/C+" (a 2ª "Module-Class : default" é dos alarmes)
const lerClasse = (txt) => (String(txt || "").match(/Module-Class\s*:\s*[\w-]*\/([A-D]\+{0,3})/i) || [])[1] || null;
module.exports = { faixaOnu, faixaOnuDaOlt, faixaOlt, nivel, lerClasse };
