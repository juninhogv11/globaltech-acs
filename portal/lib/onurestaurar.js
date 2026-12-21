"use strict";
// Restaurar ONUs em massa: cópia diária da configuração das ONUs de cada OLT (separada por PON) e recadastro em lotes
// quando a OLT perde os cadastros e as ONUs voltam a pedir autorização.
// - A cópia só LÊ a OLT. Fica em data/onu-config/<olt>.json e entra no backup diário do ACS (02:00), por isso roda às 01:30.
// - Uma perda em massa não apaga a cópia boa: as ONUs que sumiram juntas ficam guardadas por 30 dias.
// - Nada é escrito na OLT sozinho: a tela sugere e quem usa o portal confirma.
// - Linhas com usuário/senha (PPPoE, ACS...) não são guardadas: a OLT mostra a senha cifrada ou em texto.
const fs = require("fs");
const path = require("path");
const { USERS_FILE } = require("./env");
const olts = require("./olts");
const oltcoleta = require("./oltcoleta");
const onunomes = require("./onunomes");
const vg = require("./vsolgpon");
const fh = require("./fhregistro");
const { rodar, erroDe } = require("./oltdetalhe");
const reg = require("./oltregistro");
const { oltDe, suportada: suportadaReg, estadoCdata, estadoCianet, ehVsolG, lerEstado, esquecer, normId, chaveColeta, vlanDe, limparNokia, limparDesc, cmdsAutorizarNokia, lerConfigVsol, presaVsol, ESPERA_VSOL, MAX_SOLTAR, mascarar, espera, PRIVADO } = reg.base;

const DIR = path.join(path.dirname(USERS_FILE), "onu-config");
const DIA = 86400000;
const HORA_COPIA = [1, 30];
const MIN_PERDA = 5;            // ONUs da cópia esperando autorização na mesma OLT = perda em massa
const GUARDAR_DIAS = 30, ENCOLHIDA_DIAS = 7;
const LOTES = [10, 20];
const PAUSA = 20000;            // entre lotes
const MAX_ONU = 128;
// C-DATA EPON: cópia e restauração pela CLI (estadoCdata); o Registrar ONU dela é à parte (pelo MAC)
// Cianet: lista branca de MAC por PON pela CLI (estadoCianet); sem número de ONU na OLT (o id é só a posição na lista)
const cdata = (o) => o.tipo === "cdata_epon", cianet = (o) => o.tipo === "cianet_epon";
const suportada = (o) => suportadaReg(o) || cdata(o) || ((cianet(o) || fh.suporta(o)) && o.temSenha);
const estadoDe = (o) => (cdata(o) ? estadoCdata(o) : cianet(o) ? estadoCianet(o) : fh.suporta(o) ? fh.estado(o) : lerEstado(o, true, true));
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const agora = () => new Date().toISOString();

// ---------- Cópia ----------
const arq = (id) => path.join(DIR, `${id}.json`);
function lerCopia(id) {
  try { return JSON.parse(fs.readFileSync(arq(id), "utf8")); } catch { return { pons: {} }; }
}
function salvarCopia(id, c) {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(arq(id) + ".tmp", JSON.stringify(c), { mode: 0o600 });
  fs.renameSync(arq(id) + ".tmp", arq(id));
}
const onusDa = (c) => Object.values(c.pons).flat();
const chave = (x) => normId(x.sernum || x.sn);
// Há ONU com cadastro velho esquecido noutra PON da mesma OLT: a posição conta, e a da PON em que ela aparece tem preferência
const lugar = (x) => `${chave(x)}|${x.fsp}`;
function procurador(c) {
  const m = new Map();
  for (const x of onusDa(c)) m.set(chave(x), [...(m.get(chave(x)) || []), x]);
  return (p) => { const l = m.get(chave(p)) || []; return l.find((x) => x.fsp === p.fsp) || l[0]; };
}

