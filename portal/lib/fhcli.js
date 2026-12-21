"use strict";
// FiberHome AN5516: leitores da CLI (só texto, sem acesso à OLT). Usados por oltdetalhe.js (VLANs) e fhregistro.js.
// Formatos conferidos numa RP700 e numa RP1200 reais em 21/12/2026.

// O paginador da OLT deixa " --     " (às vezes "--o continue Ctrl+c to stop--    ") grudado no começo da linha seguinte:
// sem tirar, aquela linha se perde e uma posição ocupada pareceria livre
const linhas = (t) => String(t || "").replace(/[\x00-\x08\x0b-\x1f]/g, "").split("\n").map((l) => l.replace(/^\s*--(?:.*to stop--)?\s+(?=\S)/i, ""));

// "NO. SL/LI/ONU PORT ID TYPE MODE CVID COS TPID ...": "1  8 /5 /4   1    1  unica tag  1631 0 33024 ..."
function lerServicos(t) {
  return linhas(t).map((l) => l.match(/^\s*\d+\s+(\d+)\s*\/(\d+)\s*\/(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\d+)\s+(.*)$/)).filter(Boolean)
    .map((m) => {
      // Depois da VLAN: COS TPID | TVID COS TPID | SVID COS TPID. "especial" = não é um serviço simples com tag (transparente, multicast, tradução, QinQ)
      const [cos, , ...outras] = m[9].trim().split(/\s+/);
      return { fsp: `${m[1]}/${m[2]}`, id: Number(m[3]), porta: Number(m[4]), servico: Number(m[5]), modo: m[7], vlan: Number(m[8]),
        cos: Number(cos) || 0, especial: !/^uni/i.test(m[6]) || m[7] !== "tag" || outras.slice(0, 6).some((x) => /^\d/.test(x)) };
    });
}
// VLANs de serviço (faixas). RP700 ("show service vlan"): blocos "service name / begin vid / end vid / uplink port : 20:1(tagged)".
// RP1200 ("show service_vlan all"): tabela sem as uplinks, que vêm de lerPortaVlan.
function lerFaixas(t) {
  const out = [];
  let b = null;
  for (const l of linhas(t)) {
    const c = l.match(/^\s*(service name|begin vid|end vid|uplink port|service type)\s*:\s*(.*?)\s*$/i);
    if (c && /name/i.test(c[1])) out.push(b = { nome: c[2], ini: null, fim: null, tipo: "", uplinks: [] });
    else if (c && b) {
      if (/begin/i.test(c[1])) b.ini = Number(c[2]);
      else if (/end/i.test(c[1])) b.fim = Number(c[2]);
      else if (/type/i.test(c[1])) b.tipo = c[2];
    }
    // As portas podem continuar na linha de baixo
    if (b) for (const m of l.matchAll(/(\d+):(\d+)\((\w+)\)/g)) b.uplinks.push({ porta: `${m[1]}/${m[2]}`, modo: /^untag/i.test(m[3]) ? "untag" : "tag" });
    const r = !c && l.match(/^\s*(\d+)\s+(\S+)\s+([a-z]+)\s+(\d+)\s+(\d+)\s*$/i);
    if (r) out.push({ id: Number(r[1]), nome: r[2], tipo: r[3], ini: Number(r[4]), fim: Number(r[5]), uplinks: [] });
  }
  return out.filter((x) => x.ini > 0 && x.fim >= x.ini);
}
// RP1200 "show port_vlan slot 19 port 2": "1800 ~ 1850(T)." ou "1850(U) ." = VLANs que passam na porta (T = com tag, U = sem)
const lerPortaVlan = (t) => linhas(t).flatMap((l) => [...l.matchAll(/(\d+)(?:\s*~\s*(\d+))?\s*\(([TU])\w*\)/gi)])
  .map((m) => ({ ini: Number(m[1]), fim: Number(m[2] || m[1]), modo: /^t/i.test(m[3]) ? "tag" : "untag" }));

module.exports = { linhas, lerServicos, lerFaixas, lerPortaVlan };
