// Liga cabos aos postes
//
// Para cada cabo:
//  1. cada vértice a até "tol" metros de um poste é movido para o poste;
//  2. postes a até "tol" metros de um trecho do cabo (entre dois vértices) viram novos vértices,
//     na ordem em que o cabo passa por eles;
//  3. o cabo guarda a lista ordenada dos postes por onde passa.
// Usa os postes de todas as áreas da cidade (um troncal cruza localidades).
const Ligar = (() => {
  const CEL = 25;

  function indice(postes, pr) {
    const grade = new Map();
    for (const p of postes) {
      const xy = pr([p.lat, p.lng]);
      const k = Math.floor(xy[0] / CEL) + ',' + Math.floor(xy[1] / CEL);
      if (!grade.has(k)) grade.set(k, []);
      grade.get(k).push({ p, xy });
    }
    return grade;
  }

  function* naCaixa(grade, x0, y0, x1, y1) {
    for (let x = Math.floor(x0 / CEL); x <= Math.floor(x1 / CEL); x++) {
      for (let y = Math.floor(y0 / CEL); y <= Math.floor(y1 / CEL); y++) yield* grade.get(x + ',' + y) || [];
    }
  }

  function maisProximo(grade, xy, tol) {
    let melhor = null, dmin = tol;
    for (const q of naCaixa(grade, xy[0] - tol, xy[1] - tol, xy[0] + tol, xy[1] + tol)) {
      const d = Math.hypot(q.xy[0] - xy[0], q.xy[1] - xy[1]);
      if (d <= dmin) { dmin = d; melhor = q; }
    }
    return melhor;
  }

  // coords [[lat,lng]...] -> { coords, postes: [ids] }
  function ligarCabo(coords, grade, pr, tol) {
    // 1. vértices
    const vs = coords.map(c => {
      const xy = pr(c);
      const q = maisProximo(grade, xy, tol);
      return q ? { c: [q.p.lat, q.p.lng], xy: q.xy, id: q.p.id } : { c, xy, id: null };
    });
    // 2. postes ao longo de cada trecho
    const out = [vs[0]];
    for (let i = 1; i < vs.length; i++) {
      const A = vs[i - 1], B = vs[i];
      const dx = B.xy[0] - A.xy[0], dy = B.xy[1] - A.xy[1];
      const L2 = dx * dx + dy * dy, L = Math.sqrt(L2);
      if (L > 1) {
        const achados = [];
        for (const q of naCaixa(grade, Math.min(A.xy[0], B.xy[0]) - tol, Math.min(A.xy[1], B.xy[1]) - tol,
          Math.max(A.xy[0], B.xy[0]) + tol, Math.max(A.xy[1], B.xy[1]) + tol)) {
          if (q.p.id === A.id || q.p.id === B.id) continue;
          const t = ((q.xy[0] - A.xy[0]) * dx + (q.xy[1] - A.xy[1]) * dy) / L2;
          if (t * L < 1 || (1 - t) * L < 1) continue; // colado nas pontas
          const d = Math.hypot(A.xy[0] + t * dx - q.xy[0], A.xy[1] + t * dy - q.xy[1]);
          if (d <= tol) achados.push({ t, q });
        }
        achados.sort((a, b) => a.t - b.t);
        for (const { q } of achados) out.push({ c: [q.p.lat, q.p.lng], xy: q.xy, id: q.p.id });
      }
      out.push(B);
    }
    // remove repetições seguidas (mesmo poste / mesmo ponto)
    const final = out.filter((v, i) => i === 0 || !(v.id && v.id === out[i - 1].id) &&
      Math.hypot(v.xy[0] - out[i - 1].xy[0], v.xy[1] - out[i - 1].xy[1]) > 0.05);
    const ids = [];
    for (const v of final) if (v.id && ids[ids.length - 1] !== v.id) ids.push(v.id);
    // cabo curto com as duas pontas no mesmo poste: mantém o traçado original (senão vira um ponto)
    if (final.length < 2) return { coords, postes: ids };
    return { coords: final.map(v => v.c), postes: ids };
  }

  // Liga todos os cabos das áreas informadas aos postes da cidade. Altera os cabos.
  function ligar(cidade, areas, tol = 10, usar = () => true) {
    const postes = cidade.areas.flatMap(a => a.itens.postes);
    const equip = cidade.areas.flatMap(a => [...a.itens.ctos, ...a.itens.ceos, ...a.itens.dios, ...a.itens.olts]);
    const st = { cabos: 0, ligados: 0, semPoste: 0, fixacoes: 0, origens: 0 };
    if (!postes.length) return st;
    const pr = Geo.projetor(Geo.centroide(postes.map(p => [p.lat, p.lng])));
    const grade = indice(postes, pr);
    const gradeEq = indice(equip, pr);
    for (const a of areas) {
      for (const cb of a.itens.cabos) {
        if (!usar(a, cb)) continue;
        st.cabos++;
        const r = ligarCabo(cb.coords, grade, pr, tol);
        cb.coords = r.coords;
        cb.postes = r.postes;
        if (r.postes.length) { st.ligados++; st.fixacoes += r.postes.length; } else st.semPoste++;
        // origem/destino vazios: equipamento na ponta do cabo
        for (const [campo, c] of [['origem', cb.coords[0]], ['destino', cb.coords[cb.coords.length - 1]]]) {
          if (cb.props[campo]) continue;
          const q = maisProximo(gradeEq, pr(c), tol);
          if (q) { cb.props[campo] = q.p.nome; st.origens++; }
        }
      }
    }
    return st;
  }

  // Postes ao longo dos cabos onde ainda não há postes (estradas rurais, travessias):
  //  - poste em cada curva do cabo (desvio >= 25°) e nas pontas;
  //  - entre esses pontos, vãos iguais de no máximo "esp" metros;
  //  - não cria poste a menos de "minimo" metros de outro poste (urbano já coberto fica igual).
  // "usar(area, cabo)" escolhe os cabos. Os postes vão para a área do cabo. Retorna { novos, porArea: Map(area -> [{lat,lng,tipo}]) }.
  function postesNosCabos(cidade, areas, esp = 80, tol = 10, usar = (a, cb) => cb.tipo !== 'drop') {
    const minimo = Math.max(25, esp * 0.45);
    const existentes = cidade.areas.flatMap(a => a.itens.postes.map(p => [p.lat, p.lng]));
    const todos = [...existentes, ...areas.flatMap(a => a.itens.cabos.flatMap(c => c.coords))];
    if (!todos.length) return { novos: 0, porArea: new Map() };
    const pr = Geo.projetor(Geo.centroide(todos));
    const grade = new Map();
    const marcar = xy => {
      const k = Math.floor(xy[0] / CEL) + ',' + Math.floor(xy[1] / CEL);
      if (!grade.has(k)) grade.set(k, []);
      grade.get(k).push(xy);
    };
    // distância de um ponto (xy) à polilinha do cabo (xy)
    const distLinha = (q, linha) => {
      let m = Infinity;
      for (let i = 1; i < linha.length; i++) {
        const A = linha[i - 1], B = linha[i], dx = B[0] - A[0], dy = B[1] - A[1];
        const t = Math.max(0, Math.min(1, ((q[0] - A[0]) * dx + (q[1] - A[1]) * dy) / (dx * dx + dy * dy || 1)));
        m = Math.min(m, Math.hypot(A[0] + t * dx - q[0], A[1] + t * dy - q[1]));
      }
      return m;
    };
    // há poste a menos de "minimo" m que esteja NO CAMINHO do cabo (a até "tol" m dele)?
    // Um poste de rua do outro lado da quadra não conta: o cabo não se fixaria nele.
    const perto = (xy, linha) => {
      const r = Math.ceil(minimo / CEL);
      const cx = Math.floor(xy[0] / CEL), cy = Math.floor(xy[1] / CEL);
      for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
        for (const q of grade.get((cx + i) + ',' + (cy + j)) || []) {
          if (Math.hypot(q[0] - xy[0], q[1] - xy[1]) < minimo && distLinha(q, linha) <= tol) return true;
        }
      }
      return false;
    };
    existentes.forEach(e => marcar(pr(e)));

    const porArea = new Map();
    let novos = 0;
    for (const a of areas) {
      const lista = [];
      for (const cb of a.itens.cabos) {
        if (!usar(a, cb) || cb.coords.length < 2) continue;
        const cs = cb.coords;
        const linha = cs.map(pr);
        // âncoras: pontas e curvas
        const ancoras = [0];
        for (let i = 1; i < cs.length - 1; i++) if (Geo.anguloCurva(cs[i - 1], cs[i], cs[i + 1]) >= 25) ancoras.push(i);
        ancoras.push(cs.length - 1);
        const cands = [];
        for (let k = 0; k < ancoras.length; k++) {
          cands.push({ p: cs[ancoras[k]], tipo: k === 0 || k === ancoras.length - 1 ? 'ponta de cabo' : 'curva de cabo' });
          if (k === ancoras.length - 1) break;
          const trecho = cs.slice(ancoras[k], ancoras[k + 1] + 1);
          const L = Geo.comprimento(trecho);
          const n = Math.max(1, Math.ceil(L / esp - 0.02));
          for (let j = 1; j < n; j++) cands.push({ p: Geo.pontoNaDistancia(trecho, (j * L) / n), tipo: 'ao longo do cabo' });
        }
        for (const c of cands) {
          const xy = pr(c.p);
          if (perto(xy, linha)) continue;
          marcar(xy);
          lista.push({ lat: c.p[0], lng: c.p[1], tipo: c.tipo, cabo: cb.nome });
        }
      }
      if (lista.length) { porArea.set(a, lista); novos += lista.length; }
    }
    return { novos, porArea };
  }

  return { ligar, ligarCabo, postesNosCabos };
})();
