// WAN PPPoE com VLAN, criada pelo ACS no XX530v (TR-181). Preset 09_WAN_PPPOE, canal "pppoe".
// Só roda em aparelho com a tag WAN_PPPOE (ligada pelo técnico); termina com WAN_PPPOE_OK ou ERRO_WAN_PPPOE.
// A gerência (VLAN de gerência em DHCP, por onde o ACS fala) não muda: só vira "TR069" para a WAN nova ser a da Internet.
//
// Ordem:
//   1. Já tem PPPoE com login (veio da OLT pelo perfil/OMCI, ou feito à mão)? Não mexe: só marca WAN_PPPOE_OK.
//   2. Login/senha: os guardados no portal (página do aparelho) e, se não houver, o serviço no SGP/Hubsoft.
//   3. VLAN: a guardada no portal, a do perfil da ONU na OLT (perfis importados no portal) ou a do serviço no Hubsoft.
//   4. Cria X_TP_GPON.Link -> Ethernet.Link -> VLANTermination, PPP.Interface e IP.Interface (IP ligada ao PPP antes de o PPP
//      ir para a VLAN, como a página da TP-Link faz) -> NAT e
//      reinicia uma vez (o XX530v só monta a WAN nova depois de reiniciar, igual à WAN IPoE do wan_servico).
// Objetos criados levam Alias "gt_ppp<VLAN>" (chave para não criar em dobro). A senha nunca vai para o log.
const now = Date.now();
const TR181_MODELS = ["XX530v"];
const ESPERA_BOOT = 180; // segundos ligado antes de conferir o PPPoE depois do reinício

const um = (d) => (d && d.value && d.value[0] !== undefined && d.value[0] !== null) ? d.value[0] : undefined;
const dot = (s) => { s = String(s || ""); return s && !s.endsWith(".") ? s + "." : s; };
const tem = (t) => declare("Tags." + t, {value: 1}).size > 0;
function fim(msg) { log(">>> [PPPoE] " + msg); }
function erro(msg) { fim("ERRO: " + msg); declare("Tags.ERRO_WAN_PPPOE", null, {value: true}); }
function ok(msg) {
  fim(msg);
  declare("Tags.WAN_PPPOE_OK", null, {value: true});
  declare("Tags.WAN_PPPOE_REINICIO", null, {value: false});
}

const pc = String(um(declare("DeviceID.ProductClass", {value: 1})) || "");
const devId = String(um(declare("DeviceID.ID", {value: 1})) || "");
if (TR181_MODELS.indexOf(pc) < 0) {
  erro("modelo " + pc + " sem receita de WAN PPPoE (só XX530v)");
  return;
}

// ---------- Estado atual ----------
const lerObj = (base, campos) => {
  const out = {};
  declare(base + ".*", {path: now});
  for (const c of campos) {
    for (const d of declare(base + ".*." + c, {value: now})) {
      const i = d.path.slice(base.length + 1).split(".")[0];
      (out[i] = out[i] || {})[c] = um(d);
    }
  }
  return out;
};
const ppps = lerObj("Device.PPP.Interface", ["LowerLayers", "Username", "ConnectionStatus", "LastConnectionError", "Alias"]);
const ips = lerObj("Device.IP.Interface", ["LowerLayers", "X_TP_ServiceType", "Status", "X_TP_ConnName", "Alias"]);
const vts = lerObj("Device.Ethernet.VLANTermination", ["LowerLayers", "VLANID", "Alias"]);
const nossoAlias = (a) => /^gt_ppp\d+$/.test(String(a || ""));
const vlanDe = (lower) => {
  const m = dot(lower).match(/^Device\.Ethernet\.VLANTermination\.(\d+)\.$/);
  return m && vts[m[1]] ? Number(vts[m[1]].VLANID) || 0 : 0;
};

