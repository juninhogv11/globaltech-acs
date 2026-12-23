// Vários cabos no mesmo lugar: ao clicar no mapa, pergunta qual selecionar (ou apagar) em vez de pegar o de cima.
(() => {
  const TOL = 8; // pixels
  const clickApp = clickElemento;
  let destaque = null;
  const limpar = () => { if (destaque) { map.removeLayer(destaque); destaque = null; } };

  function perto(latlng) {
    const alvo = map.latLngToLayerPoint(latlng), out = [];
    for (const r of IDX.values()) {
      if (r.tipo !== 'cabos' || r.obj.oculto || r.cidade.oculto || r.area.oculto || r.area.ocultar.cabos || r.area.ocultar['cabo_' + r.obj.tipo]) continue;
      const ps = r.obj.coords.map(c => map.latLngToLayerPoint(c));
      if (ps.some((p, i) => i && L.LineUtil.pointToSegmentDistance(alvo, ps[i - 1], p) <= TOL)) out.push(r);
    }
    return out;
  }

  clickElemento = (id, latlng) => {
    if ((modo && modo !== 'apagar') || IDX.get(id)?.tipo !== 'cabos') return clickApp(id, latlng);
    const lista = perto(latlng);
    if (lista.length < 2) return clickApp(id, latlng);
    const el = document.createElement('div');
    el.className = 'escolha-cabo';
    el.innerHTML = `<b>${modo === 'apagar' ? 'Apagar qual cabo?' : 'Qual cabo?'}</b>` + lista.map(({ obj: o, area }) =>
      `<button data-id="${o.id}"><i class="sw linha" style="background:${o.cor || CABOS[o.tipo].cor}"></i> <span>${esc(o.nome)}</span><small>${esc(area.nome)} · ${(Geo.comprimento(o.coords) / 1000).toFixed(2)} km</small></button>`).join('');
    const pop = L.popup({ minWidth: 280, maxWidth: 340, maxHeight: 280 }).setLatLng(latlng).setContent(el);
    el.querySelectorAll('button').forEach(b => {
      b.addEventListener('mouseenter', () => { limpar(); destaque = L.polyline(IDX.get(b.dataset.id).obj.coords, { color: '#facc15', weight: 9, opacity: 0.75, interactive: false }).addTo(map); });
      b.addEventListener('mouseleave', limpar);
      b.addEventListener('click', () => { map.closePopup(pop); clickApp(b.dataset.id, latlng); });
    });
    pop.on('remove', limpar);
    pop.openOn(map);
  };
})();
