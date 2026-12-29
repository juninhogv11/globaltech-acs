"use strict";
const http = require("http");
const path = require("path");
const env = require("./lib/env");
const auth = require("./lib/auth");
const apitokens = require("./lib/apitokens");
const apiconsulta = require("./lib/apiconsulta");
const nbi = require("./lib/nbi");
const devices = require("./lib/devices");
const lan = require("./lib/lan");
const speedtest = require("./lib/speedtest");
const models = require("./lib/models");
const wifibackup = require("./lib/wifibackup");
const hubsoft = require("./lib/hubsoft");
const firmware = require("./lib/firmware");
const backup = require("./lib/backup");
const backuplocal = require("./lib/backuplocal");
const diagnostico = require("./lib/diagnostico");
const olts = require("./lib/olts");
const oltcoleta = require("./lib/oltcoleta");
const oltcpu = require("./lib/oltcpu");
const wanservico = require("./lib/wanservico");
const marca = require("./lib/marca");
const pppoe = require("./lib/pppoe");
const oltdetalhe = require("./lib/oltdetalhe");
const oltperfis = require("./lib/oltperfis");
const oltregistro = require("./lib/oltregistro");
const onunomes = require("./lib/onunomes");
const onurestaurar = require("./lib/onurestaurar");
const alertas = require("./lib/alertas");
const mapa = require("./lib/mapa");
const otdr = require("./lib/otdr");
if (!env.VERIFICAR) { oltcoleta.iniciar(() => devices.all()); onunomes.iniciar(); onurestaurar.iniciar(); alertas.iniciar(); backuplocal.iniciar(); }
const assistente = require("./lib/assistente");
const iaconfig = require("./lib/iaconfig");
const atualizacao = require("./lib/atualizacao");
const conferir = require("./lib/conferir");

// IPs que podem ler a cópia do Wi-Fi (o servidor GenieACS, na restauração após reset)
const WIFI_BACKUP_ALLOW = (process.env.WIFI_BACKUP_ALLOW || "192.168.10.2").split(",").map((s) => s.trim());
const { createRouter, decorate, demorado, readJson, sendFile, serveStatic } = require("./lib/http");

const PUBLIC = path.join(__dirname, "public");
const CHART_JS = path.join(__dirname, "vendor", "chart.umd.js");
const api = createRouter();

// ---------- Dashboard ----------
function countBy(list, key) {
  const m = {};
  for (const d of list) {
    const k = d[key] || "Desconhecido";
    m[k] = (m[k] || 0) + 1;
  }
  return Object.entries(m).sort((a, b) => b[1] - a[1]).map(([label, count]) => ({ label, count }));
}

api.get("/api/me", (req, res) => res.json({
  user: req.user.user, name: req.user.name, perfil: req.user.perfil,
  sistema: env.SISTEMA_NOME,
  clienteUrl: env.CLIENTE_URL || (env.SGP_URL ? `${env.SGP_URL}/admin/cliente/{id}/contratos/` : ""),
}));

// ---------- Usuários do portal (só admin; o suporte só troca a própria senha) ----------
api.get("/api/usuarios", (req, res) => res.json(auth.listarUsuarios()));
api.post("/api/usuarios", (req, res) => {
  const u = auth.criarUsuario(req.body || {}, req.user.user);
  console.log(new Date().toISOString(), `usuário ${u.usuario} (${u.perfil}) criado por ${req.user.user}`);
  res.json(u);
});
api.post("/api/usuarios/:u", (req, res) => {
  const b = req.body || {};
  const u = auth.alterarUsuario(req.params.u, b, req.user.user);
  console.log(new Date().toISOString(), `usuário ${u.usuario} alterado (${[b.nome !== undefined && "nome", b.perfil !== undefined && "perfil " + u.perfil, b.senha && "senha"].filter(Boolean).join(", ")}) por ${req.user.user}`);
  res.json(u);
});
api.delete("/api/usuarios/:u", (req, res) => {
  auth.removerUsuario(req.params.u, req.user.user);
  console.log(new Date().toISOString(), `usuário ${req.params.u} removido por ${req.user.user}`);
  res.json({ ok: true });
});
// ---------- Tokens da API de consulta (só admin) ----------
api.get("/api/tokens", (req, res) => res.json(apitokens.listar()));
api.post("/api/tokens", (req, res) => {
  const t = apitokens.criar((req.body || {}).nome, req.user.user);
  console.log(new Date().toISOString(), `token da API "${t.nome}" criado por ${req.user.user}`);
  res.json(t);
});
api.delete("/api/tokens/:id", (req, res) => {
  const nome = apitokens.remover(req.params.id);
  console.log(new Date().toISOString(), `token da API "${nome}" removido por ${req.user.user}`);
  res.json({ ok: true });
});
// ---------- Serviços de IA do assistente (só admin; o token nunca volta para o navegador) ----------
api.get("/api/ia", (req, res) => res.json(iaconfig.publico()));
api.post("/api/ia", (req, res) => {
  const nome = iaconfig.salvar(req.body || {});
  console.log(new Date().toISOString(), `IA: serviço "${nome}" salvo por ${req.user.user}`);
  res.json(iaconfig.publico());
});
api.post("/api/ia/limite", (req, res) => { iaconfig.limite((req.body || {}).limiteDia); res.json(iaconfig.publico()); });
api.post("/api/ia/modelos", async (req, res) => res.json(await iaconfig.modelos(req.body || {})));
api.post("/api/ia/testar", async (req, res) => res.json(await assistente.testar(req.body || {})));
api.post("/api/ia/:id/:acao", (req, res) => {
  const nome = iaconfig.mudar(req.params.id, req.params.acao);
  console.log(new Date().toISOString(), `IA: serviço "${nome}": ${req.params.acao} por ${req.user.user}`);
  res.json(iaconfig.publico());
});
api.post("/api/me/senha", (req, res) => {
  auth.trocarMinhaSenha(req, req.body || {});
  console.log(new Date().toISOString(), `senha trocada pelo próprio usuário ${req.user.user}`);
  res.json({ ok: true });
});

api.get("/api/summary", async (req, res) => {
  const [list, faults] = await Promise.all([devices.all(), nbi.faults()]);
  const now = Date.now();
  const since = (ms) => list.filter((d) => d.registered && now - new Date(d.registered).getTime() < ms).length;
  const optical = list.filter((d) => d.rx !== null);
  const byId = new Map(list.map((d) => [d.id, d]));
  res.json({
    total: list.length,
    online: list.filter((d) => d.online).length,
    offline: list.filter((d) => !d.online).length,
    faults: faults.length,
    signal: {
      good: list.filter((d) => d.signal === "good").length,
      warn: list.filter((d) => d.signal === "warn").length,
      bad: list.filter((d) => d.signal === "bad").length,
      none: list.filter((d) => d.signal === "none").length,
    },
    manufacturers: countBy(list, "manufacturer"),
    models: countBy(list, "model"),
    registered: { day: since(86400000), week: since(7 * 86400000), month: since(30 * 86400000) },
    tags: {
      provisioned: list.filter((d) => d.tags.includes("Provisioned")).length,
      erroSgp: list.filter((d) => d.tags.includes("ERRO_SGP")).length,
    },
    worstSignal: optical.sort((a, b) => a.rx - b.rx).slice(0, 8),
    recentFaults: faults
      .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)))
      .slice(0, 6)
      .map((f) => ({ ...f, deviceName: (byId.get(f.device) || {}).ssid || "" })),
    updatedAt: new Date().toISOString(),
  });
});

