// WAN de serviço IPoE (DHCP) com VLAN, criada pelo ACS no XX530v (TR-181). Preset 07_WAN_SERVICO, canal "wan".
// Só roda em aparelho com a tag WAN_SERVICO (ligada pelo técnico); termina com WAN_SERVICO_OK ou ERRO_WAN_SERVICO.
//
// Receita testada no XX530v (firmware 3.2.2, 07/12/2026):
//   X_TP_GPON.Link novo (link próprio na fibra; NÃO usar o da gerência) -> Ethernet.Link -> VLANTermination (VLAN) ->
//   IP.Interface (DHCP, Internet) -> DHCPv4.Client -> NAT.InterfaceSetting; a WAN de gerência vira "TR069" (o ACS
//   continua por ela); 1 reboot no fim (o roteador só monta a WAN nova depois de reiniciar).
//   Ligar a IP.Interface antes do DHCPv4.Client derrubou a gerência: ela só é ligada junto com o reboot.
// VLAN: o portal calcula (WAN_VLAN_BASE + número da PON) pela extensão wifibackup ("onu").
// Objetos criados levam Alias "gt_svc<VLAN>" (o XX530v guarda o Alias): é a chave para não criar em dobro.
// Nunca mexe em aparelho que já tem WAN de Internet com VLAN (ex.: produção na 408).
const now = Date.now();
const TR181_MODELS = ["XX530v"];

const um = (d) => (d && d.value && d.value[0] !== undefined && d.value[0] !== null) ? d.value[0] : undefined;
const dot = (s) => { s = String(s || ""); return s && !s.endsWith(".") ? s + "." : s; };
const tem = (t) => declare("Tags." + t, {value: 1}).size > 0;
function fim(msg) { log(">>> [WAN] " + msg); }
function erro(msg) { fim("ERRO: " + msg); declare("Tags.ERRO_WAN_SERVICO", null, {value: true}); }

const pc = String(um(declare("DeviceID.ProductClass", {value: 1})) || "");
const devId = String(um(declare("DeviceID.ID", {value: 1})) || "");
if (TR181_MODELS.indexOf(pc) < 0) {
  erro("modelo " + pc + " sem receita de WAN de serviço (só XX530v)");
  return;
}

// VLAN de serviço pelo portal (OLT e PON onde a ONU está)
let info = null;
// Serial e MAC vão junto: o portal acha a ONU sem consultar a NBI (consulta lenta = resposta diferente entre as revisões da
// sessão, porque o GenieACS chama a extensão de novo a cada revisão -> too_many_commits)
const serial = String(um(declare("DeviceID.SerialNumber", {value: 1})) || "");
const mac = String(um(declare("VirtualParameters.MAC", {value: 1})) || "");
// ext() fora do try: na 1ª vez ele lança um aviso interno do GenieACS ("rodando a extensão, repita o script")
const resp = ext("wifibackup", "onu", devId, serial, mac);
try { info = JSON.parse(resp || "null"); } catch (e) { info = null; }
const VLAN = info && Number(info.vlan);
if (!VLAN) {
  // Sem tag: tenta de novo no próximo contato (ex.: a OLT ainda não foi lida)
  fim("portal não achou a ONU deste aparelho nas OLTs: sem VLAN de serviço por enquanto");
  return;
}

// ---------- Estado atual da WAN ----------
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
const ips = lerObj("Device.IP.Interface", ["LowerLayers", "X_TP_ServiceType", "Status", "X_TP_ConnName", "Alias"]);
const vts = lerObj("Device.Ethernet.VLANTermination", ["LowerLayers", "VLANID"]);
const vlanDoIp = (ip) => {
  const m = dot(ip.LowerLayers).match(/^Device\.Ethernet\.VLANTermination\.(\d+)\.$/);
  return m && vts[m[1]] ? Number(vts[m[1]].VLANID) || 0 : 0;
};

