// Configuração das camadas do projeto FTTH
// Hierarquia: Projeto > Cidade > Área > Camadas (OLT, DIO, CEO, CTO, Postes, Cabos > subtipos)

const TIPOS = {
  olts: {
    label: 'OLT', prefixo: 'OLT', cor: '#c62828', forma: 'quadrado', icone: 'square',
    padrao: { modelo: '', portasPON: 16, endereco: '', obs: '' },
    campos: [['modelo', 'Modelo', 'text'], ['portasPON', 'Portas PON', 'number'], ['endereco', 'Endereço', 'text'], ['obs', 'Observação', 'text']],
  },
  dios: {
    label: 'DIO', prefixo: 'DIO', cor: '#6a1b9a', forma: 'losango', icone: 'donut',
    padrao: { portas: 24, local: '', obs: '' },
    campos: [['portas', 'Portas', 'number'], ['local', 'Local', 'text'], ['obs', 'Observação', 'text']],
  },
  ceos: {
    label: 'Caixas de Emenda', prefixo: 'CEO', cor: '#ef6c00', forma: 'triangulo', icone: 'triangle',
    padrao: { modelo: '', capacidade: 48, bandejas: 2, poste: '', obs: '' },
    campos: [['modelo', 'Modelo', 'text'], ['capacidade', 'Capacidade (fusões)', 'number'], ['bandejas', 'Bandejas', 'number'], ['poste', 'Poste', 'text'], ['obs', 'Observação', 'text']],
  },
  ctos: {
    label: 'CTOs', prefixo: 'CTO', cor: '#2e7d32', forma: 'circulo', icone: 'placemark_square',
    padrao: { splitter: '1x8', portas: 8, nivel: 'Secundário', poste: '', obs: '' },
    campos: [['splitter', 'Splitter', 'select', ['1x2', '1x4', '1x8', '1x16', '1x32']], ['portas', 'Portas', 'number'],
      ['nivel', 'Nível', 'select', ['Primário', 'Secundário']], ['poste', 'Poste', 'text'], ['obs', 'Observação', 'text']],
  },
  postes: {
    label: 'Postes', prefixo: 'P', cor: '#546e7a', icone: 'placemark_circle',
    padrao: { tipo: 'Concreto', altura: 11, situacao: 'Existente', posicao: 'manual', rua: '', obs: '' },
    campos: [['tipo', 'Tipo', 'select', ['Concreto', 'Madeira', 'Metálico']], ['altura', 'Altura (m)', 'number'],
      ['situacao', 'Situação', 'select', ['Existente', 'Projetado']], ['posicao', 'Posição', 'text'], ['rua', 'Rua', 'text'], ['obs', 'Observação', 'text']],
  },
};

// fibras = quantidade padrão ao criar/importar um cabo do tipo
// Completa splitter/portas de uma CTO que estão vazios.
// Tenta ler do texto (nome/descrição): "1x16", "1:8", "16 portas", "PARA 8 PORTAS".
// Sem informação, usa o splitter informado (ou o padrão 1x8). Portas = saídas do splitter.
// Retorna true se alterou algo.
function completarCTO(props, texto = '', splitterPadrao = TIPOS.ctos.padrao.splitter) {
  const validos = TIPOS.ctos.campos.find(c => c[0] === 'splitter')[3];
  const m = String(texto).match(/(?:^|[^\d/])1\s*[x:]\s*(\d{1,2})(?!\d)/i) || String(texto).match(/(\d{1,2})\s*portas/i);
  const lido = m && validos.includes('1x' + +m[1]) ? '1x' + +m[1] : null;
  let mudou = false;
  if (!props.splitter) { props.splitter = lido || splitterPadrao; mudou = true; }
  if (!+props.portas) { props.portas = +String(props.splitter).split('x')[1] || 8; mudou = true; }
  if (!props.nivel) { props.nivel = TIPOS.ctos.padrao.nivel; mudou = true; }
  return mudou;
}

// Polígonos de uma área: o perímetro desenhado ou, se não houver, os núcleos automáticos
const aneisDaArea = a => (a.poligono.length >= 3 ? [a.poligono] : (a.nucleos || []).filter(r => r.length >= 3));

const CABOS = {
  backbone:     { label: 'Backbone',     cor: '#d50000', peso: 4, fibras: 48 },
  distribuicao: { label: 'Distribuição', cor: '#f9a825', peso: 3, fibras: 12 },
  pon:          { label: 'PON',          cor: '#1565c0', peso: 3, fibras: 12 },
  ramal:        { label: 'Ramal',        cor: '#2e7d32', peso: 2, fibras: 6 },
  drop:         { label: 'Drop',         cor: '#00bfa5', peso: 1.5, fibras: 1 },
  projetado:    { label: 'Projetado',    cor: '#ff0000', peso: 3, fibras: 12, tracejado: true },
};

// Importação de KMZ de outras ferramentas: cor da linha -> tipo de cabo.
// Vale a cor mais próxima (tolerância pequena). O nome do cabo tem prioridade:
// TRONCAL/TRONCO/BKP/BACKBONE -> Backbone, PON -> PON, RAMAL -> Ramal, DROP -> Drop.
// Cores fora da tabela ficam como Distribuição.
// Exceção: cor de SITUAÇÃO (vermelho = projetado) vale mais que o nome — um "RAMAL02" vermelho é Projetado.
const CORES_SITUACAO = ['projetado'];
const CORES_IMPORTACAO = {
  '#008040': 'ramal',        // verde
  '#008000': 'ramal',        // verde
  '#ffff00': 'distribuicao', // amarelo
  '#ff8000': 'distribuicao', // laranja
  '#0000ff': 'pon',          // azul
  '#000000': 'backbone',     // preto
  '#ff0000': 'projetado',    // vermelho
};

const FIBRAS = [1, 2, 4, 6, 12, 24, 36, 48, 72, 96, 144];

// Ordem em que as camadas aparecem na árvore e no KMZ
const CAMADAS = ['olts', 'dios', 'ceos', 'ctos', 'postes', 'cabos'];
const PONTOS = ['olts', 'dios', 'ceos', 'ctos', 'postes'];

// Tipos de via do OpenStreetMap usados na geração automática de postes
const VIAS_OSM = [
  ['primary', 'Primária', true], ['secondary', 'Secundária', true], ['tertiary', 'Terciária', true],
  ['residential', 'Residencial', true], ['unclassified', 'Não classificada', true],
  ['living_street', 'Rua compartilhada', true], ['service', 'Serviço/acesso', false], ['trunk', 'Rodovia (trunk)', false],
];