// ---------- Dispositivos ----------
api.get("/api/devices", async (req, res) => res.json(await devices.all()));

api.get("/api/devices/:id", async (req, res) => {
  const doc = await nbi.device(req.params.id);
  const device = devices.normalize(doc);
  res.json({
    device,
    modelImage: models.imageUrl(device.model),
    lan: lan.lanInfo(doc),
    speedtest: { ...speedtest.info(doc), running: speedtest.runningJob(req.params.id) },
    firmwareJob: { ...(firmware.history(req.params.id) || {}), lockMinutes: firmware.lockMinutes(req.params.id) },
    root: devices.rootOf(doc),
  });
});

// Quedas e reinícios do equipamento (coletados do log do GenieACS pela API do servidor do ACS).
// Reinício até 60 min depois de um comando de firmware é marcado como "firmware" (a TP-Link não avisa o motivo).
// doc (opcional): documento do aparelho, para ligar à ONU na OLT e confirmar a causa de cada queda
async function eventosDe(id, doc) {
  let r;
  // Sem a API de backup do ACS não há o log de quedas, mas a ONU na OLT continua sendo procurada
  if (!backup.configured()) r = { eventos: [], indisponivel: true };
  else try {
    r = await backup.agent("GET", "/eventos/" + encodeURIComponent(id), undefined, 10000);
    const fj = firmware.history(id) || {};
    const fwAt = Date.parse(fj.at || 0);
    for (const e of r.eventos) {
      const t = Date.parse(e.ts);
      if (e.tipo === "religou" && fwAt && t >= fwAt && t - fwAt < 3600000) e.tipo = "firmware";
    }
  } catch (e) {
    r = { eventos: [], indisponivel: true, erro: e.message };
  }
  if (doc) {
    try {
      const onu = await oltcoleta.onuDoAparelho(devices.normalize(doc), true);
      oltcoleta.confirmarEventos(r.eventos, onu);
      r.onu = onu;
    } catch (e) { r.erroOlt = e.message; }
  }
  return r;
}

// Sinal (RX) e tráfego da ONU do aparelho, lidos na OLT a cada coleta (gráficos da página do dispositivo)
api.get("/api/devices/:id/sinal", async (req, res) => {
  const doc = await nbi.device(req.params.id);
  res.json(oltcoleta.serieDoAparelho(devices.normalize(doc), new URL(req.url, "http://x").searchParams.get("horas")));
});
api.get("/api/devices/:id/eventos", async (req, res) => res.json(await eventosDe(req.params.id, await nbi.device(req.params.id))));
api.post("/api/olts/coletar", async (req, res) => {
  const ids = Array.isArray((req.body || {}).olts) ? req.body.olts.map(String) : null;
  await demorado(res, oltcoleta.coletar(true, ids).then((r) => {
    if (r === false) throw Object.assign(new Error("Já há uma leitura das OLTs em andamento. Tente de novo em 1 minuto."), { status: 409 });
    onunomes.passar(true);
    return oltcoleta.resumo();
  }));
});

// Quedas das últimas N horas (padrão 24): contagem para o Dashboard e lista sob demanda
api.get("/api/eventos/recentes", async (req, res) => {
  if (!backup.configured()) return res.json({ horas: 24, eventos: [], regionais: [], indisponivel: true });
  const horas = Number(new URL(req.url, "http://x").searchParams.get("horas")) || 24;
  const r = await backup.agent("GET", `/eventos/recentes?horas=${horas}`, undefined, 10000).catch(() => null);
  if (!r) return res.json({ horas, eventos: [], regionais: [], indisponivel: true });
  const byId = new Map((await devices.all()).map((d) => [d.id, d]));
  for (const e of r.eventos) {
    const d = byId.get(e.id);
    e.nome = d ? d.ssid || d.serial : e.id;
    e.cliente = d ? d.sgpCliente : "";
    e.modelo = d ? d.model : "";
    if (d) {
      try { oltcoleta.confirmarEventos([e], await oltcoleta.onuDoAparelho(d, false)); } catch {}
    }
  }
  res.json(r);
});

api.get("/api/eventos/regionais", async (req, res) => {
  if (!backup.configured()) return res.json({ regionais: [] });
  const r = await backup.agent("GET", "/eventos/regionais?dias=7", undefined, 10000).catch(() => ({ regionais: [] }));
  // Nome (SSID) dos aparelhos para o técnico reconhecer a região
  const byId = new Map((await devices.all()).map((d) => [d.id, d]));
  for (const g of r.regionais) g.nomes = g.ids.slice(0, 12).map((id) => (byId.get(id) || {}).ssid || id);
  res.json(r);
});

// Diagnóstico por regras (sem IA) e assistente com IA (só dados técnicos, sem identificar o cliente)
api.get("/api/devices/:id/diagnostico", async (req, res) => {
  const doc = await nbi.device(req.params.id);
  const [faults, ev] = await Promise.all([nbi.faults(), eventosDe(req.params.id, doc)]);
  const r = diagnostico.diagnosticar(doc, faults, ev.eventos, ev.onu);
  res.json({ achados: r.achados, resumo: r.resumo, assistente: assistente.configurado() });
});

api.post("/api/devices/:id/assistente", async (req, res) => {
  const doc = await nbi.device(req.params.id);
  const [faults, ev] = await Promise.all([nbi.faults(), eventosDe(req.params.id, doc)]);
  const diag = diagnostico.diagnosticar(doc, faults, ev.eventos, ev.onu);
  const r = await assistente.perguntar(diagnostico.contextoIA(doc, diag), (req.body || {}).mensagens);
  console.log(new Date().toISOString(), `assistente IA: pergunta sobre ${req.params.id} por ${req.user.user} (${r.usadosHoje}/${r.limiteDia} hoje)`);
  res.json(r);
});

const taskResult = (r) => ({ done: r.status === 200, queued: r.status === 202 });

