// ===================== Estado do projeto =====================
const CHAVE_LOCAL = 'ftth_kmz_projeto_v1';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const novoProjeto = () => ({ versao: 1, nome: 'Projeto FTTH', cidades: [], ativo: null, rotulos: true });
const novaCidade = nome => ({ id: uid(), nome, aberto: true, oculto: false, areas: [] });
const novaArea = nome => ({
  id: uid(), nome, aberto: true, oculto: false, ocultar: {}, cor: '#ff9800', poligono: [],
  itens: { olts: [], dios: [], ceos: [], ctos: [], postes: [], cabos: [] },
});

let P = carregarLocal() || novoProjeto();
let modo = null;         // null | 'area' | 'cabo' | 'apagar' | 'mover' | 'ponto:<tipo>'
let temp = [];           // vértices em desenho
let tempRefs = [];       // ids dos elementos onde cada vértice do cabo foi "imantado"
let selecionado = null;  // id de cidade, área ou elemento
let historico = [];
const IDX = new Map();

function carregarLocal() {
  try { return JSON.parse(localStorage.getItem(CHAVE_LOCAL)); } catch { return null; }
}
function salvarLocal() {
  try { localStorage.setItem(CHAVE_LOCAL, JSON.stringify(P)); }
  catch { toast('Não foi possível salvar no navegador (projeto grande). Use "Salvar".', true); }
}
function mutar(fn) {
  historico.push(JSON.stringify(P));
  if (historico.length > 40) historico.shift();
  fn();
  salvarLocal();
  renderTudo();
}
function desfazer() {
  if (!historico.length) return toast('Nada para desfazer');
  P = JSON.parse(historico.pop());
  salvarLocal();
  renderTudo();
}

function indexar() {
  IDX.clear();
  for (const c of P.cidades) {
    IDX.set(c.id, { tipo: 'cidade', obj: c });
    for (const a of c.areas) {
      IDX.set(a.id, { tipo: 'area', obj: a, cidade: c });
      for (const t of CAMADAS) for (const it of a.itens[t]) IDX.set(it.id, { tipo: t, obj: it, area: a, cidade: c });
    }
  }
}
const areaAtiva = () => { const r = IDX.get(P.ativo); return r && r.tipo === 'area' ? r.obj : null; };

function proximoNumero(a, tipo) {
  let max = 0;
  for (const it of a.itens[tipo]) {
    const m = String(it.nome).match(/(\d+)\s*$/);
    if (m) max = Math.max(max, +m[1]);
  }
  return max + 1;
}
const nomear = (tipo, n) => `${tipo === 'cabos' ? 'CB' : TIPOS[tipo].prefixo}-${String(n).padStart(tipo === 'postes' ? 4 : 3, '0')}`;

// ===================== Mapa =====================
const map = L.map('map', { zoomControl: true }).setView([-15.78, -47.93], 4);
const bases = {
  'Ruas (OSM)': L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 20, maxNativeZoom: 19, attribution: '© OpenStreetMap' }),
  'Satélite (Esri)': L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 19, attribution: '© Esri' }),
};
bases['Ruas (OSM)'].addTo(map);
const rotulosSat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 19 });
L.control.layers(bases, { 'Nomes (sobre satélite)': rotulosSat }, { position: 'topright' }).addTo(map);
L.control.scale({ imperial: false }).addTo(map);

const canvas = L.canvas({ padding: 0.5, tolerance: 5 });
const camadaDados = L.layerGroup().addTo(map);
const camadaTemp = L.layerGroup().addTo(map);

const desenhando = () => modo === 'area' || modo === 'cabo';

function iconePonto(tipo, sel) {
  const t = TIPOS[tipo];
  return L.divIcon({
    className: 'mk' + (sel ? ' sel' : ''),
    html: `<div class="mk-${t.forma}" style="background:${t.cor}"></div>`,
    iconSize: [16, 16], iconAnchor: [8, 8],
  });
}

function eventosElemento(layer, id) {
  layer.on('click', e => { L.DomEvent.stop(e); clickElemento(id, e.latlng); });
  layer.on('dblclick', e => { L.DomEvent.stop(e); if (desenhando()) finalizar(); });
  return layer;
}

function renderMapa() {
  camadaDados.clearLayers();
  const zoom = map.getZoom();
  for (const c of P.cidades) {
    if (c.oculto) continue;
    for (const a of c.areas) {
      if (a.oculto) continue;
      const ativa = a.id === P.ativo;
      for (const anel of aneisDaArea(a)) {
        L.polygon(anel, {
          color: a.cor, weight: ativa ? 3 : 2, dashArray: ativa ? null : '6 4',
          fillOpacity: ativa ? 0.06 : 0.03, interactive: false,
        }).addTo(camadaDados);
      }
      if (!a.ocultar.cabos) {
        for (const cb of a.itens.cabos) {
          if (a.ocultar['cabo_' + cb.tipo] || cb.oculto) continue;
          const def = CABOS[cb.tipo];
          const sel = cb.id === selecionado;
          eventosElemento(L.polyline(cb.coords, {
            color: sel ? '#facc15' : cb.cor || def.cor, weight: def.peso + (sel ? 3 : 0), opacity: 0.95, bubblingMouseEvents: false,
            dashArray: def.tracejado ? '8 6' : null,
          }), cb.id).bindTooltip(`${esc(cb.nome)} · ${esc(cb.fibras)}FO · ${Geo.comprimento(cb.coords).toFixed(0)} m`, { sticky: true }).addTo(camadaDados);
        }
      }
      if (!a.ocultar.postes) {
        const r = zoom >= 18 ? 5 : zoom >= 16 ? 4 : 3;
        for (const p of a.itens.postes) {
          const sel = p.id === selecionado;
          const esquina = p.props.posicao === 'esquina';
          eventosElemento(L.circleMarker([p.lat, p.lng], {
            renderer: canvas, radius: sel ? r + 3 : r, weight: sel ? 3 : 1,
            color: sel ? '#facc15' : '#1f2933', fillColor: esquina ? '#37474f' : '#90a4ae', fillOpacity: 1,
            bubblingMouseEvents: false,
          }), p.id).bindTooltip(esc(`${p.nome}${p.props.rua ? ' · ' + p.props.rua : ''}`)).addTo(camadaDados);
        }
      }
      for (const t of ['ctos', 'ceos', 'dios', 'olts']) {
        if (a.ocultar[t]) continue;
        for (const it of a.itens[t]) {
          const m = eventosElemento(L.marker([it.lat, it.lng], {
            icon: iconePonto(t, it.id === selecionado), draggable: !modo, bubblingMouseEvents: false,
          }), it.id);
          m.on('dragend', () => {
            const ll = m.getLatLng();
            mutar(() => { it.lat = ll.lat; it.lng = ll.lng; });
          });
          if (P.rotulos && zoom >= 15) m.bindTooltip(esc(it.nome), { permanent: true, direction: 'right', offset: [8, 0], className: 'rotulo' });
          else m.bindTooltip(esc(it.nome));
          m.addTo(camadaDados);
        }
      }
    }
  }
}
map.on('zoomend', renderMapa);