const SECRETO = new RegExp(`${PRIVADO.source}|pppoe|shared.?key|passphrase|passwd|\\bpsk\\b|\\bwpa`, "i");
// Só os campos que os comandos usam, sem as linhas com usuário/senha (privado = alguma ficou de fora)
function limpa(t) {
  let privado = false;
  const f = (l) => (l || []).filter((c) => {
    const txt = typeof c === "string" ? c : c.raw, s = SECRETO.test(txt) && !/^(onu \d+ )?(desc|description|name) /.test(txt);
    privado = privado || s;
    return !s;
  });
  const x = { fsp: t.fsp, id: t.id, sn: t.sn, desc: t.desc || "" };
  for (const k of ["sernum", "idx", "add", "confirm", "iface", "modelo", "perfilOnu", "linha", "servico", "desc1"]) if (t[k] != null) x[k] = t[k];
  for (const k of ["ontCmds", "servicePorts", "linhas", "onuIf", "mng", "ifaceExtra", "slots", "tr069", "qos"]) if (t[k] && !(k === "linhas" && t.iface) && !(k === "servicePorts" && t.vports)) x[k] = f(t[k]);
  if (t.servicosFh) x.servicosFh = t.servicosFh;
  if (t.vports) x.vports = t.vports.map((v) => ({ nome: v.nome, linhas: f(v.linhas) }));
  if (t.portas) x.portas = t.portas.map((p) => ({ porta: p.porta, linhas: f(p.linhas) }));
  if (privado) x.privado = true;
  return x;
}
const tamanho = (x) => [x.ontCmds, x.servicePorts, x.linhas, x.onuIf, x.mng, x.ifaceExtra, x.slots, x.tr069, x.qos, x.servicosFh, ...(x.vports || []).map((v) => v.linhas), ...(x.portas || []).map((p) => p.linhas)]
  .reduce((n, l) => n + (l || []).length, 0);

// Junta a leitura nova com a cópia anterior sem deixar uma perda em massa estragar a cópia boa
function juntar(antes, novas, em = agora()) {
  const velhas = new Map(onusDa(antes).map((x) => [lugar(x), x])), vistas = new Set(novas.map(lugar));
  const velhice = (d) => (Date.parse(em) - Date.parse(d)) / DIA;
  const encolheu = (x) => { const v = velhas.get(lugar(x)); return !!v && ((v.desc && !x.desc) || tamanho(x) < tamanho(v) * 0.6); };
  const enc = new Set(novas.filter(encolheu).map(lugar));
  const out = novas.map((x) => {
    const v = velhas.get(lugar(x));
    if (!enc.has(lugar(x)) || !(v.encolheu ? velhice(v.encolheu) <= ENCOLHIDA_DIAS : enc.size >= MIN_PERDA)) return x;
    const { perdida, ...r } = v;
    return { ...r, encolheu: v.encolheu || em };
  });
  const sumidas = [...velhas.values()].filter((x) => !vistas.has(lugar(x)));
  const recentes = sumidas.filter((x) => !x.perdida);
  for (const x of sumidas) {
    if (x.perdida ? velhice(x.perdida) <= GUARDAR_DIAS : recentes.length >= MIN_PERDA) out.push({ ...x, perdida: x.perdida || em });
  }
  const pons = {};
  for (const x of out.sort((a, b) => a.fsp.localeCompare(b.fsp, "en", { numeric: true }) || a.id - b.id)) (pons[x.fsp] ||= []).push(x);
  return pons;
}

async function copiar(id) {
  const o = oltDe(id), c = lerCopia(id);
  if (!suportada(o)) throw bad(`A cópia das ONUs ainda não é feita para ${o.tipoNome}.`);
  try {
    const est = await estadoDe(o);
    if (o.tipo === "nokia") {
      const porOnt = new Map();
      const q = await olts.sessaoCli(id, (s) => rodar(s, "info configure qos interface flat", { ms: 300000 }));
      for (const l of limparNokia(q)) {
        const m = l.match(/^configure qos interface (\d+(?:\/\d+){4})\/\d+\/\d+ upstream-queue \d+ bandwidth-profile /);
        if (m) porOnt.set(m[1], [...(porOnt.get(m[1]) || []), l]);
      }
      if (est.onts.length && !porOnt.size) throw bad("A OLT não mostrou os perfis de banda das ONTs.");
      est.onts = est.onts.map((t) => ({ ...t, qos: porOnt.get(t.idx) || [] }));
    }
    const coleta = new Map(oltcoleta.todasOnus().filter(([, x]) => x.olt === id).map(([k, x]) => [chaveColeta(x), [k, x]]));
    const velhas = new Map(onusDa(c).map((x) => [chave(x), x]));
    const novas = est.onts.filter((t) => t.sn).map((t) => {
      const x = limpa(t), k = coleta.get(chave(t)), v = velhas.get(chave(t));
      // ZTE: a CLI mostra o nome como "********"; o verdadeiro vem do SNMP da coleta
      if (!x.desc) x.desc = (o.tipo === "zte" && ((k && k[1].descricao) || (v && v.desc))) || "";
      const cli = (k && onunomes.clienteDe(...k)) || null;
      if (cli || (v && v.cliente)) x.cliente = cli ? cli.nome : v.cliente;
      return x;
    });
    const pons = juntar(c, novas);
    salvarCopia(id, { em: agora(), tentou: agora(), erro: null, tipo: o.tipo, oltNome: o.descricao, pons });
  } catch (e) {
    salvarCopia(id, { ...c, tentou: agora(), erro: e.message });
    throw e;
  }
}
let copiando = false;
async function copiarTodas(ids = null) {
  if (copiando) return;
  copiando = true;
  try {
    const h = new Date(); h.setHours(...HORA_COPIA, 0, 0);
    if (h > new Date()) h.setDate(h.getDate() - 1);
    for (const o of olts.listar().filter((x) => x.ativo && suportada(x) && (!ids || ids.includes(x.id)))) {
      const c = lerCopia(o.id), t = trabalhos.get(o.id);
      if (t && !t.fim) continue;
      if (!ids && (Date.parse(c.em) >= h.getTime() || (c.erro && Date.now() - Date.parse(c.tentou) < 3600000))) continue;
      try { await copiar(o.id); } catch (e) { console.error(new Date().toISOString(), `cópia das ONUs da OLT ${o.descricao}: ${e.message}`); }
    }
  } finally { copiando = false; }
}

