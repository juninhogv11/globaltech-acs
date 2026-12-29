"use strict";

// ---------- Utilitários ----------
const $ = (s, r = document) => r.querySelector(s);
const view = $("#view");
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const enc = encodeURIComponent;
let charts = [];
let pageTimer = null;

// Comandos (POST/DELETE) mostram o quadro "carregando" no centro da tela.
// opts.loading: texto do quadro; false = não mostrar (ex.: sair, tarefas em segundo plano)
async function api(path, opts = {}) {
  const busy = opts.method && opts.method !== "GET" && opts.loading !== false;
  if (busy) showLoading(opts.loading || "Enviando comando ao equipamento…");
  try {
    const res = await fetch("/api" + path, {
      method: opts.method || "GET",
      headers: { "X-Requested-With": "portal", ...(opts.body ? { "Content-Type": "application/json" } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    if (res.status === 401) {
      location.href = "/login.html";
      throw new Error("Sessão expirada");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.erroTardio) throw new Error(data.erroTardio || data.error || res.statusText);
    return data;
  } finally {
    if (busy) hideLoading();
  }
}

// ---------- Quadro central: carregando / resultado ----------
let loadingCount = 0;
let loadingTimer = null;

function showLoading(msg) {
  loadingCount++;
  $("#overlay-msg").textContent = msg;
  $("#overlay-icon").className = "ov-spinner";
  clearTimeout(loadingTimer);
  const o = $("#overlay");
  o.hidden = false;
  o.classList.add("show");
}

function hideLoading() {
  loadingCount = Math.max(0, loadingCount - 1);
  if (loadingCount === 0 && $("#overlay-icon").className === "ov-spinner") closeOverlay();
}

function closeOverlay() {
  const o = $("#overlay");
  o.classList.remove("show");
  clearTimeout(loadingTimer);
  loadingTimer = setTimeout(() => (o.hidden = true), 200);
}

// Resultado no centro da tela, com ícone animado; some sozinho (clique fecha antes)
function toast(msg, isErr = false) {
  clearTimeout(loadingTimer);
  const o = $("#overlay");
  $("#overlay-msg").textContent = msg;
  $("#overlay-icon").className = isErr ? "ov-err" : "ov-ok";
  o.hidden = false;
  o.classList.add("show");
  loadingTimer = setTimeout(closeOverlay, isErr ? 4500 : 2500);
}

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString("pt-BR") : "—");

function timeAgo(iso) {
  if (!iso) return "nunca";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `há ${s}s`;
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  if (s < 86400) return `há ${Math.round(s / 3600)} h`;
  return `há ${Math.round(s / 86400)} dias`;
}

const SIGNAL_LABEL = { good: "Bom", warn: "Atenção", bad: "Crítico", none: "Sem leitura" };
const COLORS = { good: "#14a05a", warn: "#e8890c", bad: "#e03a3a", none: "#9aa3b2" };
const PALETTE = ["#2b6bff", "#12a35b", "#f59e0b", "#ef4444", "#8b5cf6", "#06b6d4", "#ec4899", "#64748b"];

const statusBadge = (d) =>
  d.online ? `<span class="badge good"><span class="dot"></span>Online</span>` : `<span class="badge bad"><span class="dot"></span>Offline</span>`;

// Nome do sistema de gestão de clientes (SGP, Hubsoft...), vem de /api/me. As tags continuam SGP_*/ERRO_SGP.
let SISTEMA = "SGP";
let PERFIL = "admin", USUARIO = "";
const CONFIG_SUB = ["usuarios", "personalizacao", "ia", "api", "conferir"];

// Situação do provisionamento IPoE (tags Provisioned / ERRO_SGP)
const PROV_ICONS = {
  ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/></svg>',
  err: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><path d="M12 7v6M12 17h.01"/></svg>',
  wait: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><path d="M12 7v5l3 2"/></svg>',
};
const STATUS_TAGS = ["Provisioned", "ERRO_SGP"];
// Tags que o portal mostra de outra forma (ícone de provisionamento, código do cliente)
const isHiddenTag = (t) => STATUS_TAGS.includes(t) || /^SGP_(CLIENTE|CONTRATO)_/.test(t);
function provState(d) {
  if (d.tags.includes("Provisioned")) return ["ok", "Provisionado"];
  if (d.tags.includes("ERRO_SGP")) return ["err", `Erro no ${SISTEMA}`];
  return ["wait", "Aguardando"];
}
const provIcon = (d) => { const [k, label] = provState(d); return `<span class="prov ${k}" title="${label}">${PROV_ICONS[k]}</span>`; };
const provBadge = (d) => { const [k, label] = provState(d); return `<span class="prov-badge ${k}">${PROV_ICONS[k]}${label}</span>`; };

const signalBadge = (d) =>
  d.rx === null ? `<span class="muted">—</span>` : `<span class="badge ${d.signal}">${d.rx.toFixed(1)} dBm</span>`;

const tagList = (tags, removable = false) =>
  tags.map((t) => `<span class="tag ${t === "ERRO_SGP" ? "err" : ""}">${esc(t)}${removable ? `<button data-untag="${esc(t)}" title="Remover tag">×</button>` : ""}</span>`).join("");


const ICONS = {
  devices: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
  online: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M2 9a15 15 0 0 1 20 0M12 20h.01"/></svg>',
  offline: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>',
  faults: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/></svg>',
};

// ---------- Páginas ----------
async function pageDashboard() {
  const s = await api("/summary");
  $("#updated").textContent = "Atualizado " + new Date(s.updatedAt).toLocaleTimeString("pt-BR");
  // Versão nova publicada: faixa no topo (preenchida quando a consulta voltar)
  versaoNova().then((v) => {
    const el = $("#aviso-versao");
    if (el && v) el.innerHTML = `<div class="aviso-versao"><span class="nav-novo" style="margin:0"></span>
      <span>Versão nova disponível: <b>${esc(v.versao)}</b>${v.titulo ? ` — ${esc(v.titulo)}` : ""}${v.auto && v.auto.ativo ? ` <span class="muted">(instala sozinha às ${String(v.auto.hora).padStart(2, "0")}h)</span>` : ""}</span>
      <a class="btn sm" href="#/atualizacoes">Ver novidades</a></div>`;
  });
  view.innerHTML = `
    <div class="page-head"><h1>Monitoramento da rede</h1></div>
    <div id="alertas-painel"></div>
    <div id="aviso-perda"></div>
    <div id="aviso-versao"></div>
    <div class="stats">
      <a class="stat blue" href="#/devices"><div><small>Total de dispositivos</small><b>${s.total}</b></div>${ICONS.devices}</a>
      <a class="stat green" href="#/devices?f=online"><div><small>Online</small><b>${s.online}</b></div>${ICONS.online}</a>
      <a class="stat orange" href="#/devices?f=offline"><div><small>Offline</small><b>${s.offline}</b></div>${ICONS.offline}</a>
      <a class="stat red" href="#/faults"><div><small>Falhas ativas</small><b>${s.faults}</b></div>${ICONS.faults}</a>
    </div>
    <div id="regionais"></div>
    <div id="olts-painel"></div>
    <div class="card" id="olt-graf-card" style="margin-bottom:20px">
      <div class="card-head"><h2>Clientes nas OLTs (24 h)</h2><span class="muted" id="olt-graf-info"></span></div>
      <div class="chart-box tall"><canvas id="c-olt-totais"></canvas></div>
      <div class="olt-legenda" id="olt-graf-leg"></div>
    </div>
    <div class="grid-3">
      <div class="card"><h2>Novos nas últimas 24 h</h2><div class="big-number">${s.registered.day}</div><span class="muted">dispositivos registrados no ACS</span>
        ${s.registered.day ? `<div><a href="#/devices?f=novos24">ver lista ›</a></div>` : ""}</div>
      <div class="card"><h2>Novos em 7 dias</h2><div class="big-number">${s.registered.week}</div><span class="muted">dispositivos registrados no ACS</span>
        ${s.registered.week ? `<div><a href="#/devices?f=novos7">ver lista ›</a></div>` : ""}</div>
      <div class="card"><h2>Provisionamento</h2><div class="big-number">${s.tags.provisioned}<span class="muted" style="font-size:16px"> / ${s.total}</span></div>
        <a href="#/devices?f=erro_sgp">${s.tags.erroSgp} com ERRO_SGP</a></div>
    </div>
    <div class="grid-2">
      <div class="card">
        <div class="card-head"><h2>Piores sinais</h2><a href="#/devices?f=signal">ver todos</a></div>
        ${s.worstSignal.length ? `<div class="table-wrap"><table><thead><tr><th>Cliente</th><th>Modelo</th><th>RX</th><th>Status</th></tr></thead><tbody>
          ${s.worstSignal.map((d) => `<tr class="click" data-dev="${esc(d.id)}"><td>${d.sgpCliente ? `<b class="client-id">${esc(d.sgpCliente)}</b> ` : ""}${esc(d.ssid || d.serial)}</td><td>${esc(d.model)}</td><td>${signalBadge(d)}</td><td>${statusBadge(d)}</td></tr>`).join("")}
        </tbody></table></div>` : `<div class="empty">Nenhuma ONU com leitura de sinal ainda.</div>`}
      </div>
      <div class="card">
        <div class="card-head"><h2>Falhas recentes</h2><a href="#/faults">ver todas</a></div>
        ${s.recentFaults.length ? `<div class="table-wrap"><table><thead><tr><th>Dispositivo</th><th>Código</th><th>Quando</th></tr></thead><tbody>
          ${s.recentFaults.map((f) => `<tr class="click" data-dev="${esc(f.device)}"><td>${esc(f.deviceName || f.device)}</td><td><span class="badge bad">${esc(f.code)}</span></td><td>${timeAgo(f.timestamp)}</td></tr>`).join("")}
        </tbody></table></div>` : `<div class="empty">Nenhuma falha ativa. 🎉</div>`}
      </div>
    </div>`;

  api("/restaurar/avisos").then((l) => {
    const el = $("#aviso-perda");
    if (el) el.innerHTML = l.map((a) => `<div class="aviso-versao aviso-perda"><span><b>${esc(a.oltNome)}</b>: ${a.onus} ONUs que já eram cadastradas estão pedindo autorização. A OLT pode ter perdido os cadastros.</span>
      <a class="btn sm" href="#/restaurar?olt=${enc(a.olt)}">Restaurar</a></div>`).join("");
  }).catch(() => {});
  alertasNoDashboard();
  loadOltTotais();
  loadRegionais();
  loadOltsPainel();

  pageTimer = setInterval(() => route(true), 60000);
}

// Gráfico "Clientes nas OLTs (24 h)": soma de todas as OLTs a cada coleta (online, sem energia, sem fibra, outros)
const OLT_SERIES = [
  { i: 1, nome: "Online", cor: "#14a05a", fill: true },
  { i: 2, nome: "Sem energia", cor: "#2b6bff", dica: "Power Fail / dying gasp" },
  { i: 3, nome: "Sem fibra", cor: "#e8890c", dica: "LOS" },
  { i: 4, nome: "Outros offline", cor: "#8a93a6", dica: "N/A" },
];
async function loadOltTotais() {
  let r;
  try { r = await api("/olts/totais?horas=24"); } catch { return; }
  const canvas = $("#c-olt-totais");
  if (!canvas) return;
  if (!r.pts.length) {
    $("#olt-graf-card .chart-box").outerHTML = `<div class="empty">O gráfico começa a ser preenchido na próxima leitura das OLTs (a cada 10 min).</div>`;
    return;
  }
  const ult = r.pts[r.pts.length - 1];
  $("#olt-graf-info").textContent = `${ult[5]} OLT(s) · ${ult[1] + ult[2] + ult[3] + ult[4]} ONUs · ${timeAgo(ult[0])}`;
  $("#olt-graf-leg").innerHTML = OLT_SERIES.map((x) => `<span title="${x.dica || ""}"><i style="background:${x.cor}"></i>${x.nome} <b>${ult[x.i]}</b></span>`).join("");
  const hora = (iso) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const ctx = canvas.getContext("2d");
  const grad = ctx.createLinearGradient(0, 0, 0, canvas.parentNode.clientHeight || 300);
  grad.addColorStop(0, "rgba(20,160,90,.35)");
  grad.addColorStop(1, "rgba(20,160,90,.02)");
  charts.push(new Chart(canvas, {
    type: "line",
    data: {
      labels: r.pts.map((p) => hora(p[0])),
      datasets: OLT_SERIES.map((x) => ({
        label: x.nome, data: r.pts.map((p) => p[x.i]), borderColor: x.cor, backgroundColor: x.fill ? grad : x.cor,
        fill: !!x.fill, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: 0.25,
      })),
    },
    options: {
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { title: (it) => { const p = r.pts[it[0].dataIndex]; return new Date(p[0]).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) + ` · ${p[5]} OLT(s)`; } } },
      },
      scales: {
        x: { grid: { display: false }, ticks: { maxTicksLimit: 9, maxRotation: 0 } },
        y: { beginAtZero: true, grid: { color: "rgba(120,130,150,.15)" }, ticks: { precision: 0 } },
      },
    },
  }));
}

// Quadro "OLTs" do dashboard: estado de cada OLT pela última coleta (ONUs online/offline, tempo ligada)
const OLT_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><path d="M7 7h.01M7 17h.01M11 7h6M11 17h6"/></svg>';
function fmtLigada(seg) {
  const d = Math.floor(seg / 86400), h = Math.floor((seg % 86400) / 3600), m = Math.floor((seg % 3600) / 60);
  const hm = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  return d ? `${d} ${d === 1 ? "dia" : "dias"}, ${hm}` : hm;
}
async function loadOltsPainel() {
  let r;
  try { r = await api("/olts"); } catch { return; }
  const box = $("#olts-painel");
  // OLTs com a consulta desligada ficam fora do painel (só contam no título)
  const desligadas = r.olts.filter((o) => o.ativo === false).length;
  r.olts = r.olts.filter((o) => o.ativo !== false);
  if (!box || !r.olts.length) return;
  const coleta = r.coleta || {};
  const agora = Date.now();
  const linhas = r.olts.map((o) => {
    const c = (coleta.coletas || {})[o.id];
    // Sem resposta: última coleta com erro ou parada há mais de 3 intervalos (o da OLT; Nokia por Telnet: 30 min)
    const intervalo = Math.max(o.intervaloMin || coleta.intervaloMin || 10, (c && c.via === "telnet" && (coleta.intervaloTipo || {})[o.tipo]) || 0);
    const atrasada = c && agora - Date.parse(c.em) > 3 * intervalo * 60000;
    const ok = !!(c && c.ok && !atrasada);
    const off = ok ? c.onus - c.online : 0;
    const pct = ok && c.onus ? off / c.onus : 0;
    const nivel = !ok ? "bad" : pct >= 0.25 ? "bad" : pct >= 0.1 ? "warn" : "good";
    const st = (coleta.status || {})[o.id] || {};
    const tempNivel = ok && st.temp != null ? st.nivel || "ok" : null;
    return { o, c, st, ok, off, nivel, tempNivel, nome: o.descricao };
  }).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR", { numeric: true }));
  const online = linhas.filter((x) => x.ok).length;
  const nWarn = linhas.filter((x) => x.nivel === "warn" || x.tempNivel === "warn").length;
  const nBad = linhas.filter((x) => x.nivel === "bad" || x.tempNivel === "bad").length;
  const totOnus = linhas.reduce((t, x) => t + (x.ok ? x.c.onus : 0), 0);
  const totOn = linhas.reduce((t, x) => t + (x.ok ? x.c.online : 0), 0);
  const detalhe = (x) => {
    if (!x.c) return `<span class="muted">ainda não lida</span>`;
    if (!x.ok) return `<span class="olt-err">${x.c.ok ? `sem leitura ${timeAgo(x.c.em)}` : esc(x.c.erro || "erro na leitura")}</span>`;
    // Tempo ligada: a leitura mais recente (SNMP na coleta ou leitura de status), somando o tempo desde então
    const fontes = [[x.c.ligadoSeg, x.c.em], [x.st.ligadoSeg, x.st.em]].filter(([v, em]) => v != null && em).sort((a, b) => b[1].localeCompare(a[1]));
    const lig = fontes.length ? fmtLigada(fontes[0][0] + Math.max(0, (agora - Date.parse(fontes[0][1])) / 1000)) : null;
    const pts = (x.st.pontos || []).map((p) => `${p.nome}: ${p.temp}°C`).join(" · ");
    const temp = x.st.temp != null ? `<span class="olt-temp ${x.tempNivel}" title="Temperatura lida ${timeAgo(x.st.em)}${pts ? " — " + esc(pts) : ""}${x.st.erro ? " (última tentativa falhou: " + esc(x.st.erro) + ")" : ""}">${Math.round(x.st.temp)}°C</span>` : "";
    return `<span class="olt-onus"><b>${x.c.online}</b>/${x.c.onus} ONUs</span>
      ${x.off ? `<span class="olt-off ${x.nivel}" title="${x.c.energia} sem energia · ${x.c.fibra} sem fibra · ${x.off - x.c.energia - x.c.fibra} outros">${x.off} off</span>` : ""}
      ${lig ? `<i class="olt-up" title="Tempo ligada">${lig}</i>` : ""}${lig && temp ? '<span class="olt-sep">,</span>' : ""}${temp}`;
  };
  box.innerHTML = `<div class="card olt-card" style="margin-bottom:20px">
    <div class="card-head"><h2>OLTs <span class="olt-cnt ${online < linhas.length ? "bad" : ""}">${online}/${linhas.length} online</span>
      ${nWarn ? `<span class="badge warn" title="OLTs com 10% ou mais das ONUs offline ou temperatura perto do limite">${ICONS.faults}${nWarn}</span>` : ""}
      ${nBad ? `<span class="badge bad" title="OLT sem resposta, com 25% ou mais das ONUs offline ou temperatura no limite de alarme">${ICONS.faults}${nBad}</span>` : ""}</h2>
      <span class="muted">${totOn}/${totOnus} ONUs online${desligadas ? ` · ${desligadas} com consulta desligada` : ""} · <a href="#/olts">gerenciar ›</a></span></div>
    <div class="olt-list">${linhas.map((x) => `<a class="olt-row ${x.nivel === "bad" || x.tempNivel === "bad" ? "bad" : x.nivel === "warn" || x.tempNivel === "warn" ? "warn" : "good"}" href="#/olts" title="${esc(x.o.tipoNome)} · ${esc(x.o.ip)}${x.c ? ` · lida ${timeAgo(x.c.em)}` : ""}">
      <span class="olt-ico">${OLT_ICON}</span><span class="olt-nome">${esc(x.nome)}</span><span class="olt-det">${detalhe(x)}</span></a>`).join("")}</div>
  </div>`;
}

// Quedas das últimas 24 h: só a contagem; a lista abre quando o usuário pede (o estado aberto sobrevive à atualização da página)
let quedasAbertas = false;
async function loadRegionais() {
  let r;
  try { r = await api("/eventos/recentes?horas=24"); } catch { return; }
  const box = $("#regionais");
  if (!box || r.indisponivel) return;
  const ev = r.eventos || [];
  const aparelhos = new Set(ev.map((e) => e.id)).size;
  const n = (f) => new Set(ev.filter(f).map((e) => e.id)).size;
  const religou = n((e) => e.tipo === "religou"), fibra = n((e) => e.tipo === "rede");
  const energiaOlt = n((e) => e.causaOlt === "energia"), losOlt = n((e) => e.causaOlt === "fibra");
  const regionais = r.regionais || [];
  box.innerHTML = `<div class="card" style="margin-bottom:16px">
    <div class="card-head"><h2>Quedas nas últimas 24 h</h2>
      ${ev.length ? `<button class="btn sm" id="quedas-toggle">${quedasAbertas ? "Esconder lista" : "Ver lista"}</button>` : ""}</div>
    <div class="quedas-resumo">
      <div><span class="big-number" style="font-size:34px">${aparelhos}</span> <span class="muted">aparelho(s) caíram${ev.length > aparelhos ? ` · ${ev.length} quedas` : ""}</span></div>
      ${ev.length ? `<div class="quedas-tags">
        <span class="ev-tag diag-atencao">${religou} desligaram e religaram</span>
        <span class="ev-tag diag-info">${fibra} só perderam a fibra/OLT</span>
        ${energiaOlt ? `<span class="ev-tag diag-atencao">${energiaOlt} falta de energia confirmada pela OLT</span>` : ""}
        ${losOlt ? `<span class="ev-tag diag-problema">${losOlt} perda de fibra confirmada pela OLT</span>` : ""}
      </div>` : `<div class="muted">Nenhuma queda (sem pedido do ACS) nas últimas 24 horas.</div>`}
      ${regionais.map((g) => `<div style="margin-top:6px"><span class="badge warn">Queda regional</span> ${esc(fmtDate(g.inicio))}: ${g.aparelhos} aparelhos ao mesmo tempo
        <span class="muted">(${g.religaram} religaram${g.religaram ? " — provável falta de energia na região" : ""}; ${g.soRede} só fibra/OLT)</span></div>`).join("")}
    </div>
    <div id="quedas-lista" ${quedasAbertas ? "" : "hidden"}>${ev.length ? `<div class="table-wrap" style="margin-top:10px"><table>
      <thead><tr><th>Quando</th><th>Aparelho</th><th>O que aconteceu</th><th>OLT</th><th>Sem contato</th></tr></thead>
      <tbody>${ev.map((e) => `<tr class="click" data-dev="${esc(e.id)}">
        <td>${esc(fmtDate(e.ts))}<div class="muted" style="font-size:12px">${timeAgo(e.ts)}</div></td>
        <td>${e.cliente ? `<b class="client-id">${esc(e.cliente)}</b> ` : ""}${esc(e.nome)}<div class="muted" style="font-size:12px">${esc(e.modelo || "")}</div></td>
        <td><span class="ev-tag ${e.tipo === "religou" ? "diag-atencao" : "diag-info"}">${e.tipo === "religou" ? "Desligou e religou" : "Fibra/OLT caiu e voltou"}</span></td>
        <td>${e.causaOlt ? `<span class="ev-tag ${e.causaOlt === "energia" ? "diag-atencao" : e.causaOlt === "fibra" ? "diag-problema" : "diag-info"}">${e.causaOlt === "energia" ? "falta de energia" : e.causaOlt === "fibra" ? "perda de fibra" : esc(e.motivoOlt || "outro")}</span>` : `<span class="muted">—</span>`}</td>
        <td>${e.semContatoMin != null ? durMin(e.semContatoMin) : "—"}</td></tr>`).join("")}</tbody></table></div>` : ""}</div></div>`;
  const tg = $("#quedas-toggle");
  if (tg) tg.addEventListener("click", () => {
    quedasAbertas = !quedasAbertas;
    $("#quedas-lista").hidden = !quedasAbertas;
    tg.textContent = quedasAbertas ? "Esconder lista" : "Ver lista";
  });
}

const FILTERS = {
  all: ["Todos", () => true],
  online: ["Online", (d) => d.online],
  offline: ["Offline", (d) => !d.online],
  erro_sgp: ["Com ERRO_SGP", (d) => d.tags.includes("ERRO_SGP")],
  noprov: ["Não provisionados", (d) => !d.tags.includes("Provisioned")],
  signal: ["Sinal crítico/atenção", (d) => d.signal === "bad" || d.signal === "warn"],
  novos24: ["Novos nas últimas 24 h", (d) => registradoHa(d, 86400000)],
  novos7: ["Novos em 7 dias", (d) => registradoHa(d, 7 * 86400000)],
};
// Registrado no ACS há menos de `ms` (mesmo critério dos números do Dashboard)
function registradoHa(d, ms) {
  return !!d.registered && Date.now() - new Date(d.registered).getTime() < ms;
}

async function pageDevices(params) {
  const list = await api("/devices");
  const state = { q: params.get("q") || "", f: FILTERS[params.get("f")] ? params.get("f") : "all", page: 0, size: 25, sort: "lastInform", dir: -1 };
  if (state.f.startsWith("novos")) state.sort = "registered"; // mais novos primeiro

  view.innerHTML = `
    <div class="page-head"><h1>Dispositivos</h1><span class="muted">${list.length} no total</span></div>
    <div class="card">
      <div class="toolbar">
        <input type="search" id="q" placeholder="Buscar por código do cliente, SSID, serial, MAC, IP, modelo ou tag…" value="${esc(state.q)}">
        <select id="f">${Object.entries(FILTERS).map(([k, [label]]) => `<option value="${k}" ${k === state.f ? "selected" : ""}>${label}</option>`).join("")}</select>
      </div>
      <div class="table-wrap"><table>
        <thead><tr>
          <th data-sort="sgpCliente">Cód. cliente</th><th data-sort="ssid">Rede (SSID)</th><th data-sort="serial">Serial</th><th data-sort="model">Modelo</th>
          <th data-sort="mac">MAC</th><th data-sort="wanIp">IP WAN</th><th data-sort="rx">Sinal RX</th>
          <th data-sort="lastInform">Último inform</th><th data-sort="online">Status</th><th data-sort="prov" title="Provisionamento">Prov.</th><th>Tags</th>
        </tr></thead>
        <tbody id="rows"></tbody>
      </table></div>
      <div class="pager"><span id="count"></span><span><button class="btn sm" id="prev">‹ Anterior</button> <button class="btn sm" id="next">Próxima ›</button></span></div>
    </div>`;

  function filtered() {
    const q = state.q.toLowerCase();
    const out = list.filter(FILTERS[state.f][1]).filter((d) => !q ||
      [d.sgpCliente, d.sgpContrato, d.ssid, d.serial, d.mac, d.wanIp, d.lanIp, d.model, d.id, ...d.tags].some((v) => String(v || "").toLowerCase().includes(q)));
    out.sort((a, b) => {
      const blank = state.sort === "rx" ? -999 : "";
      const key = (o) => (state.sort === "prov" ? provState(o)[0] : o[state.sort]);
      const x = key(a) ?? blank, y = key(b) ?? blank;
      return (x > y ? 1 : x < y ? -1 : 0) * state.dir;
    });
    return out;
  }

  function render() {
    const rows = filtered();
    const pages = Math.max(1, Math.ceil(rows.length / state.size));
    state.page = Math.min(state.page, pages - 1);
    const slice = rows.slice(state.page * state.size, (state.page + 1) * state.size);
    $("#rows").innerHTML = slice.length ? slice.map((d) => `
      <tr class="click" data-dev="${esc(d.id)}">
        <td>${d.sgpCliente ? `<b class="client-id">${esc(d.sgpCliente)}</b>` : `<span class="muted">—</span>`}</td>
        <td><b>${esc(d.ssid || "—")}</b></td><td>${esc(d.serial)}</td><td>${esc(d.model)}</td>
        <td><code>${esc(d.mac)}</code></td><td>${esc(d.wanIp || "—")}</td><td>${signalBadge(d)}</td>
        <td title="${esc(fmtDate(d.lastInform))}">${timeAgo(d.lastInform)}${state.f.startsWith("novos") && d.registered
          ? `<div class="muted" style="font-size:12px" title="${esc(fmtDate(d.registered))}">registrado ${timeAgo(d.registered)}</div>` : ""}</td><td>${statusBadge(d)}</td>
        <td style="text-align:center">${provIcon(d)}</td>
        ${(() => { const t = d.tags.filter((x) => !isHiddenTag(x)); return `<td class="tags-cell" title="${esc(t.join(", "))}">${tagList(t.slice(0, 2))}${t.length > 2 ? `<span class="tag more">+${t.length - 2}</span>` : ""}</td>`; })()}
      </tr>`).join("") : `<tr><td colspan="11" class="empty">Nenhum dispositivo encontrado.</td></tr>`;
    $("#count").textContent = `${rows.length} dispositivo(s) · página ${state.page + 1} de ${pages}`;
    $("#prev").disabled = state.page === 0;
    $("#next").disabled = state.page >= pages - 1;
  }

  $("#q").addEventListener("input", (e) => { state.q = e.target.value; state.page = 0; render(); });
  $("#f").addEventListener("change", (e) => { state.f = e.target.value; state.page = 0; render(); });
  $("#prev").addEventListener("click", () => { state.page--; render(); });
  $("#next").addEventListener("click", () => { state.page++; render(); });
  view.querySelectorAll("th[data-sort]").forEach((th) => th.addEventListener("click", () => {
    const k = th.dataset.sort;
    state.dir = state.sort === k ? -state.dir : 1;
    state.sort = k;
    render();
  }));
  render();
}

// ---------- Wi-Fi, LAN e interferência (detalhe do dispositivo) ----------
const autoRead = new Set();

const wifiLevel = (s) => (s === null ? "" : s >= -65 ? "good" : s >= -75 ? "warn" : "bad");
const wifiLabel = (s) => (s === null ? "" : s >= -65 ? "Bom" : s >= -75 ? "Regular" : "Fraco");
const wifiBadge = (s) => (s === null ? `<span class="muted">—</span>` : `<span class="badge ${wifiLevel(s)}">${s} dBm</span> <span class="muted">${wifiLabel(s)}</span>`);
const mbps = (kbps) => (kbps === null || kbps <= 0 ? "—" : kbps >= 1000 ? `${Math.round(kbps / 1000)} Mbps` : `${kbps} kbps`);
const LEVEL_CLASS = { Livre: "good", Baixa: "good", Média: "warn", Alta: "bad" };

function lanSection(lan, online) {
  const off = online ? "" : "disabled title=\"Equipamento offline\"";
  const radios = lan.radios.map((r) => `<span class="tag">${esc(r.band)} · canal ${esc(r.channel)}${r.bandwidth ? " · " + esc(r.bandwidth) : ""}${r.autoChannel === true ? " · auto" : r.autoChannel === false ? " · fixo" : ""}</span>` +
    (r.ref && r.autoChannel === false ? `<button class="btn sm" style="margin:0 10px 4px 0" data-set-channel="auto" data-radio="${esc(r.ref)}" data-band="${esc(r.band)}" data-current="${esc(r.channel)}" ${online ? "" : "disabled"}>Canal automático</button>` : "")).join("");

  const clients = lan.clients.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Dispositivo</th><th>MAC</th><th>Rede</th><th>Sinal</th><th>Velocidade</th></tr></thead>
      <tbody>${lan.clients.sort((a, b) => (b.signal ?? -999) - (a.signal ?? -999)).map((c) => `<tr>
        <td><b>${esc(c.name || "Sem nome")}</b><br><span class="muted">${esc(c.ip || "")}</span></td>
        <td><code>${esc(c.mac)}</code></td>
        <td>${esc(c.band)}<br><span class="muted">${esc(c.ssid)}</span></td>
        <td>${wifiBadge(c.signal)}</td>
        <td>${mbps(c.down)}${c.standard ? `<br><span class="muted">802.11${esc(c.standard)}</span>` : ""}</td></tr>`).join("")}</tbody>
    </table></div>` : `<div class="empty">Nenhum cliente Wi-Fi conectado${lan.readAt ? "" : " (ainda não lido)"}.</div>`;

  const ports = lan.ports.length ? `<div class="ports">${lan.ports.map((p) => {
    const up = String(p.status).toLowerCase() === "up";
    return `<div class="port ${up ? "up" : ""}">
      <b>${esc(p.name)}${p.wan ? " (WAN)" : ""}</b>
      <span class="badge ${up ? "good" : ""}"><span class="dot"></span>${up ? "Conectada" : p.enabled === false ? "Desativada" : "Desconectada"}</span>
      ${up && p.speed > 0 ? `<small class="muted">${p.speed} Mbps ${esc(p.duplex)}</small>` : ""}
    </div>`;
  }).join("")}</div>` : `<div class="empty">Sem informação das portas.</div>`;

  const hosts = lan.hosts.length ? `<label class="muted" style="display:block;margin-bottom:8px"><input type="checkbox" id="hosts-all"> mostrar também os inativos</label>
    <div class="table-wrap"><table>
      <thead><tr><th>Nome</th><th>IP</th><th>MAC</th><th>Conexão</th><th>Status</th></tr></thead>
      <tbody>${lan.hosts.map((h) => `<tr ${h.active === false ? "data-inactive hidden" : ""}>
        <td><b>${esc(h.name && h.name !== "Unknown" ? h.name : "Sem nome")}</b></td>
        <td>${esc(h.ip)}</td><td><code>${esc(h.mac)}</code></td>
        <td>${esc(h.type || "—")}</td>
        <td>${h.active === false ? `<span class="badge">Inativo</span>` : `<span class="badge good"><span class="dot"></span>Ativo</span>`}</td></tr>`).join("")}</tbody>
    </table></div>` : `<div class="empty">Nenhum host conhecido${lan.readAt ? "" : " (ainda não lido)"}.</div>`;

  const n = lan.neighbors;
  let interference;
  if (!n.supported) {
    interference = `<div class="empty">Este modelo não permite varredura de redes vizinhas pelo ACS.</div>`;
  } else if (!n.results.length) {
    interference = `<div class="empty">Nenhuma varredura feita ainda. Clique em "Verificar interferência".</div>`;
  } else {
    const myChannels = new Map(lan.radios.map((r) => [r.band, r.channel]));
    interference = `
      <div class="grid-2" style="margin-bottom:14px">${lan.interference.map((a) => `
        <div class="card" style="box-shadow:none">
          <div class="card-head"><h2>${esc(a.band)} · canal ${esc(a.channel)}</h2><span class="badge ${LEVEL_CLASS[a.level]}">Interferência ${a.level.toLowerCase()}</span></div>
          <div class="muted">${a.networks} rede(s) vizinha(s) nesta faixa · ${a.overlapping} no mesmo canal ou em canal sobreposto</div>
          ${a.suggestion ? `<div style="margin-top:8px">💡 Sugestão: usar o <b>canal ${a.suggestion}</b>${a.autoChannel === true ? " (hoje o canal está no automático)" : ""}.</div>
            ${a.radio ? `<button class="btn sm primary" style="margin-top:10px" data-set-channel="${a.suggestion}" data-radio="${esc(a.radio)}" data-band="${esc(a.band)}" data-current="${esc(a.channel)}" ${online ? "" : "disabled"}>Aplicar canal ${a.suggestion}</button>` : ""}`
            : `<div style="margin-top:8px">✅ O canal atual já é a melhor opção encontrada.</div>`}
          ${a.radio && a.autoChannel === false ? `<div style="margin-top:10px"><span class="muted">Canal fixo.</span>
            <button class="btn sm" data-set-channel="auto" data-radio="${esc(a.radio)}" data-band="${esc(a.band)}" data-current="${esc(a.channel)}" ${online ? "" : "disabled"}>Voltar para canal automático</button></div>` : ""}
        </div>`).join("")}</div>
      <details class="lista-oculta" data-lembra="interferencia" ${listaAberta("interferencia")}><summary>Ver redes vizinhas (${n.results.length})</summary>
      <div class="table-wrap"><table>
        <thead><tr><th>Rede (SSID)</th><th>Faixa</th><th>Canal</th><th>Sinal</th><th>Segurança</th></tr></thead>
        <tbody>${n.results.slice().sort((a, b) => (b.signal ?? -999) - (a.signal ?? -999)).map((r) => {
          const same = myChannels.get(r.band) === r.channel;
          return `<tr><td><b>${esc(r.ssid || "(oculta)")}</b><br><span class="muted"><code>${esc(r.bssid)}</code></span></td>
            <td>${esc(r.band)}</td>
            <td>${esc(r.channel)} ${same ? `<span class="badge bad">mesmo canal</span>` : ""}<br><span class="muted">${esc(r.bandwidth)}</span></td>
            <td>${wifiBadge(r.signal)}</td><td>${esc(r.security)}</td></tr>`;
        }).join("")}</tbody>
      </table></div></details>`;
  }

  return `
    <div class="card" style="margin-bottom:16px">
      <div class="card-head"><h2>Wi-Fi · ${lan.clients.length} cliente(s)</h2>
        <span class="muted">${lan.readAt ? "lido " + timeAgo(lan.readAt) : "ainda não lido"}
          ${lan.wifiEditavel || lan.radios.some((r) => r.ref) ? `<button class="btn sm" id="wifi-edit" ${off}>Alterar Wi-Fi</button>` : ""}
          <button class="btn sm" data-act="read-lan" ${off}>Ler Wi-Fi e LAN agora</button></span></div>
      <form id="wifi-form" class="photo-form" style="margin-bottom:12px" hidden></form>
      <div style="margin-bottom:10px">${radios}</div>
      ${clients}
    </div>
    <div class="grid-2">
      <div class="card"><h2>Portas de rede</h2>${ports}</div>
      <div class="card"><h2>Dispositivos conectados</h2>${hosts}</div>
    </div>
    <div class="card">
      <div class="card-head"><h2>Interferência Wi-Fi</h2>
        <span class="muted">${n.at ? "varredura " + timeAgo(n.at) : ""} ${n.supported ? `<button class="btn sm" data-act="wifi-scan" ${off}>Verificar interferência</button>` : ""}</span></div>
      ${interference}
    </div>`;
}

// ---------- Teste de velocidade ----------
function speedBox(label, r) {
  if (!r || !r.supported) return `<div class="speed"><small>${label}</small><b class="muted">—</b><span class="muted">não suportado</span></div>`;
  return `<div class="speed"><small>${label}</small>
    <b>${r.mbps !== null ? r.mbps.toLocaleString("pt-BR") + " <span>Mbps</span>" : "—"}</b>
    <span class="muted">${r.mbps !== null ? `${(r.bytes / 1048576).toFixed(0)} MB em ${r.seconds}s · ${timeAgo(r.at)}` : r.state && r.state !== "None" ? esc(r.state) : "nunca testado"}</span></div>`;
}

function speedSection(st, online) {
  const busy = !!st.running;
  const off = !online || busy ? "disabled" : "";
  return `<div class="card" id="speed-card" style="margin-bottom:16px">
    <div class="card-head"><h2>Teste de velocidade</h2>
      <span class="muted">
        <button class="btn sm" data-speed="download" ${off} ${st.download.supported ? "" : "hidden"}>Testar download</button>
        <button class="btn sm" data-speed="upload" ${off} ${st.upload.supported ? "" : "hidden"}>Testar upload</button>
      </span></div>
    <div class="speeds">${speedBox("⬇ Download", st.download)}${speedBox("⬆ Upload", st.upload)}</div>
    <div id="speed-status" class="muted" style="margin-top:10px">${busy ? "⏳ " + esc(st.running.message) : "O teste é feito pelo próprio roteador do cliente, direto do servidor da Globaltech."}</div>
  </div>`;
}

// Teste em andamento: o quadro central fica aberto com o andamento até o resultado.
// Guarda o id fora da página: se a página for redesenhada no meio do teste, continua acompanhando.
let speedJob = null;
const SPEED_LABEL = { download: "Teste de download", upload: "Teste de upload" };

function finishSpeedOverlay() {
  if (!speedJob) return;
  speedJob = null;
  hideLoading();
}

function watchSpeedtest(jobId, type) {
  clearInterval(pageTimer);
  view.querySelectorAll("[data-speed]").forEach((b) => (b.disabled = true));
  if (!speedJob) {
    speedJob = { id: jobId, type };
    showLoading(`${SPEED_LABEL[type] || "Teste de velocidade"}: preparando…`);
  }
  const tick = async () => {
    try {
      const job = await api("/speedtest/" + jobId);
      const label = SPEED_LABEL[job.type] || "Teste de velocidade";
      const s = $("#speed-status");
      if (s) s.textContent = (job.state === "done" ? "✅ " : job.state === "error" ? "⚠️ " : "⏳ ") + job.message;
      if (job.state === "done" || job.state === "error") {
        clearInterval(pageTimer);
        finishSpeedOverlay();
        toast(job.state === "done" ? `${label} concluído — ${job.message.replace(/^\w+: /, "")}` : `${label}: ${job.message}`, job.state === "error");
        setTimeout(() => route(true), 1200);
      } else if ($("#overlay-icon").className === "ov-spinner") {
        $("#overlay-msg").textContent = `${label}: ${job.message}`;
      }
    } catch (e) {
      clearInterval(pageTimer);
      finishSpeedOverlay();
      toast(e.message, true);
    }
  };
  pageTimer = setInterval(tick, 3000);
  tick();
}

// ---------- Visão geral: tempo ligado e medidores de sinal ----------
function fmtUptime(s) {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}min`;
  return `${m}min ${s % 60}s`;
}

// Escala do quadro de sinal; as faixas (ruim, limite, satura) vêm do servidor (lib/sinal.js)
function escalaSinal(f) {
  const min = f.ruim - 5, max = Math.max(-5, f.satura + 3);
  return { min, max, zones: [[min, f.ruim, "bad"], [f.ruim, f.limite, "warn"], [f.limite, f.satura, "good"], [f.satura, max, "bad"]] };
}
const FAIXA_OLT = { ruim: -28, limite: -25, satura: -8 }; // só enquanto a OLT não respondeu

// Nota da instalação (meta de campo) e perda da fibra nos dois sentidos; calculado em lib/sinal.js
const INSTALACAO = { boa: ["good", "Instalação boa"], aceitavel: ["warn", "Instalação aceitável"], corrigir: ["bad", "Corrigir a instalação"] };
function quadroInstalacao(i) {
  if (!i) return "";
  const n = (v) => String(v).replace(".", ","), [cls, nome] = INSTALACAO[i.nota];
  const meta = (lado, m) => `${lado}: boa até ${m[0]}, aceitável até ${m[1]} dBm`;
  const perda = (seta, v) => (v == null ? "" : `<span>${seta} perda <b>${n(v)} dB</b></span>`);
  const pior = !i.olt || !i.onu || i.olt === i.onu ? "" : ["corrigir", "aceitavel"].find((k) => i.olt === k || i.onu === k) === i.olt ? "pelo sinal que chega na OLT" : "pelo sinal que chega na ONU";
  const so = !i.olt ? "só pelo sinal na ONU (sem leitura na OLT)" : !i.onu ? "só pelo sinal na OLT (sem leitura na ONU)" : pior;
  return `<div class="instalacao" title="${esc(`Meta de campo, mais rígida que o limite do equipamento.\n${meta("Na OLT", i.metas.olt)}${i.modulo ? ` (módulo ${i.modulo})` : " (módulo desconhecido)"}\n${meta("Na ONU", i.metas.onu)}`)}">
    <span class="badge ${cls}">${nome}</span>${so ? `<span class="muted">${so}</span>` : ""}
    ${perda("OLT → cliente:", i.descida)}${perda("Cliente → OLT:", i.subida)}</div>`;
}

// vazio: texto no lugar de "dBm" quando não há leitura (ex.: "a OLT não informa")
function gauge(label, value, g, vazio) {
  const pct = (v) => ((Math.min(g.max, Math.max(g.min, v)) - g.min) / (g.max - g.min)) * 100;
  if (value === undefined) value = null;
  const zone = value === null ? "none" : (g.zones.find(([a, b]) => value >= a && value < b) || [0, 0, "bad"])[2];
  return `<div class="gauge">
    <small>${label}</small>
    <b class="${zone}">${value === null ? "—" : value.toFixed(2)} <span>${value === null && vazio ? esc(vazio) : "dBm"}</span></b>
    <div class="gauge-bar">
      ${g.zones.map(([a, b, z]) => `<i class="${z}" style="left:${pct(a)}%;width:${pct(b) - pct(a)}%"></i>`).join("")}
      ${value === null ? "" : `<em style="left:${pct(value)}%"></em>`}
    </div>
  </div>`;
}

// ---------- Alterar Wi-Fi (guarda cópia para restaurar após reset de fábrica) ----------
function bindWifiEdit(id) {
  const btn = $("#wifi-edit");
  const form = $("#wifi-form");
  if (!btn || !form) return;
  btn.addEventListener("click", async () => {
    if (!form.hidden) { form.hidden = true; return; }
    btn.disabled = true;
    try {
      const w = await api(`/devices/${enc(id)}/wifi`);
      if (!w.supported) return toast("Este modelo não permite alterar o Wi-Fi pelo portal.", true);
      const bk = w.backup;
      form.innerHTML = `
        <b>Alterar Wi-Fi principal</b>
        <span class="muted">O roteador não informa a senha atual ao ACS. Deixe a senha em branco para mantê-la.
          ${bk ? `Cópia guardada: ${Object.entries(bk.bands).map(([b, x]) => `${esc(b)} "${esc(x.ssid)}"${x.hasPass ? " com senha" : " sem senha"}`).join(", ")} · ${timeAgo(bk.at)} por ${esc(bk.user || "")}` : "Ainda não há cópia guardada deste equipamento."}</span>
        <div class="grid-2" style="margin:0">
          ${w.bands.map((b) => `<div class="photo-form" style="background:var(--panel)">
            <b>${esc(b.band)}</b>
            <label>Nome da rede (SSID)<input name="ssid-${esc(b.band)}" value="${esc(b.ssid)}" maxlength="32" required></label>
            <label>Nova senha<input name="pass-${esc(b.band)}" type="password" minlength="8" maxlength="63" autocomplete="new-password" placeholder="em branco = manter"
              ${w.senhaForte ? `pattern="(?=.*[A-Z])(?=.*[a-z])(?=.*[0-9]).{8,63}" title="Este firmware exige letra maiúscula, letra minúscula e número"` : ""}></label>
            ${w.senhaForte ? `<span class="muted">Este firmware exige letra maiúscula, minúscula e número.</span>` : ""}
          </div>`).join("")}
        </div>
        <label class="muted"><input type="checkbox" id="wifi-show"> mostrar senhas digitadas</label>
        <div class="toolbar" style="margin:0">
          <button class="btn sm primary" type="submit">Salvar no roteador</button>
          <button class="btn sm" type="button" id="wifi-cancel">Cancelar</button>
        </div>`;
      form.hidden = false;
      $("#wifi-cancel").addEventListener("click", () => (form.hidden = true));
      $("#wifi-show").addEventListener("change", (e) => form.querySelectorAll('input[name^="pass-"]').forEach((i) => (i.type = e.target.checked ? "text" : "password")));
      form.onsubmit = async (e) => {
        e.preventDefault();
        const bands = {};
        for (const b of w.bands) {
          bands[b.band] = { ssid: form.elements["ssid-" + b.band].value.trim(), pass: form.elements["pass-" + b.band].value };
        }
        if (!confirm("Gravar o Wi-Fi no roteador?\n\nOs aparelhos do cliente vão desconectar e precisam da nova senha (se ela foi alterada).")) return;
        const sub = form.querySelector('button[type="submit"]');
        sub.disabled = true;
        sub.textContent = "Gravando…";
        try {
          const r = await api(`/devices/${enc(id)}/wifi`, { method: "POST", body: { bands }, loading: "Gravando Wi-Fi no roteador…" });
          const hub = r.hubsoft ? (r.hubsoft.ok ? ` ${SISTEMA}: ${r.hubsoft.msg}.` : ` Não gravou no ${SISTEMA}: ${r.hubsoft.msg}.`) : "";
          toast((r.done ? "Wi-Fi gravado no roteador e cópia guardada." : "Equipamento não respondeu agora; a alteração fica na fila. Cópia guardada.") + hub,
            !!(r.hubsoft && !r.hubsoft.ok));
          form.hidden = true;
          setTimeout(() => route(true), 1500);
        } catch (ex) {
          toast(ex.message, true);
          sub.disabled = false;
          sub.textContent = "Salvar no roteador";
        }
      };
    } catch (e) {
      toast(e.message, true);
    } finally {
      btn.disabled = false;
    }
  });
}

// ---------- Foto do modelo ----------
function modelPhoto(model, url) {
  return `<div class="model-photo">
    ${url ? `<img src="${esc(url)}" alt="${esc(model)}" referrerpolicy="no-referrer">` : `<div class="model-photo-empty">sem foto do ${esc(model)}</div>`}
    <button class="btn sm photo-btn" id="photo-edit" type="button" title="${url ? "Alterar foto" : "Adicionar foto"}">${url ? "✎ Foto" : "+ Foto"}</button>
  </div>
  <form id="photo-form" class="photo-form" hidden>
    <b>Foto do modelo ${esc(model)}</b>
    <span class="muted">Vale para todos os equipamentos ${esc(model)}.</span>
    <label>Enviar arquivo (PNG, JPG ou WEBP)<input type="file" id="photo-file" accept="image/png,image/jpeg,image/webp"></label>
    <label>ou usar uma URL<input type="url" id="photo-url" placeholder="https://…/foto.png"></label>
    <div class="toolbar" style="margin:0">
      <button class="btn sm primary" type="submit">Salvar</button>
      ${url ? `<button class="btn sm danger" type="button" id="photo-remove">Remover foto</button>` : ""}
      <button class="btn sm" type="button" id="photo-cancel">Cancelar</button>
    </div>
  </form>`;
}

// Reduz a imagem no navegador (máx. 400 px) para não guardar arquivos grandes
function shrinkImage(file, max = 400) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      // PNG mantém o fundo transparente das fotos de produto
      resolve(c.toDataURL(file.type === "image/png" ? "image/png" : "image/jpeg", 0.88));
    };
    img.onerror = () => reject(new Error("Não consegui abrir essa imagem."));
    img.src = URL.createObjectURL(file);
  });
}

function bindModelPhoto(model) {
  const form = $("#photo-form");
  const path = `/models/${enc(model)}/image`;
  $("#photo-edit").addEventListener("click", () => (form.hidden = !form.hidden));
  $("#photo-cancel").addEventListener("click", () => (form.hidden = true));
  const rm = $("#photo-remove");
  if (rm) rm.addEventListener("click", async () => {
    if (!confirm(`Remover a foto do modelo ${model}?`)) return;
    try { await api(path, { method: "DELETE", loading: "Removendo foto…" }); toast("Foto removida."); route(true); } catch (e) { toast(e.message, true); }
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const file = $("#photo-file").files[0];
    const url = $("#photo-url").value.trim();
    if (!file && !url) return toast("Escolha um arquivo ou informe uma URL.", true);
    try {
      const body = file ? { dataUrl: await shrinkImage(file) } : { url };
      await api(path, { method: "POST", body, loading: "Salvando foto…" });
      toast(`Foto do modelo ${model} salva.`);
      route(true);
    } catch (ex) { toast(ex.message, true); }
  });
}

async function pageDevice(id) {
  const { device: d, lan, speedtest: st, root, modelImage, firmwareJob: fj } = await api("/devices/" + enc(id));
  $("#page-title").textContent = d.ssid || d.serial;
  view.innerHTML = `
    <div class="page-head">
      <div><a href="#/devices">‹ Dispositivos</a><h1>${esc(d.ssid || d.serial)}</h1></div>
      <div class="toolbar" style="margin:0">
        <button class="btn" data-act="refresh">Atualizar agora</button>
        <button class="btn" data-act="reprovision">Reprovisionar</button>
        <button class="btn danger" data-act="reboot" ${fj.lockMinutes ? `disabled title="Atualização de firmware em andamento: aguarde ${fj.lockMinutes} min"` : ""}>Reiniciar</button>
      </div>
    </div>
    <div class="card device-main">
      <div class="overview">
        ${modelPhoto(d.model, modelImage)}
        <div class="status-box">
          <div class="status-line">${statusBadge(d)}
            <span class="muted">${d.online ? (d.uptime !== null ? "ligado há " + fmtUptime(d.uptime) : "") : "último contato " + timeAgo(d.lastInform)}</span>
            ${provBadge(d)}<span id="onu-dist" class="muted" style="margin-left:auto"></span></div>
          ${!d.hasOptical
            ? `<div class="muted">Este equipamento é um roteador sem fibra (sem interface óptica); o sinal óptico fica na ONU/ONT que está antes dele.</div>`
            : `<div class="gauges">
            <div id="gauge-onu" data-rx="${d.rx ?? ""}">${gauge("ONU Rx 1490nm", d.rx, escalaSinal(d.faixaRx))}</div>
            <div id="gauge-olt">${gauge("OLT Rx 1310nm", null, escalaSinal(FAIXA_OLT), "lendo a OLT…")}</div>
          </div><div id="instalacao"></div>`}
        </div>
        <div class="tags-box">
          <h2>Tags</h2>
          <div id="tags">${tagList(d.tags.filter((x) => !isHiddenTag(x)), true) || `<span class="muted">Sem tags</span>`}</div>
          <form id="tag-form" class="toolbar" style="margin:10px 0 0">
            <input id="new-tag" placeholder="Nova tag" pattern="[A-Za-z0-9_.\\-]{1,64}" required>
            <button class="btn sm" type="submit">Adicionar</button>
          </form>
        </div>
      </div>
      <div class="device-info"><h2>Informações</h2><dl class="kv">
        <dt>Cliente ${esc(SISTEMA)}</dt><dd>${d.sgpCliente ? `${sgpClienteLink(d.sgpCliente)}${d.sgpContrato ? ` <span class="muted">· contrato ${esc(d.sgpContrato)}</span>` : ""}` : `<span class="muted">não vinculado</span>`}</dd>
        <dt>Serial</dt><dd>${esc(d.serial)}</dd>
        <dt>Fabricante / modelo</dt><dd>${esc(d.manufacturer)} ${esc(d.model)}</dd>
        ${d.hasOptical ? `<dt>OLT / ONU</dt><dd id="olt-info"><span class="muted">carregando…</span></dd>` : ""}
        <dt>Hardware</dt><dd>${esc(d.hardware || "—")}</dd>
        <dt>Firmware</dt><dd>${esc(d.software || "—")}
          ${d.online ? `<button class="btn sm" id="fw-upgrade" style="margin-left:8px">Atualizar firmware</button>`
            : `<button class="btn sm" disabled style="margin-left:8px;opacity:.5;cursor:not-allowed" title="Equipamento offline: reinicie a ONT e aguarde ela voltar a se comunicar com o ACS para atualizar o firmware.">Atualizar firmware</button>
               <div class="muted" style="margin-top:4px">Atualização disponível só com o equipamento online.</div>`}
          ${fwJobLine(fj)}</dd>
        <dt>MAC</dt><dd><code>${esc(d.mac || "—")}</code></dd>
        <dt>IP WAN</dt><dd>${esc(d.wanIp || "—")}</dd>
        <dt>IP LAN</dt><dd>${esc(d.lanIp || "—")}</dd>
        <dt>Último inform</dt><dd>${fmtDate(d.lastInform)} (${timeAgo(d.lastInform)})</dd>
        <dt>Registrado em</dt><dd>${fmtDate(d.registered)}</dd>
        <dt>Modelo de dados</dt><dd>${esc(root)}</dd>
        <dt>ID no ACS</dt><dd><code>${esc(d.id)}</code></dd>
      </dl></div>
    </div>
    <div class="card diag-card" id="diag-card"><div class="card-head"><h2>Diagnóstico e assistente</h2><span class="muted">analisando…</span></div></div>
    ${d.hasOptical && d.model === "XX530v" ? `<div class="card diag-card" id="pppoe-card"><div class="card-head"><h2>WAN PPPoE</h2><span class="muted">carregando…</span></div></div>` : ""}
    <div class="card diag-card" id="ev-card"><div class="card-head"><h2>Quedas e reinícios</h2><span class="muted">carregando…</span></div></div>
    <div class="card diag-card" id="sinal-card"><div class="card-head"><h2>Tráfego e sinal</h2><span class="muted">carregando…</span></div></div>
    ${speedSection(st, d.online)}
    ${d.tags.includes("WIFI_SENHA_FRACA") ? `<div class="aviso-versao aviso-perda" style="margin-bottom:16px"><span><b>Wi-Fi não restaurado após o reset:</b>
      a senha guardada não tem letra maiúscula, minúscula e número, e o firmware deste roteador recusa. Combine uma senha nova
      com o cliente e grave em "Alterar Wi-Fi" (o aviso sai sozinho).</span></div>` : ""}
    ${lanSection(lan, d.online)}`;
  loadDiagnostico(id);
  loadEventos(id);
  loadSinal(id);
  loadPppoe(id, d);

  // Teste em andamento (inclusive se a página foi redesenhada no meio dele)
  if (st.running) watchSpeedtest(st.running.id, st.running.type);
  else if (speedJob) watchSpeedtest(speedJob.id, speedJob.type);
  view.querySelectorAll("[data-speed]").forEach((b) => b.addEventListener("click", async () => {
    const type = b.dataset.speed;
    const what = type === "download"
      ? "Testar a velocidade de DOWNLOAD?\n\nO roteador baixa um arquivo de 100 MB do servidor da Globaltech. A internet do cliente fica mais lenta por alguns segundos."
      : "Testar a velocidade de UPLOAD?\n\nO roteador envia 100 MB para o servidor da Globaltech. A internet do cliente fica mais lenta por alguns segundos.";
    if (!confirm(what)) return;
    try {
      const job = await api(`/devices/${enc(id)}/speedtest`, { method: "POST", body: { type }, loading: false });
      $("#speed-status").textContent = "⏳ " + job.message;
      watchSpeedtest(job.id, type);
    } catch (e) { toast(e.message, true); }
  }));

  const CONFIRM = {
    reboot: "Reiniciar este equipamento? O cliente fica sem internet por alguns minutos.",
    reprovision: "Reprovisionar? A tag Provisioned será removida e o provisionamento IPoE roda de novo.",
    "wifi-scan": "Verificar interferência? O rádio Wi-Fi faz uma varredura de canais por alguns segundos; a conexão dos clientes pode oscilar rapidamente.",
  };
  const BUSY = {
    refresh: "Atualizando dados do equipamento…",
    reprovision: "Reprovisionando…",
    reboot: "Enviando reinício ao equipamento…",
    "read-lan": "Lendo Wi-Fi e LAN do equipamento…",
    "wifi-scan": "Varrendo redes vizinhas (até 40 s)…",
  };

  // Lê automaticamente se os dados de Wi-Fi/LAN estiverem velhos (> 10 min) e o equipamento online
  const stale = !lan.readAt || Date.now() - new Date(lan.readAt).getTime() > 600000;
  if (d.online && stale && !autoRead.has(id)) {
    autoRead.add(id);
    setTimeout(() => { const b = view.querySelector('[data-act="read-lan"]'); if (b) { b.dataset.auto = "1"; b.click(); } }, 300);
  }
  view.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", async () => {
    const act = b.dataset.act;
    // Leitura automática ao abrir a página: sem quadro central, só o texto no botão
    const auto = b.dataset.auto === "1";
    delete b.dataset.auto;
    if (!auto && CONFIRM[act] && !confirm(CONFIRM[act])) return;
    b.disabled = true;
    const label = b.textContent;
    if (auto) b.textContent = "Lendo…";
    try {
      const r = await api(`/devices/${enc(id)}/${act}`, { method: "POST", loading: auto ? false : BUSY[act] });
      if (!auto) toast(r.done ? "Comando executado no equipamento." : "Equipamento não respondeu agora; comando fica na fila até o próximo inform.");
      b.textContent = label;
      if (act !== "reboot") setTimeout(() => route(true), 1500);
    } catch (e) {
      toast(e.message, true);
      b.textContent = label;
    } finally {
      b.disabled = false;
    }
  }));

  view.querySelectorAll("[data-set-channel]").forEach((b) => b.addEventListener("click", async () => {
    const { setChannel: ch, radio, band, current } = b.dataset;
    const auto = ch === "auto";
    const question = auto
      ? `Voltar o Wi-Fi ${band} para o canal AUTOMÁTICO?\n\n• O roteador escolhe o canal sozinho (hoje está fixo no ${current}).\n• Os clientes dessa faixa podem cair e reconectar em alguns segundos.`
      : `Trocar o Wi-Fi ${band} do canal ${current} para o canal ${ch}?\n\n• O canal passa a ser FIXO (o canal automático será desligado).\n• Os clientes conectados nessa faixa caem e reconectam em alguns segundos.`;
    if (!confirm(question)) return;
    const label = b.textContent;
    b.disabled = true;
    b.textContent = "Aplicando…";
    try {
      const r = await api(`/devices/${enc(id)}/set-channel`, { method: "POST", body: { radio, channel: auto ? "auto" : Number(ch) }, loading: "Trocando o canal do Wi-Fi…" });
      const ok = auto ? `Wi-Fi ${band} voltou para o canal automático.` : `Canal ${band} alterado para ${ch}.`;
      toast(r.done ? ok : "Equipamento não respondeu agora; a troca fica na fila até o próximo inform.");
      setTimeout(() => route(true), 1500);
    } catch (e) {
      toast(e.message, true);
      b.disabled = false;
      b.textContent = label;
    }
  }));

  bindModelPhoto(d.model);
  bindWifiEdit(id);
  bindFirmwareUpgrade(id, d);

  const showAll = $("#hosts-all");
  if (showAll) showAll.addEventListener("change", () => {
    view.querySelectorAll("tr[data-inactive]").forEach((tr) => (tr.hidden = !showAll.checked));
  });

  $("#tag-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api(`/devices/${enc(id)}/tags/${enc($("#new-tag").value.trim())}`, { method: "POST", loading: "Adicionando tag…" });
      toast("Tag adicionada.");
      route(true);
    } catch (ex) { toast(ex.message, true); }
  });
  $("#tags").addEventListener("click", async (e) => {
    const t = e.target.dataset.untag;
    if (!t || !confirm(`Remover a tag ${t}?`)) return;
    try {
      await api(`/devices/${enc(id)}/tags/${enc(t)}`, { method: "DELETE", loading: "Removendo tag…" });
      toast("Tag removida.");
      route(true);
    } catch (ex) { toast(ex.message, true); }
  });
}

// ---------- Diagnóstico (regras) e assistente (IA) na página do equipamento ----------
const chats = new Map(); // conversa por equipamento (sobrevive ao redesenho da página)
const DIAG_ICON = { problema: "✕", atencao: "!", info: "i", ok: "✓" };
const ACAO_TXT = {
  refresh: "Atualizar dados", "read-lan": "Ler Wi-Fi e LAN", "wifi-scan": "Verificar interferência",
  "speedtest-download": "Teste de download", "speedtest-upload": "Teste de upload",
};
const SUGESTOES = ["Cliente diz que a internet está lenta", "A internet cai várias vezes ao dia", "Wi-Fi não alcança alguns cômodos", "Cliente está sem internet", "Explique o diagnóstico em linguagem simples para passar ao cliente"];

// Ação segura: usa o mesmo botão da página (com as mesmas confirmações)
function runAcao(acao) {
  const sel = acao.startsWith("speedtest-") ? `[data-speed="${acao.slice(10)}"]` : `[data-act="${acao}"]`;
  const b = view.querySelector(sel);
  if (!b) return toast("Ação indisponível agora (equipamento offline ou recurso não suportado).", true);
  b.scrollIntoView({ behavior: "smooth", block: "center" });
  b.click();
}

// Texto da IA: escapa HTML; **negrito** e quebras de linha
const iaHtml = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>");

async function loadDiagnostico(id) {
  const card = $("#diag-card");
  if (!card) return;
  let r;
  try { r = await api(`/devices/${enc(id)}/diagnostico`); } catch (e) {
    card.innerHTML = `<div class="card-head"><h2>Diagnóstico e assistente</h2></div><div class="muted">Não foi possível analisar: ${esc(e.message)}</div>`;
    return;
  }
  if (!$("#diag-card")) return; // saiu da página
  const hist = chats.get(id) || [];
  chats.set(id, hist);
  card.innerHTML = `
    <div class="card-head"><h2>Diagnóstico e assistente</h2><span class="muted">${esc(r.resumo)}</span></div>
    <div class="diag-grid">
      <ul class="diag-list">${r.achados.map((a) => `
        <li class="diag-${a.nivel}"><span class="diag-ico">${DIAG_ICON[a.nivel]}</span>
          <div><b>${esc(a.titulo)}</b> <span class="diag-area">${esc(a.area)}</span>
          ${a.detalhe ? `<div class="muted">${esc(a.detalhe)}</div>` : ""}
          ${a.acao ? `<button class="btn sm" data-diag-acao="${esc(a.acao)}">${esc(ACAO_TXT[a.acao] || a.acao)}</button>` : ""}</div></li>`).join("")}
      </ul>
      <div class="chat">
        ${r.assistente ? `
        <div class="chat-msgs" id="chat-msgs"></div>
        <div class="chat-sug" id="chat-sug">${SUGESTOES.map((s) => `<button class="btn sm" data-sug="${esc(s)}">${esc(s)}</button>`).join("")}</div>
        <form class="chat-form" id="chat-form">
          <input id="chat-in" placeholder="Descreva o problema do cliente…" autocomplete="off" maxlength="1500">
          <button class="btn primary" type="submit">Perguntar</button>
        </form>
        <div class="muted chat-nota">Assistente com IA gratuita: confira antes de agir. Não digite nome, CPF, telefone ou senhas do cliente.</div>`
        : `<div class="muted" style="padding:12px">Assistente com IA não configurado${PERFIL === "admin" ? ` (<a href="#/ia">configurar</a>)` : ""}. O diagnóstico ao lado funciona sem ele.</div>`}
      </div>
    </div>`;

  card.querySelectorAll("[data-diag-acao]").forEach((b) => b.addEventListener("click", () => runAcao(b.dataset.diagAcao)));
  if (!r.assistente) return;

  const box = $("#chat-msgs");
  const render = () => {
    box.innerHTML = hist.length ? hist.map((m) => `
      <div class="msg msg-${m.role}">${m.role === "assistant" ? iaHtml(m.content) : esc(m.content)}
        ${(m.acoes || []).map((a) => `<button class="btn sm" data-chat-acao="${esc(a)}">${esc(ACAO_TXT[a] || a)}</button>`).join("")}
        ${m.via ? `<div class="msg-via">via ${esc(m.via)}</div>` : ""}</div>`).join("")
      : `<div class="muted" style="padding:8px">Descreva o que o cliente relata. O assistente já conhece os dados deste equipamento.</div>`;
    box.querySelectorAll("[data-chat-acao]").forEach((b) => b.addEventListener("click", () => runAcao(b.dataset.chatAcao)));
    box.scrollTop = box.scrollHeight;
    $("#chat-sug").hidden = hist.length > 0;
  };
  render();

  const enviar = async (texto) => {
    texto = texto.trim();
    if (!texto) return;
    hist.push({ role: "user", content: texto });
    hist.push({ role: "assistant", content: "Pensando…", pendente: true });
    render();
    try {
      const resp = await api(`/devices/${enc(id)}/assistente`, {
        method: "POST", loading: false,
        body: { mensagens: hist.filter((m) => !m.pendente).map((m) => ({ role: m.role, content: m.content })) },
      });
      hist.splice(-1, 1, { role: "assistant", content: resp.texto, acoes: resp.acoes, via: resp.provedor });
    } catch (e) {
      hist.splice(-2, 2);
      toast(e.message, true);
    }
    if ($("#chat-msgs") === box) render();
  };
  $("#chat-form").addEventListener("submit", (e) => { e.preventDefault(); const i = $("#chat-in"); const t = i.value; i.value = ""; enviar(t); });
  card.querySelectorAll("[data-sug]").forEach((b) => b.addEventListener("click", () => enviar(b.dataset.sug)));
}

// ---------- Quedas e reinícios (histórico vindo do log do ACS) ----------
const EV_TIPO = {
  religou: ["Desligou e religou", "diag-atencao", "Sem pedido do ACS: falta de energia, tomada, botão ou travamento."],
  rede: ["Fibra/OLT caiu e voltou", "diag-info", "O equipamento continuou ligado; a conexão GPON se refez (ou reset/troca de ACS)."],
  acs: ["Reinício pedido pelo ACS", "diag-ok", "Portal ou reboot periódico da madrugada."],
  firmware: ["Reinício da atualização de firmware", "diag-ok", "Reiniciou depois de um comando de firmware."],
};
const durMin = (m) => (m == null ? "—" : m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} dias`);

// ---------- WAN PPPoE pelo ACS (tag WAN_PPPOE, provision wan_pppoe) ----------
// Login/senha guardados aqui têm prioridade sobre o SGP/Hubsoft; a VLAN vem do perfil da ONU na OLT (ou a digitada).
const PPPOE_TAGS = ["WAN_PPPOE", "WAN_PPPOE_OK", "ERRO_WAN_PPPOE", "WAN_PPPOE_REINICIO"];
async function loadPppoe(id, d) {
  const card = $("#pppoe-card");
  if (!card) return;
  let r;
  try { r = await api(`/devices/${enc(id)}/pppoe`); } catch (e) { card.querySelector(".muted").textContent = e.message; return; }
  if (!$("#pppoe-card")) return;
  const t = (x) => d.tags.includes(x);
  // OLT marcada só com clientes IPoE: o quadro não serve (a não ser que já tenha algo de PPPoE em andamento)
  const conexao = (r.olt && r.olt.conexao) || [];
  if (conexao.length && !conexao.includes("pppoe") && !PPPOE_TAGS.some(t)) { card.remove(); return; }
  const estado = t("WAN_PPPOE_OK") ? `<span class="badge good"><span class="dot"></span>WAN PPPoE pronta</span>`
    : t("ERRO_WAN_PPPOE") ? `<span class="badge bad"><span class="dot"></span>parou com erro (veja o log do ACS)</span>`
    : t("WAN_PPPOE_REINICIO") ? `<span class="badge warn"><span class="dot"></span>criada, aguardando o reinício</span>`
    : t("WAN_PPPOE") ? `<span class="badge warn"><span class="dot"></span>pedida, aguardando o próximo contato</span>` : `<span class="muted">não pedida</span>`;
  const o = r.olt, s = r.salvo;
  const vlanOlt = o ? (o.vlan ? `<b>${o.vlan}</b> <span class="muted">(perfil ${esc(o.perfil)} · ${esc(o.oltNome)} ${esc(o.index)})</span>`
    : `<span class="muted">a ONU (${esc(o.oltNome)} ${esc(o.index)}) não tem perfil com VLAN no portal: importe os perfis da OLT ou digite a VLAN</span>`)
    : `<span class="muted">ONU não encontrada nas OLTs</span>`;
  card.innerHTML = `<div class="card-head"><h2>WAN PPPoE</h2>${estado}</div>
    <dl class="kv"><dt>VLAN da OLT</dt><dd>${vlanOlt}</dd>
      <dt>Login no portal</dt><dd>${s ? `<code>${esc(s.login)}</code>${s.vlan ? ` · VLAN ${s.vlan}` : ""} <span class="muted">· por ${esc(s.por)} ${timeAgo(s.em)}</span>` : `<span class="muted">nenhum: o ACS procura no ${esc(SISTEMA)}</span>`}</dd></dl>
    <form id="pppoe-form" class="olt-form" style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end">
      <label style="flex:1 1 180px">Login PPPoE<input name="login" autocomplete="off" maxlength="64" value="${esc(s ? s.login : "")}"></label>
      <label style="flex:1 1 160px">Senha PPPoE<input name="senha" type="password" autocomplete="new-password" maxlength="64" placeholder="${s && s.temSenha ? "guardada (deixe em branco)" : ""}"></label>
      <label style="flex:0 1 110px">VLAN<input name="vlan" type="number" min="1" max="4094" placeholder="a da OLT" title="Opcional: só se a VLAN do PPPoE não for a do perfil da ONU na OLT" value="${s && s.vlan ? s.vlan : ""}"></label>
      <button class="btn" type="submit">Guardar</button>
      ${s ? `<button class="btn" type="button" id="pppoe-apagar">Apagar</button>` : ""}
    </form>
    <div class="toolbar" style="margin:12px 0 0">
      <button class="btn primary" id="pppoe-criar" ${t("WAN_PPPOE_OK") ? "disabled" : ""}>${t("ERRO_WAN_PPPOE") ? "Tentar de novo" : "Criar WAN PPPoE"}</button>
      <span class="muted" style="font-size:12px">Se a ONU já tiver PPPoE vindo da OLT, nada é alterado. Senão o ACS cria a WAN PPPoE na VLAN e reinicia a ONU uma vez.</span>
    </div>`;
  $("#pppoe-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api(`/devices/${enc(id)}/pppoe`, { method: "POST", body: { login: f.get("login"), senha: f.get("senha"), vlan: f.get("vlan") }, loading: "Guardando…" });
      toast("PPPoE guardado no portal.");
      loadPppoe(id, d);
    } catch (ex) { toast(ex.message, true); }
  });
  if ($("#pppoe-apagar")) $("#pppoe-apagar").addEventListener("click", async () => {
    if (!confirm("Apagar o login PPPoE guardado no portal para este aparelho?")) return;
    try { await api(`/devices/${enc(id)}/pppoe`, { method: "DELETE", loading: "Apagando…" }); toast("Apagado."); loadPppoe(id, d); } catch (ex) { toast(ex.message, true); }
  });
  $("#pppoe-criar").addEventListener("click", async () => {
    if (!confirm("Criar a WAN PPPoE nesta ONU?\n\n• Se ela já tiver PPPoE configurado (pela OLT), nada muda.\n• Senão o ACS cria a WAN na VLAN e reinicia a ONU uma vez (o cliente fica alguns minutos sem internet).")) return;
    try {
      for (const x of ["ERRO_WAN_PPPOE", "WAN_PPPOE_REINICIO"]) if (t(x)) await api(`/devices/${enc(id)}/tags/${x}`, { method: "DELETE", loading: false });
      await api(`/devices/${enc(id)}/tags/WAN_PPPOE`, { method: "POST", loading: "Pedindo a WAN PPPoE…" });
      toast("Pedido feito: o ACS cria a WAN no próximo contato da ONU.");
      route(true);
    } catch (ex) { toast(ex.message, true); }
  });
}

// Listas longas da página do aparelho começam recolhidas; abrir/fechar fica lembrado neste navegador
const listaAberta = (chave) => (localStorage.getItem("lista:" + chave) === "1" ? "open" : "");
document.addEventListener("toggle", (e) => {
  const el = e.target;
  if (el && el.dataset && el.dataset.lembra) localStorage.setItem("lista:" + el.dataset.lembra, el.open ? "1" : "0");
}, true);

async function loadEventos(id) {
  const card = $("#ev-card");
  if (!card) return;
  let r;
  try { r = await api(`/devices/${enc(id)}/eventos`); } catch (e) { r = { eventos: [], indisponivel: true }; }
  if (!$("#ev-card")) return;
  const ev = r.eventos || [];
  const sem7 = ev.filter((e) => Date.now() - Date.parse(e.ts) < 7 * 86400000);
  const n = (t) => sem7.filter((e) => e.tipo === t).length;
  const onu = r.onu;
  const CAUSA = { energia: ["Falta de energia (dying gasp)", "diag-atencao"], fibra: ["Perda de fibra (LOS)", "diag-problema"], outro: ["Outro motivo", "diag-info"] };
  const oltQuedas = onu ? (onu.historico || []).slice(0, 10) : [];
  // OLT/ONU vai para o quadro "Informações" (a mesma leitura também alimenta este quadro)
  const oltInfo = $("#olt-info");
  if (oltInfo) oltInfo.innerHTML = onu
    ? `<b>OLT ${esc(onu.oltNome)}</b> · ONU <code>${esc(onu.index)}</code>${onu.sn ? ` · ${esc(onu.sn)}` : ""}
        <div style="margin-top:4px">${onu.online ? `<span class="badge good"><span class="dot"></span>online na OLT</span>` : `<span class="badge bad"><span class="dot"></span>${esc(onu.causa === "energia" ? "sem energia (dying gasp)" : onu.causa === "fibra" ? "sem fibra (LOS)" : onu.estadoOlt)}</span>`}
        ${onu.rx ? ` <span class="muted">· RX ${onu.rx} dBm</span>` : ""} <span class="muted">· lido ${timeAgo(onu.visto)}</span></div>
        ${onu.desde ? `<div class="muted" style="font-size:12.5px;margin-top:2px" title="${esc(autorizadaDica(onu))}">Autorizada: ${esc(autorizadaTxt(onu, true))}</div>` : ""}`
    : `<span class="muted">${r.erroOlt ? "indisponível agora" : "não encontrada nas OLTs cadastradas"}</span>`;
  // Quadro de sinal: RX da ONU medido na OLT e distância (quando a OLT informa)
  // ONU em OLT EPON satura em outro valor: refaz o quadro da ONU com a faixa do tipo da OLT
  const gu = $("#gauge-onu");
  if (gu && onu) gu.innerHTML = gauge("ONU Rx 1490nm", gu.dataset.rx === "" ? null : Number(gu.dataset.rx), escalaSinal(onu.faixaOnu));
  const go = $("#gauge-olt");
  if (go) {
    const semLeitura = !onu ? "sem OLT" : onu.rxOlt == null ? (["vsol", "vsol_gpon", "fh_an5516", "fh_an5516_rp1200", "fh_an6000", "zte_c220", "cianet_epon", "cdata_epon"].includes(onu.oltTipo) ? "a OLT não informa" : "aguardando leitura") : "";
    go.innerHTML = gauge(`OLT Rx 1310nm${onu && onu.faixaOlt.modulo ? ` · módulo ${esc(onu.faixaOlt.modulo)}` : ""}`, onu ? onu.rxOlt : null, escalaSinal(onu ? onu.faixaOlt : FAIXA_OLT), semLeitura);
  }
  const inst = $("#instalacao");
  if (inst) inst.innerHTML = quadroInstalacao(onu && onu.instalacao);
  const dist = $("#onu-dist");
  if (dist && onu && onu.distancia) dist.textContent = onu.distancia >= 1000 ? `${(onu.distancia / 1000).toFixed(2).replace(".", ",")} km` : `${onu.distancia} m`;
  card.innerHTML = `
    <div class="card-head"><h2>Quedas e reinícios</h2>
      <span class="muted">${r.indisponivel ? "histórico indisponível agora" : `últimos 7 dias: ${n("religou")} religou · ${n("rede")} fibra/OLT · ${n("acs") + n("firmware")} pedidos pelo ACS`}</span></div>
    <details class="lista-oculta" data-lembra="quedas" ${listaAberta("quedas")}><summary>Ver lista (${ev.length} registro(s)${onu && onu.historico && onu.historico.length ? ` · ${onu.historico.length} quedas na OLT` : ""})</summary>
    ${onu ? `${oltQuedas.length ? `<details style="margin:6px 0 10px"><summary>Quedas registradas pela OLT (${onu.historico.length})</summary>
        <table style="margin-top:6px"><thead><tr><th>Caiu</th><th>Voltou</th><th>Causa (OLT)</th></tr></thead><tbody>${oltQuedas.map((q) => `<tr>
          <td>${esc(fmtDate(q.caiu))}</td><td>${q.voltou ? esc(fmtDate(q.voltou)) : "—"}</td>
          <td>${q.pedidoAcs ? `<span class="ev-tag diag-ok">Reinício pedido pelo ACS${q.pedidoAcs === "firmware" ? " (firmware)" : ""}</span>` : `<span class="ev-tag ${(CAUSA[q.causa] || CAUSA.outro)[1]}">${esc((CAUSA[q.causa] || CAUSA.outro)[0])}</span>`} <span class="muted">${esc(q.motivo || "")}</span></td></tr>`).join("")}</tbody></table></details>` : ""}`
      : `<div class="muted" style="font-size:12.5px;margin-bottom:8px">ONU não encontrada nas OLTs cadastradas (cadastre a OLT em Configuração → OLTs).</div>`}
    ${ev.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Quando</th><th>O que aconteceu</th><th>Sem contato antes</th><th>Eventos recebidos</th></tr></thead>
      <tbody>${ev.map((e) => {
        const [txt, cls, dica] = EV_TIPO[e.tipo] || [e.tipo, "", ""];
        return `<tr><td title="${esc(fmtDate(e.ts))}">${esc(fmtDate(e.ts))}<div class="muted" style="font-size:12px">${timeAgo(e.ts)}</div></td>
          <td><span class="ev-tag ${cls}">${esc(txt)}</span>${e.causaOlt ? ` <span class="ev-tag ${e.causaOlt === "energia" ? "diag-atencao" : e.causaOlt === "fibra" ? "diag-problema" : "diag-info"}">OLT: ${esc(e.causaOlt === "energia" ? "falta de energia" : e.causaOlt === "fibra" ? "perda de fibra" : e.motivoOlt || "outro")}</span>` : ""}
            <div class="muted" style="font-size:12px">${esc(e.causaOlt === "energia" ? "Confirmado pela OLT (dying gasp): a ONU ficou sem energia." : e.causaOlt === "fibra" ? "Confirmado pela OLT (LOS): a ONU perdeu o sinal da fibra." : dica)}</div></td>
          <td>${e.semContatoMin != null && e.semContatoMin > 10 ? `<b>${durMin(e.semContatoMin)}</b>` : durMin(e.semContatoMin)}</td>
          <td><code style="font-size:12px">${esc(e.eventos)}</code></td></tr>`;
      }).join("")}</tbody></table></div>`
      : `<div class="empty">${r.indisponivel ? "Não foi possível consultar o histórico no servidor do ACS." : "Nenhum reinício registrado (histórico desde 17/11/2026, guarda 45 dias)."}</div>`}
    <p class="muted" style="font-size:12px;margin:10px 0 0">A causa "OLT" vem do dying gasp/LOS lido nas OLTs cadastradas (a cada 10 min). Sem ela, o ACS sozinho não diferencia falta de energia de tirar da tomada.</p>
    </details>`;
}

// ---------- Sinal e tráfego da ONU (lidos na OLT a cada coleta) ----------
let sinalHoras = 24;
const fmtBps = (b) => (b == null ? "—" : b >= 1e6 ? `${(b / 1e6).toFixed(b >= 1e7 ? 0 : 1)} Mbps` : b >= 1e3 ? `${Math.round(b / 1e3)} kbps` : `${Math.round(b)} bps`);
const fmtDbm = (v) => (v == null ? "—" : `${v.toFixed(2)} dBm`);
const ST_COR = { on: "var(--good)", energia: "#2f6fd6", fibra: "var(--bad)", off: "var(--none)", outro: "var(--none)" };
const ST_NOME = { on: "Online", energia: "Sem energia", fibra: "Sem fibra", off: "Offline", outro: "Offline" };

// Gráfico de linhas em SVG (sem bibliotecas). series: [{ key, nome, cor }]; os buracos (sem leitura) quebram a linha.
function graficoSvg(pts, series, { ini, fim, fmt, zero = false, passoMs }) {
  const W = 640, H = 170, L = 62, R = 10, T = 10, B = 24;
  const vals = pts.flatMap((p) => series.map((s) => p[s.key])).filter((v) => v != null);
  if (!vals.length) return `<div class="graf-vazio">Sem leituras neste período.</div>`;
  let min = Math.min(...vals), max = Math.max(...vals);
  if (zero) min = 0;
  if (max - min < 1e-9) { max += zero ? 1 : 0.5; if (!zero) min -= 0.5; }
  if (zero) {
    // escala "redonda" (1, 2, 2,5 ou 5 × 10^n por divisão)
    const bruto = (max * 1.05) / 4, e = Math.pow(10, Math.floor(Math.log10(bruto))), f = bruto / e;
    max = 4 * e * (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10);
  } else { const pad = (max - min) * 0.1; max += pad; min -= pad; }
  const x = (t) => L + ((Date.parse(t) - ini) / (fim - ini)) * (W - L - R);
  const y = (v) => T + (1 - (v - min) / (max - min)) * (H - T - B);
  let g = "";
  for (let i = 0; i <= 4; i++) {
    const v = min + ((max - min) * i) / 4, yy = y(v);
    g += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" class="graf-grade"/><text x="${L - 6}" y="${yy + 4}" text-anchor="end" class="graf-txt">${esc(fmt(v))}</text>`;
  }
  const passoH = fim - ini > 2 * 86400000 ? 24 : fim - ini > 12 * 3600000 ? 4 : 2;
  const d0 = new Date(ini); d0.setMinutes(0, 0, 0);
  for (let t = d0.getTime() + 3600000; t < fim; t += 3600000) {
    const d = new Date(t);
    if (d.getHours() % passoH) continue;
    const xx = L + ((t - ini) / (fim - ini)) * (W - L - R);
    if (xx < L + 18 || xx > W - R - 18) continue; // rótulo cortado na borda
    const rot = passoH === 24 ? d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }) : `${String(d.getHours()).padStart(2, "0")}:00`;
    g += `<line x1="${xx}" x2="${xx}" y1="${T}" y2="${H - B}" class="graf-grade"/><text x="${xx}" y="${H - 6}" text-anchor="middle" class="graf-txt">${rot}</text>`;
  }
  for (const s of series) {
    let d = "", ant = null;
    for (const p of pts) {
      const v = p[s.key];
      if (v == null) { ant = null; continue; }
      const salto = !ant || Date.parse(p.t) - Date.parse(ant.t) > passoMs * 2.5;
      d += `${salto ? "M" : "L"}${x(p.t).toFixed(1)},${y(v).toFixed(1)}`;
      ant = p;
    }
    // ponto isolado: desenha um círculo para aparecer
    g += `<path d="${d}" fill="none" stroke="${s.cor}" stroke-width="1.8" stroke-linejoin="round"/>`;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], v = p[s.key];
      if (v == null) continue;
      const a = pts[i - 1], b = pts[i + 1];
      const sozinho = (!a || a[s.key] == null || Date.parse(p.t) - Date.parse(a.t) > passoMs * 2.5) && (!b || b[s.key] == null || Date.parse(b.t) - Date.parse(p.t) > passoMs * 2.5);
      if (sozinho) g += `<circle cx="${x(p.t).toFixed(1)}" cy="${y(v).toFixed(1)}" r="2.2" fill="${s.cor}"/>`;
    }
  }
  return `<svg viewBox="0 0 ${W} ${H}" class="graf-svg" data-series="${series.map((s) => s.key).join(",")}" data-ini="${ini}" data-fim="${fim}" data-l="${L}" data-r="${R}" data-w="${W}">${g}
    <line class="graf-cursor" x1="0" x2="0" y1="${T}" y2="${H - B}" style="display:none"/></svg>`;
}

// Faixa de estado (online / sem energia / sem fibra / offline); sem leitura = listrado
function faixaEstado(pts, ini, fim, passoMs) {
  const W = 640, L = 62, R = 10;
  const x = (t) => L + ((t - ini) / (fim - ini)) * (W - L - R);
  let g = `<rect x="${L}" y="0" width="${W - L - R}" height="12" fill="url(#hach)"/>`;
  for (let i = 0; i < pts.length; i++) {
    const t = Date.parse(pts[i].t), prox = pts[i + 1] ? Date.parse(pts[i + 1].t) : Math.min(t + passoMs, Date.now());
    const ate = Math.min(prox, t + passoMs * 1.5);
    g += `<rect x="${x(t).toFixed(1)}" y="0" width="${(Math.max(x(ate) - x(t), 1) + 0.6).toFixed(1)}" height="12" fill="${ST_COR[pts[i].st] || ST_COR.off}"/>`;
  }
  return `<svg viewBox="0 0 ${W} 12" class="graf-faixa"><defs><pattern id="hach" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#eef1f6"/><line x1="0" y1="0" x2="0" y2="6" stroke="#c9cfda" stroke-width="2"/></pattern></defs>${g}</svg>`;
}

async function loadSinal(id) {
  const card = $("#sinal-card");
  if (!card) return;
  let r;
  try { r = await api(`/devices/${enc(id)}/sinal?horas=${sinalHoras}`); } catch (e) { r = { erro: e.message, pontos: [] }; }
  if (!$("#sinal-card")) return;
  const pts = r.pontos || [];
  const fim = Date.now(), ini = fim - sinalHoras * 3600000, passoMs = (r.intervaloMin || 10) * 60000;
  const ult = (k) => { for (let i = pts.length - 1; i >= 0; i--) if (pts[i][k] != null) return pts[i][k]; return null; };
  const maxDe = (k) => { const v = pts.map((p) => p[k]).filter((x) => x != null); return v.length ? Math.max(...v) : null; };
  const minDe = (k) => { const v = pts.map((p) => p[k]).filter((x) => x != null); return v.length ? Math.min(...v) : null; };
  const ladoTxt = r.lado === "onu" ? "Sinal recebido pela ONU (RX 1490 nm)" : "Sinal da ONU recebido na OLT (RX 1310 nm)";
  const periodo = `<div class="graf-periodo">${[24, 72, 168].map((h) => `<button class="btn sm${h === sinalHoras ? " primary" : ""}" data-horas="${h}">${h === 168 ? "7 dias" : h === 72 ? "3 dias" : "24 h"}</button>`).join("")}</div>`;
  if (!r.onu) {
    card.innerHTML = `<div class="card-head"><h2>Tráfego e sinal</h2></div>
      <div class="muted" style="font-size:12.5px">${r.erro ? esc(r.erro) : "ONU não encontrada nas OLTs cadastradas: sem gráfico de sinal e tráfego."}</div>`;
    return;
  }
  const trafego = r.temTrafego ? `
    <div class="graf-box"><div class="graf-titulo">Tráfego</div>
      ${graficoSvg(pts, [{ key: "down", nome: "Download", cor: "#2f6fd6" }, { key: "up", nome: "Upload", cor: "#e8890c" }], { ini, fim, fmt: fmtBps, zero: true, passoMs })}
      <div class="graf-leg"><span><i style="background:#2f6fd6"></i>Download · atual <b>${fmtBps(ult("down"))}</b> · máximo ${fmtBps(maxDe("down"))}</span>
        <span><i style="background:#e8890c"></i>Upload · atual <b>${fmtBps(ult("up"))}</b> · máximo ${fmtBps(maxDe("up"))}</span></div></div>`
    : `<div class="graf-box"><div class="graf-titulo">Tráfego</div><div class="graf-vazio">A OLT ${esc(r.onu.tipoNome || "")} não informa o tráfego por ONU.</div></div>`;
  card.innerHTML = `
    <div class="card-head"><h2>Tráfego e sinal</h2><span class="muted">OLT ${esc(r.onu.olt)} · ONU <code>${esc(r.onu.index)}</code> · leitura a cada ${r.intervaloMin || 10} min</span>${periodo}</div>
    <div class="graf-grid">
      ${trafego}
      <div class="graf-box"><div class="graf-titulo">Sinal e estado</div>
        ${graficoSvg(pts, [{ key: "rx", nome: "RX", cor: "#7a4fd6" }], { ini, fim, fmt: (v) => v.toFixed(1).replace("-", "−"), passoMs })}
        ${faixaEstado(pts, ini, fim, passoMs)}
        <div class="graf-leg"><span><i style="background:#7a4fd6"></i>${ladoTxt} · atual <b>${fmtDbm(ult("rx"))}</b> · melhor ${fmtDbm(maxDe("rx"))} · pior ${fmtDbm(minDe("rx"))}</span></div>
        <div class="graf-leg">${["on", "energia", "fibra", "off"].map((k) => `<span><i style="background:${ST_COR[k]}"></i>${ST_NOME[k]}</span>`).join("")}<span><i class="hach"></i>Sem leitura</span></div>
      </div>
    </div>
    <p class="muted" style="font-size:12px;margin:10px 0 0">${pts.length ? "Tráfego = média de cada intervalo de 10 min (picos curtos ficam menores que o real)." : "O histórico começa a ser gravado agora: o primeiro ponto aparece na próxima leitura da OLT (até 10 min)."} Guardado por 7 dias.</p>`;
  card.querySelectorAll("[data-horas]").forEach((b) => b.addEventListener("click", () => { sinalHoras = Number(b.dataset.horas); loadSinal(id); }));
  // Cursor: mostra os valores do ponto mais perto
  // Cada gráfico mostra só os seus valores: tráfego (download/upload) ou sinal (RX e estado)
  card.querySelectorAll(".graf-svg").forEach((svg) => {
    const eTrafego = /(^|,)down(,|$)/.test(svg.dataset.series || "");
    const box = svg.parentElement;
    const dica = document.createElement("div"); dica.className = "graf-dica"; box.appendChild(dica);
    const cur = svg.querySelector(".graf-cursor");
    svg.addEventListener("mousemove", (ev) => {
      const rc = svg.getBoundingClientRect(), W = 640, L = 62, R = 10;
      const px = ((ev.clientX - rc.left) / rc.width) * W;
      const t = ini + ((px - L) / (W - L - R)) * (fim - ini);
      let best = null;
      for (const p of pts) if (!best || Math.abs(Date.parse(p.t) - t) < Math.abs(Date.parse(best.t) - t)) best = p;
      if (!best || Math.abs(Date.parse(best.t) - t) > passoMs * 1.5) { dica.style.display = "none"; cur.style.display = "none"; return; }
      const bx = L + ((Date.parse(best.t) - ini) / (fim - ini)) * (W - L - R);
      cur.setAttribute("x1", bx); cur.setAttribute("x2", bx); cur.style.display = "";
      dica.innerHTML = `<b>${esc(new Date(best.t).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }))}</b><br>
        ${eTrafego ? `Download ${fmtBps(best.down)} · Upload ${fmtBps(best.up)}` : `RX ${fmtDbm(best.rx)} · ${ST_NOME[best.st] || best.st}`}`;
      dica.style.display = "block";
      const left = (bx / W) * rc.width;
      dica.style.left = `${Math.min(Math.max(left - 90, 0), rc.width - 180)}px`;
    });
    svg.addEventListener("mouseleave", () => { dica.style.display = "none"; cur.style.display = "none"; });
  });
}

// ---------- Firmware: arquivos por modelo e atualização ----------
const fmtSize = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.round(b / 1024) + " KB");

// Envia o arquivo com barra de progresso no quadro central
// Placa de hardware = primeira palavra do HardwareVersion (ex.: "XX530vV2 v2.0 00000000" -> "XX530vV2")
const hwBoard = (hw) => String(hw || "").trim().split(/\s+/)[0] || "";

function uploadFirmware(file, model, hardware, version) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const qs = new URLSearchParams({ model, hardware, version, filename: file.name });
    xhr.open("POST", "/api/firmware/upload?" + qs);
    xhr.setRequestHeader("X-Requested-With", "portal");
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    showLoading("Enviando firmware… 0%");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) $("#overlay-msg").textContent = `Enviando firmware… ${Math.round((e.loaded / e.total) * 100)}%`;
    };
    xhr.onload = () => {
      hideLoading();
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status === 401) { location.href = "/login.html"; return; }
      xhr.status < 300 ? resolve(data) : reject(new Error(data.error || "Falha no envio (HTTP " + xhr.status + ")"));
    };
    xhr.onerror = () => { hideLoading(); reject(new Error("Falha de conexão no envio")); };
    xhr.send(file);
  });
}

async function pageFirmware() {
  const { files, models, hardware, maxMb } = await api("/firmware");
  const folders = {};
  for (const m of models) folders[m] = [];
  for (const f of files) (folders[f.model] = folders[f.model] || []).push(f);
  const boards = [...new Set(hardware.map((h) => h.hardware).filter((h) => h !== "?"))].sort();
  const boardsOf = (m) => hardware.filter((h) => h.model === m);
  view.innerHTML = `
    <div class="page-head"><h1>Firmware</h1><span class="muted">${files.length} arquivo(s) no servidor do GenieACS</span></div>
    <div class="card" style="margin-bottom:16px">
      <h2>Enviar firmware</h2>
      <form id="fw-form" class="fw-form">
        <label>Modelo (pasta)
          <input id="fw-model" list="fw-models" required placeholder="ex.: XX530v" value="${esc(models[0] || "")}">
          <datalist id="fw-models">${models.map((m) => `<option value="${esc(m)}">`).join("")}</datalist></label>
        <label>Hardware(s) aceito(s)
          <input id="fw-hw" list="fw-hws" required placeholder="ex.: XX530vV2, XX530v" pattern="[A-Za-z0-9._\\-]{1,40}( *[,;] *[A-Za-z0-9._\\-]{1,40})*">
          <datalist id="fw-hws">${boards.map((h) => `<option value="${esc(h)}">`).join("")}</datalist></label>
        <label>Versão<input id="fw-version" required placeholder="ex.: 0.5.0 Build 251104"></label>
        <label>Arquivo (até ${maxMb} MB)<input id="fw-file" type="file" required accept=".bin,.img,.w,.fw,.tar,.gz,.zip"></label>
        <button class="btn primary" type="submit">Enviar</button>
      </form>
      <p class="muted" style="margin:10px 0 0">Use só o firmware oficial do fabricante. Informe os hardwares (primeira palavra do campo
        "Hardware" do equipamento) que aceitam o arquivo, separados por vírgula. O portal só oferece o arquivo a esses equipamentos.
        O texto do hardware vem do firmware: o XX530v no 0.2.0 informa <b>XX530v</b> e passa a informar <b>XX530vV2</b> depois de
        atualizado, então os arquivos XX530vV2v2 valem para <b>XX530vV2, XX530v</b>.</p>
    </div>
    ${Object.keys(folders).sort().map((m) => `
      <div class="card" style="margin-bottom:12px">
        <div class="card-head"><h2>📁 ${esc(m)}</h2><span class="muted">${folders[m].length} arquivo(s)</span></div>
        ${boardsOf(m).length ? `<p class="muted" style="margin:0 0 10px">Equipamentos por hardware: ${boardsOf(m).map((h) =>
          `<b>${esc(h.hardware)}</b> ${h.count} (${Object.entries(h.versions).sort((a, b) => b[1] - a[1]).map(([v, n]) => `${esc(v.split(" ")[0])}: ${n}`).join(", ")})`).join(" · ")}</p>` : ""}
        ${folders[m].length ? `<div class="table-wrap"><table>
          <thead><tr><th>Arquivo</th><th>Hardware</th><th>Versão</th><th>Tamanho</th><th>Enviado</th><th></th></tr></thead>
          <tbody>${folders[m].map((f) => `<tr>
            <td><code>${esc(f.name.replace(/^[^/]*\//, ""))}</code></td>
            <td>${f.hardware.length ? esc(f.hardware.join(", ")) : `<span style="color:var(--bad)">não informado</span>`}</td>
            <td>${esc(f.version || "—")}</td>
            <td>${fmtSize(f.size)}</td><td title="${esc(fmtDate(f.uploadedAt))}">${timeAgo(f.uploadedAt)}</td>
            <td style="white-space:nowrap"><button class="btn sm" data-fw-meta="${esc(f.name)}">Hardware / versão</button>
              <button class="btn sm danger" data-fw-del="${esc(f.name)}">Apagar</button></td></tr>`).join("")}</tbody>
        </table></div>` : `<div class="empty">Nenhum firmware para este modelo.</div>`}
      </div>`).join("")}`;

  $("#fw-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const file = $("#fw-file").files[0];
    if (!file) return;
    if (file.size > maxMb * 1048576) return toast(`Arquivo maior que ${maxMb} MB.`, true);
    try {
      await uploadFirmware(file, $("#fw-model").value.trim(), $("#fw-hw").value.trim(), $("#fw-version").value.trim());
      toast("Firmware enviado ao servidor.");
      route(true);
    } catch (ex) { toast(ex.message, true); }
  });
  view.querySelectorAll("[data-fw-meta]").forEach((b) => b.addEventListener("click", async () => {
    const f = files.find((x) => x.name === b.dataset.fwMeta);
    if (!f) return;
    const opts = boardsOf(f.model).map((h) => h.hardware).filter((h) => h !== "?").join(", ");
    const hw = prompt(`Hardwares que aceitam este firmware, separados por vírgula:\n${f.name}\n\nHardwares do modelo ${f.model}: ${opts || "—"}`, f.hardware.join(", "));
    if (hw === null) return;
    const version = prompt("Versão do firmware (como aparece no equipamento depois de atualizado):", f.version || "");
    if (version === null) return;
    try {
      await api("/firmware/meta", { method: "POST", body: { name: f.name, hardware: hw.trim(), version: version.trim() }, loading: "Salvando…" });
      toast("Firmware atualizado.");
      route(true);
    } catch (e) { toast(e.message, true); }
  }));
  view.querySelectorAll("[data-fw-del]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm(`Apagar o firmware ${b.dataset.fwDel} do servidor?`)) return;
    try {
      await api("/firmware/" + enc(b.dataset.fwDel), { method: "DELETE", loading: "Apagando firmware…" });
      toast("Firmware apagado.");
      route(true);
    } catch (e) { toast(e.message, true); }
  }));
}

// "0.6.0 3.1.10 v60dc.0 Build 251231 Rel.46203n" -> { ver: [0,6,0], line: "3.1.10", build: "251231" }
function fwParse(v) {
  const s = String(v || "").replace(/^V\d+\s+/i, "");
  const p = s.split(/\s+/);
  return {
    ver: (p[0] || "").split(".").map(Number),
    line: /^\d+\.\d+\.\d+$/.test(p[1] || "") ? p[1] : "",
    build: (s.match(/Build\s+(\d+)/i) || [])[1] || "",
  };
}
const fwCmp = (a, b) => { for (let i = 0; i < 3; i++) { const x = (a[i] || 0) - (b[i] || 0); if (x) return x; } return 0; };

// Janela de escolha do firmware (lista com versão, linha, tamanho e avisos). Resolve com o arquivo ou null.
function pickFirmware(d, files) {
  const cur = fwParse(d.software);
  const items = files
    .map((f) => ({ f, p: fwParse(f.version) }))
    .sort((a, b) => fwCmp(b.p.ver, a.p.ver));
  const newest = items.length ? items[0].f : null;
  const info = (it) => {
    const same = it.p.build && it.p.build === cur.build && fwCmp(it.p.ver, cur.ver) === 0;
    const older = !same && fwCmp(it.p.ver, cur.ver) < 0;
    const otherLine = !same && cur.line && it.p.line && it.p.line !== cur.line;
    return { same, older, otherLine };
  };
  // Sugestão: a mais nova da mesma linha do equipamento; senão a mais nova
  const sameLine = items.find((it) => { const i = info(it); return !i.same && !i.older && !i.otherLine; });
  const suggested = (sameLine || items.find((it) => !info(it).same) || {}).f;

  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.className = "fw-dialog";
    dlg.innerHTML = `
      <form method="dialog">
        <h2>Atualizar firmware</h2>
        <p class="muted" style="margin:0 0 14px">${esc(d.ssid || d.serial)} · ${esc(d.model)}</p>
        <dl class="kv fw-cur">
          <dt>Firmware atual</dt><dd><b>${esc(d.software || "?")}</b></dd>
          <dt>Hardware</dt><dd>${esc(d.hardware || "?")}</dd>
        </dl>
        <div class="fw-list" role="radiogroup" aria-label="Firmware">
          ${items.map((it, i) => {
            const n = info(it);
            const tags = [
              n.same ? `<span class="fw-tag">instalada</span>` : "",
              it.f === newest && !n.same ? `<span class="fw-tag good">mais nova</span>` : "",
              it.f === suggested ? `<span class="fw-tag brand">sugerida</span>` : "",
              n.older ? `<span class="fw-tag warn">mais antiga</span>` : "",
              n.otherLine ? `<span class="fw-tag warn">outra linha (${esc(it.p.line)})</span>` : "",
            ].join("");
            return `<label class="fw-item${n.same ? " disabled" : ""}">
              <input type="radio" name="fw" value="${i}" ${n.same ? "disabled" : ""} ${it.f === suggested ? "checked" : ""}>
              <span class="fw-body">
                <span class="fw-ver">${esc(it.f.version || "?")}</span>
                <span class="fw-tags">${tags}</span>
                <span class="fw-file">${esc(it.f.name.replace(/^[^/]*\//, ""))} <span class="fw-size">· ${fmtSize(it.f.size)}</span></span>
                ${n.otherLine ? `<span class="fw-note">Saltos para outra linha podem ser recusados (a 0.2.0 recusou a 0.8.0 3.2.2 e aceitou a 0.6.0 3.1.10). Se recusar, atualize antes para a mais nova da linha ${esc(cur.line)}.</span>` : ""}
              </span>
            </label>`;
          }).join("")}
        </div>
        <ul class="fw-warn">
          <li>O roteador baixa o arquivo, grava e reinicia: o cliente fica alguns minutos sem internet.</li>
          <li>Não desligue nem reinicie durante a atualização (o Reiniciar fica bloqueado por 10 min).</li>
          <li>Confira depois se o login IPoE no ${esc(SISTEMA)}/BNG continua funcionando (a atualização pode trocar o MAC).</li>
          <li>Se o roteador recusar o arquivo, o portal não repete sozinho.</li>
        </ul>
        <div class="fw-actions">
          <button class="btn" value="cancel" type="submit">Cancelar</button>
          <button class="btn primary" value="ok" type="submit" id="fw-ok">Atualizar</button>
        </div>
      </form>`;
    document.body.appendChild(dlg);
    const okBtn = dlg.querySelector("#fw-ok");
    const sync = () => { okBtn.disabled = !dlg.querySelector("input[name=fw]:checked"); };
    dlg.addEventListener("change", sync);
    sync();
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close("cancel"); });
    dlg.addEventListener("close", () => {
      const sel = dlg.querySelector("input[name=fw]:checked");
      const f = dlg.returnValue === "ok" && sel ? items[Number(sel.value)].f : null;
      dlg.remove();
      resolve(f);
    });
    dlg.showModal();
  });
}

// Botão "Atualizar firmware" na página do dispositivo
function bindFirmwareUpgrade(id, d) {
  const btn = $("#fw-upgrade");
  if (!btn) return;
  btn.addEventListener("click", async () => {
    let all;
    try { all = (await api("/firmware")).files.filter((f) => f.model === d.model); } catch (e) { return toast(e.message, true); }
    if (!all.length) return toast(`Não há firmware na pasta ${d.model}. Envie em Firmware.`, true);
    const board = hwBoard(d.hardware);
    if (!board) return toast("Não foi possível ler o hardware deste equipamento. Clique em \"Atualizar agora\" e tente de novo.", true);
    // Só arquivos que aceitam este hardware: firmware de outra linha o roteador recusa (9010)
    const files = all.filter((f) => f.hardware.includes(board));
    if (!files.length) {
      const outros = [...new Set(all.flatMap((f) => (f.hardware.length ? f.hardware : ["não informado"])))].join(", ");
      return toast(`Não há firmware para o hardware ${board} (${d.hardware}). Os arquivos da pasta ${d.model} são do hardware: ${outros}. Envie o firmware certo em Firmware.`, true);
    }
    const f = await pickFirmware(d, files);
    if (!f) return;
    try {
      const r = await api(`/devices/${enc(id)}/firmware`, { method: "POST", body: { file: f.name }, loading: "Enviando comando de atualização…" });
      toast(r.done ? "Atualização iniciada: o roteador vai baixar o firmware e reiniciar. Acompanhe o resultado ao lado da versão."
        : "Equipamento não respondeu agora; a atualização fica na fila até o próximo inform.");
      setTimeout(() => route(true), 2500);
    } catch (e) { toast(e.message, true); }
  });
}

// Linha com o resultado da última atualização de firmware (ao lado da versão)
function fwJobLine(j) {
  if (!j || !j.status) return "";
  const quando = timeAgo(j.updatedAt || j.at);
  if (j.status === "enviado") return `<div class="muted" style="margin-top:4px">⏳ Atualização para ${esc(j.to || "?")} enviada ${timeAgo(j.at)} por ${esc(j.user || "")}</div>`;
  if (j.status === "concluido") return `<div style="margin-top:4px;color:var(--good)">✅ Atualizado de ${esc(j.from || "?")} para ${esc(j.result || j.to || "?")} (${quando})</div>`;
  if (j.status === "recusado") return `<div style="margin-top:4px;color:var(--bad)">✕ O roteador recusou o firmware ${esc(j.to || "")} (${esc(j.code || "")}${j.message ? " " + esc(j.message) : ""}, ${quando}). Não será repetido automaticamente.</div>`;
  return "";
}

async function pageFaults() {
  const faults = await api("/faults");
  view.innerHTML = `
    <div class="page-head"><h1>Falhas</h1><span class="muted">${faults.length} ativa(s)</span></div>
    <div class="card">${faults.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Dispositivo</th><th>Canal</th><th>Código</th><th>Mensagem</th><th>Tentativas</th><th>Quando</th><th></th></tr></thead>
      <tbody>${faults.map((f) => `<tr>
        <td><a href="#/device/${enc(f.device)}">${esc(f.deviceName || f.device)}</a></td>
        <td>${esc(f.channel)}</td><td><span class="badge bad">${esc(f.code)}</span></td>
        <td class="wrap">${esc(f.message)}</td><td>${esc(f.retries)}</td>
        <td title="${esc(fmtDate(f.timestamp))}">${timeAgo(f.timestamp)}</td>
        <td><button class="btn sm" data-fault="${esc(f._id)}">Limpar</button></td></tr>`).join("")}</tbody>
    </table></div>` : `<div class="empty">Nenhuma falha ativa. 🎉</div>`}</div>`;
  view.querySelectorAll("[data-fault]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm("Limpar esta falha? O GenieACS tenta executar de novo no próximo inform.")) return;
    try {
      await api("/faults/" + enc(b.dataset.fault), { method: "DELETE", loading: "Limpando falha…" });
      toast("Falha limpa.");
      route(true);
    } catch (e) { toast(e.message, true); }
  }));
}

async function pageProvisions() {
  const list = await api("/provisions");
  view.innerHTML = `<div class="page-head"><h1>Provisions</h1><span class="muted">somente leitura</span></div>
    ${list.map((p) => `<div class="card" style="margin-bottom:12px"><details><summary>${esc(p._id)}</summary><pre class="script">${esc(p.script)}</pre></details></div>`).join("")}`;
}

async function pageVirtualParameters() {
  const list = await api("/virtual_parameters");
  view.innerHTML = `<div class="page-head"><h1>Virtual Parameters</h1><span class="muted">somente leitura</span></div>
    ${list.map((p) => `<div class="card" style="margin-bottom:12px"><details><summary>${esc(p._id)}</summary><pre class="script">${esc(p.script)}</pre></details></div>`).join("")}`;
}

async function pagePresets() {
  const list = await api("/presets");
  view.innerHTML = `<div class="page-head"><h1>Presets</h1><span class="muted">somente leitura</span></div>
    <div class="card"><div class="table-wrap"><table>
      <thead><tr><th>Nome</th><th>Canal</th><th>Eventos</th><th>Condição</th><th>Provisions</th></tr></thead>
      <tbody>${list.map((p) => `<tr>
        <td><b>${esc(p._id)}</b></td><td>${esc(p.channel || "")}</td>
        <td>${esc(Object.keys(p.events || {}).join(", ") || "todos")}</td>
        <td class="wrap"><code>${esc(p.precondition || "—")}</code></td>
        <td>${esc((p.configurations || []).map((c) => c.name).join(", "))}</td></tr>`).join("")}</tbody>
    </table></div></div>`;
}

// ---------- Backups ----------
const BK_TIPOS = { diario: "Diário", manual: "Manual", "pre-restauracao": "Antes de restaurar" };

async function pageBackups() {
  const r = await api("/backups");
  const list = r.backups || [];
  view.innerHTML = `<div class="page-head"><h1>Backups</h1></div>${secaoLocal(r.local)}${secaoAcs(r, list)}`;
  ligarBackupLocal(r.local);

  $("#bk-now")?.addEventListener("click", async () => {
    try {
      const b = await api("/backups", { method: "POST", loading: "Fazendo backup… (pode levar alguns minutos)" });
      toast(b.enviado ? `Backup feito e enviado ao FTP (${fmtSize(b.size)}).` : `Backup feito só no servidor do ACS. ${(b.avisos || []).join(" ")}`, !b.enviado);
      route(true);
    } catch (e) { toast(e.message, true); }
  });
  view.querySelectorAll("[data-bk-restore]").forEach((btn) => btn.addEventListener("click", () => restoreDialog(list.find((b) => b.name === btn.dataset.bkRestore))));
}

// Backup completo feito no servidor do ACS (e enviado ao FTP)
function secaoAcs(r, list) {
  const topo = (extra = "") => `<div class="page-head" style="margin-top:24px"><h2 style="margin:0">No servidor do ACS e no FTP</h2>${extra}</div>`;
  if (!r.configurado || r.erroAgente) {
    return topo() + `<div class="card"><div class="empty">${r.erroAgente ? `<span style="color:var(--bad)">${esc(r.erroAgente)}</span>`
      : "Não configurado neste portal. As cópias guardadas no portal, acima, funcionam sem ele."}</div></div>`;
  }
  return topo(`<span class="muted">${list.length} backup(s)</span>
      <button class="btn" id="bk-now" style="margin-left:auto" ${r.ocupado ? "disabled" : ""}>Fazer backup do ACS agora</button>`) + `
    <div class="card" style="margin-bottom:16px">
      <p style="margin:0">Backup automático todo dia às 02:00: banco do GenieACS (aparelhos, provisions, presets, firmwares),
        configuração do servidor e dados do portal (Wi-Fi guardado, firmwares, fotos). Os arquivos são criptografados.</p>
      <p class="muted" style="margin:8px 0 0">Destino: <b>${esc(r.destino || "não configurado (só cópia local no servidor do ACS)")}</b>
        ${r.erroDestino ? `<br><span style="color:var(--bad)">Erro ao listar o destino: ${esc(r.erroDestino)}</span>` : ""}
        ${r.ocupado ? `<br><b>Em andamento: ${esc(r.ocupado)}…</b>` : ""}</p>
    </div>
    <div class="card">${list.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Data</th><th>Tipo</th><th>Onde</th><th>Tamanho</th><th></th></tr></thead>
      <tbody>${list.map((b) => `<tr>
        <td>${esc(b.data)}</td><td>${esc(BK_TIPOS[b.tipo] || b.tipo)}</td>
        <td>${[b.remoto ? "FTP" : "", b.local ? "servidor do ACS" : ""].filter(Boolean).join(" + ")}</td>
        <td>${b.size ? fmtSize(b.size) : "—"}</td>
        <td><button class="btn sm" data-bk-restore="${esc(b.name)}">Restaurar…</button></td></tr>`).join("")}</tbody>
    </table></div>` : `<div class="empty">Nenhum backup ainda.</div>`}</div>`;
}

// Cópias guardadas no próprio portal: baixar, enviar, restaurar e apagar
const BKL_TIPOS = { diario: "Diário", manual: "Manual", "antes-de-restaurar": "Antes de restaurar", enviado: "Enviado" };

function secaoLocal(l) {
  const origem = (b) => (b.tipo === "enviado" && b.criado
    ? `<br><small class="muted">cópia de ${esc(new Date(b.criado).toLocaleString("pt-BR"))}${b.provedor ? ` · ${esc(b.provedor)}` : ""}</small>` : "");
  return `<div class="page-head"><h2 style="margin:0">Guardados no portal</h2><span class="muted">${l.backups.length} backup(s)</span>
      <span style="margin-left:auto;display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="bkl-enviar">Enviar arquivo…</button>
      <button class="btn primary" id="bkl-criar" ${l.ocupado ? "disabled" : ""}>Fazer backup agora</button></span>
      <input type="file" id="bkl-arq" accept=".gtbackup" hidden></div>
    <div class="card" style="margin-bottom:16px">
      <p style="margin:0">Todo dia às 3h o portal guarda uma cópia dos dados dele (OLTs, cópias das ONUs, Mapa da Rede, Wi-Fi guardado, fotos, usuários)
        e da configuração do ACS (provisions, presets e virtual parameters). Ficam os ${l.manterDiarios} diários mais novos; os manuais e os enviados ficam até você apagar.</p>
      <p class="muted" style="margin:8px 0 0">Estas cópias ficam neste mesmo servidor: <b>baixe uma de vez em quando</b> e guarde fora dele.
        A lista de aparelhos do ACS, os arquivos de firmware e o <code>.env</code> do portal não entram.</p>
      ${l.erroDiario ? `<p style="margin:8px 0 0;color:var(--bad)">A última cópia diária falhou: ${esc(l.erroDiario)}</p>` : ""}
      ${l.ocupado ? `<p style="margin:8px 0 0"><b>Em andamento: ${esc(l.ocupado)}…</b></p>` : ""}
    </div>
    <div class="card">${l.backups.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Data</th><th>Tipo</th><th>Conteúdo</th><th>Feito por</th><th>Tamanho</th><th></th></tr></thead>
      <tbody>${l.backups.map((b) => `<tr>
        <td>${esc(b.data)}${origem(b)}</td><td>${esc(BKL_TIPOS[b.tipo] || b.tipo)}</td>
        <td>${b.acs ? "Portal + configuração do ACS" : "Só o portal"}${b.aviso ? `<br><small style="color:var(--bad)">${esc(b.aviso)}</small>` : ""}</td>
        <td>${esc(b.por || "—")}</td><td>${fmtSize(b.tamanho)}</td>
        <td style="white-space:nowrap"><button class="btn sm" data-bkl-baixar="${esc(b.nome)}">Baixar…</button>
          <button class="btn sm" data-bkl-restaurar="${esc(b.nome)}">Restaurar…</button>
          <button class="btn sm" data-bkl-apagar="${esc(b.nome)}">Apagar</button></td></tr>`).join("")}</tbody>
    </table></div>` : `<div class="empty">Nenhum backup ainda.</div>`}</div>`;
}

function ligarBackupLocal(l) {
  const cada = (attr, fn) => view.querySelectorAll(`[data-bkl-${attr}]`).forEach((el) =>
    el.addEventListener("click", () => fn(l.backups.find((b) => b.nome === el.getAttribute(`data-bkl-${attr}`)))));
  $("#bkl-criar").addEventListener("click", async () => {
    try {
      const b = await api("/backups/locais", { method: "POST", loading: "Fazendo backup…" });
      toast(b.aviso ? `Backup do portal feito. ${b.aviso}` : `Backup feito (${fmtSize(b.tamanho)}).`, !!b.aviso);
      route(true);
    } catch (e) { toast(e.message, true); }
  });
  $("#bkl-enviar").addEventListener("click", () => $("#bkl-arq").click());
  $("#bkl-arq").addEventListener("change", async (ev) => {
    const f = ev.target.files[0];
    ev.target.value = "";
    if (!f) return;
    const senha = await senhaBackupDialog("Enviar backup", `Arquivo: ${f.name}`, "Enviar", false);
    if (senha) enviarBackup(f, senha);
  });
  cada("baixar", baixarBackup);
  cada("restaurar", restaurarLocalDialog);
  cada("apagar", async (b) => {
    if (!confirm(`Apagar o backup de ${b.data} (${BKL_TIPOS[b.tipo]})? Não dá para desfazer.`)) return;
    try {
      await api(`/backups/locais/${encodeURIComponent(b.nome)}`, { method: "DELETE", loading: "Apagando…" });
      toast("Backup apagado.");
      route(true);
    } catch (e) { toast(e.message, true); }
  });
}

// Pede a senha do arquivo; nova = escolhendo agora (digita duas vezes). Devolve null se cancelar
function senhaBackupDialog(titulo, texto, botao, nova) {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.className = "fw-dialog";
    const campo = (id, rotulo) => `<label style="display:flex;flex-direction:column;gap:4px;font-size:13px;margin-top:10px">${rotulo}
      <input type="password" id="${id}" autocomplete="new-password" maxlength="200" style="width:100%"></label>`;
    dlg.innerHTML = `<form method="dialog"><h2>${titulo}</h2><p class="muted" style="margin:0">${esc(texto)}</p>
      ${campo("bks-1", nova ? "Crie uma senha para o arquivo (mínimo 8 caracteres)" : "Senha do arquivo (a escolhida ao baixar)")}
      ${nova ? campo("bks-2", "Repita a senha") + `<p class="muted" style="font-size:12.5px;margin:12px 0 0">O arquivo tem senhas das OLTs e de Wi-Fi, por isso sai protegido.
        <b>Anote a senha:</b> sem ela o arquivo não abre, e ninguém consegue recuperar.</p>` : ""}
      <div class="fw-actions"><button class="btn" type="button" id="bks-x">Cancelar</button>
        <button class="btn primary" value="ok" type="submit" id="bks-ok" disabled>${botao}</button></div></form>`;
    document.body.appendChild(dlg);
    const v = (id) => dlg.querySelector(id).value;
    dlg.addEventListener("input", () => { dlg.querySelector("#bks-ok").disabled = v("#bks-1").length < 8 || (nova && v("#bks-1") !== v("#bks-2")); });
    dlg.querySelector("#bks-x").addEventListener("click", () => dlg.close("cancel"));
    dlg.addEventListener("close", () => { const s = dlg.returnValue === "ok" ? v("#bks-1") : null; dlg.remove(); resolve(s); });
    dlg.showModal();
  });
}

async function baixarBackup(b) {
  const senha = await senhaBackupDialog("Baixar backup", `${b.data} · ${BKL_TIPOS[b.tipo]}`, "Baixar", true);
  if (!senha) return;
  showLoading("Preparando o arquivo…");
  try {
    const res = await fetch(`/api/backups/locais/${encodeURIComponent(b.nome)}/baixar`, { method: "POST",
      headers: { "X-Requested-With": "portal", "Content-Type": "application/json" }, body: JSON.stringify({ senha }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await res.blob());
    a.download = b.nome.replace(/\.json\.gz$/, ".gtbackup");
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    hideLoading();
    toast("Backup baixado. Guarde o arquivo fora deste servidor e anote a senha.");
  } catch (e) { hideLoading(); toast(e.message, true); }
}

// Em pedaços de 512 KB (o nginx dos servidores já instalados limita o tamanho de cada pedido)
async function enviarBackup(f, senha) {
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, "0")).join("");
  const PED = 512 * 1024;
  showLoading("Enviando o arquivo…");
  try {
    if (!f.size) throw new Error("Arquivo vazio.");
    for (let i = 0; i < f.size; i += PED) {
      $("#overlay-msg").textContent = `Enviando o arquivo… ${Math.round((i / f.size) * 100)}%`;
      const res = await fetch("/api/backups/locais/envio?" + new URLSearchParams({ id, inicio: i }), { method: "POST",
        headers: { "X-Requested-With": "portal", "Content-Type": "application/octet-stream" }, body: f.slice(i, i + PED) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    }
    $("#overlay-msg").textContent = "Conferindo o arquivo…";
    await api("/backups/locais/envio/concluir", { method: "POST", body: { id, senha }, loading: false });
    hideLoading();
    toast("Backup enviado e conferido. Para usar, clique em Restaurar na lista.");
    route(true);
  } catch (e) { hideLoading(); toast(e.message, true); }
}

function restaurarLocalDialog(b) {
  const dlg = document.createElement("dialog");
  dlg.className = "fw-dialog";
  const opt = (v, titulo, texto, extra) => `<label class="fw-item"><input type="radio" name="esc" value="${v}" ${extra}>
    <span class="fw-body"><span class="fw-ver">${titulo}</span><span class="muted" style="font-size:13px">${texto}</span></span></label>`;
  dlg.innerHTML = `<form method="dialog">
    <h2>Restaurar backup do portal</h2>
    <p class="muted" style="margin:0 0 14px">${esc(b.data)} · ${esc(BKL_TIPOS[b.tipo])}${b.provedor ? ` · ${esc(b.provedor)}` : ""}</p>
    <div class="fw-list">
      ${opt("portal", "Dados do portal", "OLTs, cópias das ONUs, Mapa da Rede, Wi-Fi guardado, fotos e nome do provedor. O portal reinicia. Não envia nada às OLTs nem aos roteadores.", "checked")}
      ${opt("acs", "Configuração do ACS", b.acs ? "Provisions, presets e virtual parameters voltam a ser os do backup e passam a valer para <b>todos os aparelhos</b>. O que foi criado depois do backup continua." : "Este backup não tem a configuração do ACS.", b.acs ? "" : "disabled")}
    </div>
    <label id="rl-users" style="display:block;margin-top:12px;font-size:13px"><input type="checkbox" id="rl-users-cb"> Restaurar também os usuários e senhas do portal</label>
    <p class="muted" style="font-size:12.5px;margin:14px 0 6px">Antes, o portal guarda uma cópia do estado atual ("Antes de restaurar"), para poder voltar.</p>
    <label style="display:flex;flex-direction:column;gap:4px;font-size:13px"><span>Digite <b>RESTAURAR</b> para confirmar</span>
      <input id="rl-conf" autocomplete="off" style="width:100%"></label>
    <div class="fw-actions"><button class="btn" type="button" id="rl-x">Cancelar</button>
      <button class="btn primary" value="ok" type="submit" id="rl-ok" disabled>Restaurar</button></div></form>`;
  document.body.appendChild(dlg);
  const escopo = () => dlg.querySelector("input[name=esc]:checked").value;
  const sync = () => {
    dlg.querySelector("#rl-users").style.display = escopo() === "portal" ? "block" : "none";
    dlg.querySelector("#rl-ok").disabled = dlg.querySelector("#rl-conf").value.trim().toUpperCase() !== "RESTAURAR";
  };
  dlg.addEventListener("input", sync);
  dlg.addEventListener("change", sync);
  dlg.querySelector("#rl-x").addEventListener("click", () => dlg.close("cancel"));
  dlg.addEventListener("close", async () => {
    const body = { escopo: escopo(), incluirUsuarios: dlg.querySelector("#rl-users-cb").checked, confirmacao: dlg.querySelector("#rl-conf").value };
    const ok = dlg.returnValue === "ok";
    dlg.remove();
    if (!ok) return;
    try {
      const r = await api(`/backups/locais/${encodeURIComponent(b.nome)}/restaurar`, { method: "POST", body, loading: "Restaurando…" });
      if (r.escopo === "portal") {
        toast(`Dados do portal restaurados (${r.gravados.length} arquivo(s)). O portal está reiniciando…`);
        setTimeout(() => location.reload(), 8000);
      } else {
        toast(r.itens ? `${r.itens} item(ns) da configuração do ACS restaurados.` : "A configuração do ACS já estava igual à do backup.");
        route(true);
      }
    } catch (e) { toast(e.message, true); }
  });
  dlg.showModal();
}

async function restoreDialog(b) {
  let devs = [];
  try { devs = await api("/devices"); } catch {}
  const dlg = document.createElement("dialog");
  dlg.className = "fw-dialog";
  const opt = (v, titulo, texto, checked = false) => `<label class="fw-item"><input type="radio" name="esc" value="${v}" ${checked ? "checked" : ""}>
    <span class="fw-body"><span class="fw-ver">${titulo}</span><span class="muted" style="font-size:13px">${texto}</span></span></label>`;
  dlg.innerHTML = `<form method="dialog">
    <h2>Restaurar backup</h2>
    <p class="muted" style="margin:0 0 14px">${esc(b.data)} · ${esc(BK_TIPOS[b.tipo] || b.tipo)}</p>
    <div class="fw-list">
      ${opt("aparelho", "Um aparelho", "Volta os dados de um aparelho no ACS (ex.: removido por engano). Não mexe no roteador.", true)}
      ${opt("config", "Configuração do ACS", "Provisions, presets, virtual parameters, firmwares e usuários do painel do GenieACS. Aparelhos não mudam.")}
      ${opt("portal", "Dados do portal", "Wi-Fi guardado, histórico e hardwares dos firmwares, fotos dos modelos. O portal reinicia.")}
      ${opt("tudo", "Tudo do ACS", "Substitui o banco inteiro do GenieACS pelo do backup. Mudanças feitas depois do backup se perdem.")}
    </div>
    <div id="rs-dev" style="margin-top:12px">
      <label style="display:flex;flex-direction:column;gap:4px;font-size:13px">ID do aparelho no ACS
        <input id="rs-id" list="rs-ids" placeholder="ex.: 0CEF15-XX530v-V256010000721" style="width:100%"></label>
      <datalist id="rs-ids">${devs.map((d) => `<option value="${esc(d.id)}">${esc(d.ssid || d.serial)}</option>`).join("")}</datalist>
    </div>
    <label id="rs-users" style="display:none;margin-top:12px;font-size:13px"><input type="checkbox" id="rs-users-cb"> Restaurar também os usuários e senhas do portal</label>
    <p class="muted" style="font-size:12.5px;margin:14px 0 6px">Antes de restaurar no ACS é feito um backup automático do estado atual ("Antes de restaurar").</p>
    <label style="display:flex;flex-direction:column;gap:4px;font-size:13px">Digite <b>RESTAURAR</b> para confirmar
      <input id="rs-conf" autocomplete="off" style="width:100%"></label>
    <div class="fw-actions">
      <button class="btn" value="cancel" type="submit">Cancelar</button>
      <button class="btn primary" value="ok" type="submit" id="rs-ok" disabled>Restaurar</button>
    </div></form>`;
  document.body.appendChild(dlg);
  const esc_ = () => dlg.querySelector("input[name=esc]:checked").value;
  const sync = () => {
    const e = esc_();
    dlg.querySelector("#rs-dev").style.display = e === "aparelho" ? "" : "none";
    dlg.querySelector("#rs-users").style.display = e === "portal" ? "block" : "none";
    dlg.querySelector("#rs-ok").disabled = dlg.querySelector("#rs-conf").value.trim().toUpperCase() !== "RESTAURAR"
      || (e === "aparelho" && !dlg.querySelector("#rs-id").value.trim());
  };
  dlg.addEventListener("input", sync);
  dlg.addEventListener("change", sync);
  sync();
  dlg.addEventListener("close", async () => {
    const body = {
      name: b.name, escopo: esc_(), aparelho: dlg.querySelector("#rs-id").value.trim(),
      incluirUsuarios: dlg.querySelector("#rs-users-cb").checked, confirmacao: dlg.querySelector("#rs-conf").value,
    };
    const ok = dlg.returnValue === "ok";
    dlg.remove();
    if (!ok) return;
    try {
      const r = await api("/backups/restore", { method: "POST", body, loading: "Restaurando… (pode levar alguns minutos)" });
      if (r.escopo === "portal") {
        toast(`Dados do portal restaurados (${r.gravados.length} arquivo(s)). O portal está reiniciando…`);
        setTimeout(() => location.reload(), 7000);
      } else {
        toast(r.escopo === "aparelho" ? `Aparelho ${r.aparelho} restaurado.` : "Restauração concluída. Os serviços do ACS foram reiniciados.");
        route(true);
      }
    } catch (e) { toast(e.message, true); }
  });
  dlg.showModal();
}

// ---------- OLTs: lista e página de cada OLT (abas Detalhes, Slots, Portas PON, Uplink, VLANs) ----------
// Versão do software pelo sysDescr do último teste (Huawei "...V800R015C00" -> R015; outros "V2.1.0")
function swDaOlt(o) {
  const d = ((o.ultimoTeste || {}).snmp || {}).descricao || "";
  const m = d.match(/V\d{3}(R\d{3})/i) || d.match(/\bV(\d+\.\d+(?:\.\d+)*)\b/i);
  return m ? m[1] : "";
}
// Situação da OLT pela última coleta: good / warn (atrasada) / bad (erro) / none (desligada ou nunca lida)
function oltSituacao(o, coleta) {
  if (!o.ativo) return ["none", "consulta desligada"];
  const c = ((coleta || {}).coletas || {})[o.id];
  if (!c) return ["none", "ainda não lida"];
  if (!c.ok) return ["bad", c.erro || "erro na leitura"];
  if (Date.now() - Date.parse(c.em) > 3 * (o.intervaloMin || 10) * 60000 + 120000) return ["warn", `sem leitura ${timeAgo(c.em)}`];
  return ["good", `lida ${timeAgo(c.em)}${c.via ? ` via ${c.via === "snmp" ? "SNMP" : "Telnet"}` : ""}`];
}
const fabricante = (o) => (o.tipoNome || o.tipo || "").split(" ")[0];
const OLT_ACAO = {
  testar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0V8ZM12 18v4"/></svg>',
  editar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  ligar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18.4 6.6a9 9 0 1 1-12.8 0M12 2v10"/></svg>',
  apagar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/></svg>',
};
const oltTesteHtml = (t) => !t ? `<span class="muted">não testada</span>` : `
  <div>${t.snmp && t.snmp.ok ? `<span class="badge good">SNMP ok</span> <span class="muted">${esc(t.snmp.nome || "")}</span>${t.snmp.aviso ? `<div><span class="badge warn">Modelo</span> ${esc(t.snmp.aviso)}</div>` : ""}` : `<span class="badge bad">SNMP</span> <span class="muted">${esc((t.snmp || {}).erro || "")}</span>`}</div>
  <div style="margin-top:4px">${t.telnet && t.telnet.ok ? `<span class="badge good">Telnet ok</span> <span class="muted"><code>${esc(t.telnet.prompt)}</code></span>${t.telnet.enable ? ` <span class="badge ${t.telnet.enable === "ok" ? "good" : "bad"}">enable ${t.telnet.enable === "ok" ? "ok" : ""}</span>${t.telnet.enable !== "ok" ? ` <span class="muted">${esc(t.telnet.enable)}</span>` : ""}` : ""}` : `<span class="badge bad">Telnet</span> <span class="muted">${esc((t.telnet || {}).erro || "")}</span>`}</div>
  <div class="muted" style="font-size:11.5px">${timeAgo(t.em)}</div>`;

// Ações da OLT (usadas na lista e na página da OLT)
async function oltAcao(acao, o, tipos, extra) {
  if (acao === "editar") return oltForm(o, tipos, extra);
  try {
    if (acao === "testar") {
      const r = await api(`/olts/${enc(o.id)}/testar`, { method: "POST", loading: "Testando SNMP e Telnet na OLT…" });
      toast(`SNMP: ${r.snmp.ok ? "ok" : "falhou"} · Telnet: ${r.telnet.ok ? "ok" : "falhou"}`, !(r.snmp.ok && r.telnet.ok));
    } else if (acao === "ligar") {
      if (o.ativo && !confirm(`Desligar a consulta da OLT ${o.descricao}?\n\nO portal para de ler esta OLT (ONUs, sinal e quedas) até ser ligada de novo. Nada muda na OLT.`)) return;
      await api(`/olts/${enc(o.id)}/ativo`, { method: "POST", body: { ativo: !o.ativo }, loading: o.ativo ? "Desligando…" : "Ligando…" });
      toast(o.ativo ? `Consulta da OLT ${o.descricao} desligada.` : `Consulta da OLT ${o.descricao} ligada: lida na próxima coleta (até 1 min).`);
    } else if (acao === "apagar") {
      if (!confirm(`Apagar a OLT ${o.descricao} (${o.ip}) do portal?\n\nIsso não mexe na OLT, só remove o cadastro.`)) return;
      await api(`/olts/${enc(o.id)}`, { method: "DELETE", loading: "Apagando…" });
      toast("OLT removida.");
      if (location.hash.startsWith("#/olt/")) { location.hash = "#/olts"; return; }
    } else if (acao === "coletar") {
      // Lista de ids (ONUs/importar), a OLT da página, ou nenhuma = todas (botão da lista de OLTs)
      const ids = Array.isArray(extra) ? extra : o ? [o.id] : null;
      const qual = !ids ? "de todas as OLTs" : ids.length === 1 ? "da OLT" : `de ${ids.length} OLTs`;
      await api("/olts/coletar", { method: "POST", body: ids ? { olts: ids } : {}, loading: `Lendo as ONUs ${qual} (pode levar alguns minutos)…` });
      toast("Leitura concluída.");
    }
    route(true);
  } catch (e) { toast(e.message, true); }
}

let oltFiltro = { q: "", st: "", fab: "" };
async function pageOlts() {
  const { olts, tipos, coleta, intervalos, rxTelnetTipos } = await api("/olts");
  const extra = { intervalos, rxTelnetTipos };
  const status = (coleta || {}).status || {};
  const fabs = [...new Set(olts.map(fabricante))].sort();
  view.innerHTML = `
    <div class="page-head"><h1>OLTs</h1><span class="muted">${olts.length} cadastrada(s)</span>
      <button class="btn" id="olt-coletar" style="margin-left:auto">Ler ONUs agora</button>
      <button class="btn primary" id="olt-nova">+ Cadastrar OLT</button></div>
    <div class="card olt-filtros">
      <label>Buscar<input type="search" id="olt-q" placeholder="Nome, IP, porta, modelo" value="${esc(oltFiltro.q)}"></label>
      <label>Situação<select id="olt-st">${[["", "Todas"], ["good", "Lida (ok)"], ["warn", "Leitura atrasada"], ["bad", "Com erro"], ["none", "Desligada / não lida"]].map(([v, n]) => `<option value="${v}" ${oltFiltro.st === v ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      <label>Fabricante<select id="olt-fab"><option value="">Todos</option>${fabs.map((f) => `<option ${oltFiltro.fab === f ? "selected" : ""}>${esc(f)}</option>`).join("")}</select></label>
      <button class="btn sm" id="olt-limpar">✕ Limpar filtros</button>
    </div>
    <div class="card">${olts.length ? `<div class="table-wrap"><table class="olt-tab">
      <thead><tr><th></th><th>Nº</th><th title="Situação da última leitura">●</th><th>Nome</th><th>IP</th><th>Telnet</th><th>SNMP</th><th>Modelo</th><th>Versão</th><th>ONUs online</th><th>Temp.</th><th>Ligada há</th><th style="text-align:right">Ações</th></tr></thead>
      <tbody id="olt-corpo"></tbody></table></div>
      <p class="muted" id="olt-vazio" hidden style="margin:14px 0 0">Nenhuma OLT com esses filtros.</p>`
    : `<div class="empty">Nenhuma OLT cadastrada.</div>`}
      <p class="muted" style="font-size:12px;margin:12px 0 0">O portal lê as OLTs por SNMP e Telnet (dying gasp, LOS, sinal). Senha e community ficam criptografadas no servidor e não aparecem na tela.
        Clique na OLT para ver placas, portas PON, uplinks e VLANs.</p></div>`;
  const linhas = olts.map((o, i) => {
    const [nivel, txt] = oltSituacao(o, coleta);
    const c = o.ativo ? ((coleta || {}).coletas || {})[o.id] : null;
    const s = o.ativo ? status[o.id] || {} : {};
    const pct = c && c.ok && c.onus ? Math.round((c.online / c.onus) * 100) : null;
    const tNivel = s.temp == null ? "" : s.nivel || "";
    return { o, nivel, busca: `${o.descricao} ${o.ip} ${o.telnetPorta} ${o.snmpPorta} ${o.tipoNome}`.toLowerCase(), html: `
      <tr class="click ${o.ativo ? "" : "olt-desligada"}" data-olt="${esc(o.id)}">
        <td><a class="btn sm primary" href="#/olt/${enc(o.id)}">Ver</a></td>
        <td class="muted">${i + 1}</td>
        <td><span class="olt-dot ${nivel}" title="${esc(txt)}"></span></td>
        <td><b>${esc(o.descricao)}</b>${!o.ativo ? ` <span class="badge">desligada</span>` : ""}</td>
        <td><code>${esc(o.ip)}</code></td><td>${o.telnetPorta}</td><td>${o.snmpPorta}</td>
        <td>${esc(o.tipoNome)}</td><td>${esc(swDaOlt(o)) || `<span class="muted">—</span>`}</td>
        <td>${pct != null ? `<div class="olt-carga ${pct < 75 ? "bad" : pct < 90 ? "warn" : "good"}" title="${c.energia} sem energia · ${c.fibra} sem fibra · ${c.onus - c.online - c.energia - c.fibra} outros"><span><b>${c.online}</b>/${c.onus}</span><i><u style="width:${pct}%"></u></i></div>`
          : c && !c.ok ? `<span class="olt-err" title="${esc(c.erro || "")}">erro na leitura</span>` : `<span class="muted">—</span>`}</td>
        <td>${s.temp != null ? `<span class="olt-temp ${tNivel}">${Math.round(s.temp)}°C</span>` : `<span class="muted">—</span>`}</td>
        <td>${s.ligadoSeg != null ? `<span class="olt-up">${fmtLigada(s.ligadoSeg)}</span>` : c && c.ligadoSeg != null ? `<span class="olt-up">${fmtLigada(c.ligadoSeg)}</span>` : `<span class="muted">—</span>`}</td>
        <td class="olt-acoes">
          <button class="ico-btn" data-acao="testar" data-id="${esc(o.id)}" title="Testar SNMP e Telnet">${OLT_ACAO.testar}</button>
          <button class="ico-btn" data-acao="editar" data-id="${esc(o.id)}" title="Editar cadastro">${OLT_ACAO.editar}</button>
          <button class="ico-btn ${o.ativo ? "" : "off"}" data-acao="ligar" data-id="${esc(o.id)}" title="${o.ativo ? "Desligar a consulta" : "Ligar a consulta"}">${OLT_ACAO.ligar}</button>
          <button class="ico-btn danger" data-acao="apagar" data-id="${esc(o.id)}" title="Apagar do portal">${OLT_ACAO.apagar}</button></td></tr>` };
  });
  const desenhar = () => {
    const corpo = $("#olt-corpo");
    if (!corpo) return;
    const q = oltFiltro.q.trim().toLowerCase();
    const vis = linhas.filter((x) => (!q || x.busca.includes(q)) && (!oltFiltro.st || x.nivel === oltFiltro.st) && (!oltFiltro.fab || fabricante(x.o) === oltFiltro.fab));
    corpo.innerHTML = vis.map((x) => x.html).join("");
    $("#olt-vazio").hidden = vis.length > 0;
  };
  desenhar();
  if (olts.length) {
    $("#olt-q").addEventListener("input", (e) => { oltFiltro.q = e.target.value; desenhar(); });
    $("#olt-st").addEventListener("change", (e) => { oltFiltro.st = e.target.value; desenhar(); });
    $("#olt-fab").addEventListener("change", (e) => { oltFiltro.fab = e.target.value; desenhar(); });
    $("#olt-limpar").addEventListener("click", () => { oltFiltro = { q: "", st: "", fab: "" }; route(true); });
  }
  $("#olt-nova").addEventListener("click", () => oltForm(null, tipos, extra));
  $("#olt-coletar").addEventListener("click", () => oltAcao("coletar"));
  const corpo = $("#olt-corpo");
  if (corpo) corpo.addEventListener("click", (e) => {
    const b = e.target.closest("[data-acao]");
    if (b) return oltAcao(b.dataset.acao, olts.find((o) => o.id === b.dataset.id), tipos, extra);
    const tr = e.target.closest("tr[data-olt]");
    if (tr && !e.target.closest("a,button")) location.hash = "#/olt/" + enc(tr.dataset.olt);
  });
}

// ---------- ONUs de todas as OLTs ----------
// Lista da última coleta das OLTs (o portal não abre sessão na OLT ao abrir a página): situação, descrição,
// SN/MAC, OLT + posição (slot/porta:ONU) e sinal. Filtros e páginas de 100 no servidor.
// Data da autorização da ONU: exata (Autorizar do portal), vista pela coleta, ou "antes de" (já estava na 1ª coleta)
const dia = (iso) => new Date(iso).toLocaleDateString("pt-BR");
function autorizadaTxt(x, longo = false) {
  if (!x || !x.desde) return "";
  if (!longo) return dia(x.desde); // lista de ONUs: só a data (o resto fica na dica do mouse)
  if (x.desdeAprox) return `antes de ${dia(x.desde)}`;
  const quando = longo ? fmtDate(x.desde) : dia(x.desde);
  return x.autorizadaPor ? `${quando} por ${x.autorizadaPor}` : `${quando}${longo ? " (vista pela 1ª vez na OLT)" : ""}`;
}
const autorizadaDica = (x) => !x || !x.desde ? "Ainda sem data (aparece na próxima leitura da OLT)"
  : x.desdeAprox ? "A ONU já estava na OLT na primeira leitura com esta informação: a data real é anterior"
  : x.autorizadaPor ? `Autorizada pelo portal em ${fmtDate(x.desde)}` : `Vista pela primeira vez nesta posição da OLT em ${fmtDate(x.desde)} (autorizada fora do portal)`;

let onuFiltro = { q: "", olt: "", pon: "", estado: "", sinal: "", ordem: "", pagina: 1 };
const ONU_ESTADO = {
  online: ["good", "Online"],
  energia: ["warn", "Sem energia (dying gasp)"],
  fibra: ["bad", "Sem sinal na fibra (LOS)"],
  offline: ["none", "Offline"],
};
const ONU_ICO = {
  online: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
  energia: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0V8ZM12 18v4"/></svg>',
  fibra: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 17H7A5 5 0 0 1 7 7h2M15 7h2a5 5 0 0 1 4 8M8 12h3M3 3l18 18"/></svg>',
  offline: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>',
};
const onuBarras = (nivel) => `<span class="onu-barras ${nivel}">${[1, 2, 3, 4].map((i) => `<i style="height:${i * 25}%"></i>`).join("")}</span>`;

// Marcas com Resync pelo portal (lib/oltregistro.js)
const RESYNC_TIPOS = /^(huawei_|vsol$|vsol_gpon$|zte$|nokia$|fh_an5516)/; // FiberHome: reenvia a VLAN e reinicia a ONU; V-SOL GPON: reaplica os perfis e reinicia a ONU; Nokia: "Reenviar configuração" (não apaga a ONT)
// Índice da ONU: "F/S/P:ID" (Huawei/ZTE), "0/1:ID" (V-SOL) ou "1/1/1/2/5" (Nokia: rack/shelf/slot/PON/ONT)
const RESYNC_INDEX = /^\d+\/\d+(\/\d+)?:\d+$|^\d+\/\d+\/\d+\/\d+\/\d+$/;
// Remover ONU da OLT (só administrador): Cianet/C-DATA EPON pelo MAC (só offline); as outras pela posição (online ou não)
const REMOVER_TIPOS = /^(huawei_|vsol$|vsol_gpon$|zte$|nokia$|fh_an5516)/;
function onuBotaoRemover(x) {
  if (/^(cianet|cdata)_epon$/.test(x.oltTipo) && x.mac)
    return `<button class="btn sm danger" data-rmmac="${esc(x.olt)}|${esc(x.mac)}" title="Tira a ONU da OLT pelo MAC (só com a ONU offline)">Remover</button>`;
  if (REMOVER_TIPOS.test(x.oltTipo) && RESYNC_INDEX.test(x.index))
    return `<button class="btn sm danger" data-rmonu="${esc(x.olt)}|${esc(x.index)}|${esc(x.sn || x.mac || "")}" title="Apaga a autorização da ONU na OLT (a configuração fica guardada no servidor)">Remover</button>`;
  return `<button class="btn sm" disabled title="Remover ONU pelo portal ainda não é feito para este modelo de OLT (feito para Huawei, V-SOL, ZTE C610, Nokia, FiberHome AN5516, Cianet e C-DATA EPON)">Remover</button>`;
}
const indexParaFspId = (i) => (i.includes(":") ? i.split(":") : [i.replace(/\/\d+$/, ""), i.split("/").pop()]);
// Abas do menu ONUs (cada uma é uma página com endereço próprio)
const ONU_ABAS = [["onus", "ONUs"], ["registrar", "Registrar ONU"], ["restaurar", "Restaurar ONUs"]];
const onuAbas = (aba) => `<nav class="olt-abas">${ONU_ABAS.map(([k, n]) => `<a href="#/${k}" class="${k === aba ? "on" : ""}">${n}</a>`).join("")}</nav>`;
async function pageOnus() {
  const qs = new URLSearchParams(Object.entries(onuFiltro).filter(([, v]) => v !== "" && v != null));
  const r = await api("/onus?" + qs);
  onuFiltro.pagina = r.pagina;
  const c = r.contagem;
  const sel = (id, atual, ops) => `<select id="${id}">${ops.map(([v, n]) => `<option value="${esc(v)}" ${String(atual) === String(v) ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>`;
  const chip = (campo, v, cls, n, titulo) => `<button class="onu-chip ${cls} ${onuFiltro[campo] === v ? "on" : ""}" data-chip="${campo}" data-v="${v}" title="${esc(titulo)}">${n}</button>`;
  const ultima = Object.values(r.coletas || {}).filter((x) => x && x.ok).map((x) => x.em).sort().pop();
  const paginas = () => {
    if (r.paginas <= 1) return "";
    const p = r.pagina, ns = [...new Set([1, p - 2, p - 1, p, p + 1, p + 2, r.paginas])].filter((n) => n >= 1 && n <= r.paginas);
    return `<div class="onu-pag">${p > 1 ? `<button class="btn sm" data-pg="${p - 1}">‹</button>` : ""}${ns.map((n, i) => `${i && n - ns[i - 1] > 1 ? "<span>…</span>" : ""}<button class="btn sm ${n === p ? "primary" : ""}" data-pg="${n}">${n}</button>`).join("")}${p < r.paginas ? `<button class="btn sm" data-pg="${p + 1}">›</button>` : ""}</div>`;
  };
  const ini = r.filtradas ? (r.pagina - 1) * r.porPagina + 1 : 0, fim = Math.min(r.pagina * r.porPagina, r.filtradas);
  view.innerHTML = `${onuAbas("onus")}
    <div class="page-head"><h1>ONUs</h1><span class="muted">${r.todas} registrada(s) em ${r.olts.filter((o) => o.ativo).length} OLT(s) com consulta ligada${ultima ? ` · lidas ${timeAgo(ultima)}` : ""}</span>
      <button class="btn primary" id="onu-coletar" style="margin-left:auto" title="Lê agora as ONUs da OLT escolhida no filtro OLT (Todas = todas com consulta ligada)">${onuFiltro.olt ? "Importar desta OLT" : "Importar de todas as OLTs"}</button></div>
    <div class="card olt-filtros">
      <label>Buscar<input type="search" id="onu-q" placeholder="Descrição, SN, MAC, posição, cliente" value="${esc(onuFiltro.q)}"></label>
      <label>OLT${sel("onu-olt", onuFiltro.olt, [["", "Todas"], ...r.olts.map((o) => [o.id, o.descricao + (o.ativo ? "" : " (desligada)")])])}</label>
      ${onuFiltro.olt ? `<label>Porta PON${sel("onu-pon", onuFiltro.pon, [["", "Todas"], ...r.pons.map((p) => [p, p])])}</label>` : ""}
      <label>Ordem${sel("onu-ordem", onuFiltro.ordem, [["", "OLT e posição"], ["sinal", "Pior sinal primeiro"], ["desde", "Autorizadas mais recentes"]])}</label>
      <div class="onu-chips">
        ${chip("estado", "online", "good", `${ONU_ICO.online}${c.online}`, "Online")}
        ${chip("estado", "energia", "warn", `${ONU_ICO.energia}${c.energia}`, "Sem energia (dying gasp)")}
        ${chip("estado", "fibra", "bad", `${ONU_ICO.fibra}${c.fibra}`, "Sem sinal na fibra (LOS)")}
        ${chip("estado", "offline", "none", `${ONU_ICO.offline}${c.offline}`, "Offline (outro motivo)")}
        <span class="onu-sep"></span>
        ${chip("sinal", "good", "good", `${onuBarras("good")}${c.good}`, "Sinal bom. Medido na ONU: até -24 dBm. Medido na OLT (ZTE e Nokia): até -29 no módulo C+/C++, até -25 no B+")}
        ${chip("sinal", "warn", "warn", `${onuBarras("warn")}${c.warn}`, "Sinal no limite. Medido na ONU: -24 a -27 dBm. Medido na OLT (ZTE e Nokia): -29 a -32 no módulo C+/C++, -25 a -28 no B+")}
        ${chip("sinal", "bad", "bad", `${onuBarras("bad")}${c.bad}`, "Sinal ruim. Medido na ONU: abaixo de -27 dBm. Medido na OLT (ZTE e Nokia): abaixo de -32 no módulo C+/C++, abaixo de -28 no B+. Ou forte demais (saturação)")}
      </div>
      <button class="btn sm" id="onu-limpar">✕ Limpar filtros</button>
    </div>
    <div class="card">
      <div class="onu-topo">${paginas()}<b>${r.filtradas ? `${ini}-${fim} de ${r.filtradas} ONUs` : "Nenhuma ONU"}${r.filtradas !== r.todas ? ` <span class="muted">(filtrado de ${r.todas})</span>` : ""}</b></div>
      ${r.onus.length ? `<div class="table-wrap"><table class="olt-tab onu-tab">
        <thead><tr><th>Situação</th><th></th><th class="onu-desc"><div>Descrição</div></th><th>SN / MAC</th><th>OLT · posição</th><th>Autorizada</th><th>Sinal</th><th>Visto</th><th class="onu-acoes"></th></tr></thead>
        <tbody>${r.onus.map((x) => {
          const [cls, nome] = ONU_ESTADO[x.estado];
          const dica = nome + (x.estado !== "online" && (x.motivo || x.estadoOlt) ? ` — OLT: ${x.motivo || x.estadoOlt}` : "");
          const ap = x.aparelho, codCliente = x.cliente ? x.cliente.id : ap && ap.cliente;
          return `<tr ${ap ? `class="click" data-dev="${esc(ap.id)}"` : ""}>
            <td><span class="onu-st ${cls}" title="${esc(dica)}">${ONU_ICO[x.estado]}</span></td>
            <td>${ap ? `<a class="btn sm primary" href="#/device/${enc(ap.id)}" title="Abrir o aparelho no ACS">Ver</a>` : `<span class="muted" title="Nenhum aparelho do ACS ligado a esta ONU">—</span>`}</td>
            <td class="onu-desc" title="${esc(x.cliente ? x.cliente.nome : x.descricao || "")}">${x.cliente ? `<b>${esc(x.cliente.nome)}</b>${x.descricao ? `<div class="onu-end" title="Descrição na OLT">${esc(x.descricao)}</div>` : ""}` : x.descricao ? `<b>${esc(x.descricao)}</b>` : `<span class="muted">sem descrição</span>`}${x.endereco ? `<div class="onu-end" title="${esc(x.endereco)}">${esc(x.endereco)}</div>` : ""}${codCliente ? `<div class="muted" style="font-size:12px">cliente ${sgpClienteLink(codCliente)}</div>` : ""}</td>
            <td><code>${esc(x.sn || x.mac.replace(/(..)(?!$)/g, "$1:").toUpperCase() || "—")}</code>${x.modelo ? `<div class="muted" style="font-size:12px" title="Modelo ou versão que a ONU informa à OLT">${esc(x.modelo)}</div>` : ""}</td>
            <td><div>${esc(x.oltNome)}</div><code class="muted" title="slot/porta:ONU na OLT">${esc(x.index)}</code></td>
            <td style="font-size:12.5px;white-space:nowrap" title="${esc(autorizadaDica(x))}">${x.desde ? `<span class="${x.desdeAprox ? "muted" : ""}">${esc(autorizadaTxt(x))}</span>` : `<span class="muted">—</span>`}</td>
            <td>${x.sinal != null ? `<div class="onu-sinal ${x.nivel}" title="RX ${x.sinalLado === "olt" ? `da ONU medido na OLT${x.faixa.modulo ? ` (módulo ${esc(x.faixa.modulo)})` : ""}` : "na ONU"} · limite ${x.faixa.ruim} dBm${x.sinalEm ? ` · lido ${timeAgo(x.sinalEm)}` : ""}">${onuBarras(x.nivel)}<b>${String(x.sinal).replace(".", ",")}</b><small>dBm</small></div>`
              : `<span class="muted" title="${x.estado === "online" ? "A OLT não informou o sinal desta ONU" : "ONU fora do ar"}">—</span>`}</td>
            <td class="muted" style="font-size:12px">${x.visto ? timeAgo(x.visto) : ""}</td>
            <td class="onu-acoes">${RESYNC_TIPOS.test(x.oltTipo) && RESYNC_INDEX.test(x.index) ? `<button class="btn sm" data-resync="${esc(x.olt)}|${esc(x.index)}|${esc(x.sn || "")}" title="${/^fh_/.test(x.oltTipo) ? "Reenvia a VLAN à ONU e reinicia ela, sem apagá-la" : x.oltTipo === "vsol_gpon" ? "Reaplica os perfis e reinicia a ONU, sem apagá-la" : x.oltTipo === "nokia" ? "Manda para a OLT só o que falta na configuração da ONT, sem apagá-la" : "Apaga e cadastra de novo a ONU na OLT com a mesma configuração"}">${x.oltTipo === "nokia" ? "Reenviar" : "Resync"}</button>` : ""}${PERFIL === "admin" ? onuBotaoRemover(x) : ""}</td></tr>`;
        }).join("")}</tbody></table></div>
        <div class="onu-topo" style="margin-top:12px">${paginas()}</div>`
      : `<div class="empty">${c.total ? "Nenhuma ONU com esses filtros." : r.olts.length ? "Nenhuma ONU lida ainda. Clique em \"Importar de todas as OLTs\" (as OLTs também são lidas sozinhas a cada 5-20 min)." : `Nenhuma OLT cadastrada. <a href="#/olts">Cadastrar OLT</a>`}</div>`}
      <p class="muted" style="font-size:12px;margin:12px 0 0">As ONUs vêm da leitura automática das OLTs cadastradas (SNMP/Telnet). O sinal é o RX da ONU
        (Huawei, FiberHome, ZTE C220, V-SOL) ou o RX da ONU medido na OLT (ZTE C610, Nokia). Na Huawei, ZTE e FiberHome o sinal é lido em rodízio
        (alguns segundos por leitura, para não sobrecarregar a OLT) e pode ter até 1-2 h: passe o mouse no sinal para ver a hora.
        O nome do cliente vem do ${esc(SISTEMA)} (procurado aos poucos, em segundo plano) ou, se já estiver escrito na OLT, da descrição da ONU.</p>
    </div>`;
  const aplicar = (mud) => { Object.assign(onuFiltro, mud, mud.pagina ? {} : { pagina: 1 }); route(true); };
  let t;
  $("#onu-q").addEventListener("input", (e) => { clearTimeout(t); t = setTimeout(() => aplicar({ q: e.target.value }), 350); });
  $("#onu-olt").addEventListener("change", (e) => aplicar({ olt: e.target.value, pon: "" }));
  if ($("#onu-pon")) $("#onu-pon").addEventListener("change", (e) => aplicar({ pon: e.target.value }));
  $("#onu-ordem").addEventListener("change", (e) => aplicar({ ordem: e.target.value }));
  $("#onu-limpar").addEventListener("click", () => { onuFiltro = { q: "", olt: "", pon: "", estado: "", sinal: "", ordem: "", pagina: 1 }; route(true); });
  // Usa o filtro OLT da página: uma OLT ou todas as com consulta ligada
  $("#onu-coletar").addEventListener("click", () => {
    const ids = onuFiltro.olt ? [onuFiltro.olt] : r.olts.filter((o) => o.ativo).map((o) => o.id);
    if (onuFiltro.olt && !(r.olts.find((o) => o.id === onuFiltro.olt) || {}).ativo) return toast("A consulta desta OLT está desligada (ligue em OLTs).", true);
    if (!ids.length) return toast("Nenhuma OLT com consulta ligada.", true);
    oltAcao("coletar", null, null, ids);
  });
  view.querySelectorAll("[data-chip]").forEach((b) => b.addEventListener("click", () => aplicar({ [b.dataset.chip]: onuFiltro[b.dataset.chip] === b.dataset.v ? "" : b.dataset.v })));
  view.querySelectorAll("[data-rmmac]").forEach((b) => b.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const [olt, mac] = b.dataset.rmmac.split("|");
    regPlano({ acao: "remover_mac", olt, mac }, () => route(true));
  }));
  view.querySelectorAll("[data-rmonu]").forEach((b) => b.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const [olt, index, sn] = b.dataset.rmonu.split("|"), [fsp, id] = indexParaFspId(index);
    regPlano({ acao: "remover", olt, fsp, id: Number(id), sn }, () => route(true));
  }));
  view.querySelectorAll("[data-resync]").forEach((b) => b.addEventListener("click", () => {
    const [olt, index, sn] = b.dataset.resync.split("|"), [fsp, id] = indexParaFspId(index);
    regPlano({ acao: "resync", olt, fsp, id: Number(id), sn }, () => route(true));
  }));
  view.querySelectorAll("[data-pg]").forEach((b) => b.addEventListener("click", () => { aplicar({ pagina: Number(b.dataset.pg) }); view.scrollIntoView(); }));
  // Foco volta para a busca depois de filtrar (a página é redesenhada)
  if (onuFiltro.q) { const i = $("#onu-q"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
}

// Caixa "OLTs ▾" com busca e "Selecionar todas" (Registrar ONU e Importar ONUs). itens: [{ id, nome, tipoNome, off }].
// A escolha fica no navegador (chave). aoFechar(sel, mudou) roda quando a caixa fecha. Devolve () => escolha atual.
function oltPick(pick, itens, chave, aoFechar, vazio = []) {
  const painel = pick.querySelector(".reg-pick-painel"), ok = itens.filter((o) => !o.off);
  let sel;
  try { sel = JSON.parse(localStorage.getItem(chave)); } catch { sel = null; }
  sel = (Array.isArray(sel) ? sel : vazio).filter((id) => ok.some((o) => o.id === id));
  painel.innerHTML = `<input type="search" class="reg-pick-busca" placeholder="Buscar OLT">
    <label class="reg-pick-item reg-pick-todas"><input type="checkbox" data-todas> <b>Selecionar todas</b> <span class="muted">(${ok.length})</span></label>
    <div class="reg-pick-lista">${itens.map((o) => `<label class="reg-pick-item${o.off ? " off" : ""}" data-nome="${esc(o.nome.toLowerCase())}"${o.off ? ` title="${esc(o.off)}"` : ""}>
      <input type="checkbox" value="${esc(o.id)}"${o.off ? " disabled" : ""}> <span>${esc(o.nome)}</span> <span class="muted">${esc(o.tipoNome || "")}</span></label>`).join("")}</div>`;
  const caixas = [...painel.querySelectorAll(".reg-pick-lista input")], todasCx = painel.querySelector("[data-todas]");
  const rotulo = () => {
    caixas.forEach((c) => { c.checked = sel.includes(c.value); });
    todasCx.checked = sel.length === ok.length; todasCx.indeterminate = sel.length > 0 && sel.length < ok.length;
    pick.querySelector("summary").textContent = !sel.length ? "Escolher OLTs ▾" : sel.length === ok.length ? `Todas as OLTs (${sel.length}) ▾`
      : sel.length === 1 ? `${ok.find((o) => o.id === sel[0]).nome} ▾` : `${sel.length} OLTs ▾`;
  };
  rotulo();
  let mudou = false;
  painel.addEventListener("change", (e) => {
    if (e.target.matches("[data-todas]")) sel = e.target.checked ? ok.map((o) => o.id) : [];
    else if (e.target.matches(".reg-pick-lista input")) sel = caixas.filter((c) => c.checked).map((c) => c.value);
    localStorage.setItem(chave, JSON.stringify(sel)); rotulo(); mudou = true;
  });
  painel.querySelector(".reg-pick-busca").addEventListener("input", (e) => {
    const q = e.target.value.trim().toLowerCase();
    painel.querySelectorAll(".reg-pick-lista .reg-pick-item").forEach((l) => { l.style.display = !q || l.dataset.nome.includes(q) ? "" : "none"; });
  });
  pick.addEventListener("toggle", () => {
    if (pick.open) return painel.querySelector(".reg-pick-busca").focus();
    const m = mudou; mudou = false;
    if (aoFechar) aoFechar(sel, m);
  });
  document.addEventListener("click", function fora(e) {
    if (!document.body.contains(pick)) return document.removeEventListener("click", fora);
    if (pick.open && !pick.contains(e.target)) pick.open = false;
  });
  return () => sel;
}

// ---------- Registrar ONU (Huawei, V-SOL EPON, ZTE C610, FiberHome AN5516...): não autorizadas, Autorizar, Mover e Resync ----------
// Só as OLTs escolhidas na caixa "OLTs" são lidas (Telnet); a escolha fica guardada no navegador.
const REG_SEL = "registrar-olts";
async function pageRegistrar(params) {
  view.innerHTML = `${onuAbas("registrar")}<div class="page-head"><h1>Registrar ONU</h1><span class="muted">ONUs que pediram autorização nas OLTs (autofind)</span>
      <div class="reg-acoes"><details class="reg-pick" id="reg-pick"><summary class="btn">OLTs…</summary><div class="reg-pick-painel"></div></details>
      <button class="btn primary" id="reg-atualizar">Atualizar</button></div></div>
    <div id="reg-lista"><div class="card"><div class="empty"><span class="ov-spinner olt-spin"></span> Carregando as OLTs…</div></div></div>`;
  const hash = location.hash, aqui = () => location.hash === hash;
  let todas;
  try { todas = (await api("/registro?olts=")).todas; }
  catch (e) { if (aqui()) $("#reg-lista").innerHTML = `<div class="error-box">Erro: ${esc(e.message)}</div>`; return; }
  if (!aqui()) return;
  if (!todas.length) { $("#reg-lista").innerHTML = `<div class="card"><div class="empty">Nenhuma OLT com consulta ligada. <a href="#/olts">Cadastrar OLT</a></div></div>`; return; }
  const ok = todas.filter((o) => o.suportado);
  const lidas = new Map(); // olt -> resultado da última leitura (sem a chave = lendo)
  const lendo = new Set();
  // Fechar a caixa (ou clicar fora) aplica a escolha: lê só as OLTs que ainda não foram lidas
  const escolha = oltPick($("#reg-pick"), todas.map((o) => ({ id: o.olt, nome: o.oltNome, tipoNome: o.tipoNome, off: o.suportado ? "" : `Registrar ONU ainda não é feito para ${o.tipoNome || ""}` })),
    REG_SEL, (s, mudou) => { sel = s; if (mudou) ler(sel.filter((id) => !lidas.has(id) && !lendo.has(id)), false); });
  let sel = escolha();

  const desenhar = () => {
    const box = $("#reg-lista");
    if (!sel.length) { box.innerHTML = `<div class="card"><div class="empty">Escolha em <b>OLTs</b> quais OLTs consultar (uma, algumas ou todas). Só as escolhidas são lidas.</div></div>`; return; }
    box.innerHTML = sel.map((id) => {
      const o = lidas.get(id) || { ...ok.find((x) => x.olt === id), lendo: true };
      return `<div class="card reg-olt">
    <div class="card-head"><h2>${OLT_ICON} ${esc(o.oltNome)}</h2><span class="muted" style="margin-left:auto">${esc(o.tipoNome || "")}${o.em ? ` · lida ${timeAgo(o.em)}` : ""}</span>
      <button class="btn sm" data-ler="${esc(id)}" title="Ler de novo só esta OLT"${o.lendo ? " disabled" : ""}>Atualizar</button></div>
    ${o.lendo ? `<div class="empty"><span class="ov-spinner olt-spin"></span> Lendo as ONUs não autorizadas (Telnet)…</div>`
      : o.erro ? `<div class="error-box">Erro ao ler a OLT: ${esc(o.erro)}</div>`
      : o.porMac && o.pons ? `${o.onus.length ? `<div style="padding:12px 16px 0"><span class="muted">${o.tipo === "cianet_epon" ? "Recusadas pela OLT (clique para preencher):" : "Esperando autorização (clique para preencher):"}</span> ${o.onus.map((x) => `<button type="button" class="btn sm" data-cdmac="${esc(x.sn)}" data-cdpon="${esc(x.fsp)}"><code>${esc(x.sn)}</code> · PON ${esc(x.fsp.split("/").pop())}</button>`).join(" ")}</div>` : `<p class="reg-vazio" style="margin-bottom:0">Nenhuma ONU esperando autorização. Também dá para digitar o MAC da etiqueta.</p>`}
        <form class="reg-mac" data-mac="${esc(id)}" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:12px 16px">
          <input name="mac" required placeholder="AA:BB:CC:DD:EE:FF" autocomplete="off" style="width:190px">
          <select name="fsp" required title="Porta PON">${o.pons.map((p) => `<option value="${esc(p.fsp)}">PON ${esc(p.fsp.split("/").pop())}</option>`).join("")}</select>
          ${o.tipo === "cianet_epon" ? "" : `<input name="vlan" type="number" min="1" max="4094" placeholder="VLAN (opcional)" title="Vazio = a ONU entra sem VLAN na porta (padrão). Preencha só se a ONU precisar de VLAN." style="width:130px">`}
          <button class="btn sm primary">Autorizar</button></form>`
      : o.porMac ? `<form class="reg-mac" data-mac="${esc(id)}" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:12px 16px">
          <span class="muted">A Cianet não mostra ONUs esperando autorização: digite o MAC da etiqueta da ONU.</span>
          <input name="mac" required placeholder="AA:BB:CC:DD:EE:FF" autocomplete="off" style="width:190px">
          <button class="btn sm primary">Autorizar</button></form>`
      : !o.onus.length ? `<p class="reg-vazio">Nenhuma ONU esperando autorização.</p>`
      : `${o.perda && o.perda.massa ? `<div class="aviso-versao aviso-perda"><span><b>${o.perda.onus} ONUs desta lista já eram cadastradas nesta OLT.</b> Ela pode ter perdido os cadastros.</span><a class="btn sm" href="#/restaurar?olt=${enc(id)}">Restaurar em massa</a></div>` : ""}<div class="table-wrap"><table><thead><tr><th>Porta PON</th><th>SN / MAC</th><th>Modelo</th><th>Versão</th><th>Encontrada</th><th>Situação</th><th></th></tr></thead><tbody>
        ${o.onus.map((x, j) => `<tr><td><code>${esc(x.fsp)}</code></td><td><code>${esc(x.sn)}</code></td><td>${esc(x.modelo || "—")}</td>
          <td class="muted">${esc(x.versao || "")}</td><td class="muted" style="font-size:12px">${esc(x.quando || "")}</td>
          <td>${x.registrada ? `<span class="badge warn" title="Mesmo serial/MAC já registrado">já registrada</span><div class="muted" style="font-size:12px">${esc(x.registrada.oltNome)} <code>${esc(x.registrada.index)}</code> · ${x.registrada.online == null ? "estado ainda não lido" : x.registrada.online ? "online" : "offline"}${x.registrada.descricao ? ` · ${esc(x.registrada.descricao)}` : ""}</div>` : x.completar ? `<span class="badge warn" title="A OLT autorizou sozinha (auto-learn)">sem nome</span><div class="muted" style="font-size:12px">já autorizada pela OLT, número ${x.completar}</div>`: `<span class="badge">nova</span>`}</td>
          <td style="text-align:right">${x.registrada ? `<button class="btn sm" data-reg="mover" data-o="${esc(id)}" data-x="${j}">Mover</button>` : `<button class="btn sm primary" data-reg="autorizar" data-o="${esc(id)}" data-x="${j}">${x.completar ? "Completar" : "Autorizar"}</button>`}</td></tr>`).join("")}
      </tbody></table></div>`}
  </div>`;
    }).join("") + `<p class="muted" style="font-size:12px">A ONU nova recebe a mesma configuração das ONUs já registradas (mesmo perfil na Huawei; a forma mais comum na V-SOL e na ZTE; de preferência na mesma PON),
    trocando o serial, a descrição e a VLAN escolhida. Na Cianet a autorização é pelo MAC (lista de MACs da OLT, por SNMP). Na FiberHome a ONU entra pelo serial, com a VLAN na porta 1. Na V-SOL GPON a OLT pode autorizar a ONU sozinha: as que ficaram sem nome aparecem para <b>Completar</b>. Antes de enviar, o portal mostra os comandos. <b>Mover</b>: o serial/MAC já está registrado em outra OLT/PON;
    o portal apaga a ONU de lá (só se estiver offline) e autoriza aqui. A configuração apagada fica guardada no servidor.</p>`;
  };
  // Cada OLT numa chamada: a tela mostra cada uma assim que chega
  const ler = (ids, forcar) => {
    ids.forEach((id) => { lidas.delete(id); lendo.add(id); });
    desenhar();
    return Promise.all(ids.map(async (id) => {
      let o;
      try { o = (await api(`/registro?olts=${encodeURIComponent(id)}${forcar ? "&atualizar=1" : ""}`)).olts[0]; }
      catch (e) { o = { ...ok.find((x) => x.olt === id), erro: e.message }; }
      lendo.delete(id);
      if (!aqui() || !o) return;
      lidas.set(id, o);
      desenhar();
    }));
  };
  $("#reg-atualizar").addEventListener("click", () => { sel = escolha(); ler(sel, true); });
  $("#reg-lista").addEventListener("submit", (e) => {
    const f = e.target.closest("[data-mac]");
    if (!f) return;
    e.preventDefault();
    regPlano({ acao: "autorizar_mac", olt: f.dataset.mac, mac: f.mac.value.trim(), ...(f.fsp ? { fsp: f.fsp.value, vlan: f.vlan ? f.vlan.value.trim() : "" } : {}) }, () => ler([f.dataset.mac], true));
  });
  // C-DATA: ONU do autofind preenche MAC e PON
  $("#reg-lista").addEventListener("click", (e) => {
    const l = e.target.closest("[data-ler]");
    if (l) return ler([l.dataset.ler], true);
    const cd = e.target.closest("[data-cdmac]");
    if (cd) {
      const f = cd.closest(".reg-olt").querySelector("form.reg-mac");
      f.mac.value = cd.dataset.cdmac;
      f.fsp.value = cd.dataset.cdpon;
      return;
    }
    const b = e.target.closest("[data-reg]");
    if (b) { const o = lidas.get(b.dataset.o); regDialog(b.dataset.reg, o, o.onus[b.dataset.x], () => ler([b.dataset.o], true)); }
  });
  ler(sel, false);
}

async function regDialog(acao, o, x, depois) {
  let op;
  showLoading("Lendo perfis, VLANs e ONUs da OLT…");
  try { op = await api(`/registro/${enc(o.olt)}/opcoes?fsp=${enc(x.fsp)}&sn=${enc(x.sn)}`); }
  catch (e) { return toast(e.message, true); }
  finally { hideLoading(); }
  const sg = op.sugestao;
  const desc = acao === "mover" && x.registrada ? x.registrada.descricao : "";
  const dlg = document.createElement("dialog");
  dlg.className = "fw-dialog";
  dlg.innerHTML = `<form method="dialog" class="olt-form">
    <h2>${acao === "mover" ? "Mover" : x.completar ? "Completar" : "Autorizar"} ONU ${esc(x.sn)}</h2>
    <p class="muted" style="margin:0">OLT <b>${esc(o.oltNome)}</b> · porta <code>${esc(x.fsp)}</code>${x.modelo ? ` · modelo <b>${esc(x.modelo)}</b>` : ""}</p>
    ${acao === "mover" ? `<p class="reg-aviso">Registrada em <b>${esc(x.registrada.oltNome)}</b> <code>${esc(x.registrada.index)}</code>. Ela será apagada de lá (só se estiver offline na hora) e autorizada aqui.</p>` : ""}
    ${op.fiberhome ? "" : `<label>Descrição <span class="muted" style="font-weight:400">(nome do cliente; ${op.descEspacos ? "sem acentos" : `espaços viram _${op.perfis === false ? "; sem acentos e símbolos" : ""}`})</span><input name="descricao" maxlength="120" value="${esc(desc)}"></label>`}
    <p class="muted" data-cliente style="font-size:12.5px;margin:0" hidden></p>
    ${op.fiberhome ? `<div class="olt-2">
      <label>VLAN${sg.vlan ? ` <span class="muted" style="font-weight:400">(${sg.manteve ? "a que ela usa hoje" : "a mais usada nesta PON"})</span>` : ""}<input name="vlan" type="number" min="1" max="4094" required list="fh-vlans" value="${sg.vlan || ""}"><datalist id="fh-vlans">${op.vlans.map((v) => `<option value="${v.vlan}">${v.onus} ONU(s)</option>`).join("")}</datalist></label>
      <label>Tipo da ONU<select name="tipo" required>${op.tipos.map((t) => `<option value="${esc(t.tipo)}" ${t.tipo === sg.tipo ? "selected" : ""}>${esc(t.tipo)} (${t.onus})${t.tipo === sg.tipo ? " — identificado pela OLT" : ""}</option>`).join("")}</select></label></div>
      <p class="muted" style="font-size:12.5px;margin:0">A OLT não guarda o nome do cliente. A ONU entra pelo serial, com a VLAN na porta 1.${op.vlanAtual ? ` Hoje ela usa a VLAN <b>${op.vlanAtual}</b>.` : ""}</p>` : op.semVlan ? "" : `<label>VLAN<select name="vlan" required>${op.vlans.map((v) => `<option value="${v.vlan}" ${v.vlan === sg.vlan ? "selected" : ""}>${v.vlan}${v.servicePorts != null ? ` — ${v.servicePorts} ONU(s)` : ""}${v.vlan === sg.vlan ? ` (sugerida: ${esc(sg.vlanMotivo || "")})` : ""}</option>`).join("")}</select></label>`}
    ${op.fiberhome ? "" : op.soDescricao ? `<p class="muted" style="font-size:12.5px;margin:0">Esta ONU tem a configuração gravada nela mesma: só a descrição é mudada.</p>` : op.perfis === false ? (op.modelo ? `<p class="muted" style="font-size:12.5px;margin:0">Configuração copiada da ONU <code>${esc(op.modelo.fsp)}${op.descEspacos ? "/" : ":"}${op.modelo.id}</code>${op.modelo.desc ? ` (${esc(op.modelo.desc.slice(0, 40))})` : ""}; a VLAN é trocada pela escolhida.</p>` : "")
      + ((op.perfisGuardados || []).length
        ? `<label>${esc(op.perfilTipo || "Perfil")} <span class="muted" style="font-weight:400">(importado da OLT)</span><select name="perfil">
            <option value="">Igual à ONU modelo${sg.perfil ? ` (${esc(sg.perfil)})` : ""}</option>
            ${op.perfisGuardados.map((p) => `<option value="${esc(p.id)}">${esc(p.id)} — ${esc(p.nome)}${p.resumo ? ` · ${esc(p.resumo)}` : ""} (${p.uso ?? 0} ONU)</option>`).join("")}</select></label>`
        : `<p class="muted" style="font-size:12px;margin:4px 0 0">Para escolher o perfil da ONU, importe os perfis na página da OLT (aba <a href="#/olt/${enc(o.olt)}?aba=perfis">Perfis</a>).</p>`)
      : `<div class="olt-2">
      <label>Perfil de serviço${sg.servicoPeloModelo && !op.semVlan ? ` <span class="muted" style="font-weight:400">(pelo modelo)</span>` : ""}<select name="servico" required>
        ${sg.servico == null ? `<option value="">— escolha —</option>` : ""}${op.servicos.map((p) => `<option value="${p.id}" ${p.id === sg.servico ? "selected" : ""}>${p.id} — ${esc(p.nome)}${p.resumo ? ` · ${esc(p.resumo)}` : ""} (${p.uso})</option>`).join("")}</select></label>
      <label>Perfil de linha<select name="linha" required>${op.linhas.map((p) => `<option value="${p.id}" ${p.id === sg.linha ? "selected" : ""}>${p.id} — ${esc(p.nome)}${p.resumo ? ` · ${esc(p.resumo)}` : ""} (${p.uso})</option>`).join("")}</select></label>
    </div>
    ${op.semVlan ? `<p class="muted" style="font-size:12.5px;margin:0">A VLAN vem dos perfis. Já vêm marcados os da ONU ou os padrões da PON.</p>` : ""}
    ${!sg.servicoPeloModelo ? `<p class="reg-aviso">Nenhum perfil de serviço com o nome do modelo ${esc(x.modelo || "")}: confira o perfil.</p>` : ""}`}
    <div class="fw-actions"><button class="btn" value="cancel" formnovalidate>Cancelar</button><button class="btn primary" value="ok">Ver comandos</button></div>
  </form>`;
  document.body.appendChild(dlg);
  dlg.addEventListener("close", () => {
    const f = dlg.querySelector("form");
    const body = { acao, olt: o.olt, fsp: x.fsp, sn: x.sn, vlan: f.vlan ? Number(f.vlan.value) : null, linha: f.linha ? Number(f.linha.value) : null, servico: !f.servico || f.servico.value === "" ? null : Number(f.servico.value), descricao: f.descricao ? f.descricao.value.trim() : "", ...(f.tipo ? { tipo: f.tipo.value } : {}),
      perfil: f.perfil && f.perfil.value !== "" ? f.perfil.value : null };
    const ok = dlg.returnValue === "ok";
    dlg.remove();
    if (ok) regPlano(body, depois);
  });
  dlg.showModal();
  if (!desc) sugerirCliente(dlg, o.olt, x);
}

// Preenche a descrição com o nome do cliente no SGP/Hubsoft, se a pessoa ainda não digitou nada
async function sugerirCliente(dlg, olt, x) {
  const p = dlg.querySelector("[data-cliente]"), campo = dlg.querySelector("[name=descricao]");
  p.hidden = false; p.textContent = "Procurando o cliente desta ONU…";
  try {
    const r = await api(`/registro/${enc(olt)}/cliente?fsp=${enc(x.fsp)}&sn=${enc(x.sn)}`);
    if (!r.ativo) { p.hidden = true; return; }
    if (!r.cliente) { p.textContent = `Cliente não achado no ${r.sistema}${campo ? ": digite o nome" : " pelo serial"}.`; return; }
    if (campo && !campo.value.trim()) campo.value = r.cliente.descricao;
    p.textContent = `${r.sistema}: ${r.cliente.nome} (achado pelo ${r.cliente.por}). Confira antes de continuar.`;
  } catch (e) { p.textContent = `Não consegui procurar o cliente: ${e.message}`; }
}

// Mostra os comandos que serão enviados (plano) e, com o OK, executa (o servidor refaz o plano com a OLT lida na hora)
async function regPlano(body, depois) {
  let pl;
  try { pl = await api("/registro/plano", { method: "POST", body, loading: "Montando os comandos…" }); }
  catch (e) { return toast(e.message, true); }
  const nome = pl.reenviar ? "Reenviar configuração" : { autorizar: "Autorizar", mover: "Mover", resync: "Resync", remover: "Remover ONU", autorizar_mac: "Autorizar", remover_mac: "Remover" }[pl.acao];
  const dlg = document.createElement("dialog");
  dlg.className = "fw-dialog";
  dlg.innerHTML = `<form method="dialog"><h2>${nome}: comandos que serão enviados</h2>
    ${pl.modelo ? `<p class="muted" style="margin:0 0 8px">${pl.reenviar ? "Comparada com a ONT" : "Configuração copiada da ONU"} <code>${esc(pl.modelo.fsp)}${pl.reenviar ? "/" : ":"}${pl.modelo.id}</code>${pl.modelo.desc ? ` (${esc(pl.modelo.desc.slice(0, 60))})` : ""}. ${pl.reenviar ? "" : "<code>{ID}</code> = ID que a OLT der à ONU."}</p>` : ""}
    ${(pl.avisos || []).map((a) => `<p class="reg-aviso">${esc(a)}</p>`).join("")}
    ${pl.etapas.map((e, i) => `<h3 class="reg-etapa">${pl.etapas.length > 1 ? `${i + 1}. ` : ""}${esc(e.titulo)}</h3><pre class="script">${e.comandos.map(esc).join("\n")}</pre>`).join("")}
    <p class="muted" style="font-size:12.5px">${pl.acao === "autorizar_mac" ? (pl.etapas[0] && /^(cdata_epon|cianet_lista)$/.test(pl.etapas[0].marca) ? "Os comandos acima vão pela CLI (Telnet); antes de enviar, o portal lê a OLT de novo." : "O MAC entra na lista de autorização da OLT (por SNMP).") : pl.acao === "remover_mac" ? (pl.etapas[0] && /^(cdata_epon|cianet_lista)$/.test(pl.etapas[0].marca) ? "A ONU é apagada da OLT pela CLI (só offline); a configuração dela fica guardada no servidor." : "O MAC sai da lista de autorização da OLT (por SNMP); a ONU só é removida offline.") : pl.acao === "remover" ? "A autorização da ONU é apagada da OLT (com o que for dela: service-ports, VLAN, perfis) e a OLT grava a configuração." : pl.reenviar ? "Só as linhas acima são enviadas; a ONT não é apagada nem reiniciada." : pl.reinicia ? "A ONU não é apagada: ela reinicia e o cliente fica sem conexão até ela voltar." : pl.acao === "resync" ? "A ONU é apagada e cadastrada de novo com a mesma configuração: o cliente fica sem conexão por alguns segundos." : "Antes de enviar, o portal confere de novo na OLT se a ONU continua esperando autorização."}
      ${pl.reinicia ? "" : "A configuração apagada fica guardada no servidor (data/onu-backups.json)."}</p>
    <div class="fw-actions"><button class="btn" value="cancel">Cancelar</button><button class="btn primary" value="ok">Executar na OLT</button></div></form>`;
  document.body.appendChild(dlg);
  dlg.addEventListener("close", async () => {
    const ok = dlg.returnValue === "ok";
    dlg.remove();
    if (!ok) return;
    if (!confirm(`${nome} agora na OLT?\n\n${pl.etapas.map((e) => "• " + e.titulo).join("\n")}\n\n${pl.reinicia ? "A ONU reinicia e o cliente fica sem conexão até ela voltar." : "Os comandos serão enviados e a configuração gravada (save)."}`)) return;
    try {
      const r = await api("/registro/executar", { method: "POST", body, loading: `${nome}: enviando os comandos à OLT…` });
      regResultado(nome, r);
      if (depois) depois();
    } catch (e) { toast(e.message, true); }
  });
  dlg.showModal();
}

function regResultado(nome, r) {
  const dlg = document.createElement("dialog");
  dlg.className = "fw-dialog";
  dlg.innerHTML = `<form method="dialog"><h2>${esc(nome)}</h2>
    <p>${r.ok ? `<span class="badge good">concluído</span>` : `<span class="badge bad">não concluído</span>`}</p>
    ${r.etapas.map((e) => `<h3 class="reg-etapa">${esc(e.titulo)} ${e.ok ? `<span class="badge good">ok${e.id != null ? ` · ONT ID ${e.id}` : ""}</span>` : `<span class="badge bad">falhou</span>`}</h3>
      ${e.motivo ? `<p class="reg-aviso">${esc(e.motivo)}</p>` : ""}
      <details ${e.ok ? "" : "open"}><summary>Comandos e respostas da OLT (${(e.passos || []).length})</summary>
      <pre class="script">${(e.passos || []).map((p) => `<b>&gt; ${esc(p.comando)}</b>\n${esc(p.saida || "")}${p.erro ? `\n<span style="color:#ff8a8a">${esc(p.erro)}</span>` : ""}`).join("\n\n")}</pre></details>`).join("")}
    ${r.ok && /^remover/.test(r.acao) ? `<p class="muted" style="font-size:12.5px">${r.etapas.some((e) => e.motivo) ? `A ONU sai da lista na próxima leitura da OLT (ou em "Importar desta OLT").` : "O portal leu a OLT de novo, conferiu que a ONU foi removida e já a tirou da lista."}</p>` : r.ok && r.acao !== "resync" ? `<p class="muted" style="font-size:12.5px">A ONU aparece na lista de ONUs na próxima leitura da OLT (ou em "Importar desta OLT", na página ONUs).</p>` : ""}
    <div class="fw-actions"><button class="btn primary" value="ok">Fechar</button></div></form>`;
  document.body.appendChild(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal();
}

// ---------- Restaurar ONUs em massa ----------
const onusTxt = (n) => `${n} ${n === 1 ? "ONU" : "ONUs"}`;
async function pageRestaurar(params) {
  const hash = location.hash, aqui = () => location.hash === hash;
  const aberta = params.get("olt");
  view.innerHTML = `${onuAbas("restaurar")}<div class="page-head"><h1>Restaurar ONUs</h1><span class="muted" id="rst-sub"></span>
      <div class="reg-acoes"><button class="btn" id="rst-copiar">Copiar agora</button></div></div>
    <div id="rst-analise"></div><div id="rst-lista"></div>`;
  let tinha = null;
  const desenhar = async () => {
    const r = await api("/restaurar");
    if (!aqui()) return;
    $("#rst-sub").textContent = `Cópia diária das ONUs de cada OLT, às ${r.hora}`;
    const btn = $("#rst-copiar"); btn.disabled = r.copiando; btn.textContent = r.copiando ? "Copiando…" : "Copiar agora";
    $("#rst-lista").innerHTML = `<div class="card"><div class="table-wrap"><table><thead><tr><th>OLT</th><th>Última cópia</th><th>ONUs na cópia</th><th>Situação</th><th></th></tr></thead><tbody>
      ${r.olts.map((o) => `<tr><td><b>${esc(o.oltNome)}</b><div class="muted" style="font-size:12px">${esc(o.tipoNome || "")}</div></td>
        <td title="${esc(fmtDate(o.em))}">${!o.suportado ? "—" : o.em ? timeAgo(o.em) : "ainda não feita"}${o.erro ? `<div class="rst-erro">${esc(o.erro)}</div>` : ""}</td>
        <td>${o.onus ? `<details class="rst-pons"><summary>${o.onus} em ${o.pons.length} PONs</summary>${o.pons.map((p) => `<button class="btn sm" data-pon="${esc(p.pon)}" data-o="${esc(o.olt)}">${esc(p.pon)} · ${p.onus}</button>`).join(" ")}</details>` : "—"}</td>
        <td>${!o.suportado ? `<span class="muted">sem suporte para esta marca</span>` : o.trabalho && !o.trabalho.fim ? `<span class="badge warn">restaurando</span>`
          : o.alerta ? `<span class="badge bad">${onusTxt(o.alerta.onus)} para restaurar</span>` : o.perdidas ? `<span class="badge warn">${onusTxt(o.perdidas)} sem cadastro na última cópia</span>` : o.onus ? `<span class="badge good">normal</span>` : ""}</td>
        <td style="text-align:right">${o.suportado && o.onus ? `<a class="btn sm" href="#/restaurar?olt=${enc(o.olt)}">Verificar</a>` : ""}</td></tr>`).join("")}
    </tbody></table></div></div>`;
    const o = r.olts.find((x) => x.olt === aberta), t = o && o.trabalho;
    if (t && (!t.fim || tinha)) { tinha = t; rstProgresso(t, desenhar); if (t.fim) tinha = null; }
    clearTimeout(pageTimer);
    if ((t && !t.fim) || r.copiando) pageTimer = setTimeout(() => desenhar().catch(() => {}), 3000);
    return t && !t.fim;
  };
  $("#rst-copiar").addEventListener("click", async () => {
    try { await api("/restaurar/copiar", { method: "POST", body: {}, loading: false }); await desenhar(); } catch (e) { toast(e.message, true); }
  });
  $("#rst-lista").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-pon]");
    if (!b) return;
    try { rstCopiaPon(b.dataset.pon, await api(`/restaurar/${enc(b.dataset.o)}/copia?pon=${enc(b.dataset.pon)}`)); } catch (err) { toast(err.message, true); }
  });
  const andando = await desenhar();
  if (aberta && !andando && aqui()) rstAnalisar(aberta, aqui, () => { tinha = true; return desenhar(); });
}

function rstCopiaPon(pon, onus) {
  const dlg = document.createElement("dialog");
  dlg.className = "fw-dialog";
  dlg.innerHTML = `<form method="dialog"><h2>Cópia da PON ${esc(pon)}</h2>
    <div class="table-wrap"><table><thead><tr><th>Número</th><th>SN / MAC</th><th>Cliente</th><th></th></tr></thead><tbody>
    ${onus.map((x) => `<tr><td>${x.id}</td><td><code>${esc(x.sn)}</code></td><td>${esc(x.nome || "—")}</td><td>${x.perdida ? `<span class="badge warn">sumiu da OLT ${timeAgo(x.perdida)}</span>` : ""}</td></tr>`).join("")}
    </tbody></table></div><div class="fw-actions"><button class="btn primary" value="ok">Fechar</button></div></form>`;
  document.body.appendChild(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal();
}

async function rstAnalisar(olt, aqui, comecou) {
  const box = $("#rst-analise");
  box.innerHTML = `<div class="card"><div class="empty"><span class="ov-spinner olt-spin"></span> Lendo a OLT e comparando com a cópia…</div></div>`;
  let a;
  try { a = await api(`/restaurar/${enc(olt)}`); }
  catch (e) { if (aqui()) box.innerHTML = `<div class="error-box">${esc(e.message)}</div>`; return; }
  if (!aqui()) return;
  const ok = a.onus.filter((x) => !x.motivo), nao = a.onus.filter((x) => x.motivo);
  const pons = [...new Set(ok.map((x) => x.fsp))];
  box.innerHTML = `<div class="card rst-card"><div class="card-head"><h2>${OLT_ICON} ${esc(a.oltNome)}</h2><span class="muted" style="margin-left:auto">cópia de ${esc(fmtDate(a.copiaEm))}</span></div>
    ${!ok.length ? `<p class="reg-vazio">Nenhuma ONU da cópia está esperando autorização nesta OLT.</p>`
      : `<p class="${ok.length >= a.minPerda ? "reg-aviso" : "muted"}">${ok.length >= a.minPerda ? `<b>Parece que a OLT perdeu cadastros.</b> ` : ""}${ok.length === 1 ? "1 ONU que já era cadastrada está pedindo" : `${ok.length} ONUs que já eram cadastradas estão pedindo`} autorização de novo.</p>
      <div class="rst-pons-sel">${pons.map((p) => `<label><input type="checkbox" data-p="${esc(p)}" checked> PON ${esc(p)} <span class="muted">(${ok.filter((x) => x.fsp === p).length})</span></label>`).join("")}</div>
      <div class="table-wrap rst-rolar"><table><thead><tr><th></th><th>PON</th><th>Número</th><th>SN / MAC</th><th>Cliente</th><th>VLAN</th><th>Comandos</th></tr></thead><tbody>
      ${ok.map((x) => `<tr><td><input type="checkbox" data-sn="${esc(x.sn)}" data-f="${esc(x.fsp)}" checked aria-label="Restaurar ${esc(x.sn)}"></td><td><code>${esc(x.fsp)}</code></td><td>${x.id}${x.id !== x.idAntigo ? ` <span class="muted">(era ${x.idAntigo})</span>` : ""}</td>
        <td><code>${esc(x.sn)}</code></td><td>${esc(x.nome || "—")}${x.privado ? `<div class="rst-erro">tinha usuário/senha na OLT: refazer depois</div>` : ""}</td><td>${x.vlan ?? "—"}</td>
        <td><details><summary>ver</summary><pre class="script">${x.comandos.map(esc).join("\n")}</pre></details></td></tr>`).join("")}</tbody></table></div>
      <div class="rst-acao"><label>Lote <select id="rst-lote">${a.lotes.map((n) => `<option value="${n}">${n} em ${n}</option>`).join("")}</select></label>
        <button class="btn primary" id="rst-ir"></button>
        <span class="muted">O portal faz uma pausa e lê a OLT de novo entre os lotes.</span></div>`}
    ${nao.length ? `<details class="rst-nao"><summary>${nao.length} na cópia, mas o portal não restaura sozinho</summary><ul>${nao.map((x) => `<li><code>${esc(x.sn)}</code> ${esc(x.nome || "")}: ${esc(x.motivo)}.</li>`).join("")}</ul></details>` : ""}
    ${a.semCopia ? `<p class="muted">${a.semCopia === 1 ? "Outra ONU pendente não está na cópia" : `Outras ${a.semCopia} ONUs pendentes não estão na cópia`}: use <a href="#/registrar">Registrar ONU</a>.</p>` : ""}</div>`;
  if (!ok.length) return;
  const cx = [...box.querySelectorAll("[data-sn]")], ir = $("#rst-ir");
  const contar = () => {
    const n = cx.filter((c) => c.checked).length;
    ir.textContent = `Restaurar ${onusTxt(n)}`; ir.disabled = !n;
    box.querySelectorAll("[data-p]").forEach((p) => { const l = cx.filter((c) => c.dataset.f === p.dataset.p), m = l.filter((c) => c.checked).length; p.checked = m === l.length; p.indeterminate = m > 0 && m < l.length; });
  };
  box.addEventListener("change", (e) => {
    if (e.target.dataset.p) cx.forEach((c) => { if (c.dataset.f === e.target.dataset.p) c.checked = e.target.checked; });
    contar();
  });
  contar();
  ir.addEventListener("click", async () => {
    const sns = cx.filter((c) => c.checked).map((c) => c.dataset.sn), lote = Number($("#rst-lote").value);
    if (!confirm(`Restaurar ${onusTxt(sns.length)} na OLT ${a.oltNome}?\n\nO portal envia os comandos de ${lote} em ${lote} e grava a configuração a cada lote.`)) return;
    try { await api(`/restaurar/${enc(olt)}`, { method: "POST", body: { sns, lote }, loading: "Começando a restauração…" }); await comecou(); }
    catch (e) { toast(e.message, true); }
  });
}

function rstProgresso(t, atualizar) {
  const box = $("#rst-analise"), bom = t.onus.filter((x) => x.ok).length, ruins = t.onus.filter((x) => !x.ok || x.motivo);
  const pct = t.total ? Math.round((bom / t.total) * 100) : 0;
  box.innerHTML = `<div class="card rst-card"><div class="card-head"><h2>${OLT_ICON} ${esc(t.oltNome)}</h2>
      ${t.fim ? `<span class="badge ${bom === t.total ? "good" : "warn"}" style="margin-left:auto">terminou</span>` : `<button class="btn sm" id="rst-parar" style="margin-left:auto"${t.parar ? " disabled" : ""}>${t.parar ? "Parando…" : "Parar"}</button>`}</div>
    <p><b>${bom} de ${t.total}</b> ONUs restauradas${t.fim ? "" : ` · lote ${t.numLote || 1} · ${esc(t.fase)}`}</p>
    <div class="rst-barra"><i style="width:${pct}%"></i></div>
    ${t.motivo ? `<p class="reg-aviso">${esc(t.motivo)}</p>` : ""}
    ${ruins.length ? `<details open class="rst-nao"><summary>${onusTxt(ruins.length)} para conferir</summary><ul>${ruins.map((x) => `<li><code>${esc(x.fsp)}</code> <code>${esc(x.sn)}</code> ${esc(x.nome || "")}: ${esc(x.motivo)}</li>`).join("")}</ul></details>` : ""}
    ${t.fim && t.restantes.length ? `<p class="muted">${onusTxt(t.restantes.length)} não ${t.restantes.length === 1 ? "foi tentada" : "foram tentadas"}: a restauração parou antes ou a ONU deixou de pedir autorização. <a href="#/restaurar?olt=${enc(t.olt)}" onclick="setTimeout(route)">Verificar de novo</a></p>` : ""}</div>`;
  const p = $("#rst-parar");
  if (p) p.addEventListener("click", async () => {
    try { await api(`/restaurar/${enc(t.olt)}/parar`, { method: "POST", body: {}, loading: false }); await atualizar(); } catch (e) { toast(e.message, true); }
  });
}

// ---------- Página da OLT ----------
const OLT_ABAS = [["detalhes", "Detalhes"], ["slots", "Slots"], ["pons", "Portas PON"], ["uplink", "Uplink"], ["vlans", "VLANs"], ["perfis", "Perfis"]];
async function pageOlt(id, params) {
  const aba = OLT_ABAS.some(([k]) => k === params.get("aba")) ? params.get("aba") : "detalhes";
  const r = await api("/olts");
  const o = r.olts.find((x) => x.id === id);
  if (!o) { view.innerHTML = `<div class="error-box">OLT não encontrada. <a href="#/olts">Voltar para a lista</a></div>`; return; }
  $("#page-title").textContent = o.descricao;
  const [nivel, txt] = oltSituacao(o, r.coleta);
  view.innerHTML = `
    <div class="olt-cab">
      <a class="btn" href="#/olts">‹ Lista de OLTs</a>
      <span class="olt-cab-ico">${OLT_ICON}</span>
      <div><h1>${esc(o.descricao)}</h1><div class="muted"><span class="olt-dot ${nivel}"></span> ${esc(txt)} · ${esc(o.tipoNome)} · <code>${esc(o.ip)}</code></div></div>
    </div>
    <nav class="olt-abas">${OLT_ABAS.map(([k, n]) => `<a href="#/olt/${enc(id)}?aba=${k}" class="${k === aba ? "on" : ""}">${n}</a>`).join("")}</nav>
    <div id="olt-aba"></div>`;
  const box = $("#olt-aba");
  const abas = { detalhes: oltAbaDetalhes, slots: oltAbaSlots, pons: oltAbaPons, uplink: oltAbaUplink, vlans: oltAbaVlans, perfis: oltAbaPerfis };
  await abas[aba](o, r, box);
}

// Carrega uma aba (GET) e desenha; o botão [data-atualizar] lê de novo na OLT (sem o cache de 1-2 min do servidor)
async function oltCarregar(box, url, msg, desenhar, forcar = false) {
  const hash = location.hash;
  box.innerHTML = `<div class="card"><div class="empty"><span class="ov-spinner olt-spin"></span> ${esc(msg)}</div></div>`;
  let d;
  try { d = await api(url + (forcar ? "?atualizar=1" : "")); }
  catch (e) { if (location.hash === hash) box.innerHTML = `<div class="error-box">Erro ao ler a OLT: ${esc(e.message)} <button class="btn sm" data-atualizar style="margin-left:8px">Tentar de novo</button></div>`; }
  if (location.hash !== hash) return; // trocou de página enquanto lia
  if (d) desenhar(d);
  box.querySelectorAll("[data-atualizar]").forEach((b) => b.addEventListener("click", () => oltCarregar(box, url, msg, desenhar, true)));
}
const oltAvisos = (av) => av && av.length ? `<details class="olt-avisos"><summary>${av.length} aviso(s) da leitura</summary><ul>${av.map((a) => `<li>${esc(a)}</li>`).join("")}</ul></details>` : "";
const oltCabAba = (titulo, d, extraHtml = "") => `<div class="card-head"><h2>${titulo}</h2><span class="muted">${extraHtml}${d && d.em ? `lido ${timeAgo(d.em)}` : ""}
  <button class="btn sm" data-atualizar>Atualizar</button></span></div>`;
const oltNaoSuportado = (d) => `<div class="card"><div class="empty">${esc(d.motivo)}</div></div>`;
// Status de porta: up/down do SNMP ou o texto da OLT
function portaStatus(s) {
  if (!s) return `<span class="muted">—</span>`;
  const t = String(s), ok = /^(up|online|normal)/i.test(t), ruim = /(down|offline|fail|sem módulo)/i.test(t);
  return `<span class="badge ${ok ? "good" : ruim ? "bad" : "warn"}"><span class="dot"></span>${esc(t)}</span>`;
}
const dbm = (v) => (v == null ? `<span class="muted">—</span>` : `${Number(v).toFixed(2)}`);
// Resultado de uma ação na OLT: comandos enviados e o que a OLT respondeu
function oltResultado(titulo, r) {
  const dlg = document.createElement("dialog");
  dlg.className = "fw-dialog";
  dlg.innerHTML = `<form method="dialog"><h2>${esc(titulo)}</h2>
    <p>${r.ok ? `<span class="badge good">concluído</span>` : `<span class="badge bad">${r.motivo ? "não concluído" : "a OLT recusou um comando"}</span>${r.motivo ? ` ${esc(r.motivo)}` : ""}`}</p>
    <pre class="script">${(r.passos || []).map((p) => `<b>&gt; ${esc(p.comando)}</b>\n${esc(p.saida || "")}${p.erro ? `\n<span style="color:#ff8a8a">${esc(p.erro)}</span>` : ""}`).join("\n\n")}</pre>
    <div class="fw-actions"><button class="btn primary" value="ok">Fechar</button></div></form>`;
  document.body.appendChild(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal();
}

function oltAbaDetalhes(o, r, box) {
  const c = ((r.coleta || {}).coletas || {})[o.id];
  const s = ((r.coleta || {}).status || {})[o.id] || {};
  const extra = { intervalos: r.intervalos, rxTelnetTipos: r.rxTelnetTipos };
  const linha = (k, v) => `<tr><td class="muted">${k}</td><td class="wrap">${v}</td></tr>`;
  const segredo = (tem) => (tem ? "•••••••• <span class=\"muted\">(guardada criptografada)</span>" : `<span class="muted">não cadastrada</span>`);
  box.innerHTML = `<div class="olt-det-grid">
    <div class="card">
      <div class="card-head"><h2>Cadastro</h2><span class="muted">
        <button class="btn sm" data-acao="editar">Editar</button><button class="btn sm" data-acao="testar">Testar conexão</button>
        <button class="btn sm" data-acao="ligar">${o.ativo ? "Desligar consulta" : "Ligar consulta"}</button></span></div>
      <table class="olt-kv"><tbody>
        ${linha("Nome", `<b>${esc(o.descricao)}</b>`)}
        ${linha("Modelo", esc(o.tipoNome))}
        ${linha("IP", `<code>${esc(o.ip)}</code>`)}
        ${linha("Versão do software", esc(((o.ultimoTeste || {}).snmp || {}).descricao || "") || `<span class="muted">use "Testar conexão"</span>`)}
        ${linha("Acesso", `${o.protocolo === "ssh" ? "SSH" : "Telnet"} · porta ${o.telnetPorta}`)}
        ${linha("Usuário", o.usuario ? esc(o.usuario) : `<span class="muted">não cadastrado</span>`)}
        ${linha("Senha", segredo(o.temSenha))}
        ${linha("Senha admin (enable)", o.temSenhaAdmin ? segredo(true) : `<span class="muted">usa a senha de acesso</span>`)}
        ${linha("SNMP", `v${esc(o.snmpVersao)} · porta ${o.snmpPorta}`)}
        ${linha("Community", segredo(o.temCommunity))}
        ${linha("Consulta", `${o.ativo ? `<span class="badge good">ativa</span>` : `<span class="badge">desligada</span>`} a cada ${o.intervaloMin} min${(r.rxTelnetTipos || []).includes(o.tipo) ? ` · RX pelo Telnet ${o.rxTelnet ? "ligado" : "desligado"}` : ""}`)}
        ${linha("Último teste", oltTesteHtml(o.ultimoTeste))}
        ${linha("Alterada", o.alterado ? `${fmtDate(o.alterado)}${o.alteradoPor ? ` por ${esc(o.alteradoPor)}` : ""}` : "—")}
      </tbody></table>
    </div>
    <div class="olt-lado">
      <div class="card olt-foto-card">
        <div id="olt-foto"></div>
        <div class="olt-foto-pe">
          <div><small>Ligada há</small><b>${s.ligadoSeg != null ? fmtLigada(s.ligadoSeg) : c && c.ligadoSeg != null ? fmtLigada(c.ligadoSeg) : "—"}</b></div>
          <div title="${esc((s.pontos || []).map((p) => `${p.nome}: ${Math.round(p.temp)}°C`).join("\n"))}"><small>Temperatura</small><b class="olt-temp ${s.nivel || ""}">${s.temp != null ? Math.round(s.temp) + "°C" : "—"}</b></div>
        </div>
      </div>
      <div class="card olt-cpu">
        <div class="olt-cpu-cab"><div><small>Uso de CPU</small><b id="cpu-atual">—</b></div>
          <select id="cpu-horas" aria-label="Período do gráfico"><option value="6">6 horas</option><option value="24" selected>24 horas</option><option value="168">7 dias</option></select></div>
        <div id="cpu-graf"></div>
        <div class="muted" id="cpu-info"></div>
      </div>
      <div class="olt-lado-2">
        <div class="card olt-mini">
          <div><small>ONUs online</small><b>${c && c.ok ? `${c.online}<span>/${c.onus}</span>` : "—"}</b></div>
          ${c && c.ok ? `<div class="muted" style="font-size:12px">${c.energia} sem energia<br>${c.fibra} sem fibra<br>${c.onus - c.online - c.energia - c.fibra} outros</div>` : c ? `<div class="olt-err">${esc(c.erro || "")}</div>` : ""}
        </div>
        <div class="card olt-mini"><div><small>Última leitura</small><b style="font-size:16px">${c ? timeAgo(c.em) : "nunca"}</b></div>
          <div class="muted" style="font-size:12px">${c && c.via ? `via ${c.via === "snmp" ? "SNMP" : "Telnet"}` : ""}${c && c.segundos != null ? ` em ${c.segundos} s` : ""}</div>
          ${c && (c.falhas || []).length ? `<div class="olt-err" style="font-size:12px" title="${esc(c.falhas.map((t) => fmtDate(t)).join("\n"))}">${c.falhas.length} leitura(s) com falha em 24 h</div>` : ""}
          <button class="btn sm" data-acao="coletar" style="margin-top:8px">Ler ONUs agora</button></div>
      </div>
    </div></div>`;
  box.querySelectorAll("[data-acao]").forEach((b) => b.addEventListener("click", () => oltAcao(b.dataset.acao, o, r.tipos, extra)));
  oltFoto(o);
  $("#cpu-horas").addEventListener("change", () => oltCpu(o));
  oltCpu(o);
}

// Foto da OLT: a própria ou, sem ela, a do modelo
async function oltFoto(o, f) {
  const box = $("#olt-foto"), url = `/olts/${enc(o.id)}/foto`;
  if (!f) { try { f = await api(url); } catch { f = { url: null }; } }
  if (!box.isConnected) return;
  box.innerHTML = `<div class="olt-foto">${f.url ? `<img src="${esc(f.url)}" alt="Foto da OLT ${esc(o.descricao)}">` : `<label class="olt-foto-vazia" for="olt-foto-file">${OLT_ICON}<span>Inserir a foto da OLT</span></label>`}
      ${f.url ? `<button class="btn sm photo-btn" type="button" id="olt-foto-editar">✎ Foto</button>` : ""}</div>
    <form id="olt-foto-form" class="photo-form" hidden>
      <label>${f.url ? "Trocar a foto" : "Foto"} (PNG, JPG ou WEBP)<input type="file" id="olt-foto-file" accept="image/png,image/jpeg,image/webp"></label>
      <label class="olt-chk"><input type="checkbox" id="olt-foto-modelo" ${f.url && f.propria ? "" : "checked"}> Usar em todas as OLTs ${esc(o.tipoNome)}</label>
      <div class="toolbar" style="margin:0"><button class="btn sm primary" type="submit">Salvar</button>
        ${f.url ? `<button class="btn sm danger" type="button" id="olt-foto-tirar">Remover foto</button>` : ""}
        <button class="btn sm" type="button" id="olt-foto-cancelar">Cancelar</button></div>
    </form>`;
  const form = $("#olt-foto-form"), arq = $("#olt-foto-file");
  arq.addEventListener("change", () => { if (arq.files.length) form.hidden = false; });
  $("#olt-foto-cancelar").addEventListener("click", () => { form.reset(); form.hidden = true; });
  if (f.url) {
    $("#olt-foto-editar").addEventListener("click", () => (form.hidden = !form.hidden));
    $("#olt-foto-tirar").addEventListener("click", async () => {
      if (!confirm(f.propria ? "Remover a foto desta OLT?" : `Esta foto é usada em todas as OLTs ${o.tipoNome}. Remover de todas?`)) return;
      try { oltFoto(o, await api(url, { method: "DELETE", loading: "Removendo a foto…" })); } catch (e) { toast(e.message, true); }
    });
  }
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!arq.files[0]) return toast("Escolha a foto.", true);
    try {
      let dataUrl = await shrinkImage(arq.files[0], 800);
      if (dataUrl.length > 900000) dataUrl = await shrinkImage(arq.files[0], 400); // o nginx aceita até 1 MB
      oltFoto(o, await api(url, { method: "POST", body: { dataUrl, modelo: $("#olt-foto-modelo").checked }, loading: "Salvando a foto…" }));
      toast("Foto da OLT salva.");
    } catch (ex) { toast(ex.message, true); }
  });
}

let cpuGraf = null;
async function oltCpu(o) {
  const horas = $("#cpu-horas").value, graf = $("#cpu-graf"), info = $("#cpu-info");
  let d;
  try { d = await api(`/olts/${enc(o.id)}/cpu?horas=${horas}`); } catch (e) { d = { pts: [], pontos: [], erro: e.message }; }
  if (!graf.isConnected || $("#cpu-horas").value !== horas) return;
  if (cpuGraf) { charts = charts.filter((c) => c !== cpuGraf); cpuGraf.destroy(); cpuGraf = null; }
  const a = d.atual;
  $("#cpu-atual").textContent = a ? `${Math.round(a.cpu)}%` : "—";
  $("#cpu-atual").className = a && a.cpu >= 90 ? "bad" : a && a.cpu >= 75 ? "warn" : "";
  info.innerHTML = [a ? `lida ${timeAgo(a.em)}${a.mem != null ? ` · memória ${Math.round(a.mem)}%` : ""}` : "",
    d.pontos.length > 1 ? d.pontos.map((p) => `${esc(p.nome)}: ${Math.round(p.cpu)}%`).join(" · ") : "",
    a && d.erro ? `<span class="olt-err">última tentativa falhou: ${esc(d.erro)}</span>` : ""].filter(Boolean).join("<br>");
  if (!d.pts.length) {
    graf.innerHTML = `<div class="olt-cpu-vazio">${esc(d.motivo || (a ? "Sem leituras neste período." : d.erro ? `Não foi possível ler: ${d.erro}` : !o.ativo ? "A consulta desta OLT está desligada." : "O gráfico começa na próxima leitura da OLT."))}</div>`;
    return;
  }
  graf.innerHTML = `<div class="olt-cpu-box"><canvas aria-label="Gráfico do uso de CPU da OLT"></canvas></div>`;
  const temMem = d.pts.some((p) => p[2] != null), semana = Number(horas) > 24;
  const rot = (t) => new Date(t).toLocaleString("pt-BR", semana ? { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" } : { hour: "2-digit", minute: "2-digit" });
  const serie = (label, i, cor, fundo) => ({ label, data: d.pts.map((p) => p[i]), borderColor: cor, backgroundColor: fundo || cor, fill: !!fundo, borderWidth: 2, pointRadius: d.pts.length < 3 ? 3 : 0, pointHoverRadius: 4, tension: 0.25 });
  cpuGraf = new Chart(graf.querySelector("canvas"), {
    type: "line",
    data: { labels: d.pts.map((p) => rot(p[0])), datasets: [serie("CPU", 1, "#1f5eff", "rgba(31,94,255,.14)"), ...(temMem ? [serie("Memória", 2, "#9aa5bd")] : [])] },
    options: {
      maintainAspectRatio: false, animation: false, interaction: { mode: "index", intersect: false },
      plugins: { legend: { display: temMem, position: "bottom", labels: { boxWidth: 10, boxHeight: 2 } }, tooltip: { callbacks: { label: (x) => `${x.dataset.label}: ${x.parsed.y}%` } } },
      scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: semana ? 4 : 5, maxRotation: 0 } },
        y: { min: 0, max: 100, grid: { color: "rgba(120,130,150,.15)" }, ticks: { stepSize: 25, callback: (v) => v + "%" } } },
    },
  });
  charts.push(cpuGraf);
}

function oltAbaSlots(o, r, box) {
  oltCarregar(box, `/olts/${enc(o.id)}/slots`, "Lendo as placas na OLT (Telnet)…", (d) => {
    if (!d.suportado) { box.innerHTML = oltNaoSuportado(d); return; }
    const stCls = (s) => /normal/i.test(s) ? "good" : !s || s === "vazio" ? "" : /(fail|fault|mismatch|offline|config)/i.test(s) ? "bad" : "warn";
    box.innerHTML = `<div class="card">${oltCabAba("Placas (slots)", d, d.versao && d.versao.versao ? `${esc(d.versao.produto || "")} ${esc(d.versao.versao)} · ` : "")}
      <div class="table-wrap"><table><thead><tr><th>Slot</th><th>Placa</th><th>Função</th><th>Portas</th><th>Software</th><th>Status</th><th>Papel</th><th></th></tr></thead><tbody>
      ${d.slots.map((s) => `<tr class="${s.placa ? "" : "olt-vazio"}"><td><b>${s.slot}</b></td>
        <td>${s.placa ? `<code>${esc(s.placa)}</code>` : `<span class="muted">vazio</span>`}</td>
        <td>${esc(s.funcao || "")}</td><td>${s.portas != null ? s.portas : ""}</td><td>${esc(s.sw || "")}</td>
        <td>${s.placa ? `<span class="badge ${stCls(s.status)}">${esc(s.status || "—")}</span>` : ""}</td><td>${esc(s.papel || "")}</td>
        <td style="text-align:right">${s.podeReiniciar ? `<button class="btn sm danger" data-reiniciar="${s.slot}">Reiniciar placa</button>` : ""}</td></tr>`).join("")}
      </tbody></table></div>${oltAvisos(d.avisos)}</div>`;
    box.querySelectorAll("[data-reiniciar]").forEach((b) => b.addEventListener("click", async () => {
      const s = d.slots.find((x) => String(x.slot) === b.dataset.reiniciar);
      const aviso = s.funcao === "Controladora"
        ? (s.papel === "Reserva" ? "É a controladora RESERVA: a OLT continua pela principal." : "ATENÇÃO: é a CONTROLADORA. Reiniciá-la reinicia a OLT inteira — TODAS as ONUs caem por vários minutos.")
        : s.pon ? "Todas as ONUs das portas desta placa vão cair até a placa voltar (1 a 3 minutos)." : "A placa fica fora até terminar de reiniciar.";
      const conf = prompt(`Reiniciar a placa ${s.placa} do slot ${s.slot} na OLT ${o.descricao}?\n\n${aviso}\n\nPara confirmar, digite o número do slot (${s.slot}):`);
      if (conf == null) return;
      if (conf.trim() !== String(s.slot)) return toast("Número do slot não confere: nada foi feito.", true);
      try {
        const res = await api(`/olts/${enc(o.id)}/slots/${s.slot}/reiniciar`, { method: "POST", loading: `Reiniciando a placa ${s.placa}…` });
        oltResultado(`Reiniciar placa ${s.placa} (slot ${s.slot})`, res);
      } catch (e) { toast(e.message, true); }
    }));
  });
}

function oltAbaPons(o, r, box) {
  let slotSel = "";
  const url = `/olts/${enc(o.id)}/pons`, msg = "Lendo as portas PON (SNMP e Telnet)…";
  const render = (d) => {
    const slotDe = (p) => { const n = (String(p.fsp).match(/\d+/g) || []); return n.length >= 3 ? n[n.length - 2] : n.length === 2 ? n[0] : ""; };
    const slotsPon = [...new Set(d.pons.map(slotDe))].filter((x) => x !== "").sort((a, b) => a - b);
    const desenhar = () => {
      const lista = d.pons.filter((p) => !slotSel || slotDe(p) === slotSel);
      const totOn = lista.reduce((a, p) => a + ((p.onus || {}).online || 0), 0), tot = lista.reduce((a, p) => a + ((p.onus || {}).total || 0), 0);
      box.innerHTML = `<div class="card">${oltCabAba("Portas PON", d, `${lista.length} porta(s) · ${totOn}/${tot} ONUs online · `)}
        ${slotsPon.length > 1 ? `<div class="toolbar"><label class="olt-sel">Slot <select id="pon-slot"><option value="">Todos</option>${slotsPon.map((s) => `<option ${slotSel === s ? "selected" : ""}>${s}</option>`).join("")}</select></label></div>` : ""}
        ${lista.length ? `<div class="table-wrap"><table><thead><tr><th>Porta</th><th>Descrição</th><th>Admin</th><th>Status</th><th>ONUs</th><th>Ocupação</th><th>Offline</th><th>TX (dBm)</th><th>Temp.</th></tr></thead><tbody>
        ${lista.map((p) => {
          const u = p.onus || { total: 0, online: 0, energia: 0, fibra: 0 };
          const max = /epon/i.test(p.nome) ? 64 : 128, pct = Math.min(100, Math.round((u.total / max) * 100));
          const outros = u.total - u.online - u.energia - u.fibra;
          return `<tr><td><b>${esc(p.nome)}</b>${p.nome !== p.fsp ? `<div class="muted" style="font-size:11.5px">${esc(p.fsp)}</div>` : ""}</td>
            <td class="wrap">${esc(p.descricao || "") || `<span class="muted">—</span>`}</td>
            <td>${p.admin ? (p.admin === "ligada" ? "Ligada" : `<span style="color:var(--bad)">Desligada</span>`) : `<span class="muted">—</span>`}</td>
            <td>${portaStatus(p.estadoOlt || p.status)}${p.laser && !/normal/i.test(p.laser) ? `<div class="muted" style="font-size:11.5px">laser: ${esc(p.laser)}</div>` : ""}</td>
            <td><span style="color:var(--good);font-weight:600">${u.online}</span> online<div class="muted" style="font-size:12px">total ${u.total}</div></td>
            <td>${p.semPon ? `<span class="muted">—</span>` : `<div class="olt-ocup ${pct >= 85 ? "bad" : pct >= 70 ? "warn" : ""}"><i style="width:${pct}%"></i><span>${u.total}/${max} (${pct}%)</span></div>`}</td>
            <td class="muted" style="font-size:12.5px">${u.total - u.online ? `${u.energia} energia · ${u.fibra} fibra${outros ? ` · ${outros} outros` : ""}` : "—"}</td>
            <td>${dbm(p.tx)}</td><td>${p.temp != null ? `${Math.round(p.temp)}°C` : `<span class="muted">—</span>`}</td></tr>`;
        }).join("")}</tbody></table></div>` : `<div class="empty">Nenhuma porta PON encontrada (aguarde a primeira leitura das ONUs).${d.avisos && d.avisos.length ? `<div class="olt-motivo">${d.avisos.map(esc).join("<br>")}</div>` : ""}</div>`}
        <p class="muted" style="font-size:12px;margin:10px 0 0">ONUs pela última leitura das ONUs${d.coletaEm ? ` (${timeAgo(d.coletaEm)})` : ""}; estado e descrição pelo SNMP${olts_ehHuawei(o) ? "; TX e estado óptico pelo Telnet (display port state)" : ""}.</p>
        ${oltAvisos(d.avisos)}</div>`;
      const sel = $("#pon-slot");
      if (sel) sel.addEventListener("change", (e) => { slotSel = e.target.value; desenhar(); });
      // A troca de slot redesenha o cartão: o botão novo precisa do clique de novo (o 1º desenho ganha do oltCarregar)
      if (redesenho) box.querySelectorAll("[data-atualizar]").forEach((b) => b.addEventListener("click", () => oltCarregar(box, url, msg, render, true)));
      redesenho = true;
    };
    let redesenho = false;
    desenhar();
  };
  oltCarregar(box, url, msg, render);
}
const olts_ehHuawei = (o) => String(o.tipo || "").startsWith("huawei_");

function oltAbaUplink(o, r, box) {
  oltCarregar(box, `/olts/${enc(o.id)}/uplinks`, "Lendo as portas uplink (SNMP e Telnet)…", (d) => {
    const vel = (m) => (m == null ? "" : m >= 1000 ? `${m / 1000}G` : `${m}M`);
    box.innerHTML = `<div class="card">${oltCabAba("Portas uplink", d)}
      ${d.uplinks.length ? `<div class="table-wrap"><table><thead><tr><th>Porta</th><th>Descrição</th><th>Velocidade</th><th>Admin</th><th>Status</th><th>MTU</th><th>Onda</th><th>Sinal (dBm)</th><th>Temp.</th><th>Modo</th><th>VLANs</th></tr></thead><tbody>
      ${d.uplinks.map((u) => `<tr><td><b>${esc(u.nome)}</b></td>
        <td class="wrap">${esc(u.descricao || "") || `<span class="muted">—</span>`}</td>
        <td>${vel(u.mbps) || `<span class="muted">—</span>`}</td>
        <td>${u.admin ? (u.admin === "ligada" ? "Ligada" : `<span style="color:var(--bad)">Desligada</span>`) : `<span class="muted">—</span>`}</td>
        <td>${portaStatus(u.status === "up" && u.mbps ? `up ${vel(u.mbps)}` : u.status)}</td>
        <td>${u.mtu ?? `<span class="muted">—</span>`}</td>
        <td>${u.onda ? `${u.onda} nm` : `<span class="muted">—</span>`}</td>
        <td>${u.tx != null || u.rx != null ? `TX ${dbm(u.tx)}<br>RX ${dbm(u.rx)}` : `<span class="muted">—</span>`}</td>
        <td>${u.temp != null ? `${Math.round(u.temp)}°C` : `<span class="muted">—</span>`}</td>
        <td>${u.modo ? `<span class="badge">${esc(u.modo)}</span>` : `<span class="muted">—</span>`}</td>
        <td class="wrap olt-vlans">${u.vlans ? (u.vlans.length ? `${u.vlans.length > 12 ? `<b>${esc(u.vlansTxt)}</b>` : u.vlans.map((v) => `<span class="vtag ${v.modo}" title="${v.modo === "tag" ? "com tag (tagged)" : "sem tag (untagged / nativa)"}">${v.vlan}</span>`).join("")}
            ${u.nativa && u.nativa !== 1 ? `<div class="muted" style="font-size:11.5px">nativa ${u.nativa}</div>` : ""}` : `<span class="muted">nenhuma</span>`) : `<span class="muted">—</span>`}</td></tr>`).join("")}
      </tbody></table></div>` : `<div class="empty">Nenhuma porta uplink encontrada.${d.avisos && d.avisos.length ? `<div class="olt-motivo">${d.avisos.map(esc).join("<br>")}</div>` : ""}</div>`}
      <p class="muted" style="font-size:12px;margin:10px 0 0">Modo: <b>Trunk</b> = VLANs com tag; <b>Access</b> = só a VLAN nativa, sem tag; <b>Hybrid</b> = VLANs com tag + nativa sem tag diferente da 1.
        Etiquetas: <span class="vtag tag">tag</span> <span class="vtag untag">sem tag</span></p>
      ${oltAvisos(d.avisos)}</div>`;
  });
}

function oltAbaVlans(o, r, box) {
  const url = `/olts/${enc(o.id)}/vlans`, msg = "Lendo as VLANs na OLT (Telnet)…";
  const desenhar = (d) => {
    if (!d.suportado) { box.innerHTML = oltNaoSuportado(d); return; }
    box.innerHTML = `<div class="card">${oltCabAba(`VLANs <span class="olt-cnt" style="color:var(--muted)">${d.contagem ?? d.vlans.length}</span>`, d)}
      <div class="toolbar">${d.podeCriar ? `<button class="btn primary" id="vlan-nova">+ Criar VLAN</button>` : `<span class="muted" style="align-self:center">Criar VLAN ainda não é feito pelo portal neste modelo.</span>`}
        <input type="search" id="vlan-q" placeholder="Filtrar por número ou descrição"></div>
      <div class="table-wrap"><table><thead><tr><th>VLAN</th><th>Descrição</th><th>Tipo</th><th>Atributo</th><th>Uplinks com a VLAN</th><th>ONUs (service-ports)</th></tr></thead>
      <tbody id="vlan-corpo"></tbody></table></div>
      <p class="muted" style="font-size:12px;margin:10px 0 0">${d.podeCriar && d.formulario !== "fiberhome" ? 'VLAN criada aqui só passa pelas uplinks marcadas no cadastro (como no "port vlan" da Huawei). ONUs = service-ports na VLAN.' : `VLANs e portas lidas da configuração da OLT (${esc(d.fonte || "show running-config")}).${d.formulario === "nokia" ? " ONUs = portas de ONT na VLAN." : d.formulario === "fiberhome" ? " Linha com faixa (ex.: 100–150) = VLANs de serviço criadas na OLT; as outras linhas são as VLANs em uso, com as PONs e quantas ONUs em cada uma." : ""}`}</p>
      ${oltAvisos(d.avisos)}</div>`;
    const corpo = $("#vlan-corpo");
    const filtrar = (q) => {
      q = q.trim().toLowerCase();
      corpo.innerHTML = d.vlans.filter((v) => !q || String(v.vlan).includes(q) || (v.descricao || "").toLowerCase().includes(q) || (v.ate && Number(q) >= v.vlan && Number(q) <= v.ate)).map((v) => `<tr>
        <td><b>${v.vlan}${v.ate > v.vlan ? `–${v.ate}` : ""}</b></td><td>${esc(v.descricao || "") || `<span class="muted">—</span>`}</td><td>${esc(v.tipo || "")}</td><td class="muted">${esc(v.atributo || "")}</td>
        <td>${v.uplinks.length ? v.uplinks.map((u) => `<code>${esc(u)}</code>`).join(" ") : `<span class="muted">nenhuma</span>`}</td>
        <td>${v.servicePorts != null ? v.servicePorts : `<span class="muted">—</span>`}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">Nenhuma VLAN.</td></tr>`;
    };
    filtrar("");
    $("#vlan-q").addEventListener("input", (e) => filtrar(e.target.value));
    if (d.podeCriar) $("#vlan-nova").addEventListener("click", () => oltVlanForm(o, d, () => oltCarregar(box, url, msg, desenhar, true)));
  };
  oltCarregar(box, url, msg, desenhar);
}

// ---------- Aba Perfis: importados da OLT e guardados no portal (usados no Autorizar/Mover) ----------
const PERFIL_CAT = [
  ["linha", "Perfis de linha", "T-CONT/DBA e mapeamento das GEMs (Huawei: ont-lineprofile)"],
  ["servico", "Perfis de serviço", "portas e VLAN da ONU (Huawei: ont-srvprofile; V-SOL: profile srv)"],
  ["dba", "Perfis DBA (banda)", "banda de subida de cada T-CONT"],
  ["tcont", "Perfis T-CONT (banda)", "ZTE: profile tcont"],
  ["onu", "Perfis de ONU", "V-SOL GPON: capacidade da ONU e configuração privada (WAN, usuários)"],
  ["tipo-onu", "Tipos de ONU", "ZTE: onu-type e portas"],
  ["vlan", "Perfis de VLAN", "ZTE: onu profile vlan"],
  ["banda", "Banda de subida (bandwidth)", "Nokia: qos profiles bandwidth, usado na fila de subida da ONT"],
  ["shaper", "Shaper (descida)", "Nokia: qos profiles shaper"],
  ["sessao", "Perfis de sessão", "Nokia: qos profiles session"],
  ["policer", "Policers", "Nokia: qos profiles policer"],
  ["ingress-qos", "Ingress QoS", "Nokia: qos profiles ingress-qos"],
  ["fila", "Filas", "Nokia: qos profiles queue"],
  ["qos", "Outros perfis de QoS", "Nokia: cac, marker, scheduler-node..."],
  ["tr069", "TR-069 (ACS)", "Nokia: configure pon uri-prof / auth-sec-prof / sec-uri-profile"],
];
const kbpsTxt = (k) => (k == null ? "—" : k >= 1000 ? `${Math.round(k / 100) / 10} Mbps` : `${k} kbps`);
function perfilResumo(p) {
  const r = p.resumo || {};
  if (p.categoria === "linha") return [
    (r.tconts || []).map((t) => `T-CONT ${t.tcont} → DBA ${t.dba}`).join(", "),
    (r.gems || []).map((g) => `GEM ${g.gem}: ${g.mapas.map((m) => [m.vlan != null ? `VLAN ${m.vlan}` : "", m.prioridade != null ? `pri ${m.prioridade}` : ""].filter(Boolean).join(" ") || "—").join(", ")}`).join(" · "),
    r.tr069 ? `TR-069 ${r.tr069}` : "",
  ].filter(Boolean).map(esc).join("<br>");
  if (p.categoria === "servico" && r.portas) return esc(Object.entries(r.portas).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(" · ") + (r.nativeVlan ? ` · Native VLAN ${r.nativeVlan}` : ""));
  if (p.categoria === "servico") return esc([r.portasLan != null ? `LAN ${r.portasLan}` : "", r.modoVlan ? `VLAN ${r.modoVlan}` : "",
    ...(r.vlans || []).map((v) => `eth ${v.porta}: VLAN ${v.vlan}`)].filter(Boolean).join(" · ")) + (r.temSenha ? ` <span class="badge warn" title="O perfil grava usuário/senha na ONU; no portal fica mascarado">tem senha</span>` : "");
  if (p.categoria === "sessao") return esc([r.subida ? `subida ${r.subida}` : "", r.descida ? `descida ${r.descida}` : ""].filter(Boolean).join(" · "));
  if (p.categoria === "tr069") return esc([r.tipo, r.endereco, r.esquema, r.uri ? `uri-prof ${r.uri}` : "", r.autenticacao ? `auth-sec-prof ${r.autenticacao}` : ""].filter(Boolean).join(" · "))
    + (r.temSenha ? ` <span class="badge warn" title="Usuário/senha do ACS; no portal fica mascarado">tem senha</span>` : "");
  if (["fila", "ingress-qos", "qos"].includes(p.categoria)) return esc([p.categoria === "qos" ? r.tipo : "", String(r.config || "").slice(0, 90)].filter(Boolean).join(": "));
  if (["dba", "tcont", "banda", "shaper", "policer"].includes(p.categoria)) return esc([typeof r.tipo === "number" ? `tipo ${r.tipo}${r.tipoNome ? ` (${r.tipoNome})` : ""}` : "", r.fixaKbps ? `fixa ${kbpsTxt(r.fixaKbps)}` : "",
    r.garantidaKbps ? `garantida ${kbpsTxt(r.garantidaKbps)}` : "", r.maximaKbps ? `máxima ${kbpsTxt(r.maximaKbps)}` : ""].filter(Boolean).join(" · "));
  if (p.categoria === "tipo-onu") return esc([r.descricao, (r.portas || []).join(", ")].filter(Boolean).join(" · "));
  if (p.categoria === "vlan") return esc([r.modo, r.cvlan != null ? `cvlan ${r.cvlan}` : "", r.svlan != null ? `svlan ${r.svlan}` : ""].filter(Boolean).join(" · "));
  return "";
}
function oltAbaPerfis(o, r, box) {
  const desenhar = (d) => {
    if (!d.suportado) { box.innerHTML = `<div class="card"><div class="empty">Importar perfis ainda não é feito para ${esc(d.tipoNome)} (Huawei, V-SOL, ZTE C610 e Nokia).</div></div>`; return; }
    const tem = Array.isArray(d.perfis);
    const cats = tem ? PERFIL_CAT.filter(([c]) => d.perfis.some((p) => p.categoria === c)) : [];
    box.innerHTML = `<div class="card">
      <div class="card-head"><h2>Perfis ${tem ? `<span class="olt-cnt" style="color:var(--muted)">${d.perfis.length}</span>` : ""}</h2>
        <span class="muted">${tem ? `importados ${timeAgo(d.importadoEm)}${d.importadoPor ? ` por ${esc(d.importadoPor)}` : ""}${d.segundos != null ? ` em ${d.segundos} s` : ""}` : "nunca importados"}
          <button class="btn sm primary" id="perf-importar">${tem ? "Importar de novo" : "Importar perfis da OLT"}</button>
          ${tem ? `<button class="btn sm danger" id="perf-apagar">Apagar do portal</button>` : ""}</span></div>
      <p class="muted" style="font-size:12.5px;margin:0 0 12px">O portal lê os perfis na OLT (só leitura) e guarda aqui. O <b>Autorizar</b> e o <b>Mover</b> usam os perfis guardados
        para escolher o perfil da ONU nova. Importe de novo depois de criar ou mudar perfis na OLT. Usuários e senhas que aparecem nos perfis ficam mascarados.</p>
      ${!tem ? `<div class="empty">Clique em "Importar perfis da OLT".</div>` : !cats.length ? `<div class="empty">A OLT não tem perfis desses tipos.</div>` : cats.map(([c, titulo, dica]) => {
        const lista = d.perfis.filter((p) => p.categoria === c);
        return `<h3 class="perf-tit">${esc(titulo)} <span class="muted">(${lista.length}) · ${esc(dica)}</span></h3>
        <div class="table-wrap"><table><thead><tr><th>ID</th><th>Nome</th><th>ONUs usando</th><th>Resumo</th><th></th></tr></thead><tbody>
        ${lista.map((p, i) => `<tr><td><b>${esc(p.id)}</b></td><td>${esc(p.nome)}</td><td>${p.uso != null ? p.uso : "—"}</td><td class="wrap">${perfilResumo(p) || `<span class="muted">—</span>`}</td>
          <td style="text-align:right">${p.texto ? `<button class="btn sm" data-perf="${esc(c)}|${i}">Ver</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`;
      }).join("")}</div>`;
    const imp = $("#perf-importar");
    imp.addEventListener("click", async () => {
      try {
        const res = await api(`/olts/${enc(o.id)}/perfis/importar`, { method: "POST", loading: "Lendo os perfis na OLT (pode levar até 2 min; a Nokia é a mais lenta)…" });
        toast(`${res.perfis.length} perfil(is) importado(s).`);
        desenhar({ suportado: true, ...res });
      } catch (e) { toast(e.message, true); }
    });
    const ap = $("#perf-apagar");
    if (ap) ap.addEventListener("click", async () => {
      if (!confirm(`Apagar do portal os perfis importados da OLT ${o.descricao}?

Nada muda na OLT; o Autorizar volta a usar só a configuração das ONUs já registradas.`)) return;
      try { await api(`/olts/${enc(o.id)}/perfis`, { method: "DELETE", loading: "Apagando…" }); toast("Perfis apagados do portal."); desenhar({ suportado: true, perfis: null }); }
      catch (e) { toast(e.message, true); }
    });
    box.querySelectorAll("[data-perf]").forEach((b) => b.addEventListener("click", () => {
      const [c, i] = b.dataset.perf.split("|");
      const p = d.perfis.filter((x) => x.categoria === c)[Number(i)];
      const dlg = document.createElement("dialog");
      dlg.className = "fw-dialog";
      dlg.innerHTML = `<form method="dialog"><h2>${esc(p.nome)} <span class="muted" style="font-weight:400">(ID ${esc(p.id)})</span></h2>
        <pre class="script">${esc(p.texto)}</pre><div class="fw-actions"><button class="btn primary" value="ok">Fechar</button></div></form>`;
      document.body.appendChild(dlg);
      dlg.addEventListener("close", () => dlg.remove());
      dlg.showModal();
    }));
  };
  oltCarregar(box, `/olts/${enc(o.id)}/perfis`, "Carregando os perfis guardados…", desenhar);
}

// FiberHome: o portal monta os comandos com a OLT lida na hora e mostra antes de enviar
function oltVlanFormFh(o, d, depois) {
  const dlg = document.createElement("dialog");
  dlg.className = "fw-dialog";
  dlg.innerHTML = `<form method="dialog" class="olt-form">
    <h2>Criar VLAN na OLT ${esc(o.descricao)}</h2>
    <div class="olt-2">
      <label>VLAN (2 a 4085)<input name="vlan" type="number" min="2" max="4085" required></label>
      <label>Até <span class="muted" style="font-weight:400">(só para criar uma faixa)</span><input name="ate" type="number" min="2" max="4085"></label>
    </div>
    <label>Nome <span class="muted" style="font-weight:400">(sem espaços, até 16 letras; ex.: CLIENTES_2)</span><input name="descricao" maxlength="16" pattern="[A-Za-z][A-Za-z0-9_]{0,15}"></label>
    <div class="olt-consulta"><b>Uplink por onde a VLAN passa (com tag)</b>
      ${d.uplinks.length ? d.uplinks.map((u) => `<label class="olt-chk"><input type="${d.umaUplink ? "radio" : "checkbox"}" name="uplink" value="${esc(u.fsp)}"> <code>${esc(u.nome)}</code>
        ${u.status ? `<span class="muted">(${u.status === "up" ? "ligada" : "sem link"})</span>` : ""}</label>`).join("") : `<p class="muted">Nenhuma porta lida.</p>`}
    </div>
    <label class="olt-chk"><input type="checkbox" name="salvar" checked> Gravar a configuração na OLT depois (<code>save</code>)</label>
    <p class="muted" style="font-size:12.5px;margin:4px 0 0">Na próxima tela você confere os comandos antes de enviar. A VLAN também precisa existir no equipamento ligado na uplink (switch ou roteador).</p>
    <p id="vlan-erro" hidden><span class="badge bad">não dá para criar</span> <span></span></p>
    <div class="fw-actions"><button class="btn" value="cancel" formnovalidate>Cancelar</button><button class="btn primary" value="ok">Ver comandos</button></div>
  </form>`;
  document.body.appendChild(dlg);
  dlg.addEventListener("close", async () => {
    if (dlg.returnValue !== "ok") return dlg.remove();
    const f = dlg.querySelector("form");
    const body = { vlan: Number(f.vlan.value), ate: Number(f.ate.value) || null, descricao: f.descricao.value.trim(), salvar: f.salvar.checked,
      uplinks: [...f.querySelectorAll('[name="uplink"]:checked')].map((x) => x.value) };
    const url = `/olts/${enc(o.id)}/vlans`;
    try {
      const pl = await api(url, { method: "POST", body: { ...body, simular: true }, loading: "Conferindo as VLANs na OLT…" });
      dlg.remove();
      oltVlanConfirmarFh(o, body, pl, url, depois);
    } catch (e) { // volta ao formulário com o que foi digitado
      const p = dlg.querySelector("#vlan-erro");
      p.lastElementChild.textContent = e.message;
      p.hidden = false;
      dlg.returnValue = "";
      dlg.showModal();
    }
  });
  dlg.showModal();
}
function oltVlanConfirmarFh(o, body, pl, url, depois) {
  const nome = `VLAN ${body.vlan}${body.ate > body.vlan ? ` a ${body.ate}` : ""}`;
  const dlg = document.createElement("dialog");
  dlg.className = "fw-dialog";
  dlg.innerHTML = `<form method="dialog"><h2>${esc(nome)} na OLT ${esc(o.descricao)}</h2>
    <p>Uplink: <b>${esc(body.uplinks.join(", "))}</b> (com tag). Comandos que vão para a OLT:</p>
    <pre class="script">${pl.comandos.map(esc).join("\n")}</pre>
    ${pl.avisos.map((a) => `<p><span class="badge warn">aviso</span> ${esc(a)}</p>`).join("")}
    <p class="muted" style="font-size:12.5px">${body.salvar ? "No fim o portal grava (<code>save</code>) e confere." : "Sem o <code>save</code>: a OLT salva sozinha uma vez por dia; antes disso, a VLAN some se ela reiniciar."}</p>
    <div class="fw-actions"><button class="btn" value="cancel">Cancelar</button><button class="btn primary" value="ok">Enviar para a OLT</button></div></form>`;
  document.body.appendChild(dlg);
  dlg.addEventListener("close", async () => {
    dlg.remove();
    if (dlg.returnValue !== "ok") return;
    try {
      const res = await api(url, { method: "POST", body: { ...body, comandos: pl.comandos }, loading: `Criando a ${nome}…` });
      oltResultado(nome, res);
      depois();
    } catch (e) { toast(e.message, true); }
  });
  dlg.showModal();
}

function oltVlanForm(o, d, depois) {
  if (d.formulario === "fiberhome") return oltVlanFormFh(o, d, depois);
  const vsol = d.formulario === "vsol";
  const dlg = document.createElement("dialog");
  dlg.className = "fw-dialog";
  dlg.innerHTML = `<form method="dialog" class="olt-form">
    <h2>Criar VLAN na OLT ${esc(o.descricao)}</h2>
    <div class="olt-2">
      <label>VLAN (2 a ${vsol ? 4094 : 4093})<input name="vlan" type="number" min="2" max="${vsol ? 4094 : 4093}" required></label>
      ${vsol ? `<label>Tipo na interface<select name="tipo"><option value="tagged">tagged — com tag (padrão)</option><option value="untagged">untagged — sem tag</option></select></label>`
        : `<label>Tipo<select name="tipo"><option value="smart">smart (padrão)</option><option value="standard">standard</option><option value="mux">mux</option></select></label>`}
    </div>
    <label>Descrição <span class="muted" style="font-weight:400">(sem espaços; ex.: CLIENTES-PPPOE)</span><input name="descricao" maxlength="32" pattern="[A-Za-z0-9_.\\-]{1,32}"></label>
    <div class="olt-consulta"><b>${vsol ? "Interfaces que vão levar a VLAN" : "Passar a VLAN pelas uplinks (com tag)"}</b>
      ${d.uplinks.length ? d.uplinks.map((u) => `<label class="olt-chk"><input type="checkbox" name="uplink" value="${esc(u.fsp)}" ${vsol && u.modo && u.modo !== "hybrid" ? "disabled" : ""}> <code>${esc(u.nome)}</code>
        ${u.descricao ? `<span class="muted">${esc(u.descricao)}</span>` : ""} ${u.status ? `<span class="muted">(${esc(u.status)})</span>` : ""}
        ${vsol && u.modo && u.modo !== "hybrid" ? `<span class="muted">(modo ${esc(u.modo)}: não suportado)</span>` : ""}</label>`).join("") : `<p class="muted">Nenhuma porta lida.</p>`}
    </div>
    <label class="olt-chk"><input type="checkbox" name="salvar" checked> Gravar a configuração na OLT depois (<code>${vsol ? "write" : "save"}</code>)</label>
    <p class="muted" style="font-size:12.5px;margin:4px 0 0">${vsol
      ? `O portal envia pelo Telnet: <code>configure terminal</code>, <code>vlan N</code>, <code>description</code>, <code>interface gigabitethernet 0/P</code> + <code>switchport hybrid vlan N tagged|untagged</code> em cada interface marcada, <code>write</code> e sai.`
      : `O portal envia: <code>vlan N tipo</code>, <code>vlan desc</code>, <code>port vlan N 0/S P</code> para cada uplink marcada e <code>save</code>.`} A resposta da OLT aparece no fim.</p>
    <div class="fw-actions"><button class="btn" value="cancel" formnovalidate>Cancelar</button><button class="btn primary" value="ok">Criar VLAN</button></div>
  </form>`;
  document.body.appendChild(dlg);
  dlg.addEventListener("close", async () => {
    const f = dlg.querySelector("form");
    const body = { vlan: Number(f.vlan.value), tipo: f.tipo.value, descricao: f.descricao.value.trim(), salvar: f.salvar.checked,
      uplinks: [...f.querySelectorAll('[name="uplink"]:checked')].map((x) => x.value) };
    const ok = dlg.returnValue === "ok";
    dlg.remove();
    if (!ok) return;
    if (d.vlans.some((v) => v.vlan === body.vlan) && !body.uplinks.length) return toast(`A VLAN ${body.vlan} já existe nesta OLT.`, true);
    if (!confirm(`Criar a VLAN ${body.vlan}${body.descricao ? ` (${body.descricao})` : ""} na OLT ${o.descricao}?\n\n${vsol ? `Interfaces (${body.tipo})` : "Uplinks"}: ${body.uplinks.map((u) => (vsol ? "GE" + u : u)).join(", ") || "nenhuma"}\n${body.salvar ? `A configuração será gravada (${vsol ? "write" : "save"}).` : "Sem gravar: some se a OLT reiniciar."}`)) return;
    try {
      const res = await api(`/olts/${enc(o.id)}/vlans`, { method: "POST", body, loading: `Criando a VLAN ${body.vlan}…` });
      oltResultado(`VLAN ${body.vlan}${res.jaExiste ? " (já existia)" : ""}`, res);
      depois();
    } catch (e) { toast(e.message, true); }
  });
  dlg.showModal();
}

function oltForm(o, tipos, extra = {}) {
  const dlg = document.createElement("dialog");
  dlg.className = "fw-dialog";
  const v = (k, d = "") => esc(o && o[k] != null ? o[k] : d);
  dlg.innerHTML = `<form method="dialog" class="olt-form">
    <h2>${o ? "Editar OLT" : "Cadastrar OLT"}</h2>
    <label>Descrição<input name="descricao" value="${v("descricao")}" placeholder="ex.: OLT Centro" maxlength="80"></label>
    <label>Tipo<select name="tipo" required>${Object.entries(tipos).map(([k, n]) => `<option value="${k}" ${o && o.tipo === k ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>
    <label>IP<input name="ip" value="${v("ip")}" required placeholder="ex.: 10.0.0.2"></label>
    <div class="olt-2">
      <label>Usuário<input name="usuario" value="${v("usuario")}" autocomplete="off"></label>
      <label>Senha<input name="senha" type="password" autocomplete="new-password" placeholder="${o && o.temSenha ? "•••••• (vazio = manter)" : ""}"></label>
    </div>
    <label>Senha Admin <span class="muted" style="font-weight:400">(enable; se vazio, usa a senha de acesso)</span>
      <input name="senhaAdmin" type="password" autocomplete="new-password" placeholder="${o && o.temSenhaAdmin ? "•••••• (vazio = manter)" : ""}"></label>
    <div class="olt-2">
      <label>Telnet/SSH porta<input name="telnetPorta" type="number" min="1" max="65535" value="${v("telnetPorta", 23)}"></label>
      <label>Protocolo<select name="protocolo"><option value="telnet">Telnet</option><option value="ssh" ${o && o.protocolo === "ssh" ? "selected" : ""}>SSH (ainda não suportado)</option></select></label>
    </div>
    <div class="olt-2">
      <label>SNMP versão<select name="snmpVersao"><option value="2c">2c</option><option value="1" ${o && o.snmpVersao === "1" ? "selected" : ""}>1</option></select></label>
      <label>SNMP porta<input name="snmpPorta" type="number" min="1" max="65535" value="${v("snmpPorta", 161)}"></label>
    </div>
    <label>SNMP community<input name="community" type="password" autocomplete="new-password" placeholder="${o && o.temCommunity ? "•••••• (vazio = manter)" : ""}"></label>
    <label>SNMP community de gravação <span class="muted">(só Cianet: autorizar/remover ONU)</span><input name="communityEscrita" type="password" autocomplete="new-password" placeholder="${o && o.temCommunityEscrita ? "•••••• (vazio = manter)" : ""}"></label>
    <div class="olt-consulta">
      <b>Conexão dos clientes</b> <span class="muted">(nos aparelhos desta OLT só aparece o que serve; nenhuma marcada = mostra tudo)</span>
      <div style="display:flex;gap:18px">${[["pppoe", "PPPoE"], ["ipoe", "IPoE"]].map(([c, nome]) =>
        `<label class="olt-chk"><input type="checkbox" name="conexao" value="${c}" ${o && (o.conexao || []).includes(c) ? "checked" : ""}> ${nome}</label>`).join("")}</div>
    </div>
    <div class="olt-consulta">
      <b>Consulta</b>
      <label class="olt-chk"><input type="checkbox" name="ativo" ${!o || o.ativo !== false ? "checked" : ""}> Consulta ativa <span class="muted">(desligada, o portal não lê esta OLT)</span></label>
      <label>Coleta a cada<select name="intervaloMin">${(extra.intervalos || [5, 10, 20]).map((m) => `<option value="${m}" ${(o ? o.intervaloMin || 10 : 10) === m ? "selected" : ""}>${m} min${m === 10 ? " (padrão)" : ""}</option>`).join("")}</select></label>
      <label class="olt-chk" id="olt-rxtelnet"><input type="checkbox" name="rxTelnet" ${o ? (o.rxTelnet ? "checked" : "") : ""}> Ler o RX das ONUs pelo Telnet
        <span class="muted" id="olt-rxtelnet-dica"></span></label>
    </div>
    <p class="muted" style="font-size:12.5px;margin:4px 0 0">Prefira um usuário <b>só de leitura</b> na OLT. Senha e community são guardadas criptografadas e não voltam para a tela.
      FiberHome, Huawei e Cianet são lidas por SNMP (community obrigatória); ZTE C220 usa SNMP com Telnet de reserva.</p>
    <div class="fw-actions"><button class="btn" value="cancel" type="submit">Cancelar</button><button class="btn primary" value="ok" type="submit">Salvar</button></div>
  </form>`;
  document.body.appendChild(dlg);
  // "RX pelo Telnet" só aparece nos tipos em que o portal sabe ler o RX pela CLI
  const RX_DICA = { vsol: "(show onu opm-diag em cada PON; é a única fonte de RX da V-SOL)",
    vsol_gpon: "(show pon onu rx-power; 2 PONs por leitura, em rodízio)",
    fh_an5516: "(show optic_module, só das ONUs ligadas a aparelhos e só quando o SNMP não trouxer o RX)" };
  RX_DICA.fh_an5516_rp1200 = RX_DICA.fh_an5516;
  const selTipo = dlg.querySelector('[name="tipo"]'), boxRx = dlg.querySelector("#olt-rxtelnet");
  const ajustaRx = (mudouTipo) => {
    const t = selTipo.value, tem = (extra.rxTelnetTipos || ["vsol", "fh_an5516"]).includes(t);
    boxRx.hidden = !tem;
    dlg.querySelector("#olt-rxtelnet-dica").textContent = RX_DICA[t] || "";
    // Cadastro novo ou troca de tipo: V-SOL vem com o RX ligado (como sempre foi), FiberHome desligado
    if (mudouTipo || !o) boxRx.querySelector("input").checked = t.startsWith("vsol");
  };
  selTipo.addEventListener("change", () => ajustaRx(true));
  ajustaRx(false);
  dlg.addEventListener("close", async () => {
    const ok = dlg.returnValue === "ok";
    const f = dlg.querySelector("form");
    const body = Object.fromEntries(new FormData(f));
    // Caixas de marcar vão sempre (desmarcada não aparece no FormData)
    body.ativo = f.ativo.checked;
    body.conexao = [...f.querySelectorAll('[name="conexao"]:checked')].map((x) => x.value);
    body.rxTelnet = !boxRx.hidden && f.rxTelnet.checked;
    dlg.remove();
    if (!ok) return;
    if (o) body.id = o.id;
    try {
      const r = await api("/olts", { method: "POST", body, loading: "Salvando…" });
      toast(`OLT ${r.descricao} salva. Use "Testar" para conferir a conexão.`);
      route(true);
    } catch (e) { toast(e.message, true); }
  });
  dlg.showModal();
}

// ---------- Atualizações do sistema (versões marcadas no GitHub; o atualizador instala como root) ----------
// Texto simples das NOVIDADES: "- item" vira lista, **negrito**, `código`
function notasHtml(t) {
  const linhas = String(t || "").split("\n");
  let html = "", lista = false;
  for (const l of linhas) {
    const item = l.match(/^\s*-\s+(.*)$/);
    const fmt = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>");
    if (item) { if (!lista) { html += "<ul class=\"notas\">"; lista = true; } html += `<li>${fmt(item[1])}`; }
    else if (lista && /^\s+\S/.test(l)) html += " " + fmt(l.trim());
    else { if (lista) { html += "</ul>"; lista = false; } if (l.trim()) html += `<p>${fmt(l)}</p>`; }
  }
  return html + (lista ? "</ul>" : "");
}
const ATU_RESULT = { ok: ["good", "concluída"], erro: ["bad", "falhou, nada mudou"], revertido: ["warn", "falhou, foi desfeita"], rodando: ["warn", "em andamento"] };

async function pageAtualizacoes() {
  let versaoInicial = null;
  const render = async () => {
    let r;
    try { r = await api("/atualizacao"); } catch (e) {
      // O portal reinicia no meio da atualização: segue tentando
      const st = $("#atu-status");
      if (st) st.innerHTML = `<span class="badge warn">portal reiniciando…</span>`;
      return;
    }
    if (versaoInicial === null) versaoInicial = r.versaoPortal;
    // A versão do portal mudou: recarrega para pegar as telas novas
    if (r.versaoPortal !== versaoInicial && !(r.execucao && r.execucao.estado === "rodando")) { location.reload(); return; }
    const x = r.execucao;
    const rodando = !!(x && x.estado === "rodando") || r.pedidoPendente;
    const pode = r.podeAtualizar && r.instalado && !rodando;
    // Logo depois de instalar, a lista pode ainda trazer a versão que acabou de entrar: nunca oferece a que está rodando
    const disp = (r.disponiveis || []).filter((d) => d.versao === "main" || (d.versao !== r.versaoPortal && d.versao !== r.versao)).reverse();
    const liberada = (v) => v === "main" || !r.liberadas || r.liberadas.includes(v);
    // ACS em outro servidor: ele segue a versão do portal (confere a cada 2 min) e manda o estado para cá
    const a = r.acsSeparado;
    const ax = a && a.execucao;
    const acsRodando = !!(ax && ax.estado === "rodando" && Date.now() - Date.parse(ax.inicio) < 30 * 60000);
    let acsCard = "";
    if (a) {
      const sumido = Date.now() - Date.parse(a.recebidoEm) > 10 * 60000;
      const atras = /^v\d/.test(r.versao) && a.instalada !== r.versao;
      const badge = acsRodando ? `<span class="badge warn">atualizando…</span>`
        : sumido ? `<span class="badge bad">sem contato há ${esc(timeAgo(a.recebidoEm).replace(/^há /, ""))}</span>`
        : a.seguirFalhou && a.seguirFalhou === r.versao ? `<span class="badge bad">falhou ao instalar ${esc(a.seguirFalhou)}</span>`
        : atras ? `<span class="badge warn">vai se atualizar para ${esc(r.versao)} em até 2 min</span>`
        : `<span class="badge good">mesma versão do portal</span>`;
      acsCard = `<div class="card" style="margin-bottom:16px">
        <div class="card-head"><h2>ACS (servidor ${esc(a.ip || "separado")})</h2>${badge}</div>
        <p class="muted" style="margin:0 0 8px">versão instalada <b>${esc(a.instalada || "?")}</b> · último contato ${timeAgo(a.recebidoEm)}.
          O ACS segue a versão deste portal: depois de atualizar aqui, ele instala a mesma versão sozinho (só avança; para voltar o ACS,
          use <code>globaltech-atualizar voltar</code> no servidor dele).
          ${a.seguirFalhou && a.seguirFalhou === r.versao && !acsRodando ? `<br><span style="color:var(--bad)">A instalação de ${esc(a.seguirFalhou)} no ACS falhou e não será repetida sozinha (o ACS continua em ${esc(a.instalada)}).
            Veja os passos abaixo; para tentar de novo, no servidor do ACS: <code>globaltech-atualizar aplicar ${esc(a.seguirFalhou)}</code></span>` : ""}</p>
        ${ax ? `<p class="muted" style="margin:0 0 6px">Última execução no ACS: ${esc(ax.acao === "voltar" ? "voltar para" : "atualizar para")} <b>${esc(ax.versao || "")}</b>
          · <span class="badge ${(ATU_RESULT[ax.estado] || ["warn"])[0]}">${esc((ATU_RESULT[ax.estado] || [ax.estado])[1])}</span>
          · ${timeAgo(ax.inicio)}${ax.mensagem ? ` · ${esc(ax.mensagem)}` : ""}</p>
          <details${acsRodando || ax.estado === "erro" || ax.estado === "revertido" ? " open" : ""}><summary>Passos no ACS</summary>
          <ol class="atu-passos">${(ax.passos || []).map((p) => `<li>${esc(p.texto)} <span class="muted">${esc(fmtDate(p.em))}</span></li>`).join("")}</ol></details>` : ""}
      </div>`;
    }
    view.innerHTML = `
      <div class="page-head"><h1>Atualizações</h1>
        <span class="muted">versão instalada <b>${esc(r.versao)}</b>${r.canal === "teste" ? ` · <span class="badge warn">servidor de teste</span>` : ""}</span>
        ${r.instalado ? `<button class="btn" id="atu-verificar" style="margin-left:auto" ${rodando ? "disabled" : ""}>Verificar agora</button>` : ""}</div>
      ${!r.instalado ? `<div class="card"><div class="empty">O atualizador não está instalado neste servidor.<br>
          No servidor, como root, dentro da pasta do projeto: <code>bash atualizador/instalar-atualizador.sh</code></div></div>` : `
      <div class="card" style="margin-bottom:16px">
        <p style="margin:0">O sistema é atualizado a partir das versões publicadas no GitHub. Antes de trocar, o servidor confere a versão nova
          (o portal novo é ligado numa porta de teste e a publicação no ACS é simulada). Se algo falhar, volta sozinho para a versão em uso.
          O portal reinicia em cerca de 1 segundo e ninguém é desconectado.</p>
        <p class="muted" style="margin:8px 0 0">Partes neste servidor: ${[r.partes.portal ? "portal" : "", r.partes.acs ? "ACS (provisions, presets, extensões)" : ""].filter(Boolean).join(" + ") || "—"}
          · última consulta ao GitHub ${r.verificadoEm ? timeAgo(r.verificadoEm) : "nunca"}
          ${r.erroVerificacao ? `<br><span style="color:var(--bad)">${esc(r.erroVerificacao)}</span>` : ""}
          ${!r.podeAtualizar ? `<br>Seu usuário pode ver esta página, mas não atualizar (ATUALIZAR_USUARIOS no .env do portal).` : ""}</p>
      </div>
      <div id="atu-status">${x ? `<div class="card" style="margin-bottom:16px">
        <div class="card-head"><h2>Última execução: ${esc(x.acao === "voltar" ? "voltar para" : x.acao === "aplicar" ? "atualizar para" : x.acao)} ${esc(x.versao || "")}</h2>
          <span class="badge ${(ATU_RESULT[x.estado] || ["warn"])[0]}">${esc((ATU_RESULT[x.estado] || [x.estado])[1])}</span></div>
        <p class="muted" style="margin:0 0 8px">de ${esc(x.de || "?")} · pedido por ${esc(x.usuario || "?")} · ${timeAgo(x.inicio)}${x.fim ? ` · terminou ${timeAgo(x.fim)}` : ""}${x.mensagem ? ` · ${esc(x.mensagem)}` : ""}</p>
        <ol class="atu-passos">${(x.passos || []).map((p) => `<li>${esc(p.texto)} <span class="muted">${esc(fmtDate(p.em))}</span></li>`).join("")}</ol>
        ${r.log ? `<details${x.estado === "erro" || x.estado === "revertido" ? " open" : ""}><summary>Registro completo</summary><pre class="atu-log">${esc(r.log)}</pre></details>` : ""}
      </div>` : ""}${r.pedidoPendente && !(x && x.estado === "rodando") ? `<div class="card" style="margin-bottom:16px"><span class="badge warn">pedido enviado, aguardando o atualizador…</span></div>` : ""}</div>
      ${acsCard}
      ${r.partes.portal ? `<div class="card" style="margin-bottom:16px">
        <div class="card-head"><h2>Atualização automática</h2>
          <span class="badge ${r.automatico && r.automatico.ativo ? "good" : ""}">${r.automatico && r.automatico.ativo ? `ligada · ${String(r.automatico.hora).padStart(2, "0")}h` : "desligada"}</span></div>
        <p class="muted" style="margin:0 0 10px">Ligada, o servidor procura versões novas todo dia no horário escolhido (horário de Brasília) e instala sozinho, em ordem,
          com as mesmas conferências e a volta automática se algo falhar. Uma versão que falhar não é tentada de novo sozinha.
          ${r.autoFalhou ? `<br><span style="color:var(--bad)">A instalação automática de ${esc(r.autoFalhou)} falhou; atualize pelo botão depois de ver o registro.</span>` : ""}</p>
        ${r.podeAtualizar ? `<div class="atu-auto">
          <label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="auto-ativo" ${r.automatico && r.automatico.ativo ? "checked" : ""}> Atualizar sozinho</label>
          <label style="display:flex;align-items:center;gap:6px">às <select id="auto-hora">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${(r.automatico ? r.automatico.hora : 3) === h ? "selected" : ""}>${String(h).padStart(2, "0")}:05</option>`).join("")}</select></label>
          <button class="btn sm" id="auto-salvar" ${rodando ? "disabled" : ""}>Salvar</button></div>` : ""}
      </div>` : ""}
      <div class="card" style="margin-bottom:16px">
        <div class="card-head"><h2>Versões novas</h2></div>
        ${disp.length > 1 ? `<p class="muted" style="margin:0 0 10px">Instale em ordem, da mais antiga para a mais nova. A próxima é liberada quando a anterior terminar.</p>` : ""}
        ${disp.length ? disp.map((d) => `<div class="atu-versao">
          <div class="atu-vhead"><b>${esc(d.versao)}</b> ${d.notas && d.notas.titulo ? `<span>— ${esc(d.notas.titulo)}</span>` : ""}
            ${!pode ? "" : liberada(d.versao) ? `<button class="btn sm primary" data-atu-aplicar="${esc(d.versao)}" style="margin-left:auto">Atualizar para ${esc(d.versao)}</button>`
              : `<button class="btn sm" disabled style="margin-left:auto">Instale antes a ${esc(r.proxima)}</button>`}</div>
          ${d.notas && d.notas.texto ? `<div class="atu-notas">${notasHtml(d.notas.texto)}</div>` : `<div class="muted">Sem notas para esta versão.</div>`}
        </div>`).join("") : `<div class="empty">Nenhuma versão mais nova que a instalada.</div>`}
      </div>
      <div class="card">
        <div class="card-head"><h2>Histórico</h2>
          ${r.anterior && r.anterior !== "dev" && pode ? `<button class="btn sm danger" id="atu-voltar">Voltar para ${esc(r.anterior)}</button>` : ""}</div>
        ${r.historico.length ? `<div class="table-wrap"><table><thead><tr><th>Quando</th><th>O quê</th><th>Quem</th><th>Resultado</th></tr></thead><tbody>
          ${r.historico.map((h) => `<tr><td>${esc(fmtDate(h.em))}</td><td>${esc(h.de || "?")} → <b>${esc(h.para || "")}</b>${h.acao === "voltar" ? " (volta)" : ""}</td>
            <td>${esc(h.usuario || "")}</td><td><span class="badge ${(ATU_RESULT[h.resultado] || ["warn"])[0]}">${esc((ATU_RESULT[h.resultado] || [h.resultado])[1])}</span>
            ${h.mensagem ? `<div class="muted" style="font-size:12px">${esc(h.mensagem)}</div>` : ""}</td></tr>`).join("")}
        </tbody></table></div>` : `<div class="empty">Nenhuma atualização feita por aqui ainda.</div>`}
      </div>`}`;
    const pedir = async (path, body, msg) => {
      try { await api(path, { method: "POST", body, loading: msg }); toast("Pedido enviado ao atualizador."); setTimeout(render, 1500); } catch (e) { toast(e.message, true); }
    };
    const bv = $("#atu-verificar");
    if (bv) bv.addEventListener("click", () => pedir("/atualizacao/verificar", null, "Pedindo a consulta ao GitHub…"));
    const bs = $("#auto-salvar");
    if (bs) bs.addEventListener("click", () => {
      const ativo = $("#auto-ativo").checked, hora = Number($("#auto-hora").value);
      if (ativo && !confirm(`Ligar a atualização automática às ${String(hora).padStart(2, "0")}:05?\n\nToda versão nova publicada será instalada sozinha nesse horário (com conferência e volta automática se falhar).`)) return;
      avisoVersao.em = 0;
      pedir("/atualizacao/automatico", { ativo, hora }, "Salvando…");
    });
    view.querySelectorAll("[data-atu-aplicar]").forEach((b) => b.addEventListener("click", () => {
      const v = b.dataset.atuAplicar;
      if (!confirm(`Atualizar o sistema para ${v}?\n\n• O servidor confere a versão nova antes de trocar.\n• O portal reinicia por ~1 segundo (ninguém é desconectado).\n• Se algo falhar, volta sozinho para ${r.versao}.${a ? "\n• Depois, o ACS (outro servidor) instala a mesma versão sozinho em até 2 minutos." : ""}`)) return;
      pedir("/atualizacao/aplicar", { versao: v }, "Pedindo a atualização…");
    }));
    const bb = $("#atu-voltar");
    if (bb) bb.addEventListener("click", () => {
      if (!confirm(`Voltar o sistema para a versão anterior (${r.anterior})?`)) return;
      pedir("/atualizacao/voltar", null, "Pedindo a volta para a versão anterior…");
    });
    // Durante a execução, acompanha ao vivo
    clearInterval(pageTimer);
    // ACS atrás do portal: confere a cada 10 s até ele terminar
    const acsAtras = a && /^v\d/.test(r.versao) && a.instalada !== r.versao && a.seguirFalhou !== r.versao;
    // Acabou de terminar: confere mais algumas vezes (a lista de versões e o histórico são gravados logo depois)
    const recente = !!(x && x.fim && Date.now() - Date.parse(x.fim) < 30000);
    pageTimer = setInterval(render, rodando || acsRodando || recente ? 3000 : acsAtras ? 10000 : 60000);
  };
  await render();
}

// ---------- Conferir instalação (como o "validate" do LibreNMS; só leitura) ----------
const CONF_IC = { ok: "✓", warn: "!", bad: "✕", info: "i" };
async function pageConferir() {
  const render = async () => {
    view.innerHTML = `<div class="page-head"><h1>Conferir instalação</h1></div><div class="card"><div class="empty">Conferindo…</div></div>`;
    const r = await api("/conferir");
    const grupos = [...new Set(r.itens.map((i) => i.grupo))];
    view.innerHTML = `
      <div class="page-head"><h1>Conferir instalação</h1>
        <span class="muted">${r.conta.bad ? `<span class="badge bad">${r.conta.bad} problema(s)</span> ` : ""}${r.conta.warn ? `<span class="badge warn">${r.conta.warn} ponto(s) de atenção</span> ` : ""}${!r.conta.bad && !r.conta.warn ? `<span class="badge good">tudo certo</span> ` : ""}· conferido ${timeAgo(r.em)}</span>
        <button class="btn" id="conf-de-novo" style="margin-left:auto">Conferir de novo</button></div>
      <p class="muted" style="margin:-6px 0 14px">Só lê o estado do servidor; não muda nada. Confira depois de instalar, de atualizar ou quando algo parecer estranho.</p>
      ${grupos.map((g) => `<div class="card conf-grupo"><div class="card-head"><h2>${esc(g)}</h2></div>
        ${r.itens.filter((i) => i.grupo === g).map((i) => `<div class="conf-item">
          <span class="conf-ic ${i.nivel}">${CONF_IC[i.nivel] || "?"}</span><b>${esc(i.nome)}</b><span>${esc(i.detalhe || "")}</span>
          ${i.dica ? `<span class="dica">${esc(i.dica)}</span>` : ""}</div>`).join("")}</div>`).join("")}`;
    $("#conf-de-novo").addEventListener("click", render);
  };
  await render();
}

// Aviso de versão nova (bolinha no menu e faixa no Dashboard); consulta leve, no máximo a cada 10 min
let avisoVersao = { em: 0, r: null };
async function versaoNova() {
  if (Date.now() - avisoVersao.em > 600000) {
    try { avisoVersao = { em: Date.now(), r: await api("/atualizacao") }; } catch { return null; }
  }
  const r = avisoVersao.r;
  const v = r && r.instalado && (r.disponiveis || []).find((d) => d.versao !== "main");
  const nav = $("#nav-novo");
  if (nav) nav.hidden = !v;
  return v ? { versao: v.versao, titulo: v.notas && v.notas.titulo, auto: r.automatico } : null;
}

// ---------- Roteamento ----------
// ---------- Alertas da rede (PON sem clientes online, falta de energia, OLT sem leitura) ----------
const ALERTA_TIPO = { pon: "PON sem clientes", energia: "Falta de energia", coleta: "OLT sem leitura" };
const alertaLinha = (a) => `<div class="aviso-versao aviso-perda aviso-alerta"><span class="badge bad">${esc(ALERTA_TIPO[a.tipo] || a.tipo)}</span>
  <span><b>${esc(a.texto)}</b> <span class="muted">· desde ${esc(fmtDate(a.inicio))} (${timeAgo(a.inicio)})</span></span>
  ${a.tipo === "coleta" ? `<a class="btn sm" href="#/olts">Ver OLTs</a>`
    : `<a class="btn sm" href="#/onus" data-alerta-olt="${esc(a.olt)}" data-alerta-pon="${esc(a.tipo === "pon" && a.pon !== "todas" ? a.pon : "")}">Ver ONUs</a>`}</div>`;
function ligarVerOnus(box) {
  box.querySelectorAll("[data-alerta-olt]").forEach((b) => b.addEventListener("click", () => { onuFiltro = { ...onuFiltro, q: "", estado: "", sinal: "", olt: b.dataset.alertaOlt, pon: b.dataset.alertaPon, pagina: 1 }; }));
}
function marcarNavAlerta(n) {
  const el = $("#nav-alerta");
  if (el) { el.hidden = !n; el.textContent = n; }
}
// ---------- Som dos alertas: o portal confere os alertas a cada 30 s em qualquer página; alerta novo (início
// depois do último já avisado neste navegador) toca um aviso. Chave 🔔/🔕 na barra de cima, guardada no navegador.
const SOM_KEY = "alertas:som", VISTO_KEY = "alertas:ultimo";
const somLigado = () => localStorage.getItem(SOM_KEY) !== "0";
let audioCtx = null;
// O navegador só libera som depois de um clique na página: o contexto é criado/retomado no primeiro clique
function prepararAudio() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
  } catch {}
}
function tocarAlerta() {
  prepararAudio();
  if (!audioCtx) return false;
  const t0 = audioCtx.currentTime + 0.05;
  [[880, 0], [660, 0.22], [880, 0.44], [660, 0.66]].forEach(([f, d]) => {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = "sine"; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t0 + d);
    g.gain.exponentialRampToValueAtTime(0.35, t0 + d + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.2);
    o.connect(g).connect(audioCtx.destination);
    o.start(t0 + d); o.stop(t0 + d + 0.21);
  });
  const b = $("#som-alerta");
  if (b) { b.classList.remove("toca"); void b.offsetWidth; b.classList.add("toca"); }
  return audioCtx.state === "running";
}
function mostrarChaveSom() {
  const b = $("#som-alerta");
  if (!b) return;
  const on = somLigado();
  b.textContent = on ? "🔔" : "🔕";
  b.classList.toggle("mudo", !on);
  b.title = on ? "Som dos alertas ligado (clique para silenciar)" : "Som dos alertas desligado (clique para ligar)";
  const c = $("#al-som");
  if (c) c.checked = on;
}
function trocarSom(on) {
  localStorage.setItem(SOM_KEY, on ? "1" : "0");
  mostrarChaveSom();
  if (on) tocarAlerta();
  toast(on ? "Som dos alertas ligado." : "Som dos alertas desligado.");
}
async function vigiarAlertas() {
  try {
    const r = await api("/alertas");
    marcarNavAlerta(r.ativos.length);
    const ultimo = localStorage.getItem(VISTO_KEY);
    const maisNovo = r.ativos.reduce((m, a) => (a.inicio > m ? a.inicio : m), ultimo || "");
    // Primeira vez neste navegador: só guarda onde parou (não toca pelos alertas que já existiam)
    const novos = ultimo ? r.ativos.filter((a) => a.inicio > ultimo) : [];
    if (maisNovo) localStorage.setItem(VISTO_KEY, maisNovo);
    if (!novos.length) return;
    if (somLigado()) tocarAlerta();
    toast(novos.length === 1 ? `Alerta: ${novos[0].texto}` : `${novos.length} alertas novos: ${novos.map((a) => ALERTA_TIPO[a.tipo] || a.tipo).join(", ")}`, true);
    if (location.hash.startsWith("#/alertas") || !location.hash.replace(/^#\/?/, "")) route(true);
  } catch {}
}
function iniciarSomAlertas() {
  mostrarChaveSom();
  $("#som-alerta").addEventListener("click", () => trocarSom(!somLigado()));
  document.addEventListener("pointerdown", prepararAudio, { once: true });
  document.addEventListener("keydown", prepararAudio, { once: true });
  vigiarAlertas();
  setInterval(vigiarAlertas, 30000);
}

async function alertasNoDashboard() {
  try {
    const r = await api("/alertas");
    marcarNavAlerta(r.ativos.length);
    const box = $("#alertas-painel");
    if (!box) return;
    box.innerHTML = r.ativos.map(alertaLinha).join("");
    ligarVerOnus(box);
  } catch {}
}
async function pageAlertas() {
  const r = await api("/alertas");
  marcarNavAlerta(r.ativos.length);
  const c = r.config;
  view.innerHTML = `<div class="page-head"><h1>Alertas</h1><span class="muted">calculados a cada leitura das OLTs; os ativos aparecem também no Dashboard</span></div>
    <div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Quais alertas mostrar</h2></div>
      <div class="alerta-cfg">
        <label class="alerta-chave"><input type="checkbox" id="al-pon" ${c.pon ? "checked" : ""}> <b>PON sem clientes online</b>
          <span class="muted">Uma porta PON que tinha cliente online ficou com 0 online (possível rompimento de fibra ou falta de energia).</span></label>
        <label class="alerta-num">Só PONs com pelo menos <input type="number" id="al-ponmin" min="1" max="128" value="${c.ponMin}"> cliente(s) cadastrado(s)</label>
        <label class="alerta-chave"><input type="checkbox" id="al-energia" ${c.energia ? "checked" : ""}> <b>Falta de energia na região</b>
          <span class="muted">Muitas ONUs da mesma OLT caíram por falta de energia (dying gasp) de uma leitura para a outra.</span></label>
        <label class="alerta-num">Alertar com <input type="number" id="al-enmin" min="2" max="500" value="${c.energiaMin}"> ou mais quedas por energia numa leitura</label>
        <label class="alerta-chave"><input type="checkbox" id="al-coleta" ${c.coleta ? "checked" : ""}> <b>OLT sem leitura</b>
          <span class="muted">O portal não conseguiu ler a OLT por Telnet nem por SNMP (OLT fora do ar, sem rota, senha ou community errada).</span></label>
        <label class="alerta-num">Alertar depois de <input type="number" id="al-colmin" min="1" max="50" value="${c.coletaMin}"> leitura(s) seguidas com erro</label>
        <div><button class="btn primary" id="al-salvar">Salvar</button></div>
      </div></div>
    <div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Som</h2></div>
      <div class="alerta-cfg">
        <label class="alerta-chave"><input type="checkbox" id="al-som" ${somLigado() ? "checked" : ""}> <b>Tocar um aviso sonoro quando chegar um alerta novo</b>
          <span class="muted">Vale só para este navegador (cada pessoa escolhe no seu). Também dá para ligar/desligar no sino 🔔 no alto da tela. O portal confere os alertas a cada 30 segundos em qualquer página; o navegador só toca som depois de um clique na página.</span></label>
        <div><button class="btn" id="al-som-teste" type="button">Testar som</button></div>
      </div></div>
    <div class="card" style="margin-bottom:16px"><div class="card-head"><h2>Ativos</h2><span class="muted">${r.ativos.length}</span></div>
      <div id="al-ativos">${r.ativos.length ? r.ativos.map(alertaLinha).join("") : `<div class="empty">Nenhum alerta agora.</div>`}</div></div>
    <div class="card"><div class="card-head"><h2>Encerrados</h2><span class="muted">últimos 50</span></div>
      ${r.historico.length ? `<div class="table-wrap"><table><thead><tr><th>Alerta</th><th>Início</th><th>Fim</th><th>Por quê</th></tr></thead><tbody>
        ${r.historico.map((a) => `<tr><td><span class="badge">${esc(ALERTA_TIPO[a.tipo] || a.tipo)}</span> ${esc(a.texto)}</td><td>${esc(fmtDate(a.inicio))}</td><td>${esc(fmtDate(a.fim))}</td><td>${esc(a.motivo || "")}</td></tr>`).join("")}
      </tbody></table></div>` : `<div class="empty">Nenhum alerta encerrado ainda.</div>`}</div>`;
  ligarVerOnus(view);
  $("#al-som").addEventListener("change", (e) => trocarSom(e.target.checked));
  $("#al-som-teste").addEventListener("click", () => { if (!tocarAlerta()) toast("O navegador bloqueou o som: clique em qualquer lugar da página e tente de novo.", true); });
  $("#al-salvar").addEventListener("click", async () => {
    try {
      await api("/alertas/config", { method: "POST", body: { pon: $("#al-pon").checked, energia: $("#al-energia").checked, coleta: $("#al-coleta").checked,
        ponMin: Number($("#al-ponmin").value), energiaMin: Number($("#al-enmin").value), coletaMin: Number($("#al-colmin").value) }, loading: "Salvando…" });
      toast("Alertas salvos.");
      route(true);
    } catch (e) { toast(e.message, true); }
  });
  clearInterval(pageTimer);
  pageTimer = setInterval(() => { if (location.hash.startsWith("#/alertas")) route(true); }, 60000);
}

// Nome do provedor e logo (menu Personalização): barra lateral, aba e ícone da aba
let MARCA = { nome: "", logo: "" };
function aplicarMarca(m) {
  MARCA = m || { nome: "", logo: "" };
  const img = $("#brand-logo");
  img.src = MARCA.logo || "/favicon.svg";
  img.classList.toggle("custom", !!MARCA.logo);
  $("#favicon").href = MARCA.logo || "/favicon.svg";
  $("#brand-sub").textContent = MARCA.nome || "Portal de gerência";
  $("#brand-sub").title = MARCA.nome || "";
  document.title = MARCA.nome ? `${MARCA.nome} · Globaltech ACS` : "Globaltech ACS";
}

// ---------- Configurações › Usuários: admin (tudo) e suporte (vê tudo; autoriza/move/resync ONU, reinicia,
// reprovisiona, Wi-Fi/canal/PPPoE; não remove nada). O servidor é quem confere (lib/auth.js); aqui só a tela.
const PERFIS = { admin: "Administrador", suporte: "Suporte" };
// ---------- Serviços de IA do assistente ----------
async function pageIa() {
  if (PERFIL !== "admin") { view.innerHTML = `<div class="page-head"><h1>IA</h1></div><div class="card"><p class="muted" style="margin:0">Só administradores configuram a IA.</p></div>`; return; }
  let d = await api("/ia"), editando = null;
  view.innerHTML = `
    <div class="page-head"><h1>IA</h1><button class="btn primary" id="ia-novo">Novo serviço</button></div>
    <p class="muted" style="margin:-6px 0 14px">Serviços usados pelo assistente da página do aparelho. Serve qualquer um compatível com a API da OpenAI (FreeLLMAPI, Gemini, Groq, OpenAI). O portal usa o primeiro da lista; se ele falhar, tenta o próximo. Só vão dados técnicos do aparelho, sem identificar o cliente.</p>
    <div class="card api-card" id="ia-card" hidden><div class="card-head"><h2 id="ia-tit"></h2></div>
      <form id="ia-form" class="olt-form" style="max-width:620px" autocomplete="off">
        <label>Nome<input id="ia-nome" maxlength="60" placeholder="ex.: FreeLLMAPI"></label>
        <label>Endereço (URL)<input id="ia-url" required placeholder="http://192.168.0.10:3001/v1"></label>
        <label><span id="ia-chave-rot"></span><input type="password" id="ia-chave" autocomplete="new-password" maxlength="500"></label>
        <label>Modelos, separados por vírgula<input id="ia-modelos" required placeholder="auto"></label>
        <div class="ia-chips" id="ia-chips" hidden></div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px"><button class="btn primary" type="submit">Salvar</button><button class="btn" type="button" id="ia-testar">Testar</button>
          <button class="btn" type="button" id="ia-buscar">Buscar modelos</button><button class="btn" type="button" id="ia-cancelar">Cancelar</button></div>
        <ul class="ia-teste" id="ia-teste"></ul>
      </form></div>
    <div class="card api-card"><div class="card-head"><h2>Serviços</h2></div><div id="ia-lista"></div></div>
    <div class="card api-card"><div class="card-head"><h2>Limite de perguntas por dia</h2></div>
      <form id="ia-limite" class="api-linha" style="margin:0"><input type="number" min="1" max="100000" required id="ia-lim" value="${esc(d.limiteDia)}" aria-label="Limite por dia" style="max-width:160px"><button class="btn" type="submit">Salvar limite</button></form></div>`;

  const corpo = () => ({ id: editando, nome: $("#ia-nome").value, url: $("#ia-url").value, chave: $("#ia-chave").value, modelos: $("#ia-modelos").value });
  const lista = () => $("#ia-modelos").value.split(",").map((s) => s.trim()).filter(Boolean);
  const pintar = () => $("#ia-chips").querySelectorAll("button").forEach((b) => b.classList.toggle("on", lista().includes(b.dataset.m)));
  const abrir = (s) => {
    editando = s ? s.id : null;
    $("#ia-tit").textContent = s ? `Alterar ${s.nome}` : "Novo serviço";
    $("#ia-nome").value = s ? s.nome : ""; $("#ia-url").value = s ? s.url : ""; $("#ia-chave").value = "";
    $("#ia-modelos").value = s ? s.modelos.join(", ") : "auto";
    $("#ia-chave-rot").textContent = s && s.temChave ? `Token (em branco = manter o atual${s.fimChave ? `, final ${s.fimChave}` : ""})` : "Token";
    $("#ia-chips").hidden = true; $("#ia-teste").innerHTML = ""; $("#ia-card").hidden = false;
    $("#ia-card").scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const desenhar = () => {
    $("#ia-lista").innerHTML = `${d.doEnv && d.servicos.length ? `<p class="muted" style="margin:0 0 10px">Estes serviços vêm do arquivo .env do servidor. Ao salvar qualquer mudança aqui, eles passam para o portal e o .env deixa de valer.</p>` : ""}
      ${d.servicos.length ? `<div class="table-wrap"><table><thead><tr><th>Ordem</th><th>Serviço</th><th>Modelos</th><th></th></tr></thead><tbody>${d.servicos.map((s, i) => `<tr><td>${i + 1}º</td>
        <td class="api-rota"><b>${esc(s.nome)}</b> ${!s.ativo ? `<span class="badge">desligado</span>` : !s.temChave ? `<span class="badge bad">sem token</span>` : ""}<div class="muted">${esc(s.url)}</div></td>
        <td class="api-rota">${esc(s.modelos.join(", "))}</td>
        <td style="text-align:right"><div style="display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end">${i ? `<button class="btn sm" data-ia="primeiro" data-id="${esc(s.id)}">Usar primeiro</button>` : ""}
          <button class="btn sm" data-ia="${s.ativo ? "desligar" : "ligar"}" data-id="${esc(s.id)}">${s.ativo ? "Desligar" : "Ligar"}</button>
          <button class="btn sm" data-ia="editar" data-id="${esc(s.id)}">Alterar</button><button class="btn sm danger" data-ia="remover" data-id="${esc(s.id)}">Remover</button></div></td></tr>`).join("")}</tbody></table></div>`
      : `<p class="muted" style="margin:0">Nenhum serviço cadastrado. O diagnóstico por regras funciona sem IA.</p>`}`;
    $("#ia-lista").querySelectorAll("[data-ia]").forEach((b) => b.addEventListener("click", async () => {
      const s = d.servicos.find((x) => x.id === b.dataset.id), acao = b.dataset.ia;
      if (acao === "editar") return abrir(s);
      if (acao === "remover" && !confirm(`Remover o serviço "${s.nome}"? O token dele é apagado do portal.`)) return;
      try { d = await api(`/ia/${enc(s.id)}/${acao}`, { method: "POST", body: {}, loading: "Salvando…" }); if (editando === s.id) $("#ia-card").hidden = true; desenhar(); } catch (ex) { toast(ex.message, true); }
    }));
  };
  desenhar();
  $("#ia-novo").addEventListener("click", () => { abrir(null); $("#ia-nome").focus({ preventScroll: true }); });
  $("#ia-cancelar").addEventListener("click", () => { $("#ia-card").hidden = true; });
  $("#ia-modelos").addEventListener("input", pintar);
  $("#ia-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try { d = await api("/ia", { method: "POST", body: corpo(), loading: "Salvando…" }); $("#ia-card").hidden = true; $("#ia-chave").value = ""; desenhar(); toast("Serviço salvo."); } catch (ex) { toast(ex.message, true); }
  });
  $("#ia-buscar").addEventListener("click", async () => {
    try {
      const r = await api("/ia/modelos", { method: "POST", body: corpo(), loading: "Buscando modelos…" });
      $("#ia-url").value = r.url;
      if (!r.modelos.length) return toast("O servidor não informou nenhum modelo.", true);
      $("#ia-chips").innerHTML = r.modelos.map((m) => `<button type="button" class="btn sm" data-m="${esc(m)}">${esc(m)}</button>`).join("");
      $("#ia-chips").hidden = false; pintar();
      $("#ia-chips").querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
        const l = lista(), m = b.dataset.m;
        $("#ia-modelos").value = (l.includes(m) ? l.filter((x) => x !== m) : [...l, m]).join(", "); pintar();
      }));
    } catch (ex) { toast(ex.message, true); }
  });
  $("#ia-testar").addEventListener("click", async () => {
    $("#ia-teste").innerHTML = "";
    try {
      const r = await api("/ia/testar", { method: "POST", body: corpo(), loading: "Testando…" });
      $("#ia-url").value = r.url;
      $("#ia-teste").innerHTML = r.testes.map((t) => `<li><span class="badge ${t.ok ? "good" : "bad"}">${t.ok ? "ok" : "falhou"}</span> <b>${esc(t.modelo)}</b>${t.usado && t.usado !== t.modelo ? ` <span class="muted">(${esc(t.usado)})</span>` : ""} · ${(t.ms / 1000).toFixed(1).replace(".", ",")} s · ${esc(t.texto)}</li>`).join("");
    } catch (ex) { toast(ex.message, true); }
  });
  $("#ia-limite").addEventListener("submit", async (e) => {
    e.preventDefault();
    try { d = await api("/ia/limite", { method: "POST", body: { limiteDia: $("#ia-lim").value }, loading: "Salvando…" }); desenhar(); toast("Limite salvo."); } catch (ex) { toast(ex.message, true); }
  });
}

// ---------- API de consulta ----------
const apiRotas = (olt) => [
  ["/olts", "OLTs, quantidade de ONUs, sinal e última leitura"],
  [`/olts/${olt}`, "Uma OLT, pelo nome ou pelo id"],
  [`/olts/${olt}/pons`, "Quantas ONUs há em cada PON"],
  [`/olts/${olt}/pons/1`, "Quantas ONUs há na PON 1 e quais são. Vale \"1\", \"0/1\" ou \"1/3/8\""],
  [`/olts/${olt}/pendentes`, "ONUs pedindo autorização nesta OLT. Lê a OLT na hora; o resultado vale por 5 minutos"],
  ["/pendentes", "ONUs pedindo autorização em todas as OLTs, e quais OLTs não foram lidas (Cianet só pela consulta da própria OLT)"],
  ["/clientes/1234", "ONU e sinal do cliente (código do cliente no sistema de gestão)"],
  ["/contratos/1234", "ONU e sinal pelo número do contrato"],
  [`/onus?olt=${olt}&pon=1&sinal=ruim`, "ONUs com filtros: olt, pon, estado, sinal, q (busca), ordem, limite e pagina"],
  ["/alertas", "Alertas abertos agora"],
];
// O portal costuma rodar em http, onde navigator.clipboard não existe
async function copiarTexto(txt) {
  try { await navigator.clipboard.writeText(txt); }
  catch {
    const t = document.createElement("textarea");
    t.value = txt; t.style.cssText = "position:fixed;opacity:0";
    document.body.append(t); t.select();
    const ok = document.execCommand("copy");
    t.remove();
    if (!ok) return toast("Não consegui copiar. Selecione o texto e copie.", true);
  }
  toast("Copiado.");
}
async function pageApi() {
  const admin = PERFIL === "admin", lista = admin ? await api("/tokens") : [], base = `${location.origin}/api/v0`;
  // Exemplos com uma OLT deste provedor
  const olt = ((await api("/olts")).olts.find((o) => o.ativo) || {}).descricao, rotas = apiRotas(enc((olt || "centro").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()));
  const curl = (rota) => `curl -H "X-Auth-Token: SEU_TOKEN" "${base}${rota}"`;
  view.innerHTML = `
    <div class="page-head"><h1>API</h1></div>
    <p class="muted" style="margin:-6px 0 14px">Para outros sistemas consultarem os dados do portal. É só leitura: não altera nada na OLT nem nos aparelhos. As respostas usam a última leitura das OLTs, menos as de ONUs pendentes, que leem a OLT na hora.</p>
    ${admin ? `<div class="card api-card"><div class="card-head"><h2>Tokens</h2></div>
      <form id="tk-form" class="api-linha"><input id="tk-nome" maxlength="60" required placeholder="Nome de quem vai usar (ex.: Zabbix)" aria-label="Nome do token"><button class="btn primary" type="submit">Criar token</button></form>
      <div id="tk-novo" class="api-novo" hidden><b>Copie o token agora. Ele não aparece de novo.</b>
        <div class="api-linha"><code id="tk-valor"></code><button class="btn sm" id="tk-copiar" type="button">Copiar</button></div></div>
      <div class="table-wrap" id="tk-lista"></div></div>` : `<div class="card api-card"><p class="muted" style="margin:0">Só administradores criam e removem tokens.</p></div>`}
    <div class="card api-card"><div class="card-head"><h2>Consultas</h2></div>
      <p class="muted" style="margin:0 0 10px">Mande o token no cabeçalho <code>X-Auth-Token</code>. Endereço: <code>${esc(base)}</code></p>
      <div class="table-wrap"><table><thead><tr><th>Consulta</th><th>O que devolve</th><th></th></tr></thead><tbody>
        ${rotas.map(([r, d]) => `<tr><td class="api-rota"><code>${esc(r)}</code></td><td class="api-desc">${esc(d)}</td>
          <td style="text-align:right;white-space:nowrap"><button class="btn sm" data-usar="${esc(r)}">Testar</button> <button class="btn sm" data-curl="${esc(r)}">Copiar curl</button></td></tr>`).join("")}
      </tbody></table></div>
      <p class="muted" style="font-size:13px"><b>estado:</b> online, energia, fibra, offline ou off (todas as caídas). <b>sinal:</b> bom, limite, ruim ou sem_leitura. <b>ordem:</b> sinal (pior primeiro) ou desde (mais novas primeiro).</p></div>
    <div class="card api-card" id="api-teste"><div class="card-head"><h2>Testar</h2></div>
      <form id="ap-form" class="api-linha"><input id="ap-token" type="password" autocomplete="off" required placeholder="Token" aria-label="Token"><input id="ap-rota" required value="/olts" aria-label="Consulta"><button class="btn primary" type="submit">Consultar</button></form>
      <pre class="script" id="ap-saida" hidden></pre></div>`;

  view.querySelectorAll("[data-curl]").forEach((b) => b.addEventListener("click", () => copiarTexto(curl(b.dataset.curl))));
  view.querySelectorAll("[data-usar]").forEach((b) => b.addEventListener("click", () => {
    $("#ap-rota").value = b.dataset.usar;
    $("#api-teste").scrollIntoView({ behavior: "smooth", block: "start" });
    if ($("#ap-token").value) $("#ap-form").requestSubmit(); else $("#ap-token").focus({ preventScroll: true });
  }));
  $("#ap-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("#ap-saida");
    out.hidden = false; out.textContent = "Consultando…";
    try {
      const r = await fetch(`/api/v0/${$("#ap-rota").value.trim().replace(/^\/?(api\/v0)?\/?/, "")}`, { headers: { "X-Auth-Token": $("#ap-token").value.trim() } });
      out.textContent = JSON.stringify(await r.json(), null, 2);
    } catch (ex) { out.textContent = `Não consegui consultar: ${ex.message}`; }
  });
  if (!admin) return;

  const desenhar = (l) => {
    $("#tk-lista").innerHTML = l.length ? `<table><thead><tr><th>Nome</th><th>Token</th><th>Criado</th><th>Último uso</th><th></th></tr></thead><tbody>
      ${l.map((t) => `<tr><td>${esc(t.nome)}</td><td><code>…${esc(t.fim)}</code></td><td>${esc(fmtDate(t.criadoEm))} <span class="muted">por ${esc(t.criadoPor)}</span></td>
        <td>${t.ultimoUso ? `${esc(fmtDate(t.ultimoUso))} <span class="muted">de ${esc(t.ultimoIp || "")}</span>` : `<span class="muted">nunca</span>`}</td>
        <td style="text-align:right"><button class="btn sm danger" data-tk-del="${esc(t.id)}" data-nome="${esc(t.nome)}">Remover</button></td></tr>`).join("")}</tbody></table>` : `<p class="muted">Nenhum token criado.</p>`;
    $("#tk-lista").querySelectorAll("[data-tk-del]").forEach((b) => b.addEventListener("click", async () => {
      if (!confirm(`Remover o token "${b.dataset.nome}"? O sistema que usa esse token para de consultar na hora.`)) return;
      try { await api(`/tokens/${enc(b.dataset.tkDel)}`, { method: "DELETE", loading: "Removendo…" }); toast("Token removido."); desenhar(await api("/tokens")); } catch (ex) { toast(ex.message, true); }
    }));
  };
  desenhar(lista);
  $("#tk-copiar").addEventListener("click", () => copiarTexto($("#tk-valor").textContent));
  $("#tk-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const t = await api("/tokens", { method: "POST", body: { nome: $("#tk-nome").value }, loading: "Criando…" });
      e.target.reset();
      $("#tk-valor").textContent = t.token; $("#tk-novo").hidden = false; $("#ap-token").value = t.token;
      desenhar(await api("/tokens"));
    } catch (ex) { toast(ex.message, true); }
  });
}

async function pageUsuarios() {
  const admin = PERFIL === "admin";
  const lista = admin ? await api("/usuarios") : [];
  const campoSenha = (id, rot, auto = "new-password") => `<label>${rot}<input type="password" id="${id}" autocomplete="${auto}" minlength="8" maxlength="200"></label>`;
  view.innerHTML = `
    <div class="page-head"><h1>Usuários</h1>${admin ? `<button class="btn primary" id="usr-novo">Novo usuário</button>` : ""}</div>
    <p class="muted" style="margin:-6px 0 14px"><b>Administrador:</b> pode tudo (cadastrar, alterar e remover). <b>Suporte:</b> vê todas as informações; pode autorizar, mover e fazer resync de ONU, reiniciar e reprovisionar aparelhos e trocar Wi-Fi, canal e PPPoE do roteador; não pode remover nada nem mudar configurações.</p>
    ${admin ? `<div class="card" id="usr-form-card" hidden><div class="card-head"><h2 id="usr-form-tit">Novo usuário</h2></div>
      <form id="usr-form" class="olt-form" style="max-width:520px" autocomplete="off">
        <label>Usuário (para entrar)<input id="usr-login" maxlength="32" pattern="[A-Za-z0-9_.\-]{2,32}" placeholder="ex.: joao.suporte"></label>
        <label>Nome<input id="usr-nome" maxlength="80" placeholder="Nome completo"></label>
        <label>Perfil<select id="usr-perfil"><option value="suporte">Suporte</option><option value="admin">Administrador</option></select></label>
        ${campoSenha("usr-senha", "Senha (mínimo 8 caracteres)")}
        ${campoSenha("usr-senha2", "Repita a senha")}
        <div style="display:flex;gap:8px;margin-top:12px"><button class="btn primary" type="submit">Salvar</button><button class="btn" type="button" id="usr-cancelar">Cancelar</button></div>
      </form></div>
    <div class="card"><div class="table-wrap"><table><thead><tr><th>Nome</th><th>Usuário</th><th>Perfil</th><th>Último login</th><th></th></tr></thead><tbody>
      ${lista.map((u) => `<tr><td>${esc(u.nome)}${u.usuario === USUARIO ? ` <span class="muted">(você)</span>` : ""}</td><td>${esc(u.usuario)}</td>
        <td><span class="badge ${u.perfil === "admin" ? "good" : "warn"} usr-perfil">${PERFIS[u.perfil]}</span></td>
        <td>${u.ultimoLogin ? esc(fmtDate(u.ultimoLogin)) : `<span class="muted">—</span>`}${u.conectado ? ` <span class="muted">· conectado</span>` : ""}</td>
        <td style="text-align:right;white-space:nowrap"><button class="btn sm" data-usr-edit="${esc(u.usuario)}">Alterar</button>
          ${u.usuario !== USUARIO ? `<button class="btn sm danger" data-usr-del="${esc(u.usuario)}">Remover</button>` : ""}</td></tr>`).join("")}
    </tbody></table></div></div>` : ""}
    <div class="card"><div class="card-head"><h2>Minha senha</h2></div>
      <form id="minha-senha" class="olt-form" style="max-width:520px">
        ${campoSenha("ms-atual", "Senha atual", "current-password")}
        ${campoSenha("ms-nova", "Nova senha (mínimo 8 caracteres)")}
        ${campoSenha("ms-nova2", "Repita a nova senha")}
        <div style="margin-top:12px"><button class="btn primary" type="submit">Trocar minha senha</button></div>
      </form><p class="muted" style="font-size:13px">Ao trocar, as outras sessões abertas com o seu usuário são encerradas.</p></div>`;

  $("#minha-senha").addEventListener("submit", async (e) => {
    e.preventDefault();
    if ($("#ms-nova").value !== $("#ms-nova2").value) return toast("As senhas novas não conferem.", true);
    try {
      await api("/me/senha", { method: "POST", body: { atual: $("#ms-atual").value, nova: $("#ms-nova").value }, loading: "Salvando…" });
      e.target.reset();
      toast("Senha trocada.");
    } catch (ex) { toast(ex.message, true); }
  });
  if (!admin) return;

  let editando = null;
  const abrir = (u) => {
    editando = u ? u.usuario : null;
    $("#usr-form-tit").textContent = u ? `Alterar ${u.usuario}` : "Novo usuário";
    $("#usr-login").value = u ? u.usuario : ""; $("#usr-login").disabled = !!u;
    $("#usr-nome").value = u ? u.nome : "";
    $("#usr-perfil").value = u ? u.perfil : "suporte";
    $("#usr-senha").value = ""; $("#usr-senha2").value = "";
    $("#usr-senha").closest("label").firstChild.textContent = u ? "Nova senha (deixe em branco para não trocar)" : "Senha (mínimo 8 caracteres)";
    $("#usr-form-card").hidden = false;
    $("#usr-form-card").scrollIntoView({ behavior: "smooth", block: "start" });
    (u ? $("#usr-nome") : $("#usr-login")).focus();
  };
  $("#usr-novo").addEventListener("click", () => abrir(null));
  $("#usr-cancelar").addEventListener("click", () => { $("#usr-form-card").hidden = true; });
  view.querySelectorAll("[data-usr-edit]").forEach((b) => b.addEventListener("click", () => abrir(lista.find((u) => u.usuario === b.dataset.usrEdit))));
  view.querySelectorAll("[data-usr-del]").forEach((b) => b.addEventListener("click", async () => {
    const u = lista.find((x) => x.usuario === b.dataset.usrDel);
    if (!confirm(`Remover o usuário ${u.usuario} (${u.nome})? Ele não consegue mais entrar e as sessões abertas dele são encerradas.`)) return;
    try { await api(`/usuarios/${enc(u.usuario)}`, { method: "DELETE", loading: "Removendo…" }); toast("Usuário removido."); route(true); } catch (ex) { toast(ex.message, true); }
  }));
  $("#usr-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const senha = $("#usr-senha").value;
    if (senha !== $("#usr-senha2").value) return toast("As senhas não conferem.", true);
    if (!editando && senha.length < 8) return toast("A senha precisa ter pelo menos 8 caracteres.", true);
    const body = { nome: $("#usr-nome").value, perfil: $("#usr-perfil").value, ...(senha ? { senha } : {}) };
    try {
      if (editando) await api(`/usuarios/${enc(editando)}`, { method: "POST", body, loading: "Salvando…" });
      else await api("/usuarios", { method: "POST", body: { ...body, usuario: $("#usr-login").value.trim() }, loading: "Salvando…" });
      toast(editando ? "Usuário alterado." : "Usuário criado.");
      route(true);
    } catch (ex) { toast(ex.message, true); }
  });
}

async function pagePersonalizacao() {
  const m = await fetch("/marca.json").then((r) => r.json());
  aplicarMarca(m);
  view.innerHTML = `
    <div class="page-head"><h1>Personalização</h1></div>
    <p class="muted" style="margin:-6px 0 14px">O nome e o logo do provedor aparecem na barra lateral, na aba do navegador e na tela de entrar. O resto do visual do portal não muda.</p>
    <div class="card"><div class="card-head"><h2>Provedor</h2></div>
      <form id="marca-form" class="olt-form" style="max-width:520px;display:flex;flex-direction:column;gap:12px">
        <label>Nome do provedor (no lugar de "Portal de gerência")
          <input id="marca-nome" maxlength="40" placeholder="Ex.: Neoconnect" value="${esc(m.nome)}"></label>
        <div><button class="btn primary" type="submit">Salvar nome</button></div>
      </form></div>
    <div class="card"><div class="card-head"><h2>Logo</h2></div>
      <div style="display:flex;gap:28px;flex-wrap:wrap;align-items:flex-start">
        <div><small class="muted">Como fica na barra lateral</small>
          <div class="marca-prev" style="margin-top:6px"><img class="brand-logo${m.logo ? " custom" : ""}" id="marca-prev-img" src="${esc(m.logo || "/favicon.svg")}" alt="">
            <div style="min-width:0"><b>Globaltech ACS</b><small>${esc(m.nome || "Portal de gerência")}</small></div></div></div>
        <div style="max-width:420px">
          <p class="muted" style="margin:0 0 10px">PNG, JPG ou WEBP, até 512 KB. Fica num quadrado pequeno com fundo branco: prefira o símbolo da marca (logo quadrado), não o logo comprido com o nome.</p>
          <input type="file" id="marca-file" accept="image/png,image/jpeg,image/webp">
          <div style="display:flex;gap:8px;margin-top:10px">
            <button class="btn primary" id="marca-enviar">Enviar logo</button>
            ${m.logo ? `<button class="btn" id="marca-remover">Voltar ao ícone padrão</button>` : ""}
          </div></div></div></div>`;
  $("#marca-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      aplicarMarca(await api("/marca", { method: "POST", body: { nome: $("#marca-nome").value }, loading: "Salvando…" }));
      toast("Nome salvo.");
      route(true);
    } catch (ex) { toast(ex.message, true); }
  });
  $("#marca-enviar").addEventListener("click", async () => {
    const file = $("#marca-file").files[0];
    if (!file) return toast("Escolha o arquivo do logo.", true);
    try {
      // Reduz para 256 px (o logo aparece com 36 px); mantém PNG transparente
      aplicarMarca(await api("/marca/logo", { method: "POST", body: { dataUrl: await shrinkImage(file, 256) }, loading: "Enviando logo…" }));
      toast("Logo salvo.");
      route(true);
    } catch (ex) { toast(ex.message, true); }
  });
  const rm = $("#marca-remover");
  if (rm) rm.addEventListener("click", async () => {
    if (!confirm("Tirar o logo do provedor e voltar ao ícone padrão?")) return;
    try { aplicarMarca(await api("/marca/logo", { method: "DELETE", loading: "Removendo…" })); toast("Logo removido."); route(true); } catch (ex) { toast(ex.message, true); }
  });
}

// ---------- Mapa da Rede (camadas como no Google Earth: KMZ/KML do provedor e clientes do SGP/Hubsoft) ----------
let mapaObj = null, mapaLeaflet = null;
const MAPA_CORES = { online: "#14a05a", offline: "#9aa3b2", energia: "#e8890c", fibra: "#e03a3a", sem: "#1f5eff" };
const MAPA_ESTADOS = { online: "Online", offline: "Offline", energia: "Sem energia", fibra: "Fibra/LOS", sem: "Sem aparelho no ACS" };
function mapaVis() { try { return JSON.parse(localStorage.getItem("mapa:vis")) || {}; } catch { return {}; } }
function mapaSalvarVis(v) { try { localStorage.setItem("mapa:vis", JSON.stringify(v)); } catch {} }
function carregarLeaflet() {
  if (window.L) return Promise.resolve();
  if (mapaLeaflet) return mapaLeaflet;
  return (mapaLeaflet = new Promise((ok, falha) => {
    const css = document.createElement("link");
    css.rel = "stylesheet"; css.href = "/vendor/leaflet/leaflet.css";
    document.head.appendChild(css);
    const s = document.createElement("script");
    s.src = "/vendor/leaflet/leaflet.js";
    s.onload = ok; s.onerror = () => { mapaLeaflet = null; falha(new Error("Não consegui carregar a biblioteca do mapa")); };
    document.head.appendChild(s);
  }));
}
const mapaTexto = (s) => esc(s).replace(/\n/g, "<br>");
// Ícone do KMZ: tamanho pela escala do KML; ponta embaixo para alfinetes/"paddle" do Google, senão o hotSpot do KML
// (fração, y a partir de baixo) ou o centro
const mapaIcones = new Map();
function mapaIcone(e) {
  const k = `${e.icone}|${e.escala || 1}|${e.ancora || ""}`;
  if (mapaIcones.has(k)) return mapaIcones.get(k);
  const t = Math.round(26 * (e.escala || 1));
  const [ax, ay] = e.ancora ? [e.ancora[0] * t, (1 - e.ancora[1]) * t]
    : /\/(paddle|pushpin)\//.test(e.icone) ? [t / 2, t] : [t / 2, t / 2];
  const ic = L.icon({ iconUrl: e.icone, iconSize: [t, t], iconAnchor: [ax, ay], popupAnchor: [0, -ay] });
  mapaIcones.set(k, ic);
  return ic;
}

// Abas da página Mapa da Rede. O editor só aparece para o administrador (salvar no mapa é só dele)
const mapaAbas = (aba) => PERFIL === "admin" ? `<nav class="olt-abas">${[["mapa", "Mapa"], ["editor-kmz", "Editor de Mapa KMZ"]].map(([k, n]) =>
  `<a href="#/${k}" class="${k === aba ? "on" : ""}">${n}</a>`).join("")}</nav>` : "";
// Editor de Mapa KMZ: aplicativo separado em public/ftth (o CSS dele é global), num iframe
async function pageEditorKmz(params) {
  if (PERFIL !== "admin") throw new Error("Só o administrador edita o mapa.");
  const id = params.get("camada") || "";
  view.innerHTML = `${mapaAbas("editor-kmz")}<iframe class="card mapa-editor" title="Editor de Mapa KMZ" src="/ftth/index.html${id ? "?camada=" + enc(id) : ""}"></iframe>`;
}

async function pageMapa() {
  await carregarLeaflet();
  const [r, cli, otdrs] = await Promise.all([api("/mapa"), api("/mapa/clientes"), api("/mapa/otdr")]);
  const vis = mapaVis();
  const ligado = (k, padrao = true) => (vis[k] === undefined ? padrao : !!vis[k]);
  view.innerHTML = `${mapaAbas("mapa")}<div class="mapa-wrap">
    <aside class="card mapa-painel">
      <div class="mapa-sec"><b>Fundo do mapa</b>
        <label><input type="radio" name="mapa-fundo" value="ruas" ${vis.fundo !== "satelite" ? "checked" : ""}> Ruas (OpenStreetMap)</label>
        <label><input type="radio" name="mapa-fundo" value="satelite" ${vis.fundo === "satelite" ? "checked" : ""}> Satélite (Esri)</label></div>
      <div class="mapa-sec"><b>Camadas</b><div id="mapa-arvore"></div></div>
      <div class="mapa-sec mapa-acoes">
        <label class="btn primary sm">Importar KMZ/KML<input type="file" id="mapa-arq" accept=".kmz,.kml" hidden></label>
        <button class="btn sm" id="mapa-tudo">Ver tudo</button></div>
      <div class="mapa-sec" id="mapa-cli"></div>
      <div class="mapa-sec" id="mapa-otdr"></div>
    </aside>
    <div class="card mapa-area"><div id="mapa"></div></div></div>`;

  if (mapaObj) { mapaObj.remove(); mapaObj = null; }
  const map = (mapaObj = L.map("mapa", { preferCanvas: true, zoomControl: true }).setView([-15.8, -47.9], 4));
  // O portal manda Referrer-Policy same-origin; o OpenStreetMap bloqueia pedidos sem Referer (política de uso dos
  // servidores dele). Nos fundos do mapa vai só a origem do portal, sem o caminho da página.
  const ref = { referrerPolicy: "strict-origin-when-cross-origin" };
  const fundos = {
    ruas: L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { ...ref, maxZoom: 19, attribution: "© OpenStreetMap" }),
    satelite: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { ...ref, maxZoom: 19, maxNativeZoom: 18, attribution: "Imagens © Esri, Maxar, Earthstar Geographics" }),
  };
  let fundo = fundos[vis.fundo === "satelite" ? "satelite" : "ruas"].addTo(map);
  view.querySelectorAll("[name=mapa-fundo]").forEach((x) => x.addEventListener("change", () => {
    map.removeLayer(fundo); fundo = fundos[x.value].addTo(map); fundo.bringToBack();
    vis.fundo = x.value; mapaSalvarVis(vis);
  }));

  // Cada camada KML: um grupo por pasta; o grupo aparece se a camada e todas as pastas acima estiverem marcadas
  const camadas = r.camadas.map((c) => ({ ...c, geo: null, grupos: null }));
  const marcar = (k, on) => { vis[k] = on; mapaSalvarVis(vis); };
  const pastaVisivel = (c, i) => { for (let p = i; p != null && p >= 0; p = c.geo.pastas[p].pai) if (!ligado(`${c.id}/${p}`)) return false; return true; };
  function estiloDe(c, f) {
    const e = c.geo.estilos[f.properties.estilo] || {};
    // O Leaflet aplica este estilo também nos pontos (círculos): sem isto a cor do ponto do KML se perdia
    if (f.geometry.type === "Point") return { color: "#fff", weight: 1, opacity: 1, fillColor: e.ponto || e.linha || "#1f5eff", fillOpacity: 0.95 };
    return { color: e.linha || e.area || "#1f5eff", opacity: e.linhaOp ?? 1, weight: e.largura || 2,
      fillColor: e.area || e.linha || "#1f5eff", fillOpacity: e.semArea ? 0 : e.areaOp ?? 0.25 };
  }
  async function montar(c) {
    if (c.grupos) return;
    c.geo = await (await fetch(`/api/mapa/camadas/${c.id}`)).json();
    // Cabos (linhas) ligam e desligam um a um; a chave guardada é "<camada>/f<número do item>"
    c.linhas = [];
    c.geo.features.forEach((f, i) => { f.id = i; });
    const porPasta = {};
    for (const f of c.geo.features) (porPasta[f.properties.pasta] = porPasta[f.properties.pasta] || []).push(f);
    c.grupos = {};
    for (const [p, fs] of Object.entries(porPasta)) {
      c.grupos[p] = L.geoJSON({ type: "FeatureCollection", features: fs }, {
        style: (f) => estiloDe(c, f),
        pointToLayer: (f, ll) => {
          const e = c.geo.estilos[f.properties.estilo] || {};
          // Camada importada antes da v2026.12.11-4: o ícone de dentro do KMZ não foi guardado (fica o círculo até reimportar)
          if (!/^(\/api\/mapa\/|https?:\/\/)/.test(e.icone || "")) return L.circleMarker(ll, { radius: e.raio || 5, color: "#fff", weight: 1, fillColor: e.ponto || e.linha || "#1f5eff", fillOpacity: 0.95 });
          return L.marker(ll, { icon: mapaIcone(e) });
        },
        onEachFeature: (f, l) => {
          const pasta = f.properties.pasta >= 0 ? c.geo.pastas[f.properties.pasta].nome : c.nome;
          if (f.geometry.type === "LineString") c.linhas.push({ i: f.id, k: `${c.id}/f${f.id}`, f, l, pasta: f.properties.pasta });
          l.bindPopup(`<b>${esc(f.properties.nome || "(sem nome)")}</b><div class="muted">${esc(c.nome)} › ${esc(pasta)}</div>${f.properties.desc ? `<div class="mapa-desc">${mapaTexto(f.properties.desc)}</div>` : ""}`);
        },
      });
    }
  }
  function aplicar(c) {
    if (!c.grupos) return;
    for (const x of c.linhas) {
      const g = c.grupos[x.pasta];
      if (ligado(x.k)) { if (!g.hasLayer(x.l)) g.addLayer(x.l); } else if (g.hasLayer(x.l)) g.removeLayer(x.l);
    }
    for (const [p, g] of Object.entries(c.grupos)) {
      const on = ligado(c.id) && (Number(p) < 0 || pastaVisivel(c, Number(p)));
      if (on && !map.hasLayer(g)) g.addTo(map); else if (!on && map.hasLayer(g)) map.removeLayer(g);
    }
  }

  // Clientes
  const cliGrupo = L.featureGroup();
  function montarClientes() {
    cliGrupo.clearLayers();
    for (const x of cli.itens) {
      if (!ligado("cli/" + x.estado) || !ligado("cliOlt/" + x.grupo)) continue;
      L.circleMarker([x.lat, x.lng], { radius: 6, color: "#fff", weight: 1.5, fillColor: MAPA_CORES[x.estado], fillOpacity: 0.95 })
        .bindPopup(`<b>${esc(x.nome || "Cliente")}</b><div class="muted">${esc(MAPA_ESTADOS[x.estado])}${x.onuTxt ? ` · ONU ${esc(x.onuTxt)}` : ""}</div>
          ${x.endereco ? `<div>${esc(x.endereco)}</div>` : ""}
          <div>${x.cliente ? `cliente ${sgpClienteLink(x.cliente)}` : ""}${x.contrato ? ` · contrato ${esc(x.contrato)}` : ""}</div>
          ${x.aparelho ? `<a href="#/device/${enc(x.aparelho)}">Abrir aparelho ›</a>` : ""}`)
        .addTo(cliGrupo);
    }
    if (ligado("clientes") && !map.hasLayer(cliGrupo)) cliGrupo.addTo(map);
    if (!ligado("clientes") && map.hasLayer(cliGrupo)) map.removeLayer(cliGrupo);
  }

  const cliRodando = () => { const t = cli.trabalho || {}; return !!((t.olt && !t.fim) || (t.fila || []).length); };
  const cliNaFila = (id) => { const t = cli.trabalho || {}; return (t.olt === id && !t.fim) || (t.fila || []).some((f) => f.olt === id); };
  const descendentes = (c, i) => c.geo.pastas.flatMap((p, j) => (p.pai === i ? [j, ...descendentes(c, j)] : []));
  const linhasDe = (c, pastas) => c.linhas.filter((x) => pastas.includes(x.pasta));
  const pastaLigada = (c, x) => x.pasta < 0 || ligado(`${c.id}/${x.pasta}`);
  const marcarVarios = (ks, on) => { for (const k of ks) vis[k] = on; mapaSalvarVis(vis); };
  const metros = (f) => f.geometry.coordinates.reduce((s, p, k, v) => (k ? s + L.latLng(v[k - 1][1], v[k - 1][0]).distanceTo([p[1], p[0]]) : 0), 0);
  const kmTxt = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2).replace(".", ",")} km`);
  // Destaca um cabo por cima dos outros; devolve a função que apaga o destaque
  function destacar(f) {
    const h = L.polyline(f.geometry.coordinates.map(([lng, lat]) => [lat, lng]), { color: "#facc15", weight: 9, opacity: 0.75, interactive: false }).addTo(map);
    return () => map.removeLayer(h);
  }
  const itemCabo = (c, x) => `<li><div class="mapa-cam"><label title="${esc(x.f.properties.nome)}"><input type="checkbox" data-cabo="${x.k}" ${ligado(x.k) && pastaLigada(c, x) ? "checked" : ""}>
    <i class="mapa-traco" style="background:${esc(estiloDe(c, x.f).color)}"></i> ${esc(x.f.properties.nome || "(sem nome)")}</label><span class="muted">${kmTxt(metros(x.f))}</span>
    <button class="btn sm ghost" data-cabo-zoom="${x.k}" title="Mostrar este cabo no mapa">⌖</button></div></li>`;
  function listaCabos(c, pasta) {
    const l = linhasDe(c, [pasta]), k = `${c.id}/cabos/${pasta}`;
    return l.length ? `<details class="mapa-cabos" ${ligado("abrir/" + k, l.length <= 20) ? "open" : ""} data-abrir="${k}"><summary class="muted">${l.length} ${l.length === 1 ? "cabo" : "cabos"}</summary><ul>${l.map((x) => itemCabo(c, x)).join("")}</ul></details>` : "";
  }
  const acharLinha = (k) => { const c = camadas.find((y) => y.id === k.split("/")[0]); return [c, c.linhas.find((x) => x.k === k)]; };

  // Caixas da árvore conforme o que está guardado; "meio marcada" quando alguma pasta de dentro está desligada
  function sincronizar(c) {
    const caixa = (k) => $(`#mapa-arvore [data-${k.includes("/") ? "pasta" : "cam"}="${k}"]`);
    const raiz = caixa(c.id);
    if (raiz) raiz.checked = ligado(c.id);
    if (!c.geo) return;
    const meio = (ks) => ks.some((k) => !ligado(k));
    c.geo.pastas.forEach((_, i) => {
      const el = caixa(`${c.id}/${i}`);
      if (!el) return;
      el.checked = ligado(`${c.id}/${i}`);
      const ds = descendentes(c, i);
      el.indeterminate = el.checked && meio([...ds.map((j) => `${c.id}/${j}`), ...linhasDe(c, [i, ...ds]).map((x) => x.k)]);
    });
    for (const x of c.linhas) { const el = $(`#mapa-arvore [data-cabo="${x.k}"]`); if (el) el.checked = ligado(x.k) && pastaLigada(c, x); }
    if (raiz) raiz.indeterminate = raiz.checked && meio([...c.geo.pastas.map((_, i) => `${c.id}/${i}`), ...c.linhas.map((x) => x.k)]);
  }

  function arvore() {
    const ramo = (c, pai) => c.geo.pastas.map((p, i) => [p, i]).filter(([p]) => p.pai === pai).map(([p, i]) => {
      const dentro = ramo(c, i);
      return `<li><label><input type="checkbox" data-pasta="${c.id}/${i}" ${ligado(`${c.id}/${i}`) ? "checked" : ""}> ${esc(p.nome)}</label>${listaCabos(c, i)}${dentro ? `<ul>${dentro}</ul>` : ""}</li>`;
    }).join("");
    const cont = {}, porGrupo = {};
    for (const x of cli.itens) { cont[x.estado] = (cont[x.estado] || 0) + 1; porGrupo[x.grupo] = (porGrupo[x.grupo] || 0) + 1; }
    const t = cli.trabalho || {};
    // Uma caixa por OLT: marcar uma OLT ainda não importada importa (fila no servidor); desmarcar só esconde
    const oltItem = (o) => {
      const naFila = cliNaFila(o.id), on = naFila || (o.importado && ligado("cliOlt/" + o.id));
      const st = t.olt === o.id && !t.fim ? `importando ${t.feitos}/${t.total}` : naFila ? "na fila" : o.importado ? `${porGrupo[o.id] || 0}` : "não importada";
      return `<li><div class="mapa-cam"><label><input type="checkbox" data-cliolt="${esc(o.id)}" ${on ? "checked" : ""} ${naFila ? "disabled" : ""}> ${esc(o.nome)}</label>
        <span class="muted">${esc(st)}</span>
        ${o.importado && !naFila ? `<button class="btn sm ghost" data-cli-atu="${esc(o.id)}" title="Importar de novo (${o.importado.comLocal} de ${o.importado.onus} ONUs com localização em ${esc(fmtDate(o.importado.em))})">↻</button>` : ""}</div></li>`;
    };
    $("#mapa-arvore").innerHTML = `<ul class="mapa-arv">
      ${camadas.map((c) => `<li><div class="mapa-cam"><label><input type="checkbox" data-cam="${c.id}" ${ligado(c.id) ? "checked" : ""}> <b>${esc(c.nome)}</b></label>
        <span class="muted">${c.itens}</span>
        <button class="btn sm ghost" data-zoom="${c.id}" title="Aproximar">⌖</button>
        ${PERFIL === "admin" ? `<a class="btn sm ghost" href="#/editor-kmz?camada=${c.id}" title="Abrir no Editor de Mapa KMZ">Editar</a>` : ""}
        <button class="btn sm ghost" data-ren="${c.id}" title="Renomear">✎</button>
        <button class="btn sm ghost" data-del="${c.id}" title="Apagar">✕</button></div>
        ${c.geo ? listaCabos(c, -1) : ""}${c.geo && c.geo.pastas.length ? `<details ${ligado("abrir/" + c.id, false) ? "open" : ""} data-abrir="${c.id}"><summary class="muted">pastas</summary><ul>${ramo(c, null)}</ul></details>` : ""}</li>`).join("")}
      <li><div class="mapa-cam"><label><input type="checkbox" data-cam="clientes" ${ligado("clientes") ? "checked" : ""}> <b>Clientes</b></label><span class="muted">${cli.itens.length}</span></div>
        <ul>${Object.keys(MAPA_ESTADOS).filter((e) => cont[e]).map((e) => `<li><label><input type="checkbox" data-cli="${e}" ${ligado("cli/" + e) ? "checked" : ""}>
          <i class="mapa-bola" style="background:${MAPA_CORES[e]}"></i> ${MAPA_ESTADOS[e]} <span class="muted">${cont[e]}</span></label></li>`).join("")}
          <li class="muted" style="font-size:12px;margin-top:6px">OLTs</li>
          ${cli.olts.map(oltItem).join("")}
          ${cli.antigo ? `<li><div class="mapa-cam"><label><input type="checkbox" data-cliolt="acs" ${ligado("cliOlt/acs") ? "checked" : ""}> Aparelhos do ACS (antiga)</label>
            <span class="muted">${porGrupo.acs || 0}</span><button class="btn sm ghost" data-cli-antiga title="Tirar do mapa a importação antiga">✕</button></div></li>` : ""}</ul></li>
    </ul>${camadas.length ? "" : `<div class="muted" style="font-size:13px">Nenhum KMZ importado ainda.</div>`}`;
    // Marcar/desmarcar em cascata, como no Google Earth: a camada ou a pasta leva junto todas as pastas de dentro;
    // marcar uma pasta marca também as de cima (senão ela continuaria escondida)
    $("#mapa-arvore").querySelectorAll("[data-cam]").forEach((x) => x.addEventListener("change", async () => {
      marcar(x.dataset.cam, x.checked);
      if (x.dataset.cam === "clientes") return montarClientes();
      const c = camadas.find((y) => y.id === x.dataset.cam);
      if (c.geo) marcarVarios([...c.geo.pastas.map((_, i) => `${c.id}/${i}`), ...c.linhas.map((y) => y.k)], x.checked);
      if (x.checked && !c.grupos) { await montar(c); arvore(); }
      sincronizar(c);
      aplicar(c);
    }));
    $("#mapa-arvore").querySelectorAll("[data-pasta]").forEach((x) => x.addEventListener("change", () => {
      const [id, n] = x.dataset.pasta.split("/"), c = camadas.find((y) => y.id === id), i = Number(n);
      const ps = [i, ...descendentes(c, i)];
      marcarVarios([...ps.map((j) => `${id}/${j}`), ...linhasDe(c, ps).map((y) => y.k)], x.checked);
      if (x.checked) { for (let p = c.geo.pastas[i].pai; p != null && p >= 0; p = c.geo.pastas[p].pai) marcar(`${id}/${p}`, true); marcar(id, true); }
      sincronizar(c);
      aplicar(c);
    }));
    // Um cabo só. Marcar um cabo de uma pasta desligada liga a pasta sem trazer junto os outros cabos dela
    $("#mapa-arvore").querySelectorAll("[data-cabo]").forEach((el) => el.addEventListener("change", () => {
      const [c, x] = acharLinha(el.dataset.cabo);
      if (el.checked) {
        if (!pastaLigada(c, x)) marcarVarios(linhasDe(c, [x.pasta]).map((y) => y.k), false);
        const acima = [c.id];
        for (let p = x.pasta; p != null && p >= 0; p = c.geo.pastas[p].pai) acima.push(`${c.id}/${p}`);
        marcarVarios(acima, true);
      }
      marcar(x.k, el.checked);
      sincronizar(c);
      aplicar(c);
    }));
    $("#mapa-arvore").querySelectorAll("[data-cabo-zoom]").forEach((el) => el.addEventListener("click", () => {
      const [, x] = acharLinha(el.dataset.caboZoom);
      map.fitBounds(x.l.getBounds(), { padding: [30, 30] });
      setTimeout(destacar(x.f), 4000);
    }));
    camadas.forEach(sincronizar);
    $("#mapa-arvore").querySelectorAll("[data-abrir]").forEach((x) => x.addEventListener("toggle", () => marcar("abrir/" + x.dataset.abrir, x.open)));
    $("#mapa-arvore").querySelectorAll("[data-cli]").forEach((x) => x.addEventListener("change", () => { marcar("cli/" + x.dataset.cli, x.checked); montarClientes(); }));
    const importarOlt = async (o, de_novo) => {
      if (!confirm(`${de_novo ? "Importar de novo" : "Importar"} os clientes das ${o.onus} ONUs da OLT ${o.nome}? O portal consulta o ${SISTEMA} uma ONU por vez (alguns minutos); outras OLTs marcadas esperam na fila.`)) return false;
      try {
        cli.trabalho = await api("/mapa/clientes/importar", { method: "POST", body: { olt: o.id }, loading: false });
        marcar("cliOlt/" + o.id, true); marcar("clientes", true);
        arvore(); painelClientes(); acompanhar();
        return true;
      } catch (e) { toast(e.message, true); return false; }
    };
    $("#mapa-arvore").querySelectorAll("[data-cliolt]").forEach((x) => x.addEventListener("change", async () => {
      const id = x.dataset.cliolt, o = cli.olts.find((y) => y.id === id);
      if (x.checked && o && !o.importado) { if (!(await importarOlt(o))) x.checked = false; return; }
      marcar("cliOlt/" + id, x.checked);
      if (x.checked) marcar("clientes", true);
      arvore(); montarClientes();
    }));
    $("#mapa-arvore").querySelectorAll("[data-cli-atu]").forEach((x) => x.addEventListener("click", () => importarOlt(cli.olts.find((y) => y.id === x.dataset.cliAtu), true)));
    $("#mapa-arvore").querySelector("[data-cli-antiga]")?.addEventListener("click", async () => {
      if (!confirm("Tirar do mapa a importação antiga (pelos aparelhos do ACS)? As OLTs importadas continuam.")) return;
      try { await api("/mapa/clientes", { method: "DELETE", loading: false }); Object.assign(cli, await api("/mapa/clientes")); montarClientes(); arvore(); painelClientes(); } catch (e) { toast(e.message, true); }
    });
    $("#mapa-arvore").querySelectorAll("[data-zoom]").forEach((x) => x.addEventListener("click", async () => {
      const c = camadas.find((y) => y.id === x.dataset.zoom);
      await montar(c);
      const b = L.featureGroup(Object.values(c.grupos)).getBounds();
      if (b.isValid()) map.fitBounds(b, { padding: [20, 20] });
    }));
    $("#mapa-arvore").querySelectorAll("[data-ren]").forEach((x) => x.addEventListener("click", async () => {
      const c = camadas.find((y) => y.id === x.dataset.ren);
      const nome = prompt("Nome da camada:", c.nome);
      if (!nome) return;
      try { c.nome = (await api(`/mapa/camadas/${c.id}/nome`, { method: "POST", body: { nome }, loading: false })).nome; arvore(); } catch (e) { toast(e.message, true); }
    }));
    $("#mapa-arvore").querySelectorAll("[data-del]").forEach((x) => x.addEventListener("click", async () => {
      const c = camadas.find((y) => y.id === x.dataset.del);
      if (!confirm(`Apagar a camada "${c.nome}" do mapa? O arquivo KMZ original não é afetado.`)) return;
      try { await api(`/mapa/camadas/${c.id}`, { method: "DELETE", loading: "Apagando…" }); toast("Camada apagada."); route(true); } catch (e) { toast(e.message, true); }
    }));
  }

  // Clientes: as OLTs são escolhidas na lista de camadas (Clientes › OLTs); aqui só o andamento
  function painelClientes() {
    const t = cli.trabalho || {};
    $("#mapa-cli").innerHTML = `<b>Clientes no mapa</b>
      <div class="muted" style="font-size:13px">Em Camadas › Clientes, marque as OLTs: cada OLT marcada pela primeira vez é importada (localização no ${esc(SISTEMA)} pelo contrato, login, serial ou MAC da ONU), uma OLT por vez. Cor = situação da ONU na OLT.</div>
      ${t.olt && !t.fim ? `<div class="mapa-aviso">Importando ${esc(t.oltNome || "")}… ${t.feitos}/${t.total} ONUs (${t.comLocal} com localização)${(t.fila || []).length ? `<br>Na fila: ${(t.fila || []).map((f) => esc(f.nome)).join(", ")}` : ""}</div>` : ""}
      ${t.fim && t.erro ? `<div class="rst-erro">A importação da OLT ${esc(t.oltNome || "")} parou: ${esc(t.erro)}</div>` : ""}`;
  }
  function acompanhar() {
    clearInterval(pageTimer);
    pageTimer = setInterval(async () => {
      if (!location.hash.startsWith("#/mapa")) return clearInterval(pageTimer);
      try {
        const antes = cli.trabalho && cli.trabalho.olt;
        Object.assign(cli, await api("/mapa/clientes"));
        const t = cli.trabalho || {};
        painelClientes();
        // Terminou uma OLT (passou para a próxima da fila ou acabou): redesenha os clientes
        if (t.olt !== antes || t.fim) { montarClientes(); arvore(); }
        else { const st = $(`#mapa-arvore [data-cliolt="${CSS.escape(t.olt || "")}"]`)?.closest(".mapa-cam")?.querySelector(".muted"); if (st) st.textContent = `importando ${t.feitos}/${t.total}`; }
        if (!cliRodando()) { clearInterval(pageTimer); toast(`${t.oltNome}: ${t.comLocal} de ${t.total} ONUs com localização.`); }
      } catch {}
    }, 3000);
  }

  // ---------- Medições de OTDR: eventos do .sor marcados ao longo de um cabo do KMZ ----------
  const otdrGrupo = L.featureGroup().addTo(map);
  let marcando = null;
  // Caminho a partir do ponto clicado, no sentido escolhido; a distância no mapa = distância na fibra ÷ (1 + sobra)
  function otdrCaminho(pos, sentido = pos.sentido) {
    const ps = pos.linha.map(([lng, lat]) => L.latLng(lat, lng));
    const a = ps[pos.i], b = ps[pos.i + 1];
    const ini = L.latLng(a.lat + (b.lat - a.lat) * pos.t, a.lng + (b.lng - a.lng) * pos.t);
    return [ini, ...(sentido === 1 ? ps.slice(pos.i + 1) : ps.slice(0, pos.i + 1).reverse())];
  }
  const comprimento = (cam) => cam.reduce((s, p, k) => (k ? s + cam[k - 1].distanceTo(p) : 0), 0);
  function pontoEm(cam, m) {
    for (let k = 1; k < cam.length; k++) {
      const d = cam[k - 1].distanceTo(cam[k]);
      if (m <= d) { const f = d ? m / d : 0; return { ll: L.latLng(cam[k - 1].lat + (cam[k].lat - cam[k - 1].lat) * f, cam[k - 1].lng + (cam[k].lng - cam[k - 1].lng) * f), passou: 0, ate: k }; }
      m -= d;
    }
    return { ll: cam[cam.length - 1], passou: m, ate: cam.length };
  }
  const fmtKm = (km) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(3).replace(".", ",")} km`);
  const OTDR_COR = { inicio: "#222", emenda: "#f2c200", alta: "#e8890c", conector: "#1f5eff", fim: "#e03a3a" };
  function desenharOtdr() {
    otdrGrupo.clearLayers();
    for (const m of otdrs) {
      if (!m.pos || !ligado("otdr/" + m.id)) continue;
      const cam = otdrCaminho(m.pos), fator = 1 + m.pos.sobra / 100;
      const fim = pontoEm(cam, (m.med.km * 1000) / fator);
      L.polyline([...cam.slice(0, fim.ate), fim.ll], { color: "#8e24aa", weight: 5, opacity: 0.7, dashArray: "8 6" }).addTo(otdrGrupo);
      m.med.eventos.forEach((e, k) => {
        const p = pontoEm(cam, (e.km * 1000) / fator);
        const tipo = e.tipo === "emenda" && e.perda >= 0.5 ? "alta" : e.tipo;
        const nomeT = { inicio: "Início da medição", emenda: "Emenda", alta: "Perda alta", conector: "Conector/reflexão", fim: "Fim da fibra" }[tipo];
        L.circleMarker(p.ll, { radius: tipo === "fim" ? 9 : 6, color: "#fff", weight: 2, fillColor: OTDR_COR[tipo], fillOpacity: 1 })
          .bindPopup(`<b>${nomeT}</b> <span class="muted">(evento ${k + 1})</span><div class="muted">${esc(m.nome)}${m.pos.cabo ? ` › ${esc(m.pos.cabo)}` : ""}</div>
            <div>${fmtKm(e.km)} na fibra ≈ ${fmtKm(e.km / fator)} no mapa (sobra ${m.pos.sobra}%)</div>
            ${e.tipo !== "inicio" && e.tipo !== "fim" ? `<div>Perda ${e.perda.toFixed(2).replace(".", ",")} dB${e.refl ? ` · reflexão ${e.refl.toFixed(1).replace(".", ",")} dB` : ""}</div>` : ""}
            ${e.tipo === "fim" && m.med.total != null ? `<div>Perda total ${m.med.total.toFixed(2).replace(".", ",")} dB</div>` : ""}
            ${p.passou > 1 ? `<div class="rst-erro">A medição passa ${Math.round(p.passou)} m do fim da linha do KMZ: o ponto ficou no fim da linha.</div>` : ""}
            ${e.coment ? `<div>${esc(e.coment)}</div>` : ""}`)
          .addTo(otdrGrupo);
      });
    }
  }
  // Clique no mapa: cabos (linhas visíveis do KMZ) até 25 px, do mais perto ao mais longe. Volta mais de um quando
  // passam praticamente no mesmo lugar (até 8 px além do mais perto)
  function acharCabos(ll) {
    const alvo = map.latLngToLayerPoint(ll), achados = [];
    for (const c of camadas) {
      if (!c.geo || !ligado(c.id)) continue;
      c.geo.features.forEach((f, fi) => {
        let melhor = null;
        if (f.geometry.type !== "LineString" || !ligado(`${c.id}/f${fi}`) || (f.properties.pasta >= 0 && !pastaVisivel(c, f.properties.pasta))) return;
        const ps = f.geometry.coordinates.map(([lng, lat]) => map.latLngToLayerPoint([lat, lng]));
        for (let i = 0; i < ps.length - 1; i++) {
          const q = L.LineUtil.closestPointOnSegment(alvo, ps[i], ps[i + 1]), d = q.distanceTo(alvo);
          if (!melhor || d < melhor.d) { const seg = ps[i].distanceTo(ps[i + 1]); melhor = { d, camada: c.id, f: fi, i, t: seg ? ps[i].distanceTo(q) / seg : 0, linha: f.geometry.coordinates, item: f, cor: estiloDe(c, f).color,
            onde: f.properties.pasta >= 0 ? c.geo.pastas[f.properties.pasta].nome : c.nome }; }
        }
        if (melhor && melhor.d <= 25) achados.push(melhor);
      });
    }
    achados.sort((a, b) => a.d - b.d);
    return achados.filter((x) => x.d <= achados[0].d + 8);
  }
  // Vários cabos no mesmo lugar: pergunta qual. Passar o mouse destaca o cabo no mapa. null = fechou sem escolher
  function escolherCabo(ll, cabos) {
    return new Promise((ok) => {
      const el = document.createElement("div");
      el.className = "mapa-escolha";
      el.innerHTML = `<b>Em qual cabo o OTDR foi ligado?</b>${cabos.map((x, i) => `<button class="btn sm" data-i="${i}"><i class="mapa-traco" style="background:${esc(x.cor)}"></i>
        <span>${esc(x.item.properties.nome || "(sem nome)")}</span><span class="muted">${esc(x.onde)} · ${kmTxt(metros(x.item))}</span></button>`).join("")}`;
      const pop = L.popup({ minWidth: 280, maxWidth: 340, maxHeight: 280, autoClose: false, closeOnClick: false }).setLatLng(ll).setContent(el);
      let apagar = () => {}, escolhido = null;
      el.querySelectorAll("button").forEach((b) => {
        const x = cabos[b.dataset.i];
        b.addEventListener("mouseenter", () => { apagar(); apagar = destacar(x.item); });
        b.addEventListener("mouseleave", () => apagar());
        b.addEventListener("click", () => { escolhido = x; map.closePopup(pop); });
      });
      pop.on("remove", () => { apagar(); ok(escolhido); });
      pop.openOn(map);
    });
  }
  function pararMarcacao() {
    marcando = null;
    map.getContainer().classList.remove("mapa-marcando");
    painelOtdr();
  }
  map.getContainer().addEventListener("click", async (ev) => {
    if (!marcando || ev.target.closest(".leaflet-popup, .leaflet-control")) return;
    ev.stopPropagation();
    map.closePopup();
    const ll = map.mouseEventToLatLng(ev), cabos = acharCabos(ll);
    if (!cabos.length) return toast("Clique em cima de uma linha (cabo) do KMZ.", true);
    const cabo = cabos.length > 1 ? await escolherCabo(ll, cabos) : cabos[0];
    const m = otdrs.find((x) => x.id === marcando);
    if (!cabo || !m) return;
    // Sentido padrão: para o lado com mais cabo pela frente
    const pos = { linha: cabo.linha, i: cabo.i, t: cabo.t };
    const sentido = comprimento(otdrCaminho(pos, 1)) >= comprimento(otdrCaminho(pos, -1)) ? 1 : -1;
    try {
      Object.assign(m, await api(`/mapa/otdr/${m.id}/posicao`, { method: "POST", body: { camada: cabo.camada, f: cabo.f, i: cabo.i, t: cabo.t, sentido, sobra: m.pos ? m.pos.sobra : 8 }, loading: false }));
      marcar("otdr/" + m.id, true);
      pararMarcacao();
      desenharOtdr();
      toast("Medição marcada. Se os pontos foram para o lado errado, use \"Inverter\".");
    } catch (e) { toast(e.message, true); }
  }, true);
  document.addEventListener("keydown", function escOtdr(ev) {
    if (!location.hash.startsWith("#/mapa")) return document.removeEventListener("keydown", escOtdr);
    if (ev.key === "Escape" && marcando) pararMarcacao();
  });
  function painelOtdr() {
    $("#mapa-otdr").innerHTML = `<b>Medições OTDR</b>
      <div class="muted" style="font-size:13px">Importe o .sor do OTDR e clique no cabo onde ele foi ligado: os eventos (emendas, perda alta, fim da fibra) aparecem ao longo do cabo.</div>
      ${marcando ? `<div class="mapa-aviso">Clique no mapa, em cima do cabo, no ponto onde o OTDR foi ligado. <button class="btn sm ghost" id="otdr-cancelar">Cancelar</button></div>` : ""}
      <ul class="mapa-arv">${otdrs.map((m) => `<li class="mapa-otdr-item"><div class="mapa-cam"><label><input type="checkbox" data-otdr="${m.id}" ${ligado("otdr/" + m.id) ? "checked" : ""}> <b>${esc(m.nome)}</b></label>
        <span class="muted">${fmtKm(m.med.km)}</span>
        ${m.pos ? `<button class="btn sm ghost" data-otdr-zoom="${m.id}" title="Aproximar">⌖</button>` : ""}
        <button class="btn sm ghost" data-otdr-del="${m.id}" title="Apagar">✕</button></div>
        <div class="muted" style="font-size:12px">${m.med.lambda} nm · ${m.med.eventos.length} eventos${m.med.total != null ? ` · perda total ${m.med.total.toFixed(2).replace(".", ",")} dB` : ""}${m.med.data ? ` · ${esc(fmtDate(m.med.data))}` : ""}</div>
        ${m.pos ? `<div class="mapa-acoes" style="font-size:12px">${m.pos.cabo ? `<span class="muted">Cabo: ${esc(m.pos.cabo)}</span>` : ""}
            <label>Sobra <input type="number" min="0" max="50" step="1" value="${m.pos.sobra}" data-otdr-sobra="${m.id}" style="width:52px"> %</label>
            <button class="btn sm" data-otdr-inv="${m.id}">Inverter</button><button class="btn sm ghost" data-otdr-marcar="${m.id}">Remarcar</button></div>`
          : `<div class="mapa-acoes"><button class="btn sm primary" data-otdr-marcar="${m.id}">Marcar início no mapa</button></div>`}</li>`).join("")}</ul>
      <div class="mapa-acoes"><label class="btn sm">Importar .sor<input type="file" id="otdr-arq" accept=".sor" hidden></label></div>`;
    const salvar = async (m, body) => {
      try { Object.assign(m, await api(`/mapa/otdr/${m.id}/posicao`, { method: "POST", body, loading: false })); desenharOtdr(); painelOtdr(); } catch (e) { toast(e.message, true); }
    };
    const med = (id) => otdrs.find((x) => x.id === id);
    $("#otdr-cancelar")?.addEventListener("click", pararMarcacao);
    $("#mapa-otdr").querySelectorAll("[data-otdr]").forEach((x) => x.addEventListener("change", () => { marcar("otdr/" + x.dataset.otdr, x.checked); desenharOtdr(); }));
    $("#mapa-otdr").querySelectorAll("[data-otdr-sobra]").forEach((x) => x.addEventListener("change", () => salvar(med(x.dataset.otdrSobra), { sobra: Number(x.value) })));
    $("#mapa-otdr").querySelectorAll("[data-otdr-inv]").forEach((x) => x.addEventListener("click", () => { const m = med(x.dataset.otdrInv); salvar(m, { sentido: -m.pos.sentido }); }));
    $("#mapa-otdr").querySelectorAll("[data-otdr-marcar]").forEach((x) => x.addEventListener("click", () => {
      if (!camadas.some((c) => c.geo && ligado(c.id))) return toast("Ligue no mapa a camada do KMZ que tem o cabo.", true);
      marcando = x.dataset.otdrMarcar;
      map.getContainer().classList.add("mapa-marcando");
      painelOtdr();
    }));
    $("#mapa-otdr").querySelectorAll("[data-otdr-zoom]").forEach((x) => x.addEventListener("click", () => {
      const m = med(x.dataset.otdrZoom), cam = otdrCaminho(m.pos), fim = pontoEm(cam, (m.med.km * 1000) / (1 + m.pos.sobra / 100));
      map.fitBounds(L.latLngBounds([...cam.slice(0, fim.ate), fim.ll]), { padding: [30, 30] });
    }));
    $("#mapa-otdr").querySelectorAll("[data-otdr-del]").forEach((x) => x.addEventListener("click", async () => {
      const m = med(x.dataset.otdrDel);
      if (!confirm(`Apagar a medição "${m.nome}" do mapa? O arquivo .sor original não é afetado.`)) return;
      try { await api(`/mapa/otdr/${m.id}`, { method: "DELETE", loading: false }); otdrs.splice(otdrs.indexOf(m), 1); desenharOtdr(); painelOtdr(); } catch (e) { toast(e.message, true); }
    }));
    $("#otdr-arq").addEventListener("change", async (ev) => {
      const f = ev.target.files[0];
      ev.target.value = "";
      if (!f) return;
      try {
        const res = await fetch("/api/mapa/otdr?" + new URLSearchParams({ nome: f.name }), { method: "POST", headers: { "X-Requested-With": "portal", "Content-Type": "application/octet-stream" }, body: f });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || res.statusText);
        otdrs.push(d);
        marcando = d.id;
        map.getContainer().classList.add("mapa-marcando");
        painelOtdr();
        toast(`"${d.nome}": ${fmtKm(d.med.km)}, ${d.med.eventos.length} eventos. Agora clique no cabo onde o OTDR foi ligado.`);
      } catch (e) { toast(e.message, true); }
    });
  }

  $("#mapa-arq").addEventListener("change", async (ev) => {
    const f = ev.target.files[0];
    ev.target.value = "";
    if (!f) return;
    showLoading(`Importando ${f.name}…`);
    try {
      if (!f.size) throw new Error("Arquivo vazio");
      if (f.size > 30 * 1048576) throw new Error("Arquivo muito grande (máximo 30 MB)");
      const enviar = async (caminho, corpo) => {
        const res = await fetch("/api/mapa/" + caminho, { method: "POST", headers: { "X-Requested-With": "portal", "Content-Type": "application/octet-stream" }, body: corpo });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || res.statusText);
        return d;
      };
      const PEDACO = 900 * 1024; // o nginx do portal aceita até 1 MB por pedido
      for (let i = 0; i < f.size; i += PEDACO) {
        $("#overlay-msg").textContent = `Importando ${f.name}… ${Math.round((i / f.size) * 100)}%`;
        await enviar(`envio?inicio=${i}`, f.slice(i, i + PEDACO));
      }
      const d = await enviar("camadas?" + new URLSearchParams({ nome: f.name, tam: f.size }));
      marcar(d.id, true);
      toast(`"${d.nome}" importado: ${d.itens} itens.`);
      hideLoading();
      await route(true);
      $(`[data-zoom="${d.id}"]`)?.click();
    } catch (e) { hideLoading(); toast(e.message, true); }
  });
  $("#mapa-tudo").addEventListener("click", () => {
    const gs = [...camadas.flatMap((c) => (c.grupos ? Object.values(c.grupos).filter((g) => map.hasLayer(g)) : [])), ...(map.hasLayer(cliGrupo) ? [cliGrupo] : []), otdrGrupo];
    const b = L.featureGroup(gs).getBounds();
    if (b.isValid()) map.fitBounds(b, { padding: [20, 20] });
  });

  for (const c of camadas) if (ligado(c.id)) { try { await montar(c); aplicar(c); } catch (e) { toast(`${c.nome}: ${e.message}`, true); } }
  montarClientes();
  arvore();
  painelClientes();
  desenharOtdr();
  painelOtdr();
  if (cliRodando()) acompanhar();
  $("#mapa-tudo").click();
}

const ROUTES = {
  usuarios: ["usuarios", "Usuários", pageUsuarios],
  ia: ["ia", "IA", pageIa],
  api: ["api", "API", pageApi],
  mapa: ["mapa", "Mapa da Rede", pageMapa],
  "editor-kmz": ["mapa", "Mapa da Rede", pageEditorKmz],
  personalizacao: ["personalizacao", "Personalização", pagePersonalizacao],
  alertas: ["alertas", "Alertas", pageAlertas],
  conferir: ["conferir", "Conferir instalação", pageConferir],
  atualizacoes: ["atualizacoes", "Atualizações", pageAtualizacoes],
  olts: ["olts", "OLTs", pageOlts],
  onus: ["onus", "ONUs", pageOnus],
  registrar: ["onus", "Registrar ONU", pageRegistrar],
  restaurar: ["onus", "Restaurar ONUs", pageRestaurar],
  backups: ["backups", "Backups", pageBackups],
  "": ["dashboard", "Dashboard", pageDashboard],
  devices: ["devices", "Dispositivos", pageDevices],
  faults: ["faults", "Falhas", pageFaults],
  firmware: ["firmware", "Firmware", pageFirmware],
  provisions: ["provisions", "Provisions", pageProvisions],
  presets: ["presets", "Presets", pagePresets],
  virtual_parameters: ["virtual_parameters", "Virtual Parameters", pageVirtualParameters],
};

async function route(silent = false) {
  clearInterval(pageTimer);
  charts.forEach((c) => c.destroy());
  charts = [];
  const [pathPart, query = ""] = location.hash.replace(/^#\/?/, "").split("?");
  const params = new URLSearchParams(query);
  const [name, ...rest] = pathPart.split("/");
  let navKey, title, run;
  // Saiu da página do dispositivo no meio de um teste de velocidade: fecha o quadro (o teste segue no servidor)
  if (name !== "device" && speedJob) finishSpeedOverlay();
  if (name === "device" && rest.length) {
    [navKey, title, run] = ["devices", "Dispositivo", () => pageDevice(decodeURIComponent(rest.join("/")))];
  } else if (name === "olt" && rest.length) {
    [navKey, title, run] = ["olts", "OLT", () => pageOlt(decodeURIComponent(rest[0]), params)];
  } else {
    [navKey, title, run] = ROUTES[name] || ROUTES[""];
  }
  document.querySelectorAll("#nav a").forEach((a) => a.classList.toggle("active", a.dataset.route === navKey));
  // Submenu Configurações: aberto quando uma página dele está na tela
  const emConfig = CONFIG_SUB.includes(navKey);
  $("#nav-config").classList.toggle("pai-ativo", emConfig);
  if (emConfig) { $("#nav-config-sub").classList.add("aberto"); $("#nav-config").classList.add("aberto"); }
  $("#page-title").textContent = title;
  $("#sidebar").classList.remove("open");
  if (!navKey.startsWith("dash")) $("#updated").textContent = "";
  if (!silent) view.innerHTML = `<div class="empty">Carregando…</div>`;
  try {
    await run(params);
  } catch (e) {
    view.innerHTML = `<div class="error-box">Erro ao carregar: ${esc(e.message)}</div>`;
  }
}

// Clique em linha de tabela abre o dispositivo
view.addEventListener("click", (e) => {
  const tr = e.target.closest("tr[data-dev]");
  if (tr && !e.target.closest("a,button")) location.hash = "#/device/" + enc(tr.dataset.dev);
});

$("#menu").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
// Clique fecha o quadro de resultado (o de "carregando" fica até o comando terminar)
$("#overlay").addEventListener("click", () => { if ($("#overlay-icon").className !== "ov-spinner") closeOverlay(); });
$("#logout").addEventListener("click", async () => {
  await api("/logout", { method: "POST", loading: false }).catch(() => {});
  location.href = "/login.html";
});

// Código do cliente com link para a ficha no sistema de gestão (SGP, Hubsoft...) em nova aba
let CLIENTE_URL = "";
function sgpClienteLink(id) {
  const tag = `<b class="client-id">${esc(id)}</b>`;
  if (!CLIENTE_URL || !/^\d+$/.test(String(id))) return tag;
  return `<a href="${esc(CLIENTE_URL.split("{id}").join(enc(id)))}" target="_blank" rel="noopener noreferrer" title="Abrir o cliente no ${esc(SISTEMA)}">${tag} ↗</a>`;
}

(async () => {
  const me = await api("/me");
  CLIENTE_URL = me.clienteUrl || "";
  SISTEMA = me.sistema || "SGP";
  $("#username").textContent = me.name;
  PERFIL = me.perfil || "admin";
  USUARIO = me.user || "";
  $("#perfil").textContent = PERFIL === "suporte" ? "Suporte" : "Administrador";
  document.body.classList.toggle("perfil-suporte", PERFIL === "suporte");
  $("#nav-config").addEventListener("click", (ev) => {
    ev.preventDefault();
    const sub = $("#nav-config-sub"), abrir = !sub.classList.contains("aberto");
    sub.classList.toggle("aberto", abrir);
    $("#nav-config").classList.toggle("aberto", abrir);
  });
  $("#avatar").textContent = (me.name || "?")[0].toUpperCase();
  fetch("/marca.json").then((r) => r.json()).then(aplicarMarca).catch(() => {});
  window.addEventListener("hashchange", () => route());
  route();
  versaoNova(); // bolinha no menu Atualizações
  iniciarSomAlertas();
})();
