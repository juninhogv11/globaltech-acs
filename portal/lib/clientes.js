"use strict";
// Procura o cliente de uma ONU no sistema de gestão (SGP ou Hubsoft), só leitura, para sugerir o nome na OLT.
// SGP: SGP_URL + SGP_APP + SGP_TOKEN no .env (os mesmos do ACS); Hubsoft: HUBSOFT_*.
// Busca pelo contrato, pelo login, pelo MAC e pelo serial. A resposta do SGP traz senhas: só saem daqui código, nome e login.
const env = require("./env");
const hubsoft = require("./hubsoft");

const TIMEOUT_MS = 6000;
const sgpAtivo = () => !!(env.SGP_URL && process.env.SGP_APP && process.env.SGP_TOKEN);
const ativo = () => hubsoft.ativo() || sgpAtivo();
const sistema = () => (hubsoft.ativo() ? "Hubsoft" : "SGP");

async function sgp(filtro) {
  let r;
  try {
    r = await fetch(`${env.SGP_URL}/api/ura/consultacliente`, {
      method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS),
      body: JSON.stringify({ ...filtro, app: process.env.SGP_APP, token: process.env.SGP_TOKEN }),
    });
  } catch (e) {
    throw new Error(e.name === "TimeoutError" ? `SGP não respondeu em ${TIMEOUT_MS / 1000} s` : "SGP: sem conexão");
  }
  if (r.status !== 200) throw new Error(r.status === 401 || r.status === 403 ? "SGP recusou o acesso (confira SGP_APP e SGP_TOKEN)" : `SGP: HTTP ${r.status}`);
  const j = await r.json().catch(() => { throw new Error("SGP devolveu resposta que não é JSON"); });
  return (Array.isArray(j.contratos) ? j.contratos : [])
    .filter((c) => Number(c.contratoStatus) !== 3 && !/cancelad/i.test(String(c.contratoStatusDisplay || "")))
    .map((c) => ({ id: c.clienteId, contrato: String(c.contratoId || ""), nome: String(c.razaoSocial || "").trim(), login: String(c.servico_login || "") }));
}
const BUSCA_SGP = {
  contrato: async (v) => (await sgp({ contrato: v })).filter((c) => c.contrato === v),
  login: (v) => sgp({ login: v }),
  // Serviço IPoE: o login é o MAC do roteador ("0000-0000-0000")
  MAC: async (v) => { const r = await sgp({ login: v.replace(/:/g, "").toLowerCase().match(/.{4}/g).join("-") }); return r.length ? r : sgp({ mac_dhcp: v }); },
  serial: (v) => sgp({ servico_serial: v }),
};
const procurar = async (por, v) => (!hubsoft.ativo() ? BUSCA_SGP[por](v) : por === "contrato" ? [] : hubsoft.buscarCliente(por, v));
const macPontos = (m) => String(m).replace(/[^0-9a-f]/gi, "").toUpperCase().match(/../g).join(":");

// { contratos, logins, macs, seriais } -> { id, nome, login, por } | null. Clientes diferentes na mesma busca = não dá para saber qual é.
async function buscar({ contratos = [], logins = [], macs = [], seriais = [] }) {
  for (const [por, valores] of [["contrato", contratos], ["login", logins], ["MAC", macs.map(macPontos)], ["serial", seriais]]) {
    const achados = new Map();
    for (const v of [...new Set(valores)].slice(0, 4)) {
      for (const c of await procurar(por, v)) if (c.nome) achados.set(String(c.id), c);
    }
    if (achados.size > 1) return null;
    if (achados.size) return { ...[...achados.values()][0], por };
  }
  return null;
}

// "MARIA DA SILVA SOUZA" -> "MARIA SILVA" (padrão de nomes da V-SOL GPON)
function nomeCurto(nome) {
  const p = nome.split(/\s+/).filter((x, i) => i === 0 || !/^(d[aeo]s?|e)$/i.test(x));
  return p.slice(0, 2).join(" ");
}

module.exports = { ativo, sistema, buscar, nomeCurto };
