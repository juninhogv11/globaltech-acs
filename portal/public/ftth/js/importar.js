// Importação de KMZ/KML para o modelo do projeto
//
// - KMZ exportado por este app (Cidade > Área > Camada): reconstrói a mesma estrutura.
// - KMZ de outras ferramentas: vira uma cidade (nome do documento) e cada pasta de 1º nível vira
//   uma área; subpastas são incorporadas à área. O tipo de cada ponto é deduzido, nesta ordem,
//   pelo ícone/estilo (ex.: cto_000000.png), pelo nome das pastas (ex.: "GV-CX-EMENDAS") e pelo
//   nome do ponto. Linhas viram cabos (cor original preservada); polígonos viram perímetro da área.
const Importar = (() => {
  const filhos = (el, nome) => [...el.children].filter(c => c.localName === nome);
  const filho = (el, nome) => filhos(el, nome)[0];
  const texto = (el, nome) => { const c = el && filho(el, nome); return c ? c.textContent.trim() : ''; };
  const desc = (el, nome) => [...el.getElementsByTagNameNS('*', nome)];
  const limparHTML = s => (new DOMParser().parseFromString(s, 'text/html').body.textContent || '').replace(/\s+/g, ' ').trim();

  // Nomes das pastas de camada geradas por este app
  const CAMADA_POR_PASTA = new Map([
    ['olt', 'olts'], ['dio', 'dios'], ['caixas de emenda', 'ceos'], ['ctos', 'ctos'], ['postes', 'postes'],
    ['cabos', 'cabos'], ...Object.values(CABOS).map(c => [c.label.toLowerCase(), 'cabos']),
  ]);

  // Palavra-chave isolada (não precedida/seguida de letra): evita "revolta" -> OLT, "radio" -> DIO
  const kw = p => new RegExp(`(^|[^a-z])(${p})`, 'i');
  const REGRAS_PONTO = [
    ['olts', kw('olt')],
    ['dios', kw('dio')],
    ['ctos', kw('cto|caixa de atendimento')],
    ['ceos', kw('ceo|emenda|splice|cx|splitter')],
    ['postes', kw('postes?|pole|placemark_circle')],
  ];
  const classificar = fontes => {
    for (const s of fontes) {
      if (!s) continue;
      for (const [t, re] of REGRAS_PONTO) if (re.test(s)) return t;
    }
    return null;
  };
  // Tipo do cabo: nome primeiro, depois a cor da linha (CORES_IMPORTACAO), senão Distribuição
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const porCor = cor => {
    if (!cor) return null;
    let melhor = null, dmin = 60;
    for (const [c, t] of Object.entries(CORES_IMPORTACAO)) {
      const a = rgb(c), b = rgb(cor);
      const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      if (d < dmin) { dmin = d; melhor = t; }
    }
    return melhor;
  };
  const tipoPorNome = s => {
    if (/backbone|tronc|bkp|feeder/i.test(s)) return 'backbone';
    if (/(^|[^a-z])drop([^a-z]|$)/i.test(s)) return 'drop';
    if (/(^|[^a-z])pon(\d|[^a-z]|$)/i.test(s)) return 'pon'; // PON01, PON 05 (não PONTAL)
    if (/ramal/i.test(s)) return 'ramal';
    return null;
  };
  const tipoCabo = (s, cor) => {
    const c = porCor(cor);
    if (CORES_SITUACAO.includes(c)) return c;
    return tipoPorNome(s) || c || 'distribuicao';
  };

  async function lerArquivo(file) {
    if (/\.kmz$/i.test(file.name)) {
      const zip = await JSZip.loadAsync(file);
      const kmls = Object.values(zip.files).filter(f => !f.dir && /\.kml$/i.test(f.name));
      const principal = kmls.find(f => /(^|\/)doc\.kml$/i.test(f.name)) || kmls[0];
      if (!principal) throw new Error('o KMZ não contém arquivo .kml');
      return principal.async('string');
    }
    return file.text();
  }

  // KML guarda cor como aabbggrr
  const corHex = c => (c && /^[0-9a-f]{8}$/i.test(c) ? '#' + c.slice(6, 8) + c.slice(4, 6) + c.slice(2, 4) : null);

  function estilos(doc) {
    const st = new Map(), mapas = new Map();
    for (const s of desc(doc, 'Style')) {
      const id = s.getAttribute('id');
      if (!id) continue;
      const ic = desc(s, 'IconStyle')[0], ls = desc(s, 'LineStyle')[0];
      st.set(id, {
        href: ic ? (desc(ic, 'href')[0]?.textContent || '') : '',
        cor: ls ? corHex(texto(ls, 'color')) : null,
      });
    }
    for (const m of desc(doc, 'StyleMap')) {
      for (const par of filhos(m, 'Pair')) if (texto(par, 'key') === 'normal') mapas.set(m.getAttribute('id'), texto(par, 'styleUrl'));
    }
    return (url, inline) => {
      if (inline) return { href: desc(inline, 'href')[0]?.textContent || '', cor: corHex(desc(inline, 'LineStyle')[0] && texto(desc(inline, 'LineStyle')[0], 'color')) };
      let id = (url || '').replace(/^.*#/, '');
      if (mapas.has(id)) id = mapas.get(id).replace(/^.*#/, '');
      return st.get(id) || {};
    };
  }

  const lerCoords = s => s.trim().split(/\s+/).map(t => t.split(',').map(Number))
    .filter(c => c.length >= 2 && isFinite(c[0]) && isFinite(c[1])).map(c => [c[1], c[0]]);

  function dadosExtendidos(pm) {
    const d = {};
    for (const el of desc(pm, 'Data')) d[el.getAttribute('name')] = texto(el, 'value');
    for (const el of desc(pm, 'SimpleData')) d[el.getAttribute('name')] = el.textContent.trim();
    return d;
  }

  function importar(kmlTexto, nomeArquivo) {
    const doc = new DOMParser().parseFromString(kmlTexto, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('KML inválido');
    const raiz = desc(doc, 'Document')[0] || doc.documentElement;
    const estilo = estilos(doc);
    const nomeDoc = texto(raiz, 'name') || nomeArquivo.replace(/\.(kmz|kml)$/i, '');
    const stats = { ctos: 0, ceos: 0, olts: 0, dios: 0, postes: 0, cabos: 0, perimetros: 0, ignorados: 0, semTipo: 0, ctosPreenchidas: 0 };

    function addPlacemark(area, pm, pastas, camadaPasta) {
      const nome = texto(pm, 'name') || 'sem nome';
      const st = estilo(texto(pm, 'styleUrl'), filho(pm, 'Style'));
      const ext = dadosExtendidos(pm);
      const d = texto(pm, 'description');
      const obs = Object.keys(ext).length ? (ext['Observação'] || '') : (d ? limparHTML(d) : '');
      const fonteEstilo = `${st.href || ''} ${texto(pm, 'styleUrl')}`;

      for (const g of desc(pm, 'Polygon')) {
        const anel = desc(g, 'outerBoundaryIs')[0];
        const cs = anel ? lerCoords(desc(anel, 'coordinates')[0]?.textContent || '') : [];
        if (cs.length > 1 && Geo.dist(cs[0], cs[cs.length - 1]) < 0.5) cs.pop();
        if (cs.length < 3) { stats.ignorados++; continue; }
        stats.perimetros++;
        // 1º polígono = perímetro; mais de um = núcleos
        if (!area.poligono.length && !(area.nucleos || []).length) area.poligono = cs;
        else { area.nucleos = [...(area.poligono.length ? [area.poligono] : []), ...(area.nucleos || []), cs]; area.poligono = []; }
      }

      for (const g of desc(pm, 'LineString')) {
        const cs = lerCoords(desc(g, 'coordinates')[0]?.textContent || '');
        if (cs.length < 2) { stats.ignorados++; continue; }
        const daqui = /#?(st_cabo_|sm_cabo_)/.test(texto(pm, 'styleUrl'));
        const tipo = ext.Tipo ? (Object.entries(CABOS).find(([, c]) => c.label === ext.Tipo)?.[0] || tipoCabo(ext.Tipo))
          : daqui ? texto(pm, 'styleUrl').replace(/^.*cabo_/, '') : tipoCabo(nome, st.cor);
        const mf = nome.match(/(\d+)\s*-?\s*f\.?o\b/i) || nome.match(/(\d+)\s*fibras/i);
        const fibras = +ext.Fibras || (mf ? +mf[1] : (CABOS[tipo] || CABOS.distribuicao).fibras);
        area.itens.cabos.push({
          id: uid(), nome: daqui ? nome.replace(/\s*\(\d+FO\)$/, '') : nome, tipo: CABOS[tipo] ? tipo : 'distribuicao', fibras, coords: cs,
          cor: filho(pm, 'Style') || !daqui ? st.cor || null : null, // estilo próprio do cabo = cor personalizada
          _postes: ext.Postes ? ext.Postes.split(/\s*,\s*/) : null,
          props: { modelo: ext.Modelo || '', folga: +ext['Folga (%)'] || 0, origem: ext.Origem || '', destino: ext.Destino || '', obs },
        });
        stats.cabos++;
      }

      for (const g of desc(pm, 'Point')) {
        const c = lerCoords(desc(g, 'coordinates')[0]?.textContent || '')[0];
        if (!c) { stats.ignorados++; continue; }
        let t = (camadaPasta && camadaPasta !== 'cabos' ? camadaPasta : null) || classificar([fonteEstilo, pastas, nome]);
        if (!t) { t = 'ceos'; stats.semTipo++; }
        const props = {};
        for (const [k, rot] of TIPOS[t].campos) props[k] = ext[rot] ?? '';
        props.obs = obs;
        if (t === 'ctos' && completarCTO(props, `${nome} ${obs}`)) stats.ctosPreenchidas++;
        area.itens[t].push({ id: uid(), nome, lat: c[0], lng: c[1], auto: false, props });
        stats[t]++;
      }
    }

    // Percorre uma pasta, jogando tudo (inclusive subpastas) na mesma área
    function preencher(area, el, pastas = '', camadaPasta = null) {
      for (const c of el.children) {
        if (c.localName === 'Placemark') addPlacemark(area, c, pastas, camadaPasta);
        else if (c.localName === 'Folder' || c.localName === 'Document') {
          const n = texto(c, 'name');
          preencher(area, c, `${pastas} ${n}`, CAMADA_POR_PASTA.get(n.toLowerCase()) || camadaPasta);
        }
      }
    }

    const temConteudo = a => a.poligono.length || CAMADAS.some(t => a.itens[t].length);
    const topo = filhos(raiz, 'Folder');
    const ehCamada = f => CAMADA_POR_PASTA.has(texto(f, 'name').toLowerCase());
    const formatoProprio = topo.some(c => filhos(c, 'Folder').some(a => filhos(a, 'Folder').some(ehCamada)));
    const cidades = [];

    if (formatoProprio) {
      for (const fc of topo) {
        const cid = novaCidade(texto(fc, 'name') || 'Cidade');
        for (const fa of filhos(fc, 'Folder')) {
          const a = novaArea(texto(fa, 'name') || 'Área');
          a.aberto = false;
          preencher(a, fa);
          cid.areas.push(a);
        }
        const solta = novaArea('Geral');
        for (const pm of filhos(fc, 'Placemark')) addPlacemark(solta, pm, '', null);
        if (temConteudo(solta)) cid.areas.push(solta);
        cidades.push(cid);
      }
    } else {
      const cid = novaCidade(nomeDoc);
      const solta = novaArea(topo.length ? 'Geral' : nomeDoc);
      // Uma pasta só, com tudo dentro (comum no Google Earth): cada subpasta dela é que vira uma área
      let pastas = topo, acima = '';
      while (pastas.length === 1 && filhos(pastas[0], 'Folder').length) {
        const unica = pastas[0];
        acima += ` ${texto(unica, 'name')}`;
        for (const c of unica.children) {
          if (c.localName === 'Placemark') addPlacemark(solta, c, acima, null);
          else if (c.localName === 'Document') preencher(solta, c, `${acima} ${texto(c, 'name')}`);
        }
        pastas = filhos(unica, 'Folder');
      }
      for (const f of pastas) {
        const a = novaArea(texto(f, 'name') || 'Área');
        a.aberto = false;
        preencher(a, f, `${acima} ${texto(f, 'name')}`);
        cid.areas.push(a);
      }
      for (const c of raiz.children) {
        if (c.localName === 'Placemark') addPlacemark(solta, c, '', null);
        else if (c.localName === 'Document') preencher(solta, c, texto(c, 'name'));
      }
      if (temConteudo(solta)) cid.areas.push(solta);
      cidades.push(cid);
    }

    // Cores distintas para os perímetros
    const cores = ['#ff9800', '#e91e63', '#00bcd4', '#8bc34a', '#9c27b0', '#ffc107', '#3f51b5'];
    for (const c of cidades) c.areas.forEach((a, i) => { a.cor = cores[i % cores.length]; });
    // Lista de postes do cabo (KMZ deste app): nomes -> ids, dentro da cidade
    for (const c of cidades) {
      // nomes de poste se repetem entre áreas: procura primeiro na área do cabo
      const naCidade = new Map();
      for (const a of c.areas) for (const p of a.itens.postes) if (!naCidade.has(p.nome)) naCidade.set(p.nome, p.id);
      for (const a of c.areas) {
        const naArea = new Map(a.itens.postes.map(p => [p.nome, p.id]));
        for (const cb of a.itens.cabos) {
          if (cb._postes) cb.postes = cb._postes.map(n => naArea.get(n) || naCidade.get(n)).filter(Boolean);
          delete cb._postes;
        }
      }
    }
    return { cidades, stats };
  }

  async function arquivo(file) {
    return importar(await lerArquivo(file), file.name);
  }

  return { arquivo, importar };
})();