// ONUs copiadas das outras OLTs do mesmo tipo (modelo para uma OLT ainda vazia)
const onusDoTipo = (tipo, menos) => olts.listar().filter((o) => o.tipo === tipo && o.id !== menos)
  .flatMap((o) => onusDa(lerCopia(o.id)).filter((x) => !x.privado).map((x) => ({ ...x, deFora: true, desc: `${x.desc ? x.desc + ", " : ""}OLT ${o.descricao}` })));

// ---------- Comandos de uma ONU ----------
const re = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Blocos { entra, linhas, opc }: opc = linhas que a OLT pode recusar sem estragar o cadastro (nome e afins)
function blocos(o, x, id, usadosSp) {
  if (cianet(o)) return { antes: [{ linhas: [x.add] }] };
  if (fh.suporta(o)) return { antes: [{ linhas: fh.cmdsCadastro(o, { fsp: x.fsp, id, sn: x.sn, tipo: x.modelo }, x.servicosFh) }] };
  if (cdata(o)) {
    const pt = x.fsp.split("/").pop();
    return { antes: [{ entra: "interface epon 0/0", linhas: [x.add.replace(/^ont add \d+ \d+ /, `ont add ${pt} ${id} `),
      ...x.linhas.map((c) => c.replace(/^(ont (?:[a-z][\w-]* )+)\d+ \d+/, `$1${pt} ${id}`))] }] };
  }
  if (o.tipo === "vsol") return { antes: [{ entra: `interface epon ${x.fsp}`, linhas: [x.confirm.replace(/\bonuid \d+/, `onuid ${id}`)] }],
    depois: [{ entra: `interface epon ${x.fsp}`, linhas: linhasDe(x, id) }] };
  if (ehVsolG(o)) return { antes: [{ entra: `interface gpon ${x.fsp}`, linhas: [...(x.completar ? [] : [x.add.replace(/^onu add \d+ /, `onu add ${id} `)]), ...linhasDe(x, id)] }] };
  if (o.tipo === "nokia") return { antes: [{ linhas: cmdsAutorizarNokia({ fsp: x.fsp, vlan: null, perfil: null, sernum: x.sernum, descricao: limparDesc(x.desc, o) || x.sn }, x, id).slice(0, -2) }] };
  if (o.tipo === "zte") {
    const nome = String(x.desc || "").normalize("NFD").replace(/[^\w .:@/-]/g, "").trim().slice(0, 64);
    return { antes: [{ entra: `interface gpon_olt-${x.fsp}`, linhas: [x.add.replace(/^onu \d+ /, `onu ${id} `)] },
      { entra: `interface gpon_onu-${x.fsp}:${id}`, linhas: x.onuIf.filter((c) => !/^(name|description) /.test(c)) },
      ...(x.mng.length ? [{ entra: `pon-onu-mng gpon_onu-${x.fsp}:${id}`, linhas: x.mng }] : []),
      ...x.vports.filter((v) => v.linhas.length).map((v) => ({ entra: `interface ${v.nome.replace(/^vport-\S+?\.\d+:/, `vport-${x.fsp}.${id}:`)}`, linhas: v.linhas })),
      ...(nome ? [{ entra: `interface gpon_onu-${x.fsp}:${id}`, linhas: [`name ${nome}`, `description ${nome}`], opc: true }] : [])] };
  }
  const [f, sl, pt] = x.fsp.split("/");
  return { antes: [{ entra: `interface gpon ${f}/${sl}`, linhas: [x.add.replace(/^ont add \d+ \d+ /, `ont add ${pt} ${id} `), ...x.ontCmds.map((c) => c.replace(/^(ont (?:[a-z][\w-]* )+)\d+ \d+/, `$1${pt} ${id}`))] },
    { linhas: x.servicePorts.map((sp) => {
      const l = sp.raw.replace(new RegExp(`gpon ${re(x.fsp)} ont \\d+`), `gpon ${x.fsp} ont ${id}`);
      if (usadosSp.has(sp.index)) return l.replace(/^service-port \d+ /, "service-port "); // índice já em uso: a OLT escolhe outro
      usadosSp.add(sp.index);
      return l;
    }) }] };
}
const linhasDe = (x, id) => x.linhas.map((l) => l.replace(/^onu \d+ /, `onu ${id} `));
const opcional = (o, l) => ehVsolG(o) && /^onu \d+ pri /.test(l);