const ALIAS = "gt_svc" + VLAN;
const internetComVlan = Object.keys(ips).filter((i) => /Internet/i.test(String(ips[i].X_TP_ServiceType || "")) && vlanDoIp(ips[i]) > 0);
const nossa = internetComVlan.find((i) => vlanDoIp(ips[i]) === VLAN);
if (nossa && ips[nossa].Status === "Up") {
  fim("WAN de serviço na VLAN " + VLAN + " ligada (IP.Interface." + nossa + ", " + ips[nossa].X_TP_ConnName + ")");
  declare("Tags.WAN_SERVICO_OK", null, {value: true});
  declare("Tags.WAN_SERVICO_REINICIO", null, {value: false});
  return;
}
const outra = internetComVlan.find((i) => vlanDoIp(ips[i]) !== VLAN && ips[i].Alias !== ALIAS);
if (outra) {
  fim("já tem WAN de Internet na VLAN " + vlanDoIp(ips[outra]) + " (" + ips[outra].X_TP_ConnName + "): não mexe");
  declare("Tags.WAN_SERVICO_OK", null, {value: true});
  return;
}
if (tem("WAN_SERVICO_REINICIO")) {
  // Reinício pedido: espera o aparelho voltar (boot depois do pedido). Na mesma sessão do pedido não faz nada.
  const ts = (d) => { const v = um(d); const t = v !== undefined ? new Date(v).getTime() : 0; return isNaN(t) ? 0 : t; };
  const pedido = ts(declare("Reboot", {value: 1}));
  const boot = ts(declare("Events.1_BOOT", {value: 1}));
  if (!(boot > pedido)) { fim("aguardando o reinício para conferir a WAN da VLAN " + VLAN); return; }
  // Já criou e reiniciou, e a WAN não subiu: não tenta de novo sozinho
  erro("depois do reinício a WAN da VLAN " + VLAN + " não ficou ligada" + (nossa ? " (IP.Interface." + nossa + " " + ips[nossa].Status + ")" : " (não encontrada)"));
  return;
}

// ---------- WAN de gerência: a que tem o IP do endereço de chamada do ACS ----------
const crUrl = String(um(declare("Device.ManagementServer.ConnectionRequestURL", {value: now})) || "");
const crHost = (crUrl.match(/^\w+:\/\/\[?([^\]\/:]+)/) || [])[1] || "";
let gerencia = "";
for (const d of declare("Device.IP.Interface.*.IPv4Address.*.IPAddress", {value: now})) {
  if (crHost && String(um(d)) === crHost) gerencia = d.path.split(".")[3];
}
if (!gerencia) {
  erro("não achei a WAN de gerência (IP do ACS " + (crHost || "?") + ")");
  return;
}
if (ips[gerencia] && ips[gerencia].Alias === ALIAS) {
  erro("o ACS já fala pela WAN de serviço; confira o roteador antes de seguir");
  return;
}

// ---------- Criação (cada objeto pela chave Alias) ----------
const S = (v) => [v, "xsd:string"], B = (v) => [v, "xsd:boolean"], N = (v) => [v, "xsd:unsignedInt"];
const um1 = (base) => { for (const p of declare(base + ".[Alias:" + ALIAS + "]", {path: now}, {path: 1})) return p.path; return ""; };
const set = (p, v) => declare(p, {value: now}, {value: v});
const igual = (p, v) => String(um(declare(p, {value: now}))) === String(v);

const gl = um1("Device.X_TP_GPON.Link");
if (!gl) return;
set(gl + ".LowerLayers", S("Device.Optical.Interface.1."));
set(gl + ".Enable", B(true));

const el = um1("Device.Ethernet.Link");
if (!el) return;
set(el + ".LowerLayers", S(gl + "."));
set(el + ".Enable", B(true));

const vt = um1("Device.Ethernet.VLANTermination");
if (!vt) return;
set(vt + ".LowerLayers", S(el + "."));
set(vt + ".VLANID", N(VLAN));
set(vt + ".X_TP_VLANEnable", B(true));
set(vt + ".Enable", B(true));

const ip = um1("Device.IP.Interface");
if (!ip) return;
set(ip + ".LowerLayers", S(vt + "."));
set(ip + ".X_TP_ConnType", S("DHCP"));
set(ip + ".X_TP_ServiceType", S("Internet"));
set(ip + ".X_TP_ConnName", S("ipoe_gpon_" + VLAN + "_" + gl.split(".").pop() + "_d"));
set(ip + ".IPv4Enable", B(true));

const dc = um1("Device.DHCPv4.Client");
if (!dc) return;
set(dc + ".Interface", S(ip + "."));
set(dc + ".Enable", B(true));

const nat = um1("Device.NAT.InterfaceSetting");
if (!nat) return;
set(nat + ".Interface", S(ip + "."));
set(nat + ".Enable", B(true));

// Gerência só para o ACS (senão a WAN nova vira a rota do TR-069)
set("Device.IP.Interface." + gerencia + ".X_TP_ServiceType", S("TR069"));

// Tudo gravado? Então liga a WAN nova e reinicia (uma vez só: a tag segura)
const pronto = igual(dc + ".Interface", ip + ".") && igual(nat + ".Interface", ip + ".") && igual(vt + ".VLANID", VLAN) &&
  igual(ip + ".LowerLayers", vt + ".") && igual("Device.IP.Interface." + gerencia + ".X_TP_ServiceType", "TR069");
if (!pronto) return;
set(ip + ".Enable", B(true));
declare("Tags.WAN_SERVICO_REINICIO", null, {value: true});
declare("Reboot", null, {value: now});
fim("WAN da VLAN " + VLAN + " criada (" + (info.oltNome || "") + " PON " + (info.pon || "") + "; gerência IP.Interface." + gerencia +
  " vira TR069): reiniciando para aplicar");