// ===================== Interação com o mapa =====================
function clickElemento(id, latlng) {
  if (modo === 'apagar') return excluir(id);
  if (modo) {
    const r = IDX.get(id);
    const pos = r && r.obj.lat != null ? L.latLng(r.obj.lat, r.obj.lng) : latlng;
    return cliqueMapa(pos, r && r.obj.lat != null ? id : null);
  }
  selecionar(id);
}

function cliqueMapa(latlng, alvoId = null) {
  const a = areaAtiva();
  if (modo === 'area') {
    temp.push([latlng.lat, latlng.lng]);
    desenharTemp();
  } else if (modo === 'cabo') {
    let p = [latlng.lat, latlng.lng], ref = alvoId;
    if (!ref && $('#caboSnap').checked) {
      const s = imantar(latlng);
      if (s) { p = [s.obj.lat, s.obj.lng]; ref = s.obj.id; }
    }
    temp.push(p);
    tempRefs.push(ref);
    desenharTemp();
  } else if (modo && modo.startsWith('ponto:')) {
    if (!a) return toast('Selecione (ative) uma área primeiro', true);
    const tipo = modo.slice(6);
    const alvo = alvoId && IDX.get(alvoId);
    mutar(() => {
      const it = { id: uid(), nome: nomear(tipo, proximoNumero(a, tipo)), lat: latlng.lat, lng: latlng.lng, auto: false, props: { ...TIPOS[tipo].padrao } };
      if (alvo && alvo.tipo === 'postes' && 'poste' in it.props) it.props.poste = alvo.obj.nome;
      a.itens[tipo].push(it);
      selecionado = it.id;
    });
  } else if (modo === 'mover') {
    const r = IDX.get(selecionado);
    if (r) mutar(() => { r.obj.lat = latlng.lat; r.obj.lng = latlng.lng; });
    setModo(null);
  } else if (selecionado) {
    selecionado = null;
    renderMapa();
    renderProps();
    renderArvore();
  }
}
map.on('click', e => cliqueMapa(e.latlng));
map.on('dblclick', e => { if (desenhando()) { L.DomEvent.stop(e); finalizar(); } });
map.on('mousemove', e => { if (desenhando() && temp.length) desenharTemp(e.latlng); });

function imantar(latlng) {
  const pt = map.latLngToContainerPoint(latlng);
  let melhor = null, dmin = 14;
  for (const r of IDX.values()) {
    if (r.obj.lat == null || r.cidade.oculto || r.area.oculto || r.area.ocultar[r.tipo]) continue;
    const d = map.latLngToContainerPoint([r.obj.lat, r.obj.lng]).distanceTo(pt);
    if (d < dmin) { dmin = d; melhor = r; }
  }
  return melhor;
}

function desenharTemp(cursor) {
  camadaTemp.clearLayers();
  const cs = temp.slice();
  if (cursor) cs.push([cursor.lat, cursor.lng]);
  const cor = modo === 'area' ? (areaAtiva()?.cor || '#ff9800') : CABOS[$('#caboTipo').value].cor;
  if (modo === 'area' && cs.length >= 3) L.polygon(cs, { color: cor, dashArray: '5 5', fillOpacity: 0.08, interactive: false }).addTo(camadaTemp);
  else if (cs.length >= 2) L.polyline(cs, { color: cor, dashArray: '5 5', weight: 3, interactive: false }).addTo(camadaTemp);
  for (const p of temp) L.circleMarker(p, { radius: 4, color: cor, fillColor: '#fff', fillOpacity: 1, weight: 2, interactive: false }).addTo(camadaTemp);
  atualizarDica(cs);
}

function finalizar() {
  // remove vértices repetidos (o duplo clique gera dois cliques no mesmo ponto)
  const cs = [], refs = [];
  temp.forEach((p, i) => {
    if (cs.length && Geo.dist(cs[cs.length - 1], p) < 0.5) { refs[refs.length - 1] = refs[refs.length - 1] || tempRefs[i]; return; }
    cs.push(p); refs.push(tempRefs[i] || null);
  });
  const a = areaAtiva();
  if (!a) return setModo(null);
  if (modo === 'area') {
    if (cs.length < 3) return toast('O perímetro precisa de pelo menos 3 pontos', true);
    mutar(() => { a.poligono = cs; a.nucleos = []; });
    setModo(null);
    toast('Perímetro definido. Agora você pode gerar os postes automáticos.');
  } else if (modo === 'cabo') {
    if (cs.length < 2) return toast('O cabo precisa de pelo menos 2 pontos', true);
    // Se a ponta cair num poste que tem equipamento (CEO/CTO/DIO/OLT), usa o equipamento
    const nomeRef = id => {
      const r = id && IDX.get(id);
      if (!r) return '';
      if (r.tipo === 'postes') {
        for (const x of IDX.values()) {
          if (x.obj.lat != null && x.tipo !== 'postes' && Geo.dist([x.obj.lat, x.obj.lng], [r.obj.lat, r.obj.lng]) < 1) return x.obj.nome;
        }
      }
      return r.obj.nome;
    };
    mutar(() => {
      const cb = {
        id: uid(), nome: nomear('cabos', proximoNumero(a, 'cabos')), tipo: $('#caboTipo').value, fibras: +$('#caboFibras').value,
        coords: cs, props: { modelo: '', folga: 10, origem: nomeRef(refs[0]), destino: nomeRef(refs[refs.length - 1]) },
        postes: refs.filter((id, i) => id && IDX.get(id)?.tipo === 'postes' && id !== refs[i - 1]),
      };
      a.itens.cabos.push(cb);
      selecionado = cb.id;
    });
    temp = []; tempRefs = [];
    camadaTemp.clearLayers();
    atualizarDica();
  }
}