// ---------- O que dá para restaurar agora ----------
// V-SOL GPON cadastra a ONU sozinha e sem nome: só conta como perdida se ela tinha nome na cópia
const perdeu = (p, x) => !!x && (!p.completar || !!x.desc);
const emOutraOlt = (id) => new Map(oltcoleta.todasOnus().filter(([, x]) => x.olt !== id && !x.soLista).map(([, x]) => [chaveColeta(x), x.oltNome]));
async function analisar(id) {
  const o = oltDe(id);
  if (!suportada(o)) throw bad(`Restaurar ONUs ainda não é feito para ${o.tipoNome}.`);
  const c = lerCopia(id), achar = procurador(c);
  if (!onusDa(c).length) throw bad(`Ainda não há cópia das ONUs da OLT ${o.descricao}.`);
  const est = await estadoDe(o);
  const fora = emOutraOlt(id), cad = new Set(est.onts.map(chave));
  const vlans = new Set(est.vlans.map((v) => v.vlan)), usados = new Set(est.onts.map((x) => `${x.fsp}:${x.id}`));
  const usadosSp = new Set(est.onts.flatMap((x) => (Array.isArray(x.servicePorts) ? x.servicePorts : []).map((sp) => sp.index)));
  let semCopia = 0;
  const onus = [];
  for (const p of est.autofind) {
    const k = chave(p), x = achar(p);
    if (!x) { semCopia++; continue; }
    if (!perdeu(p, x)) continue;
    if (cad.has(k) && !p.completar && !p.antiga) continue;
    if (onus.some((y) => y.sn === k)) continue;
    const vs = cdata(o) || cianet(o) ? [...new Set([...(x.linhas || []).join("\n").matchAll(/\b(?:user-vlan|eth \d+ vlan) (\d+)/g)].map((m) => Number(m[1])))]
      : ehVsolG(o) ? [] : fh.suporta(o) ? x.servicosFh.map((s) => s.vlan) : x.servicePorts ? x.servicePorts.map((sp) => sp.vlan) : [vlanDe(o, o.tipo === "zte" ? { servicePorts: x.vports.flatMap((v) => v.linhas) } : x)].filter((v) => v != null);
    const semVlan = vs.find((v) => !vlans.has(v));
    const falta = (l, n) => (l.some((y) => y.id === n) ? "" : n);
    const motivo = x.fsp !== p.fsp ? `apareceu na PON ${p.fsp}; na cópia está na ${x.fsp}. Use Registrar ONU`
      : fora.has(k) ? `está cadastrada também na OLT ${fora.get(k)}. Use Mover em Registrar ONU`
      : p.antiga ? "tem outro cadastro nesta OLT. Use Registrar ONU"
      : p.completar && x.linhas.some((l) => /^onu \d+ (tcont|gemport|service|service-port|portvlan) /.test(l)) ? "a OLT já a cadastrou com o perfil da PON, e ela usava configuração própria. Use Completar em Registrar ONU"
      : fh.suporta(o) && !x.servicosFh.length ? "não tinha VLAN gravada na cópia. Use Registrar ONU"
      : fh.suporta(o) && x.servicosFh.some((s) => s.especial) ? "usa VLAN em modo especial (transparente, multicast ou QinQ), que o portal não refaz. Use Registrar ONU ou refaça na OLT"
      : semVlan != null ? `a VLAN ${semVlan} não existe mais na OLT`
      : x.linha != null && falta(est.linhas, x.linha) !== "" ? `o perfil de linha ${x.linha} não existe mais na OLT`
      : x.servico != null && falta(est.servicos, x.servico) !== "" ? `o perfil de serviço ${x.servico} não existe mais na OLT`
      : o.tipo === "vsol" && !/^confirm onu mac /.test(x.confirm) ? "não é autorizada por MAC" : "";
    onus.push({ sn: k, fsp: p.fsp, idAntigo: x.id, id: null, nome: x.cliente || x.desc, vlan: vs[0] ?? null, privado: !!x.privado, motivo, x: { ...x, completar: p.completar } });
  }
  // Número antigo quando está livre; senão o menor livre da PON (reserva primeiro os antigos)
  const ok = onus.filter((y) => !y.motivo);
  for (const y of ok) {
    const k = `${y.fsp}:${y.idAntigo}`;
    if (y.x.completar) y.id = y.x.completar; else if (!usados.has(k)) { usados.add(k); y.id = y.idAntigo; }
  }
  for (const y of ok) for (let i = 1; y.id == null && i <= MAX_ONU; i++) if (!usados.has(`${y.fsp}:${i}`)) { usados.add(`${y.fsp}:${i}`); y.id = i; }
  for (const y of ok) if (y.id == null) y.motivo = "a PON não tem número livre"; else y.blocos = blocos(o, y.x, y.id, usadosSp);
  return { o, copia: c, onus, semCopia };
}
const comandosDe = (y) => [...y.blocos.antes, ...(y.blocos.depois || [])].flatMap((b) => [...(b.entra ? [b.entra] : []), ...b.linhas]).map(y.x.servicosFh ? fh.mascarar : mascarar);
async function analise(id) {
  const a = await analisar(id);
  return { olt: id, oltNome: a.o.descricao, tipo: a.o.tipo, copiaEm: a.copia.em, semCopia: a.semCopia, minPerda: MIN_PERDA, lotes: LOTES,
    onus: a.onus.map((y) => ({ sn: y.sn, fsp: y.fsp, id: y.id, idAntigo: y.idAntigo, nome: y.nome, vlan: y.vlan, privado: y.privado, motivo: y.motivo, comandos: y.motivo ? [] : comandosDe(y) })) };
}

