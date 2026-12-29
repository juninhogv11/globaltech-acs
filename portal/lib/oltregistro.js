"use strict";
// Registrar ONU (Huawei MA5608T / MA5800): ONUs não autorizadas (autofind), Autorizar, Mover e Resync.
// V-SOL EPON e ZTE C610: Autorizar, Mover e Resync com comandos próprios (formatos mais abaixo; sem perfis de linha/serviço).
// Formatos conferidos (só leitura) na OLT-SABINOPOLIS (MA5800-X17 V100R021) em 02/12/2026:
//   "display current-configuration section gpon" (399 ONTs) + "section bbs-config" (400 service-ports) em ~4 s:
//     interface gpon 0/3
//     ont add 0 1 sn-auth "48575443XXXXXXXX" omci ont-lineprofile-id 1 ont-srvprofile-id 7 desc "NOME_zone_..."
//     ont port native-vlan 0 1 eth 1 vlan 1001 priority 0      (bridge)   |   ont port route 0 5 eth 1 enable (roteador)
//     service-port 3210 vlan 1001 gpon 0/3/0 ont 1 gemport 1 multi-service user-vlan 1001 tag-transform translate inbound ...
//   As linhas quebram em ~80 colunas (até no meio da descrição) e a paginação deixa recuo: juntarLinhas() remonta.
//   Perfis de serviço com o nome do modelo da ONU (EG8145V5, HG8310M...): o modelo do autofind escolhe o perfil.
//   "display ont autofind all" sem ONUs: "Failure: The automatically found ONTs do not exist" (o formato com ONUs
//   — blocos "Number / F/S/P / Ont SN / Ont EquipmentID" — é o da documentação; ainda sem ONU pendente na OLT real).
// A ONU nova COPIA a configuração de uma ONU já registrada do mesmo perfil (de preferência na mesma PON), trocando
// porta, ID (a OLT escolhe), serial, descrição e a VLAN. Linhas com dados do cliente (PPPoE, IP, senha) nunca são copiadas.
// Toda ação mostra os comandos antes (plano) e guarda a configuração antiga em data/onu-backups.json antes de apagar.
const fs = require("fs");
const path = require("path");
const { USERS_FILE } = require("./env");
const olts = require("./olts");
const oltcoleta = require("./oltcoleta");
const vg = require("./vsolgpon");
const fh = require("./fhregistro");
const { rodar, erroDe, lerVlanAll, lerVsolConfig: lerVsolGeral, vlansDeTexto } = require("./oltdetalhe");
const oltperfis = require("./oltperfis");
const clientes = require("./clientes");
const onudesde = require("./onudesde");

const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
const BK_FILE = path.join(path.dirname(USERS_FILE), "onu-backups.json");

function oltDe(id) {
  const o = olts.listar().find((x) => x.id === id);
  if (!o) throw bad("OLT não encontrada.", 404);
  return o;
}
// Autorizar e Mover: Huawei, V-SOL (EPON), ZTE C610 e Nokia ISAM. Resync: Huawei, V-SOL e ZTE C610; na Nokia é o
// "Reenviar configuração" (só o que falta, sem apagar: o apagar e cadastrar travou ONT MONU no teste real de 02/12/2026).
const RESYNC_TIPOS = new Set(["vsol", "zte", "nokia"]);
const OUTRAS = new Set(["vsol", "vsol_gpon", "zte", "nokia"]);
const ehVsolG = (o) => o.tipo === "vsol_gpon"; // plano próprio (planoVsolG): a OLT autoriza ONU nova sozinha e a VLAN vem dos perfis
const ehOutra = (o) => OUTRAS.has(o.tipo); // V-SOL / ZTE / Nokia (comandos próprios, sem perfis de linha/serviço)
const suportada = (o) => olts.ehHuawei(o.tipo) || ehOutra(o);
const exigirSuportada = (o) => { if (!suportada(o)) throw bad(`Registrar ONU ainda não é feito para ${o.tipoNome} (Huawei, V-SOL, ZTE C610 e Nokia).`); };
// Serial (Huawei/ZTE/Nokia, maiúsculo; a Nokia mostra "MONU:00ABCDEF") ou MAC (V-SOL EPON: 12 hex minúsculos) para comparar ONUs
function normId(s) {
  const t = String(s || "").trim();
  // Antes do teste de MAC: na Tumiritinga há serial só com hexadecimais ("hhhh:hhhhhhhh"), que pareceria um MAC
  if (/^[A-Z0-9]{4}:[0-9A-F]{8}$/i.test(t)) return t.replace(":", "").toUpperCase();
  if (/^[0-9a-f]{2}([:-]?[0-9a-f]{2}){5}$/i.test(t) || /^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/i.test(t)) return t.toLowerCase().replace(/[^0-9a-f]/g, "");
  return t.toUpperCase();
}
const macComPontos = (s) => normId(s).match(/../g).join(":");

