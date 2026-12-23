// Edição do traçado: com um cabo ou uma área selecionados, mostra os vértices no mapa.
// Arrastar o ponto cheio move; arrastar o ponto claro do meio cria um vértice; botão direito apaga.
const Vertices = (() => {
  const MAX = 250; // pontos na tela; acima disso o mapa ficaria lento
  const camada = L.layerGroup().addTo(map);
  const icone = meio => L.divIcon({ className: 'vertice' + (meio ? ' meio' : ''), iconSize: meio ? [10, 10] : [12, 12] });

  // Linhas editáveis do que está selecionado: { pts, fechado, min, cabo }
  function alvos() {
    const r = IDX.get(selecionado);
    if (!r || modo || r.cidade?.oculto || (r.area || r.obj).oculto) return [];
    if (r.tipo === 'cabos') return r.area.ocultar.cabos || r.area.ocultar['cabo_' + r.obj.tipo] ? [] : [{ pts: r.obj.coords, min: 2, cabo: r.obj }];
    if (r.tipo === 'area') return aneisDaArea(r.obj).map(pts => ({ pts, fechado: true, min: 3 }));
    return [];
  }

  // O vértice saiu do poste: ele deixa de ser ponto de fixação do cabo
  function soltarPoste(cabo, p) {
    if (cabo && cabo.postes) cabo.postes = cabo.postes.filter(id => { const o = IDX.get(id)?.obj; return o && Geo.dist([o.lat, o.lng], p) >= 0.5; });
  }
  function destino(m, cabo) {
    const ll = m.getLatLng(), s = cabo && $('#caboSnap').checked && imantar(ll);
    return s ? [s.obj.lat, s.obj.lng] : [ll.lat, ll.lng];
  }

  function desenhar() {
    camada.clearLayers();
    const area = map.getBounds().pad(0.1), lista = [];
    for (const a of alvos()) {
      a.pts.forEach((p, i) => {
        if (area.contains(p)) lista.push({ a, i, p });
        const q = a.pts[i + 1] || (a.fechado ? a.pts[0] : null);
        if (!q) return;
        const m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        // ponto do meio só onde há espaço para clicar nele
        if (area.contains(m) && map.latLngToContainerPoint(p).distanceTo(map.latLngToContainerPoint(q)) > 36) lista.push({ a, i, p: m, meio: true });
      });
    }
    $('#dicaVertices').hidden = !alvos().length;
    $('#dicaVertices').textContent = lista.length > MAX ? 'Aproxime o mapa para editar o traçado.'
      : 'Traçado: arraste os pontos para mover, o ponto claro do meio para criar outro; botão direito apaga.';
    if (lista.length > MAX) return;
    for (const { a, i, p, meio } of lista) {
      const m = L.marker(p, { icon: icone(meio), draggable: true, zIndexOffset: 2000, bubblingMouseEvents: false }).addTo(camada);
      const previa = L.polyline([], { color: '#facc15', weight: 3, dashArray: '5 5', interactive: false }).addTo(camada);
      const n = a.pts.length, em = k => a.pts[a.fechado ? (k + n) % n : k];
      const vizinhos = meio ? [em(i), em(i + 1)] : [em(i - 1), em(i + 1)];
      m.on('drag', () => { const c = m.getLatLng(); previa.setLatLngs([vizinhos[0], [c.lat, c.lng], vizinhos[1]].filter(Boolean)); });
      m.on('dragend', () => {
        const d = destino(m, a.cabo);
        mutar(() => { if (meio) a.pts.splice(i + 1, 0, d); else { soltarPoste(a.cabo, a.pts[i]); a.pts[i] = d; } });
      });
      if (!meio) m.on('contextmenu', () => {
        if (a.pts.length <= a.min) return toast(`Precisa de pelo menos ${a.min} pontos`, true);
        mutar(() => { soltarPoste(a.cabo, a.pts[i]); a.pts.splice(i, 1); });
      });
    }
  }

  const renderApp = renderMapa;
  renderMapa = () => { renderApp(); desenhar(); };
  map.off('zoomend', renderApp).on('zoomend', () => renderMapa());
  map.on('moveend', desenhar);
  return { desenhar };
})();