function setModo(m) {
  if (m && m !== 'apagar' && m !== 'mover' && !areaAtiva()) return toast('Crie/ative uma área na árvore de camadas primeiro', true);
  if (m === modo) m = null;
  modo = m;
  temp = []; tempRefs = [];
  camadaTemp.clearLayers();
  if (desenhando()) map.doubleClickZoom.disable(); else map.doubleClickZoom.enable();
  $('#map').classList.toggle('cursor-mira', !!modo);
  document.querySelectorAll('[data-modo]').forEach(b => b.classList.toggle('ativo', b.dataset.modo === modo));
  $('#caboOpts').classList.toggle('visivel', modo === 'cabo');
  atualizarDica();
  renderMapa();
}

function atualizarDica(cs) {
  const d = $('#dica');
  const textos = {
    area: 'Clique para marcar os vértices do perímetro. Duplo clique ou Enter conclui. Backspace desfaz o último ponto.',
    cabo: 'Clique ao longo dos postes para traçar o cabo. Duplo clique ou Enter conclui. Backspace desfaz o último ponto.',
    apagar: 'Clique em um elemento para apagá-lo.',
    mover: 'Clique no novo local do elemento.',
  };
  let txt = textos[modo];
  if (modo && modo.startsWith('ponto:')) txt = `Clique no mapa para inserir ${TIPOS[modo.slice(6)].label}. Clicando sobre um poste, o elemento é posicionado nele.`;
  if (!txt) { d.hidden = true; return; }
  if (desenhando() && cs && cs.length >= 2) {
    const m = modo === 'area' ? `${(Geo.areaM2(cs) / 1e6).toFixed(3)} km²` : `${Geo.comprimento(cs).toFixed(1)} m`;
    txt += ` — ${m}`;
  }
  d.innerHTML = esc(txt) + (desenhando() ? ' <button id="dicaOk">Concluir</button>' : '') + ' <button id="dicaSair">Sair (Esc)</button>';
  d.hidden = false;
  $('#dicaSair').onclick = () => setModo(null);
  if ($('#dicaOk')) $('#dicaOk').onclick = finalizar;
}

document.addEventListener('keydown', e => {
  const emCampo = /INPUT|SELECT|TEXTAREA/.test(e.target.tagName);
  if (e.key === 'Escape') setModo(null);
  else if (e.key === 'Enter' && desenhando() && !emCampo) finalizar();
  else if (e.key === 'Backspace' && desenhando() && !emCampo) { e.preventDefault(); temp.pop(); tempRefs.pop(); desenharTemp(); }
  else if (e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey) && !emCampo) { e.preventDefault(); desfazer(); }
  else if (e.key === 'Delete' && selecionado && !emCampo) excluir(selecionado);
});

// ===================== Operações =====================
function selecionar(id) {
  selecionado = id;
  renderMapa();
  renderArvore();
  renderProps();
}

function excluir(id) {
  const r = IDX.get(id);
  if (!r) return;
  if (r.tipo === 'cidade') {
    if (!confirm(`Excluir a cidade "${r.obj.nome}" e todas as suas áreas?`)) return;
    mutar(() => { P.cidades = P.cidades.filter(c => c.id !== id); });
  } else if (r.tipo === 'area') {
    if (!confirm(`Excluir a área "${r.obj.nome}" e todos os seus elementos?`)) return;
    mutar(() => { r.cidade.areas = r.cidade.areas.filter(a => a.id !== id); });
  } else {
    mutar(() => { r.area.itens[r.tipo] = r.area.itens[r.tipo].filter(it => it.id !== id); });
  }
  if (selecionado === id) { selecionado = null; renderProps(); }
}

function enquadrar(coords) {
  if (coords.length) map.fitBounds(L.latLngBounds(coords), { padding: [30, 30], maxZoom: 18 });
}
function coordsDaArea(a) {
  const cs = aneisDaArea(a).flat();
  for (const t of PONTOS) for (const it of a.itens[t]) cs.push([it.lat, it.lng]);
  for (const cb of a.itens.cabos) cs.push(...cb.coords);
  return cs;
}

async function geocodificar(q) {
  const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(q));
  const j = await r.json();
  if (!j.length) return false;
  const b = j[0].boundingbox.map(Number);
  map.fitBounds([[b[0], b[2]], [b[1], b[3]]]);
  return true;
}

function criarCidade() {
  const nome = prompt('Nome da cidade:');
  if (!nome) return;
  const c = novaCidade(nome.trim());
  mutar(() => { P.cidades.push(c); });
  geocodificar(nome).catch(() => {});
  criarArea(c.id);
}

function criarArea(cidadeId) {
  const c = IDX.get(cidadeId)?.obj;
  if (!c) return;
  const nome = prompt('Nome da área:', `Área ${String(c.areas.length + 1).padStart(2, '0')}`);
  if (!nome) return;
  const a = novaArea(nome.trim());
  const cores = ['#ff9800', '#e91e63', '#00bcd4', '#8bc34a', '#9c27b0', '#ffc107', '#3f51b5'];
  a.cor = cores[c.areas.length % cores.length];
  mutar(() => { c.areas.push(a); c.aberto = true; P.ativo = a.id; selecionado = a.id; });
  setModo('area');
}

function opcoesPostes() {
  return {
    vias: [...document.querySelectorAll('#apVias input:checked')].map(i => i.value),
    espacamento: +$('#apEsp').value, fusao: +$('#apFusao').value, angulo: +$('#apAng').value,
    modo: $('#apModo').value, lado: $('#apLado').value, afastamento: +$('#apAfast').value,
    substituir: $('#apSubst').checked, posteNasCaixas: $('#apCaixas').checked,
  };
}

// Núcleos automáticos: grupos de CTOs/CEOs a menos de 300 m, com 120 m de margem
const equipamentosDaArea = a => [...a.itens.ctos, ...a.itens.ceos];
const criarNucleos = a => Geo.nucleos(equipamentosDaArea(a).map(e => [e.lat, e.lng]), 300, 120);

