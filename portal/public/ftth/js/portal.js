// Ligação do editor com o portal: abre e salva as camadas do Mapa da Rede.
// Fica fora do app.js para o módulo original poder ser atualizado; no app.js só mudam os esc() dos rótulos e as
// chamadas a Portal.limpar/soltar (botões Novo e Abrir).
const Portal = (() => {
  let camadas = [], atual = null; // atual: camada aberta { id, nome, rev } ou null (projeto novo)
  let sujo = false, semRascunho = false, ocupado = false, avisoAbertura = '';
  const chave = () => `ftth:rascunho:${atual ? atual.id : 'novo'}`;
  const dataHora = s => new Date(s).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  const todasCoords = () => P.cidades.flatMap(c => c.areas.flatMap(coordsDaArea));

  async function api(caminho, corpo) {
    const r = await fetch('/api/mapa' + caminho, corpo === undefined ? {} : {
      method: 'POST', body: corpo, headers: { 'X-Requested-With': 'portal', 'Content-Type': 'application/octet-stream' },
    });
    if (r.status === 401) throw new Error('sessão expirada. Entre de novo no portal em outra aba e repita');
    if (r.status === 413) throw new Error('projeto grande demais para o servidor. Exporte o KMZ ou baixe o .json para não perder o trabalho');
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    return d;
  }

  // Projeto vindo de arquivo: ids, cores e tipos entram direto no HTML e nas buscas do app, então só passam valores válidos
  function limpar(p) {
    const cor = (c, padrao) => (/^#[0-9a-f]{6}$/i.test(c) ? c : padrao);
    const id = o => { if (!/^[\w-]{1,40}$/.test(o.id)) o.id = uid(); };
    const par = c => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]);
    p.nome = String(p.nome || 'Projeto FTTH');
    if (!Array.isArray(p.cidades)) p.cidades = [];
    for (const c of p.cidades) {
      id(c);
      if (!Array.isArray(c.areas)) c.areas = [];
      for (const a of c.areas) {
        id(a);
        a.cor = cor(a.cor, '#ff9800');
        a.ocultar = a.ocultar || {};
        a.poligono = (Array.isArray(a.poligono) ? a.poligono : []).filter(par);
        a.nucleos = (Array.isArray(a.nucleos) ? a.nucleos : []).map(n => (Array.isArray(n) ? n.filter(par) : []));
        a.itens = a.itens || {};
        for (const t of CAMADAS) {
          a.itens[t] = (Array.isArray(a.itens[t]) ? a.itens[t] : []).filter(o => o && (t === 'cabos'
            ? Array.isArray(o.coords) && o.coords.length > 1 && o.coords.every(par) : par([o.lat, o.lng])));
          for (const o of a.itens[t]) {
            id(o);
            o.props = o.props || {};
            if (t === 'cabos') { if (!Object.hasOwn(CABOS, o.tipo)) o.tipo = 'distribuicao'; o.cor = cor(o.cor, null); }
          }
        }
      }
    }
    return p;
  }

  // ---------- rascunho neste navegador (só enquanto há alteração não salva no portal) ----------
  carregarLocal = () => null;
  salvarLocal = () => {
    if (!sujo) return;
    try {
      localStorage.setItem(chave(), JSON.stringify({ em: new Date().toISOString(), rev: atual && atual.rev, P }));
      semRascunho = false;
    } catch {
      localStorage.removeItem(chave());
      if (!semRascunho) toast('Projeto grande demais para o rascunho automático: use "Salvar no mapa" com frequência.', true);
      semRascunho = true;
    }
  };
  function lerRascunho() {
    try { const r = JSON.parse(localStorage.getItem(chave())); return r && r.P && Array.isArray(r.P.cidades) ? r : null; } catch { return null; }
  }
  const mutarApp = mutar, desfazerApp = desfazer;
  mutar = fn => { sujo = true; mutarApp(fn); barra(); };
  desfazer = () => { if (historico.length) sujo = true; desfazerApp(); barra(); };

  // ---------- barra da camada ----------
  function barra() {
    $('#ptCamada').innerHTML = `<option value="">(projeto novo, ainda fora do mapa)</option>` +
      camadas.map(c => `<option value="${esc(c.id)}">${esc(c.nome)} (${+c.itens} itens)</option>`).join('');
    $('#ptCamada').value = atual ? atual.id : '';
    $('#ptSalvar').disabled = ocupado || !sujo || !P.cidades.length;
    $('#ptNova').disabled = ocupado || !P.cidades.length;
    $('#ptNova').hidden = !atual;
    const c = atual && camadas.find(x => x.id === atual.id);
    $('#ptOriginal').hidden = !(c && c.temOriginal);
    $('#ptOriginal').disabled = $('#ptCamada').disabled = ocupado;
    $('#ptStatus').textContent = [sujo ? 'Alterações ainda não salvas no mapa.'
      : c && c.editadoPor ? `Salvo em ${dataHora(c.editadoEm)} por ${c.editadoPor}.` : '', avisoAbertura].filter(Boolean).join('\n');
  }
  function endereco() {
    const q = atual ? `?camada=${atual.id}` : '';
    history.replaceState(null, '', location.pathname + q);
    if (parent !== window) parent.history.replaceState(null, '', '#/editor-kmz' + q);
  }
  function mostrar(p) {
    setModo(null);
    P = p; historico = []; selecionado = null;
    renderTudo();
    const cs = todasCoords();
    if (cs.length) enquadrar(cs);
  }

  // Entrou pela aba, sem camada: pergunta qual KMZ importado editar em vez de deixar um projeto vazio na tela
  function escolher() {
    const el = $('#ptEscolha');
    el.innerHTML = `<div><h2>Qual KMZ você quer editar?</h2>${camadas.map(c =>
      `<button data-id="${esc(c.id)}"><b>${esc(c.nome)}</b><span>${+c.itens} itens</span></button>`).join('')}
      <button data-id=""><b>Começar um projeto novo</b></button></div>`;
    el.hidden = false;
    el.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      el.hidden = true;
      if (b.dataset.id) comEspera(() => abrir(b.dataset.id));
    }));
  }

  async function comEspera(fn) {
    if (ocupado) return;
    ocupado = true; barra();
    try { await fn(); } catch (e) { toast('Erro: ' + e.message, true); } finally { ocupado = false; barra(); }
  }

  function abrirKml(d) {
    const { cidades, stats } = Importar.importar(d.kml, d.camada.nome);
    const p = { ...novoProjeto(), nome: d.camada.nome, cidades };
    const lidos = ['ctos', 'ceos', 'olts', 'dios', 'postes', 'cabos', 'perimetros'].reduce((s, k) => s + stats[k], 0);
    const avisos = ['Primeira edição deste KMZ: ao salvar, ícones e pastas passam para o padrão do editor. O original fica guardado.'];
    if (d.semKml) avisos.push('Importado numa versão antiga do portal, sem os nomes dos ícones: se os tipos saírem errados, importe o KMZ de novo.');
    if (lidos < d.camada.itens) avisos.push(`Atenção: ${d.camada.itens - lidos} de ${d.camada.itens} itens não foram reconhecidos e sairão do mapa se você salvar.`);
    if (stats.semTipo) avisos.push(`${stats.semTipo} pontos sem tipo identificado entraram como Caixa de Emenda: confira.`);
    avisoAbertura = avisos.join('\n');
    return p;
  }

  async function abrir(id) {
    const d = id ? await api(`/editor/${encodeURIComponent(id)}`) : null;
    avisoAbertura = '';
    const p = !d ? novoProjeto() : d.projeto ? { ...limpar(d.projeto), nome: d.camada.nome } : limpar(abrirKml(d));
    atual = d && { id: d.camada.id, rev: d.camada.rev };
    sujo = false;
    const r = lerRascunho();
    if (r && confirm(`Há alterações de ${dataHora(r.em)} neste navegador que não foram salvas no mapa. Continuar com elas?\n\nCancelar descarta essas alterações.`)) {
      if (atual) atual.rev = r.rev; // mantém a versão de onde o rascunho saiu: se alguém salvou depois, o servidor avisa
      sujo = true;
      mostrar(limpar(r.P));
    } else {
      localStorage.removeItem(chave());
      mostrar(p);
    }
    endereco();
  }

  async function atualizarLista() { camadas = (await fetch('/api/mapa').then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })).camadas; }

  // Pastas e cabos mudam de número quando a camada é regravada. O que estava escondido no Mapa da Rede é achado de novo
  // pelo caminho de nomes; o que mudou de nome ou de pasta volta a aparecer
  const lerVis = () => { try { return JSON.parse(localStorage.getItem('mapa:vis')) || {}; } catch { return {}; } };
  async function numeros(id) {
    const g = await (await fetch(`/api/mapa/camadas/${id}`)).json(), m = new Map(), vezes = {};
    const caminho = i => (i == null || i < 0 ? '' : `${caminho(g.pastas[i].pai)}/${g.pastas[i].nome}`);
    const por = (c, n) => { vezes[c] = (vezes[c] || 0) + 1; m.set(`${c}#${vezes[c]}`, n); };
    g.pastas.forEach((_, i) => por('p' + caminho(i), String(i)));
    g.features.forEach((f, i) => { if (f.geometry.type === 'LineString') por(`f${caminho(f.properties.pasta)}/${f.properties.nome}`, 'f' + i); });
    return m;
  }
  async function escondidos(id) {
    const v = lerVis();
    if (!Object.keys(v).some(k => k.startsWith(id + '/') && !v[k])) return [];
    try { return [...await numeros(id)].filter(([, n]) => v[`${id}/${n}`] === false).map(([c]) => c); } catch { return []; }
  }
  async function reaplicar(id, nomes) {
    const v = lerVis();
    for (const k of Object.keys(v)) if (k.startsWith(id + '/')) delete v[k];
    try { if (nomes.length) { const m = await numeros(id); for (const c of nomes) if (m.has(c)) v[`${id}/${m.get(c)}`] = false; } } catch {}
    try { localStorage.setItem('mapa:vis', JSON.stringify(v)); } catch {}
  }

  const salvar = nova => comEspera(async () => {
    const enviado = JSON.stringify(P), zip = new JSZip();
    zip.file('doc.kml', KML.gerar(P));
    zip.file('projeto.json', enviado);
    const corpo = await zip.generateAsync();
    const id = nova || !atual ? '' : atual.id;
    const PEDACO = 900 * 1024; // o nginx do portal aceita até 1 MB por pedido
    for (let i = 0; i < corpo.size; i += PEDACO) {
      $('#ptStatus').textContent = `Enviando… ${Math.round(i / corpo.size * 100)}%`;
      await api(`/envio?inicio=${i}`, corpo.slice(i, i + PEDACO));
    }
    const ocultos = id ? await escondidos(id) : [];
    const c = await api(id ? `/editor/${id}?rev=${encodeURIComponent(atual.rev)}&tam=${corpo.size}` : `/editor?tam=${corpo.size}`, null);
    localStorage.removeItem(chave());
    atual = { id: c.id, rev: c.rev };
    avisoAbertura = '';
    sujo = JSON.stringify(P) !== enviado; // mexeu enquanto enviava
    salvarLocal();
    await reaplicar(c.id, ocultos);
    endereco();
    toast(`"${c.nome}" salvo no Mapa da Rede: ${c.itens} itens`);
    await atualizarLista();
  });

  $('#ptSalvar').addEventListener('click', () => salvar(false));
  $('#ptNova').addEventListener('click', () => {
    const nome = prompt('Nome da nova camada:', `${P.nome} (cópia)`);
    if (!nome || !nome.trim()) return;
    mutar(() => { P.nome = nome.trim(); });
    salvar(true);
  });
  $('#ptOriginal').addEventListener('click', () => {
    if (!confirm('Voltar ao KMZ importado? Todas as edições salvas desta camada serão apagadas, sem como desfazer.')) return;
    comEspera(async () => {
      await api(`/editor/${atual.id}/original`, null);
      localStorage.removeItem(chave());
      await reaplicar(atual.id, []);
      await atualizarLista();
      await abrir(atual.id);
      toast('Camada de volta ao original');
    });
  });
  // O rascunho da camada que estava aberta continua guardado e é oferecido quando ela for aberta de novo
  $('#ptCamada').addEventListener('change', e => { const id = e.target.value; $('#ptEscolha').hidden = true; comEspera(() => abrir(id)); });
  window.addEventListener('beforeunload', e => { if (sujo && semRascunho) e.preventDefault(); });

  comEspera(async () => {
    await atualizarLista();
    const id = new URLSearchParams(location.search).get('camada') || '';
    await abrir(camadas.some(c => c.id === id) ? id : '');
    if (!atual && !P.cidades.length && camadas.length) escolher();
  });

  return {
    limpar,
    // Novo e Abrir .json trocam o projeto inteiro: solta a camada, para "Salvar no mapa" não gravar por cima dela
    soltar() { atual = null; avisoAbertura = ''; endereco(); },
  };
})();