// Mesma operação já em andamento no mesmo aparelho: reaproveita em vez de mandar outra
// (ex.: dois operadores abrindo a página ao mesmo tempo disparam a leitura automática)
const inflight = new Map();
function once(key, fn) {
  if (inflight.has(key)) return inflight.get(key);
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

// Lê clientes Wi-Fi, hosts e portas LAN do equipamento agora
api.post("/api/devices/:id/read-lan", async (req, res) => {
  res.json(await once("lan:" + req.params.id, async () => {
    const doc = await nbi.device(req.params.id);
    for (const objectName of lan.readObjects(doc)) {
      const r = await nbi.task(req.params.id, { name: "refreshObject", objectName }, 20000);
      // Se o equipamento não atendeu o connection request, as demais ficariam só na fila
      if (r.status === 202) return taskResult(r);
    }
    return { done: true, queued: false };
  }));
});

// Troca o canal de um rádio Wi-Fi (fixa o canal; o automático é desligado)
api.post("/api/devices/:id/set-channel", async (req, res) => {
  const { radio, channel } = req.body || {};
  const doc = await nbi.device(req.params.id);
  const change = lan.channelChange(doc, String(radio || ""), channel);
  const r = await nbi.task(req.params.id, { name: "setParameterValues", parameterValues: change.parameterValues }, 20000);
  if (r.status === 200) {
    await nbi.task(req.params.id, { name: "refreshObject", objectName: change.radio.ref.replace(/\.$/, "") }, 20000).catch(() => {});
  }
  console.log(new Date().toISOString(), `canal ${change.radio.band} -> ${channel === "auto" ? "automático" : channel} em ${req.params.id} por ${req.user.user}`);
  res.json(taskResult(r));
});

// ---------- Wi-Fi: alterar pelo portal e guardar cópia para restaurar após reset ----------
// TR-181 (XX530v) e TR-098 (ex.: Realtek FW323DAC, roteadores TP-Link antigos)
const wifiObjects = (doc) => (doc.Device ? ["Device.WiFi.Radio", "Device.WiFi.SSID", "Device.WiFi.AccessPoint"] : ["InternetGatewayDevice.LANDevice.1.WLANConfiguration"]);

api.get("/api/devices/:id/wifi", async (req, res) => {
  let doc = await nbi.device(req.params.id);
  let prim = lan.wifiPrimary(doc);
  // Sem o vínculo SSID -> rádio no cache: lê do equipamento uma vez
  if (!Object.values(prim).some((p) => p.apPath)) {
    for (const o of wifiObjects(doc)) {
      const r = await nbi.task(req.params.id, { name: "refreshObject", objectName: o }, 20000);
      if (r.status === 202) return res.status(409).json({ error: "O equipamento não respondeu agora. Tente de novo em alguns minutos." });
    }
    doc = await nbi.device(req.params.id);
    prim = lan.wifiPrimary(doc);
  }
  if (!Object.values(prim).some((p) => p.apPath)) return res.json({ supported: false });
  const serial = devices.normalize(doc).serial;
  res.json({
    supported: true,
    bands: Object.entries(prim).map(([band, p]) => ({ band, ssid: p.ssid, ok: !!p.apPath })),
    senhaForte: lan.exigeSenhaForte(doc),
    backup: wifibackup.summary(serial),
  });
});

api.post("/api/devices/:id/wifi", async (req, res) => {
  const bands = (req.body || {}).bands || {};
  const doc0 = await nbi.device(req.params.id);
  // Lê rádios, SSIDs e AccessPoints (TR-098: WLANConfiguration) antes, para saber exatamente onde gravar
  for (const o of wifiObjects(doc0)) {
    const r = await nbi.task(req.params.id, { name: "refreshObject", objectName: o }, 20000);
    if (r.status === 202) return res.status(409).json({ error: "O equipamento não respondeu agora. Tente de novo em alguns minutos." });
  }
  const doc = await nbi.device(req.params.id);
  const prim = lan.wifiPrimary(doc);
  const params = [];
  const toSave = {};
  for (const [band, w] of Object.entries(bands)) {
    const p = prim[band];
    if (!p || !p.apPath) return res.status(400).json({ error: `Rede ${band} não encontrada neste equipamento.` });
    const ssid = String(w.ssid || "").trim();
    const pass = String(w.pass || "");
    if (ssid.length < 1 || ssid.length > 32) return res.status(400).json({ error: `Nome da rede ${band} precisa ter de 1 a 32 caracteres.` });
    if (pass && (pass.length < 8 || pass.length > 63)) return res.status(400).json({ error: `A senha ${band} precisa ter de 8 a 63 caracteres.` });
    if (pass && lan.exigeSenhaForte(doc) && !lan.senhaForte(pass)) return res.status(400).json({ error: `A senha ${band} foi recusada: ${lan.SENHA_FORTE_MSG}.` });
    if (ssid !== p.ssid) params.push([p.ssidPath + "SSID", ssid, "xsd:string"]);
    if (pass) for (const pp of p.passParams || [p.apPath + "Security.KeyPassphrase"]) params.push([pp, pass, "xsd:string"]);
    toSave[band] = { ssid, pass };
  }
  if (!params.length) return res.status(400).json({ error: "Nada para alterar." });
  const r = await nbi.task(req.params.id, { name: "setParameterValues", parameterValues: params }, 20000);
  const { serial, sgpContrato, tags } = devices.normalize(doc);
  // Senha nova gravada: tira o aviso de senha fraca deixado pela restauração após reset
  if (r.status === 200 && Object.values(toSave).some((w) => w.pass) && (tags || []).includes("WIFI_SENHA_FRACA")) {
    await nbi.removeTag(req.params.id, "WIFI_SENHA_FRACA").catch(() => {});
    devices.invalidate();
  }
  const salvo = wifibackup.put(serial, toSave, req.user.user);
  // Não registra senhas: só quais faixas foram alteradas
  console.log(new Date().toISOString(), `wifi alterado em ${req.params.id} (${Object.keys(toSave).join(", ")}) por ${req.user.user}`);
  // Hubsoft: grava também na Documentação de Senhas do serviço (é de lá que o ACS restaura após reset)
  let hub = null;
  if (hubsoft.ativo()) {
    if (!sgpContrato) {
      hub = { ok: false, msg: "equipamento sem serviço do Hubsoft vinculado" };
    } else {
      try {
        hub = { ok: true, msg: (await hubsoft.gravarWifi(sgpContrato, salvo.wifi)).join(", ") || "nada a gravar" };
      } catch (e) {
        hub = { ok: false, msg: e.message };
      }
    }
    console.log(new Date().toISOString(), `hubsoft wifi serviço ${sgpContrato || "-"}: ${hub.ok ? "ok" : "ERRO"} ${hub.msg}`);
  }
  res.json({ ...taskResult(r), hubsoft: hub });
});

// ---------- Atualizações do sistema (versões marcadas no GitHub; quem instala é o atualizador, como root) ----------
api.get("/api/atualizacao", async (req, res) => res.json(atualizacao.estado(req.user.user)));
api.post("/api/atualizacao/verificar", async (req, res) => res.json(atualizacao.pedir({ acao: "verificar" }, req.user.user)));
api.post("/api/atualizacao/aplicar", async (req, res) => {
  const r = atualizacao.pedir({ acao: "aplicar", versao: String((req.body || {}).versao || "") }, req.user.user);
  console.log(new Date().toISOString(), `atualização para ${req.body.versao} pedida por ${req.user.user}`);
  res.json(r);
});
api.post("/api/atualizacao/automatico", async (req, res) => {
  const b = req.body || {};
  const r = atualizacao.pedir({ acao: "auto", ativo: !!b.ativo, hora: b.hora }, req.user.user);
  console.log(new Date().toISOString(), `atualização automática ${b.ativo ? "ligada às " + b.hora + "h" : "desligada"} por ${req.user.user}`);
  res.json(r);
});
// Conferir instalação (só leitura): o que está certo e o que precisa de atenção neste servidor
api.get("/api/conferir", async (req, res) => res.json(await conferir.conferir()));
api.post("/api/atualizacao/voltar", async (req, res) => {
  const r = atualizacao.pedir({ acao: "voltar" }, req.user.user);
  console.log(new Date().toISOString(), `volta para a versão anterior pedida por ${req.user.user}`);
  res.json(r);
});

// ---------- Firmware (arquivos por modelo no GenieACS e atualização do equipamento) ----------
api.get("/api/firmware", async (req, res) => {
  const [files, list] = await Promise.all([firmware.list(), devices.all()]);
  // Placas de hardware existentes por modelo, com quantos equipamentos e versões de firmware
  const hw = {};
  for (const d of list) {
    if (!d.model) continue;
    const k = `${d.model}|${firmware.board(d.hardware) || "?"}`;
    const e = (hw[k] = hw[k] || { model: d.model, hardware: firmware.board(d.hardware) || "?", count: 0, versions: {} });
    e.count++;
    if (d.software) e.versions[d.software] = (e.versions[d.software] || 0) + 1;
  }
  res.json({
    files,
    models: [...new Set(list.map((d) => d.model).filter(Boolean))].sort(),
    hardware: Object.values(hw).sort((a, b) => a.model.localeCompare(b.model) || a.hardware.localeCompare(b.hardware)),
    maxMb: firmware.MAX_BYTES / 1048576,
  });
});

// Corpo binário (o arquivo); modelo, hardware, versão e nome vêm na URL
api.post("/api/firmware/upload", async (req, res) => {
  const q = new URL(req.url, "http://localhost").searchParams;
  const r = await firmware.upload(req, { model: q.get("model"), hardware: q.get("hardware"), version: q.get("version"), filename: q.get("filename") });
  console.log(new Date().toISOString(), `firmware enviado ${r.name} (${Math.round(r.size / 1048576)} MB, hardware ${r.hardware}) por ${req.user.user}`);
  res.json(r);
});

// Corrige hardware/versão de um arquivo já enviado
api.post("/api/firmware/meta", async (req, res) => {
  const b = req.body || {};
  const r = await firmware.setMeta(String(b.name || ""), { hardware: b.hardware, version: b.version });
  console.log(new Date().toISOString(), `firmware ${r.name}: hardware ${r.hardware.join(", ")}, versao ${r.version} por ${req.user.user}`);
  res.json(r);
});

api.delete("/api/firmware/:name", async (req, res) => {
  await firmware.remove(req.params.name);
  console.log(new Date().toISOString(), `firmware apagado ${req.params.name} por ${req.user.user}`);
  res.json({ ok: true });
});

api.post("/api/devices/:id/firmware", async (req, res) => {
  const d = devices.normalize(await nbi.device(req.params.id));
  if (!d.online) return res.status(409).json({ error: "O equipamento está offline. Atualize só com ele online." });
  const { file, task } = await firmware.upgradeTask(d, (req.body || {}).file);
  const r = await nbi.task(req.params.id, task, 20000);
  devices.invalidate();
  firmware.record(req.params.id, { status: "enviado", at: new Date().toISOString(), user: req.user.user, file: file.name, from: d.software, to: file.version, code: null, message: "", result: null });
  setTimeout(() => firmware.watch(), 15000);
  console.log(new Date().toISOString(), `atualizacao de firmware ${file.name} enviada para ${req.params.id} (era ${d.software}) por ${req.user.user}`);
  res.json({ ...taskResult(r), from: d.software, to: file.version, file: file.name });
});

// Foto do modelo: arquivo (dataUrl, já reduzido no navegador) ou URL externa
api.get("/api/models/:model/image", async (req, res) => {
  const file = models.filePath(req.params.model);
  if (!file) return res.status(404).json({ error: "Sem foto" });
  sendFile(res, file);
});

api.post("/api/models/:model/image", async (req, res) => {
  const { dataUrl, url } = req.body || {};
  if (dataUrl) models.setFile(req.params.model, dataUrl);
  else if (url) models.setUrl(req.params.model, url);
  else return res.status(400).json({ error: "Envie um arquivo ou uma URL." });
  console.log(new Date().toISOString(), `foto do modelo ${req.params.model} alterada por ${req.user.user}`);
  res.json({ image: models.imageUrl(req.params.model) });
});

// WAN PPPoE pelo ACS (tag WAN_PPPOE): login/senha/VLAN guardados pelo técnico e VLAN do perfil da OLT
const apDoc = async (id) => devices.normalize(await nbi.device(id));
api.get("/api/devices/:id/pppoe", async (req, res) => res.json(pppoe.ver(req.params.id, await apDoc(req.params.id))));
api.post("/api/devices/:id/pppoe", async (req, res) => {
  await apDoc(req.params.id);
  pppoe.salvar(req.params.id, req.body || {}, req.user.user);
  res.json(pppoe.ver(req.params.id, await apDoc(req.params.id)));
});
api.delete("/api/devices/:id/pppoe", async (req, res) => {
  pppoe.apagar(req.params.id, req.user.user);
  res.json(pppoe.ver(req.params.id, await apDoc(req.params.id)));
});

// ---------- Mapa da Rede ----------
api.get("/api/mapa", (req, res) => res.json({ camadas: mapa.listar() }));
api.get("/api/mapa/camadas/:id", (req, res) => sendFile(res, mapa.camada(req.params.id), 0));
api.get("/api/mapa/camadas/:id/icones/:arq", (req, res) => sendFile(res, mapa.icone(req.params.id, req.params.arq), 86400));
// O .kmz/.kml chega antes, em pedaços, por /api/mapa/envio; aqui vêm o nome e o tamanho na URL
api.post("/api/mapa/camadas", async (req, res) => {
  const q = new URL(req.url, "http://localhost").searchParams;
  const c = await mapa.importar(req, q.get("nome"), q.get("tam"), req.user.user);
  console.log(new Date().toISOString(), `mapa: camada "${c.nome}" importada (${c.itens} itens) por ${req.user.user}`);
  res.json(c);
});
api.post("/api/mapa/camadas/:id/nome", (req, res) => res.json(mapa.renomear(req.params.id, (req.body || {}).nome)));
api.delete("/api/mapa/camadas/:id", (req, res) => {
  const c = mapa.apagar(req.params.id);
  console.log(new Date().toISOString(), `mapa: camada "${c.nome}" apagada por ${req.user.user}`);
  res.json({ ok: true });
});
// Editor de Mapa KMZ (página em public/ftth, dentro de um iframe do portal)
api.get("/api/mapa/editor/:id", (req, res) => res.json(mapa.abrirEditor(req.params.id)));
api.post("/api/mapa/envio", async (req, res) => res.json(await mapa.receberPedaco(req, new URL(req.url, "http://localhost").searchParams.get("inicio"), req.user.user)));
const salvarEditor = (req, res) => {
  const q = new URL(req.url, "http://localhost").searchParams;
  const c = mapa.salvarEditor(req.params.id || "", q.get("rev"), q.get("tam"), req.user.user);
  console.log(new Date().toISOString(), `mapa: camada "${c.nome}" ${req.params.id ? "editada" : "criada"} no editor (${c.itens} itens) por ${req.user.user}`);
  res.json(c);
};
api.post("/api/mapa/editor", salvarEditor);
api.post("/api/mapa/editor/:id", salvarEditor);
api.post("/api/mapa/editor/:id/original", (req, res) => {
  const c = mapa.voltarOriginal(req.params.id);
  console.log(new Date().toISOString(), `mapa: camada "${c.nome}" voltou ao original por ${req.user.user}`);
  res.json(c);
});
api.get("/api/mapa/otdr", (req, res) => res.json(otdr.lista()));
api.post("/api/mapa/otdr", async (req, res) => {
  const m = otdr.importar(await mapa.lerArquivo(req, otdr.MAX_SOR), new URL(req.url, "http://localhost").searchParams.get("nome"), req.user.user);
  console.log(new Date().toISOString(), `mapa: medição OTDR "${m.nome}" importada (${m.med.km} km) por ${req.user.user}`);
  res.json(m);
});
api.post("/api/mapa/otdr/:id/posicao", (req, res) => res.json(otdr.posicionar(req.params.id, req.body || {}, mapa.camada)));
api.post("/api/mapa/otdr/:id/nome", (req, res) => res.json(otdr.renomear(req.params.id, (req.body || {}).nome)));
api.delete("/api/mapa/otdr/:id", (req, res) => {
  const m = otdr.apagar(req.params.id);
  console.log(new Date().toISOString(), `mapa: medição OTDR "${m.nome}" apagada por ${req.user.user}`);
  res.json({ ok: true });
});
api.get("/api/mapa/clientes", async (req, res) => res.json(mapa.clientes(await devices.all())));
api.post("/api/mapa/clientes/importar", async (req, res) => res.json(mapa.importarClientes(String((req.body || {}).olt || ""), () => devices.all(), req.user.user)));
api.delete("/api/mapa/clientes", (req, res) => {
  const olt = new URL(req.url, "http://localhost").searchParams.get("olt") || "";
  mapa.apagarClientes(olt);
  console.log(new Date().toISOString(), `mapa: clientes ${olt ? `da OLT ${olt}` : "(importação antiga)"} tirados do mapa por ${req.user.user}`);
  res.json({ ok: true });
});

// Personalização (nome do provedor e logo)
api.post("/api/marca", async (req, res) => {
  const r = marca.setNome((req.body || {}).nome);
  console.log(new Date().toISOString(), `personalização: nome "${r.nome}" por ${req.user.user}`);
  res.json(r);
});
api.post("/api/marca/logo", async (req, res) => {
  const r = marca.setLogo((req.body || {}).dataUrl);
  console.log(new Date().toISOString(), `personalização: logo alterado por ${req.user.user}`);
  res.json(r);
});
api.delete("/api/marca/logo", async (req, res) => {
  const r = marca.removerLogo();
  console.log(new Date().toISOString(), `personalização: logo removido por ${req.user.user}`);
  res.json(r);
});

api.delete("/api/models/:model/image", async (req, res) => {
  models.remove(req.params.model);
  res.json({ ok: true });
});

// Teste de velocidade (roda em segundo plano; a página acompanha pelo /api/speedtest/:job)
api.post("/api/devices/:id/speedtest", async (req, res) => {
  const type = (req.body || {}).type;
  if (type !== "download" && type !== "upload") return res.status(400).json({ error: "Tipo de teste inválido" });
  const job = speedtest.start(req.params.id, type, req.user.user);
  res.json(job);
});

api.get("/api/speedtest/:job", async (req, res) => {
  const job = speedtest.getJob(req.params.job);
  if (!job) return res.status(404).json({ error: "Teste não encontrado" });
  res.json(job);
});

// Varredura de redes Wi-Fi vizinhas (TR-181 NeighboringWiFiDiagnostic)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
api.post("/api/devices/:id/wifi-scan", async (req, res) => {
  const doc = await nbi.device(req.params.id);
  if (!doc.Device) return res.status(400).json({ error: "Este modelo (TR-098) não suporta varredura de redes vizinhas pelo ACS." });
  res.json(await once("scan:" + req.params.id, async () => {
    const base = "Device.WiFi.NeighboringWiFiDiagnostic";
    let r = await nbi.task(req.params.id, {
      name: "setParameterValues",
      parameterValues: [[base + ".DiagnosticsState", "Requested", "xsd:string"]],
    }, 20000);
    if (r.status === 202) return taskResult(r);
    // A varredura leva alguns segundos; tenta ler o resultado até 2 vezes (cabe no timeout de 60 s do nginx)
    for (let i = 0; i < 2; i++) {
      await sleep(12000);
      r = await nbi.task(req.params.id, { name: "refreshObject", objectName: base }, 20000);
      const fresh = await nbi.devices({ _id: req.params.id }, base + ".DiagnosticsState");
      const state = (((fresh[0] || {}).Device || {}).WiFi || {}).NeighboringWiFiDiagnostic;
      if (state && state.DiagnosticsState && state.DiagnosticsState._value !== "Requested") break;
    }
    return { done: r.status === 200, queued: r.status === 202 };
  }));
});

async function refreshTask(id) {
  const doc = await nbi.device(id);
  return nbi.task(id, { name: "refreshObject", objectName: devices.rootOf(doc) + ".DeviceInfo" });
}

api.post("/api/devices/:id/refresh", async (req, res) => {
  const r = await refreshTask(req.params.id);
  devices.invalidate();
  res.json(taskResult(r));
});

api.post("/api/devices/:id/reboot", async (req, res) => {
  // Reiniciar no meio da gravação do firmware pode deixar o equipamento sem funcionar
  const lock = firmware.lockMinutes(req.params.id);
  if (lock) return res.status(409).json({ error: `Atualização de firmware em andamento. Aguarde ${lock} min antes de reiniciar.` });
  const r = await nbi.task(req.params.id, { name: "reboot" });
  devices.invalidate();
  res.json(taskResult(r));
});

// Reprovisionar: remove a tag Provisioned para o preset 02_PROVISION_IPOE rodar de novo
api.post("/api/devices/:id/reprovision", async (req, res) => {
  await nbi.removeTag(req.params.id, "Provisioned");
  const r = await refreshTask(req.params.id);
  devices.invalidate();
  res.json(taskResult(r));
});

const TAG_RE = /^[A-Za-z0-9_.-]{1,64}$/;
api.post("/api/devices/:id/tags/:tag", async (req, res) => {
  if (!TAG_RE.test(req.params.tag)) return res.status(400).json({ error: "Tag inválida" });
  await nbi.addTag(req.params.id, req.params.tag);
  devices.invalidate();
  res.json({ ok: true });
});

api.delete("/api/devices/:id/tags/:tag", async (req, res) => {
  await nbi.removeTag(req.params.id, req.params.tag);
  devices.invalidate();
  res.json({ ok: true });
});

// ---------- Falhas ----------
api.get("/api/faults", async (req, res) => {
  const [faults, list] = await Promise.all([nbi.faults(), devices.all()]);
  const byId = new Map(list.map((d) => [d.id, d]));
  res.json(faults
    .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)))
    .map((f) => ({ ...f, deviceName: (byId.get(f.device) || {}).ssid || "" })));
});

