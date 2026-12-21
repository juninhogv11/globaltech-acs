"use strict";
// Registrar/Remover/Mover/Resync de ONU na FiberHome AN5516 (RP700 e RP1200) pelo Telnet. Usado por oltregistro.js e onurestaurar.js.
// A ONU entra na lista de liberadas (whitelist) pelo serial, numa posição livre da PON, com 1 serviço tag na porta 1
// (é assim em todas as ONUs conferidas das duas OLTs reais). A autorização foi testada numa RP700 em 21/12/2026: ONU online
// em menos de 1 minuto e MAC do cliente na VLAN. "save" e remoção também testados
// nela. RP1200: só o "save" foi testado; autorizar e remover foram montados pelo "list" da CLI.
// Mover = Remover (só offline) + Autorizar; quem junta as duas etapas é o oltregistro.js. Mover testado na RP700 em 21/12/2026 (PON 1/6 -> 1/10): ONU online em menos
// de 40 s. Com cadastro em outra PON e desligada lá, a ONU continua na lista das que esperam (é o que o Mover precisa).
// Resync: não apaga nem regrava nada. A OLT reenvia à ONU a VLAN já gravada ("apply onu ... vlan") e reinicia só aquela ONU.
const olts = require("./olts");
const oltcoleta = require("./oltcoleta");
const { rodar, erroDe, vlansFhCli } = require("./oltdetalhe");
const { linhas, lerServicos } = require("./fhcli");

const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const PASTA_SERVICO = { fh_an5516: ["epononu", "qinq"], fh_an5516_rp1200: ["onu", "lan"] };
const MAX_ONU = 128;
const SAVE_MS = 120000;
const ESPERA_MS = 5000;
const VOLTA_MS = 180000, CAIR_MS = 75000; // Resync: tempo para a ONU voltar e para ser vista caindo
// A senha física da ONU nunca aparece na tela nem no resultado
const mascarar = (t) => String(t || "").replace(/(\bpassword\s+)(?!null\b)\S+/gi, "$1******");
const SN_RE = /^[A-Z0-9]{4}[0-9A-F]{8}$/i;
const suporta = (o) => !!olts.FH_CLI[o.tipo];
const igual = (a, b) => String(a || "").toUpperCase() === String(b || "").toUpperCase();
// "AN5506-01-A1" (como a RP700 mostra) -> "5506-01-A1" (como o comando aceita)
const tipoCli = (t) => String(t || "").replace(/^AN(?=\d)/i, "");
const alvo = (o, fsp) => { const [s, p] = fsp.split("/"); return `slot ${s} ${olts.FH_CLI[o.tipo].pon} ${p}`; };

// ---------- Leitores ----------
function lerAutorizadas(t) {
  const onts = [];
  let total = 0, soma = 0;
  for (const l of linhas(t)) {
    const tot = l.match(/Total ITEM\s*=\s*(\d+)/i), item = l.match(/SLOT\s*=\s*\d+.*ITEM\s*=\s*(\d+)/i);
    if (tot) total = Number(tot[1]);
    else if (item) soma += Number(item[1]);
    const m = l.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+[APR]\s+(.*)$/);
    if (!m) continue;
    onts.push({ fsp: `${m[1]}/${m[2]}`, id: Number(m[3]), tipo: tipoCli(m[4]), online: /\bup\b/.test(m[5]),
      sn: (m[5].match(/(?:^|\s)([A-Z0-9]{4}[0-9A-F]{8})(?=\s|,|$)/i) || [])[1] || "" });
  }
  // Lista cortada faria o portal usar uma posição ocupada
  const esperado = Math.max(total, soma);
  if (!esperado && !onts.length && !/ITEM/i.test(t)) throw bad("A OLT não devolveu a lista de ONUs autorizadas.");
  if (onts.length < esperado) throw bad(`A lista de ONUs autorizadas veio incompleta (${onts.length} de ${esperado}): tente de novo.`);
  return onts;
}
function lerPendentes(t) {
  const out = [];
  let fsp = null;
  for (const l of linhas(t)) {
    const c = l.match(/SLOT\s*=\s*(\d+)\s*,?\s*PON\s*=\s*(\d+)/i);
    if (c) { fsp = `${c[1]}/${c[2]}`; continue; }
    const m = l.match(/^\s*\d+\s+(\S+)\s+([A-Z0-9]{4}[0-9A-F]{8})(?=\s|,|$)/i);
    if (m && fsp) out.push({ fsp, sn: m[2], modelo: tipoCli(m[1]) });
  }
  return out;
}
// ---------- Leitura da OLT (sessão começa e termina na raiz da CLI) ----------
async function naPasta(s, pastas, fn) {
  for (const p of pastas) await rodar(s, `cd ${p}`);
  const r = await fn();
  for (const _ of pastas) await rodar(s, "cd ..");
  return r;
}
async function lerListas(o, s, { pendentes = true } = {}) {
  const cli = olts.FH_CLI[o.tipo];
  return naPasta(s, [cli.pasta], async () => {
    const d = pendentes ? await rodar(s, `show discovery slot all ${cli.pon} all`, { ms: 60000 }) : "";
    const a = await rodar(s, `show authorization slot all ${cli.pon} all`, { ms: 60000 });
    // Modelo trocado no cadastro: a outra versão responde "Unknown command"
    for (const t of [d, a]) if (erroDe(t)) throw bad(`A OLT não aceitou o comando da ${o.tipoNome}: confira o tipo no cadastro (${erroDe(t)}).`);
    return { pendentes: lerPendentes(d), onts: lerAutorizadas(a) };
  });
}
const lerServicosPon = (o, s, fsp, id = "all") => naPasta(s, PASTA_SERVICO[o.tipo], async () =>
  lerServicos(await rodar(s, `show onufe_service ${alvo(o, fsp)} onu ${id}`, { ms: 60000 })));