// 1. PPPoE que não foi o ACS que criou (OLT/OMCI ou à mão): não mexe. O PPP.Interface sobre USB é o modem 3G/4G.
const deFora = Object.keys(ppps).find((i) => ppps[i].Username && !nossoAlias(ppps[i].Alias) && !/USB/i.test(String(ppps[i].LowerLayers || "")));
if (deFora) {
  const p = ppps[deFora];
  ok("já tem PPPoE configurado fora do ACS (PPP.Interface." + deFora + ", login " + p.Username + ", VLAN " + (vlanDe(p.LowerLayers) || "nenhuma") +
    ", " + (p.ConnectionStatus || "?") + "): não mexe");
  return;
}

// Nossa WAN já existe? (depois do reinício)
const nosso = Object.keys(ppps).find((i) => nossoAlias(ppps[i].Alias));
if (nosso && /^Connected$/i.test(String(ppps[nosso].ConnectionStatus || ""))) {
  ok("PPPoE conectado (PPP.Interface." + nosso + ", login " + ppps[nosso].Username + ", VLAN " + vlanDe(ppps[nosso].LowerLayers) + ")");
  return;
}
if (tem("WAN_PPPOE_REINICIO")) {
  // Reinício pedido: espera o aparelho voltar (boot depois do pedido) e ficar alguns minutos ligado para o PPPoE discar
  const ts = (d) => { const v = um(d); const t = v !== undefined ? new Date(v).getTime() : 0; return isNaN(t) ? 0 : t; };
  const pedido = ts(declare("Reboot", {value: 1}));
  const boot = ts(declare("Events.1_BOOT", {value: 1}));
  if (!(boot > pedido)) { fim("aguardando o reinício para conferir o PPPoE"); return; }
  const up = Number(um(declare("Device.DeviceInfo.UpTime", {value: now}))) || 0;
  if (up < ESPERA_BOOT) { fim("ligado há " + up + " s: confiro o PPPoE depois de " + ESPERA_BOOT + " s"); return; }
  const p = nosso ? ppps[nosso] : null;
  erro("depois do reinício o PPPoE não conectou" + (p ? " (PPP.Interface." + nosso + ", login " + p.Username + ", " +
    (p.ConnectionStatus || "?") + ", erro " + (p.LastConnectionError || "?") + ")" : " (WAN não encontrada)"));
  return;
}

// ---------- 2 e 3. Login, senha e VLAN ----------
const serial = String(um(declare("DeviceID.SerialNumber", {value: 1})) || "");
const mac = String(um(declare("VirtualParameters.MAC", {value: 1})) || "");
// ext() fora do try: na 1ª vez ele lança um aviso interno do GenieACS ("rodando a extensão, repita o script")
const resp = ext("wifibackup", "pppoe", devId, serial, mac);
let info = null;
try { info = JSON.parse(resp || "null"); } catch (e) { info = null; }
info = info || {};
let login = info.login ? String(info.login) : "", senha = info.senha ? String(info.senha) : "", origem = login ? "portal" : "";
let vlan = Number(info.vlan) || 0, vlanOrigem = vlan ? String(info.vlanOrigem || "portal") : "";