api.delete("/api/faults/:id", async (req, res) => {
  await nbi.deleteFault(req.params.id);
  res.json({ ok: true });
});

// ---------- OLTs (cadastro; senha e community criptografadas e nunca devolvidas) ----------
// Totais de clientes (ONUs) de todas as OLTs ao longo do tempo (gráfico do dashboard)
api.get("/api/olts/totais", async (req, res) => res.json(oltcoleta.totais(new URL(req.url, "http://x").searchParams.get("horas"))));
// ONUs de todas as OLTs (menu "ONUs"): da última coleta, sem abrir sessão na OLT
// Registrar ONU: não autorizadas, opções do diálogo, plano (comandos que serão enviados) e execução
// (Autorizar/Mover: Huawei; Resync: Huawei, V-SOL e ZTE C610)
api.get("/api/registro", async (req, res) => {
  // ?olts=id1,id2 lê só as escolhidas na tela ("olts=" vazio = nenhuma, só a lista de OLTs); sem o parâmetro = todas
  const p = new URL(req.url, "http://x").searchParams;
  const ids = p.has("olts") ? p.get("olts").split(",").map((x) => x.trim()).filter(Boolean) : null;
  await demorado(res, oltregistro.naoAutorizadas(p.get("atualizar") === "1", ids).then((r) => {
    for (const o of r.olts) if (o.onus && o.onus.length) o.perda = onurestaurar.perda(o.olt, o.onus);
    return r;
  }));
});
api.get("/api/registro/:olt/opcoes", async (req, res) => {
  const p = new URL(req.url, "http://x").searchParams;
  await demorado(res, oltregistro.opcoes(req.params.olt, p.get("fsp"), p.get("sn"), p.get("atualizar") === "1"));
});
api.get("/api/registro/:olt/cliente", async (req, res) => {
  const p = new URL(req.url, "http://x").searchParams;
  res.json(await oltregistro.clienteDaOnu(req.params.olt, p.get("fsp"), p.get("sn")));
});
// Remover ONU da OLT: só administrador (o Suporte autoriza, move e faz resync, mas não apaga)
const REMOVER_ONU = new Set(["remover", "remover_mac"]);
function podeRegistro(req, res) {
  if (!REMOVER_ONU.has(String((req.body || {}).acao)) || req.user.perfil === "admin") return true;
  res.status(403).json({ error: "Seu usuário é do perfil Suporte e não pode remover ONU da OLT. Peça a um administrador." });
  return false;
}
api.post("/api/registro/plano", async (req, res) => podeRegistro(req, res) && demorado(res, oltregistro.plano(req.body || {})));
api.post("/api/registro/executar", async (req, res) => podeRegistro(req, res) && demorado(res, oltregistro.executar(req.body || {}, req.user.user)));
// Restaurar ONUs em massa: cópia diária por OLT/PON, o que dá para restaurar e o recadastro em lotes
api.get("/api/restaurar", (req, res) => res.json(onurestaurar.situacao()));
api.get("/api/restaurar/avisos", (req, res) => res.json(onurestaurar.avisos()));
// Alertas da rede (PON sem clientes online, falta de energia): lista e chaves liga/desliga
api.get("/api/alertas", (req, res) => res.json(alertas.lista()));
api.post("/api/alertas/config", (req, res) => res.json(alertas.configurar(req.body || {})));
api.post("/api/restaurar/copiar", (req, res) => {
  const id = (req.body || {}).olt;
  onurestaurar.copiarTodas(id ? [String(id)] : olts.listar().map((o) => o.id));
  res.json({ ok: true });
});
api.get("/api/restaurar/:olt", async (req, res) => demorado(res, onurestaurar.analise(req.params.olt)));
api.get("/api/restaurar/:olt/copia", (req, res) => res.json(onurestaurar.copiaPon(req.params.olt, new URL(req.url, "http://x").searchParams.get("pon"))));
api.post("/api/restaurar/:olt", async (req, res) => res.json(await onurestaurar.restaurar(req.params.olt, req.body || {}, req.user.user)));
api.post("/api/restaurar/:olt/parar", (req, res) => res.json(onurestaurar.parar(req.params.olt)));
api.get("/api/onus", async (req, res) => {
  const p = new URL(req.url, "http://x").searchParams;
  res.json(oltcoleta.listarOnus({ q: p.get("q"), olt: p.get("olt"), pon: p.get("pon"), estado: p.get("estado"),
    sinal: p.get("sinal"), ordem: p.get("ordem"), pagina: p.get("pagina") }, onunomes.clienteDe));
});
api.get("/api/olts", async (req, res) =>res.json({ olts: olts.listar(), tipos: olts.TIPOS, coleta: oltcoleta.resumo(),
  intervalos: olts.INTERVALOS, rxTelnetTipos: Object.keys(olts.RX_TELNET) }));