// Quantas das ONUs pendentes estão na cópia, na mesma PON (aviso de perda em massa)
function perda(id, pendentes) {
  const achar = procurador(lerCopia(id)), fora = emOutraOlt(id);
  const n = (pendentes || []).filter((p) => { const x = achar(p); return perdeu(p, x) && x.fsp === p.fsp && !p.antiga && !fora.has(chave(p)); }).length;
  return { onus: n, massa: n >= MIN_PERDA };
}

// ---------- Aviso automático ----------
// A coleta normal mostra quando muitas ONUs da cópia sumiram da OLT; só então o portal lê as que esperam autorização.
const alertas = new Map(); // olt -> { em, onus }
const olhada = new Map(); // olt -> { em, some, massa }
async function vigiar() {
  const res = oltcoleta.resumo().coletas, todas = oltcoleta.todasOnus();
  for (const o of olts.listar().filter((x) => x.ativo && suportada(x))) {
    const c = lerCopia(o.id), col = res[o.id], t = trabalhos.get(o.id);
    if (!col || !onusDa(c).length || (t && !t.fim)) continue;
    const tem = new Map(todas.filter(([, x]) => x.olt === o.id).map(([, x]) => [chaveColeta(x), x]));
    const vazia = /tabela SNMP vazia/.test(col.erro || "");
    if (col.erro && !vazia) continue;
    const some = onusDa(c).filter((x) => vazia || !tem.has(chave(x)) || (ehVsolG(o) && x.desc && !tem.get(chave(x)).descricao)).length;
    if (some < MIN_PERDA) { alertas.delete(o.id); continue; }
    // Sem perda confirmada e sem sumir mais nenhuma (ex.: clientes desligados depois de restaurar): olha só a cada 6 h
    const u = olhada.get(o.id), min = u ? (Date.now() - u.em) / 60000 : Infinity;
    if (min < 30 || (min < 360 && !u.massa && some <= u.some)) continue;
    const v = { em: Date.now(), some, massa: false };
    olhada.set(o.id, v);
    // Cianet: o Registrar ONU não lista as recusadas; lê direto da lista da OLT
    const r = cianet(o) ? await estadoCianet(o).then((e) => ({ onus: e.autofind }), (e) => ({ erro: e.message }))
      : (await reg.naoAutorizadas(true, [o.id])).olts[0];
    if (!r || r.erro) continue;
    const p = perda(o.id, r.onus);
    v.massa = p.massa;
    if (p.massa) {
      if (!alertas.has(o.id)) console.log(agora(), `Restaurar ONUs: ${p.onus} ONUs já cadastradas esperando autorização na OLT ${o.descricao}`);
      alertas.set(o.id, { em: agora(), onus: p.onus });
    } else alertas.delete(o.id);
  }
}