// ---------- Serial ----------
// "48575443AABBCCDD" <-> "HWTCAABBCCDD"
function snDeHex(hex) {
  const h = String(hex || "").toUpperCase();
  if (!/^[0-9A-F]{16}$/.test(h)) return h;
  const v = Buffer.from(h.slice(0, 8), "hex").toString("latin1");
  return /^[A-Z0-9]{4}$/.test(v) ? v + h.slice(8) : h;
}
function snParaHex(sn) {
  const s = String(sn || "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  if (/^[0-9A-F]{16}$/.test(s)) return s;
  if (/^[A-Z0-9]{4}[0-9A-F]{8}$/.test(s)) return Buffer.from(s.slice(0, 4), "latin1").toString("hex").toUpperCase() + s.slice(4);
  return null;
}

// ---------- Leitores ----------
function lerAutofind(txt) {
  const out = [];
  for (const bloco of String(txt || "").split(/^\s*Number\s*:/im).slice(1)) {
    const campo = (nome) => { const m = bloco.match(new RegExp(`^\\s*${nome}\\s*:[ \\t]*(.*?)\\s*$`, "im")); return m ? m[1] : ""; };
    const fsp = campo("F/S/P").replace(/\s/g, ""), snTxt = campo("Ont SN");
    if (!/^\d+\/\d+\/\d+$/.test(fsp) || !snTxt) continue;
    const hex = (snTxt.match(/^([0-9A-F]{16})\b/i) || [])[1];
    const par = snTxt.match(/\(([A-Z0-9]{4})-?([0-9A-F]{8})\)/i);
    const sn = par ? (par[1] + par[2]).toUpperCase() : hex ? snDeHex(hex) : snTxt.split(/\s/)[0].toUpperCase();
    out.push({ fsp, sn, snHex: hex ? hex.toUpperCase() : snParaHex(sn), modelo: campo("Ont EquipmentID"),
      versao: campo("Ont SoftwareVersion") || campo("Ont Version"), fabricante: campo("VendorID"), quando: campo("Ont autofind time") });
  }
  return out;
}

// Junta as linhas quebradas da configuração (largura do terminal) e tira o recuo deixado pela paginação.
// Linha nova = começa com um comando de configuração; o resto é continuação da anterior (a quebra mantém o espaço no fim).
const NOVA_LINHA = /^(ont |service-port |interface |port |#|return\b|\[|<|monitor |quit\b|undo |vlan |display |Command:|MA\d|Failure|%)/;
function juntarLinhas(txt) {
  const out = [];
  for (const bruta of String(txt || "").replace(/\r/g, "").split("\n")) {
    const l = bruta.replace(/^\s+/, "");
    if (!l.trim()) continue;
    if (!out.length || NOVA_LINHA.test(l)) out.push(l); else out[out.length - 1] += l;
  }
  return out.map((x) => x.replace(/\s+$/, ""));
}

// Configuração das ONTs: [{fsp, id, add, sn, linha, servico, desc, ontCmds[], servicePorts[{index, vlan, raw}]}]
function lerConfig(txt) {
  const onts = new Map();
  let fsAtual = null;
  for (const l of juntarLinhas(txt)) {
    let m;
    if ((m = l.match(/^interface gpon (\d+\/\d+)$/))) { fsAtual = m[1]; continue; }
    if (/^(#|\[|<)/.test(l)) continue;
    if ((m = l.match(/^ont add (\d+) (\d+) (.*)$/)) && fsAtual) {
      const r = m[3];
      onts.set(`${fsAtual}/${m[1]}:${m[2]}`, {
        fsp: `${fsAtual}/${m[1]}`, id: Number(m[2]), add: l, ontCmds: [], servicePorts: [],
        sn: snDeHex((r.match(/sn-auth "?([0-9A-F]{16})"?/i) || [])[1] || ""),
        linha: Number((r.match(/ont-lineprofile-id (\d+)/) || [])[1] ?? NaN),
        servico: Number((r.match(/ont-srvprofile-id (\d+)/) || [])[1] ?? NaN),
        desc: (r.match(/desc "(.*)"\s*$/) || [])[1] || "",
      });
      continue;
    }
    if ((m = l.match(/^ont (?:[a-z][\w-]* )+(\d+) (\d+)(?: |$)/)) && fsAtual) {
      const x = onts.get(`${fsAtual}/${m[1]}:${m[2]}`);
      if (x) x.ontCmds.push(l);
      continue;
    }
    if ((m = l.match(/^service-port (\d+) vlan (\d+) gpon (\d+\/\d+\/\d+) ont (\d+) /))) {
      const x = onts.get(`${m[3]}:${m[4]}`);
      if (x) x.servicePorts.push({ index: Number(m[1]), vlan: Number(m[2]), raw: l });
    }
  }
  return [...onts.values()];
}
function lerPerfis(txt) {
  const out = [];
  for (const l of String(txt || "").split("\n")) {
    const m = l.match(/^\s*(\d+)\s+(\S+)\s+(\d+)\s*$/);
    if (m) out.push({ id: Number(m[1]), nome: m[2], uso: Number(m[3]) });
  }
  return out;
}
const runState = (txt) => ((String(txt).match(/Run state\s*:\s*(\S+)/i) || [])[1] || "").toLowerCase();

// Dados do cliente que não podem ir para outra ONU nem aparecer na tela/log
const PRIVADO = /\b(ipconfig|internet-config|wan-config|policy-route-config)\b|password|username|user-account/i;

// ---------- V-SOL EPON ("show running-config"; conferido na OLT Porto da Globaltech em 02/12/2026) ----------
//   interface epon 0/1
//     confirm onu mac aa:bb:cc:dd:ee:ff onuid 1 auth-mode mac      (vínculo MAC -> ID, num bloco "interface epon" próprio)
//     onu 1 ctc eth 1 vlan pvid 401 pri 1 | onu 1 description NOME | onu 4 profile srv id 401
//   A lista "onu mac-auth add MAC" (MACs liberados) não é mexida. O "--More--" deixa espaços no começo da linha.
//   Remover: "no onu auth onuid N" no modo da PON ("no onu N" sozinho = "Command incomplete"). Conferido na Porto em
//   02/12/2026: a ONU cai na hora e fica RECUSADA ("Rejected by White-list authentication") até o "confirm onu mac ...
//   onuid N"; depois registra em ~10 s e aceita os "onu N ctc ...". Sem pedido de confirmação.
//   ATENÇÃO ao consultar a ajuda da CLI: "comando ?" seguido de Enter EXECUTA o comando quando ele já está completo.
function lerConfigVsol(txt) {
  const onts = new Map();
  let pon = null;
  const onu = (id) => {
    const k = `${pon}:${id}`;
    if (!onts.has(k)) onts.set(k, { fsp: pon, id, sn: "", desc: "", confirm: null, linhas: [] });
    return onts.get(k);
  };
  for (const bruta of String(txt || "").replace(/\x08/g, "").replace(/\r/g, "").split("\n")) {
    const l = bruta.trim();
    let m;
    if ((m = l.match(/^interface epon (\d+\/\d+)$/))) { pon = m[1]; continue; }
    if (/^(interface |exit$|!)/.test(l)) { pon = null; continue; }
    if (!pon) continue;
    if ((m = l.match(/^confirm onu (mac|loid) (\S+) onuid (\d+)\b/))) {
      const x = onu(Number(m[3])); x.confirm = l; x.sn = m[1] === "mac" ? m[2].toLowerCase() : m[2];
    } else if ((m = l.match(/^onu (\d+) (.+)$/))) {
      const x = onu(Number(m[1])); x.linhas.push(l);
      const d = m[2].match(/^description (.*)$/); if (d) x.desc = d[1];
    }
  }
  return [...onts.values()].filter((x) => x.confirm)
    .map((x) => ({ ...x, config: [`interface epon ${x.fsp}`, x.confirm, ...x.linhas], privado: x.linhas.some((c) => PRIVADO.test(c)) }));
}
const ESPERAR_ONLINE = "(espera a ONU voltar online, até 2 min)";
const CONFERIR_VSOL = "(confere no running-config e reenvia o que faltar)";
// A configuração "onu N ctc ..." vai para a ONU pelo OAM: só depois que ela registrar de novo. No 1º teste real
// (Porto 0/1:19, 02/12/2026) as linhas enviadas logo que a ONU apareceu "online" foram aceitas sem erro mas NÃO
// ficaram gravadas (a ONU voltou na VLAN 1); reenviadas depois, "Msg:Config set ok!". Por isso: espera online +
// "Finish" (troca OAM concluída) e, antes do write, confere no running-config e reenvia o que faltar.
const cmdsResyncVsol = (t) => ["configure terminal", `interface epon ${t.fsp}`, `no onu auth onuid ${t.id}`, t.confirm, ESPERAR_ONLINE, ...t.linhas, "exit", "exit", CONFERIR_VSOL, "write"];

// ---------- ZTE C610 ("show running-config"; conferido na OLT Joao de Barro da Globaltech em 02/12/2026) ----------
//   interface gpon_olt-1/3/1 / onu 1 type ALL sn TPLGXXXXXXXX                     (seção xpon)
//   interface gpon_onu-1/3/1:1 / name, description, tcont 1 profile 1G, gemport 1 tcont 1
//   pon-onu-mng gpon_onu-1/3/1:1 / service internet gemport 1 vlan 401, vlan port eth_0/1 mode tag vlan 401
//   interface vport-1/3/1.1:1 / service-port 1 user-vlan 401 vlan 401           (seção MSAN)
//   Blocos terminam em "$". Linhas quebram em 80 colunas (continuação sem recuo); o "--More--" deixa 10 espaços.
//   Remover: "no onu N" no modo gpon_olt (apaga junto gpon_onu, pon-onu-mng e vport).
function linhasZte(txt) {
  const out = [];
  let ant = 0;
  for (let l of String(txt || "").replace(/\x08/g, "").replace(/\r/g, "").split("\n")) {
    if (/^ {10}/.test(l)) l = l.slice(10);
    if (ant >= 80 && out.length) out[out.length - 1] += l; else out.push(l);
    ant = l.length;
  }
  return out.map((x) => x.trim()).filter(Boolean);
}
function lerConfigZte(txt) {
  const onts = new Map();
  let bloco = null;
  const onu = (pon, id) => {
    const k = `${pon}:${id}`;
    if (!onts.has(k)) onts.set(k, { fsp: pon, id, sn: "", desc: "", nome: "", add: null, onuIf: [], mng: [], vports: new Map() });
    return onts.get(k);
  };
  for (const l of linhasZte(txt)) {
    let m;
    if ((m = l.match(/^interface gpon_olt-(\d+\/\d+\/\d+)$/))) { bloco = { tipo: "olt", pon: m[1] }; continue; }
    if ((m = l.match(/^interface gpon_onu-(\d+\/\d+\/\d+):(\d+)$/))) { bloco = { tipo: "if", x: onu(m[1], Number(m[2])) }; continue; }
    if ((m = l.match(/^pon-onu-mng gpon_onu-(\d+\/\d+\/\d+):(\d+)$/))) { bloco = { tipo: "mng", x: onu(m[1], Number(m[2])) }; continue; }
    if ((m = l.match(/^interface (vport-(\d+\/\d+\/\d+)\.(\d+):\d+)$/))) {
      const x = onu(m[2], Number(m[3]));
      if (!x.vports.has(m[1])) x.vports.set(m[1], []);
      bloco = { tipo: "vport", lista: x.vports.get(m[1]) };
      continue;
    }
    if (l === "$" || /^(!|interface |pon-onu-mng )/.test(l)) { bloco = null; continue; }
    if (!bloco) continue;
    if (bloco.tipo === "olt") {
      if ((m = l.match(/^onu (\d+) type (\S+) sn (\S+)/))) { const x = onu(bloco.pon, Number(m[1])); x.add = l; x.sn = m[3].toUpperCase(); x.modelo = m[2]; }
    } else if (bloco.tipo === "if") {
      // A C610 mostra name/description como "********" (running-config e detail-info; Joao de Barro, 02/12/2026):
      // reenviar gravaria os asteriscos no lugar do nome real -> a linha fica de fora e a ONU é marcada
      if (/^(name|description) \*+$/.test(l)) { bloco.x.mascarado = true; continue; }
      bloco.x.onuIf.push(l);
      if ((m = l.match(/^description (.*)$/))) bloco.x.desc = m[1];
      else if ((m = l.match(/^name (.*)$/))) bloco.x.nome = m[1];
    } else if (bloco.tipo === "mng") bloco.x.mng.push(l);
    else bloco.lista.push(l);
  }
  return [...onts.values()].filter((x) => x.add).map((x) => {
    const vports = [...x.vports].filter(([, l]) => l.length).map(([nome, linhas]) => ({ nome, linhas }));
    const todas = [...x.onuIf, ...x.mng, ...vports.flatMap((v) => v.linhas)];
    return { fsp: x.fsp, id: x.id, sn: x.sn, modelo: x.modelo, desc: x.desc || x.nome, nomeMascarado: !!x.mascarado, add: x.add, onuIf: x.onuIf, mng: x.mng, vports,
      servicePorts: vports.flatMap((v) => v.linhas.filter((l) => /^service-port /.test(l))),
      privado: todas.some((c) => PRIVADO.test(c)),
      config: [`interface gpon_olt-${x.fsp}`, x.add, `interface gpon_onu-${x.fsp}:${x.id}`, ...x.onuIf, `pon-onu-mng gpon_onu-${x.fsp}:${x.id}`, ...x.mng,
        ...vports.flatMap((v) => [`interface ${v.nome}`, ...v.linhas])] };
  });
}
// Mesma ordem do running-config: cadastro, interface da ONU (tcont/gemport), pon-onu-mng e por fim os vport (service-port)
const cmdsResyncZte = (t) => ["configure terminal", `interface gpon_olt-${t.fsp}`, `no onu ${t.id}`, t.add, "exit",
  ...(t.onuIf.length ? [`interface gpon_onu-${t.fsp}:${t.id}`, ...t.onuIf, "exit"] : []),
  ...(t.mng.length ? [`pon-onu-mng gpon_onu-${t.fsp}:${t.id}`, ...t.mng, "exit"] : []),
  ...t.vports.flatMap((v) => [`interface ${v.nome}`, ...v.linhas, "exit"]),
  "end", "write"];

// ---------- Nokia ISAM (conferido na OLT Tumiritinga, 7362 DF-16GW, em 02/12/2026; só leitura) ----------
//   info configure equipment ont flat: "configure equipment ont interface 1/1/1/1/2 sw-ver-pland disabled desc1 Bridge
//     desc2 "..." sernum MONU:00ABCDEF subslocid WILDCARD ... log-auth-pwd plain:****** ...", "... admin-state up" e
//     "configure equipment ont slot 1/1/1/1/2/1 planned-card-type ethernet plndnumdataports 1 plndnumvoiceports 0"
//   info configure bridge flat: "configure bridge port 1/1/1/1/2/1/1 max-unicast-mac 32 max-committed-mac 1", "vlan-id 401", "pvid 401"
//   info configure tr069serv flat: "configure tr069serv ont 1/1/1/2/5/14/1 securi-prof 1 vlan 402 admin-state up" (roteador, VEIP)
//   QoS: "configure qos interface 1/1/1/1/2/1/1 upstream-queue 0 bandwidth-profile name:HSI_1G_UP" — lida só nas portas da
//     ONT modelo (a seção "info configure qos interface flat" inteira leva ~80 s); o resto da seção é padrão da OLT.
//   Ordem obrigatória (logs de C:\GenAcs\olt): a OLT recusa o vlan-id sem bandwidth-profile na fila ("VLAN MGT error 277")
//   e o tr069serv sem a VLAN na porta. Cada "configure ..." deixa a CLI no nó ("typ:isadmin>configure>bridge>port>...$");
//   comando com caminho completo vale de qualquer nó. A ISAM desenha um "girador" (-\|/) antes de algumas linhas.
//   Remover: "admin-state down" e "configure equipment ont no interface X" — apaga junto bridge, QoS e tr069serv da ONT
//   (conferido na OLT real). Gravar: "admin save". Recadastrada, a ONT reinicia e volta em ~2 a 3 min.
const limparNokia = (txt) => String(txt || "").replace(/\x08/g, "").replace(/\r/g, "").split("\n")
  .map((l) => l.replace(/^[\s\-\\|/]+(?=configure )/, "").trim()).filter((l) => l.startsWith("configure "));
function lerConfigNokia(equip, bridge, tr069) {
  const onts = new Map();
  const ont = (idx) => {
    if (!onts.has(idx)) {
      const [, fsp, id] = idx.match(/^(\d+\/\d+\/\d+\/\d+)\/(\d+)$/);
      onts.set(idx, { idx, fsp, id: Number(id), sn: "", sernum: "", desc: "", desc1: "", iface: null, ifaceExtra: [], slots: [], portas: new Map(), tr069: [] });
    }
    return onts.get(idx);
  };
  for (const l of limparNokia(equip)) {
    let m;
    if ((m = l.match(/^configure equipment ont interface (\d+\/\d+\/\d+\/\d+\/\d+) (.*)$/))) {
      const x = ont(m[1]);
      if (/\bsernum /.test(m[2])) {
        x.iface = l.replace(/ log-auth-pwd \S+/, ""); // a OLT mostra a senha mascarada (plain:******): não reenviar
        x.sernum = (m[2].match(/\bsernum (\S+)/) || [])[1] || "";
        x.sn = normId(x.sernum);
        const d2 = m[2].match(/\bdesc2 (?:"([^"]*)"|(\S+))/);
        x.desc = d2 ? d2[1] ?? d2[2] : "";
        x.desc1 = (m[2].match(/\bdesc1 (?:"([^"]*)"|(\S+))/) || []).slice(1).find((v) => v != null) || "";
      } else x.ifaceExtra.push(l);
    } else if ((m = l.match(/^configure equipment ont slot (\d+\/\d+\/\d+\/\d+\/\d+)\/\d+ /))) ont(m[1]).slots.push(l);
  }
  for (const l of limparNokia(bridge)) {
    const m = l.match(/^configure bridge port ((\d+\/\d+\/\d+\/\d+\/\d+)\/\d+\/\d+) /);
    if (!m || !onts.has(m[2])) continue;
    const x = onts.get(m[2]);
    if (!x.portas.has(m[1])) x.portas.set(m[1], []);
    x.portas.get(m[1]).push(l);
  }
  for (const l of limparNokia(tr069)) {
    const m = l.match(/^configure tr069serv ont (\d+\/\d+\/\d+\/\d+\/\d+)\/\d+\/\d+ /);
    if (m && onts.has(m[1])) onts.get(m[1]).tr069.push(l);
  }
  return [...onts.values()].filter((x) => x.iface).map((x) => {
    const portas = [...x.portas].map(([porta, linhas]) => ({ porta, linhas }));
    const linhas = [x.iface, ...x.ifaceExtra, ...x.slots, ...portas.flatMap((p) => p.linhas), ...x.tr069];
    return { idx: x.idx, fsp: x.fsp, id: x.id, sn: x.sn, sernum: x.sernum, desc: x.desc, desc1: x.desc1, iface: x.iface, ifaceExtra: x.ifaceExtra,
      slots: x.slots, portas, tr069: x.tr069, linhas, config: linhas, privado: linhas.some((c) => PRIVADO.test(c)) };
  });
}
// "show pon unprovision-onu": tabela alarm-idx | gpon-index | sernum | ... ("unprovision-onu count : 0" = vazia).
// Real (Tumiritinga, 02/12/2026): "197       1/1/1/2           MONU00ABCDEF 123456                          1.25g" — o serial
// vem SEM ":" (devolvido com ":" para o "sernum"). Aparece ~10 s depois do "no interface" de uma ONT ligada.
function lerUnprovNokia(txt) {
  const out = [];
  for (const l of String(txt || "").replace(/\x08/g, "").split("\n")) {
    const p = l.match(/\b(\d+\/\d+\/\d+\/\d+)\b/);
    // Com ":" o fabricante pode ser só dígitos/hex; sem ":" exige letra no começo (para não pegar um número qualquer)
    const s = l.match(/\b([A-Z0-9]{4}):([0-9A-F]{8})\b/) || l.match(/\b([A-Z][A-Z0-9]{3})([0-9A-F]{8})\b/);
    if (!p || !s) continue;
    const sernum = `${s[1]}:${s[2]}`, sn = normId(sernum);
    if (!out.some((x) => x.sn === sn)) out.push({ fsp: p[1], sn, sernum, modelo: "", versao: "", quando: "" });
  }
  return out;
}
// Linhas de QoS das portas da ONT (só "upstream-queue N bandwidth-profile ..."); guardadas na própria ONT (cache do estado)
async function qosNokia(o, t) {
  if (t.qos) return t.qos;
  t.qos = await olts.sessaoCli(o.id, async (s) => {
    const out = [];
    for (const p of t.portas)
      out.push(...limparNokia(await rodar(s, `info configure qos interface ${p.porta} flat`, { ms: 60000 }))
        .filter((l) => /^configure qos interface \S+ upstream-queue \d+ bandwidth-profile /.test(l)));
    return out;
  });
  return t.qos;
}
// Copia a ONT modelo para o índice novo: troca índice, serial, descrição, VLAN e (se escolhido) o bandwidth-profile
function cmdsAutorizarNokia(p, t, id) {
  const novo = `${p.fsp}/${id}`;
  const vAnt = vlanDe({ tipo: "nokia" }, t);
  const reIdx = new RegExp(`(^|[ :])${t.idx.replace(/\//g, "\\/")}(?=[/ :]|$)`, "g");
  const troca = (l) => {
    let x = l.replace(reIdx, `$1${novo}`);
    if (vAnt != null && p.vlan != null && vAnt !== p.vlan) x = x.replace(new RegExp(`\\b(vlan-id|pvid|vlan) ${vAnt}\\b`, "g"), `$1 ${p.vlan}`);
    if (p.perfil != null) x = x.replace(/\bbandwidth-profile name:\S+/, `bandwidth-profile name:${p.perfil}`);
    return x;
  };
  let iface = troca(t.iface).replace(/\bsernum \S+/, `sernum ${p.sernum}`);
  iface = /\bdesc2 /.test(iface) ? iface.replace(/\bdesc2 (?:"[^"]*"|\S+)/, `desc2 "${p.descricao}"`) : iface.replace(/ sernum /, ` desc2 "${p.descricao}" sernum `);
  const portas = t.portas.flatMap((pt) => [
    ...(t.qos || []).filter((l) => l.startsWith(`configure qos interface ${pt.porta} `)).map(troca),
    `configure interface port uni:${troca(pt.porta)} admin-up`,
    ...pt.linhas.map(troca)]);
  return [iface, ...t.ifaceExtra.map(troca), ...t.slots.map(troca), ...portas, ...t.tr069.map(troca), "exit all", "admin save"];
}
const cmdsRemoverNokia = (t) => [`configure equipment ont interface ${t.idx} admin-state down`, `configure equipment ont no interface ${t.idx}`, "exit all", "admin save"];
// Reenviar configuração: monta a ONT a partir de uma ONT modelo parecida (com o ID, serial, descrição, VLAN e perfil
// desta) e manda só os objetos que ela não tem (placa, QoS, bridge port/VLAN, tr069serv). O que já existe não é
// mexido, nem com valor diferente; a linha "equipment ont interface" nunca é reenviada. Sem apagar a ONT, não derruba.
const chaveNokia = (l) => (l.match(/^configure (?:qos interface \S+ upstream-queue \d+|bridge port \S+ (?:vlan-id \d+|pvid)|bridge port \S+|tr069serv ont \S+|equipment ont slot \S+|interface port \S+)/) || [l])[0];
function cmdsReenviarNokia(t, modelo, qosAtual, vlan) {
  const perfil = perfilDoModelo({ tipo: "nokia" }, { qos: qosAtual });
  const esperado = cmdsAutorizarNokia({ fsp: t.fsp, vlan, sernum: t.sernum, descricao: t.desc, perfil }, modelo, t.id)
    .filter((l) => l.startsWith("configure ") && !/^configure equipment ont interface /.test(l));
  const tem = new Set([...t.config, ...qosAtual].map(chaveNokia));
  // "admin-up" da UNI não aparece no "info": só vai junto com uma bridge port nova
  const portaNova = (p) => !tem.has(`configure bridge port ${p}`);
  const faltam = esperado.filter((l) => {
    const m = l.match(/^configure interface port uni:(\S+) admin-up$/);
    return m ? portaNova(m[1]) : !tem.has(chaveNokia(l));
  });
  return faltam.length ? [...faltam, "exit all", "admin save"] : [];
}
// Modelo do Reenviar: outra ONT com a mesma desc1 e as mesmas placas (cai para só a desc1)
function modeloReenviarNokia(o, est, t) {
  const placas = (x) => x.slots.map((l) => l.split(x.idx).join("ONT")).join("|");
  const de = (f) => escolherModeloOutra(o, { ...est, onts: est.onts.filter((x) => x.idx !== t.idx && f(x)) }, t.fsp, t.sn);
  return de((x) => x.desc1 === t.desc1 && placas(x) === placas(t)) || de((x) => x.desc1 === t.desc1);
}

// ---------- V-SOL / ZTE / Nokia: não autorizadas, VLANs, modelo e comandos de Autorizar / Remover ----------
// V-SOL: "show onu auto-find" no modo da PON; vazio = "no unauthorized onu information!" (o formato com ONU ainda não
// foi visto numa OLT real: vale qualquer linha com um MAC). ZTE C610: "show pon onu uncfg" (vazio = sem saída; o
// "show gpon onu uncfg" não existe nela). Formato com ONU ainda não visto: vale linha com gpon_olt/gpon_onu e um serial.
const MAC_RE = /\b([0-9a-f]{2}(?::[0-9a-f]{2}){5}|[0-9a-f]{2}(?:-[0-9a-f]{2}){5}|[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4})\b/i;
const DATA_RE = /\d{4}[/-]\d\d[/-]\d\d[ T]\d\d:\d\d:\d\d/;
function lerAutofindVsol(txt, fsp) {
  const out = [];
  for (const l of String(txt || "").replace(/\x08/g, "").split("\n")) {
    const m = l.match(MAC_RE);
    if (!m || /no unauthorized/i.test(l)) continue;
    const mac = macComPontos(m[1]);
    if (!out.some((x) => x.sn === mac)) out.push({ fsp, sn: mac, mac, modelo: "", versao: "", quando: (l.match(DATA_RE) || [""])[0] });
  }
  return out;
}
function lerUncfgZte(txt) {
  const out = [];
  for (const l of String(txt || "").split("\n")) {
    const p = l.match(/gpon[_-]o(?:lt|nu)[_-](\d+\/\d+\/\d+)/i);
    const s = l.match(/\b([A-Z]{4}[0-9A-F]{8})\b/) || l.match(/\b([0-9A-F]{16})\b/);
    if (!p || !s) continue;
    const sn = s[1].length === 16 ? snDeHex(s[1]) : s[1];
    const modelo = l.replace(p[0], " ").replace(s[0], " ").trim().split(/\s+/)
      .find((x) => /^[A-Z][A-Z0-9_-]{2,}$/i.test(x) && !/^(unknown|uncfg|n\/a|gpon|onu)$/i.test(x)) || "";
    if (!out.some((x) => x.sn === sn)) out.push({ fsp: p[1], sn, modelo, versao: "", quando: (l.match(DATA_RE) || [""])[0] });
  }
  return out;
}
// V-SOL: a ONU recusada tenta de novo a cada ~65 s e só fica 60 s no auto-find (OLT de teste, 04/12/2026): some por alguns
// segundos em cada volta. As vistas há pouco continuam na lista, se ainda não foram cadastradas.
const vistasVsol = new Map(); // "olt|pon|mac" -> { em, x }
function lembrarVsol(o, lista, cfg) {
  const agora = Date.now(), out = [...lista];
  for (const x of lista) vistasVsol.set(`${o.id}|${x.fsp}|${x.mac}`, { em: agora, x });
  for (const [k, v] of vistasVsol) {
    if (agora - v.em > 90000) vistasVsol.delete(k);
    else if (k.startsWith(`${o.id}|`) && !out.some((y) => y.sn === v.x.sn) && !String(cfg).toLowerCase().includes(`confirm onu mac ${v.x.mac}`)) out.push(v.x);
  }
  return out;
}
// "confirm onu" com a ONU ausente pode deixá-la presa ("offline N:N:Unauth MPCP REG") e recusada em toda tentativa. O auto-find
// mostra há quantos segundos foi a última: recusada DEPOIS do confirm = presa. Remédio: "no onu auth" + "confirm" com ela presente.
function presaVsol(txt, mac, desdeConfirm) {
  const m = String(txt).match(new RegExp(`${mac}[ \t]+([0-9]+)`, "i"));
  return !!m && Number(m[1]) + 3 < (Date.now() - desdeConfirm) / 1000;
}
const ESPERA_VSOL = 120000, MAX_SOLTAR = 3;
// Lê as não autorizadas numa sessão já aberta (modo enable). V-SOL: as portas EPON vêm do running-config.
async function pendentesOutra(o, s, cfg) {
  if (o.tipo === "zte") return lerUncfgZte(await rodar(s, "show pon onu uncfg", { ms: 60000 }));
  if (o.tipo === "nokia") return lerUnprovNokia(await rodar(s, "show pon unprovision-onu", { ms: 60000 }));
  if (ehVsolG(o)) return pendentesVsolG(s, vg.lerConfig(cfg));
  const portas = [...new Set([...String(cfg).matchAll(/^\s*interface epon (\d+\/\d+)\s*$/gm)].map((m) => m[1]))];
  const out = [];
  await rodar(s, "configure terminal");
  for (const p of portas) {
    await rodar(s, `interface epon ${p}`);
    out.push(...lerAutofindVsol(await rodar(s, "show onu auto-find", { ms: 30000 }), p));
    await rodar(s, "exit");
  }
  await rodar(s, "exit"); // V-SOL não tem "end"
  return lembrarVsol(o, out, cfg);
}
// V-SOL GPON: as do auto-find e as que a OLT já autorizou sozinha e estão sem nome ("completar" = número delas).
// "antiga" = outro cadastro do mesmo serial nesta OLT (a ONU mudou de PON).
async function pendentesVsolG(s, c) {
  const out = [];
  await rodar(s, "configure terminal");
  for (const pon of Object.keys(c.pons)) {
    await rodar(s, `interface gpon ${pon}`);
    out.push(...vg.lerAutofind(await rodar(s, "show onu auto-find", { ms: 30000 }), pon));
    await rodar(s, "exit");
  }
  await rodar(s, "exit");
  for (const x of c.onts) if (!x.desc && x.sn && !out.some((y) => normId(y.sn) === normId(x.sn))) out.push({ fsp: x.fsp, sn: x.sn, modelo: "", versao: "", quando: "", completar: x.id });
  return out.map((x) => {
    const a = c.onts.find((y) => normId(y.sn) === normId(x.sn) && !(y.fsp === x.fsp && y.id === x.completar));
    return a ? { ...x, antiga: { fsp: a.fsp, id: a.id, desc: a.desc } } : x;
  });
}
// Estado da última coleta (null = ONU ainda não lida)
function onlineNaColeta(oltId, index) {
  for (const [, x] of oltcoleta.todasOnus()) if (x.olt === oltId && x.index === index) return !!x.online;
  return null;
}
// Mesmo serial em outra OLT (o registradasPorSn guarda um só por serial, e a própria OLT pode já ter cadastrado a ONU)
function registradaFora(sn, oltId) {
  for (const [key, x] of oltcoleta.todasOnus()) if (x.olt !== oltId && x.sn && normId(x.sn) === normId(sn)) return { key, ...x };
  return null;
}
// VLAN da ONU: V-SOL "vlan pvid N"; ZTE a do service-port; Nokia o "vlan-id" da bridge port
function vlanDe(o, x) {
  const m = o.tipo === "vsol" ? x.linhas.join("\n").match(/\bvlan pvid (\d+)/)
    : o.tipo === "nokia" ? (x.portas || []).flatMap((p) => p.linhas).join("\n").match(/\bvlan-id (\d+)/)
    : (x.servicePorts || []).join("\n").match(/(?:^|\s)vlan (\d+)/);
  return m ? Number(m[1]) : null;
}
// VLANs da OLT: as declaradas no running-config + as usadas pelas ONUs (com a contagem de ONUs)
function vlansOutra(o, cfg, onts) {
  const decl = new Set();
  if (o.tipo === "vsol") for (const v of Object.keys(lerVsolGeral(cfg).vlans)) decl.add(Number(v));
  else if (o.tipo === "nokia") for (const m of String(cfg).matchAll(/^\s*configure vlan id (\d+)\b/gm)) decl.add(Number(m[1]));
  else for (const m of String(cfg).matchAll(/^\s*vlan (?:list )?([\d,\s-]+?)\s*$/gm)) for (const v of vlansDeTexto(m[1])) decl.add(Number(v));
  const uso = {};
  for (const x of onts) { const v = vlanDe(o, x); if (v != null) { uso[v] = (uso[v] || 0) + 1; decl.add(v); } }
  return [...decl].filter((v) => v >= 1 && v <= 4094).sort((a, b) => a - b).map((vlan) => ({ vlan, servicePorts: uso[vlan] || 0 }));
}
// ONU modelo: sem usuário/senha, com VLAN, da forma de configuração mais comum na OLT; depois mesma PON
function formaOutra(o, x) {
  if (o.tipo === "nokia")
    return [`desc1 ${x.desc1}`, ...x.ifaceExtra, ...x.slots, ...x.portas.flatMap((p) => p.linhas), ...x.tr069].join("|")
      .split(x.idx).join("ONT").replace(/\b(vlan-id|pvid|vlan) \d+/g, "$1 V");
  const l = o.tipo === "vsol" ? x.linhas.filter((c) => !/^onu \d+ description /.test(c)).map((c) => c.replace(/^onu \d+ /, ""))
    : [x.modelo, ...x.onuIf.filter((c) => !/^(name|description) /.test(c)), ...x.mng, ...x.vports.map((v) => v.nome.replace(/^.*:/, "G") + ";" + v.linhas.join(";"))];
  return l.join("|").replace(/\b(vlan pvid|user-vlan|cvlan|vlan) \d+/g, "$1 V");
}
function escolherModeloOutra(o, est, fsp, idExcluir) {
  const ok = est.onts.filter((x) => !x.privado && vlanDe(o, x) != null && normId(x.sn) !== normId(idExcluir));
  const freq = {};
  for (const x of ok) { const k = formaOutra(o, x); freq[k] = (freq[k] || 0) + 1; }
  return [...ok].sort((a, b) => freq[formaOutra(o, b)] - freq[formaOutra(o, a)] || (b.fsp === fsp) - (a.fsp === fsp) || a.id - b.id)[0] || null;
}
// V-SOL EPON ainda sem ONUs: modelo = a forma mais comum nas outras V-SOL (cópia diária do Restaurar ONUs)
function modeloPara(o, est, fsp, sn) {
  const m = escolherModeloOutra(o, est, fsp, sn);
  if (m || o.tipo !== "vsol") return m;
  const onts = require("./onurestaurar").onusDoTipo("vsol", o.id).filter((x) => /^confirm onu mac /.test(x.confirm) && !x.linhas.some((l) => /\bprofile \w+ id\b/.test(l)));
  return escolherModeloOutra(o, { onts }, fsp, sn);
}
function vlanSugeridaOutra(o, est, fsp, modelo) {
  const cont = {};
  for (const x of est.onts) if (x.fsp === fsp) { const v = vlanDe(o, x); if (v != null) cont[v] = (cont[v] || 0) + 1; }
  const top = Object.entries(cont).sort((a, b) => b[1] - a[1])[0];
  if (top) return { vlan: Number(top[0]), motivo: "a mais usada nesta PON" };
  const v = modelo && vlanDe(o, modelo);
  if (modelo && modelo.deFora) return est.vlans.some((x) => x.vlan === v) ? { vlan: v, motivo: "a mais usada nas outras V-SOL" } : { vlan: null, motivo: "" };
  return modelo ? { vlan: v, motivo: `a da ONU modelo ${modelo.fsp}:${modelo.id}; PON sem ONUs` } : { vlan: null, motivo: "" };
}
// Menor ID livre na PON (o portal escolhe; V-SOL e ZTE não devolvem o ID como a Huawei)
function idLivre(est, fsp, max = 128) {
  const usados = new Set(est.onts.filter((x) => x.fsp === fsp).map((x) => x.id));
  for (let i = 1; i <= max; i++) if (!usados.has(i)) return i;
  return null;
}
// Perfis importados (aba Perfis da OLT): V-SOL "onu N profile srv id X"; ZTE "tcont N profile NOME"
// Nokia: bandwidth-profile da fila de subida (lido com qosNokia antes)
const PERFIL_CAT = { vsol: "servico", zte: "tcont", nokia: "banda" };
const PERFIL_NOME = { vsol: "Perfil de serviço (profile srv)", zte: "Perfil de banda (tcont profile)", nokia: "Perfil de banda (bandwidth-profile)" };
function perfilDoModelo(o, t) {
  if (!t) return null;
  if (o.tipo === "nokia") { const m = (t.qos || []).join("\n").match(/\bbandwidth-profile name:(\S+)/); return m ? m[1] : null; }
  const m = o.tipo === "vsol" ? t.linhas.join("\n").match(/^onu \d+ profile srv id (\d+)$/m) : (t.onuIf || []).join("\n").match(/^tcont \d+ (?:name \S+ )?profile (\S+)/m);
  return m ? m[1] : null;
}
function resumoPerfil(p) {
  const r = p.resumo || {};
  if (p.categoria === "linha") return (r.tconts || []).map((t) => `T-CONT ${t.tcont}: DBA ${t.dba}`).join(", ");
  if (p.categoria === "servico" && r.portas) return Object.entries(r.portas).filter(([, v]) => v && v !== "adaptive").map(([k, v]) => `${k} ${v}`).join(", ");
  if (p.categoria === "servico") return [r.portasLan != null ? `LAN ${r.portasLan}` : "", ...(r.vlans || []).map((v) => `VLAN ${v.vlan}`)].filter(Boolean).join(", ");
  if (p.categoria === "tcont") return r.maximaKbps ? `máx. ${Math.round(r.maximaKbps / 1000)} Mbps` : "";
  if (p.categoria === "banda") return [r.fixaKbps ? `fixa ${Math.round(r.fixaKbps / 1000)} Mbps` : "", r.garantidaKbps ? `garantida ${Math.round(r.garantidaKbps / 1000)} Mbps` : "",
    r.maximaKbps ? `máx. ${Math.round(r.maximaKbps / 1000)} Mbps` : ""].filter(Boolean).join(", ");
  return "";
}
const trocaVlan = (l, de, para) => (de != null && para != null && de !== para ? l.replace(new RegExp(`\\b(vlan pvid|user-vlan|cvlan|vlan) ${de}\\b`, "g"), `$1 ${para}`) : l);
function cmdsAutorizarVsol(p, t, id) {
  const vAnt = vlanDe({ tipo: "vsol" }, t);
  const confirm = t.confirm.replace(/^(confirm onu mac )\S+/, `$1${p.mac}`).replace(/\bonuid \d+/, `onuid ${id}`);
  let linhas = [...t.linhas.filter((c) => !/^onu \d+ description /.test(c)).map((c) => trocaVlan(c.replace(/^onu \d+ /, `onu ${id} `), vAnt, p.vlan)),
    ...(p.descricao ? [`onu ${id} description ${p.descricao}`] : [])];
  // Perfil de serviço escolhido (importado): troca o da ONU modelo ou entra antes das outras linhas
  if (p.perfil != null) {
    const pf = `onu ${id} profile srv id ${p.perfil}`;
    linhas = linhas.some((c) => /^onu \d+ profile srv id \d+$/.test(c)) ? linhas.map((c) => (/^onu \d+ profile srv id \d+$/.test(c) ? pf : c)) : [pf, ...linhas];
  }
  return { linhas, comandos: ["configure terminal", `interface epon ${p.fsp}`, confirm, ESPERAR_ONLINE, ...linhas, "exit", "exit", CONFERIR_VSOL, "write"] };
}
function cmdsAutorizarZte(p, t, id) {
  const vAnt = vlanDe({ tipo: "zte" }, t);
  const add = t.add.replace(/^onu \d+ /, `onu ${id} `).replace(/\bsn \S+/, `sn ${p.sn}`);
  const nomes = p.descricao ? [`name ${p.descricao}`, `description ${p.descricao}`] : [];
  return ["configure terminal", `interface gpon_olt-${p.fsp}`, add, "exit",
    `interface gpon_onu-${p.fsp}:${id}`, ...nomes, ...t.onuIf.filter((c) => !/^(name|description) /.test(c))
      .map((c) => (p.perfil != null ? c.replace(/^(tcont \d+ (?:name \S+ )?profile )\S+/, `$1${p.perfil}`) : c)), "exit",
    ...(t.mng.length ? [`pon-onu-mng gpon_onu-${p.fsp}:${id}`, ...t.mng.map((c) => trocaVlan(c, vAnt, p.vlan)), "exit"] : []),
    ...t.vports.flatMap((v) => [`interface ${v.nome.replace(/^vport-\S+?\.\d+:/, `vport-${p.fsp}.${id}:`)}`, ...v.linhas.map((c) => trocaVlan(c, vAnt, p.vlan)), "exit"]),
    "end", "write"];
}
// Remover (Mover): V-SOL tira a autorização (a ONU passa a ser recusada); ZTE apaga a ONU e tudo dela
const cmdsRemoverOutra = (o, t) => (ehVsolG(o) ? vg.cmdsRemover(t) : o.tipo === "nokia" ? cmdsRemoverNokia(t) : o.tipo === "vsol"
  ? ["configure terminal", `interface epon ${t.fsp}`, `no onu auth onuid ${t.id}`, "exit", "exit", "write"]
  : ["configure terminal", `interface gpon_olt-${t.fsp}`, `no onu ${t.id}`, "exit", "end", "write"]);
// A senha é o último parâmetro da linha e pode ter aspas e espaços dentro: mascara até o fim da linha
const mascarar = (t) => String(t || "").replace(/(\b(?:password|cipher)\s+)[^\n]*/gi, "$1******");

// ---------- Cache ----------
const cache = new Map();
async function guardado(chave, ms, forcar, fn) {
  const c = cache.get(chave);
  if (!forcar && c && Date.now() - c.em < ms) return c.v;
  const v = await fn();
  cache.set(chave, { em: Date.now(), v });
  return v;
}
const esquecer = (id) => { for (const k of cache.keys()) if (k.startsWith(id + ":")) cache.delete(k); };

// Estado da OLT para autorizar: autofind, configuração das ONTs, perfis e VLANs (uma sessão Telnet, ~6 s)
// vazia: aceita a OLT sem nenhuma ONU cadastrada (Restaurar ONUs e V-SOL EPON nova), desde que a configuração tenha sido mesmo lida
async function lerEstado(o, forcar, vazia = o.tipo === "vsol") {
  exigirSuportada(o);
  // Nokia: ONTs (~9 s), bridge (~10 s), TR-069, VLANs e pendentes; a QoS só da ONT modelo, depois (qosNokia)
  if (o.tipo === "nokia") return guardado(`${o.id}:estado`, 120000, forcar, () => olts.sessaoCli(o.id, async (s) => {
    const eq = await rodar(s, "info configure equipment ont flat", { ms: 240000 });
    const br = await rodar(s, "info configure bridge flat", { ms: 240000 });
    const tr = await rodar(s, "info configure tr069serv flat", { ms: 60000 });
    const vl = await rodar(s, "info configure vlan flat", { ms: 60000 });
    const onts = lerConfigNokia(eq, br, tr);
    if (!onts.length && !(vazia && !erroDe(eq) && /configure vlan id/.test(vl))) throw bad(`Nenhuma ONT reconhecida em "info configure equipment ont flat" da OLT ${o.descricao}${erroDe(eq) ? ": " + erroDe(eq) : ""}.`);
    const autofind = await pendentesOutra(o, s, "");
    return { em: new Date().toISOString(), onts, autofind, linhas: [], servicos: [], vlans: vlansOutra(o, vl, onts) };
  }));
  if (ehOutra(o)) return guardado(`${o.id}:estado`, 120000, forcar, () => olts.sessaoCli(o.id, async (s) => {
    const t = await rodar(s, "show running-config", { ms: 240000 });
    if (ehVsolG(o)) {
      const c = vg.lerConfig(t);
      if (!c.onts.length && !(vazia && Object.keys(c.pons).length)) throw bad(`Nenhuma ONU reconhecida no "show running-config" da OLT ${o.descricao}${erroDe(t) ? ": " + erroDe(t) : ""}.`);
      return { em: new Date().toISOString(), onts: c.onts, pons: c.pons, autofind: await pendentesVsolG(s, c), linhas: c.perfis.line, servicos: c.perfis.srv, vlans: [] };
    }
    const onts = o.tipo === "vsol" ? lerConfigVsol(t) : lerConfigZte(t);
    if (!onts.length && !(vazia && /^\s*interface (epon|gpon_olt)/m.test(t))) throw bad(`Nenhuma ONU reconhecida no "show running-config" da OLT ${o.descricao}${erroDe(t) ? ": " + erroDe(t) : ""}.`);
    const autofind = await pendentesOutra(o, s, t);
    return { em: new Date().toISOString(), onts, autofind, linhas: [], servicos: [], vlans: vlansOutra(o, t, onts) };
  }));
  return guardado(`${o.id}:estado`, 120000, forcar, () => olts.sessaoCli(o.id, async (s) => {
    const af = await rodar(s, "display ont autofind all", { ms: 60000 });
    const gp = await rodar(s, "display current-configuration section gpon", { ms: 240000 });
    const bb = await rodar(s, "display current-configuration section bbs-config", { ms: 240000 });
    const lp = await rodar(s, "display ont-lineprofile gpon all", { ms: 60000 });
    const sp = await rodar(s, "display ont-srvprofile gpon all", { ms: 60000 });
    const va = await rodar(s, "display vlan all", { ms: 90000 });
    const onts = lerConfig(gp + "\n" + bb);
    if (!onts.length && erroDe(gp)) throw bad(`A OLT não aceitou "display current-configuration section gpon": ${erroDe(gp)}`);
    if (vazia && !/interface gpon/.test(gp)) throw bad(`A configuração das PONs da OLT ${o.descricao} não foi lida por completo.`);
    return { em: new Date().toISOString(), autofind: lerAutofind(af), onts, linhas: lerPerfis(lp), servicos: lerPerfis(sp), vlans: lerVlanAll(va) };
  }));
}

// ---------- Lista de não autorizadas (todas as OLTs ativas) ----------
// Chave = serial (Huawei/ZTE) ou MAC (V-SOL EPON), normalizados por normId
// A coleta guarda o serial da Nokia sem ":" — devolvido para não ser lido como MAC quando é todo hexadecimal
const chaveColeta = (x) => normId(x.sn && x.oltTipo === "nokia" && /^[A-Z0-9]{12}$/i.test(x.sn) ? `${x.sn.slice(0, 4)}:${x.sn.slice(4)}` : x.sn || x.mac);
// ONU XPON que trocou de tecnologia: a OLT GPON mostra o serial e a EPON o MAC, com os mesmos 8 dígitos finais (Global Tech,
// 04/12/2026: 8 ONUs assim e nenhuma coincidência em 900 x 787). Com mais de uma candidata, não escolhe nenhuma.
const EPON = new Set(["vsol", "cianet_epon", "cdata_epon"]);
const final8 = (sn) => (normId(sn).toUpperCase().match(/[0-9A-F]{8}$/) || [""])[0];
function registradaPorFinal(o, sn) {
  const f = final8(sn);
  if (!f) return null;
  const aptas = new Set(olts.listar().filter((a) => a.ativo && suportada(a) && EPON.has(a.tipo) !== EPON.has(o.tipo)).map((a) => a.id));
  const l = [...oltcoleta.todasOnus()].filter(([, x]) => aptas.has(x.olt) && final8(chaveColeta(x)) === f);
  return l.length === 1 ? { key: l[0][0], ...l[0][1], porFinal: true } : null;
}
const mesmaOnu = (reg, sn) => (x) => normId(x.sn) === normId(sn) || (!!reg.porFinal && final8(x.sn) === final8(sn));
const avisoFinal = (oa, t, sn) => `Esta ONU aparece como ${snDeHex(t.sn) || t.sn} na OLT ${oa.descricao} e como ${sn} aqui (GPON usa o serial, EPON usa o MAC). O portal a reconheceu pelos 8 dígitos finais iguais: confira se é o mesmo cliente${t.desc ? ` (${t.desc})` : ""}.`;
function registradasPorSn() {
  const m = new Map();
  // soLista: cadastro offline na Cianet não impede autorizar a ONU em outra OLT
  for (const [key, x] of oltcoleta.todasOnus()) { const k = chaveColeta(x); if (k && !x.soLista) m.set(k, { key, ...x }); }
  return m;
}
// ids: só estas OLTs são lidas (a tela escolhe; null = todas as ativas). "todas" vai sempre, para a tela montar a escolha.
async function naoAutorizadas(forcar = false, ids = null) {
  const reg = registradasPorSn();
  const nomes = Object.fromEntries(olts.listar().map((o) => [o.id, o.descricao]));
  const ativas = olts.listar().filter((o) => o.ativo);
  // Cianet: sem lista de pendentes (autoriza pelo MAC digitado, ver planoCianet)
  const sup = (o) => suportada(o) || o.tipo === "cianet_epon" || o.tipo === "cdata_epon" || fh.suporta(o);
  const todas = ativas.map((o) => ({ olt: o.id, oltNome: o.descricao, tipo: o.tipo, tipoNome: o.tipoNome, suportado: sup(o) }));
  const lista = ids ? ativas.filter((o) => ids.includes(o.id)) : ativas;
  const res = await Promise.all(lista.map(async (o) => {
    const base = { olt: o.id, oltNome: o.descricao, tipo: o.tipo, tipoNome: o.tipoNome, suportado: sup(o) };
    if (!base.suportado) return base;
    if (o.tipo === "cianet_epon") {
      try { return { ...base, porMac: true, ...(await listaCianet(o) ? await guardado(`${o.id}:autofind`, 60000, forcar, () => pendentesCianet(o)) : { onus: [] }) }; }
      catch (e) { return { ...base, porMac: true, onus: [], erro: e.message }; }
    }
    if (o.tipo === "cdata_epon") {
      try { return { ...base, porMac: true, ...(await guardado(`${o.id}:autofind`, 60000, forcar, () => pendentesCdata(o))) }; }
      catch (e) { return { ...base, erro: e.message }; }
    }
    if (fh.suporta(o)) {
      try {
        const r = await guardado(`${o.id}:autofind`, 60000, forcar, () => fh.pendentes(o));
        return { ...base, em: r.em, onus: r.onus.map(({ antiga: a, ...x }) => {
          const c = reg.get(normId(x.sn));
          const j = a ? { olt: o.id, index: `${a.fsp}:${a.id}`, online: a.online, oltTipo: o.tipo } : c && c.olt !== o.id ? c : null;
          return { ...x, registrada: j ? { olt: j.olt, oltNome: nomes[j.olt] || j.oltNome, index: j.index, online: j.online, descricao: j.descricao || "", tipo: j.oltTipo } : null };
        }) };
      } catch (e) { return { ...base, erro: e.message }; }
    }
    try {
      const r = await guardado(`${o.id}:autofind`, 60000, forcar, () => olts.sessaoCli(o.id, async (s) => ({ em: new Date().toISOString(),
        onus: !ehOutra(o) ? lerAutofind(await rodar(s, "display ont autofind all", { ms: 60000 }))
          : await pendentesOutra(o, s, o.tipo === "vsol" || ehVsolG(o) ? await rodar(s, "show running-config", { ms: 120000 }) : "") })));
      return { ...base, em: r.em, onus: r.onus.map((x) => {
        const j = !ehVsolG(o) ? reg.get(normId(x.sn)) || registradaPorFinal(o, x.sn) : x.antiga
          ? { olt: o.id, oltNome: o.descricao, index: `${x.antiga.fsp}:${x.antiga.id}`, online: onlineNaColeta(o.id, `${x.antiga.fsp}:${x.antiga.id}`), descricao: x.antiga.desc, oltTipo: o.tipo } : registradaFora(x.sn, o.id) || registradaPorFinal(o, x.sn);
        // Mesmo serial já registrado (noutra OLT ou noutra PON): a ação é "Mover"
        return { ...x, registrada: j ? { olt: j.olt, oltNome: nomes[j.olt] || j.oltNome, index: j.index, online: j.online, descricao: j.descricao || "", tipo: j.oltTipo } : null };
      }) };
    } catch (e) { return { ...base, erro: e.message }; }
  }));
  return { olts: res, todas };
}

// Para a API de consulta: uma OLT por vez, guardada por 5 min (2 min se deu erro) e com uma leitura só, mesmo com vários pedidos juntos.
// Fica no mesmo cache da tela: autorizar, mover ou remover pela tela já descarta (esquecer).
const lendoApi = new Map(); // OLT -> promessa
function pendentesParaApi(id) {
  const k = `${id}:api`, c = cache.get(k);
  if (c && Date.now() - c.em < (c.v.erro ? 2 : 5) * 60000) return Promise.resolve(c.v);
  if (!lendoApi.has(id)) lendoApi.set(id, naoAutorizadas(false, [id]).then((r) => {
    const v = r.olts[0] || { olt: id, suportado: false };
    cache.set(k, { em: Date.now(), v });
    return v;
  }).finally(() => lendoApi.delete(id)));
  return lendoApi.get(id);
}

// ---------- Montagem dos comandos ----------
// V-SOL e ZTE: sem espaço, só letras, números, ponto, hífen e sublinhado (o "?" da CLI mostraria a ajuda)
const limparDesc = (d, o) => {
  // Nokia: desc2 vai entre aspas (aceita espaço, como "1234 - aa:bb:cc:dd:ee:ff" nas ONTs atuais)
  if (o.tipo === "nokia") return String(d || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w .:@/-]/g, "").replace(/\s+/g, " ").trim().slice(0, 64);
  const t = String(d || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/["?\\]/g, "").trim().replace(/\s+/g, "_");
  if (ehOutra(o)) return t.replace(/[^\w.-]/g, "").slice(0, o.tipo === "vsol" || ehVsolG(o) ? 32 : 64);
  return t.slice(0, o.tipo === "huawei_ma5608t" ? 64 : 120);
};
const normModelo = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
function servicoDoModelo(est, modelo) {
  const m = normModelo(modelo);
  if (!m) return null;
  const s = est.servicos.filter((x) => x.id !== 0);
  return s.find((x) => normModelo(x.nome) === m) || s.find((x) => normModelo(x.nome).startsWith(m) || m.startsWith(normModelo(x.nome)) && normModelo(x.nome).length >= 4) || null;
}
// ONU modelo: do mesmo perfil de serviço, com a configuração MAIS COMUM entre elas (na OLT real, ONUs do mesmo perfil
// tinham formas diferentes, ex.: roteador com e sem "ont port route"); depois mesma PON > mesma placa. Precisa ter
// service-port; nunca o próprio serial nem ONU com PPPoE/IP feito pela OLT.
const forma = (x) => [...x.ontCmds.map((c) => c.replace(/^(ont (?:[a-z][\w-]* )+)\d+ \d+/, "$1P ID")),
  ...x.servicePorts.map((sp) => sp.raw.replace(/^service-port \d+ /, "").replace(/gpon \S+ ont \d+/, "gpon F ont ID"))]
  .join("|").replace(/\b(user-vlan|vlan) \d+/g, "$1 V");
function escolherModelo(est, fsp, servico, snExcluir) {
  const [f, sl] = fsp.split("/");
  const ok = est.onts.filter((x) => x.servicePorts.length && x.sn !== snExcluir && !x.ontCmds.some((c) => PRIVADO.test(c)));
  const mesmos = ok.filter((x) => x.servico === servico);
  const pool = mesmos.length ? mesmos : ok;
  const freq = {};
  for (const x of pool) { const k = forma(x); freq[k] = (freq[k] || 0) + 1; }
  const nota = (x) => (x.fsp === fsp ? 2 : x.fsp.startsWith(`${f}/${sl}/`) ? 1 : 0);
  return [...pool].sort((a, b) => freq[forma(b)] - freq[forma(a)] || nota(b) - nota(a) || a.id - b.id)[0] || null;
}
// VLAN sugerida: a mais usada nas ONUs da mesma PON (na Superi cada PON tem a sua); PON vazia: a da ONU modelo
function vlanSugerida(est, fsp, modelo) {
  const cont = {};
  for (const x of est.onts) if (x.fsp === fsp) for (const sp of x.servicePorts) cont[sp.vlan] = (cont[sp.vlan] || 0) + 1;
  const top = Object.entries(cont).sort((a, b) => b[1] - a[1])[0];
  if (top) return { vlan: Number(top[0]), motivo: "a mais usada nesta PON" };
  return modelo && modelo.servicePorts[0] ? { vlan: modelo.servicePorts[0].vlan, motivo: `a da ONU modelo ${modelo.fsp}:${modelo.id}; PON sem ONUs` } : { vlan: null, motivo: "" };
}

// Comandos para autorizar o serial snHex na porta fsp copiando a ONU modelo. "{ID}" = ID que a OLT devolver no "ont add".
function cmdsAutorizar(o, est, p) {
  const [f, sl, pt] = p.fsp.split("/");
  const t = p.modelo;
  const vAnt = t.servicePorts[0] ? t.servicePorts[0].vlan : null;
  const troca = (l) => (vAnt != null && p.vlan != null ? l.replace(new RegExp(`\\b(user-vlan|vlan) ${vAnt}\\b`, "g"), `$1 ${p.vlan}`) : l);
  const ont = t.ontCmds.filter((c) => !PRIVADO.test(c))
    .map((c) => troca(c.replace(/^(ont (?:[a-z][\w-]* )+)\d+ \d+/, `$1${pt} {ID}`)));
  const sps = t.servicePorts.map((sp) => troca(sp.raw.replace(/^service-port \d+ /, "service-port ").replace(/gpon \d+\/\d+\/\d+ ont \d+/, `gpon ${p.fsp} ont {ID}`)));
  return ["config", `interface gpon ${f}/${sl}`,
    `ont add ${pt} sn-auth "${p.snHex}" omci ont-lineprofile-id ${p.linha} ont-srvprofile-id ${p.servico} desc "${p.descricao}"`,
    ...ont, "quit", ...sps, "quit", "save"];
}
function cmdsRemover(t) {
  const [f, sl, pt] = t.fsp.split("/");
  return ["config", ...t.servicePorts.map((sp) => `undo service-port ${sp.index}`), `interface gpon ${f}/${sl}`, `ont delete ${pt} ${t.id}`, "quit", "quit", "save"];
}
function cmdsResync(t) {
  const [f, sl, pt] = t.fsp.split("/");
  return ["config", ...t.servicePorts.map((sp) => `undo service-port ${sp.index}`), `interface gpon ${f}/${sl}`, `ont delete ${pt} ${t.id}`,
    t.add, ...t.ontCmds, "quit", ...t.servicePorts.map((sp) => sp.raw), "quit", "save"];
}

// Opções do diálogo Autorizar/Mover: VLANs, perfis e sugestões (modelo, VLAN, perfis, descrição)
async function opcoes(oltId, fsp, sn, forcar) {
  const o = oltDe(oltId);
  if (fh.suporta(o)) return fh.opcoes(o, fsp, sn);
  const est = await lerEstado(o, forcar);
  const onu = est.autofind.find((x) => x.fsp === fsp && normId(x.sn) === normId(sn));
  if (!onu) throw bad(`A ONU ${sn} não está mais entre as não autorizadas da porta ${fsp} (já autorizada ou desligada).`);
  if (ehVsolG(o)) {
    const t = onu.completar ? est.onts.find((x) => x.fsp === fsp && x.id === onu.completar) : null, pon = est.pons[fsp] || {};
    const idDe = (l, nome) => (l.find((x) => x.nome === nome) || {}).id ?? null;
    return { onu, estadoEm: est.em, semVlan: true, soDescricao: !!(t && t.propria), vlans: [], linhas: est.linhas, servicos: est.servicos, perfisImportados: true,
      sugestao: { vlan: null, servicoPeloModelo: true, linha: idDe(est.linhas, (t && t.line) || pon.line), servico: idDe(est.servicos, (t && t.srv) || pon.srv) } };
  }
  if (ehOutra(o)) {
    // V-SOL / ZTE: sem perfis de linha/serviço; a configuração vem da ONU modelo
    const modelo = modeloPara(o, est, fsp, onu.sn);
    if (o.tipo === "nokia" && modelo) await qosNokia(o, modelo);
    const sg = vlanSugeridaOutra(o, est, fsp, modelo);
    const guard = oltperfis.guardados(o.id, PERFIL_CAT[o.tipo]);
    return { onu, estadoEm: est.em, perfis: false, vlans: est.vlans, linhas: [], servicos: [], descEspacos: o.tipo === "nokia",
      sugestao: { vlan: sg.vlan, vlanMotivo: sg.motivo, servico: null, linha: null, servicoPeloModelo: true, perfil: perfilDoModelo(o, modelo) },
      perfisGuardados: guard.map((p) => ({ id: String(p.id), nome: p.nome, uso: p.uso, resumo: resumoPerfil(p) })),
      perfilTipo: PERFIL_NOME[o.tipo],
      perfisImportados: guard.length > 0 || oltperfis.guardados(o.id).length > 0,
      modelo: modelo ? { fsp: modelo.fsp, id: modelo.id, desc: modelo.desc } : null };
  }
  const sv = servicoDoModelo(est, onu.modelo);
  const modelo = escolherModelo(est, fsp, sv ? sv.id : NaN, onu.sn);
  return {
    onu, estadoEm: est.em,
    vlans: est.vlans.map((v) => ({ vlan: v.vlan, tipo: v.tipo, servicePorts: v.servicePorts })),
    // Resumo dos perfis importados (aba Perfis), se houver: aparece junto do nome na escolha
    ...(() => {
      const g = oltperfis.guardados(o.id);
      const res = (cat, x) => { const p = g.find((y) => y.categoria === cat && Number(y.id) === x.id); return p ? resumoPerfil(p) : ""; };
      return { linhas: est.linhas.map((x) => ({ ...x, resumo: res("linha", x) })), servicos: est.servicos.map((x) => ({ ...x, resumo: res("servico", x) })), perfisImportados: g.length > 0 };
    })(),
    sugestao: {
      servico: sv ? sv.id : modelo ? modelo.servico : null, servicoPeloModelo: !!sv,
      linha: modelo ? modelo.linha : (est.linhas.slice().sort((a, b) => b.uso - a.uso)[0] || {}).id ?? null,
      ...(({ vlan, motivo }) => ({ vlan, vlanMotivo: motivo }))(vlanSugerida(est, fsp, modelo)),
    },
  };
}

// Nome do cliente no SGP/Hubsoft para a descrição da ONU (só leitura; null = não achado)
async function clienteDaOnu(oltId, fsp, sn) {
  if (!clientes.ativo()) return { ativo: false };
  const o = oltDe(oltId);
  if (fh.suporta(o)) {
    if (!/^[A-Z0-9]{4}[0-9A-F]{8}$/i.test(String(sn))) throw bad("Serial inválido.");
    const c = await clientes.buscar({ logins: [], macs: [], seriais: [String(sn).toUpperCase()] });
    return { ativo: true, sistema: clientes.sistema(), cliente: c && { ...c, descricao: c.nome } };
  }
  const est = await lerEstado(o, false);
  const onu = est.autofind.find((x) => x.fsp === fsp && normId(x.sn) === normId(sn));
  if (!onu) throw bad(`A ONU ${sn} não está mais entre as pendentes da porta ${fsp}.`);
  const id = normId(onu.sn), busca = { logins: [], macs: [], seriais: [] };
  if (/^[0-9a-f]{12}$/.test(id)) busca.macs.push(id);
  else busca.seriais.push(id);
  // V-SOL GPON já autorizada: login PPPoE da própria ONU e MACs atrás dela (a resposta do wan_conn tem senha: só o login é lido)
  if (ehVsolG(o) && onu.completar) await olts.sessaoCli(o.id, async (s) => {
    await rodar(s, "configure terminal");
    busca.macs.push(...vg.lerMacs(await rodar(s, `show mac address-table pon ${fsp.split("/")[1]} ${onu.completar}`, { ms: 30000 }), fsp, onu.completar));
    await rodar(s, `interface gpon ${fsp}`);
    busca.logins.push(...vg.lerLogins(await rodar(s, `show onu ${onu.completar} pri wan_conn`, { ms: 40000 })));
    await rodar(s, "exit"); await rodar(s, "exit");
  });
  const c = await clientes.buscar(busca);
  return { ativo: true, sistema: clientes.sistema(), cliente: c && { ...c, descricao: ehVsolG(o) ? clientes.nomeCurto(c.nome) : c.nome } };
}

// ---------- Plano (comandos que serão enviados) ----------
function validarPedido(d) {
  const semVlan = olts.listar().some((o) => o.id === d.olt && ehVsolG(o));
  // sn = serial (Huawei/ZTE) ou MAC (V-SOL); comparado sempre por normId
  const p = { acao: String(d.acao || ""), olt: String(d.olt || ""), fsp: String(d.fsp || ""), sn: String(d.sn || "").trim() };
  if (!["autorizar", "mover", "resync", "remover"].includes(p.acao)) throw bad("Ação inválida.");
  // V-SOL EPON: "0/1" (sem placa); Huawei e ZTE: F/S/P; Nokia: rack/shelf/slot/PON ("1/1/1/2")
  if (!/^\d+(\/\d+){1,3}$/.test(p.fsp)) throw bad("Porta PON inválida.");
  if (p.acao === "remover") p.id = Number(d.id);
  else if (p.acao !== "resync") {
    // Perfis de linha/serviço só na Huawei (conferidos no plano); V-SOL e ZTE mandam null
    for (const k of ["vlan", "linha", "servico"]) {
      if ((k !== "vlan" || semVlan) && (d[k] == null || d[k] === "")) { p[k] = null; continue; }
      const n = Number(d[k]);
      if (!Number.isInteger(n) || n < 0 || n > 4095) throw bad(`Escolha ${k === "vlan" ? "a VLAN" : k === "linha" ? "o perfil de linha" : "o perfil de serviço"}.`);
      p[k] = n;
    }
    if (semVlan) p.vlan = null;
    else if (p.vlan < 1 || p.vlan > 4094) throw bad("VLAN deve ser de 1 a 4094.");
    p.descricao = String(d.descricao || "");
    // Perfil importado escolhido (V-SOL: id do profile srv; ZTE: nome do tcont profile); vazio = o da ONU modelo
    p.perfil = d.perfil == null || String(d.perfil).trim() === "" ? null : String(d.perfil).trim();
    if (p.perfil != null && !/^[\w.-]{1,32}$/.test(p.perfil)) throw bad("Perfil inválido.");
  } else p.id = Number(d.id);
  return p;
}


// ---------- Cianet EPON: autorizar/remover ONU pelo MAC (só SNMP; OLT SERTAO da Superi, teste real 02/12/2026) ----------
// Tabela de faixas de MAC 34592.1.3.1.6.3.1: col 2 = MAC inicial, 3 = MAC final, 4 = 2, 5 = RowStatus (1 ativo).
// Criar: createAndGo (5 = 4) num índice novo — a OLT reordena por MAC, então o índice muda (sempre ler antes de apagar).
// Apagar: 5 = 6 (destroy). Sem lista de ONUs pendentes: o MAC é digitado. Não conferido se a lista sobrevive a um reinício.
const CIANET_AUT = "1.3.6.1.4.1.34592.1.3.1.6.3.1", CIANET_REG = "1.3.6.1.4.1.34592.1.3.3.12.1.1.4";
const ACOES_MAC = new Set(["autorizar_mac", "remover_mac"]);
const macFmt = (m) => m.replace(/(..)(?!$)/g, "$1:").toUpperCase();
async function tabelaCianet(o) {
  const t = await olts.snmpColunas(o.id, [`${CIANET_AUT}.2`, `${CIANET_AUT}.3`, CIANET_REG]);
  const col = (k) => new Map(t[k].map((vb) => [Number(vb.oid.split(".").pop()), oltcoleta.macCianet(vb.value)]));
  const ini = col(`${CIANET_AUT}.2`), fim = col(`${CIANET_AUT}.3`);
  return { linhas: [...ini].map(([i, mac]) => ({ i, mac, fim: fim.get(i) || mac })),
    online: new Set(t[CIANET_REG].map((vb) => oltcoleta.macCianet(vb.value)).filter(Boolean)) };
}
async function planoCianet(d) {
  const o = oltDe(d.olt);
  if (o.tipo !== "cianet_epon") throw bad("Autorizar/remover pelo MAC é só para a OLT Cianet.");
  const mac = String(d.mac || "").toLowerCase().replace(/[^0-9a-f]/g, "");
  if (!/^[0-9a-f]{12}$/.test(mac) || /^0+$|^f+$/.test(mac) || parseInt(mac.slice(0, 2), 16) & 1) throw bad("MAC inválido (12 dígitos hexadecimais, ex.: AA:BB:CC:DD:EE:FF).");
  const tab = await tabelaCianet(o);
  const dentro = tab.linhas.filter((x) => x.mac <= mac && mac <= x.fim);
  const etapa = { olt: o.id, oltNome: o.descricao, marca: "cianet_epon" }, avisos = [];
  if (d.acao === "autorizar_mac") {
    if (dentro.length) throw bad(`O MAC ${macFmt(mac)} já está autorizado na OLT ${o.descricao}.`);
    avisos.push("A Cianet não mostra ONUs esperando autorização: confira o MAC na etiqueta da ONU antes de executar.");
    etapa.titulo = `Autorizar a ONU ${macFmt(mac)} na OLT ${o.descricao}`;
    etapa.comandos = [`SNMP SET ${CIANET_AUT} (linha nova): MAC inicial ${macFmt(mac)}, MAC final ${macFmt(mac)}, ativa (createAndGo)`];
  } else {
    if (!dentro.length) throw bad(`O MAC ${macFmt(mac)} não está autorizado na OLT ${o.descricao}.`);
    if (dentro.some((x) => x.mac !== x.fim)) throw bad(`O MAC ${macFmt(mac)} faz parte de uma faixa de MACs: remova pela própria OLT.`);
    if (tab.online.has(mac)) throw bad(`A ONU ${macFmt(mac)} está online na OLT ${o.descricao}: só é removida offline.`);
    etapa.titulo = `Remover a ONU ${macFmt(mac)} da OLT ${o.descricao}`;
    etapa.comandos = [`SNMP SET ${CIANET_AUT} (linha do MAC ${macFmt(mac)}): apagar (destroy)`];
  }
  return { acao: d.acao, etapas: [etapa], avisos, onu: { mac }, _o: o, _mac: mac, _tab: tab };
}
async function executarCianet(d, usuario) {
  const pl = await planoCianet(d), o = pl._o, mac = pl._mac, e = pl.etapas[0];
  const passos = [];
  let motivo = null;
  try {
    if (pl.acao === "autorizar_mac") {
      const i = Math.max(0, ...pl._tab.linhas.map((x) => x.i)) + 1, b = Buffer.from(mac, "hex");
      await olts.snmpSet(o.id, [{ oid: `${CIANET_AUT}.2.${i}`, bytes: b }, { oid: `${CIANET_AUT}.3.${i}`, bytes: b }, { oid: `${CIANET_AUT}.4.${i}`, int: 2 }, { oid: `${CIANET_AUT}.5.${i}`, int: 4 }]);
    } else {
      const x = pl._tab.linhas.find((y) => y.mac === mac);
      guardarBackup({ em: new Date().toISOString(), usuario, acao: pl.acao, olt: o.id, oltNome: o.descricao, fsp: "", id: x.i, sn: mac, config: [`MAC ${macFmt(mac)} (linha ${x.i} de ${CIANET_AUT})`] });
      await olts.snmpSet(o.id, [{ oid: `${CIANET_AUT}.5.${x.i}`, int: 6 }]);
    }
    passos.push({ comando: e.comandos[0], saida: "aceito pela OLT", erro: null });
    const tem = (await tabelaCianet(o)).linhas.some((y) => y.mac === mac);
    const certo = pl.acao === "autorizar_mac" ? tem : !tem;
    passos.push({ comando: "conferir a lista de MACs autorizados", saida: tem ? "MAC está na lista" : "MAC não está na lista", erro: certo ? null : "resultado diferente do esperado" });
    if (!certo) motivo = "A OLT aceitou o comando, mas a lista de MACs não mudou.";
  } catch (err) { motivo = err.message; passos.push({ comando: e.comandos[0], saida: "", erro: err.message }); }
  const ok = !motivo;
  if (ok && pl.acao === "autorizar_mac") onudesde.registrar(o.id, [mac], usuario);
  console.log(new Date().toISOString(), `Registrar ONU (${pl.acao}) por ${usuario}: ${e.titulo} — ${ok ? "ok" : "falhou: " + motivo}`);
  return { acao: pl.acao, ok, etapas: [{ titulo: e.titulo, oltNome: e.oltNome, ok, motivo, passos }] };
}

// Cianet EPON com lista branca por PON (Infonet, 14/12/2026: HW V4.0, SW 2.4.06; "show auth mode" = ctc-mode mac).
// A tabela de faixas acima fica vazia; a autorização é a lista "show auth whitelist" ("pon-N  aa-bb-cc-dd-ee-ff").
// Recusadas: "show auth illegal-onu". Cadastrar: "auth whitelist add N onu AA-BB-CC-DD-EE-FF" (sintaxe da ajuda da CLI);
// gravar: "system save". Comando com erro de parâmetro deixa a linha preenchida no prompt: só mandar comandos completos.
const PON_MAC_RE = /\bpon-?(\d+)\s+([0-9a-f]{2}(?:[:-][0-9a-f]{2}){5})\b/i;
const lerListaCianet = (txt) => String(txt || "").replace(/\x08/g, "").split("\n").map((l) => l.match(PON_MAC_RE)).filter(Boolean)
  .map((m) => ({ pon: Number(m[1]), mac: normId(m[2]) }));
// Recusadas que precisam de autorização. A OLT mantém em "illegal-onu" a ONU que já foi liberada na mesma PON (recusa antiga):
// essa sai. Liberada só em outra PON continua na lista: a recusa é de verdade.
function recusadasCianet(recusadas, lista) {
  const liberadas = new Set(lista.map((x) => `${x.pon}|${x.mac}`));
  return recusadas.filter((x) => !liberadas.has(`${x.pon}|${x.mac}`));
}
const macTraco = (m) => macFmt(String(m).toLowerCase().replace(/[^0-9a-f]/g, "")).replace(/:/g, "-");
// Lista branca (CLI) quando a tabela de faixas por SNMP está vazia e há senha do Telnet
const listaCianet = async (o) => o.tipo === "cianet_epon" && !!o.temSenha && !(await tabelaCianet(o)).linhas.length;
const PONS_CIANET = [1, 2, 3, 4];
// Todas as ONUs da lista branca [{ pon, mac }], para a coleta mostrar as offline. Confere o "Total is N." contra saída cortada.
async function lerLiberadasCianet(o) {
  const txt = await olts.sessaoCli(o.id, (s) => rodar(s, "show auth whitelist", { ms: 60000 }));
  const lista = lerListaCianet(txt), total = (String(txt).match(/Total is (\d+)/i) || [])[1];
  if (total == null || Number(total) !== lista.length) throw new Error(`lista incompleta (${lista.length} de ${total ?? "?"})`);
  return lista;
}
async function pendentesCianet(o) {
  const e = await estadoCianet(o);
  return { em: new Date().toISOString(), onus: e.autofind.map((x) => ({ ...x, sn: x.sn.toUpperCase() })), pons: PONS_CIANET.map((p) => ({ fsp: String(p), vlan: null })) };
}
// online = MACs online lidos ANTES da sessão (SNMP e Telnet usam a mesma fila da OLT: ler SNMP dentro da sessão trava)
async function planoCianetLista(d, s, online) {
  const o = oltDe(d.olt);
  const mac = String(d.mac || "").toLowerCase().replace(/[^0-9a-f]/g, "");
  if (!/^[0-9a-f]{12}$/.test(mac) || /^0+$|^f+$/.test(mac) || parseInt(mac.slice(0, 2), 16) & 1) throw bad("MAC inválido (12 dígitos hexadecimais, ex.: AA:BB:CC:DD:EE:FF).");
  const lista = lerListaCianet(await rodar(s, "show auth whitelist", { ms: 60000 }));
  const ja = lista.find((x) => x.mac === mac);
  const etapa = { olt: o.id, oltNome: o.descricao, marca: "cianet_lista" }, avisos = [];
  if (d.acao === "autorizar_mac") {
    if (ja) throw bad(`O MAC ${macFmt(mac)} já está autorizado na OLT ${o.descricao} (PON ${ja.pon}).`);
    const reg = registradasPorSn().get(mac);
    if (reg) throw bad(`O MAC ${macFmt(mac)} já está registrado na OLT ${reg.oltNome} (${reg.index}): remova de lá primeiro.`);
    const p = Number(String(d.fsp || "").split("/").pop());
    if (!PONS_CIANET.includes(p)) throw bad("Escolha a porta PON.");
    avisos.push("Confira o MAC na etiqueta da ONU. Depois do cadastro, o portal grava a configuração da OLT (system save).");
    Object.assign(etapa, { titulo: `Autorizar a ONU ${macFmt(mac)} na OLT ${o.descricao} (PON ${p})`, pon: p,
      comandos: [`auth whitelist add ${p} onu ${macTraco(mac)}`, "system save"] });
  } else {
    if (!ja) throw bad(`O MAC ${macFmt(mac)} não está autorizado na OLT ${o.descricao}.`);
    if (online.has(mac)) throw bad(`A ONU ${macFmt(mac)} está online na OLT ${o.descricao}: só é removida offline.`);
    Object.assign(etapa, { titulo: `Remover a ONU ${macFmt(mac)} da OLT ${o.descricao} (PON ${ja.pon})`, pon: ja.pon,
      comandos: [`auth whitelist delete ${ja.pon} onu ${macTraco(mac)}`, "system save"], backup: [`auth whitelist add ${ja.pon} onu ${macTraco(mac)}`] });
    avisos.push("O comando para cadastrar de novo fica guardado no servidor antes de apagar.");
  }
  return { acao: d.acao, etapas: [etapa], avisos, onu: { mac } };
}
async function executarCianetLista(d, usuario) {
  const o = oltDe(d.olt);
  let pl = null, motivo = null;
  const passos = [];
  const { online } = await tabelaCianet(o);
  await olts.sessaoCli(o.id, async (s) => {
    pl = await planoCianetLista(d, s, online);
    const e = pl.etapas[0];
    if (pl.acao === "remover_mac") guardarBackup({ em: new Date().toISOString(), usuario, acao: pl.acao, olt: o.id, oltNome: o.descricao, fsp: String(e.pon), id: null, sn: pl.onu.mac, config: e.backup });
    for (const c of e.comandos) {
      const saida = await rodar(s, c, { ms: 120000, sim: c === "system save" });
      const erro = erroDe(saida) || (/^\s*(Error|Failure)\b.*$/im.exec(saida) || [null])[0];
      passos.push({ comando: c, saida: saida.trim(), erro });
      if (erro) { motivo = `A OLT recusou "${c}": ${erro}`; break; }
    }
    if (!motivo) {
      const tem = lerListaCianet(await rodar(s, "show auth whitelist", { ms: 60000 })).some((x) => x.mac === pl.onu.mac);
      const certo = pl.acao === "autorizar_mac" ? tem : !tem;
      passos.push({ comando: "conferir na OLT (show auth whitelist)", saida: tem ? "MAC está na lista" : "MAC não está na lista", erro: certo ? null : "resultado diferente do esperado" });
      if (!certo) motivo = "A OLT aceitou os comandos, mas a lista de MACs não mudou.";
    }
  }).catch((err) => { motivo = motivo || err.message; });
  const ok = !motivo;
  const titulo = pl ? pl.etapas[0].titulo : `${d.acao} ${d.mac}`;
  if (ok && pl.acao === "autorizar_mac") onudesde.registrar(o.id, [pl.onu.mac], usuario);
  oltcoleta.esquecerLista(o.id);
  console.log(new Date().toISOString(), `Registrar ONU (${d.acao}) por ${usuario}: ${titulo} — ${ok ? "ok" : "falhou: " + motivo}`);
  return { acao: d.acao, ok, etapas: [{ titulo, oltNome: o.descricao, ok, motivo, passos }] };
}
async function estadoCianet(o) {
  if ((await tabelaCianet(o)).linhas.length) throw bad(`A OLT ${o.descricao} autoriza por faixas de MAC (SNMP): Restaurar ONUs ainda não é feito para ela.`);
  return olts.sessaoCli(o.id, async (s) => {
    const lista = lerListaCianet(await rodar(s, "show auth whitelist", { ms: 60000 }));
    const recusadas = recusadasCianet(lerListaCianet(await rodar(s, "show auth illegal-onu", { ms: 60000 })), lista);
    const n = {};
    const onts = lista.map((x) => ({ fsp: String(x.pon), id: (n[x.pon] = (n[x.pon] || 0) + 1), sn: x.mac, add: `auth whitelist add ${x.pon} onu ${macTraco(x.mac)}`, linhas: [] }));
    return { onts, autofind: recusadas.map((x) => ({ fsp: String(x.pon), sn: x.mac })), vlans: [], linhas: [], servicos: [] };
  });
}

// ---------- C-DATA EPON (FD1204, firmware V1.4.1): autorizar/remover ONU pelo MAC (Telnet) ----------
// Infonet, 14/12/2026: autenticação por MAC ("ont authmode P mac"); cada ONU na configuração (interface epon 0/0):
//   ont add P ID mac-auth AA:BB:CC:DD:EE:FF
//     ont port vlan P ID eth 1 translation V 0 user-vlan V      (V = VLAN da PON: 401 na PON 1 ... 404 na PON 4)
//     ont port native-vlan P ID eth 1 vlan V priority 0
// Remover: "ont delete P ID" (só offline). A OLT grava sozinha a cada 2 min ("show autosave configuration": on).
// ONUs esperando: "show ont autofind P all" ("Error: The automatically found ONTs does not exist." quando vazia).
// Sintaxe conferida na ajuda da CLI ("ont add ?", "ont delete 1 ?"); o envio ainda não foi testado numa OLT real.
const CDATA_ONU_RE = /(?<![\d/])(\d+\/\d+)\s+(\d+)\s+(\d+)\s+([0-9a-f]{2}(?::[0-9a-f]{2}){5})\s+\S+\s+(online|offline)\b/i;
async function lerCdataOlt(o, s, { config = false } = {}) {
  await rodar(s, "config");
  const est = await rodar(s, "show ont register-statistics all");
  const pons = [...est.matchAll(/^\s*\d+\/\d+\s+(\d+)\s+\d+\s+\d+\s+\d+\s*$/gm)].map((m) => Number(m[1]));
  if (!pons.length) throw new Error("a OLT não listou as PONs (show ont register-statistics all)");
  const onts = [];
  for (const p of pons) for (const l of (await rodar(s, `show ont info 0/0 ${p} all`, { ms: 60000 })).split("\n")) {
    const m = l.match(CDATA_ONU_RE);
    if (m) onts.push({ pon: Number(m[2]), id: Number(m[3]), mac: normId(m[4]), online: /^online$/i.test(m[5]) });
  }
  // VLAN própria de cada PON: marcada (tagged) só nela
  const vlanPon = {}, vlans = [];
  for (const b of (await rodar(s, "show vlan all", { ms: 60000 })).split(/Vlan-ID:/i).slice(1)) {
    const v = Number(b.match(/^\s*(\d+)/)?.[1]);
    if (v) vlans.push({ vlan: v });
    const ps = [...b.matchAll(/\bpon\d+\/\d+\/(\d+)/gi)].map((m) => Number(m[1]));
    if (v > 1 && ps.length === 1) (vlanPon[ps[0]] = vlanPon[ps[0]] || []).push(v);
  }
  const r = { pons, onts, vlanPon, vlans };
  if (config) r.config = await rodar(s, "show current-config", { ms: 120000 });
  return r;
}
async function pendentesCdata(o) {
  return olts.sessaoCli(o.id, async (s) => {
    const r = await lerCdataOlt(o, s);
    await rodar(s, "interface epon 0/0");
    const onus = (await autofindCdata(s, r.pons)).map((x) => ({ ...x, sn: x.sn.toUpperCase() }));
    await rodar(s, "exit");
    return { em: new Date().toISOString(), onus, pons: r.pons.map((p) => ({ fsp: `0/0/${p}`, vlan: (r.vlanPon[p] || [])[0] || null })) };
  });
}
// Autofind de cada PON (já dentro de "interface epon 0/0")
async function autofindCdata(s, pons) {
  const onus = [];
  for (const p of pons) for (const l of (await rodar(s, `show ont autofind ${p} all`)).split("\n")) {
    const m = l.match(MAC_RE);
    if (m) onus.push({ fsp: `0/0/${p}`, sn: normId(m[1]), quando: (l.match(DATA_RE) || [""])[0] });
  }
  return onus;
}
// Estado para o Restaurar ONUs: cadastros com as linhas de cada ONU (da configuração), autofind e VLANs.
// Da configuração só ficam as linhas "ont ... P ID" do bloco "interface epon" (o resto, com senhas, é descartado aqui).
async function estadoCdata(o) {
  return olts.sessaoCli(o.id, async (s) => {
    const r = await lerCdataOlt(o, s, { config: true });
    const onts = [], porId = new Map();
    let dentro = false;
    for (const l of r.config.replace(/\x08/g, "").split("\n").map((x) => x.trim())) {
      if (/^interface epon /.test(l)) { dentro = true; continue; }
      if (/^(interface |!$|exit$)/.test(l)) { dentro = /^interface epon /.test(l); continue; }
      if (!dentro) continue;
      let m;
      if ((m = l.match(/^ont add (\d+) (\d+) mac-auth (\S+)/))) {
        const t = { fsp: `0/0/${m[1]}`, id: Number(m[2]), sn: normId(m[3]), add: l, linhas: [] };
        onts.push(t); porId.set(`${m[1]}:${m[2]}`, t);
      } else if ((m = l.match(/^ont (?:[a-z][\w-]* )+(\d+) (\d+)(?: |$)/))) { const t = porId.get(`${m[1]}:${m[2]}`); if (t) { t.linhas.push(l); const d = l.match(/^ont description \d+ \d+ (.+)$/); if (d) t.desc = d[1].trim(); } }
    }
    await rodar(s, "interface epon 0/0");
    const autofind = await autofindCdata(s, r.pons);
    await rodar(s, "exit");
    return { onts, autofind, vlans: r.vlans, linhas: [], servicos: [] };
  });
}
function cmdsAutorizarCdata(p, id, mac, vlan) {
  return ["interface epon 0/0", `ont add ${p} ${id} mac-auth ${macFmt(mac)}`,
    ...(vlan ? [`ont port vlan ${p} ${id} eth 1 translation ${vlan} 0 user-vlan ${vlan}`, `ont port native-vlan ${p} ${id} eth 1 vlan ${vlan} priority 0`] : []), "exit"];
}
async function planoCdata(d, s) {
  const o = oltDe(d.olt);
  const mac = String(d.mac || "").toLowerCase().replace(/[^0-9a-f]/g, "");
  if (!/^[0-9a-f]{12}$/.test(mac) || /^0+$|^f+$/.test(mac) || parseInt(mac.slice(0, 2), 16) & 1) throw bad("MAC inválido (12 dígitos hexadecimais, ex.: AA:BB:CC:DD:EE:FF).");
  const r = await lerCdataOlt(o, s, { config: d.acao === "remover_mac" });
  const ja = r.onts.find((x) => x.mac === mac);
  const etapa = { olt: o.id, oltNome: o.descricao, marca: "cdata_epon" }, avisos = [];
  if (d.acao === "autorizar_mac") {
    if (ja) throw bad(`O MAC ${macFmt(mac)} já está autorizado na OLT ${o.descricao} (PON ${ja.pon}, ONU ${ja.id}).`);
    const reg = registradasPorSn().get(mac);
    if (reg) throw bad(`O MAC ${macFmt(mac)} já está registrado na OLT ${reg.oltNome} (${reg.index}): remova de lá primeiro.`);
    const p = Number(String(d.fsp || "").split("/").pop());
    if (!r.pons.includes(p)) throw bad("Escolha a porta PON.");
    const usados = new Set(r.onts.filter((x) => x.pon === p).map((x) => x.id));
    const id = Array.from({ length: 64 }, (_, i) => i + 1).find((i) => !usados.has(i));
    if (!id) throw bad(`A PON ${p} já tem 64 ONUs.`);
    const sug = (r.vlanPon[p] || [])[0] || null;
    // Padrão: sem VLAN na ONU (a Infonet não põe VLAN nas portas PON); a VLAN só vai se for digitada
    const vlan = d.vlan == null || d.vlan === "" ? null : Number(d.vlan);
    if (vlan != null && !(Number.isInteger(vlan) && vlan >= 1 && vlan <= 4094)) throw bad("VLAN deve ser de 1 a 4094.");
    if (!vlan) avisos.push("Sem VLAN: a ONU entra só com \"ont add\" (sem \"ont port vlan\").");
    else if (sug && vlan !== sug) avisos.push(`A VLAN da PON ${p} na OLT é ${sug}; você escolheu ${vlan}.`);
    avisos.push("Confira o MAC na etiqueta da ONU. A OLT grava a configuração sozinha em até 2 minutos.");
    Object.assign(etapa, { titulo: `Autorizar a ONU ${macFmt(mac)} na OLT ${o.descricao} (PON ${p}, ONU ${id}${vlan ? `, VLAN ${vlan}` : ""})`,
      comandos: cmdsAutorizarCdata(p, id, mac, vlan), pon: p, id, vlan });
  } else {
    if (!ja) throw bad(`O MAC ${macFmt(mac)} não está autorizado na OLT ${o.descricao}.`);
    if (ja.online) throw bad(`A ONU ${macFmt(mac)} está online na OLT ${o.descricao}: só é removida offline.`);
    const linhas = String(r.config || "").split("\n").map((l) => l.trim()).filter((l) => new RegExp(`^ont (add|port [\\w-]+) ${ja.pon} ${ja.id}( |$)`).test(l));
    Object.assign(etapa, { titulo: `Remover a ONU ${macFmt(mac)} da OLT ${o.descricao} (PON ${ja.pon}, ONU ${ja.id})`,
      comandos: ["interface epon 0/0", `ont delete ${ja.pon} ${ja.id}`, "exit"], pon: ja.pon, id: ja.id, backup: linhas });
    avisos.push(`Configuração guardada no servidor antes de apagar (${linhas.length} linha(s)).`);
  }
  return { acao: d.acao, etapas: [etapa], avisos, onu: { mac } };
}
async function executarCdata(d, usuario) {
  const o = oltDe(d.olt);
  let pl = null, motivo = null;
  const passos = [];
  await olts.sessaoCli(o.id, async (s) => {
    // Plano refeito com a OLT lida AGORA
    pl = await planoCdata(d, s);
    const e = pl.etapas[0];
    if (pl.acao === "remover_mac") guardarBackup({ em: new Date().toISOString(), usuario, acao: pl.acao, olt: o.id, oltNome: o.descricao, fsp: `0/0/${e.pon}`, id: e.id, sn: pl.onu.mac, config: e.backup });
    for (const c of e.comandos) {
      const saida = await rodar(s, c);
      const erro = erroDe(saida) || (/^\s*(Error|Failure)\b.*$/im.exec(saida) || [null])[0];
      passos.push({ comando: c, saida: saida.trim(), erro });
      if (erro) { motivo = `A OLT recusou "${c}": ${erro}`; if (c !== "exit") { await rodar(s, "exit").catch(() => {}); } break; }
    }
    if (!motivo) {
      const tem = (await lerCdataOlt(o, s)).onts.some((x) => x.mac === pl.onu.mac);
      const certo = pl.acao === "autorizar_mac" ? tem : !tem;
      passos.push({ comando: "conferir na OLT (show ont info)", saida: tem ? "MAC está autorizado" : "MAC não está autorizado", erro: certo ? null : "resultado diferente do esperado" });
      if (!certo) motivo = "A OLT aceitou os comandos, mas a lista de ONUs não mudou.";
    }
  }).catch((err) => { motivo = motivo || err.message; });
  const ok = !motivo;
  const titulo = pl ? pl.etapas[0].titulo : `${d.acao} ${d.mac}`;
  if (ok && pl.acao === "autorizar_mac") onudesde.registrar(o.id, [pl.onu.mac], usuario);
  console.log(new Date().toISOString(), `Registrar ONU (${d.acao}) por ${usuario}: ${titulo} — ${ok ? "ok" : "falhou: " + motivo}`);
  return { acao: d.acao, ok, etapas: [{ titulo, oltNome: o.descricao, ok, motivo, passos }] };
}

// Mover: apaga a ONU na OLT/PON antiga, só se estiver offline na hora
async function etapaRemover(oa, t) {
  // Nokia: o "no interface" apaga também a QoS da ONT — entra na cópia guardada (onu-backups.json)
  const bk = oa.tipo === "nokia" ? { ...t, config: [...t.config, ...(await qosNokia(oa, t))] } : t;
  return { olt: oa.id, oltNome: oa.descricao, marca: ehOutra(oa) ? oa.tipo : undefined, titulo: `Remover da OLT ${oa.descricao} (${t.fsp}${oa.tipo === "nokia" ? "/" : ":"}${t.id})`,
    comandos: ehOutra(oa) ? cmdsRemoverOutra(oa, t) : cmdsRemover(t), backup: bk,
    ...(ehVsolG(oa) ? { vsolg: { fsp: t.fsp, id: t.id, sn: t.sn, exige: "offline" } } : { conferirOffline: { fsp: t.fsp, id: t.id } }) };
}
// Remover (botão na lista de ONUs): apaga a ONU e tudo dela da OLT, online ou não. Os comandos são os mesmos do Mover
// (testados por marca); a configuração vai para onu-backups.json. Confere que o número ainda é da mesma ONU.
async function planoRemover(p, o, est) {
  if (!Number.isInteger(p.id) || p.id < 0) throw bad("Número da ONU inválido.");
  const t = est.onts.find((x) => x.fsp === p.fsp && x.id === p.id);
  const pos = `${p.fsp}${o.tipo === "nokia" ? "/" : ":"}${p.id}`;
  if (!t) throw bad(`A ONU ${pos} não está mais na configuração da OLT ${o.descricao} (já foi removida?). Atualize a lista.`);
  const sn = ehOutra(o) ? t.sernum || t.sn || t.mac : snDeHex(t.sn) || t.sn;
  const ids = [t.sn, snDeHex(t.sn), t.sernum, t.mac].filter(Boolean).map(normId);
  if (p.sn && ids.length && !ids.includes(normId(p.sn)) && !ids.some((x) => final8(x) && final8(x) === final8(p.sn)))
    throw bad(`O número ${pos} da OLT ${o.descricao} agora é de outra ONU (${sn}), não de ${p.sn}: nada foi removido. Atualize a lista.`);
  const e = await etapaRemover(o, t);
  delete e.conferirOffline;
  if (e.vsolg) e.vsolg = { ...e.vsolg, exige: null };
  e.titulo = `Remover a ONU ${pos} (${sn || "sem serial"}${t.desc ? ` · ${t.desc}` : ""}) da OLT ${o.descricao}`;
  const avisos = [];
  for (const [, x] of oltcoleta.todasOnus()) if (x.olt === o.id && x.online && x.sn && ids.includes(normId(x.sn)))
    { avisos.push("Na última leitura esta ONU estava ONLINE: o cliente fica sem internet assim que ela for removida."); break; }
  avisos.push(o.tipo === "vsol" ? "V-SOL: a autorização é tirada; a ONU volta a aparecer como não autorizada enquanto estiver ligada."
    : "A ONU volta a aparecer em \"Registrar ONU\" (não autorizada) enquanto estiver ligada na fibra.");
  return { acao: "remover", etapas: [e], avisos, onu: { fsp: t.fsp, id: t.id, sn, desc: t.desc } };
}
async function planoVsolG(p, o, est, forcar) {
  const etapas = [], avisos = [], base = { olt: o.id, oltNome: o.descricao, marca: o.tipo };
  if (p.acao === "resync") {
    const t = est.onts.find((x) => x.fsp === p.fsp && x.id === p.id);
    if (!t) throw bad(`ONU ${p.fsp}:${p.id} não encontrada na configuração da OLT ${o.descricao}.`);
    avisos.push("V-SOL GPON: a ONU não é apagada. O portal reaplica os perfis dela e reinicia a ONU: o cliente fica sem conexão até ela voltar. Só é feito com a ONU online.");
    etapas.push({ ...base, titulo: `Resync da ONU ${t.fsp}:${t.id} (${t.sn})`, comandos: vg.cmdsResync(t), backup: t, vsolg: { fsp: t.fsp, id: t.id, sn: t.sn, exige: "online" } });
    return { acao: p.acao, reinicia: true, etapas, avisos, onu: { fsp: t.fsp, id: t.id, sn: t.sn, desc: t.desc } };
  }
  const onu = est.autofind.find((x) => x.fsp === p.fsp && normId(x.sn) === normId(p.sn));
  if (!onu) throw bad(`A ONU ${p.sn} não está mais entre as pendentes da porta ${p.fsp} da OLT ${o.descricao}.`);
  const atual = onu.completar ? est.onts.find((x) => x.fsp === onu.fsp && x.id === onu.completar) : null;
  // Cadastro antigo: noutra PON desta OLT ou noutra OLT
  const fora = onu.antiga ? null : registradaFora(onu.sn, o.id) || registradaPorFinal(o, onu.sn), oa = onu.antiga ? o : fora ? oltDe(fora.olt) : null;
  let t = null;
  if (onu.antiga) t = est.onts.find((x) => x.fsp === onu.antiga.fsp && x.id === onu.antiga.id);
  else if (fora) { exigirSuportada(oa); t = (await lerEstado(oa, forcar)).onts.find(mesmaOnu(fora, onu.sn)); }
  if (p.acao === "autorizar" && t) throw bad(`O serial ${onu.sn} já está registrado na OLT ${oa.descricao} (${t.fsp}:${t.id}): use Mover.`);
  let origem = null;
  if (p.acao === "mover" && t) {
    origem = { olt: oa.id, oltNome: oa.descricao, fsp: t.fsp, id: t.id, desc: t.desc };
    if (!p.descricao) p.descricao = t.desc;
    if (fora && fora.porFinal) avisos.push(avisoFinal(oa, t, onu.sn));
    etapas.push(await etapaRemover(oa, t));
  } else if (p.acao === "mover") { p.acao = "autorizar"; avisos.push(`${onu.sn} não tem mais cadastro antigo: será só autorizada, não há nada a remover.`); }

  const descricao = limparDesc(p.descricao, o);
  if (!descricao) throw bad("Escreva a descrição (nome do cliente).");
  let line = null, srv = null;
  if (atual && atual.propria) avisos.push("Esta ONU tem a configuração gravada nela mesma (sem perfil): o portal só muda a descrição.");
  else {
    const nome = (l, id, q) => { const x = l.find((y) => y.id === id); if (!x) throw bad(`Escolha o perfil de ${q}.`); if (!/^[\w.-]+$/.test(x.nome)) throw bad(`O perfil de ${q} "${x.nome}" tem espaço ou símbolo no nome: o portal não consegue aplicá-lo.`); return x.nome; };
    line = nome(est.linhas, p.linha, "linha"); srv = nome(est.servicos, p.servico, "serviço");
  }
  const id = atual ? atual.id : idLivre(est, p.fsp);
  if (id == null) throw bad(`A porta ${p.fsp} da OLT ${o.descricao} não tem número livre.`);
  const linhas = vg.linhasOnu(id, { descricao, line, srv });
  const comum = { ...base, idNovo: id, linhasVsolg: linhas };
  if (atual) etapas.push({ ...comum, titulo: `Completar o cadastro da ONU ${p.fsp}:${id} (${onu.sn})`, comandos: vg.cmdsCompletar(atual, linhas), backup: atual,
    vsolg: { fsp: p.fsp, id, sn: onu.sn } });
  else {
    const usos = {};
    for (const x of est.onts) usos[x.perfilOnu] = (usos[x.perfilOnu] || 0) + 1;
    const perfilOnu = Object.entries(usos).sort((a, b) => b[1] - a[1])[0][0];
    if ((est.pons[p.fsp] || {}).auto) avisos.push("Esta PON autoriza ONU nova sozinha: se a OLT já tiver cadastrado a ONU na hora, o portal usa o número que ela deu.");
    etapas.push({ ...comum, titulo: `Autorizar ${onu.sn} na OLT ${o.descricao} (${p.fsp}), número ${id}`, comandos: vg.cmdsNova(p.fsp, id, onu.sn, perfilOnu, linhas),
      vsolg: { fsp: p.fsp, id, sn: onu.sn, nova: true } });
  }
  return { acao: p.acao, etapas, avisos, onu, origem, modelo: null };
}

async function plano(d, forcar = false) {
  if (d && ACOES_MAC.has(d.acao) && oltDe(d.olt).tipo === "cdata_epon") { const r = await olts.sessaoCli(d.olt, (s) => planoCdata(d, s)); r.etapas = r.etapas.map(({ backup, ...e }) => e); return r; }
  if (d && ACOES_MAC.has(d.acao) && await listaCianet(oltDe(d.olt))) { const { online } = await tabelaCianet(oltDe(d.olt)); const r = await olts.sessaoCli(d.olt, (s) => planoCianetLista(d, s, online)); r.etapas = r.etapas.map(({ backup, ...e }) => e); return r; }
  if (d && ACOES_MAC.has(d.acao)) { const { _o, _mac, _tab, ...r } = await planoCianet(d); return r; }
  const p = validarPedido(d);
  const o = oltDe(p.olt);
  let est = await lerEstado(o, forcar);
  if (p.acao === "remover") return planoRemover(p, o, est);
  if (o.tipo === "vsol" && p.acao !== "resync") for (let i = 0; i < 2 && !est.autofind.some((x) => x.fsp === p.fsp && normId(x.sn) === normId(p.sn)); i++) {
    await espera(7000);
    est = await lerEstado(o, true);
  }
  if (ehVsolG(o)) return planoVsolG(p, o, est, forcar);
  const etapas = [], avisos = [];
  if (p.acao === "resync") {
    const t = est.onts.find((x) => x.fsp === p.fsp && x.id === p.id);
    if (!t) throw bad(`ONU ${p.fsp}:${p.id} não encontrada na configuração da OLT ${o.descricao}.`);
    if (o.tipo === "nokia") {
      const modelo = modeloReenviarNokia(o, est, t);
      if (!modelo) throw bad(`Nenhuma outra ONT do mesmo tipo (desc1 "${t.desc1}") com VLAN para comparar a configuração.`);
      await qosNokia(o, modelo);
      // QoS desta ONT nas portas que ela tem e nas que o modelo tem (porta inexistente volta vazia)
      const portas = [...new Set([...t.portas.map((x) => x.porta), ...modelo.portas.map((x) => `${t.idx}${x.porta.slice(modelo.idx.length)}`)])];
      const qosAtual = await qosNokia(o, { portas: portas.map((porta) => ({ porta })) });
      let vlan = vlanDe(o, t);
      if (vlan == null) {
        vlan = vlanSugeridaOutra(o, est, t.fsp, modelo).vlan;
        avisos.push(`Esta ONT não tem VLAN: vai a ${vlan}, a mais usada na PON ${t.fsp}. Confira antes de executar.`);
      }
      const comandos = cmdsReenviarNokia(t, modelo, qosAtual, vlan);
      if (!comandos.length) throw bad(`Nada a reenviar: a ONT ${t.idx} já tem tudo o que a ONT ${modelo.idx} (usada para comparar) tem.`);
      avisos.push("Nokia: o portal não apaga a ONT. Manda só o que falta nela, comparando com uma ONT parecida; o que ela já tem não é mudado. O cliente não cai.");
      etapas.push({ olt: o.id, oltNome: o.descricao, marca: o.tipo, titulo: `Reenviar configuração da ONT ${t.idx} (${t.sernum || "sem serial"})`,
        comandos, backup: { ...t, config: [...t.config, ...qosAtual] } });
      return { acao: p.acao, reenviar: true, etapas, avisos, modelo: { fsp: modelo.fsp, id: modelo.id, desc: modelo.desc },
        onu: { fsp: t.fsp, id: t.id, sn: t.sn, desc: t.desc } };
    }
    if (RESYNC_TIPOS.has(o.tipo)) {
      // Senha do ACS (tr069-mgmt), PPPoE etc. aparecem cifradas: reenviar a linha gravaria a senha errada
      if (t.privado) throw bad("Esta ONU tem usuário/senha gravados pela OLT (PPPoE, ACS/TR-069...). O Resync não é feito pelo portal: a senha aparece cifrada na OLT e seria regravada errada.");
      if (o.tipo === "zte" && !t.servicePorts.length) avisos.push("Esta ONU não tem service-port: só o cadastro dela será refeito.");
      if (o.tipo === "zte" && t.nomeMascarado) avisos.push("A OLT mostra o nome/descrição desta ONU como \"********\" (oculto): o Resync não consegue mantê-los e a ONU volta sem nome.");
      if (o.tipo === "vsol") avisos.push("V-SOL: depois do \"confirm onu\" o portal espera a ONU registrar de novo (até 2 min) para reenviar a configuração dela.");
      etapas.push({ olt: o.id, oltNome: o.descricao, marca: o.tipo, titulo: `Resync da ONU ${p.fsp}:${p.id} (${t.sn || "sem serial"})`,
        comandos: o.tipo === "vsol" ? cmdsResyncVsol(t) : cmdsResyncZte(t), backup: t, esperar: o.tipo === "vsol" ? { fsp: t.fsp, id: t.id, linhas: t.linhas } : null });
      return { acao: p.acao, etapas, avisos, onu: { fsp: t.fsp, id: t.id, sn: t.sn, desc: t.desc } };
    }
    if (!t.servicePorts.length) avisos.push("Esta ONU não tem service-port: só o cadastro dela será refeito.");
    // A OLT mostra a senha do PPPoE cifrada: reenviar a linha trocaria a senha do cliente pelo texto cifrado
    if (t.ontCmds.some((c) => PRIVADO.test(c))) throw bad("Esta ONU tem PPPoE/IP configurado pela própria OLT (ont ipconfig/wan-config). O Resync não é feito pelo portal: a senha aparece cifrada na OLT e seria regravada errada.");
    etapas.push({ olt: o.id, oltNome: o.descricao, titulo: `Resync da ONU ${p.fsp}:${p.id} (${snDeHex(t.sn) || "sem serial"})`, comandos: cmdsResync(t), backup: t });
    return { acao: p.acao, etapas, avisos, onu: { fsp: t.fsp, id: t.id, sn: t.sn, desc: t.desc } };
  }
  const onu = est.autofind.find((x) => x.fsp === p.fsp && normId(x.sn) === normId(p.sn));
  if (!onu) throw bad(`A ONU ${p.sn} não está mais entre as não autorizadas da porta ${p.fsp} da OLT ${o.descricao}.`);
  if (!est.vlans.some((x) => x.vlan === p.vlan)) throw bad(`A VLAN ${p.vlan} não existe na OLT ${o.descricao}.`);
  let modelo;
  if (ehOutra(o)) {
    modelo = modeloPara(o, est, p.fsp, onu.sn);
    if (!modelo) throw bad("Nenhuma ONU registrada nesta OLT para servir de modelo (é preciso ao menos uma com VLAN e sem usuário/senha na configuração).");
    if (o.tipo === "nokia") {
      await qosNokia(o, modelo);
      if (!modelo.qos.length) avisos.push("A ONT modelo não tem bandwidth-profile na fila de subida: a OLT pode recusar a VLAN (\"VLAN MGT error 277\").");
    }
    if (p.perfil != null) {
      const pf = oltperfis.guardados(o.id, PERFIL_CAT[o.tipo]).find((x) => String(x.id) === p.perfil);
      if (!pf) throw bad(`O perfil ${p.perfil} não está entre os perfis importados desta OLT (aba Perfis: importe de novo).`);
      const doModelo = perfilDoModelo(o, modelo);
      if (o.tipo === "zte" && !doModelo) avisos.push(`A ONU modelo não tem "tcont ... profile": o perfil ${p.perfil} não é aplicado.`);
      else if (doModelo !== p.perfil) avisos.push(`Perfil ${o.tipo === "vsol" ? "de serviço" : "de banda"} escolhido: ${p.perfil} (${pf.nome}); a ONU modelo usa ${doModelo || "nenhum"}.`);
      if (o.tipo === "vsol" && pf.resumo && pf.resumo.temSenha) avisos.push(`O perfil ${p.perfil} grava usuário/senha de administração na ONU (mascarado no portal).`);
    }
  } else {
    if (!onu.snHex) throw bad(`Serial ${p.sn} em formato desconhecido.`);
    if (p.linha == null) throw bad("Escolha o perfil de linha.");
    if (p.servico == null) throw bad("Escolha o perfil de serviço.");
    if (!est.linhas.some((x) => x.id === p.linha)) throw bad(`Perfil de linha ${p.linha} não existe na OLT.`);
    if (!est.servicos.some((x) => x.id === p.servico)) throw bad(`Perfil de serviço ${p.servico} não existe na OLT.`);
    modelo = escolherModelo(est, p.fsp, p.servico, onu.sn);
    if (!modelo) throw bad("Nenhuma ONU registrada nesta OLT para servir de modelo (é preciso ao menos uma com service-port).");
    if (modelo.servico !== p.servico) avisos.push(`Nenhuma ONU registrada com o perfil de serviço ${p.servico}: a configuração vem de uma ONU com o perfil ${modelo.servico}. Confira os comandos.`);
  }

  // Mover: o mesmo serial/MAC já está registrado (outra OLT ou outra PON) -> apaga lá antes, se estiver offline
  let origem = null;
  let jaReg = registradasPorSn().get(normId(onu.sn)) || registradaPorFinal(o, onu.sn);
  // Registro velho da coleta (olt-onus.json): a ONU foi apagada desta OLT e a coleta ainda não passou.
  // Nada a remover: vira "Autorizar" (a descrição pedida na tela, que veio do registro antigo, é mantida).
  if (jaReg && jaReg.olt === o.id && !est.onts.some((x) => normId(x.sn) === normId(onu.sn))) {
    jaReg = null;
    if (p.acao === "mover") { p.acao = "autorizar"; avisos.push(`${onu.sn} não está mais na configuração da OLT ${o.descricao} (a lista de ONUs ainda não foi atualizada): será só autorizada, não há nada a remover.`); }
  }
  if (p.acao === "autorizar" && jaReg) throw bad(`${o.tipo === "vsol" ? "O MAC" : "O serial"} ${onu.sn} já está registrado na OLT ${oltDe(jaReg.olt).descricao} (${jaReg.index}): use Mover.`);
  if (p.acao === "mover") {
    const reg = jaReg;
    if (!reg) throw bad(`${onu.sn} não está registrado em outra OLT: use Autorizar.`);
    const oa = oltDe(reg.olt);
    if (fh.suporta(oa)) {
      const r = await etapaRemoverFh(oa, onu.sn);
      if (r) { origem = r.origem; etapas.push(r.etapa); avisos.push(...r.avisos); }
      else { p.acao = "autorizar"; avisos.push(avisoSoAutoriza(onu.sn, oa)); }
    } else {
    exigirSuportada(oa);
    const estA = oa.id === o.id ? est : await lerEstado(oa, forcar);
    const t = estA.onts.find(mesmaOnu(reg, onu.sn));
    if (!t) {
      p.acao = "autorizar";
      avisos.push(`${onu.sn} não está mais na configuração da OLT ${oa.descricao} (a lista de ONUs ainda não foi atualizada): será só autorizada, não há nada a remover.`);
    } else {
      if (reg.porFinal) avisos.push(avisoFinal(oa, t, onu.sn));
      if (reg.online) avisos.push(`Na última leitura a ONU estava ONLINE na OLT ${oa.descricao}: a remoção só acontece se ela estiver offline na hora.`);
      origem = { olt: oa.id, oltNome: oa.descricao, fsp: t.fsp, id: t.id, desc: t.desc };
      if (!p.descricao) p.descricao = t.desc;
      etapas.push(await etapaRemover(oa, t));
    }
    }
  }
  const descricao = limparDesc(p.descricao || (o.tipo === "vsol" ? "" : onu.sn), o);
  const titulo = `Autorizar ${onu.sernum || onu.sn} na OLT ${o.descricao} (${p.fsp}), VLAN ${p.vlan}`;
  if (ehOutra(o)) {
    const id = idLivre(est, p.fsp);
    if (id == null) throw bad(`A porta ${p.fsp} da OLT ${o.descricao} não tem ID livre.`);
    if (o.tipo === "nokia") {
      // A Nokia guarda a configuração mesmo com a ONT fora do ar: não precisa esperar ela registrar
      const sernum = onu.sernum || `${onu.sn.slice(0, 4)}:${onu.sn.slice(4)}`;
      etapas.push({ olt: o.id, oltNome: o.descricao, marca: o.tipo, titulo: `${titulo}, ONT ${p.fsp}/${id}`, idNovo: id,
        comandos: cmdsAutorizarNokia({ ...p, sernum, descricao }, modelo, id), conferirAutofind: { fsp: p.fsp, sn: onu.sn } });
    } else if (o.tipo === "vsol") {
      if (!/^confirm onu mac /.test(modelo.confirm)) throw bad("A ONU modelo não é autorizada por MAC: o portal só autoriza V-SOL por MAC.");
      const c = cmdsAutorizarVsol({ ...p, mac: onu.mac, descricao }, modelo, id);
      etapas.push({ olt: o.id, oltNome: o.descricao, marca: o.tipo, titulo: `${titulo}, ID ${id}`, comandos: c.comandos, idNovo: id,
        conferirAutofind: { fsp: p.fsp, sn: onu.sn }, esperar: { fsp: p.fsp, id, linhas: c.linhas } });
      avisos.push("V-SOL: depois do \"confirm onu\" o portal espera a ONU registrar (até 2 min), envia a configuração, confere no running-config e só então grava (write).");
    } else {
      if (onu.modelo && modelo.modelo && normModelo(onu.modelo) !== normModelo(modelo.modelo) && modelo.modelo !== "ALL")
        avisos.push(`A ONU pendente informou o modelo ${onu.modelo}; a ONU modelo usa o tipo ${modelo.modelo}. Confira os comandos.`);
      etapas.push({ olt: o.id, oltNome: o.descricao, marca: o.tipo, titulo: `${titulo}, ID ${id}`, idNovo: id,
        comandos: cmdsAutorizarZte({ ...p, sn: onu.sn, descricao }, modelo, id), conferirAutofind: { fsp: p.fsp, sn: onu.sn } });
    }
  } else {
    etapas.push({ olt: o.id, oltNome: o.descricao, titulo,
      comandos: cmdsAutorizar(o, est, { ...p, snHex: onu.snHex, descricao, modelo }), conferirAutofind: { fsp: p.fsp, sn: onu.sn } });
  }
  return { acao: p.acao, etapas, avisos, onu, origem,
    modelo: { fsp: modelo.fsp, id: modelo.id, desc: modelo.desc, servico: modelo.servico } };
}
// Versão para a tela: comandos mascarados, sem a configuração guardada
const planoPublico = (r) => ({ ...r, etapas: r.etapas.map(({ backup, ...e }) => ({ ...e, comandos: e.comandos.map(e.marca === "fiberhome" ? fh.mascarar : mascarar) })) });

// ---------- Execução ----------
function guardarBackup(reg) {
  let l = [];
  try { l = JSON.parse(fs.readFileSync(BK_FILE, "utf8")); } catch {}
  l.unshift(reg);
  fs.writeFileSync(BK_FILE + ".tmp", JSON.stringify(l.slice(0, 1000), null, 1), { mode: 0o600 });
  fs.renameSync(BK_FILE + ".tmp", BK_FILE);
}

async function rodarEtapa(e, usuario) {
  const passos = [];
  let id = null;
  const r = await olts.sessaoCli(e.olt, async (s) => {
    if (e.marca === "nokia") {
      // "typ:isadmin>configure>equipment>ont>interface>1/1/1/1/2$": o prompt aprendido aceita até 40 letras depois do nome
      if (s.promptRe) s.promptRe = new RegExp(s.promptRe.source.replace("{0,40}", "{0,160}"));
      await rodar(s, "environment inhibit-alarms mode batch", { ms: 30000 });
    }
    const cmd = async (c, opt) => {
      const t = await rodar(s, c.replace("{ID}", id), { ms: 60000, ...opt });
      const erro = erroDe(t);
      passos.push({ comando: mascarar(c.replace("{ID}", id ?? "{ID}")), saida: mascarar(t.trim()).slice(0, 800), erro });
      return { t, erro };
    };
    const sair = async () => {
      // V-SOL não tem "end" (fica no modo e o próximo "configure terminal" dá "Unknown command"; teste real Porto 02/12/2026):
      // sai com "exit" — o rodar() só manda "exit" se o prompt for de submodo, então não derruba a sessão
      if (e.marca === "vsol" || e.marca === "vsol_gpon") { await rodar(s, "exit").catch(() => {}); await rodar(s, "exit").catch(() => {}); return; }
      if (e.marca === "nokia") { await rodar(s, "exit all").catch(() => {}); return; }
      if (e.marca) { await rodar(s, "end").catch(() => {}); return; } // ZTE
      await rodar(s, "quit").catch(() => {}); await rodar(s, "quit").catch(() => {});
    };
    // Conferências na hora, antes de mexer
    let linhasVsolg = e.linhasVsolg, comandos = e.comandos;
    if (e.vsolg) {
      const { fsp, sn, nova, exige } = e.vsolg;
      let alvo = e.vsolg.id;
      await cmd("configure terminal"); await cmd(`interface gpon ${fsp}`);
      const info = async () => vg.lerInfo((await cmd("show onu info")).t);
      if (nova) {
        // Depois de apagar o cadastro antigo a ONU pode levar alguns segundos para aparecer (auto-find ou auto-learn)
        let m, ja = null, pend = false;
        for (let i = 0; i < 7; i++) {
          if (i) await espera(5000);
          m = await info();
          if (!m.size) continue;
          ja = [...m].find(([, v]) => normId(v) === normId(sn)) || null;
          pend = !ja && vg.lerAutofind((await cmd("show onu auto-find")).t, fsp).some((x) => normId(x.sn) === normId(sn));
          if (ja || pend) break;
        }
        if (!ja && !pend) { await sair(); return { ok: false, motivo: `A ONU ${sn} não apareceu na porta ${fsp}: nada foi cadastrado nela.` }; }
        let novo = alvo;
        if (ja) novo = ja[0]; else while (m.has(novo)) novo++;
        if (novo > 128) { await sair(); return { ok: false, motivo: `A porta ${fsp} não tem número livre.` }; }
        comandos = vg.trocarId(comandos, alvo, novo, !!ja);
        linhasVsolg = vg.trocarId(linhasVsolg, alvo, novo, false);
        alvo = novo;
      } else if (normId((await info()).get(alvo)) !== normId(sn)) {
        await sair();
        return { ok: false, motivo: `O número ${fsp}:${alvo} não é mais da ONU ${sn}: nada foi enviado.` };
      }
      if (exige) {
        const st = vg.lerEstadoOnu((await cmd("show onu state")).t, alvo);
        if (st !== exige) { await sair(); return { ok: false, motivo: `A ONU ${fsp}:${alvo} está ${st || "em estado desconhecido"}: ${exige === "offline" ? "só é removida offline" : "o Resync só é feito com ela online"}.` }; }
      }
      await sair();
      e = { ...e, idNovo: e.idNovo == null ? null : alvo };
    }
    if (e.conferirOffline) {
      const { fsp, id: oid } = e.conferirOffline;
      let st;
      if (e.marca === "vsol") {
        // "EPON0/1:19  8  online  ..." (sem a linha = não autorizada/registrada: conta como offline)
        await cmd("configure terminal"); await cmd(`interface epon ${fsp}`);
        const { t } = await cmd("show onu auth-info");
        await sair();
        const l = (t.match(new RegExp(`^\\s*EPON${fsp.replace("/", "\\/")}:${oid}\\s.*$`, "im")) || [""])[0];
        st = /\bonline\b/i.test(l) ? "online" : "offline";
      } else if (e.marca === "zte") {
        // "Phase state: working" = online; LOS, DyingGasp, OffLine... = fora do ar
        const { t } = await cmd(`show gpon onu detail-info gpon_onu-${fsp}:${oid}`);
        const ph = ((t.match(/Phase state\s*:\s*(\S+)/i) || [])[1] || "").toLowerCase();
        st = !ph ? "" : ph === "working" ? "online" : "offline";
      } else if (e.marca === "nokia") {
        // "1/1/1/1  1/1/1/1/4  MONU:00123456  up  up  -26.3 ..." (pon, ont, sernum, admin, oper)
        const { t } = await cmd(`show equipment ont status pon ${fsp}`);
        const m = t.match(new RegExp(`^\\s*\\S+\\s+${fsp.replace(/\//g, "\\/")}\\/${oid}\\s+\\S+\\s+(up|down)\\s+(up|down)\\b`, "im"));
        st = !m ? "" : m[2] === "up" ? "online" : "offline";
      } else {
        const [f, sl, pt] = fsp.split("/");
        await cmd("config"); await cmd(`interface gpon ${f}/${sl}`);
        const { t } = await cmd(`display ont info ${pt} ${oid}`);
        await sair();
        st = runState(t);
      }
      if (st !== "offline") return { ok: false, motivo: `A ONU está ${st || "em estado desconhecido"} na OLT ${e.oltNome}: só é removida offline.` };
    }
    if (e.conferirAutofind) {
      const { fsp, sn } = e.conferirAutofind;
      let lista;
      if (e.marca === "vsol") {
        await cmd("configure terminal"); await cmd(`interface epon ${fsp}`);
        for (let i = 0; i < 4; i++) {
          if (i) await espera(5000);
          lista = lerAutofindVsol((await cmd("show onu auto-find")).t, fsp);
          if (lista.some((x) => normId(x.sn) === normId(sn))) break;
        }
        await sair();
      } else if (e.marca === "zte") lista = lerUncfgZte((await cmd("show pon onu uncfg")).t);
      else if (e.marca === "nokia") lista = lerUnprovNokia((await cmd("show pon unprovision-onu")).t);
      else lista = lerAutofind((await cmd("display ont autofind all")).t);
      if (!lista.some((x) => x.fsp === fsp && normId(x.sn) === normId(sn))) return { ok: false, motivo: `A ONU ${sn} não está mais pendente na porta ${fsp}.` };
    }
    let trocaId = null;
    for (let c of comandos) {
      if (trocaId) [c] = vg.trocarId([c], ...trocaId, false);
      if (c === vg.CONFERIR) {
        // A OLT pode aceitar uma linha e não gravar (visto na V-SOL EPON): sem todas as linhas, não manda o "write"
        let faltam = linhasVsolg;
        for (let i = 0; i < 3 && faltam.length; i++) {
          if (i) await espera(5000);
          const x = vg.lerConfig(await rodar(s, "show running-config", { ms: 240000 })).onts.find((y) => y.fsp === e.vsolg.fsp && y.id === e.idNovo && normId(y.sn) === normId(e.vsolg.sn));
          faltam = linhasVsolg.filter((l) => !x || !x.linhas.includes(l));
        }
        passos.push({ comando: c, saida: faltam.length ? `faltando: ${faltam.join(" | ")}` : "configuração da ONU conferida", erro: faltam.length ? "configuração incompleta" : null });
        if (faltam.length) return { ok: false, motivo: `A OLT não ficou com ${faltam.length} linha(s) da ONU (sem "write"): ${faltam.join(" | ")}` };
        continue;
      }
      if (c === ESPERAR_ONLINE) {
        // V-SOL: "show onu auth-info" no modo da PON -> "EPON0/1:19  8  online  c0:7e:..  752  N/A  1GE  N:N:Auth  Finish  MAC"
        const re = new RegExp(`^\\s*EPON${e.esperar.fsp.replace("/", "\\/")}:${e.esperar.id}\\s.*$`, "im");
        const t0 = Date.now(), confirm = comandos.find((x) => /^confirm onu mac /.test(x)), mac = (confirm || "").split(" ")[3];
        let ate = t0 + ESPERA_VSOL, desde = t0, soltou = 0, linha = "";
        while (Date.now() < ate) {
          await espera(5000);
          linha = ((await rodar(s, "show onu auth-info", { ms: 30000 })).match(re) || [])[0] || "";
          if (/\bonline\b/i.test(linha) && /\bFinish\b/i.test(linha)) break;
          if (mac && soltou < MAX_SOLTAR && !/\bonline\b/i.test(linha) && presaVsol(await rodar(s, "show onu auto-find", { ms: 30000 }), mac, desde)) {
            await cmd(`no onu auth onuid ${e.esperar.id}`); await cmd(confirm);
            soltou++; desde = Date.now(); ate = desde + ESPERA_VSOL;
          }
        }
        await espera(5000);
        const st = /\bonline\b/i.test(linha) ? (/\bFinish\b/i.test(linha) ? "online" : "online (troca OAM não concluída)") : "não voltou";
        passos.push({ comando: c, saida: `ONU ${st} depois de ${Math.round((Date.now() - t0) / 1000)} s`, erro: null });
        continue;
      }
      if (c === CONFERIR_VSOL) {
        // Já no modo enable (depois dos dois "exit"): lê o running-config; o que faltar é reenviado (até 3 vezes, 10 s entre elas)
        const { fsp, id, linhas } = e.esperar;
        let faltam = linhas;
        for (let i = 0; i < 4; i++) {
          const x = lerConfigVsol(await rodar(s, "show running-config", { ms: 120000 })).find((y) => y.fsp === fsp && y.id === id);
          const tem = new Set(x ? x.linhas : []);
          faltam = x ? linhas.filter((l) => !tem.has(l)) : linhas;
          if (!faltam.length || i === 3) break;
          await espera(10000);
          await cmd("configure terminal"); await cmd(`interface epon ${fsp}`);
          for (const l of faltam) await cmd(l);
          await cmd("exit"); await cmd("exit");
        }
        passos.push({ comando: c, saida: faltam.length ? `faltando: ${faltam.join(" | ")}` : "configuração da ONU conferida", erro: faltam.length ? "configuração incompleta" : null });
        if (faltam.length) return { ok: false, motivo: `A OLT não gravou ${faltam.length} linha(s) da ONU (sem "write"): ${faltam.join(" | ")}` };
        continue;
      }
      // "{ID}" só existe depois do "ont add" sem ID: a OLT responde "PortID :0, ONTID :12"
      if (c.includes("{ID}") && id == null) return { ok: false, motivo: "A OLT não informou o ID da ONU depois do ont add." };
      const { t, erro } = await cmd(c, /^(ont delete|save|no onu|onu \d+ reboot|write|admin save|configure equipment ont no interface)\b/.test(c) ? { sim: true, ms: 180000 } : {});
      if (/^ont add /.test(c) && !/^ont add \d+ \d+ /.test(c)) { const m = t.match(/ONTID\s*:\s*(\d+)/i); if (m) id = Number(m[1]); }
      if (erro && e.vsolg && e.vsolg.nova && /^onu add /.test(c)) {
        // O auto-learn cadastrou a ONU entre a conferência e o "onu add": segue com o número que a OLT deu
        await espera(1500);
        const ja = [...vg.lerInfo((await cmd("show onu info")).t)].find(([, v]) => normId(v) === normId(e.vsolg.sn));
        if (ja) {
          trocaId = [e.idNovo, ja[0]];
          linhasVsolg = vg.trocarId(linhasVsolg, ...trocaId, false);
          e = { ...e, idNovo: ja[0] };
          continue;
        }
      }
      if (erro && !(c.startsWith("undo service-port") && /not exist/i.test(erro))) { await sair(); return { ok: false, motivo: `A OLT recusou "${mascarar(c.replace("{ID}", id ?? "{ID}"))}": ${erro}` }; }
    }
    return { ok: true };
  });
  return { ...r, passos, id: id ?? e.idNovo ?? null };
}

// Depois de remover: lê a configuração da OLT de novo e só então tira a ONU da lista do portal
async function conferirRemocao(o, { fsp, id, sn }) {
  const comando = "conferir na OLT (configuração lida de novo)", pos = `${fsp}${o.tipo === "nokia" ? "/" : ":"}${id}`;
  let est;
  try { est = await lerEstado(o, true, true); }
  catch (e) { return { ok: true, aviso: `A OLT aceitou a remoção, mas não deu para conferir: ${e.message}`, passo: { comando, saida: "", erro: e.message } }; }
  const ids = [sn, snDeHex(sn)].filter(Boolean).map(normId);
// Mesma posição com outro serial = outra ONU; a V-SOL GPON pode recadastrar a removida em outro número
  const mesma = (x) => !ids.length || [x.sn, x.sernum, x.mac].some((y) => y && ids.includes(normId(y)));
  const t = est.onts.find((x) => mesma(x) && ((x.fsp === fsp && x.id === id) || (ehVsolG(o) && ids.length)));
  if (t) return { ok: false, motivo: `A OLT aceitou os comandos, mas a ONU continua na configuração (${t.fsp}:${t.id}).${ehVsolG(o) ? " Se a PON autoriza ONU sozinha, ela pode ter sido cadastrada de novo." : ""}`,
    passo: { comando, saida: `ONU encontrada em ${t.fsp}:${t.id}`, erro: "resultado diferente do esperado" } };
  oltcoleta.tirarOnus(o.id, (x) => x.index === pos);
  return { ok: true, passo: { comando, saida: `a ONU ${pos} não está mais na OLT`, erro: null } };
}

async function executar(d, usuario) {
  const r = await executarAcao(d, usuario);
  // Cianet/C-DATA: a própria execução já conferiu a lista de MACs na OLT
  if (r.ok && r.acao === "remover_mac") { const mac = normId(d.mac); oltcoleta.tirarOnus(d.olt, (x) => !!x.mac && normId(x.mac) === mac); }
  return r;
}
// ---------- Mover com FiberHome (de lá, para lá ou dentro dela) ----------
// Etapa de remoção da FiberHome antiga, pela lista da OLT (não a da coleta); null = a ONU não está mais lá
async function etapaRemoverFh(oa, sn, semSave = false) {
  const t = await fh.achar(oa, sn);
  if (!t) return null;
  const pedido = { acao: "remover", fsp: t.fsp, id: t.id, sn };
  const { etapas: [{ backup, ...e }], avisos } = await fh.planoInterno(oa, pedido, { mover: true, semSave });
  return { origem: { olt: oa.id, oltNome: oa.descricao, fsp: t.fsp, id: t.id, desc: "" }, avisos,
    etapa: { ...e, comandos: e.comandos.map(fh.mascarar), remocaoFh: { pedido, semSave } } };
}
const avisoSoAutoriza = (sn, oa) => `${sn} não está mais na OLT ${oa.descricao} (a lista de ONUs ainda não foi atualizada): será só autorizada, não há nada a remover.`;
// Destino FiberHome. Primeiro confere o lugar novo (ONU esperando, VLAN, posição livre); só depois monta a remoção
async function planoMoverFh(o, d, forcar) {
  const { ja, ...novo } = await fh.planoInterno(o, { ...d, acao: "autorizar" }, { mover: true });
  const sn = novo.onu.sn, etapas = [], avisos = [...novo.avisos];
  const reg = ja ? null : registradasPorSn().get(normId(sn));
  let origem = null;
  if (ja) {
    const r = await etapaRemoverFh(o, sn, true);
    if (r) { origem = r.origem; etapas.push(r.etapa); avisos.push(...r.avisos); }
  } else if (reg && reg.olt !== o.id) {
    const oa = oltDe(reg.olt);
    if (fh.suporta(oa)) {
      const r = await etapaRemoverFh(oa, sn);
      if (r) { origem = r.origem; etapas.push(r.etapa); avisos.push(...r.avisos); } else avisos.push(avisoSoAutoriza(sn, oa));
    } else {
      exigirSuportada(oa);
      const t = (await lerEstado(oa, forcar)).onts.find(mesmaOnu(reg, sn));
      if (t) {
        if (reg.online) avisos.push(`Na última leitura a ONU estava ONLINE na OLT ${oa.descricao}: a remoção só acontece se ela estiver offline na hora.`);
        origem = { olt: oa.id, oltNome: oa.descricao, fsp: t.fsp, id: t.id, desc: t.desc };
        etapas.push(await etapaRemover(oa, t));
      } else avisos.push(avisoSoAutoriza(sn, oa));
    }
  } else avisos.push(`${sn} não tem mais cadastro antigo: será só autorizada, não há nada a remover.`);
  return { ...novo, acao: origem ? "mover" : "autorizar", etapas: [...etapas, ...novo.etapas], avisos, origem };
}
const planoFh = async (o, d) => (d.acao === "mover" ? planoPublico(await planoMoverFh(o, d)) : fh.plano(o, d));
async function removerFh(e, usuario) {
  const oa = oltDe(e.olt), { pedido, semSave } = e.remocaoFh;
  const r = await fh.executar(oa, pedido, (b) => guardarBackup({ em: new Date().toISOString(), usuario, ...b }), { mover: true, offline: true, semSave });
  if (r.conferido) oltcoleta.tirarOnus(oa.id, (x) => x.index === `${pedido.fsp}:${pedido.id}`);
  return { ok: r.ok, motivo: r.motivo, passos: r.passos, id: null };
}
async function moverFh(o, d, usuario) {
  const pl = await planoMoverFh(o, d, true);
  const etapas = [], antiga = pl.origem ? pl.etapas[0] : null;
  if (antiga) {
    if (antiga.backup) guardarCopia(antiga, "mover", usuario);
    let r;
    try { r = antiga.remocaoFh ? await removerFh(antiga, usuario) : await rodarEtapa(antiga, usuario); }
    catch (err) { r = { ok: false, motivo: err.message, passos: [] }; }
    esquecer(antiga.olt);
    etapas.push({ titulo: antiga.titulo, oltNome: antiga.oltNome, ...r });
    console.log(new Date().toISOString(), `Registrar ONU (mover) por ${usuario}: ${antiga.titulo} — ${r.ok ? "ok" : "falhou: " + r.motivo}`);
    if (!r.ok) return { acao: "mover", ok: false, etapas };
  }
  const r = await executarFh(o, { ...d, acao: "autorizar" }, usuario, { aguardar: true });
  if (!r.ok && antiga) r.etapas[0].motivo += ` A ONU já foi removida de ${pl.origem.oltNome} (${pl.origem.fsp}:${pl.origem.id}) e está sem cadastro: use Autorizar quando ela aparecer na lista.`;
  return { acao: pl.acao, ok: r.ok, etapas: [...etapas, ...r.etapas] };
}
async function executarFh(o, d, usuario, opt) {
  const { pl, ok, motivo, passos, conferido } = await fh.executar(o, d, (r) => guardarBackup({ em: new Date().toISOString(), usuario, ...r }), opt);
  const e = pl ? pl.etapas[0] : { titulo: `${d.acao} ${d.sn}` };
  esquecer(o.id);
  if (ok && pl.acao === "autorizar") onudesde.registrar(o.id, [pl.onu.sn], usuario);
  if (conferido && pl.acao === "remover") oltcoleta.tirarOnus(o.id, (x) => x.index === `${pl.onu.fsp}:${pl.onu.id}`);
  console.log(new Date().toISOString(), `Registrar ONU (${d.acao}) por ${usuario}: ${e.titulo} — ${ok ? "ok" : "falhou: " + motivo}`);
  return { acao: d.acao, ok, etapas: [{ titulo: e.titulo, oltNome: o.descricao, ok, motivo, id: ok ? e.id : null, passos }] };
}
const guardarCopia = (e, acao, usuario) => guardarBackup({ em: new Date().toISOString(), usuario, acao, olt: e.olt, oltNome: e.oltNome, fsp: e.backup.fsp, id: e.backup.id,
  sn: e.backup.sn, config: e.backup.config || [e.backup.add, ...e.backup.ontCmds, ...e.backup.servicePorts.map((x) => x.raw)] });
async function executarAcao(d, usuario) {
  if (d && fh.suporta(oltDe(d.olt))) return (d.acao === "mover" ? moverFh : executarFh)(oltDe(d.olt), d, usuario);
  if (d && ACOES_MAC.has(d.acao) && oltDe(d.olt).tipo === "cdata_epon") return executarCdata(d, usuario);
  if (d && ACOES_MAC.has(d.acao) && await listaCianet(oltDe(d.olt))) return executarCianetLista(d, usuario);
  if (d && ACOES_MAC.has(d.acao)) return executarCianet(d, usuario);
  // Plano refeito com a OLT lida AGORA (autofind, configuração e perfis atuais)
  const pl = await plano(d, true);
  const resultado = { acao: pl.acao, etapas: [], ok: true };
  for (const e of pl.etapas) {
    if (e.backup) guardarCopia(e, pl.acao, usuario);
    let r;
    try { r = e.remocaoFh ? await removerFh(e, usuario) : await rodarEtapa(e, usuario); }
    catch (err) { r = { ok: false, motivo: err.message, passos: [] }; }
    esquecer(e.olt);
    if (r.ok && pl.acao === "remover") {
      const c = await conferirRemocao(oltDe(e.olt), pl.onu);
      r = { ...r, ok: c.ok, motivo: c.motivo || c.aviso, passos: [...r.passos, c.passo] };
    }
    resultado.etapas.push({ titulo: e.titulo, oltNome: e.oltNome, ...r });
    console.log(new Date().toISOString(), `Registrar ONU (${pl.acao}) por ${usuario}: ${e.titulo} — ${r.ok ? "ok" + (r.id != null ? `, ONT ID ${r.id}` : "") : "falhou: " + r.motivo}`);
    if (!r.ok) { resultado.ok = false; break; }
    // Autorizou (ou moveu para esta OLT): guarda a data para a página do aparelho e a lista de ONUs
    if (e.conferirAutofind || (e.vsolg && e.vsolg.nova)) {
      const u = pl.onu || {};
      onudesde.registrar(e.olt, [u.sn, u.snHex, u.sernum, u.mac, (e.vsolg || {}).sn], usuario);
    }
  }
  return resultado;
}

module.exports = {
  // Peças usadas pelo Restaurar ONUs (onurestaurar.js)
  base: { oltDe, suportada, estadoCdata, estadoCianet, lerLiberadasCianet, ehVsolG, lerEstado, esquecer, normId, chaveColeta, vlanDe, limparNokia, limparDesc, cmdsAutorizarNokia, lerConfigVsol, presaVsol, ESPERA_VSOL, MAX_SOLTAR, mascarar, espera, PRIVADO },
  naoAutorizadas, pendentesParaApi, opcoes, clienteDaOnu, plano: async (d) => (d && fh.suporta(oltDe(d.olt)) ? planoFh(oltDe(d.olt), d) : planoPublico(await plano(d))), executar,
  _teste: { lerEstado, lerConfigNokia, lerUnprovNokia, cmdsAutorizarNokia, cmdsRemoverNokia, cmdsReenviarNokia, modeloReenviarNokia, formaOutra, normId, lerAutofindVsol, lerUncfgZte, vlansOutra, escolherModeloOutra, vlanSugeridaOutra, idLivre, cmdsAutorizarVsol, cmdsAutorizarZte, cmdsRemoverOutra, lerConfigVsol, lerConfigZte, linhasZte, cmdsResyncVsol, cmdsResyncZte, lerAutofind, lerConfig, juntarLinhas, lerPerfis, snDeHex, snParaHex, cmdsAutorizar, cmdsResync, cmdsRemover, escolherModelo, servicoDoModelo, vlanSugerida, mascarar, limparDesc } };