if (!login) {
  const r = serial ? ext("sistema", "contratoPorSerial", serial) : null;
  if (r && r.error) { fim("sistema de gestão não respondeu (" + r.error + "): tento no próximo contato"); return; }
  if (r && r.cancelado) { erro("contrato " + r.contrato + " do serial " + serial + " está " + r.status); return; }
  if (r && r.username && r.password) {
    login = String(r.username); senha = String(r.password); origem = "sistema (contrato " + r.contrato + ")";
    if (!vlan && Number(r.vlan) > 0) { vlan = Number(r.vlan); vlanOrigem = "serviço no sistema"; }
  } else if (r && r.username) {
    erro("o contrato " + r.contrato + " do serial " + serial + " não tem senha PPPoE no sistema");
    return;
  }
}
if (!login) { erro("sem login PPPoE: nem guardado no portal nem no sistema de gestão (serial " + serial + ")"); return; }
if (/^[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/i.test(login)) { erro("o login " + login + " tem formato de MAC (serviço IPoE)"); return; }
if (!(vlan >= 1 && vlan <= 4094)) {
  erro("sem VLAN do PPPoE: a ONU" + (info.oltNome ? " (" + info.oltNome + " " + info.index + ")" : "") +
    " não tem perfil com VLAN na OLT (importe os perfis em OLTs → Perfis) e não há VLAN guardada no portal");
  return;
}

// Outra WAN de Internet com VLAN (não criada por esta rotina): não mexe
const outra = Object.keys(ips).find((i) => /Internet/i.test(String(ips[i].X_TP_ServiceType || "")) && !nossoAlias(ips[i].Alias) &&
  (vlanDe(ips[i].LowerLayers) > 0 || /^Device\.PPP\.Interface\./.test(dot(ips[i].LowerLayers))));
if (outra) {
  erro("já tem WAN de Internet " + ips[outra].X_TP_ConnName + (vlanDe(ips[outra].LowerLayers) ? " na VLAN " + vlanDe(ips[outra].LowerLayers) : "") + ": não mexe");
  return;
}

// ---------- WAN de gerência: a que tem o IP do endereço de chamada do ACS ----------
const ALIAS = "gt_ppp" + vlan;
const crUrl = String(um(declare("Device.ManagementServer.ConnectionRequestURL", {value: now})) || "");
const crHost = (crUrl.match(/^\w+:\/\/\[?([^\]\/:]+)/) || [])[1] || "";
let gerencia = "";
for (const d of declare("Device.IP.Interface.*.IPv4Address.*.IPAddress", {value: now})) {
  if (crHost && String(um(d)) === crHost) gerencia = d.path.split(".")[3];
}
if (!gerencia) { erro("não achei a WAN de gerência (IP do ACS " + (crHost || "?") + ")"); return; }
if (ips[gerencia] && nossoAlias(ips[gerencia].Alias)) { erro("o ACS já fala pela WAN PPPoE; confira o roteador antes de seguir"); return; }

fim("login " + login + " (" + origem + "), VLAN " + vlan + " (" + vlanOrigem + ")" + (info.oltNome ? ", ONU " + info.oltNome + " " + info.index : ""));

// ---------- 4. Criação (cada objeto pela chave Alias) ----------
const S = (v) => [v, "xsd:string"], B = (v) => [v, "xsd:boolean"], N = (v) => [v, "xsd:unsignedInt"];
const um1 = (base) => { for (const p of declare(base + ".[Alias:" + ALIAS + "]", {path: now}, {path: 1})) return p.path; return ""; };
// {value: 1}: grava sem buscar de novo antes (cada busca gasta uma rodada; a sessão tem limite de 32 -> too_many_commits)
const set = (p, v) => declare(p, {value: 1}, {value: v});
const igual = (p, v) => String(um(declare(p, {value: 1}))) === String(v);

// Cria os 6 objetos de uma vez (sem esperar um pelo outro) para gastar poucas rodadas da sessão
const o = {};
for (const [k, base] of [["gl", "Device.X_TP_GPON.Link"], ["el", "Device.Ethernet.Link"], ["vt", "Device.Ethernet.VLANTermination"],
  ["pp", "Device.PPP.Interface"], ["ip", "Device.IP.Interface"], ["nat", "Device.NAT.InterfaceSetting"]]) o[k] = um1(base);
if (Object.values(o).some((p) => !p)) return;
const {gl, el, vt, pp, ip, nat} = o;

// Logo depois do AddObject o XX530v pode listar só o Alias (visto no NAT.InterfaceSetting): gravar campo que o ACS ainda
// não conhece não manda nada ao aparelho e repete até too_many_commits. Falta campo -> para; o próximo contato relê ({path: now}).
const CAMPOS = {gl: ["LowerLayers", "Enable"], el: ["LowerLayers", "Enable"], vt: ["LowerLayers", "VLANID", "X_TP_VLANEnable", "Enable"],
  pp: ["Username", "Password", "AuthenticationProtocol", "ConnectionTrigger", "Enable", "LowerLayers"],
  ip: ["LowerLayers", "X_TP_ServiceType", "X_TP_ConnName", "IPv4Enable", "Enable"], nat: ["Interface", "Enable"]};
const faltam = [];
// Confere no que o ACS já sabe ({path: 1}, sem gastar rodada); só relê do aparelho o objeto que faltar
const campos = (k, ts) => { const tem = new Set(); for (const p of declare(o[k] + ".*", {path: ts})) tem.add(p.path.split(".").pop()); return CAMPOS[k].every((c) => tem.has(c)); };
for (const k in CAMPOS) if (!campos(k, 1) && !campos(k, now)) faltam.push(o[k]);
if (faltam.length) { fim("aparelho ainda não listou os campos de " + faltam.join(", ") + ": continuo no próximo contato"); return; }

// Rodada 1. Ordem que o XX530v aceita (testado na B558 em 08/12/2026): a IP.Interface é ligada ao PPP ANTES de o PPP ir
// para a VLAN; com o PPP já sobre a VLAN o aparelho ignora calado (sem fault) o LowerLayers da IP.Interface.
set(gl + ".LowerLayers", S("Device.Optical.Interface.1."));
set(gl + ".Enable", B(true));
set(el + ".LowerLayers", S(gl + "."));
set(el + ".Enable", B(true));
set(vt + ".LowerLayers", S(el + "."));
set(vt + ".VLANID", N(vlan));
set(vt + ".X_TP_VLANEnable", B(true));
set(vt + ".Enable", B(true));
set(pp + ".Username", S(login));
set(pp + ".Password", S(senha)); // o XX530v lê a senha vazia: {value: 1} não fica regravando
set(pp + ".AuthenticationProtocol", S("AUTO_AUTH"));
set(pp + ".ConnectionTrigger", S("AlwaysOn"));
set(pp + ".Enable", B(true));
set(ip + ".LowerLayers", S(pp + "."));
if (!igual(ip + ".LowerLayers", pp + ".")) return;

// Rodada 2. X_TP_ConnType ("PPPoE") é calculado pela TP-Link e X_TP_ServiceType só aparece depois do reboot.
set(pp + ".LowerLayers", S(vt + "."));
set(ip + ".X_TP_ServiceType", S("Internet"));
set(ip + ".X_TP_ConnName", S("pppoe_gpon_" + vlan + "_" + gl.split(".").pop()));
set(ip + ".IPv4Enable", B(true));
set(nat + ".Interface", S(ip + "."));
set(nat + ".Enable", B(true));
// Gerência só para o ACS (senão a WAN nova vira a rota do TR-069)
set("Device.IP.Interface." + gerencia + ".X_TP_ServiceType", S("TR069"));

// Rodada 3. Tudo gravado? Então liga a WAN nova e reinicia (uma vez só: a tag segura)
const pronto = igual(nat + ".Interface", ip + ".") && igual(vt + ".VLANID", vlan) && igual(pp + ".LowerLayers", vt + ".") &&
  igual(pp + ".Username", login) && igual(ip + ".LowerLayers", pp + ".") && igual("Device.IP.Interface." + gerencia + ".X_TP_ServiceType", "TR069");
if (!pronto) return;
// IP.Interface nova: o XX530v não devolve o valor de Enable (lê nada) -> grava sem ler antes, senão repete até too_many_commits
declare(ip + ".Enable", null, {value: B(true)});
declare("Tags.WAN_PPPOE_REINICIO", null, {value: true});
declare("Reboot", null, {value: now});
fim("WAN PPPoE da VLAN " + vlan + " criada (gerência IP.Interface." + gerencia + " vira TR069): reiniciando para aplicar");
