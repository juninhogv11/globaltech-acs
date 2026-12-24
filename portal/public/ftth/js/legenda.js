// Legenda: símbolos do mapa e instruções de uso, num painel sobre o mapa.
(() => {
  const LEMBRAR = 'ftth:legenda';
  const linha = (marca, texto) => `<li><span class="lg-marca">${marca}</span><span>${texto}</span></li>`;
  const ponto = classe => `<i class="vertice ${classe}">${classe === 'ponta' ? '+' : ''}</i>`;
  const passos = (titulo, itens, aberto) => `<details ${aberto ? 'open' : ''}><summary>${titulo}</summary><ul>${itens.map(i => `<li>${i}</li>`).join('')}</ul></details>`;

  const simbolos = Object.values(TIPOS).map(t => linha(`<i class="sw mk-${t.forma || 'circulo'}" style="background:${t.cor}"></i>`, t.label)).join('');
  const cabos = Object.values(CABOS).map(c => linha(`<i class="lg-cabo" style="border-top:3px ${c.tracejado ? 'dashed' : 'solid'} ${c.cor}"></i>`, c.label)).join('');

  const painel = document.createElement('div');
  painel.id = 'legenda';
  painel.hidden = true;
  painel.innerHTML = `<header><b>Legenda e instruções</b><button id="lgFechar" title="Fechar">✕</button></header>
    <div class="lg-corpo">
      <h4>Cabo selecionado</h4>
      <ul class="lg-lista">
        ${linha(ponto('ponta'), '<b>Ponta:</b> clique para continuar o cabo')}
        ${linha(ponto(''), '<b>Ponto do cabo:</b> arraste para mover; botão direito apaga')}
        ${linha(ponto('meio'), '<b>Meio do trecho:</b> arraste para criar um ponto')}
      </ul>
      <h4>Equipamentos</h4><ul class="lg-lista lg-duas">${simbolos}</ul>
      <h4>Tipos de cabo</h4><ul class="lg-lista lg-duas">${cabos}</ul>
      <p class="status">Cabos importados podem manter a cor do KMZ.</p>
      <h4>Como fazer</h4>
      ${passos('Editar um cabo', ['Clique no cabo, no mapa ou pelo nome na lista. Onde passam vários, o editor pergunta qual.', 'Aproxime o mapa para ver os pontos.', 'Mudar pontos muda o comprimento do cabo e pode deslocar os eventos do OTDR.'], true)}
      ${passos('Aumentar um cabo', ['Selecione o cabo e clique na ponta verde (+).', 'Clique no mapa para marcar o caminho novo.', 'Conclua com duplo clique ou Enter. Backspace tira o último ponto.'])}
      ${passos('Lançar cabo, caixa ou poste novo', ['Clique no nome da área na lista para ativá-la.', 'Escolha a ferramenta (Cabo, CEO, CTO, Poste...) e clique no mapa.', 'Esc sai da ferramenta.'])}
      ${passos('Gerar postes', ['<b>Em um cabo só:</b> selecione o cabo e use "Gerar postes neste cabo". O traçado não muda.', '<b>Nas ruas da área:</b> cria postes nas ruas dentro do perímetro, sem seguir cabos.', '<b>Ao longo dos cabos da área:</b> pega todos os cabos visíveis e pode mover os pontos deles para encaixar nos postes.'])}
      ${passos('Remover um marcador', ['<b>Ponto do cabo:</b> botão direito em cima dele.', '<b>Poste ou caixa:</b> clique nele e use "Excluir" no painel.', '<b>Vários:</b> ferramenta Apagar. Ela apaga o cabo inteiro se você clicar num cabo.'])}
      ${passos('Esconder para enxergar melhor', ['Use as caixas da lista: área, tipo ou um cabo só. Esconder não apaga.'])}
      ${passos('Salvar', ['<b>Salvar no mapa:</b> atualiza a camada no Mapa da Rede.', '<b>Salvar como nova:</b> cria uma cópia e deixa a atual como está.', '<b>Voltar ao original:</b> desfaz todas as edições salvas.', '<b>Exportar KMZ:</b> baixa um arquivo com as alterações.'])}
      <h4>Teclas</h4>
      <ul class="lg-lista">
        ${linha('<kbd>Ctrl+Z</kbd>', 'Desfaz')}${linha('<kbd>Esc</kbd>', 'Cancela ou sai da ferramenta')}
        ${linha('<kbd>Enter</kbd>', 'Conclui o traçado')}${linha('<kbd>Delete</kbd>', 'Exclui o item selecionado, inclusive o cabo inteiro')}
      </ul>
    </div>`;

  const botao = document.createElement('button');
  botao.id = 'btnLegenda';
  botao.textContent = '? Legenda';
  botao.title = 'Símbolos do mapa e instruções de uso';
  $('main').append(botao, painel);

  function mostrar(on) {
    painel.hidden = !on;
    botao.hidden = on;
    try { localStorage.setItem(LEMBRAR, on ? '1' : '0'); } catch {}
  }
  botao.addEventListener('click', () => mostrar(true));
  painel.querySelector('#lgFechar').addEventListener('click', () => mostrar(false));
  let aberta = false;
  try { aberta = localStorage.getItem(LEMBRAR) === '1'; } catch {}
  if (aberta) mostrar(true);
})();