api.post("/api/olts", async (req, res) => {
  const r = olts.salvar(req.body || {}, req.user.user);
  console.log(new Date().toISOString(), `OLT ${r.descricao} (${r.ip}) salva por ${req.user.user}`);
  res.json(r);
});

// Liga/desliga a consulta de uma OLT (botão da lista)
api.post("/api/olts/:id/ativo", async (req, res) => {
  const r = olts.ativar(req.params.id, !!(req.body || {}).ativo, req.user.user);
  console.log(new Date().toISOString(), `OLT ${r.descricao} (${r.ip}): consulta ${r.ativo ? "ligada" : "desligada"} por ${req.user.user}`);
  res.json(r);
});

api.delete("/api/olts/:id", async (req, res) => {
  olts.remover(req.params.id);
  oltcoleta.limparOrfaos(); // ONUs, quedas e séries da OLT apagada
  oltperfis.limparOrfaos(); // perfis importados da OLT apagada
  models.remove(fotoOlt(req.params.id));
  console.log(new Date().toISOString(), `OLT ${req.params.id} removida por ${req.user.user}`);
  res.json({ ok: true });
});

api.post("/api/olts/:id/testar", async (req, res) => res.json(await olts.testar(req.params.id)));

// Leitura (só comandos show/display/info) e SNMP walk, para levantar o formato de cada fabricante
api.post("/api/olts/:id/ler", async (req, res) => {
  const r = await olts.lerComandos(req.params.id, (req.body || {}).comandos);
  console.log(new Date().toISOString(), `OLT ${req.params.id}: leitura de ${(req.body.comandos || []).length} comando(s) por ${req.user.user}`);
  res.json(r);
});
api.post("/api/olts/:id/snmpwalk", async (req, res) => res.json(await olts.snmpWalk(req.params.id, (req.body || {}).oid, (req.body || {}).max)));

