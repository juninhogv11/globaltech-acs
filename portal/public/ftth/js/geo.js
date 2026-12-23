// Funções geométricas (coordenadas no formato [lat, lng])
const Geo = (() => {
  const R = 6371008.8;
  const rad = Math.PI / 180;

  function dist(a, b) {
    const dLat = (b[0] - a[0]) * rad, dLng = (b[1] - a[1]) * rad;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  }

  function comprimento(cs) {
    let L = 0;
    for (let i = 1; i < cs.length; i++) L += dist(cs[i - 1], cs[i]);
    return L;
  }

  // Ponto a "d" metros do início de uma polilinha
  function pontoNaDistancia(cs, d) {
    let acc = 0;
    for (let i = 1; i < cs.length; i++) {
      const s = dist(cs[i - 1], cs[i]);
      if (acc + s >= d) {
        const t = s ? (d - acc) / s : 0;
        return [cs[i - 1][0] + (cs[i][0] - cs[i - 1][0]) * t, cs[i - 1][1] + (cs[i][1] - cs[i - 1][1]) * t];
      }
      acc += s;
    }
    return cs[cs.length - 1].slice();
  }

  // Igual a pontoNaDistancia, mas informa também o índice do trecho (i -> i+1) onde caiu
  function pontoETrecho(cs, d) {
    let acc = 0;
    for (let i = 1; i < cs.length; i++) {
      const s = dist(cs[i - 1], cs[i]);
      if (acc + s >= d) {
        const t = s ? (d - acc) / s : 0;
        return { p: [cs[i - 1][0] + (cs[i][0] - cs[i - 1][0]) * t, cs[i - 1][1] + (cs[i][1] - cs[i - 1][1]) * t], i: i - 1 };
      }
      acc += s;
    }
    return { p: cs[cs.length - 1].slice(), i: cs.length - 2 };
  }

  function dentro(p, poly) {
    let ins = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const yi = poly[i][0], xi = poly[i][1], yj = poly[j][0], xj = poly[j][1];
      if ((yi > p[0]) !== (yj > p[0]) && p[1] < ((xj - xi) * (p[0] - yi)) / (yj - yi) + xi) ins = !ins;
    }
    return ins;
  }

  function centroide(poly) {
    let la = 0, lo = 0;
    for (const p of poly) { la += p[0]; lo += p[1]; }
    return [la / poly.length, lo / poly.length];
  }

  // Projeção local equiretangular em metros (x = leste, y = norte)
  function projetor(origem) {
    const k = Math.cos(origem[0] * rad);
    return p => [(p[1] - origem[1]) * rad * R * k, (p[0] - origem[0]) * rad * R];
  }

  function desprojetor(origem) {
    const k = Math.cos(origem[0] * rad);
    return xy => [origem[0] + xy[1] / (R * rad), origem[1] + xy[0] / (R * rad * k)];
  }

  function areaM2(poly) {
    if (poly.length < 3) return 0;
    const pr = projetor(centroide(poly));
    const xy = poly.map(pr);
    let s = 0;
    for (let i = 0, j = xy.length - 1; i < xy.length; j = i++) s += xy[j][0] * xy[i][1] - xy[i][0] * xy[j][1];
    return Math.abs(s / 2);
  }

  // Ângulo de desvio (graus) no vértice b do caminho a -> b -> c (0 = segue reto)
  function anguloCurva(a, b, c) {
    const pr = projetor(b);
    const A = pr(a), C = pr(c);
    const v1 = [-A[0], -A[1]], v2 = [C[0], C[1]];
    const n1 = Math.hypot(...v1), n2 = Math.hypot(...v2);
    if (!n1 || !n2) return 0;
    const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (n1 * n2);
    return Math.acos(Math.max(-1, Math.min(1, cos))) / rad;
  }

  // Envoltória convexa (pontos [lat,lng])
  function envoltoria(pts) {
    const ps = [...pts].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    if (ps.length < 3) return ps;
    const cross = (o, a, b) => (a[1] - o[1]) * (b[0] - o[0]) - (a[0] - o[0]) * (b[1] - o[1]);
    const inf = [], sup = [];
    for (const p of ps) { while (inf.length >= 2 && cross(inf[inf.length - 2], inf[inf.length - 1], p) <= 0) inf.pop(); inf.push(p); }
    for (const p of ps.reverse()) { while (sup.length >= 2 && cross(sup[sup.length - 2], sup[sup.length - 1], p) <= 0) sup.pop(); sup.push(p); }
    return inf.slice(0, -1).concat(sup.slice(0, -1));
  }

  // Polígonos em volta de pontos: agrupa pontos a menos de "juntar" m (núcleos) e devolve,
  // para cada grupo, a envoltória convexa com margem de "margem" m
  function nucleos(pts, juntar = 300, margem = 120) {
    if (!pts.length) return [];
    const pr = projetor(centroide(pts)), xy = pts.map(pr);
    const pai = pts.map((_, i) => i);
    const raiz = i => (pai[i] === i ? i : (pai[i] = raiz(pai[i])));
    const grade = new Map();
    xy.forEach((q, i) => {
      const cx = Math.floor(q[0] / juntar), cy = Math.floor(q[1] / juntar);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
        for (const j of grade.get((cx + a) + ',' + (cy + b)) || []) {
          if (Math.hypot(xy[j][0] - q[0], xy[j][1] - q[1]) <= juntar) pai[raiz(i)] = raiz(j);
        }
      }
      const k = cx + ',' + cy;
      if (!grade.has(k)) grade.set(k, []);
      grade.get(k).push(i);
    });
    const grupos = new Map();
    pts.forEach((p, i) => { const r = raiz(i); if (!grupos.has(r)) grupos.set(r, []); grupos.get(r).push(p); });
    const n = 16;
    return [...grupos.values()].map(g => {
      const circ = [];
      for (const p of g) {
        const k = Math.cos(p[0] * rad);
        for (let i = 0; i < n; i++) {
          const t = (2 * Math.PI * i) / n;
          circ.push([p[0] + (margem * Math.sin(t)) / (R * rad), p[1] + (margem * Math.cos(t)) / (R * rad * k)]);
        }
      }
      return envoltoria(circ);
    });
  }

  return { envoltoria, nucleos, dist, comprimento, pontoNaDistancia, pontoETrecho, desprojetor, dentro, centroide, projetor, areaM2, anguloCurva };
})();