// "antiga" = onde a ONU que está esperando já tem cadastro nesta OLT, lido agora (a coleta pode ter até 10 min)
const pendentes = (o) => olts.sessaoCli(o.id, async (s) => {
  const l = await lerListas(o, s);
  return { em: new Date().toISOString(), onus: l.pendentes.map((x) => ({ ...x, antiga: l.onts.find((y) => igual(y.sn, x.sn)) || null })) };
});

async function lerPon(o, s, fsp) {
  const l = await lerListas(o, s);
  const servicos = await lerServicosPon(o, s, fsp);
  const faixas = await vlansFhCli(o, s);
  return { ...l, servicos, faixas };
}
const contar = (l) => Object.entries(l.reduce((c, x) => ({ ...c, [x]: (c[x] || 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);

// ---------- Diálogo Autorizar ----------
async function opcoes(o, fsp, sn) {
  const e = await olts.sessaoCli(o.id, (s) => lerPon(o, s, fsp));
  const onu = e.pendentes.find((x) => x.fsp === fsp && igual(x.sn, sn));
  if (!onu) throw bad(`A ONU ${sn} não está mais esperando na PON ${fsp} (já autorizada ou desligada).`);
  const vlans = contar(e.servicos.map((x) => x.vlan)), tipos = contar(e.onts.map((x) => x.tipo));
  const ja = e.onts.find((x) => igual(x.sn, sn));
  const atual = ja ? await olts.sessaoCli(o.id, (s) => vlanAtual(o, s, ja)) : null;
  if (onu.modelo && !tipos.some(([t]) => t === onu.modelo)) tipos.push([onu.modelo, 0]);
  return { onu, fiberhome: true, vlans: vlans.map(([v, n]) => ({ vlan: Number(v), onus: n })), tipos: tipos.map(([tipo, n]) => ({ tipo, onus: n })),
    ...(atual ? { vlanAtual: atual.vlan } : {}),
    sugestao: { vlan: atual && atual.propria ? atual.vlan : vlans.length ? Number(vlans[0][0]) : null, manteve: !!(atual && atual.propria), tipo: onu.modelo } };
}
// VLAN que a ONU usa hoje. "propria" = diferente da mais usada na PON dela: ao mover, fica com ela; senão usa a da PON nova
async function vlanAtual(o, s, t) {
  const l = (await lerServicosPon(o, s, t.fsp)).filter((x) => x.fsp === t.fsp), sv = l.find((x) => x.id === t.id);
  return sv ? { vlan: sv.vlan, propria: Number(contar(l.map((x) => x.vlan))[0][0]) !== sv.vlan } : null;
}

// ---------- Planos ----------
const cmdsAutorizar = (o, p) => [...cmdsCadastro(o, p, [{ porta: 1, servico: 1, cos: 0, vlan: p.vlan }]), "save"];
// Cadastro completo de uma ONU (sem o "save"): whitelist pelo serial e os serviços de cada porta, na ordem da OLT
function cmdsCadastro(o, p, servicos) {
  const [s, n] = p.fsp.split("/"), pastas = PASTA_SERVICO[o.tipo], onu = `slot ${s} pon ${n} onu ${p.id}`;
  const portas = [...new Set(servicos.map((x) => x.porta))];
  return [`cd ${olts.FH_CLI[o.tipo].pasta}`,
    `set whitelist phy_addr address ${p.sn} password null action add ${alvo(o, p.fsp)} onu ${p.id} type ${p.tipo}`, "cd ..",
    ...pastas.map((x) => `cd ${x}`),
    ...portas.flatMap((pt) => { const l = servicos.filter((x) => x.porta === pt);
      return [`set epon ${onu} port ${pt} service number ${l.length}`,
        ...l.map((x, i) => `set epon ${onu} port ${pt} service ${i + 1} vlan_mode tag ${x.cos} 33024 ${x.vlan}`)]; }), // 33024 = 0x8100
    `apply onu ${s} ${n} ${p.id} vlan`,
    ...pastas.map(() => "cd ..")];
}
// RP1200 remove pela posição; RP700 só pelo serial + senha física da whitelist (a tela mostra a senha mascarada)
function cmdsRemover(o, t, senha) {
  return [`cd ${olts.FH_CLI[o.tipo].pasta}`,
    o.tipo === "fh_an5516_rp1200" ? `no whitelist ${alvo(o, t.fsp)} onu ${t.id}`
      : `set whitelist phy_addr address ${t.sn} password ${senha || "null"} action delete ${alvo(o, t.fsp)} onu ${t.id} type ${t.tipo}`,
    "cd ..", "save"];
}
// Só estes reiniciam UMA ONU. Na RP1200 o "reboot" da raiz reinicia a OLT: o comando só vai com slot, PON e ONU, no menu maintenance
const REINICIAR = { fh_an5516: { pasta: "gpononu", cmd: "reset" }, fh_an5516_rp1200: { pasta: "maintenance", cmd: "reboot" } };
const RE_REINICIAR = /^(reset|reboot) slot \d+ (link|pon) \d+ onulist \d+$/;
function cmdsResync(o, t) {
  const [s, n] = t.fsp.split("/"), pastas = PASTA_SERVICO[o.tipo], r = REINICIAR[o.tipo];
  return [...pastas.map((x) => `cd ${x}`), `apply onu ${s} ${n} ${t.id} vlan`, ...pastas.map(() => "cd .."),
    `cd ${r.pasta}`, `${r.cmd} ${alvo(o, t.fsp)} onulist ${t.id}`, "cd .."];
}
const resumoServicos = (l) => l.map((x) => `porta ${x.porta} serviço ${x.servico} ${x.modo} VLAN ${x.vlan}`).sort().join("; ");
function senhaDaLista(t, onu) {
  for (const l of linhas(t)) {
    const m = l.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+\S+\s+([A-Z0-9]{4}[0-9A-F]{8})(?:\s+(\S+))?/i);
    if (m && `${m[1]}/${m[2]}` === onu.fsp && Number(m[3]) === onu.id && igual(m[4], onu.sn)) return m[5] || "";
  }
  throw bad(`A ONU ${onu.sn} não está na lista de liberadas por serial da OLT: remova pela própria OLT.`);
}
// opt (só interno, nunca vem da tela): mover = a ONU já registrada (aqui ou em outra OLT) não impede, e volta em "ja";
// aguardar = espera a ONU aparecer na PON nova; offline = só remove desligada; semSave = o "save" fica para a etapa seguinte
async function plano(o, d, s, opt = {}) {
  const fsp = String(d.fsp || ""), sn = String(d.sn || "").trim();
  if (!/^\d{1,2}\/\d{1,2}$/.test(fsp)) throw bad("Porta PON inválida.");
  if (!SN_RE.test(sn)) throw bad("Serial inválido (4 letras ou números + 8 dígitos hexadecimais).");
  const etapa = { olt: o.id, oltNome: o.descricao, marca: "fiberhome" }, avisos = [];
  if (d.acao === "autorizar") {
    const vlan = Number(d.vlan);
    if (!(Number.isInteger(vlan) && vlan >= 1 && vlan <= 4094)) throw bad("VLAN deve ser de 1 a 4094.");
    const e = await lerPon(o, s, fsp);
    for (let i = 0; opt.aguardar && i < 8 && !e.pendentes.some((x) => x.fsp === fsp && igual(x.sn, sn)); i++) {
      await new Promise((r) => setTimeout(r, ESPERA_MS));
      Object.assign(e, await lerListas(o, s));
    }
    const onu = e.pendentes.find((x) => x.fsp === fsp && igual(x.sn, sn));
    const ja = e.onts.find((x) => igual(x.sn, sn));
    if (ja && !opt.mover) throw bad(`A ONU ${sn} já está autorizada nesta OLT (${ja.fsp}:${ja.id}): use Mover.`);
    if (!onu) throw bad(`A ONU ${sn} não está mais esperando na PON ${fsp} (desligada ou já autorizada).`);
    const fora = oltcoleta.todasOnus().map(([, x]) => x).find((x) => x.olt !== o.id && igual(x.sn, sn));
    if (fora && !opt.mover && !opt.aguardar) throw bad(`A ONU ${sn} já está registrada na OLT ${fora.oltNome} (${fora.index}): use Mover.`);
    const tipo = String(d.tipo || onu.modelo);
    if (!opt.aguardar && tipo !== onu.modelo && !e.onts.some((x) => x.tipo === tipo)) throw bad("Escolha o tipo da ONU.");
    if (!/^[\w-]{2,24}$/.test(tipo)) throw bad("Tipo de ONU inválido.");
    // Posição com serviço gravado também conta como ocupada: pode ser sobra de outra ONU
    const usados = new Set([...e.onts, ...e.servicos].filter((x) => x.fsp === fsp).map((x) => x.id));
    const id = Array.from({ length: MAX_ONU }, (_, i) => i + 1).find((i) => !usados.has(i));
    if (!id) throw bad(`A PON ${fsp} não tem posição livre.`);
    const [mais] = contar(e.servicos.map((x) => x.vlan));
    if (mais && Number(mais[0]) !== vlan) avisos.push(`A VLAN mais usada na PON ${fsp} é ${mais[0]}; você escolheu ${vlan}.`);
    if (!e.faixas.some((x) => x.uplinks.length && vlan >= x.ini && vlan <= x.fim)) avisos.push(`A VLAN ${vlan} não passa por nenhuma uplink desta OLT: o cliente pode ficar sem internet.`);
    if (tipo !== onu.modelo) avisos.push(`A OLT identificou a ONU como ${onu.modelo}; você escolheu ${tipo}.`);
    Object.assign(etapa, { titulo: `Autorizar a ONU ${onu.sn} na OLT ${o.descricao} (PON ${fsp}, posição ${id}, VLAN ${vlan})`,
      comandos: cmdsAutorizar(o, { fsp, sn: onu.sn, id, tipo, vlan }), id });
    return { acao: "autorizar", etapas: [etapa], avisos, onu: { fsp, id, sn: onu.sn, vlan }, ja: ja || null };
  }
  if (!["remover", "resync"].includes(d.acao)) throw bad("Ação inválida para a FiberHome.");
  const id = Number(d.id), { onts } = await lerListas(o, s, { pendentes: false });
  const t = onts.find((x) => x.fsp === fsp && x.id === id);
  if (!t) throw bad(`A ONU ${fsp}:${id} não está mais na OLT ${o.descricao} (já foi removida?). Atualize a lista.`);
  if (!igual(t.sn, sn)) throw bad(`A posição ${fsp}:${id} agora é de outra ONU (${t.sn || "sem serial"}), não de ${sn}: nada foi feito. Atualize a lista.`);
  if (d.acao === "resync") {
    if (!t.online) throw bad(`A ONU ${fsp}:${id} está offline: o Resync só é feito com ela online.`);
    const sv = (await lerServicosPon(o, s, fsp, id)).filter((x) => x.fsp === fsp && x.id === id);
    if (!sv.length) throw bad(`A ONU ${fsp}:${id} não tem VLAN gravada na OLT: não há o que reenviar. Remova e autorize de novo.`);
    Object.assign(etapa, { titulo: `Resync da ONU ${fsp}:${id} (${t.sn}) na OLT ${o.descricao}`, comandos: cmdsResync(o, t), id });
    return { acao: "resync", reinicia: true, etapas: [etapa], avisos, onu: { fsp, id, sn: t.sn, servicos: resumoServicos(sv) } };
  }
  const senha = o.tipo === "fh_an5516" ? await naPasta(s, [olts.FH_CLI[o.tipo].pasta], async () => senhaDaLista(await rodar(s, "show whitelist phy_addr", { ms: 60000 }), t)) : "";
  const servicos = (await lerServicosPon(o, s, fsp, id)).filter((x) => x.fsp === fsp && x.id === id);
  if (t.online && opt.offline) throw bad(`A ONU está online na OLT ${o.descricao} (${fsp}:${id}): só é removida offline.`);
  if (t.online) avisos.push(opt.mover ? `A ONU aparece ONLINE em ${fsp}:${id}: a remoção só acontece se ela estiver offline na hora.` : "Esta ONU está ONLINE: o cliente fica sem internet assim que ela for removida.");
  Object.assign(etapa, { titulo: `Remover a ONU ${fsp}:${id} (${t.sn}) da OLT ${o.descricao}`, comandos: cmdsRemover(o, t, senha).filter((c) => c !== "save" || !opt.semSave), id,
    backup: [`tipo ${t.tipo}`, ...servicos.map((x) => `porta ${x.porta} serviço ${x.servico} ${x.modo} VLAN ${x.vlan}`)] });
  if (opt.mover && servicos.length > 1) avisos.push(`A ONU tem ${servicos.length} serviços em ${fsp}:${id}; na porta nova o portal grava só a VLAN da porta 1.`);
  return { acao: "remover", etapas: [etapa], avisos, onu: { fsp, id, sn: t.sn } };
}

// ---------- Execução ----------
// "save": a RP700 leva uns 8 s, responde "Configuration saved to flash successfully." e NÃO devolve o prompt
// (visto em 21/12/2026): só um Enter o traz de volta. A RP1200 leva quase 1 minuto muda, responde "save config success" e devolve o prompt.
async function salvar(s) {
  s.silencioMax(SAVE_MS + 10000);
  s.enviar("save");
  let t = await s.esperar(/success|\bfail|unknown command|[>#]\s*$/i, SAVE_MS);
  // O prompt pode aparecer no meio da gravação (visto na RP700): se ela só disse que começou, continua esperando o resultado
  if (/trying save/i.test(t) && !/success|\bfail/i.test(t)) t += await s.esperar(/success|\bfail/i, SAVE_MS);
  if (!/#\s*$/.test(t)) {
    try { t += await s.esperar(/[>#]\s*$/, 2000); }
    catch { s.enviar(""); t += await s.esperar(/[>#]\s*$/, 15000); }
  }
  const txt = t.replace(/[\x00-\x08]/g, "").split("\n").filter((l) => l.trim() && !/^\s*save\s*$|[>#]\s*$/.test(l)).join("\n");
  if (!/success/i.test(t) && !erroDe(t) && !ERRO_FH.test(t)) throw new Error(`a OLT não disse que salvou${txt ? `; resposta: "${txt.trim().slice(-200)}"` : ""}`);
  return txt;
}
const ERRO_FH = /^.*(\[\s*ERR|\berror\b|\bfail(ed|ure)?\b|can not |unknown command|invalid).*$/im;
// Espera a ONU cair e voltar, e confere que as VLANs dela continuam as mesmas
async function conferirResync(o, s, { fsp, id, sn, servicos }, passos) {
  const t0 = Date.now();
  let caiu = false, online = false, passou = 0;
  s.silencioMax(60000);
  for (;;) {
    const t = (await lerListas(o, s, { pendentes: false })).onts.find((x) => x.fsp === fsp && x.id === id && igual(x.sn, sn));
    online = !!t && t.online; caiu = caiu || !online; passou = Date.now() - t0;
    if ((online && (caiu || passou > CAIR_MS)) || passou > VOLTA_MS) break;
    await new Promise((r) => setTimeout(r, ESPERA_MS));
  }
  const seg = Math.round(passou / 1000);
  const agora = resumoServicos((await lerServicosPon(o, s, fsp, id)).filter((x) => x.fsp === fsp && x.id === id)), igualVlan = agora === servicos;
  passos.push({ comando: "conferir na OLT (reinício e VLAN)", saida: `${!online ? `ainda offline depois de ${seg} s` : caiu ? `reiniciou e voltou online em ${seg} s` : `online, sem ser vista caindo em ${seg} s`}; ${agora || "sem VLAN"}`,
    erro: online && igualVlan ? null : "resultado diferente do esperado" });
  if (!igualVlan) return { motivo: `A VLAN da ONU mudou: era "${servicos}" e agora é "${agora || "nenhuma"}".`, aviso: null };
  if (!online) return { motivo: `A ONU reiniciou, mas não voltou online em ${seg} s. Confira na lista de ONUs em alguns minutos.`, aviso: null };
  return { motivo: null, aviso: caiu ? null : "A OLT aceitou os comandos, mas o portal não viu a ONU cair: ela pode não ter reiniciado." };
}
async function executar(o, d, guardarBackup, opt = {}) {
  let pl = null, motivo = null, gravou = false, aviso = null;
  const passos = [];
  try {
    await olts.sessaoCli(o.id, async (s) => {
      pl = await plano(o, d, s, opt); // refeito com a OLT lida agora
      const e = pl.etapas[0], { fsp, id, sn } = pl.onu;
      if (e.backup) guardarBackup({ acao: pl.acao, olt: o.id, oltNome: o.descricao, fsp, id, sn, config: e.backup });
      for (const c of e.comandos) {
        let saida = "", erro = null;
        try { saida = c === "save" ? await salvar(s) : await rodar(s, c, { sim: RE_REINICIAR.test(c) }); erro = erroDe(saida) || (saida.match(ERRO_FH) || [null])[0]; }
        catch (err) { if (c !== "save") throw err; erro = err.message; }
        passos.push({ comando: mascarar(c), saida: mascarar(saida.trim()), erro });
        if (!erro) { if (/ whitelist /.test(c)) gravou = true; continue; }
        if (c === "save") { aviso = `A OLT não confirmou o "save" (${erro.trim()}). Ela também salva sozinha uma vez por dia.`; break; }
        motivo = `A OLT recusou "${mascarar(c)}": ${erro.trim()}`;
        if (pl.acao === "autorizar" && gravou) motivo += `. A ONU ficou autorizada na posição ${fsp}:${id}, mas sem a VLAN: use Remover e autorize de novo.`;
        return;
      }
    });
    // Confere sempre numa sessão nova: um "save" sem resposta deixa a anterior sem serventia
    if (!motivo) await olts.sessaoCli(o.id, async (s) => {
      const { fsp, id, sn } = pl.onu;
      const t = (await lerListas(o, s, { pendentes: false })).onts.find((x) => x.fsp === fsp && x.id === id && igual(x.sn, sn));
      if (pl.acao === "remover") {
        passos.push({ comando: "conferir na OLT (ONUs autorizadas)", saida: t ? "a ONU continua autorizada" : "a ONU não está mais autorizada", erro: t ? "resultado diferente do esperado" : null });
        if (t) motivo = "A OLT aceitou os comandos, mas a ONU continua autorizada.";
        return;
      }
      if (pl.acao === "resync") { ({ motivo, aviso } = await conferirResync(o, s, pl.onu, passos)); return; }
      const sv = (await lerServicosPon(o, s, fsp, id)).find((x) => x.fsp === fsp && x.id === id && x.porta === 1);
      const certo = !!t && !!sv && sv.vlan === pl.onu.vlan;
      passos.push({ comando: "conferir na OLT (autorização e VLAN)", saida: `${t ? `autorizada em ${fsp}:${id}` : "não autorizada"}; VLAN ${sv ? sv.vlan : "nenhuma"}`, erro: certo ? null : "resultado diferente do esperado" });
      if (!certo) motivo = "A OLT aceitou os comandos, mas a autorização ou a VLAN não ficou como esperado.";
    });
  } catch (err) { motivo = motivo || err.message + (gravou ? " (a OLT já tinha aceitado parte dos comandos: atualize a lista e confira)" : ""); }
  return { pl, ok: !motivo, motivo: motivo || aviso, passos, conferido: !motivo };
}

// Onde a ONU está autorizada nesta OLT, lido agora
const achar = (o, sn) => olts.sessaoCli(o.id, async (s) => (await lerListas(o, s, { pendentes: false })).onts.find((x) => igual(x.sn, sn)) || null);
const planoInterno = (o, d, opt) => olts.sessaoCli(o.id, (s) => plano(o, d, s, opt));
// ---------- Restaurar ONUs (onurestaurar.js) ----------
// Tudo o que a cópia guarda e a restauração confere. A senha física da whitelist não entra: a ONU autoriza só pelo serial.
const estado = (o) => olts.sessaoCli(o.id, async (s) => {
  const l = await lerListas(o, s), sv = new Map();
  const t = await naPasta(s, PASTA_SERVICO[o.tipo], () => rodar(s, `show onufe_service slot all ${olts.FH_CLI[o.tipo].pon} all onu all`, { ms: 120000 }));
  if (erroDe(t)) throw bad(`A OLT não mostrou as VLANs das ONUs: ${erroDe(t)}`);
  for (const { fsp, id, ...x } of lerServicos(t)) sv.set(`${fsp}:${id}`, [...(sv.get(`${fsp}:${id}`) || []), x]);
  // Leitura cortada estragaria a cópia: quase toda ONU autorizada tem VLAN
  if (l.onts.length >= 10 && sv.size < l.onts.length / 2) throw bad(`A OLT mostrou a VLAN de só ${sv.size} das ${l.onts.length} ONUs: tente de novo.`);
  const vlans = new Set((await vlansFhCli(o, s)).filter((x) => x.uplinks.length).flatMap((x) => Array.from({ length: x.fim - x.ini + 1 }, (_, i) => x.ini + i)));
  return { em: new Date().toISOString(), autofind: l.pendentes, linhas: [], servicos: [], vlans: [...vlans].map((vlan) => ({ vlan })),
    onts: l.onts.map((x) => ({ fsp: x.fsp, id: x.id, sn: x.sn, desc: "", modelo: x.tipo, servicosFh: sv.get(`${x.fsp}:${x.id}`) || [] })) };
});
const chaveServico = (x) => `porta ${x.porta} VLAN ${x.vlan}`;
// Lote do Restaurar: cadastra cada ONU, grava uma vez e confere numa sessão nova. Marca y.erro, y.entrou e y.faltam
async function restaurarLote(o, lote) {
  let erroGravar = null;
  await olts.sessaoCli(o.id, async (s) => {
    for (const y of lote) {
      let fundo = 0;
      for (const c of y.comandosFh) {
        const t = await rodar(s, c), erro = erroDe(t) || (t.match(ERRO_FH) || [null])[0];
        if (!erro) { if (/^cd /.test(c)) fundo += c === "cd .." ? -1 : 1; if (/ whitelist /.test(c)) y.entrou = true; continue; }
        y.erro = `${y.entrou ? "Cadastrada, mas incompleta. " : ""}A OLT recusou "${mascarar(c)}": ${erro.trim()}`;
        break;
      }
      while (fundo-- > 0) await rodar(s, "cd ..");
    }
    if (lote.some((y) => y.entrou)) { try { const t = await salvar(s); erroGravar = erroDe(t) || (t.match(ERRO_FH) || [null])[0]; } catch (e) { erroGravar = e.message; } }
  });
  await olts.sessaoCli(o.id, async (s) => {
    const { onts } = await lerListas(o, s, { pendentes: false }), porPon = new Map();
    for (const y of lote.filter((z) => !z.erro)) {
      if (!onts.some((x) => x.fsp === y.fsp && x.id === y.id && igual(x.sn, y.x.sn))) { y.erro = "A OLT não ficou com o cadastro desta ONU."; continue; }
      if (!porPon.has(y.fsp)) porPon.set(y.fsp, await lerServicosPon(o, s, y.fsp));
      const tem = new Set(porPon.get(y.fsp).filter((x) => x.fsp === y.fsp && x.id === y.id).map(chaveServico));
      y.faltam = y.x.servicosFh.map(chaveServico).filter((c) => !tem.has(c));
    }
  });
  return { gravou: !erroGravar, erroGravar };
}
const planoPublico = async (o, d) => {
  const { ja, ...r } = await planoInterno(o, d);
  return { ...r, etapas: r.etapas.map(({ backup, ...e }) => ({ ...e, comandos: e.comandos.map(mascarar) })) };
};

module.exports = { salvar, ERRO_FH, suporta, pendentes, opcoes, plano: planoPublico, planoInterno, achar, mascarar, executar, estado, cmdsCadastro, restaurarLote, _teste: { lerAutorizadas, lerPendentes, cmdsAutorizar, cmdsRemover, cmdsResync, senhaDaLista, mascarar, salvar } };