// Uso de CPU (gráfico da aba Detalhes) e foto: a da própria OLT ou, sem ela, a do modelo
api.get("/api/olts/:id/cpu", async (req, res) => res.json(oltcpu.serie(req.params.id, new URL(req.url, "http://x").searchParams.get("horas"))));
const fotoOlt = (id) => `olt-${id}`, fotoTipoOlt = (tipo) => `olt-tipo-${tipo}`;
const fotoDaOlt = (o) => {
  const propria = models.imageUrl(fotoOlt(o.id));
  return { url: propria || models.imageUrl(fotoTipoOlt(o.tipo)), propria: !!propria };
};
const acharOlt = (id) => {
  const o = olts.listar().find((x) => x.id === id);
  if (!o) throw Object.assign(new Error("OLT não encontrada."), { status: 404 });
  return o;
};
api.get("/api/olts/:id/foto", async (req, res) => res.json(fotoDaOlt(acharOlt(req.params.id))));
api.post("/api/olts/:id/foto", async (req, res) => {
  const o = acharOlt(req.params.id), { dataUrl, modelo } = req.body || {};
  models.setFile(modelo ? fotoTipoOlt(o.tipo) : fotoOlt(o.id), dataUrl);
  if (modelo) models.remove(fotoOlt(o.id)); // senão a foto antiga desta OLT esconderia a do modelo
  console.log(new Date().toISOString(), `foto da OLT ${o.descricao}${modelo ? ` (modelo ${o.tipoNome})` : ""} alterada por ${req.user.user}`);
  res.json(fotoDaOlt(o));
});
api.delete("/api/olts/:id/foto", async (req, res) => {
  const o = acharOlt(req.params.id), { propria } = fotoDaOlt(o);
  models.remove(propria ? fotoOlt(o.id) : fotoTipoOlt(o.tipo));
  console.log(new Date().toISOString(), `foto da OLT ${o.descricao}${propria ? "" : ` (modelo ${o.tipoNome})`} removida por ${req.user.user}`);
  res.json(fotoDaOlt(o));
});
// Abas da página da OLT (leitura; ?atualizar=1 lê de novo sem o cache curto)
const forcar = (req) => new URL(req.url, "http://x").searchParams.get("atualizar") === "1";
api.get("/api/olts/:id/slots", async (req, res) => res.json(await oltdetalhe.slots(req.params.id, forcar(req))));
api.get("/api/olts/:id/pons", async (req, res) => res.json(await oltdetalhe.pons(req.params.id, forcar(req))));
api.get("/api/olts/:id/uplinks", async (req, res) => res.json(await oltdetalhe.uplinks(req.params.id, forcar(req))));
api.get("/api/olts/:id/vlans", async (req, res) => res.json(await oltdetalhe.vlans(req.params.id, forcar(req))));
// Ações que mudam a OLT (só Huawei por enquanto; comandos montados no servidor, registrados no log)
api.post("/api/olts/:id/vlans", async (req, res) => res.json(await oltdetalhe.criarVlan(req.params.id, req.body || {}, req.user.user)));
// Perfis da OLT importados (Huawei, V-SOL, ZTE C610): guardados no portal para o Autorizar/Mover
api.get("/api/olts/:id/perfis", async (req, res) => res.json(oltperfis.listar(req.params.id)));
api.post("/api/olts/:id/perfis/importar", async (req, res) => res.json(await oltperfis.importar(req.params.id, req.user.user)));
api.delete("/api/olts/:id/perfis", async (req, res) => res.json(oltperfis.apagar(req.params.id, req.user.user)));
api.post("/api/olts/:id/slots/:slot/reiniciar", async (req, res) => res.json(await oltdetalhe.reiniciarPlaca(req.params.id, req.params.slot, req.user.user)));