// ---------- Restauração em lotes ----------
const trabalhos = new Map(); // olt -> trabalho (um por OLT; em memória)

async function rodarLote(o, lote, incompletas) {
  if (fh.suporta(o)) { lote.forEach((y) => { y.comandosFh = y.blocos.antes[0].linhas; }); return fh.restaurarLote(o, lote); }
  const nokia = o.tipo === "nokia", hw = olts.ehHuawei(o.tipo), sai = hw ? "quit" : "exit";
  return olts.sessaoCli(o.id, async (s) => {
    const cmd = async (c, opt) => {
      const t = await rodar(s, c, { ms: 60000, ...opt });
      return { t, erro: erroDe(t) || ((cdata(o) || cianet(o)) && (/^\s*(Error|Failure)\b.*$/im.exec(t) || [])[0]) || null };
    };
    if (nokia) {
      if (s.promptRe) s.promptRe = new RegExp(s.promptRe.source.replace("{0,40}", "{0,160}"));
      await cmd("environment inhibit-alarms mode batch");
    }
    const entrar = async () => { if (!nokia && !cianet(o)) await cmd(hw || cdata(o) ? "config" : "configure terminal"); };
    const sair = async () => { if (cianet(o)) return; if (nokia) await cmd("exit all"); else { await cmd(sai); await cmd(sai); } };
    const enviar = async (y, lista) => {
      let principal = lista === y.blocos.antes && !y.x.completar;
      for (const b of lista) {
        if (b.entra) { const { erro } = await cmd(b.entra); if (erro) { y.erro = `A OLT recusou "${b.entra}": ${erro}`; return; } }
        for (const l of b.linhas) {
          let { erro } = await cmd(l);
          if (erro && b.opc && / .* /.test(l)) ({ erro } = await cmd(l.replace(/^(\S+) (.*)$/, (_, a, n) => `${a} ${n.replace(/\s+/g, "_")}`))); // nome com espaço recusado
          if (erro && !b.opc && !opcional(o, l)) {
            y.erro ||= `${principal ? "" : "Cadastrada, mas incompleta. "}A OLT recusou "${mascarar(l)}": ${erro}`;
            y.entrou = !principal;
            if (principal) { if (b.entra) await cmd(sai); return; }
          }
          principal = false;
        }
        if (b.entra) await cmd(sai);
      }
    };
    await entrar();
    for (const y of lote) await enviar(y, y.blocos.antes);
    if (o.tipo === "vsol") {
      // A configuração "onu N ctc ..." só fica gravada depois que a ONU registra (ver oltregistro.js): espera o lote junto
      const faltam = new Set(lote.filter((y) => !y.erro)), soltas = new Map([...faltam].map((y) => [y, { desde: Date.now(), n: 0 }]));
      let ate = Date.now() + ESPERA_VSOL;
      while (faltam.size && Date.now() < ate) {
        await espera(5000);
        for (const fsp of new Set([...faltam].map((y) => y.fsp))) {
          await cmd(`interface epon ${fsp}`);
          const { t } = await cmd("show onu auth-info"), af = (await cmd("show onu auto-find")).t;
          for (const y of faltam) if (y.fsp === fsp) {
            const l = (t.match(new RegExp(`^\\s*EPON${re(fsp)}:${y.id}\\s.*$`, "im")) || [""])[0];
            if (/\bonline\b/i.test(l) && /\bFinish\b/i.test(l)) { faltam.delete(y); continue; }
            const p = soltas.get(y);
            if (p.n < MAX_SOLTAR && !/\bonline\b/i.test(l) && presaVsol(af, y.x.sn, p.desde)) {
              await cmd(`no onu auth onuid ${y.id}`); await cmd(y.blocos.antes[0].linhas[0]);
              p.n++; p.desde = Date.now(); ate = p.desde + ESPERA_VSOL;
            }
          }
          await cmd(sai);
        }
      }
      await espera(3000);
      const pend = [...lote.filter((y) => !y.erro), ...incompletas];
      for (let i = 0; i < 4 && pend.length; i++) {
        if (i) await espera(10000);
        await sair();
        const est = new Map(lerConfigVsol(await rodar(s, "show running-config", { ms: 240000 })).map((x) => [`${x.fsp}:${x.id}`, x]));
        await entrar();
        for (const y of pend) { const tem = new Set((est.get(`${y.fsp}:${y.id}`) || { linhas: [] }).linhas); y.faltam = linhasDe(y.x, y.id).filter((l) => !tem.has(l)); }
        const com = pend.filter((y) => y.faltam.length);
        if (!com.length || i === 3) break;
        for (const y of com) { await cmd(`interface epon ${y.fsp}`); for (const l of y.faltam) await cmd(l); await cmd(sai); }
      }
    } else if (ehVsolG(o)) {
      await sair();
      const est = new Map(vg.lerConfig(await rodar(s, "show running-config", { ms: 240000 })).onts.map((x) => [`${x.fsp}:${x.id}`, x]));
      for (const y of lote.filter((z) => !z.erro)) {
        const r = est.get(`${y.fsp}:${y.id}`);
        if (!r || chave(r) !== y.sn) { y.erro = "A OLT não ficou com o cadastro desta ONU."; continue; }
        y.faltam = linhasDe(y.x, y.id).filter((l) => !opcional(o, l) && !r.linhas.includes(l));
      }
    }
    await sair();
    // C-DATA grava sozinha (autosave a cada 2 min)
    if (cdata(o)) return { gravou: true, erroGravar: null };
    const g = await cmd(hw ? "save" : cianet(o) ? "system save" : nokia ? "admin save" : "write", { sim: true, ms: 180000 });
    return { gravou: !g.erro, erroGravar: g.erro };
  });
}

