// Geração automática de postes a partir do arruamento do OpenStreetMap
//
// Regras:
//  - Poste em toda esquina (nó onde se encontram 3+ trechos de rua)
//  - Poste em toda curva acentuada (desvio >= ângulo configurado) e em fim de rua
//  - Entre esses pontos, postes a cada "espacamento" metros (padrão 50 m)
//      modo "uniforme": divide o trecho em vãos iguais <= espaçamento
//      modo "fixo":     um poste exatamente a cada espaçamento, a partir do início do trecho
//  - Postes mais próximos que "fusao" metros são unificados (prioridade: esquina > curva > fim > intermediário)
//  - Calçada: o poste sai do eixo da rua e vai para a calçada ("afastamento" metros do eixo,
//      + 1 m em vias secundárias, + 2 m em primárias, + 3 m em rodovias). O lado é escolhido pela
//      direção geral do trecho, então ruas paralelas ficam todas com postes do mesmo lado
//      (lado norte/leste ou sul/oeste). Postes de esquina vão para a quina da quadra.
//  - Só ficam os postes dentro do perímetro da área
const Postes = (() => {
  const SERVIDORES = [
    'https://overpass-api.de/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ];

  const cache = new Map();
  // Ordem dinâmica: o último servidor que respondeu vai para a frente; quem bloqueou vai para o fim
  let ordem = [...SERVIDORES];
  try { const salvo = JSON.parse(localStorage.getItem('ftth_overpass_ordem')); if (Array.isArray(salvo)) ordem = [...new Set([...salvo.filter(u => SERVIDORES.includes(u)), ...SERVIDORES])]; } catch {}
  const reordenar = (url, ok) => {
    ordem = ok ? [url, ...ordem.filter(u => u !== url)] : [...ordem.filter(u => u !== url), url];
    try { localStorage.setItem('ftth_overpass_ordem', JSON.stringify(ordem)); } catch {}
  };

  // aneis: lista de polígonos (perímetro desenhado ou núcleos automáticos)
  async function buscarRuas(aneis, vias, status = () => {}) {
    const filtro = `way["highway"~"^(${vias.join('|')})$"]`;
    const partes = aneis.map(poly => `${filtro}(poly:"${poly.map(p => `${p[0].toFixed(6)} ${p[1].toFixed(6)}`).join(' ')}");`).join('');
    const q = `[out:json][timeout:180];(${partes});out body geom qt;`;
    // Cache em memória: gerar de novo com outros parâmetros não consulta o servidor outra vez
    if (cache.has(q)) return cache.get(q);
    const erros = [];
    const espera = ms => new Promise(r => setTimeout(r, ms));
    for (let rodada = 0; rodada < 2; rodada++) for (const url of [...ordem]) {
      if (rodada && erros.length === ordem.length) { status('Servidores ocupados, tentando novamente...'); await espera(4000); }
      const ctrl = new AbortController();
      const limite = setTimeout(() => ctrl.abort(), 90000);
      try {
        status(`Consultando ruas no OpenStreetMap (${new URL(url).host})...`);
        const r = await fetch(url, {
          method: 'POST',
          body: 'data=' + encodeURIComponent(q),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          signal: ctrl.signal,
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        // alguns servidores respondem 200 com erro no corpo (bloqueio, timeout, sobrecarga)
        if (j.error) throw new Error(j.error);
        if (j.remark && /error|timed out|out of memory/i.test(j.remark)) throw new Error(j.remark);
        cache.set(q, j);
        reordenar(url, true);
        return j;
      } catch (e) {
        erros.push(`${new URL(url).host}: ${e.name === 'AbortError' ? 'sem resposta em 90 s' : e.message}`);
        reordenar(url, false);
      } finally {
        clearTimeout(limite);
      }
    }
    throw new Error('Não foi possível consultar o OpenStreetMap. Tente novamente em instantes.\n' + erros.join('\n'));
  }

  // opt.fixos: [{p:[lat,lng], ref}] — equipamentos (CTO/CEO) que ganham um poste exatamente no lugar
  function gerar(osm, aneis, opt) {
    const dentroArea = p => aneis.some(poly => Geo.dentro(p, poly));
    const esp = Math.max(5, +opt.espacamento || 50);
    const fusao = Math.max(0, +opt.fusao || 0);
    const angLimite = +opt.angulo || 35;

    const nos = new Map();
    const vias = [];
    for (const el of osm.elements || []) {
      if (el.type === 'node') nos.set(el.id, [el.lat, el.lon]);
      else if (el.type === 'way') {
        vias.push(el);
        // "out geom": coordenadas vêm junto com a via, alinhadas com el.nodes
        if (el.geometry) el.geometry.forEach((g, i) => { if (g) nos.set(el.nodes[i], [g.lat, g.lon]); });
      }
    }

    // Grafo de ruas
    const chave = (a, b) => (a < b ? a + '_' + b : b + '_' + a);
    const adj = new Map();
    const nomeAresta = new Map();
    const tipoAresta = new Map();
    for (const w of vias) {
      const nome = (w.tags && (w.tags.name || w.tags.ref)) || '';
      const hw = (w.tags && w.tags.highway) || '';
      for (let i = 1; i < w.nodes.length; i++) {
        const a = w.nodes[i - 1], b = w.nodes[i];
        if (a === b || !nos.has(a) || !nos.has(b)) continue;
        if (!adj.has(a)) adj.set(a, new Set());
        if (!adj.has(b)) adj.set(b, new Set());
        adj.get(a).add(b);
        adj.get(b).add(a);
        nomeAresta.set(chave(a, b), nome);
        tipoAresta.set(chave(a, b), hw);
      }
    }

    // Nós-chave: esquinas, fins de rua e curvas
    const tipoNo = new Map();
    for (const [id, viz] of adj) {
      if (viz.size === 1) tipoNo.set(id, 'fim de rua');
      else if (viz.size >= 3) tipoNo.set(id, 'esquina');
      else {
        const [a, b] = [...viz];
        if (Geo.anguloCurva(nos.get(a), nos.get(id), nos.get(b)) >= angLimite) tipoNo.set(id, 'curva');
      }
    }

    const ruasDoNo = id => [...new Set([...adj.get(id)].map(n => nomeAresta.get(chave(id, n))).filter(Boolean))].join(' x ');

    // Percorre o grafo de nó-chave em nó-chave
    const visit = new Set();
    const segmentos = [];
    function percorrer(inicio, prox) {
      const caminho = [inicio];
      let ant = inicio, cur = prox;
      const nome = nomeAresta.get(chave(ant, cur)) || '';
      const hw = tipoAresta.get(chave(ant, cur)) || '';
      visit.add(chave(ant, cur));
      while (!tipoNo.has(cur)) {
        caminho.push(cur);
        const viz = [...adj.get(cur)];
        const nxt = viz[0] === ant ? viz[1] : viz[0];
        if (nxt === undefined || visit.has(chave(cur, nxt))) break;
        visit.add(chave(cur, nxt));
        ant = cur;
        cur = nxt;
      }
      caminho.push(cur);
      segmentos.push({ ids: caminho, nome, hw });
    }
    for (const id of tipoNo.keys()) for (const nb of adj.get(id)) if (!visit.has(chave(id, nb))) percorrer(id, nb);
    // Ruas em anel sem nenhum nó-chave
    for (const [id, viz] of adj) {
      for (const nb of viz) {
        if (!visit.has(chave(id, nb))) { tipoNo.set(id, 'intermediário'); percorrer(id, nb); }
      }
    }

    // Candidatos, na ordem de percurso (seq) para numeração contínua por rua
    const PRIO = { 'esquina': 0, 'curva': 1, 'fim de rua': 2, 'intermediário': 3 };
    const cands = [];
    let seq = 0;
    const noUsado = new Set();
    const addNo = id => {
      if (noUsado.has(id)) return;
      noUsado.add(id);
      const t = tipoNo.get(id);
      cands.push({ no: id, p: nos.get(id), tipo: t, prio: PRIO[t], rua: ruasDoNo(id), seq: seq++ });
    };

    // ---- Calçada: deslocamento perpendicular ao eixo da rua (em metros, projeção local) ----
    const origem = Geo.centroide(aneis.flat());
    const pr = Geo.projetor(origem);
    const inv = Geo.desprojetor(origem);
    const ladoSinal = opt.lado === 'sul' ? -1 : opt.lado === 'eixo' ? 0 : 1;
    const base = Math.max(0, +opt.afastamento || 0);
    const EXTRA = { trunk: 3, primary: 2, secondary: 1 };
    const unit = v => { const n = Math.hypot(v[0], v[1]) || 1; return [v[0] / n, v[1] / n]; };
    const esq = u => [-u[1], u[0]]; // normal à esquerda do sentido de percurso
    // Índice espacial das arestas (para não colocar poste em cima de outra rua/pista)
    const CEL_R = 40, gradeRuas = new Map();
    for (const [k] of nomeAresta) {
      const [ia, ib] = k.split('_');
      const A = pr(nos.get(+ia)), B = pr(nos.get(+ib));
      for (let x = Math.floor(Math.min(A[0], B[0]) / CEL_R); x <= Math.floor(Math.max(A[0], B[0]) / CEL_R); x++) {
        for (let y = Math.floor(Math.min(A[1], B[1]) / CEL_R); y <= Math.floor(Math.max(A[1], B[1]) / CEL_R); y++) {
          const kk = x + ',' + y;
          if (!gradeRuas.has(kk)) gradeRuas.set(kk, []);
          gradeRuas.get(kk).push([A, B]);
        }
      }
    }
    const distRua = xy => {
      let m = Infinity;
      const cx = Math.floor(xy[0] / CEL_R), cy = Math.floor(xy[1] / CEL_R);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        for (const [A, B] of gradeRuas.get((cx + i) + ',' + (cy + j)) || []) {
          const dx = B[0] - A[0], dy = B[1] - A[1];
          const t = Math.max(0, Math.min(1, ((xy[0] - A[0]) * dx + (xy[1] - A[1]) * dy) / (dx * dx + dy * dy || 1)));
          m = Math.min(m, Math.hypot(xy[0] - A[0] - t * dx, xy[1] - A[1] - t * dy));
        }
      }
      return m;
    };
    // Desloca p por v*d; se cair sobre outra rua (ex.: pista dupla), tenta o lado oposto
    const naCalcada = (p, v, d, minimo) => {
      const xy = pr(p);
      for (const s of [1, -1]) {
        const q = [xy[0] + v[0] * d * s, xy[1] + v[1] * d * s];
        if (distRua(q) >= minimo) return inv(q);
      }
      return inv([xy[0] + v[0] * d, xy[1] + v[1] * d]);
    };
    const contrib = new Map(); // nó-chave -> normais (lado escolhido) dos trechos que chegam nele
    const addContrib = (id, n, d) => { if (!contrib.has(id)) contrib.set(id, []); contrib.get(id).push({ n, d }); };

    for (const sg of segmentos) {
      const cs = sg.ids.map(id => nos.get(id));
      const L = Geo.comprimento(cs);
      const xy = cs.map(pr);
      // lado da calçada pela direção geral do trecho (corda); em anéis, pela primeira aresta
      let corda = [xy[xy.length - 1][0] - xy[0][0], xy[xy.length - 1][1] - xy[0][1]];
      if (Math.hypot(...corda) < 1) corda = [xy[1][0] - xy[0][0], xy[1][1] - xy[0][1]];
      const nc = esq(unit(corda));
      const sinal = ladoSinal * (nc[1] + 0.7 * nc[0] >= 0 ? 1 : -1);
      const afast = base + (EXTRA[sg.hw] || 0);
      const normal = i => {
        const l = esq(unit([xy[i + 1][0] - xy[i][0], xy[i + 1][1] - xy[i][1]]));
        return [l[0] * sinal, l[1] * sinal];
      };
      if (sinal && afast > 0) {
        addContrib(sg.ids[0], normal(0), afast);
        addContrib(sg.ids[sg.ids.length - 1], normal(xy.length - 2), afast);
      }
      addNo(sg.ids[0]);
      const dists = [];
      if (opt.modo === 'fixo') {
        for (let d = esp; d < L - Math.max(fusao, 1); d += esp) dists.push(d);
      } else {
        const n = Math.max(1, Math.ceil(L / esp - 0.02));
        for (let k = 1; k < n; k++) dists.push((k * L) / n);
      }
      for (const d of dists) {
        const { p, i } = Geo.pontoETrecho(cs, d);
        const pos = sinal && afast > 0 ? naCalcada(p, normal(i), afast, afast * 0.6) : p;
        cands.push({ p: pos, tipo: 'intermediário', prio: 3, rua: sg.nome, seq: seq++ });
      }
      addNo(sg.ids[sg.ids.length - 1]);
    }

    // Nós-chave: esquina vai para a quina da quadra (encontro das linhas de calçada
    // das duas ruas mais perpendiculares); fim de rua/curva só desloca para a calçada
    for (const c of cands) {
      const lista = c.no != null && contrib.get(c.no);
      if (!lista || !lista.length) continue;
      const a = lista[0];
      let b = null, melhor = 0.3;
      for (const x of lista) {
        const cr = Math.abs(a.n[0] * x.n[1] - a.n[1] * x.n[0]);
        if (cr > melhor) { melhor = cr; b = x; }
      }
      let v;
      if (!b) v = [a.n[0] * a.d, a.n[1] * a.d];
      else {
        const det = a.n[0] * b.n[1] - a.n[1] * b.n[0];
        v = [(a.d * b.n[1] - a.n[1] * b.d) / det, (a.n[0] * b.d - a.d * b.n[0]) / det];
        const lim = 2.5 * Math.max(a.d, b.d), m = Math.hypot(v[0], v[1]);
        if (m > lim) v = [(v[0] * lim) / m, (v[1] * lim) / m];
      }
      // Se a quina cair sobre outra rua/pista (pistas duplas), tenta as outras quinas e
      // as calçadas de cada rua; sem opção livre, fica a posição mais afastada das ruas
      const xy = pr(c.p);
      const opcoes = [v, [-v[0], -v[1]]];
      if (b) {
        const quina = (sa, sb) => {
          const det = a.n[0] * b.n[1] - a.n[1] * b.n[0];
          return [(sa * a.d * b.n[1] - a.n[1] * sb * b.d) / det, (a.n[0] * sb * b.d - sa * a.d * b.n[0]) / det];
        };
        opcoes.push(quina(1, -1), quina(-1, 1));
      }
      for (const x of lista) opcoes.push([x.n[0] * x.d, x.n[1] * x.d], [-x.n[0] * x.d, -x.n[1] * x.d]);
      let escolhido = null, melhorDist = -1;
      for (const o of opcoes) {
        const q = [xy[0] + o[0], xy[1] + o[1]];
        const d = distRua(q);
        if (d >= a.d * 0.6) { escolhido = q; break; }
        if (d > melhorDist) { melhorDist = d; escolhido = q; }
      }
      c.p = inv(escolhido);
    }

    // Filtra pelo perímetro e unifica postes próximos (grade espacial)
    const cel = Math.max(fusao, 1);
    const grade = new Map();
    const kg = (x, y) => Math.floor(x / cel) + ',' + Math.floor(y / cel);
    const perto = xy => {
      const cx = Math.floor(xy[0] / cel), cy = Math.floor(xy[1] / cel);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        for (const q of grade.get((cx + i) + ',' + (cy + j)) || []) {
          if (Math.hypot(q[0] - xy[0], q[1] - xy[1]) < fusao) return true;
        }
      }
      return false;
    };
    const marcar = xy => {
      const k = kg(xy[0], xy[1]);
      if (!grade.has(k)) grade.set(k, []);
      grade.get(k).push(xy);
    };
    for (const e of opt.existentes || []) marcar(pr(e));

    // Equipamentos: prioridade máxima, poste no ponto exato da caixa
    for (const f of opt.fixos || []) cands.push({ p: f.p, tipo: 'equipamento', prio: -1, rua: '', seq: -1, ref: f.ref, fixo: true });

    const aceitos = [];
    const ordenados = cands.filter(c => c.fixo || dentroArea(c.p)).sort((a, b) => a.prio - b.prio || a.seq - b.seq);
    for (const c of ordenados) {
      const xy = pr(c.p);
      if (fusao > 0 && perto(xy)) continue;
      marcar(xy);
      aceitos.push(c);
    }
    // numeração: o poste da caixa entra logo depois do poste de rua mais próximo
    const deRua = aceitos.filter(c => !c.fixo).map(c => [pr(c.p), c.seq]);
    for (const c of aceitos) {
      if (!c.fixo) continue;
      const xy = pr(c.p);
      let melhor = Infinity;
      for (const [q, s] of deRua) {
        const d = Math.hypot(q[0] - xy[0], q[1] - xy[1]);
        if (d < melhor) { melhor = d; c.seq = s + 0.5; }
      }
    }
    aceitos.sort((a, b) => a.seq - b.seq);

    const cont = {};
    for (const c of aceitos) cont[c.tipo] = (cont[c.tipo] || 0) + 1;
    return {
      postes: aceitos.map(c => ({ lat: c.p[0], lng: c.p[1], tipo: c.tipo, rua: c.rua, ref: c.ref })),
      resumo: { vias: vias.length, trechos: segmentos.length, porTipo: cont },
    };
  }

  return { buscarRuas, gerar };
})();