// ---------- Backups (API de backup no servidor GenieACS) ----------
api.get("/api/backups", async (req, res) => {
  const local = backuplocal.listar();
  if (!backup.configured()) return res.json({ configurado: false, backups: [], local });
  // ACS fora do ar não pode esconder as cópias locais
  const r = await backup.agent("GET", "/backups").catch((e) => ({ backups: [], erroAgente: e.message }));
  res.json({ configurado: true, ...r, local });
});

// Cópias guardadas no próprio portal (só admin: têm senhas)
const logLocal = (req, txt) => console.log(new Date().toISOString(), `backup local ${txt} por ${req.user.user}`);
api.post("/api/backups/locais", async (req, res) => {
  const r = await backuplocal.criar(req.user.user);
  logLocal(req, `criado ${r.nome}`);
  res.json(r);
});
api.post("/api/backups/locais/envio", async (req, res) => {
  const q = new URL(req.url, "http://localhost").searchParams;
  res.json(await backuplocal.receberPedaco(req, q.get("id"), q.get("inicio")));
});
api.post("/api/backups/locais/envio/concluir", async (req, res) => {
  const r = await backuplocal.concluirEnvio(req.body.id, req.body.senha, req.user.user);
  logLocal(req, `enviado ${r.nome}`);
  res.json(r);
});
api.post("/api/backups/locais/:nome/baixar", async (req, res) => {
  const buf = await backuplocal.baixar(req.params.nome, req.body.senha);
  logLocal(req, `baixado ${req.params.nome}`);
  res.set({ "Content-Type": "application/octet-stream", "Content-Length": buf.length, "Cache-Control": "no-store",
    "Content-Disposition": `attachment; filename="${req.params.nome.replace(/\.json\.gz$/, ".gtbackup")}"` });
  res.end(buf);
});
api.post("/api/backups/locais/:nome/restaurar", async (req, res) => {
  const b = req.body;
  if (String(b.confirmacao || "").trim().toUpperCase() !== "RESTAURAR") return res.status(400).json({ error: "Digite RESTAURAR para confirmar." });
  const r = await backuplocal.restaurar(req.params.nome, String(b.escopo || ""), !!b.incluirUsuarios, req.user.user);
  logLocal(req, `restaurado (${r.escopo}) ${req.params.nome}`);
  res.json(r);
  // Reinicia o portal para recarregar tudo (systemd sobe de novo em 5 s)
  if (r.escopo === "portal") setTimeout(() => process.exit(0), 1000);
});
api.delete("/api/backups/locais/:nome", async (req, res) => {
  await backuplocal.apagar(req.params.nome);
  logLocal(req, `apagado ${req.params.nome}`);
  res.json({ ok: true });
});

api.post("/api/backups", async (req, res) => {
  const r = await backup.agent("POST", "/backups", undefined, 30 * 60000);
  console.log(new Date().toISOString(), `backup manual ${r.name} por ${req.user.user}`);
  res.json(r);
});

api.post("/api/backups/restore", async (req, res) => {
  const b = req.body || {};
  const escopo = String(b.escopo || "");
  if (!["config", "aparelho", "tudo", "portal"].includes(escopo)) return res.status(400).json({ error: "Escolha o que restaurar." });
  if (String(b.confirmacao || "").trim().toUpperCase() !== "RESTAURAR") return res.status(400).json({ error: "Digite RESTAURAR para confirmar." });
  const r = await backup.agent("POST", "/restaurar", { name: b.name, escopo, aparelho: b.aparelho }, 30 * 60000);
  console.log(new Date().toISOString(), `restauração ${escopo}${b.aparelho ? " " + b.aparelho : ""} do backup ${b.name} por ${req.user.user}`);
  if (escopo === "portal") {
    const gravados = backup.restorePortal(r.portal, { incluirUsuarios: !!b.incluirUsuarios });
    res.json({ escopo, gravados, reiniciando: true });
    // Reinicia o portal para recarregar tudo (systemd sobe de novo em 5 s)
    setTimeout(() => process.exit(0), 1000);
    return;
  }
  devices.invalidate();
  res.json({ escopo, aparelho: r.aparelho, antes: r.antes, manifest: r.manifest });
});

// ---------- Configuração (somente leitura) ----------
for (const c of ["provisions", "presets", "virtual_parameters"]) {
  api.get(`/api/${c}`, async (req, res) => res.json(await nbi.list(c)));
}

