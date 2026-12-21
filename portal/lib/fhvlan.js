"use strict";
// Criar VLAN na FiberHome AN5516. Os comandos seguem a forma que cada OLT guarda na própria configuração
// ("show startup-config" de uma RP700 e de uma RP1200 reais, 21/12/2026).
// RP700: a VLAN de serviço já leva a uplink (uma por serviço). RP1200: serviço, uplink e placas são comandos separados.
const olts = require("./olts");
const { rodar, erroDe, vlansFhCli } = require("./oltdetalhe");
const { salvar, ERRO_FH } = require("./fhregistro");

const bad = (m) => Object.assign(new Error(m), { status: 400 });
const MAX_FAIXA = 512;
const ehNova = (o) => o.tipo === "fh_an5516_rp1200";
const txtFaixa = (a, b) => (b > a ? `${a} a ${b}` : `${a}`);
const cruza = (x, ini, fim) => x.ini <= fim && x.fim >= ini;
const contem = (x, ini, fim) => x.ini <= ini && x.fim >= fim;

function validar(o, dados) {
  const ini = Number(dados.vlan), fim = dados.ate ? Number(dados.ate) : ini;
  if (![ini, fim].every((v) => Number.isInteger(v) && v >= 2 && v <= 4085)) throw bad("VLAN deve ser um número de 2 a 4085.");
  if (fim < ini) throw bad("A última VLAN da faixa deve ser maior que a primeira.");
  if (fim - ini + 1 > MAX_FAIXA) throw bad(`A faixa pode ter até ${MAX_FAIXA} VLANs.`);
  const nome = String(dados.descricao || "").trim();
  if (nome && !/^[A-Za-z][A-Za-z0-9_]{0,15}$/.test(nome)) throw bad("Nome: até 16 letras, números ou sublinhado, começando por letra (sem espaço).");
  const uplinks = [...new Set((Array.isArray(dados.uplinks) ? dados.uplinks : []).map(String))];
  if (uplinks.some((u) => !/^(19|20)\/\d{1,2}$/.test(u))) throw bad("Porta uplink inválida.");
  if (!uplinks.length) throw bad("Escolha a uplink por onde a VLAN vai passar.");
  if (!ehNova(o) && uplinks.length > 1) throw bad("Na RP700 cada VLAN de serviço leva uma uplink: crie uma de cada vez, com nomes diferentes.");
  return { ini, fim, nome, uplinks, salvar: dados.salvar !== false };
}

// VLANs de gerência: mexer nelas pode derrubar o acesso à OLT
const lerGerencia = (t) => [...String(t).matchAll(/^\s*(?:VLAN ID\s*:|manage vlan\s*:)\s*(\d+)/gim)].map((m) => Number(m[1]));
async function lerOlt(o, s) {
  await rodar(s, "cd service");
  const g = lerGerencia(await rodar(s, ehNova(o) ? "show manage_vlan all" : "show manage vlan all"));
  await rodar(s, "cd ..");
  if (!g.length) throw bad("O portal não conseguiu ler a VLAN de gerência da OLT; por segurança, nada foi enviado.");
  return { gerencia: g, faixas: await vlansFhCli(o, s) };
}

function montar(o, v, e) {
  const { ini, fim, nome, uplinks } = v, avisos = [];
  const g = e.gerencia.find((x) => x >= ini && x <= fim);
  if (g) throw bad(`A VLAN ${g} é a de gerência desta OLT: o portal não mexe nela.`);
  for (const u of uplinks) {
    const p = e.faixas.portas.find((x) => x.porta === u && cruza(x, ini, fim));
    if (p) throw bad(`A uplink ${u} já leva ${p.fim > p.ini ? "as VLANs" : "a VLAN"} ${txtFaixa(p.ini, p.fim)}${p.modo === "untag" ? " sem tag" : ""}.`);
  }
  const servicos = e.faixas.filter((x) => x.servico), sobre = servicos.filter((x) => cruza(x, ini, fim));
  const dentro = ehNova(o) && sobre.find((x) => contem(x, ini, fim));
  const nomeOk = () => {
    if (!nome) throw bad("Dê um nome para a VLAN (ex.: CLIENTES).");
    if (servicos.some((x) => x.nome.toUpperCase() === nome.toUpperCase())) throw bad(`Já existe uma VLAN de serviço com o nome ${nome} nesta OLT: escolha outro.`);
  };
  const cmds = ["cd vlan"];
  if (ehNova(o)) {
    if (dentro) avisos.push(`A VLAN ${txtFaixa(ini, fim)} já existe no serviço ${dentro.nome}: só vai ser colocada na uplink.`);
    else {
      if (sobre.length) throw bad(`A faixa ${txtFaixa(ini, fim)} cruza com o serviço ${sobre[0].nome} (${txtFaixa(sobre[0].ini, sobre[0].fim)}).`);
      nomeOk();
      const ids = new Set(servicos.map((x) => x.id));
      let id = 101;
      while (ids.has(id)) id++;
      cmds.push(`create service_vlan ${id}`, `set service_vlan ${id} ${nome} type data`, `set service_vlan ${id} vlan_begin ${ini} vlan_end ${fim}`);
    }
    for (const u of uplinks) { const [sl, p] = u.split("/"); cmds.push(`add vlan vlan_begin ${ini} vlan_end ${fim} tag uplink slot ${sl} port ${p}`); }
    cmds.push(`add vlan vlan_begin ${ini} vlan_end ${fim} tag allslot 0`);
  } else {
    nomeOk();
    for (const x of sobre) avisos.push(`A VLAN ${txtFaixa(ini, fim)} também está no serviço ${x.nome} (${txtFaixa(x.ini, x.fim)}), na uplink ${x.uplinks.map((u) => u.porta).join(", ") || "nenhuma"}.`);
    cmds.push(`set service ${nome} vid_begin ${ini} vid_end ${fim} uplink ${uplinks[0].replace("/", ":")} tagged service_type 1`);
  }
  cmds.push("cd ..");
  if (v.salvar) cmds.push("save");
  return { comandos: cmds, avisos, jaExiste: !!dentro };
}