// Gera os postes de uma área (perímetro desenhado ou núcleos automáticos). Lança erro se não der.
async function gerarPostesArea(a, o, status = () => {}) {
  let aneis = aneisDaArea(a), nucleosNovos = null;
  if (!aneis.length) {
    nucleosNovos = criarNucleos(a);
    if (!nucleosNovos.length) throw new Error('sem perímetro e sem CTOs/CEOs para criar um automático');
    aneis = nucleosNovos;
  }
  if (!o.vias.length) throw new Error('selecione ao menos um tipo de via');
  const osm = await Postes.buscarRuas(aneis, o.vias, status);
  status('Calculando posições...');
  // "substituir" refaz só os postes de rua; os criados ao longo dos cabos ficam
  const manter = o.substituir ? a.itens.postes.filter(p => !p.auto || p.origem === 'cabo') : a.itens.postes;
  const dentro = e => aneis.some(r => Geo.dentro([e.lat, e.lng], r));
  const temPoste = e => manter.some(p => Geo.dist([p.lat, p.lng], [e.lat, e.lng]) < 2);
  const equip = equipamentosDaArea(a).filter(dentro);
  const fixos = o.posteNasCaixas ? equip.filter(e => !temPoste(e)).map(e => ({ p: [e.lat, e.lng], ref: e.id })) : [];
  const r = Postes.gerar(osm, aneis, { ...o, existentes: manter.map(p => [p.lat, p.lng]), fixos });
  if (!r.postes.length) throw new Error(`nenhum poste gerado (${r.resumo.vias} vias encontradas)`);
  mutar(() => {
    if (nucleosNovos) a.nucleos = nucleosNovos;
    a.itens.postes = manter;
    let n = proximoNumero(a, 'postes');
    const nomePorRef = {};
    for (const p of r.postes) {
      const nome = nomear('postes', n++);
      if (p.ref) nomePorRef[p.ref] = nome;
      a.itens.postes.push({
        id: uid(), nome, lat: p.lat, lng: p.lng, auto: true,
        props: { ...TIPOS.postes.padrao, posicao: p.tipo, rua: p.rua },
      });
    }
    // vincula cada CTO/CEO ao seu poste (o criado nela, ou o mais próximo até 15 m)
    for (const e of equip) {
      if (nomePorRef[e.id]) { e.props.poste = nomePorRef[e.id]; continue; }
      if (e.props.poste) continue;
      let melhor = null, dmin = 15;
      for (const p of a.itens.postes) {
        const d = Geo.dist([p.lat, p.lng], [e.lat, e.lng]);
        if (d < dmin) { dmin = d; melhor = p; }
      }
      if (melhor) e.props.poste = melhor.nome;
    }
  });
  return { ...r, nucleosNovos };
}

// Liga os cabos das áreas aos postes da cidade
function ligarCabos(cidade, areas) {
  const st = $('#lcStatus');
  $('#ligarCabos').open = true;
  const tol = Math.max(1, +$('#lcTol').value || 10);
  if (!cidade.areas.some(a => a.itens.postes.length)) { st.textContent = 'Não há postes na cidade. Gere os postes primeiro.'; st.classList.add('erro'); return; }
  let r;
  mutar(() => { r = Ligar.ligar(cidade, areas, tol); });
  st.classList.toggle('erro', false);
  const media = r.ligados ? (r.fixacoes / r.ligados).toFixed(1) : 0;
  st.textContent = `${r.ligados} de ${r.cabos} cabos ligados (${r.fixacoes} fixações em postes, média ${media} por cabo).` +
    (r.semPoste ? `\n${r.semPoste} cabos sem nenhum poste a até ${tol} m (ex.: trechos rurais sem postes gerados).` : '') +
    (r.origens ? `\n${r.origens} origens/destinos preenchidos pela caixa na ponta do cabo.` : '') + '\nCtrl+Z desfaz.';
  toast(`${r.ligados} cabos ligados aos postes`);
}

const caboEscondido = (a, cb) => !!(cb.oculto || a.oculto || a.ocultar.cabos || a.ocultar['cabo_' + cb.tipo]);

// Postes ao longo dos cabos (onde não há postes) e religação dos cabos. Cabos escondidos ficam de fora.
// "so": apenas este cabo. Nesse caso o traçado não muda: só os postes que já estão em cima dele são ligados
function postesNosCabos(cidade, areas, so = null) {
  const st = $('#lcStatus');
  $('#ligarCabos').open = true;
  const esp = Math.max(20, +$('#pcEsp').value || 80);
  const tol = Math.max(1, +$('#lcTol').value || 10);
  let r, lig;
  mutar(() => {
    r = Ligar.postesNosCabos(cidade, areas, esp, tol, (a, cb) => (so ? cb === so : cb.tipo !== 'drop' && !caboEscondido(a, cb)));
    for (const [a, lista] of r.porArea) {
      let n = proximoNumero(a, 'postes');
      for (const p of lista) {
        a.itens.postes.push({
          id: uid(), nome: nomear('postes', n++), lat: p.lat, lng: p.lng, auto: true, origem: 'cabo',
          props: { ...TIPOS.postes.padrao, posicao: p.tipo, obs: `ao longo do cabo ${p.cabo}` },
        });
      }
    }
    lig = Ligar.ligar(cidade, areas, so ? 0.5 : tol, (a, cb) => (so ? cb === so : !caboEscondido(a, cb)));
  });
  st.classList.remove('erro');
  if (so) {
    st.textContent = r.novos ? `${so.nome}: ${r.novos} postes criados (vão máx. ${esp} m). O traçado do cabo não mudou.\nCtrl+Z desfaz.`
      : `${so.nome}: nenhum poste novo, o cabo já tem postes no caminho.`;
    return toast(r.novos ? `${so.nome}: ${r.novos} postes criados` : 'Este cabo já tem postes no caminho', !r.novos);
  }
  const fora = areas.reduce((s, a) => s + a.itens.cabos.filter(cb => caboEscondido(a, cb)).length, 0);
  st.textContent = `${r.novos} postes criados ao longo dos cabos (vão máx. ${esp} m) em ${r.porArea.size} área(s).\n` +
    `Cabos religados: ${lig.ligados} de ${lig.cabos} (${lig.fixacoes} fixações).` +
    (lig.semPoste ? `\n${lig.semPoste} cabos ainda sem poste (Drop ou muito curtos).` : '') +
    (fora ? `\n${fora} cabos escondidos ficaram de fora.` : '') + '\nCtrl+Z desfaz.';
  toast(`${r.novos} postes criados ao longo dos cabos`);
}

const resumoPostes = r => Object.entries(r.resumo.porTipo).map(([k, v]) => `${v} ${k}`).join(', ');

async function gerarPostesAuto(area) {
  const a = area || areaAtiva();
  const st = $('#apStatus');
  const status = (t, erro) => { st.textContent = t; st.classList.toggle('erro', !!erro); };
  if (!a) return status('Ative uma área primeiro.', true);
  const btn = $('#btnGerarPostes');
  btn.disabled = true;
  try {
    const r = await gerarPostesArea(a, opcoesPostes(), status);
    status(`${a.nome}: ${r.postes.length} postes gerados (${resumoPostes(r)}).` +
      (r.nucleosNovos ? `\nPerímetro automático criado: ${r.nucleosNovos.length} núcleo(s) em volta das CTOs/CEOs.` : '') +
      `\n${r.resumo.vias} vias do OSM, ${r.resumo.trechos} trechos.`);
  } catch (e) {
    status(`${a.nome}: ${e.message}`, true);
  } finally {
    btn.disabled = false;
  }
}