async function trabalhar(t, alvos) {
  const o = oltDe(t.olt), tent = new Map(), feitas = new Map();
  let incompletas = [];
  const anotar = (y) => {
    const r = { sn: y.sn, fsp: y.fsp, id: y.id, nome: y.nome, ok: !y.erro && !(y.faltam || []).length,
      motivo: y.erro || ((y.faltam || []).length ? `Cadastrada, mas falta configuração: ${mascarar(y.faltam.join(" | "))}` : y.privado ? "Refazer na OLT o usuário/senha que ela tinha (não fica na cópia)" : "") };
    feitas.set(y.sn, r);
    t.onus = [...feitas.values()];
  };
  const dormir = async (ms) => { for (const ate = Date.now() + ms; Date.now() < ate && !t.parar;) await espera(Math.min(1000, Math.max(1, ate - Date.now()))); };
  for (;;) {
    if (t.parar) { t.motivo = "Parada por quem usa o portal."; break; }
    t.fase = "lendo a OLT";
    let a;
    try { a = await analisar(o.id); }
    catch (e) { t.fase = "a OLT não respondeu: nova tentativa em 1 min"; await dormir(60000); if (t.parar) continue; a = await analisar(o.id); }
    const fila = a.onus.filter((y) => !y.motivo && alvos.has(y.sn) && !(feitas.get(y.sn) || {}).ok && (tent.get(y.sn) || 0) < 2)
      .sort((x, y) => (tent.get(x.sn) || 0) - (tent.get(y.sn) || 0));
    if (!fila.length || t.parar) { if (t.parar) continue; break; }
    const lote = fila.slice(0, t.lote);
    lote.forEach((y) => tent.set(y.sn, (tent.get(y.sn) || 0) + 1));
    t.numLote++; t.fase = `cadastrando ${lote.length} ONUs`;
    incompletas = incompletas.filter((y) => !lote.some((z) => z.sn === y.sn));
    let r;
    try { r = await rodarLote(o, lote, incompletas); }
    catch (e) {
      // Conexão caiu no meio do lote: na V-SOL a conferência final reenvia o que faltou; nas outras a pessoa confere
      t.motivo = `A conexão com a OLT caiu no meio do lote: ${e.message}`;
      for (const y of lote) if (o.tipo === "vsol") { if (!y.erro) y.faltam = linhasDe(y.x, y.id); } else y.erro ||= "A conexão caiu durante o cadastro: confira esta ONU na OLT.";
      lote.forEach(anotar);
      incompletas = o.tipo === "vsol" ? [...lote.filter((y) => !y.erro), ...incompletas] : [];
      if (incompletas.length) { t.fase = "a OLT não respondeu: nova tentativa em 1 min"; await dormir(60000); }
      break;
    }
    esquecer(o.id);
    [...lote, ...incompletas].forEach(anotar);
    incompletas = o.tipo === "vsol" ? [...lote, ...incompletas].filter((y) => !y.erro && y.faltam.length) : [];
    console.log(agora(), `Restaurar ONUs por ${t.usuario}: OLT ${o.descricao}, lote ${t.numLote}, ${lote.filter((y) => feitas.get(y.sn).ok).length} de ${lote.length} ok`);
    if (!r.gravou) { t.motivo = `A OLT não gravou a configuração: ${r.erroGravar}`; break; }
    if (lote.every((y) => y.erro)) { t.motivo = `Nenhuma ONU do lote foi aceita, então o portal parou. ${lote[0].erro}`; break; }
    if (fila.length > lote.length || lote.some((y) => y.erro && !y.entrou)) { t.fase = "pausa para a OLT respirar"; await dormir(t.pausa); }
  }
  if (incompletas.length && !t.parar) {
    t.fase = "conferindo as que ficaram incompletas";
    await rodarLote(o, [], incompletas);
    incompletas.forEach(anotar);
  }
  for (const sn of alvos) if (!feitas.has(sn)) t.restantes.push(sn);
}