const planejar = (o, dados) => {
  const v = validar(o, dados);
  return olts.sessaoCli(o.id, async (s) => montar(o, v, await lerOlt(o, s)));
};

const chave = (x) => `${x.nome}|${x.ini}|${x.fim}|${x.uplinks.filter((u) => u.modo).map((u) => u.porta + u.modo).sort()}`;
async function criar(o, dados) {
  const v = validar(o, dados), passos = [];
  let antes, pl, motivo = null, gravou = false;
  try {
    await olts.sessaoCli(o.id, async (s) => {
      antes = await lerOlt(o, s);
      pl = montar(o, v, antes); // refeito com a OLT lida agora
      if (Array.isArray(dados.comandos) && dados.comandos.join("\n") !== pl.comandos.join("\n")) throw bad("As VLANs da OLT mudaram depois da conferência: abra de novo e confira os comandos.");
      for (const c of pl.comandos) {
        let saida = "", erro = null;
        try { saida = c === "save" ? await salvar(s) : await rodar(s, c); erro = erroDe(saida) || (saida.match(ERRO_FH) || [null])[0]; }
        catch (err) { if (c !== "save") throw err; erro = err.message; }
        passos.push({ comando: c, saida: saida.trim().slice(0, 600), erro });
        if (!erro) { if (/^(set|create|add) /.test(c)) gravou = true; continue; }
        // "save" sem resposta não desfaz nada: a OLT também salva sozinha uma vez por dia
        if (c !== "save") { motivo = `A OLT recusou "${c}": ${erro.trim()}`; return; }
      }
    });
    // Confere em sessão nova: a VLAN passa nas uplinks e nenhuma outra faixa mudou
    if (!motivo) await olts.sessaoCli(o.id, async (s) => {
      const d = await lerOlt(o, s);
      const faltam = v.uplinks.filter((u) => !d.faixas.portas.some((x) => x.porta === u && x.modo === "tag" && contem(x, v.ini, v.fim)));
      const servico = d.faixas.some((x) => x.servico && contem(x, v.ini, v.fim));
      const agora = new Set(d.faixas.map(chave));
      const mudou = antes.faixas.filter((x) => !cruza(x, v.ini, v.fim) && !agora.has(chave(x))).map((x) => `${x.nome} ${txtFaixa(x.ini, x.fim)}`.trim());
      let placas = true;
      if (ehNova(o)) { await rodar(s, "cd vlan"); placas = /^\s*\d+\s+\S+\s+\S+\s+tag/m.test(await rodar(s, `show vlan_port ${v.ini}`)); await rodar(s, "cd .."); }
      motivo = !servico ? "a VLAN não apareceu na OLT" : faltam.length ? `a VLAN não passa na uplink ${faltam.join(", ")}`
        : !placas ? "a VLAN não chegou nas placas PON" : mudou.length ? `outra VLAN mudou: ${mudou.join(", ")}` : null;
      passos.push({ comando: "conferir na OLT", saida: motivo ? "" : `VLAN ${txtFaixa(v.ini, v.fim)} na uplink ${v.uplinks.join(", ")} (tag); as outras VLANs não mudaram`, erro: motivo });
    });
  } catch (err) {
    if (!passos.length) throw err; // nada foi enviado
    motivo = err.message;
    passos.push({ comando: "sessão com a OLT", saida: "", erro: motivo });
  }
  if (motivo && gravou) passos.push({ comando: "atenção", saida: "A OLT já aceitou parte dos comandos. Confira a aba VLANs antes de tentar de novo (ela salva a configuração sozinha uma vez por dia).", erro: null });
  return { ok: !motivo, motivo, jaExiste: pl.jaExiste, passos };
}

module.exports = { planejar, criar, _teste: { validar, montar, lerGerencia } };