// Gera postes em todas as áreas de uma cidade, uma por vez
async function gerarPostesCidade(c) {
  const st = $('#apStatus');
  $('#autoPostes').open = true;
  st.scrollIntoView({ block: 'center' });
  const areas = c.areas.filter(a => aneisDaArea(a).length || equipamentosDaArea(a).length);
  if (!areas.length) { st.textContent = 'Nenhuma área com perímetro ou CTOs/CEOs.'; return; }
  const o = opcoesPostes();
  const ok = [], falhas = [];
  let total = 0;
  const btn = $('#btnGerarPostes');
  btn.disabled = true;
  st.classList.remove('erro');
  for (const [i, a] of areas.entries()) {
    const pre = `[${i + 1}/${areas.length}] ${a.nome}: `;
    try {
      const r = await gerarPostesArea(a, o, t => { st.textContent = pre + t + (ok.length ? `\nConcluídas: ${ok.length} áreas, ${total} postes` : ''); });
      total += r.postes.length;
      ok.push(`${a.nome}: ${r.postes.length}`);
    } catch (e) {
      falhas.push(`${a.nome}: ${e.message.split('\n')[0]}`);
    }
    await new Promise(r => setTimeout(r, 800)); // gentileza com os servidores do OSM
  }
  btn.disabled = false;
  st.classList.toggle('erro', falhas.length > 0);
  st.textContent = `${total} postes gerados em ${ok.length} de ${areas.length} áreas.` +
    (falhas.length ? `\nFalharam (tente de novo depois):\n${falhas.join('\n')}` : '');
}

// ===================== Painéis =====================
function linhaCabo(cb) {
  return `<div class="no-linha${selecionado === cb.id ? ' sel' : ''}"><input type="checkbox" data-acao="visCabo" data-id="${cb.id}" ${cb.oculto ? '' : 'checked'}>
    <i class="sw linha" style="background:${cb.cor || CABOS[cb.tipo].cor}"></i><span class="nome" data-acao="sel" data-id="${cb.id}" title="${esc(cb.nome)} — clique para selecionar">${esc(cb.nome)}</span>
    <span class="cnt">${(Geo.comprimento(cb.coords) / 1000).toFixed(2)} km</span>
    <span class="acoes"><button data-acao="zoom" data-id="${cb.id}" title="Enquadrar">⌖</button><button data-acao="excluir" data-id="${cb.id}" title="Excluir">✕</button></span></div>`;
}
function renderArvore() {
  const el = $('#arvore');
  if (!P.cidades.length) {
    el.innerHTML = '<div class="vazio">Nenhuma cidade. Clique em "+ Cidade" para começar.</div>';
    return;
  }
  let h = '';
  for (const c of P.cidades) {
    h += `<div class="no-cidade"><div class="no-linha${selecionado === c.id ? ' sel' : ''}">
      <span class="tog" data-acao="abrir" data-id="${c.id}">${c.aberto ? '▾' : '▸'}</span>
      <input type="checkbox" data-acao="vis" data-id="${c.id}" ${c.oculto ? '' : 'checked'}>
      <span class="nome" data-acao="sel" data-id="${c.id}">${esc(c.nome)}</span>
      <span class="acoes"><button data-acao="novaArea" data-id="${c.id}" title="Nova área">+ Área</button>
      <button data-acao="zoom" data-id="${c.id}" title="Enquadrar">⌖</button>
      <button data-acao="excluir" data-id="${c.id}" title="Excluir">✕</button></span></div>`;
    if (c.aberto) {
      h += '<div class="filhos">';
      for (const a of c.areas) {
        const ativa = a.id === P.ativo;
        h += `<div class="no-area"><div class="no-linha${ativa ? ' ativa' : ''}${selecionado === a.id ? ' sel' : ''}">
          <span class="tog" data-acao="abrir" data-id="${a.id}">${a.aberto ? '▾' : '▸'}</span>
          <input type="checkbox" data-acao="vis" data-id="${a.id}" ${a.oculto ? '' : 'checked'}>
          <i class="sw" style="background:${a.cor}"></i>
          <span class="nome" data-acao="ativar" data-id="${a.id}" title="Clique para ativar">${esc(a.nome)}</span>
          <span class="acoes"><button data-acao="zoom" data-id="${a.id}" title="Enquadrar">⌖</button>
          <button data-acao="excluir" data-id="${a.id}" title="Excluir">✕</button></span></div>`;
        if (a.aberto) {
          h += '<div class="filhos">';
          for (const t of CAMADAS) {
            const lista = a.itens[t];
            const marca = t === 'cabos' ? '<i class="sw linha" style="background:#555"></i>'
              : `<i class="sw ${TIPOS[t].forma ? 'mk-' + TIPOS[t].forma : 'mk-circulo'}" style="background:${TIPOS[t].cor}"></i>`;
            h += `<div class="no-linha"><input type="checkbox" data-acao="visCamada" data-id="${a.id}" data-camada="${t}" ${a.ocultar[t] ? '' : 'checked'}>
              ${marca}<span class="nome">${t === 'cabos' ? 'Cabos' : TIPOS[t].label}</span><span class="cnt">${lista.length}</span></div>`;
            if (t === 'cabos' && lista.length) {
              h += '<div class="filhos">';
              for (const [k, def] of Object.entries(CABOS)) {
                const sub = lista.filter(cb => cb.tipo === k);
                if (!sub.length) continue;
                const km = sub.reduce((s, cb) => s + Geo.comprimento(cb.coords), 0) / 1000;
                const lista1 = a.cabosAbertos?.[k] ?? sub.length <= 20; // cabos um a um, dentro do tipo
                h += `<div class="no-linha"><span class="tog" data-acao="abrirCabos" data-id="${a.id}" data-camada="${k}" title="Mostrar os cabos">${lista1 ? '▾' : '▸'}</span><input type="checkbox" data-acao="visCamada" data-id="${a.id}" data-camada="cabo_${k}" ${a.ocultar['cabo_' + k] ? '' : 'checked'}>
                  <i class="sw linha" style="background:${def.cor}"></i><span class="nome">${def.label}</span><span class="cnt">${sub.length} · ${km.toFixed(2)} km</span></div>`;
                if (lista1) h += `<div class="filhos">${sub.map(linhaCabo).join('')}</div>`;
              }
              h += '</div>';
            }
          }
          h += '</div>';
        }
        h += '</div>';
      }
      if (!c.areas.length) h += '<div class="vazio">Sem áreas. Passe o mouse na cidade e clique "+ Área".</div>';
      h += '</div>';
    }
    h += '</div>';
  }
  el.innerHTML = h;
}

