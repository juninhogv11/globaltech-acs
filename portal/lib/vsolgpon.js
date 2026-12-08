"use strict";
// V-SOL GPON (V1600G1B) no Registrar ONU: leitura da configuração e comandos. Sem acesso à OLT (ver oltregistro.js).
// Sintaxe do "list" da própria OLT e formatos da configuração real (só leitura, 03/12/2026):
//   interface gpon 0/4
//     onu auto-learn                                   (a OLT autoriza ONU nova sozinha)
//     onu auto-learn line-profile name PON-04
//     onu add 1 profile default sn MONU00ABCDEF
//     onu 1 desc NOME | onu 1 profile line name PON-04 | onu 1 profile srv name PON-04 | onu 1 pri equid X
//   A VLAN vem dos perfis. Poucas ONUs têm tcont/gemport/service na própria ONU, sem perfil de linha.
//   Apagar: "no onu N" (nunca sem número: existem "no onu all" e "no onu offline"). Reiniciar: "onu N reboot".

const CONFERIR = "(confere a configuração da ONU na OLT antes de gravar)";
const SN = /\b([A-Za-z0-9]{4}[0-9A-Fa-f]{8})\b/;
const linhasDe = (txt) => String(txt || "").replace(/\x08/g, "").replace(/\r/g, "").split("\n").map((l) => l.trim());

function lerConfig(txt) {
  const onts = new Map(), pons = {}, perfis = { line: [], srv: [] };
  let pon = null;
  for (const l of linhasDe(txt)) {
    let m;
    if ((m = l.match(/^interface gpon (\d+\/\d+)$/))) { pon = m[1]; pons[pon] ||= { auto: false, line: null, srv: null }; continue; }
    if (/^(interface |exit$|!)/.test(l)) { pon = null; continue; }
    if ((m = l.match(/^profile (line|srv) id (\d+) name (.+)$/))) { perfis[m[1]].push({ id: Number(m[2]), nome: m[3], uso: 0 }); continue; }
    if (!pon) continue;
    if (l === "onu auto-learn") pons[pon].auto = true;
    else if ((m = l.match(/^onu auto-learn (line|srv)-profile name (.+)$/))) pons[pon][m[1]] = m[2];
    else if ((m = l.match(/^onu add (\d+) profile (\S+) (.+)$/))) {
      const sn = (m[3].match(/\bsn (\S+)/) || [])[1] || "";
      onts.set(`${pon}:${m[1]}`, { fsp: pon, id: Number(m[1]), sn, add: l, perfilOnu: m[2], desc: "", line: null, srv: null, linhas: [] });
    } else if ((m = l.match(/^onu (\d+) (.+)$/)) && onts.has(`${pon}:${m[1]}`)) {
      const x = onts.get(`${pon}:${m[1]}`);
      x.linhas.push(l);
      let k;
      if ((k = m[2].match(/^desc (.+)$/))) x.desc = k[1];
      else if ((k = m[2].match(/^profile (line|srv) name (.+)$/))) x[k[1]] = k[2];
    }
  }
  const lista = [...onts.values()].map((x) => ({ ...x,
    // tcont/gemport/service gravados na própria ONU: trocar o perfil apagaria ou duplicaria essa configuração
    propria: x.linhas.some((l) => /^onu \d+ (tcont|gemport|service|service-port|portvlan) /.test(l)),
    config: [`interface gpon ${x.fsp}`, x.add, ...x.linhas] }));
  for (const x of lista) for (const k of ["line", "srv"]) { const p = perfis[k].find((y) => y.nome === x[k]); if (p) p.uso++; }
  return { onts: lista, pons, perfis };
}

