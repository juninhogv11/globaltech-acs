// Geração do KML/KMZ com pastas (camadas) e subpastas
const KML = (() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  const icone = n => `http://maps.google.com/mapfiles/kml/shapes/${n}.png`;

  // KML usa aabbggrr
  function cor(hex, alpha = 'ff') {
    const h = hex.replace('#', '');
    return alpha + h.slice(4, 6) + h.slice(2, 4) + h.slice(0, 2);
  }

  function estilos() {
    let s = '';
    for (const [k, t] of Object.entries(TIPOS)) {
      const poste = k === 'postes';
      s += `<Style id="st_${k}"><IconStyle><color>${cor(t.cor)}</color><scale>${poste ? 0.55 : 1.0}</scale>` +
        `<Icon><href>${icone(t.icone)}</href></Icon></IconStyle><LabelStyle><scale>${poste ? 0 : 0.8}</scale></LabelStyle></Style>\n`;
      if (poste) {
        s += `<Style id="st_postes_hl"><IconStyle><color>${cor(t.cor)}</color><scale>0.8</scale>` +
          `<Icon><href>${icone(t.icone)}</href></Icon></IconStyle><LabelStyle><scale>0.7</scale></LabelStyle></Style>\n` +
          `<StyleMap id="sm_postes"><Pair><key>normal</key><styleUrl>#st_postes</styleUrl></Pair>` +
          `<Pair><key>highlight</key><styleUrl>#st_postes_hl</styleUrl></Pair></StyleMap>\n`;
      }
    }
    for (const [k, c] of Object.entries(CABOS)) {
      s += `<Style id="st_cabo_${k}"><LineStyle><color>${cor(c.cor)}</color><width>${c.peso}</width></LineStyle></Style>\n`;
    }
    return s;
  }

  function tabela(dados) {
    const linhas = Object.entries(dados).filter(([, v]) => v !== '' && v != null)
      .map(([k, v]) => `<tr><td><b>${esc(k)}</b></td><td>${esc(v)}</td></tr>`).join('');
    return `<description><![CDATA[<table border="1" cellpadding="3" style="border-collapse:collapse">${linhas}</table>]]></description>`;
  }

  function extended(dados) {
    return '<ExtendedData>' + Object.entries(dados)
      .map(([k, v]) => `<Data name="${esc(k)}"><value>${esc(v)}</value></Data>`).join('') + '</ExtendedData>';
  }

  function rotuloCampo(tipo, k) {
    const c = TIPOS[tipo].campos.find(c => c[0] === k);
    return c ? c[1] : k;
  }

  function ponto(tipo, it) {
    const dados = { Nome: it.nome, Camada: TIPOS[tipo].label };
    for (const [k, v] of Object.entries(it.props || {})) dados[rotuloCampo(tipo, k)] = v;
    dados.Latitude = it.lat.toFixed(7);
    dados.Longitude = it.lng.toFixed(7);
    const st = tipo === 'postes' ? '#sm_postes' : `#st_${tipo}`;
    return `<Placemark><name>${esc(it.nome)}</name><styleUrl>${st}</styleUrl>${tabela(dados)}${extended(dados)}` +
      `<Point><coordinates>${it.lng.toFixed(7)},${it.lat.toFixed(7)},0</coordinates></Point></Placemark>\n`;
  }

  let nomePoste = new Map(); // id -> nome, preenchido em gerar()
  function cabo(cb) {
    const geo = Geo.comprimento(cb.coords);
    const folga = +cb.props.folga || 0;
    const dados = {
      Nome: cb.nome, Tipo: CABOS[cb.tipo].label, Fibras: cb.fibras, Modelo: cb.props.modelo,
      'Comprimento (m)': geo.toFixed(1), 'Folga (%)': folga, 'Comprimento c/ folga (m)': (geo * (1 + folga / 100)).toFixed(1),
      Origem: cb.props.origem, Destino: cb.props.destino, 'Observação': cb.props.obs,
      'Qtd. postes': cb.postes?.length || '', Postes: (cb.postes || []).map(id => nomePoste.get(id)).filter(Boolean).join(', '),
    };
    const estilo = cb.cor
      ? `<styleUrl>#st_cabo_${cb.tipo}</styleUrl><Style><LineStyle><color>${cor(cb.cor)}</color><width>${CABOS[cb.tipo].peso}</width></LineStyle></Style>`
      : `<styleUrl>#st_cabo_${cb.tipo}</styleUrl>`;
    const coords = cb.coords.map(c => `${c[1].toFixed(7)},${c[0].toFixed(7)},0`).join(' ');
    return `<Placemark><name>${esc(cb.nome)} (${cb.fibras}FO)</name>${estilo}${tabela(dados)}${extended(dados)}` +
      `<LineString><tessellate>1</tessellate><coordinates>${coords}</coordinates></LineString></Placemark>\n`;
  }

  function perimetro(a, poly, nome) {
    const ring = [...poly, poly[0]].map(c => `${c[1].toFixed(7)},${c[0].toFixed(7)},0`).join(' ');
    const dados = { Área: a.nome, 'Área (km²)': (Geo.areaM2(poly) / 1e6).toFixed(3) };
    return `<Placemark><name>${esc(nome)}</name>${tabela(dados)}` +
      `<Style><LineStyle><color>${cor(a.cor)}</color><width>2.5</width></LineStyle><PolyStyle><color>${cor(a.cor, '26')}</color></PolyStyle></Style>` +
      `<Polygon><tessellate>1</tessellate><outerBoundaryIs><LinearRing><coordinates>${ring}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>\n`;
  }

  const pasta = (nome, conteudo, aberta = false) =>
    `<Folder><name>${esc(nome)}</name><open>${aberta ? 1 : 0}</open>\n${conteudo}</Folder>\n`;

  function gerar(P) {
    nomePoste = new Map(P.cidades.flatMap(c => c.areas.flatMap(a => a.itens.postes.map(p => [p.id, p.nome]))));
    let corpo = '';
    for (const c of P.cidades) {
      let areas = '';
      for (const a of c.areas) {
        const aneis = aneisDaArea(a);
        let conteudo = aneis.map((r, i) => perimetro(a, r, aneis.length > 1 ? `Perímetro ${i + 1} - ${a.nome}` : `Perímetro - ${a.nome}`)).join('');
        for (const t of CAMADAS) {
          if (t === 'cabos') {
            let sub = '';
            for (const [k, def] of Object.entries(CABOS)) {
              const lista = a.itens.cabos.filter(cb => cb.tipo === k);
              if (lista.length) sub += pasta(def.label, lista.map(cabo).join(''));
            }
            if (sub) conteudo += pasta('Cabos', sub);
          } else if (a.itens[t].length) {
            conteudo += pasta(TIPOS[t].label, a.itens[t].map(it => ponto(t, it)).join(''));
          }
        }
        areas += pasta(a.nome, conteudo, true);
      }
      corpo += pasta(c.nome, areas, true);
    }
    return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n<Document><name>${esc(P.nome)}</name><open>1</open>\n` +
      estilos() + corpo + '</Document>\n</kml>\n';
  }

  function baixar(blob, nome) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = nome;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  const nomeArquivo = P => (P.nome || 'projeto').replace(/[\\/:*?"<>|]+/g, '_');

  async function exportarKMZ(P) {
    const zip = new JSZip();
    zip.file('doc.kml', gerar(P));
    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/vnd.google-earth.kmz' });
    baixar(blob, nomeArquivo(P) + '.kmz');
  }

  function exportarKML(P) {
    baixar(new Blob([gerar(P)], { type: 'application/vnd.google-earth.kml+xml' }), nomeArquivo(P) + '.kml');
  }

  return { gerar, exportarKMZ, exportarKML, baixar };
})();