$('#arvore').addEventListener('click', e => {
  const alvo = e.target.closest('[data-acao]');
  if (!alvo) return;
  const { acao, id, camada } = alvo.dataset;
  const r = IDX.get(id);
  if (!r) return;
  const o = r.obj;
  switch (acao) {
    case 'abrir': o.aberto = !o.aberto; salvarLocal(); renderArvore(); break;
    case 'vis': mutar(() => { o.oculto = !alvo.checked; }); break;
    case 'visCamada': mutar(() => { o.ocultar[camada] = !alvo.checked; }); break;
    case 'visCabo': mutar(() => { o.oculto = !alvo.checked; }); break;
    case 'abrirCabos': o.cabosAbertos = { ...o.cabosAbertos, [camada]: alvo.textContent !== '▾' }; salvarLocal(); renderArvore(); break;
    case 'sel': selecionar(id); break;
    case 'ativar': P.ativo = id; salvarLocal(); selecionar(id); renderFerramentas(); renderResumo(); break;
    case 'novaArea': criarArea(id); break;
    case 'zoom': enquadrar(r.tipo === 'cabos' ? o.coords : r.tipo === 'cidade' ? o.areas.flatMap(coordsDaArea) : coordsDaArea(o)); break;
    case 'excluir': excluir(id); break;
  }
});