// "show onu auto-find": OnuIndex | Sn | State (o formato com ONU ainda não foi visto: vale a linha com um serial)
function lerAutofind(txt, fsp) {
  const out = [];
  for (const l of linhasDe(txt)) {
    const m = l.match(SN);
    if (!m || !/\d/.test(l.slice(0, m.index)) || out.some((x) => x.sn === m[1])) continue;
    out.push({ fsp, sn: m[1], modelo: "", versao: "", quando: "" });
  }
  return out;
}
// "show onu info": "GPON0/1:30 D401 default sn MONU00ABCDEF" -> Map id -> serial
function lerInfo(txt) {
  const m = new Map();
  for (const l of linhasDe(txt)) { const k = l.match(/^GPON\d+\/\d+:(\d+)\s.*\bsn\s+([A-Za-z0-9]{12,16})$/); if (k) m.set(Number(k[1]), k[2]); }
  return m;
}
// "show onu state": "1/1/1:30 enable disable DyingGasp 1(GPON)" -> online | offline | "" (não achada)
function lerEstadoOnu(txt, id) {
  for (const l of linhasDe(txt)) {
    // Firmware V1.4.6R: "GPON0/1:30 enable enable working MONU..."
    const k = l.match(/^(?:\d+\/\d+\/\d+|GPON\d+\/\d+):(\d+)\s+\S+\s+\S+\s+([A-Za-z]\w*)/);
    if (k && Number(k[1]) === id) return /^working$/i.test(k[2]) ? "online" : /^(dyinggasp|los|offline)$/i.test(k[2]) ? "offline" : "";
  }
  return "";
}

// "show mac address-table pon 4 21": "00ab.cdef.0123 302 Dynamic GPON0/4:21 1 158" -> MACs da ONU
const lerMacs = (txt, fsp, id) => linhasDe(txt).map((l) => l.match(/^([0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4})\s.*\bGPON(\d+\/\d+):(\d+)\b/i))
  .filter((m) => m && m[2] === fsp && Number(m[3]) === id).map((m) => m[1].replace(/\./g, "").toLowerCase());
// "show onu N pri wan_conn": só o login PPPoE (a mesma resposta traz a senha)
const lerLogins = (txt) => String(txt || "").replace(/[^\x20-\x7e\n]/g, "").split("\n").map((l) => (l.match(/pppoeUserName\s*:\s*(\S+)/) || [])[1]).filter(Boolean);

const modo = (fsp, linhas) => ["configure terminal", `interface gpon ${fsp}`, ...linhas, "exit", "exit"];
// Linhas que a ONU deve ter no fim; "propria" = só a descrição
const linhasOnu = (id, p) => [...(p.descricao ? [`onu ${id} desc ${p.descricao}`] : []),
  ...(p.line ? [`onu ${id} profile line name ${p.line}`] : []), ...(p.srv ? [`onu ${id} profile srv name ${p.srv}`] : [])];
const cmdsNova = (fsp, id, sn, perfilOnu, linhas) => [...modo(fsp, [`onu add ${id} profile ${perfilOnu} sn ${sn}`, ...linhas]), CONFERIR, "write"];
const cmdsCompletar = (t, linhas) => [...modo(t.fsp, linhas.filter((l) => !t.linhas.includes(l))), CONFERIR, "write"];
const cmdsRemover = (t) => [...modo(t.fsp, [`no onu ${t.id}`]), "write"];
// Resync: reaplica os perfis da própria ONU e reinicia (apagar faria a OLT recadastrá-la sozinha, com outro número e sem nome)
const cmdsResync = (t) => [...modo(t.fsp, [...t.linhas.filter((l) => /^onu \d+ profile (line|srv) name /.test(l)), `onu ${t.id} reboot`]), "write"];
// A OLT já cadastrou a ONU com outro número (auto-learn), ou o número previsto foi ocupado
function trocarId(cmds, de, para, jaCadastrada) {
  return cmds.filter((c) => !(jaCadastrada && /^onu add /.test(c)))
    .map((c) => c.replace(new RegExp(`^(onu (?:add )?)${de} `), `$1${para} `));
}

module.exports = { CONFERIR, lerConfig, lerAutofind, lerInfo, lerEstadoOnu, lerMacs, lerLogins, linhasOnu, cmdsNova, cmdsCompletar, cmdsRemover, cmdsResync, trocarId };
