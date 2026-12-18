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
// "TxPower        : 8.986(dbm)" (as linhas "TxPower-Upper/Lower" são dos alarmes)
const lerTx = (txt) => { const m = String(txt || "").match(/TxPower\s*:\s*(-?\d+(?:\.\d+)?)\s*\(dbm\)/i); return m ? Number(m[1]) : null; };

// Meta de campo para entregar uma instalação (mais rígida que o limite do equipamento; não é norma): [boa, aceitável].
// Na OLT deixa ~4 dB até o limite do módulo. Na ONU, a porta C++ transmite ~9 dBm (a C+ ~5): o mesmo RX significa mais perda na fibra.
function metas(classe) {
  if (/^C\+\+/.test(classe || "")) return { olt: [-25, -28], onu: [-18, -20] };
  if (/^C\+/.test(classe || "")) return { olt: [-25, -28], onu: [-21, -24] };
  return { olt: classe ? [-21, -24] : [-24, -27], onu: [-21, -24] };
}
// Nota da instalação = pior dos lados lidos, e a perda da fibra em cada sentido (TX de um lado - RX do outro)
function instalacao({ rxOnu, txOnu, rxOlt, txOlt, classe, oltTipo }) {
  const m = metas(classe), nota = (rx, [boa, ok], satura) => (rx == null ? null : rx >= satura || rx < ok ? 2 : rx < boa ? 1 : 0);
  const olt = nota(rxOlt, m.olt, faixaOlt(classe).satura), onu = nota(rxOnu, m.onu, faixaOnuDaOlt(oltTipo).satura);
  if (olt == null && onu == null) return null;
  const NOTA = ["boa", "aceitavel", "corrigir"], perda = (tx, rx) => (tx == null || rx == null ? null : Math.round((tx - rx) * 10) / 10);
  return { nota: NOTA[Math.max(olt ?? 0, onu ?? 0)], olt: olt == null ? null : NOTA[olt], onu: onu == null ? null : NOTA[onu], metas: m,
    modulo: classe || null, descida: perda(txOlt, rxOnu), subida: perda(txOnu, rxOlt), txOlt: txOlt ?? null, txOnu: txOnu ?? null };
}
module.exports = { lerTx, instalacao, faixaOnu, faixaOnuDaOlt, faixaOlt, nivel, lerClasse };