async function iniciarTrabalho(id, d, usuario) {
  const o = oltDe(id), atual = trabalhos.get(id);
  if (!suportada(o)) throw bad(`Restaurar ONUs ainda não é feito para ${o.tipoNome}.`);
  if (atual && !atual.fim) throw bad("Já há uma restauração em andamento nesta OLT.", 409);
  const alvos = new Set((Array.isArray(d.sns) ? d.sns : []).map(String)), lote = Number(d.lote);
  if (!alvos.size) throw bad("Escolha as ONUs a restaurar.");
  if (!LOTES.includes(lote)) throw bad(`O lote deve ser de ${LOTES.join(" ou ")} ONUs.`);
  const t = { olt: id, oltNome: o.descricao, usuario, inicio: agora(), fim: null, total: alvos.size, lote, numLote: 0, fase: "começando", motivo: "", onus: [], restantes: [], pausa: PAUSA, parar: false };
  trabalhos.set(id, t);
  trabalhar(t, alvos).catch((e) => { t.motivo = e.message; console.error(agora(), `Restaurar ONUs, OLT ${o.descricao}: ${e.message}`); })
    .finally(() => { t.fim = agora(); t.fase = ""; alertas.delete(id); olhada.delete(id); esquecer(id); });
  return t;
}
function parar(id) {
  const t = trabalhos.get(id);
  if (!t || t.fim) throw bad("Nenhuma restauração em andamento nesta OLT.");
  t.parar = true;
  return t;
}

function situacao() {
  return { copiando, hora: HORA_COPIA.map((n) => String(n).padStart(2, "0")).join(":"), minPerda: MIN_PERDA,
    olts: olts.listar().filter((o) => o.ativo).map((o) => {
      const c = lerCopia(o.id), l = onusDa(c);
      return { olt: o.id, oltNome: o.descricao, tipoNome: o.tipoNome, suportado: suportada(o), em: c.em || null, erro: c.erro || null, onus: l.length, perdidas: l.filter((x) => x.perdida).length,
        pons: Object.entries(c.pons).map(([pon, x]) => ({ pon, onus: x.length })), alerta: alertas.get(o.id) || null, trabalho: trabalhos.get(o.id) || null };
    }) };
}
const avisos = () => [...alertas].map(([id, a]) => ({ olt: id, oltNome: (olts.listar().find((o) => o.id === id) || {}).descricao, ...a })).filter((a) => a.oltNome);
// Cópia de uma PON (consulta na tela, sem os comandos)
const copiaPon = (id, pon) => (lerCopia(oltDe(id).id).pons[pon] || []).map((x) => ({ id: x.id, sn: chave(x), nome: x.cliente || x.desc, desc: x.desc, perdida: x.perdida || null }));

function iniciar() {
  let ocupado = false;
  const passar = async () => {
    if (ocupado) return;
    ocupado = true;
    await copiarTodas().catch((e) => console.error(agora(), `cópia das ONUs: ${e.message}`));
    await vigiar().catch((e) => console.error(agora(), `aviso de perda de ONUs: ${e.message}`));
    ocupado = false;
  };
  setTimeout(passar, 240000).unref();
  setInterval(passar, 300000).unref();
}

module.exports = { iniciar, copiarTodas, onusDoTipo, situacao, avisos, analise, perda, copiaPon, restaurar: iniciarTrabalho, parar,
  _teste: { juntar, limpa, blocos, onusDa, chave, copiar, vigiar, lerCopia, trabalhos, MIN_PERDA } };