function campoHTML(k, rotulo, tipo, opcoes, valor) {
  if (tipo === 'select') {
    return `<select data-prop="${k}">${opcoes.map(o => `<option ${String(o) === String(valor) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  }
  return `<input type="${tipo}" data-prop="${k}" value="${esc(valor)}">`;
}

function renderProps() {
  const el = $('#props');
  const r = IDX.get(selecionado);
  if (!r) { el.innerHTML = ''; return; }
  const o = r.obj;
  let h = '', titulo = '';
  const linha = (rot, campo) => `<tr><td>${rot}</td><td>${campo}</td></tr>`;
  if (r.tipo === 'cidade') {
    titulo = 'Cidade';
    h += linha('Nome', `<input data-campo="nome" value="${esc(o.nome)}">`);
    h += linha('Áreas', o.areas.length);
    h += linha('Postes', `${o.areas.reduce((s, a) => s + a.itens.postes.length, 0)} <button data-btn="gerarCidade" class="mini">Gerar em todas as áreas</button>`);
    const cabosC = o.areas.flatMap(a => a.itens.cabos);
    if (cabosC.length) h += linha('Cabos', `${cabosC.length} (${cabosC.filter(c => c.postes?.length).length} ligados) <button data-btn="ligarCidade" class="mini">Ligar cabos de todas as áreas</button> <button data-btn="postesCabosCidade" class="mini" title="Cria postes onde os cabos passam sem postes (curvas + vão máximo) e religa">Postes ao longo dos cabos</button>`);
    h += linhaLoteCTO(o.areas);
  } else if (r.tipo === 'area') {
    titulo = 'Área';
    h += linha('Nome', `<input data-campo="nome" value="${esc(o.nome)}">`);
    h += linha('Cor', `<input type="color" data-campo="cor" value="${o.cor}">`);
    const aneis = aneisDaArea(o);
    h += linha('Superfície', aneis.length ? `${(aneis.reduce((s, r) => s + Geo.areaM2(r), 0) / 1e6).toFixed(3)} km²` +
      (o.poligono.length >= 3 ? '' : ` <small>(automático, ${aneis.length} núcleo${aneis.length > 1 ? 's' : ''})</small>`) : '<i>sem perímetro</i>');
    h += linha('Postes', `${o.itens.postes.length} <button data-btn="gerarArea" class="mini">Gerar postes</button>`);
    if (o.itens.cabos.length) h += linha('Cabos', `${o.itens.cabos.length} (${o.itens.cabos.filter(c => c.postes?.length).length} ligados) <button data-btn="ligarArea" class="mini">Ligar aos postes</button> <button data-btn="postesCabosArea" class="mini" title="Cria postes onde o cabo passa sem postes (curvas + vão máximo) e religa">Postes nos cabos</button>`);
    h += linhaLoteCTO([o]);
  } else if (r.tipo === 'cabos') {
    titulo = 'Cabo';
    const geo = Geo.comprimento(o.coords);
    h += linha('Nome', `<input data-campo="nome" value="${esc(o.nome)}">`);
    h += linha('Tipo', `<select data-campo="tipo">${Object.entries(CABOS).map(([k, d]) => `<option value="${k}" ${k === o.tipo ? 'selected' : ''}>${d.label}</option>`).join('')}</select>`);
    h += linha('Fibras', `<select data-campo="fibras">${FIBRAS.map(f => `<option ${f === o.fibras ? 'selected' : ''}>${f}</option>`).join('')}</select>`);
    h += linha('Modelo', campoHTML('modelo', '', 'text', null, o.props.modelo));
    h += linha('Folga (%)', campoHTML('folga', '', 'number', null, o.props.folga));
    h += linha('Origem', campoHTML('origem', '', 'text', null, o.props.origem));
    h += linha('Destino', campoHTML('destino', '', 'text', null, o.props.destino));
    h += linha('Observação', campoHTML('obs', '', 'text', null, o.props.obs ?? ''));
    h += linha('Cor', `<input type="color" data-campo="cor" value="${o.cor || CABOS[o.tipo].cor}"> ${o.cor ? '<button data-btn="corPadrao" class="mini" title="Usar a cor do tipo">padrão</button>' : ''}`);
    h += linha('Comprimento', `${geo.toFixed(1)} m`);
    h += linha('C/ folga', `${(geo * (1 + (+o.props.folga || 0) / 100)).toFixed(1)} m`);
    const nomesPostes = (o.postes || []).map(id => IDX.get(id)?.obj.nome).filter(Boolean);
    h += linha('Postes', nomesPostes.length
      ? `<b>${nomesPostes.length}</b> <small title="${esc(nomesPostes.join(', '))}">${esc(nomesPostes.slice(0, 3).join(', '))}${nomesPostes.length > 3 ? '…' : ''}</small>`
      : '<i>não ligado</i>');
  } else {
    const t = TIPOS[r.tipo];
    titulo = t.label;
    h += linha('Nome', `<input data-campo="nome" value="${esc(o.nome)}">`);
    for (const [k, rot, tipo, opcoes] of t.campos) h += linha(rot, campoHTML(k, rot, tipo, opcoes, o.props[k] ?? ''));
    h += linha('Lat, Lng', `${o.lat.toFixed(6)}, ${o.lng.toFixed(6)}`);
    if (r.tipo === 'postes') h += linha('Origem', o.auto ? 'automático' : 'manual');
  }
  const acoes = [];
  if (r.tipo !== 'cidade' && r.tipo !== 'area') acoes.push('<button data-btn="centralizar">Centralizar</button>');
  if (PONTOS.includes(r.tipo)) acoes.push('<button data-btn="mover">Mover</button>');
  if (r.tipo === 'area') {
    acoes.push('<button data-btn="perimetro">Redesenhar perímetro</button>');
    if (equipamentosDaArea(o).length) acoes.push('<button data-btn="perimetroAuto" title="Polígonos em volta das CTOs/CEOs (núcleos a menos de 300 m, margem de 120 m)">Perímetro automático</button>');
  }
  acoes.push('<button data-btn="excluir">Excluir</button>');
  el.innerHTML = `<h3>${titulo}</h3><table>${h}</table><div class="acoes-prop">${acoes.join('')}</div>`;

  el.querySelectorAll('[data-campo]').forEach(inp => inp.addEventListener('change', () => {
    mutar(() => { o[inp.dataset.campo] = inp.dataset.campo === 'fibras' ? +inp.value : inp.value; });
  }));
  el.querySelectorAll('[data-prop]').forEach(inp => inp.addEventListener('change', () => {
    mutar(() => {
      o.props[inp.dataset.prop] = inp.type === 'number' ? +inp.value : inp.value;
      // trocar o splitter da CTO ajusta as portas
      if (r.tipo === 'ctos' && inp.dataset.prop === 'splitter') o.props.portas = +inp.value.split('x')[1] || o.props.portas;
    });
  }));
  el.querySelectorAll('[data-btn]').forEach(b => b.addEventListener('click', () => {
    const acao = b.dataset.btn;
    if (acao === 'excluir') excluir(o.id);
    else if (acao === 'centralizar') enquadrar(o.coords || [[o.lat, o.lng]]);
    else if (acao === 'mover') setModo('mover');
    else if (acao === 'corPadrao') mutar(() => { o.cor = null; });
    else if (acao === 'loteCTO') {
      const areas = r.tipo === 'cidade' ? o.areas : [o];
      const sp = el.querySelector('#loteSplitter').value;
      let n = 0;
      mutar(() => { for (const a of areas) for (const c of a.itens.ctos) if (completarCTO(c.props, `${c.nome} ${c.props.obs || ''}`, sp)) n++; });
      toast(`${n} CTOs preenchidas`);
    }
    else if (acao === 'todasCTO') {
      const ctos = (r.tipo === 'cidade' ? o.areas : [o]).flatMap(a => a.itens.ctos);
      const sp = el.querySelector('#todasSplitter').value;
      const portas = +sp.split('x')[1];
      const mudam = ctos.filter(c => c.props.splitter !== sp || +c.props.portas !== portas).length;
      if (!mudam) return toast(`Todas as CTOs já estão com ${sp}`);
      if (!confirm(`Trocar o splitter de ${mudam} CTO(s) de "${o.nome}" para ${sp} (${portas} portas)? Dá para desfazer com Ctrl+Z.`)) return;
      mutar(() => { for (const c of ctos) { c.props.splitter = sp; c.props.portas = portas; } });
      toast(`${mudam} CTOs alteradas para ${sp}`);
    }
    else if (acao === 'perimetro') { P.ativo = o.id; renderTudo(); setModo('area'); }
    else if (acao === 'perimetroAuto') {
      const ns = criarNucleos(o);
      if (!ns.length) return toast('A área não tem CTOs/CEOs', true);
      if (o.poligono.length >= 3 && !confirm('Substituir o perímetro desenhado pelo automático?')) return;
      mutar(() => { o.poligono = []; o.nucleos = ns; });
      toast(`Perímetro automático: ${ns.length} núcleo(s)`);
    }
    else if (acao === 'gerarArea') { P.ativo = o.id; renderTudo(); $('#autoPostes').open = true; gerarPostesAuto(o); }
    else if (acao === 'gerarCidade') gerarPostesCidade(o);
    else if (acao === 'ligarArea') ligarCabos(r.cidade, [o]);
    else if (acao === 'postesCabosArea') postesNosCabos(r.cidade, [o]);
    else if (acao === 'postesCabosCidade') postesNosCabos(o, o.areas);
    else if (acao === 'ligarCidade') ligarCabos(o, o.areas);
  }));
}

// CTOs com splitter ou portas em branco + controle para preencher em lote
const ctoVazia = c => !c.props.splitter || !+c.props.portas;
function linhaLoteCTO(areas) {
  const ctos = areas.flatMap(a => a.itens.ctos);
  if (!ctos.length) return '';
  const opcoes = TIPOS.ctos.campos.find(c => c[0] === 'splitter')[3]
    .map(s => `<option ${s === TIPOS.ctos.padrao.splitter ? 'selected' : ''}>${s}</option>`).join('');
  const dist = {};
  for (const c of ctos) { const k = c.props.splitter || 'vazio'; dist[k] = (dist[k] || 0) + 1; }
  const vazias = ctos.filter(ctoVazia).length;
  let h = `<tr><td>CTOs</td><td><b>${ctos.length}</b> (${Object.entries(dist).map(([k, v]) => `${esc(k)}: ${v}`).join(', ')})</td></tr>`;
  h += `<tr><td>Splitter de todas as CTOs</td><td><select id="todasSplitter" style="width:auto">${opcoes}</select>
    <button data-btn="todasCTO" class="mini">Aplicar a todas</button></td></tr>`;
  if (vazias) {
    h += `<tr><td>CTOs sem splitter/portas</td><td><b>${vazias}</b><br>
      <select id="loteSplitter" style="width:auto">${opcoes}</select> <button data-btn="loteCTO" class="mini">Preencher</button></td></tr>`;
  }
  return h;
}

function renderResumo() {
  const a = areaAtiva();
  const alvo = a ? [a] : P.cidades.flatMap(c => c.areas);
  if (!alvo.length) { $('#resumo').innerHTML = ''; return; }
  const soma = t => alvo.reduce((s, x) => s + x.itens[t].length, 0);
  const portas = alvo.reduce((s, x) => s + x.itens.ctos.reduce((p, c) => p + (+c.props.portas || 0), 0), 0);
  let h = `<tr><td>Postes</td><td>${soma('postes')}</td></tr><tr><td>OLT / DIO</td><td>${soma('olts')} / ${soma('dios')}</td></tr>
    <tr><td>Caixas de emenda</td><td>${soma('ceos')}</td></tr><tr><td>CTOs (portas)</td><td>${soma('ctos')} (${portas})</td></tr>`;
  for (const [k, def] of Object.entries(CABOS)) {
    const m = alvo.reduce((s, x) => s + x.itens.cabos.filter(c => c.tipo === k).reduce((q, c) => q + Geo.comprimento(c.coords) * (1 + (+c.props.folga || 0) / 100), 0), 0);
    h += `<tr><td>Cabo ${def.label} (c/ folga)</td><td>${(m / 1000).toFixed(2)} km</td></tr>`;
  }
  $('#resumo').innerHTML = `<h3>Resumo ${a ? '· ' + esc(a.nome) : '· projeto'}</h3><table>${h}</table>`;
}

function renderFerramentas() {
  const a = areaAtiva();
  $('#areaAtivaNome').textContent = a ? `→ ${a.nome}` : '(ative uma área)';
}

function renderTudo() {
  indexar();
  if (selecionado && !IDX.has(selecionado)) selecionado = null;
  $('#projNome').value = P.nome;
  renderMapa();
  renderArvore();
  renderProps();
  renderResumo();
  renderFerramentas();
}

function toast(msg, erro) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = erro ? 'erro' : '';
  t.hidden = false;
  clearTimeout(toast.h);
  toast.h = setTimeout(() => { t.hidden = true; }, 3500);
}