// ---------- Servidor ----------
const server = http.createServer(async (req, res) => {
  decorate(req, res);
  res.set({ "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin" });
  const { pathname } = new URL(req.url, "http://localhost");
  // O editor de KMZ abre num iframe do próprio portal (e só dele)
  if (pathname.startsWith("/ftth/")) res.setHeader("X-Frame-Options", "SAMEORIGIN");

  try {
    // Upload do teste de velocidade: quem envia é o roteador, autorizado pelo token da URL
    // O TP-Link acrescenta o número da conexão ao fim da URL (token + "0", "1", "2")
    const up = pathname.match(/^\/speedtest\/upload\/([a-f0-9]{32})\d{0,2}$/);
    if (up) return speedtest.handleUpload(req, res, up[1]);

    // Cópia do Wi-Fi para a extensão "wifibackup" do GenieACS (só o IP do ACS, sem login)
    const wb = pathname.match(/^\/internal\/wifi\/([A-Za-z0-9_.%-]{1,64})$/);
    if (wb) {
      const ip = String(req.ip || "").replace(/^::ffff:/, "");
      if (req.method !== "GET" || !WIFI_BACKUP_ALLOW.includes(ip)) return res.status(403).json({ error: "Proibido" });
      const e = wifibackup.get(decodeURIComponent(wb[1]));
      if (!e) return res.status(404).json({ error: "Sem cópia" });
      return res.json({ source: "portal", wifi: e.wifi, at: e.at });
    }

    // VLAN de serviço da ONU do aparelho para a provision wan_servico (extensão "wifibackup", só o IP do ACS)
    const wv = pathname.match(/^\/internal\/onu\/([A-Za-z0-9_.%-]{1,128})$/);
    if (wv) {
      const ip = String(req.ip || "").replace(/^::ffff:/, "");
      if (req.method !== "GET" || !WIFI_BACKUP_ALLOW.includes(ip)) return res.status(403).json({ error: "Proibido" });
      // A provision manda serial e MAC; sem eles (provision antiga) busca só esses campos na NBI (o documento inteiro é lento)
      const q = new URL(req.url, "http://localhost").searchParams;
      let ap = { serial: String(q.get("serial") || "").slice(0, 64), mac: String(q.get("mac") || "").slice(0, 32) };
      if (!ap.serial && !ap.mac) {
        let docs;
        try { docs = await nbi.devices({ _id: decodeURIComponent(wv[1]) }, "_id,_deviceId,VirtualParameters.MAC"); } catch { docs = []; }
        if (!docs || !docs[0]) return res.status(404).json({ error: "Aparelho não encontrado" });
        ap = devices.normalize(docs[0]);
      }
      const v = wanservico.vlanDaOnu(oltcoleta.acharOnu(ap));
      if (!v) return res.status(404).json({ error: "ONU do aparelho não encontrada nas OLTs" });
      return res.json(v);
    }

    // PPPoE para a provision wan_pppoe (extensão "wifibackup", só o IP do ACS): VLAN e, se o técnico guardou, login/senha
    const wp = pathname.match(/^\/internal\/pppoe\/([A-Za-z0-9_.%-]{1,128})$/);
    if (wp) {
      const ip = String(req.ip || "").replace(/^::ffff:/, "");
      if (req.method !== "GET" || !WIFI_BACKUP_ALLOW.includes(ip)) return res.status(403).json({ error: "Proibido" });
      const q = new URL(req.url, "http://localhost").searchParams;
      const ap = { serial: String(q.get("serial") || "").slice(0, 64), mac: String(q.get("mac") || "").slice(0, 32) };
      return res.json(pppoe.paraAcs(decodeURIComponent(wp[1]), ap));
    }

    // Dados do portal para o backup diário do GenieACS (só o IP do ACS e com o token)
    if (pathname === "/internal/backup/portal-data") {
      const ip = String(req.ip || "").replace(/^::ffff:/, "");
      if (req.method !== "GET" || !WIFI_BACKUP_ALLOW.includes(ip) || !backup.tokenOk(req.headers["x-backup-token"])) {
        return res.status(403).json({ error: "Proibido" });
      }
      return res.json(backup.portalBundle());
    }

    // ACS em servidor separado manda o estado da atualização dele (só o IP do ACS, sem login)
    if (pathname === "/internal/atualizacao/acs") {
      const ip = String(req.ip || "").replace(/^::ffff:/, "");
      if (req.method !== "POST" || !WIFI_BACKUP_ALLOW.includes(ip)) return res.status(403).json({ error: "Proibido" });
      return res.json(atualizacao.receberAcs(await readJson(req, 64 * 1024), ip));
    }

    if (!pathname.startsWith("/api/")) {
      if (req.method !== "GET" && req.method !== "HEAD") return res.status(405).end();
      if (pathname === "/vendor/chart.umd.js") return sendFile(res, CHART_JS, 86400);
      if (pathname === "/favicon.ico") return sendFile(res, path.join(PUBLIC, "favicon.svg"), 86400);
      // Nome do provedor e logo: sem login (aparecem na tela de entrar e na aba)
      if (pathname === "/marca.json") { res.setHeader("Cache-Control", "no-cache"); return res.json(marca.publico()); }
      if (pathname === "/marca/logo") {
        const f = marca.logoPath();
        if (!f) return res.status(404).end();
        res.setHeader("X-Content-Type-Options", "nosniff");
        return sendFile(res, f, 86400);
      }
      return serveStatic(PUBLIC, pathname, res);
    }

    // API de consulta: entra com token, não com a sessão do portal
    if (/^\/api\/v0(\/|$)/.test(pathname)) return await apiconsulta.atender(req, res, new URL(req.url, "http://localhost"));

    // Upload de foto precisa de corpo maior que o padrão de 100 KB
    req.body = await readJson(req, /^\/api\/(models\/[^/]+\/image|marca\/logo|olts\/[^/]+\/foto)$/.test(pathname) ? 3 * 1024 * 1024 : undefined);
    // Saúde (sem login): o atualizador confere que o portal subiu e em qual versão
    if (req.method === "GET" && pathname === "/api/saude") return res.json({ ok: true, versao: env.VERSAO, verificacao: env.VERIFICAR });
    if (req.method === "POST" && pathname === "/api/login") return auth.login(req, res);
    if (req.method === "POST" && pathname === "/api/logout") return auth.logout(req, res);

    let authed = false;
    auth.requireAuth(req, res, () => (authed = true));
    if (!authed) return;
    if (!auth.permitido(req.user.perfil, req.method, pathname)) {
      return res.status(403).json({ error: "Seu usuário é do perfil Suporte e não tem permissão para isso. Peça a um administrador." });
    }

    const route = api.match(req.method, pathname);
    if (!route) return res.status(404).json({ error: "Rota não encontrada" });
    req.params = route.params;
    for (const handler of route.handlers) await handler(req, res);
  } catch (e) {
    console.error(new Date().toISOString(), req.method, req.url, e.message);
    if (!res.headersSent) res.status(e.status && e.status < 500 ? e.status : 502).json({ error: e.message });
  }
});

server.listen(env.PORT, env.HOST, () => {
  console.log(`Portal Globaltech em http://${env.HOST}:${env.PORT} (NBI ${env.NBI_URL})`);
});