// ===================== Inicialização =====================
$('#caboTipo').innerHTML = Object.entries(CABOS).map(([k, d]) => `<option value="${k}">${d.label}</option>`).join('');
$('#caboFibras').innerHTML = FIBRAS.map(f => `<option ${f === 12 ? 'selected' : ''}>${f}</option>`).join('');
$('#caboTipo').addEventListener('change', () => {
  $('#caboFibras').value = CABOS[$('#caboTipo').value].fibras;
});
$('#apVias').innerHTML = VIAS_OSM.map(([v, rot, on]) => `<label><input type="checkbox" value="${v}" ${on ? 'checked' : ''}> ${rot}</label>`).join('');

document.querySelectorAll('[data-modo]').forEach(b => b.addEventListener('click', () => setModo(b.dataset.modo)));
$('#btnGerarPostes').addEventListener('click', () => gerarPostesAuto());
$('#btnPostesCabos').addEventListener('click', () => {
  const a = areaAtiva();
  if (!a) return toast('Ative uma área primeiro', true);
  postesNosCabos(IDX.get(a.id).cidade, [a]);
});
$('#btnLigarCabos').addEventListener('click', () => {
  const a = areaAtiva();
  if (!a) return toast('Ative uma área primeiro', true);
  ligarCabos(IDX.get(a.id).cidade, [a]);
});
$('#btnNovaCidade').addEventListener('click', criarCidade);
$('#projNome').addEventListener('change', e => mutar(() => { P.nome = e.target.value.trim() || 'Projeto FTTH'; }));
$('#btnNovo').addEventListener('click', () => {
  if (!confirm('Começar um projeto novo? O atual será descartado (salve antes, se precisar).')) return;
  Portal.soltar();
  mutar(() => { P = novoProjeto(); });
  selecionado = null;
});
$('#btnSalvar').addEventListener('click', () => {
  KML.baixar(new Blob([JSON.stringify(P, null, 1)], { type: 'application/json' }), (P.nome || 'projeto').replace(/[\\/:*?"<>|]+/g, '_') + '.json');
});
$('#btnAbrir').addEventListener('click', () => $('#fileAbrir').click());
$('#fileAbrir').addEventListener('change', async e => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const novo = JSON.parse(await f.text());
    if (!Array.isArray(novo.cidades)) throw new Error('arquivo inválido');
    Portal.limpar(novo);
    Portal.soltar();
    mutar(() => { P = novo; });
    selecionado = null;
    enquadrar(P.cidades.flatMap(c => c.areas.flatMap(coordsDaArea)));
  } catch (err) { toast('Erro ao abrir: ' + err.message, true); }
  e.target.value = '';
});
$('#btnImportar').addEventListener('click', () => $('#fileImportar').click());
$('#fileImportar').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const { cidades, stats } = await Importar.arquivo(f);
    const total = stats.ctos + stats.ceos + stats.olts + stats.dios + stats.postes + stats.cabos;
    if (!total && !stats.perimetros) return toast('Nenhum elemento encontrado no arquivo', true);
    mutar(() => {
      P.cidades.push(...cidades);
      const primeira = cidades[0].areas[0];
      if (primeira) P.ativo = primeira.id;
    });
    enquadrar(cidades.flatMap(c => c.areas.flatMap(coordsDaArea)));
    const areas = cidades.reduce((s, c) => s + c.areas.length, 0);
    let msg = `Importado: ${areas} áreas, ${stats.ctos} CTOs, ${stats.ceos} CEOs, ${stats.olts} OLTs, ${stats.dios} DIOs, ${stats.postes} postes, ${stats.cabos} cabos`;
    if (stats.ctosPreenchidas) msg += `. Splitter/portas das CTOs: lidos da descrição quando havia, senão padrão ${TIPOS.ctos.padrao.splitter}`;
    if (stats.semTipo) msg += ` (${stats.semTipo} pontos sem tipo identificado foram como CEO)`;
    toast(msg);
  } catch (err) { toast('Erro ao importar: ' + err.message, true); }
});
$('#btnKMZ').addEventListener('click', async () => {
  if (!P.cidades.length) return toast('Projeto vazio', true);
  try { await KML.exportarKMZ(P); toast('KMZ exportado'); } catch (e) { toast('Erro ao exportar: ' + e.message, true); }
});
$('#btnKML').addEventListener('click', () => { if (P.cidades.length) KML.exportarKML(P); });
$('#busca').addEventListener('submit', async e => {
  e.preventDefault();
  const q = $('#buscaTxt').value.trim();
  if (!q) return;
  try { if (!(await geocodificar(q))) toast('Local não encontrado', true); } catch { toast('Falha na busca', true); }
});

renderTudo();
const tudo = P.cidades.flatMap(c => c.areas.flatMap(coordsDaArea));
if (tudo.length) enquadrar(tudo);
