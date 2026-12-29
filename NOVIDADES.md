# Novidades

O que muda em cada versão, em português simples. A página **Atualizações** do portal mostra a seção de cada
versão mais nova que a instalada. Cada versão começa com uma linha `## vAAAA.MM.DD — título` (ou `vAAAA.MM.DD-2`
para a segunda versão do mesmo dia). Itens que exigem algo do provedor começam com **Atenção:**.

## v2026.12.29-2 — API: ONUs pedindo autorização

- **Configurações > API:** duas consultas novas mostram as ONUs pedindo autorização: de uma OLT (`/olts/{olt}/pendentes`) ou de todas (`/pendentes`).
- Cada ONU vem com PON, serial ou MAC, modelo (quando a OLT informa) e onde já está registrada, se for caso de Mover. É só consulta: autorizar continua na tela Registrar ONU.
- Estas consultas leem a OLT na hora. O resultado vale por 5 minutos, para não sobrecarregar a OLT.
- OLT que não respondeu aparece como não lida, nunca como zero pendentes. A Cianet só é lida quando a consulta é da própria OLT.

## v2026.12.29 — Configuração da IA no portal

- **Configurações > IA:** o administrador cadastra no portal o endereço, o token e os modelos da IA do assistente. Não precisa mais editar o arquivo .env nem reiniciar.
- Serve qualquer serviço compatível com a API da OpenAI: FreeLLMAPI, Gemini, Groq, OpenAI. Dá para ter vários em ordem; se o primeiro falhar, o portal tenta o próximo.
- **Buscar modelos** mostra o que o servidor oferece, e **Testar** confere se ele responde antes de salvar.
- O token fica criptografado no servidor e não aparece de novo na tela.
- **Atenção:** quem já usa a IA pelo .env não precisa fazer nada. Ao salvar a primeira mudança nessa tela, os serviços do .env são copiados para o portal, e o .env deixa de valer para a IA.

## v2026.12.28 — API de consulta

- **Configurações > API:** outros sistemas (Zabbix, planilhas, atendimento) podem consultar os dados do portal. É só leitura: não altera nada na OLT nem nos aparelhos.
- **O que dá para consultar:** OLTs, quantidade de ONUs por PON, ONUs com filtros, ONU e sinal pelo código do cliente ou do contrato, e alertas abertos.
- **Tokens:** o administrador cria um para cada sistema e remove quando quiser. O token aparece uma vez só, ao criar.
- A tela tem botões para testar cada consulta e copiar o comando pronto. As respostas usam a última leitura das OLTs.
- **Atenção:** as respostas trazem nome e login dos clientes. Entregue o token só a quem pode ver esses dados.

## v2026.12.24 — Editor de Mapa KMZ: legenda e instruções

- Botão **? Legenda** no canto do mapa: mostra os símbolos, os tipos de cabo, o passo a passo de cada tarefa e as teclas de atalho.

## v2026.12.23-5 — Editor de Mapa KMZ: postes em um cabo só

- **Gerar postes neste cabo:** botão novo ao selecionar um cabo. Cria postes só nele, sem mudar o traçado nem mexer nos outros cabos.
- **Gerar postes ao longo dos cabos** agora deixa de fora os cabos escondidos e avisa quantos foram.
- O botão "Gerar postes na área ativa" passou a se chamar **Gerar postes nas ruas da área**, que é o que ele faz.

## v2026.12.23-4 — Mapa da Rede: cabos um a um

- **Aba Mapa:** cada cabo do KMZ aparece na lista com nome, cor e tamanho, e pode ser escondido sozinho. O botão ⌖ mostra onde ele passa.
- **OTDR:** quando há mais de um cabo no ponto clicado, o portal pergunta em qual deles o OTDR foi ligado.
- **Editor de Mapa KMZ:** os cabos também aparecem um a um; clique no nome para selecionar. Ao clicar onde passam vários cabos, o editor pergunta qual.
- Ao salvar no editor, o que estava escondido na aba Mapa continua escondido.
- Correção: as mensagens do portal ficavam atrás do mapa.

## v2026.12.23-3 — Editor de Mapa KMZ: aumentar um cabo

- **Continuar um cabo existente:** clique no cabo e depois na ponta verde (+), marque o caminho novo no mapa e conclua com duplo clique ou Enter.
  O trecho entra no mesmo cabo, e o editor mostra quantos metros foram acrescentados. Também pelos botões **Continuar do início** e **Continuar do fim**.
- Se o trecho terminar numa caixa, CTO, DIO ou OLT, ela é preenchida como origem ou destino do cabo.

## v2026.12.23-2 — Editor de Mapa KMZ: abrir o importado e mudar o traçado

- **Escolha do KMZ:** ao entrar na aba Editor de Mapa KMZ, o portal pergunta qual KMZ importado você quer editar. Antes abria um projeto vazio.
- **Traçado de cabos e áreas:** clique no cabo (ou escolha a área) e os pontos aparecem no mapa. Arraste para mover, arraste o ponto claro do meio para
  criar outro e use o botão direito para apagar. Ctrl+Z desfaz.
- **Pastas do KMZ:** quando tudo está dentro de uma pasta só, cada subpasta vira uma área. Antes ia tudo para a mesma área.
- **Atenção:** um KMZ desse tipo já salvo pelo editor na versão anterior continua com uma área só. Para separar as pastas, use **Voltar ao original**
  (apaga as edições feitas nele).

## v2026.12.23 — Editor de Mapa KMZ

- **Mapa da Rede, aba nova "Editor de Mapa KMZ"** (só administrador): abra uma camada importada pelo botão **Editar** e mude CTOs, caixas de emenda,
  postes, cabos e áreas direto no portal. Também dá para começar um projeto do zero, gerar postes pelas ruas, ligar cabos aos postes e exportar KMZ.
- **Salvar no mapa** atualiza a camada; **Salvar como nova** cria outra. O KMZ importado fica guardado: **Voltar ao original** desfaz as edições.
- O que ainda não foi salvo fica como rascunho no navegador. Se outra pessoa salvou a mesma camada antes, o portal avisa em vez de gravar por cima.
- Ao salvar, ícones e pastas passam para o padrão do editor. Pontos sem tipo identificado entram como Caixa de Emenda: confira antes de salvar.
- **Importar KMZ/KML:** corrigido o erro com arquivos acima de 1 MB; agora aceita até 30 MB.
- **Atenção:** camadas importadas antes desta versão podem abrir no editor com tipos errados. Nesse caso, importe o KMZ de novo.

## v2026.12.21-8 — Modelo da ONU na Cianet EPON

- **Lista de ONUs, OLT Cianet EPON:** o modelo da ONU aparece embaixo do MAC, e a busca também encontra por ele. Algumas ONUs informam só a versão (ex.: V2.8S) ou nada.
- O portal lê o modelo uma vez por ONU, com ela online, para não pesar na OLT; depois ele continua aparecendo mesmo com a ONU offline.

## v2026.12.21-7 — Restaurar ONUs na FiberHome

- **Restaurar ONUs na FiberHome (AN5516 RP700 e RP1200):** a cópia diária passa a guardar a posição, o serial, o tipo e a VLAN de cada ONU dessas OLTs. Se a OLT perder os cadastros, o portal avisa e recadastra em lotes, na mesma posição quando ela estiver livre, e confere cada ONU depois de gravar.
- A senha da ONU não fica na cópia: ela volta autorizada só pelo serial.
- ONUs com VLAN em modo especial (transparente, multicast ou QinQ) ou sem VLAN na cópia não voltam sozinhas: aparecem na lista com o motivo.
- Testado de verdade na RP700, com uma ONU; na RP1200 e em lotes com várias ONUs, só em simulação: confira o resultado na primeira vez.

## v2026.12.21-6 — Resync de ONU na FiberHome

- **Resync na FiberHome AN5516 (RP700 e RP1200):** botão na lista de ONUs, com a ONU online. A OLT reenvia a VLAN gravada e reinicia só aquela ONU,
  sem apagar nem alterar o cadastro; o cliente fica sem internet até ela voltar. No fim o portal confere se ela voltou e se a VLAN é a mesma.
  Testado de verdade na RP700; na RP1200, só em simulação: confira o resultado na primeira vez.
- **FiberHome RP700:** corrigido o aviso errado de que a OLT não confirmou o `save`, que aparecia às vezes ao autorizar, remover ou mover ONU e ao criar VLAN.

## v2026.12.21-5 — Mover ONU na FiberHome

- **Mover ONU na FiberHome AN5516 (RP700 e RP1200):** na página Registrar ONU, quando a ONU que está esperando já tem cadastro em outra porta,
  aparece o botão **Mover**. O portal confere o lugar novo, remove da porta antiga (só com a ONU offline) e autoriza na nova. Vale também entre OLTs,
  inclusive de outras marcas. Testado de verdade na RP700, dentro da mesma OLT; na RP1200 e entre OLTs, só em simulação: confira o resultado na primeira vez.
- **Gráfico de CPU:** a medida agora é feita antes da leitura das ONUs. Os comandos do próprio portal subiam a CPU por alguns segundos e o gráfico
  mostrava um valor alto demais.
- **Registrar ONU:** o botão "Atualizar" do topo da página voltou a funcionar.

## v2026.12.21-4 — Detalhes da OLT com foto e gráfico de CPU; Criar VLAN na FiberHome

- **Foto da OLT:** a aba Detalhes tem um lugar para a foto, de uma OLT só ou de todas do mesmo modelo.
- **Gráfico de CPU (e memória):** 6 horas, 24 horas ou 7 dias, medido a cada leitura da OLT. Começa a encher depois desta atualização.
  Conferido em FiberHome (RP700 e RP1200), ZTE C610 e V-SOL EPON. A Cianet EPON não informa; na Nokia o medidor precisa ser iniciado
  na própria OLT. Huawei, C-DATA, ZTE C220, V-SOL GPON e FiberHome AN6000 ainda não foram conferidas: sem leitura, a tela diz o motivo.
- **Criar VLAN na FiberHome AN5516 (RP700 e RP1200):** na aba VLANs. O portal mostra os comandos antes de enviar, confere no fim e não mexe
  na VLAN de gerência. A VLAN também precisa existir no equipamento ligado na uplink.
- **FiberHome RP1200:** o portal agora reconhece a confirmação do `save` (leva quase 1 minuto) e a aba VLANs mostra também VLAN sem tag na uplink.

## v2026.12.21-3 — FiberHome: VLANs da OLT

- **Aba VLANs:** a página da OLT FiberHome AN5516 (RP700 e RP1200) agora mostra as faixas de VLAN criadas, as uplinks por onde passam e
  cada VLAN em uso, com as PONs e quantas ONUs. Na RP1200 a leitura pode levar uns 20 segundos.
- A aba avisa quando uma VLAN usada por ONUs não passa por nenhuma uplink, e quais ONUs estão sem VLAN na porta LAN.
- **Registrar ONU (FiberHome):** corrigida uma falha em que o portal podia perder uma linha da lista da OLT e parar com erro.
  O portal também avisa quando a VLAN escolhida não passa por nenhuma uplink.

## v2026.12.21-2 — FiberHome: Registrar e Remover ONU

- **Registrar ONU:** a FiberHome AN5516 (RP700 e RP1200) entrou na página. O portal lista as ONUs esperando autorização, sugere a VLAN
  mais usada na PON e o tipo da ONU, e procura o cliente no SGP/Hubsoft pelo serial.
- **Remover:** o botão da lista de ONUs agora funciona na FiberHome. O portal confere antes se a posição ainda é daquela ONU.
- Nos dois casos os comandos aparecem antes de enviar, e no fim o portal confere o resultado na OLT.
- Na FiberHome não há **Mover**: remova a ONU de uma porta e autorize na outra. A OLT também não guarda o nome do cliente.
- **Atenção:** testado numa RP700 real. Na **RP1200** os comandos são outros e ainda não foram usados numa autorização de verdade:
  acompanhe a primeira. Se a OLT recusar um comando, o portal para e mostra o erro.
- **Atenção:** confira se o modelo (RP700 ou RP1200) está certo no cadastro da OLT.

## v2026.12.21 — FiberHome: RP700 e RP1200 separadas, placas, PONs e uplinks

- **Cadastro da OLT:** a FiberHome AN5516 agora tem dois modelos, **RP700** e **RP1200**, porque os comandos são diferentes.
- **Atenção:** quem já tem uma FiberHome AN5516 cadastrada fica como RP700. Se a sua for RP1200, troque o tipo no cadastro da OLT.
  O **Testar conexão** e a aba **Placas** avisam quando o modelo está trocado.
- **Página da OLT:** mostra as **placas**, as **portas PON** (estado, potência, temperatura e ONUs) e as **uplinks** (estado,
  velocidade, sinal e temperatura do módulo). As VLANs ainda não são lidas.
- **ONUs:** algumas ONUs apareciam com MAC no lugar do serial; agora mostram o serial.
- Se a leitura falhar e a porta SNMP cadastrada for a 162, o erro explica que o normal é a **161**.

## v2026.12.18-10 — Cianet: sinal das ONUs na lista

- **ONUs (Cianet EPON):** a lista agora mostra o **sinal que chega na ONU** (dBm), com as mesmas cores e filtros das outras marcas.
  ONU offline fica sem sinal.
- OLT com firmware antigo, que não informa o sinal, continua sem essa informação.
- A leitura da OLT pode demorar alguns segundos a mais.

## v2026.12.18-9 — Cianet: ONUs offline aparecem na lista

- **ONUs (Cianet EPON que autoriza por lista em cada PON):** as ONUs liberadas que estão offline agora aparecem na lista, com a
  porta PON. Antes só apareciam as conectadas, e a ONU sumia da lista quando desligava.
- O total de clientes dessas OLTs vai subir. Cadastros antigos podem ser apagados no botão **Remover**.
- O alerta de **PON sem nenhum cliente online** passa a valer também nessas OLTs.
- **Atenção:** precisa do usuário e da senha do Telnet no cadastro da OLT. Sem eles, continuam aparecendo só as conectadas.

## v2026.12.18-8 — Cianet: ONU já liberada não aparece mais pedindo autorização

- **Registrar ONU (Cianet EPON):** a ONU que já está liberada na mesma porta PON não aparece mais em **Recusadas pela OLT**.
  A OLT guarda a recusa antiga mesmo depois de liberar, e ao autorizar o portal respondia "já está autorizado".
- ONU liberada só em outra porta PON continua aparecendo, porque a OLT está mesmo recusando ela ali.

## v2026.12.18-7 — Nota da instalação na página do aparelho

- **Página do aparelho:** abaixo dos quadros de sinal aparece a nota **Instalação boa**, **aceitável** ou **Corrigir a
  instalação**, olhando o sinal que chega na ONU e o que chega na OLT (vale o pior dos dois). Passe o mouse para ver as
  metas daquela porta.
- A meta é de campo, mais rígida que o limite do equipamento: o sinal pode estar verde e a instalação ainda pedir correção.
- Nas OLTs ZTE C610 aparece também a **perda na fibra** em cada sentido (OLT → cliente e cliente → OLT).
- Nas OLTs que não informam o sinal recebido (ex.: V-SOL), a nota usa só o sinal da ONU.

## v2026.12.18-6 — Cor do sinal igual na lista de ONUs e no aparelho

- **Sinal óptico:** a lista de ONUs e a página do aparelho usam agora as mesmas faixas (antes a mesma leitura podia
  aparecer vermelha numa tela e laranja na outra).
- O sinal medido na OLT segue o módulo óptico da porta PON: com **C+ ou C++**, no limite de -29 a -32 dBm e ruim abaixo de
  -32; com **B+ ou desconhecido**, no limite de -25 a -28 e ruim abaixo de -28. O sinal medido na ONU continua com limite
  de -24 a -27.
- Na ZTE C610 o portal lê o módulo de cada porta uma vez por dia (só leitura) e mostra qual é na página do aparelho.
- **Atenção:** os contadores de sinal bom/no limite/ruim das OLTs ZTE e Nokia mudam com as faixas novas. Logo depois de
  atualizar, as ZTE usam a faixa do B+ até a primeira leitura da OLT.

## v2026.12.18-5 — Remover ONU: confere na OLT e atualiza a lista

- **ONUs:** depois de **Remover**, o portal lê a OLT de novo, confere que a ONU saiu e já a tira da lista (antes ela
  ficava na tela até a próxima leitura). Se a ONU continuar na OLT, o resultado aparece como "não concluído".
- Por causa da conferência, a remoção demora um pouco mais, principalmente na Nokia.

## v2026.12.18-4 — Lista de ONUs: botão Remover sempre visível

- **ONUs:** a coluna "Descrição" agora se ajusta à largura da tela. Nome ou endereço comprido termina em "…" (passe o
  mouse para ver inteiro), e os botões **Resync** e **Remover** não ficam mais cortados.

## v2026.12.18-3 — Lista de ONUs mais estreita

- **ONUs:** a coluna "Autorizada" mostra só a data (o detalhe aparece ao passar o mouse). Assim o botão **Remover**
  não fica mais cortado na tela.

## v2026.12.18-2 — Remover ONU da OLT

- **ONUs:** botão **Remover** em cada ONU, que tira a autorização dela da OLT (com service-ports/VLAN). O portal mostra
  os comandos antes, confere na OLT que a posição ainda é da mesma ONU e guarda a configuração apagada no servidor.
  Funciona em Huawei, V-SOL EPON e GPON, ZTE C610 e Nokia (online ou offline) e em Cianet e C-DATA EPON (só offline).
  ZTE C220 e FiberHome ainda não.
- Só o perfil **Administrador** pode remover ONU (o Suporte não vê o botão).

## v2026.12.18 — Aviso sonoro dos alertas

- **Alertas:** quando chega um alerta novo, o portal toca um aviso sonoro e mostra o alerta na tela, em qualquer
  página (confere a cada 30 segundos). Alerta antigo não toca de novo.
- Para silenciar, clique no sino 🔔 no alto da tela (fica 🔕) ou use o quadro **Som** na página Alertas, que tem
  também "Testar som". A escolha vale para cada navegador.
- O navegador só libera o som depois de um clique na página.

## v2026.12.15-3 — OLT que para de responder por alguns segundos

- **Menos falhas falsas na leitura das OLTs:** se uma OLT que vinha respondendo ficar sem responder, o portal lê as outras
  e tenta essa de novo depois de 40 segundos. Só registra falha (e conta para o alerta) se as duas tentativas falharem.
- Vale para todas as marcas. Nesse caso, a leitura (inclusive o **Ler ONUs agora**) demora cerca de 40 segundos a mais.

## v2026.12.15-2 — Backup guardado no portal (baixar, enviar e restaurar)

- Página **Backups**: nova parte **Guardados no portal**, além do backup do ACS/FTP e sem depender dele. Cópia automática
  todo dia às 3h (ficam as 7 mais novas) e botão **Fazer backup agora**.
- **Baixar** (arquivo protegido por uma senha que você cria; sem ela ele não abre), **Enviar arquivo** e **Restaurar** os
  dados do portal ou a configuração do ACS. Antes de restaurar, o portal guarda uma cópia do estado atual. Só administradores.
- Não entram: a lista de aparelhos do ACS, os arquivos de firmware (só no backup do ACS/FTP) e o `.env` do portal.
- **Atenção:** as cópias ficam no próprio servidor. Baixe uma de vez em quando e guarde fora dele.

## v2026.12.15 — Cliente das ONUs na C-DATA e na Cianet EPON

- **Nome do cliente nas ONUs** (e **importação de clientes no Mapa da Rede**) agora funciona na **C-DATA EPON** e na
  **Cianet EPON**: o portal procura no SGP/Hubsoft pelo **MAC do roteador**. Na C-DATA ele lê esse MAC na OLT; nas duas,
  se não achar, calcula a partir do MAC da ONU (roteador embutido). Só leitura na OLT e no SGP.
- A primeira busca leva alguns minutos; espere terminar antes de importar no Mapa. Cliente sem localização no
  SGP/Hubsoft não aparece no Mapa.
- **Atenção (SGP):** precisa de `SGP_APP` e `SGP_TOKEN` no `.env` do portal. O instalador não gravava esses dois no portal
  (corrigido para instalações novas): confira em **Conferir instalação**, item "Nome do cliente nas ONUs".

## v2026.12.14-7 — Registrar ONU na Cianet EPON (lista branca)

- **Registrar ONU** na **Cianet EPON com lista branca de MAC** (firmware 2.4.06): mostra as ONUs **recusadas pela OLT**
  (clique para preencher), autoriza na PON escolhida (`auth whitelist add`) e grava (`system save`), conferindo a lista
  depois. **Remover** na lista de ONUs (só offline) guarda antes o comando para cadastrar de novo. A Cianet que
  autoriza por faixas de MAC (SNMP) continua como antes.

## v2026.12.14-6 — Restaurar ONUs na Cianet EPON (lista branca)

- **Restaurar ONUs** agora funciona na **Cianet EPON** que autoriza por **lista branca de MAC por PON** (firmware
  2.4.06, "show auth whitelist"): cópia diária dos MACs de cada PON e, se a lista for apagada, o portal mostra o
  comando de cada ONU recusada (`auth whitelist add`) e grava com `system save`. Nada é enviado sem confirmação.
- **Atenção:** precisa do usuário e da senha do Telnet no cadastro da OLT. Depois de instalar, use **Copiar agora**.

## v2026.12.14-5 — Restaurar ONUs na C-DATA EPON

- **Restaurar ONUs** agora funciona na **C-DATA EPON (firmware V1.4)**: cópia diária das ONUs (cadastro pelo MAC, VLAN
  e nome, por PON) e, se a OLT perder os cadastros, o portal mostra os comandos para recadastrar cada ONU com o mesmo
  número e a mesma VLAN. Nada é enviado sem confirmação. Depois de instalar, use **Copiar agora** para ter a primeira cópia.

## v2026.12.14-4 — C-DATA EPON completa

- **OLT C-DATA EPON (firmware V1.4):** agora lida pelo **SNMP** (mais rápido; o Telnet fica de reserva), com o
  **sinal (RX) de cada ONU**, a **distância** e o **motivo das quedas** (falta de energia ou fibra, com o horário certo
  mesmo com o relógio da OLT errado). Conferido numa OLT real (FD1204, 143 ONUs).
- Página da OLT: **Placas**, **Portas PON** (estado, TX e temperatura), **Uplink** (estado, velocidade, VLANs e
  descrição) e **VLANs**.
- **Registrar ONU** na C-DATA pelo MAC: escolha a PON (VLAN opcional; padrão sem VLAN). As ONUs que a OLT encontrou
  esperando autorização aparecem para clicar. Na lista de ONUs, botão **Remover** nas offline (a configuração apagada
  fica guardada no servidor). Antes de enviar, o portal mostra os comandos.
- **Atenção:** para ler pelo SNMP, cadastre a community de leitura da OLT; sem ela o portal lê pelo Telnet.

## v2026.12.14-3 — OLT C-DATA EPON

- **OLTs:** novo tipo **C-DATA EPON (firmware V1.4)**, para as C-DATA EPON que não são lidas pelo tipo Cianet.
  O portal lê pelo Telnet a lista de ONUs de cada PON (MAC e online/offline), a temperatura e o tempo ligada.
  Conferido numa OLT real (4 PON, 143 ONUs). Essa OLT não informa o sinal (RX) nem o motivo da queda nessas telas.
- **Atenção:** quem tem OLT C-DATA cadastrada como "Cianet EPON" com "erro na leitura": edite a OLT, troque o tipo
  para **C-DATA EPON (firmware V1.4)** e preencha o usuário e a senha do Telnet.
- Telnet: reconhece a paginação "--More ( Press 'Q' to quit )--".

## v2026.12.14-2 — Configurações e usuários Administrador/Suporte

- **Menu Configurações:** reúne **Usuários**, **Personalização** e **Conferir instalação**.
- **Usuários:** o administrador cria, altera e remove usuários pelo portal, com dois perfis:
  - **Administrador:** pode tudo.
  - **Suporte:** vê tudo; pode autorizar, mover e fazer resync de ONU, reiniciar e reprovisionar aparelhos e trocar
    Wi-Fi, canal e PPPoE do roteador; não pode remover nada nem mudar configurações.
- Todos podem trocar a própria senha em Configurações › Usuários › Minha senha.
- Os usuários que já existiam continuam como Administrador.

## v2026.12.14 — Gráfico "Clientes nas OLTs" sem quedas falsas

- **Dashboard:** o gráfico "Clientes nas OLTs" não mostra mais uma queda falsa quando a leitura de uma OLT falha uma
  vez. O gráfico usa os números da última leitura boa da OLT por até 90 min.
- **OLT:** o quadro "Última leitura" mostra quantas leituras falharam nas últimas 24 h (passe o mouse para ver os
  horários). Cada falha também vai para o log do portal (`coleta OLT <nome>: <erro>`).

## v2026.12.11-8 — Mapa da Rede: correção da importação de clientes

- **Mapa da Rede:** corrigido "Importando … undefined" com os botões travados quando a página do mapa estava aberta
  durante a atualização. Se ainda aparecer, aperte F5 para carregar a tela nova.

## v2026.12.11-7 — Mapa da Rede: escolher as OLTs na camada Clientes

- **Mapa da Rede:** em Camadas › Clientes › OLTs, marque as OLTs que quer no mapa. A OLT marcada pela primeira vez é
  importada (várias marcadas esperam na fila, uma por vez); depois, marcar/desmarcar só mostra/esconde, e o ↻ importa
  de novo. A camada agora se chama só "Clientes".

## v2026.12.11-6 — Mapa da Rede: clientes por OLT

- **Mapa da Rede:** os clientes agora vêm de todas as ONUs das OLTs (não só das ligadas a aparelhos do ACS). Em
  "Clientes no mapa", importe uma OLT por vez; o portal procura cada ONU no SGP/Hubsoft pelo contrato, login, serial
  ou MAC. Na lista de camadas dá para ligar/desligar cada OLT.
- **Atenção:** a importação antiga (pelos aparelhos do ACS) continua no mapa como "Aparelhos do ACS (antiga)". Depois
  de importar as OLTs, use "Tirar do mapa" nela.

## v2026.12.11-5 — Mapa da Rede: medições de OTDR

- **Mapa da Rede:** nova seção "Medições OTDR". Importe o arquivo `.sor` do OTDR e clique no cabo (linha do KMZ) onde
  ele foi ligado: o mapa marca o início, as emendas (laranja quando a perda passa de 0,5 dB) e o **fim da fibra**
  (rompimento) ao longo do cabo. A distância desconta a sobra técnica (padrão 8%, ajustável em cada medição); se os
  pontos forem para o lado errado, use "Inverter".

## v2026.12.11-4 — Mapa da Rede: ícones do KMZ

- **Mapa da Rede:** os pontos agora aparecem com os ícones do KMZ (CTO, CEO, OLT...), tanto os que vêm dentro do arquivo
  quanto os da internet (Google). Pontos sem ícone ficam como círculo com a cor do KMZ.
- **Atenção:** KMZ importado antes desta versão não guardou os ícones de dentro do arquivo. Para eles aparecerem, apague a
  camada e importe o KMZ de novo.

## v2026.12.11-3 — Mapa da Rede: pastas marcadas em cascata

- **Mapa da Rede:** desmarcar uma camada ou pasta desmarca todas as pastas de dentro, e marcar marca todas. Marcar uma
  pasta de dentro liga também as de cima. A caixa fica "meio marcada" quando alguma pasta de dentro está desligada.

## v2026.12.11-2 — Correção do fundo "Ruas" no Mapa da Rede

- **Mapa da Rede:** o fundo **Ruas (OpenStreetMap)** aparecia como "Access blocked". Agora carrega normalmente.

## v2026.12.11 — Mapa da Rede e alerta de OLT sem leitura

- **Mapa da Rede (menu novo):** mapa com fundo de ruas (OpenStreetMap) ou satélite e camadas para marcar e desmarcar,
  como no Google Earth.
  - **Importar KMZ/KML** do projeto da rede: cada arquivo vira uma camada e cada pasta do KMZ tem a sua caixa. Dá para
    aproximar, renomear e apagar a camada (o arquivo original não é afetado).
  - **Clientes:** o botão **Importar clientes** busca no SGP a localização dos clientes ligados a aparelhos do ACS (um por
    vez, leva alguns minutos). A cor do ponto mostra a ONU online, sem energia, com problema de fibra ou offline.
    Só aparecem os clientes com localização cadastrada no SGP. No Hubsoft a busca da localização ainda não foi testada.
- **Alertas → OLT sem leitura:** avisa quando o portal não consegue ler a OLT por Telnet nem por SNMP (OLT fora do ar,
  sem rota, senha ou community errada) depois de 2 leituras seguidas com erro (dá para mudar). Fecha sozinho quando a
  leitura volta. Vem ligado.

## v2026.12.08-7 — Configuração do ACS logo depois de reset de fábrica

- **ACS:** depois de um reset de fábrica, o aparelho já recebe na primeira conexão (BOOTSTRAP) o usuário/senha do
  "chamar agora", o intervalo de inform e o NTP. Antes ficavam os de fábrica até o próximo inform periódico, e o
  "chamar agora" podia falhar nesse meio-tempo. Novo preset `03_INFORM_BOOTSTRAP`, instalado sozinho com a versão.

## v2026.12.08-6 — Data de autorização da ONU

- **ONUs:** nova coluna **Autorizada** e a ordem **Autorizadas mais recentes**. Na página do aparelho, a linha
  **OLT / ONU** mostra quando a ONU foi autorizada.
  - Autorizada pelo portal (Autorizar, Mover ou MAC da Cianet): data e hora exatas e quem autorizou.
  - Autorizada direto na OLT ou pela própria OLT (auto-learn da V-SOL GPON): a primeira leitura da OLT que viu a ONU
    naquela posição. Outra ONU na mesma posição = data nova.
  - As OLTs não guardam essa data: as ONUs que já estavam nelas aparecem como "antes de" o dia da atualização.
  - Nada é escrito na OLT.

## v2026.12.08-5 — Conexão dos clientes na OLT e listas recolhidas

- **OLTs → Editar cadastro:** novo bloco **Conexão dos clientes** (PPPoE, IPoE ou as duas). Nos aparelhos de uma OLT
  marcada só como IPoE, o quadro **WAN PPPoE** não aparece (a não ser que já tenha uma WAN PPPoE pedida). Sem nenhuma
  marcada, tudo continua aparecendo como antes.
- **Página do aparelho:** a lista de **Quedas e reinícios** e a tabela de redes vizinhas da **Interferência Wi-Fi**
  começam recolhidas (clique em **Ver lista** / **Ver redes vizinhas**). O resumo e a sugestão de canal continuam à
  vista. Abrir ou fechar fica lembrado no navegador.

## v2026.12.08-4 — WAN PPPoE pelo ACS (TP-Link XX530v)

- **Novo quadro "WAN PPPoE"** na página dos roteadores ONU TP-Link XX530v: o ACS cria a WAN PPPoE de Internet e deixa a
  WAN de gerência (DHCP) só para o ACS. O roteador reinicia **uma vez** para aplicar.
  - Só roda no aparelho em que alguém clicar **Criar WAN PPPoE** (tag `WAN_PPPOE`). Aparelho sem a tag não muda nada.
  - Se a ONU já tem PPPoE configurado (vindo da OLT ou feito à mão), o ACS **não mexe** e só marca como pronto.
  - **Login e senha:** os guardados no quadro pelo técnico ou, se vazio, os do serviço no SGP/Hubsoft (pelo serial ou MAC).
    A senha nunca volta para o navegador nem vai para o log.
  - **VLAN:** a digitada no quadro, ou a do perfil da ONU na OLT V-SOL (importe em **OLTs → Perfis**), ou a do serviço no Hubsoft.
  - Depois de conectar, restaura o Wi-Fi guardado pelo portal (como na WAN de serviço IPoE).
  - Problemas ficam na tag `ERRO_WAN_PPPOE` com o motivo no quadro; **Tentar de novo** roda outra vez.
- **Atenção:** a atualização sobe uma configuração do GenieACS (`cwmp.maxCommitIterations` de 32 para 64; o valor antigo
  fica guardado na cópia da atualização). Sessões normais não mudam; só deixa de falhar a sessão que cria a WAN.
- Testado numa ONU XX530v em OLT V-SOL EPON com o login guardado no portal. VLAN por perfil de OLT GPON e login pelo
  SGP/Hubsoft só no simulador: **teste em uma ONU primeiro**; se a VLAN não for achada, a rotina para sem mexer no aparelho.

## v2026.12.08-3 — Personalização: nome e logo do provedor

- **Novo menu Personalização** (Configuração): nome do provedor e logo da empresa.
  - O nome aparece na barra lateral (no lugar de "Portal de gerência"), na aba do navegador e na tela de entrar.
  - O logo fica no lugar do ícone "G" (mesmo tamanho, fundo branco) e vira o ícone da aba. PNG, JPG ou WEBP até 512 KB;
    prefira o símbolo da marca (quadrado). O resto do visual do portal não muda.

## v2026.12.08-2 — Botão "Ler ONUs agora" da lista de OLTs

- **OLTs:** o botão **Ler ONUs agora** do topo da lista dava o erro "extra is undefined". Agora lê todas as OLTs; o
  mesmo botão na página de uma OLT lê só ela.

## v2026.12.08 — ONUs da V-SOL GPON com firmware V1.4.6R

- **OLT V-SOL GPON (V1600G1B) com firmware V1.4.6R:** o portal não mostrava as ONUs (0 online), porque esse firmware
  lista o estado das ONUs em outro formato. Agora os dois formatos são lidos; as ONUs aparecem na leitura seguinte da OLT.

## v2026.12.07-6 — Wi-Fi com Band Steering ligado (XX530v)

- **Restauração do Wi-Fi (após reset e na tag `WAN_SERVICO`):** com o **Band Steering** ligado o roteador usa um nome só
  para 2.4 e 5 GHz, e a rede ficava com o nome da 5 GHz nas duas. Agora, quando a cópia tem um nome por faixa
  (ex.: "rede" e "rede-5G"), o ACS desliga o Band Steering e grava os dois nomes.

## v2026.12.07-5 — Wi-Fi junto com a WAN de serviço

- **Tag `WAN_SERVICO`:** depois da WAN de serviço ligada (`WAN_SERVICO_OK`), o ACS configura também o Wi-Fi principal
  (nome e senha) com a cópia guardada no portal ou, se não houver, com a do sistema de gestão (SGP ou Hubsoft).
  - Só grava se o Wi-Fi estiver no padrão de fábrica (`TP-Link_XXXX`); Wi-Fi já personalizado fica como está.
  - Terminou: tag `WAN_SERVICO_WIFI`. Senha da cópia fraca para o firmware 3.2: tag `WIFI_SENHA_FRACA` (aviso no portal).
  - Sem cópia em lugar nenhum: tenta de novo a cada contato do aparelho (ex.: cliente ainda não cadastrado).

## v2026.12.07-4 — Correção na WAN de serviço pelo ACS (2)

- **Tag `WAN_SERVICO`:** a primeira rodada de cada sessão do aparelho achava que o portal não tinha a ONU (a resposta do
  portal ainda não tinha chegado). Agora o ACS espera a resposta antes de decidir.

## v2026.12.07-3 — Correção na WAN de serviço pelo ACS

- **Tag `WAN_SERVICO`:** a consulta da VLAN ao portal às vezes demorava e a resposta variava dentro da mesma sessão do
  aparelho, o que podia dar a falha `too_many_commits`. Agora o ACS manda o serial e o MAC junto e o portal responde na hora.

## v2026.12.07-2 — WAN de serviço IPoE com VLAN pelo ACS (XX530v)

- **Nova tag `WAN_SERVICO`:** colocada no aparelho (XX530v), faz o ACS criar a WAN de Internet IPoE (DHCP) na VLAN de
  serviço da PON onde a ONU está: **VLAN = 400 + número da PON** (PON 1 → 401, PON 2 → 402...). A WAN de gerência
  continua só para o ACS (vira tipo TR069) e o roteador reinicia uma vez para montar a WAN nova.
  - Terminou bem: tag `WAN_SERVICO_OK`. Não subiu depois do reinício: tag `ERRO_WAN_SERVICO` (não tenta de novo sozinho).
  - Aparelho que já tem WAN de Internet com VLAN não é alterado (só ganha `WAN_SERVICO_OK`).
  - A ONU precisa aparecer na leitura da OLT no portal (menu ONUs); sem isso o ACS espera e tenta no próximo contato.
  - Base diferente de 400: `WAN_VLAN_BASE=` no `.env` do portal. Em OLT Huawei a PON 0 vira 401.
- Nada muda em aparelho sem a tag.

## v2026.12.07 — Falha preset_loop, chamar agora após reset e senha de Wi-Fi no firmware novo do XX530v

- **Falha `preset_loop` (canais default, inform e reboot):** acontecia em aparelho ainda não provisionado (ex.: sem contrato
  no sistema de gestão), porque três provisions gravavam usuário e senha diferentes do "chamar agora" (Connection Request)
  na mesma sessão. Agora só a provision `inform` grava (ID do aparelho e senha própria).
- **"Chamar agora" depois de um reset de fábrica:** o aparelho volta com usuário e senha de fábrica e o ACS ficava até um
  dia sem conseguir chamá-lo. Agora a `inform` regrava no primeiro contato depois do reset.
- **Senha de Wi-Fi no firmware novo do XX530v (3.2.x, ex.: Build 260506):** esse firmware só aceita senha com **letra
  maiúscula, letra minúscula e número**.
  - Restauração após reset: se a senha guardada não seguir essa regra, o ACS não grava o Wi-Fi (antes ficava falhando a
    cada contato) e marca a tag `WIFI_SENHA_FRACA`. A página do aparelho mostra o aviso: combine uma senha nova com o
    cliente e grave em **Alterar Wi-Fi** (o aviso sai sozinho).
  - **Alterar Wi-Fi:** nesses aparelhos o portal avisa a regra e recusa senha fraca antes de mandar ao roteador.
  - O firmware 3.1.x continua como antes.

## v2026.12.05-3 — Menu Alertas
- **Novo menu Alertas**, com os ativos também no topo do **Dashboard** (botão **Ver ONUs** abre a lista filtrada na OLT/PON):
  - **PON sem clientes:** uma PON que tinha cliente online ficou com 0 online (possível rompimento ou falta de energia).
  - **Falta de energia na região:** 5 ou mais ONUs da mesma OLT caíram por falta de energia (dying gasp) de uma leitura para a outra.
- Cada alerta tem chave liga/desliga e limite ajustável. Os alertas aparecem na leitura seguinte da OLT (5 a 20 min).

## v2026.12.05-2 — Importar ONUs pelo filtro OLT
- **ONUs:** o botão de importar usa o filtro **OLT** da própria página (sem a segunda caixa de escolha). Com uma OLT escolhida: **Importar desta OLT**; com Todas: **Importar de todas as OLTs**.

## v2026.12.05 — Importar ONUs das OLTs escolhidas
- **ONUs:** o botão **Importar das OLTs** agora lê só as OLTs marcadas na caixa **OLTs ▾** (com busca e Selecionar todas), igual ao Registrar ONU. A escolha fica guardada no navegador.
- Se já houver uma leitura em andamento, o portal avisa em vez de não fazer nada.

## v2026.12.04-5 — Atualizações em ordem
- **Atualizações:** as versões agora são instaladas em ordem, da mais antiga para a mais nova. Só a próxima fica liberada.
- Se uma versão falhar ao instalar, a seguinte é liberada, para o servidor não ficar preso.
- A atualização automática também segue a ordem (até 5 versões por noite).

## v2026.12.04-4 — Mover ONU entre OLTs GPON e EPON
- **Mover** agora funciona entre OLT GPON (ZTE, Nokia, Huawei, V-SOL GPON) e V-SOL EPON: o portal reconhece a ONU pelo final do serial, igual ao do MAC. Antes aparecia só Autorizar e o cadastro antigo ficava na outra OLT.
- A tela mostra os dois números para conferir o cliente. O cadastro antigo só é apagado se a ONU estiver offline nele.
- Se o cadastro antigo já tiver sido apagado na outra OLT, o portal só autoriza a ONU (antes dava erro).

## v2026.12.04-3 — Autorizar e Resync na V-SOL EPON
- **Registrar ONU (V-SOL EPON):** já dá para autorizar a primeira ONU de uma OLT vazia; o portal usa o modelo das outras OLTs V-SOL.
- A ONU que some por alguns segundos da lista de não autorizadas não causa mais erro: o portal espera e tenta de novo.
- Se a ONU ficar presa depois de autorizar, o portal solta e autoriza de novo sozinho (também no Resync e no Restaurar ONUs).
- Autorizar e Resync que demoram mais de 1 minuto não mostram mais erro de tempo na tela.

## v2026.12.04-2 — Registrar e Restaurar ONUs no menu ONUs

- **Registrar ONU** e **Restaurar ONUs** agora são abas dentro do menu **ONUs**.

## v2026.12.04 — Restaurar ONUs em massa

- **Novo menu Restaurar ONUs:** todo dia, às 01:30, o portal copia a configuração das ONUs de cada OLT, separada por PON. A cópia só lê a OLT.
- Se a OLT perder os cadastros e 5 ou mais ONUs já conhecidas pedirem autorização de novo, o portal avisa no Dashboard e em Registrar ONU.
- A restauração é feita de 10 em 10 ou de 20 em 20, com pausa entre os lotes e botão Parar. Nada é enviado à OLT sem a sua confirmação.
- Funciona na Huawei, V-SOL (EPON e GPON), ZTE C610 e Nokia.
- **Atenção:** usuário e senha gravados na OLT (PPPoE, ACS) não ficam na cópia. Essas ONUs voltam cadastradas, mas esse dado precisa ser refeito.

## v2026.12.03-5 — Nome do cliente na página ONUs

- A página **ONUs** agora mostra o nome do cliente de cada ONU, com o link da ficha dele. O portal procura no SGP ou no Hubsoft, em
  segundo plano; a primeira busca pode levar cerca de 20 minutos. Nada é gravado nas OLTs.
- ONU que já tem um nome escrito na OLT continua com ele. Na ZTE C610, na Nokia e na V-SOL EPON, a descrição da OLT também aparece agora.
- A busca da página encontra a ONU pelo nome, pelo login ou pelo código do cliente.
- **Importar das OLTs agora** também procura de novo os clientes que não foram achados.
- **Atualizações:** reinstalar a mesma versão não muda mais a versão para onde o botão de voltar leva.
- **Atenção (SGP):** precisa de `SGP_APP` e `SGP_TOKEN` no `.env` do portal (os mesmos do Registrar ONU).

## v2026.12.03-4 — Nome do cliente no Registrar ONU (SGP e Hubsoft)

- Ao abrir **Autorizar** ou **Completar**, o portal procura o cliente da ONU no SGP ou no Hubsoft (pelo login PPPoE, pelo MAC ou
  pelo serial) e já preenche a descrição. Confira o nome antes de continuar; se não achar, é só digitar.
- **Atenção (SGP):** para ligar, acrescente `SGP_APP` e `SGP_TOKEN` no `.env` do portal (os mesmos do `/opt/genieacs/sgp.env` do
  ACS) e reinicie com `systemctl restart globaltech-portal`. No Hubsoft, usa os dados que o portal já tem.

## v2026.12.03-3 — Registrar ONU na V-SOL V1600G1B (GPON)

- **Registrar ONU** e **Resync** agora funcionam na V-SOL GPON. A VLAN vem dos perfis de linha e de serviço.
  - **Completar:** a OLT pode autorizar a ONU nova sozinha; as que ficaram sem nome aparecem na lista para receber o nome.
  - **Autorizar** e **Mover:** iguais às outras OLTs. O Mover só apaga o cadastro antigo com a ONU offline.
  - **Resync:** não apaga a ONU; reaplica os perfis dela e reinicia (o cliente fica sem conexão por cerca de 1 minuto).
- Antes de enviar, o portal mostra os comandos e confere na OLT se o número ainda é daquela ONU.
- Completar e Resync foram testados numa OLT real; no primeiro Autorizar ou Mover, acompanhe o resultado na tela.

## v2026.12.03-2 — Instalação nova: erro na página Atualizações

- Em instalações novas, os botões da página **Atualizações** davam o erro "read-only file system". O instalador agora
  reinicia o portal no final e o erro não aparece mais.
- **Atenção:** se o seu portal mostra esse erro, rode uma vez no servidor do portal: `systemctl restart globaltech-portal`.

## v2026.12.03 — OLT V-SOL V1600G1B (GPON)

- Novo tipo no cadastro de OLTs: **V-SOL V1600G1B (GPON)**. O portal lê pelo Telnet as ONUs (situação, causa da queda,
  nome, serial e sinal), as portas PON, as uplinks, as VLANs e os perfis. Registrar ONU e Criar VLAN ainda não são feitos
  neste modelo.
- **Atenção:** se a OLT já estava cadastrada como V-SOL 1600D, edite o cadastro e troque o tipo.

## v2026.12.02-14 — Cianet junto com as outras OLTs no Registrar ONU

- O botão separado "Autorizar pelo MAC (Cianet)" saiu. A OLT Cianet agora aparece em **Escolher OLTs** junto com as
  demais; o cartão dela tem o campo do **MAC** e o botão **Autorizar** (a Cianet não mostra ONUs esperando).

## v2026.12.02-13 — Cianet: autorizar e remover ONU pelo MAC

- **Cianet EPON:** a página **Registrar ONU** ganhou o botão **Autorizar pelo MAC (Cianet)**. A Cianet não mostra ONUs
  esperando autorização, então o MAC é digitado (está na etiqueta da ONU). O portal mostra o que vai fazer, grava na lista
  de autorização da OLT por SNMP e confere se o MAC entrou.
- Na lista de ONUs, as da Cianet **fora do ar** ganharam o botão **Remover** (tira o MAC da lista de autorização; uma
  cópia fica guardada no servidor).
- **Atenção:** para usar, preencha em Configuração → OLTs o campo novo **SNMP community de gravação** da OLT Cianet.
  Sem ele o portal não grava nada.

## v2026.12.02-12 — Nokia: "Reenviar configuração"

- Na lista de ONUs, as ONTs da **Nokia ISAM** ganharam o botão **Reenviar**. O portal compara a ONT com outra parecida da
  mesma OLT (mesmo tipo e mesmas placas) e manda **só o que falta** nela: placa, QoS, porta/VLAN ou TR-069.
  A ONT **não é apagada** e o que ela já tem não é mudado: o cliente não cai. Se não faltar nada, o portal avisa
  "Nada a reenviar" e não manda comando nenhum.
- Os comandos aparecem antes para conferir, como no Autorizar. Se a ONT estiver sem VLAN, o portal sugere a mais usada
  na PON e avisa para conferir.
- O Resync que apaga e cadastra de novo continua fora do portal na Nokia (algumas ONTs só voltam reiniciando na tomada).

## v2026.12.02-11 — Aba Placas na ZTE e na Nokia

- Na página da OLT, a aba **Placas** agora também lê as **ZTE C610** e a **Nokia ISAM**: cada slot com a placa, a função
  (controladora, PON, fonte, ventilação, alarmes), o número de portas e o estado. Na Nokia mostra também qual
  controladora é a principal e qual é a reserva, e a versão de software ativa.
  Só leitura: reiniciar placa pelo portal continua só na Huawei.
- Nas ZTE C610 o slot 2 costuma aparecer como **Offline**: a OLT tem uma controladora configurada ali, mas sem a placa
  instalada (é o que a própria OLT informa).

## v2026.12.02-10 — Abas VLANs e Uplinks na ZTE, Nokia e Cianet

- Na página da OLT, a aba **VLANs** agora também lê as **ZTE C610**, a **Nokia ISAM** e a **Cianet EPON**: cada VLAN
  com o nome, as uplinks por onde ela passa e quantas ONUs a usam (na Cianet só as portas, ela não informa ONUs).
  Só leitura: criar VLAN pelo portal continua só na Huawei e na V-SOL.
- A aba **Uplinks** da ZTE e da Nokia mostra cada porta com descrição, se está ligada, se tem link, velocidade, modo
  (Trunk/Hybrid) e as VLANs dela.
- **Mover** na Nokia: a cópia guardada da ONT removida agora inclui também a QoS dela.

## v2026.12.02-9 — Registrar ONU na Nokia ISAM

- **Registrar ONU** agora funciona também na **Nokia ISAM** (7360/7362): a OLT Nokia pode ser marcada na escolha de
  OLTs e as ONTs não autorizadas dela aparecem na lista, com **Autorizar** e **Mover**.
  - **Autorizar** copia a configuração mais comum das ONTs da OLT (normalmente bridge) para o menor ID livre da PON, com a
    VLAN e a descrição escolhidas, na ordem que a Nokia exige (fila de QoS antes da VLAN) e grava com `admin save`.
  - **Mover** apaga a ONT da OLT antiga (só se estiver offline na hora) e autoriza na nova.
  - Depois de autorizada, a ONT reinicia e leva de 2 a 3 minutos para voltar.
  - O Resync ainda não é feito pelo portal na Nokia.
- Testado numa OLT Nokia real (remover e recadastrar uma ONT: voltou com a mesma configuração e o mesmo sinal).

## v2026.12.02-8 — Perfis da Nokia ISAM

- A aba **Perfis** da OLT agora também importa os perfis da **Nokia 7362 ISAM**: banda de subida (bandwidth), shaper de
  descida, sessão, policers, ingress QoS, filas, outros perfis de QoS e os perfis de TR-069 (endereço do ACS, autenticação e
  o perfil usado nas ONTs), com quantas ONTs usam cada um. O usuário e a senha do ACS ficam mascarados. Na Nokia a
  importação leva cerca de 1 a 2 minutos.
- Correção no texto das novidades: as notas das versões 2026.12.02-5 e 2026.12.02-7 não apareciam na página Atualizações.

## v2026.12.02-7 — Registrar ONU: escolher quais OLTs consultar

- Em **Registrar ONU**, o botão **OLTs** abre uma lista com busca, **Selecionar todas** e uma caixa por OLT: o portal lê
  só as OLTs marcadas, em vez de todas de uma vez. A escolha fica guardada no navegador.
  - **Atualizar** (no alto) lê de novo as OLTs marcadas; cada OLT também tem o seu **Atualizar**, que relê só ela.
  - Cada OLT aparece assim que a leitura dela termina, sem esperar as outras.
  - Na primeira vez nenhuma OLT é lida: escolha antes quais consultar.

## v2026.12.02-6 — Perfis das OLTs: importar e usar no Autorizar/Mover

- Nova aba **Perfis** na página da OLT (Huawei, V-SOL e ZTE C610): o botão **Importar perfis da OLT** lê os perfis na OLT
  (só leitura) e guarda no portal, com resumo e o texto de cada um. Huawei: perfis de linha, de serviço e DBA; V-SOL: perfis
  de serviço; ZTE: perfis de banda (T-CONT), tipos de ONU e perfis de VLAN. Usuários e senhas que aparecem nos perfis ficam
  mascarados. Importe de novo depois de criar ou mudar perfis na OLT.
- **Autorizar/Mover:** na V-SOL dá para escolher o perfil de serviço importado e na ZTE o perfil de banda; sem escolher, a ONU
  nova continua com a configuração da ONU modelo, como antes. Na Huawei, os perfis de linha e de serviço aparecem com o resumo.

## v2026.12.02-5 — Registrar ONU na V-SOL e na ZTE; correção do Resync da ZTE

- **Registrar ONU** agora também nas OLTs **V-SOL (EPON)** e **ZTE C610**: a lista mostra as ONUs pendentes (V-SOL pelo
  MAC, ZTE pelo serial) com os botões **Autorizar** e **Mover**.
  - Não há perfis para escolher: o portal copia a configuração mais comum das ONUs já registradas na OLT (de preferência
    na mesma PON) e troca o MAC/serial, a descrição e a VLAN escolhida. A ONU recebe o menor ID livre da PON.
  - Na V-SOL o portal espera a ONU registrar, envia a configuração dela, confere se ficou gravada e só então salva.
  - Testado numa ZTE C610 real (ONU autorizada de volta com tráfego). Na V-SOL as etapas foram testadas na OLT real.
- ONU apagada da OLT pouco antes (a lista de ONUs ainda não foi atualizada) agora pode ser autorizada de novo: o botão
  Mover vira Autorizar sozinho.
- **Correção no Resync da ZTE C610:** a OLT mostra o nome e a descrição das ONUs como `********`, e o Resync da versão
  anterior regravava esses asteriscos no lugar do nome. Agora o nome oculto não é reenviado e o portal avisa antes que
  a ONU volta sem nome.

## v2026.12.02-4 — Registrar ONU e Resync (Huawei, V-SOL e ZTE)

- Novo menu **Registrar ONU** (abaixo de ONUs): mostra, por OLT, as ONUs que pediram autorização e ainda não foram
  autorizadas. Por enquanto só nas OLTs **Huawei** (MA5800 / MA5608T).
  - **Autorizar:** escolha a VLAN (só as que existem na OLT), o perfil de serviço e o de linha e a descrição. O perfil de
    serviço vem do modelo da ONU e a VLAN sugerida é a mais usada naquela PON. O resto da configuração é copiado do jeito
    mais comum entre as ONUs já registradas com o mesmo perfil.
  - **Mover:** aparece no lugar de Autorizar quando o mesmo serial já está registrado em outra OLT ou porta. O portal
    confere se a ONU está **offline** na OLT antiga, remove ela de lá e autoriza na atual. Se estiver online, não mexe.
- Na lista de **ONUs**, o botão **Resync** apaga a ONU da OLT e cadastra de novo com a mesma configuração (o cliente fica
  sem conexão por alguns segundos, até ~1 min e meio na V-SOL). Funciona nas OLTs **Huawei**, **V-SOL (EPON)** e
  **ZTE C610**. Na V-SOL o portal espera a ONU registrar de novo, confere se a configuração ficou gravada e só então salva.
- Antes de qualquer ação o portal mostra **os comandos exatos** que vai enviar e pede confirmação. Na hora de executar ele
  lê a OLT de novo, guarda uma cópia da configuração antiga (`data/onu-backups.json`), para no primeiro erro e no fim
  grava a configuração da OLT. Fica registrado no log com o usuário.
- ONU com usuário e senha gravados pela própria OLT (PPPoE, ACS/TR-069) não pode ter Resync pelo portal: a OLT mostra a
  senha cifrada e ela seria regravada errada.

## v2026.12.02-3 — Menu ONUs: todas as ONUs das OLTs

- Novo menu **ONUs** (abaixo de OLTs): lista as ONUs registradas em todas as OLTs cadastradas, com **situação** (online,
  sem energia, sem fibra, offline), **descrição**, **SN/MAC**, **OLT e posição** (slot/porta:ONU) e **sinal** em dBm.
  - Filtros por OLT, porta PON, situação e sinal (bom, no limite, ruim), busca por nome, endereço, SN, MAC ou posição,
    ordem "pior sinal primeiro" e páginas de 100. ONU ligada a um aparelho do ACS ganha o botão **Ver** e o código do cliente.
  - Botão **Importar das OLTs agora** lê as OLTs na hora (elas também são lidas sozinhas a cada 5-20 min).
- **Huawei:** a descrição vem da OLT; quem cadastra pelo SmartOLT vê o **nome** do cliente e o **endereço** embaixo.
  Nas outras marcas aparece o cliente do aparelho do ACS ligado à ONU.
- O sinal passa a ser lido de **todas** as ONUs (antes só das ligadas ao ACS). Na Huawei, ZTE e FiberHome a leitura é em
  rodízio, alguns segundos por vez, para não sobrecarregar a OLT: numa OLT de 400 ONUs todas ficam com sinal em ~1h30 e
  cada valor mostra a hora em que foi lido. A leitura da OLT Huawei passa a levar uns 10 s a mais.
- ONUs de OLT com a consulta desligada ficam fora da lista (aparecem só escolhendo a OLT no filtro).

## v2026.12.02-2 — Criar VLAN nas OLTs V-SOL

- Nas OLTs **V-SOL**, a aba **VLANs** ganhou o botão **Criar VLAN**: informe o VLAN ID, a descrição e o tipo na interface
  (com tag ou sem tag) e marque as interfaces GE. O portal envia os comandos pelo Telnet, grava a configuração (`write`) e sai;
  no fim mostra cada comando com a resposta da OLT. Só grava se nenhum comando der erro. Fica registrado no log com o usuário.
- Correção: descrições de VLAN que caíam logo depois de uma quebra de página da V-SOL não apareciam na aba VLANs.

## v2026.12.02 — OLTs V-SOL: portas e VLANs pelo Telnet

- Nas OLTs **V-SOL**, as abas da OLT passam a ler tudo pelo Telnet, sem SNMP (o SNMP da V-SOL trava com leituras grandes):
  - **Uplink:** portas GE com descrição, estado, MTU, velocidade, modo (Hybrid/Trunk/Access), VLAN nativa e VLANs com e sem tag.
  - **Portas PON:** EPON0/1, EPON0/2… com a descrição da OLT e as ONUs online/total.
  - **VLANs:** lista com descrição e as portas de cada VLAN (criar VLAN continua só nas Huawei).
- Quando uma aba não acha portas, mostra o motivo em vez de uma mensagem genérica.

## v2026.12.01-3 — OLT apagada não deixa mais dados para trás

- Ao apagar uma OLT, o portal apaga também as ONUs, o histórico de quedas, a última leitura, a temperatura e os gráficos
  de sinal dela. As sobras de OLTs apagadas antes desta versão são limpas sozinhas na primeira leitura das OLTs.

## v2026.12.01-2 — Correção: ONUs da V-SOL na aba Portas PON

- Na OLT **V-SOL**, a aba **Portas PON** listava as ONUs (ex.: `EPON02ONU32`) como se fossem portas da OLT. Agora aparecem
  só as portas PON de verdade (`EPON0/1`, `EPON0/2`…).

## v2026.12.01 — OLTs: lista nova e página da OLT com abas

- **Lista de OLTs** reorganizada: situação da última leitura (bolinha), nome, IP, portas Telnet/SNMP, modelo, versão,
  ONUs online com barra, temperatura, tempo ligada e ações em ícones. Busca e filtros por situação e fabricante.
  Clique na OLT para abrir a página dela.
- **Página da OLT** com abas:
  - **Detalhes:** cadastro (senhas continuam escondidas), ONUs online, tempo ligada, temperatura e última leitura.
  - **Slots:** placas, função, portas, software, status e papel (principal/reserva), com botão **Reiniciar placa**
    (pede o número do slot para confirmar; avisa quando é a controladora).
  - **Portas PON:** filtro por slot, descrição, status, ONUs online/total, ocupação, offline por energia/fibra, TX e temperatura.
  - **Uplink:** descrição, velocidade, status, MTU, sinal TX/RX, temperatura, modo (Trunk/Access/Hybrid) e VLANs da porta.
  - **VLANs:** lista com uplinks e número de ONUs de cada VLAN, e **Criar VLAN** (com escolha das uplinks e gravação na OLT).
    O resultado mostra cada comando enviado e a resposta da OLT; tudo fica registrado no log com o usuário.
- Completo nas **Huawei** (MA5608T e MA5800), conferido numa MA5800-X17 real. Nas outras marcas, Portas PON e Uplink mostram
  o que o SNMP e a leitura das ONUs trazem; Slots e VLANs ainda não.

## v2026.11.27 — Opções de consulta por OLT

- No cadastro de cada OLT, novo bloco **Consulta**:
  - **Consulta ativa** (ligar/desligar): desligada, o portal não lê a OLT (útil em manutenção ou OLT fora da rede).
    Também há o botão **Ligar/Desligar** na lista de OLTs. OLT desligada sai do painel do Dashboard e da conferência.
  - **Coleta a cada** 5, 10 (padrão) ou 20 minutos.
  - **Ler o RX das ONUs pelo Telnet** (V-SOL e FiberHome AN5516): na V-SOL vem ligado, como sempre foi (é a única fonte de
    RX dela); na FiberHome vem desligado e, ligado, lê pela CLI (`show optic_module`) o RX das ONUs ligadas a aparelhos
    quando o SNMP não trouxer.
- OLTs já cadastradas continuam como estavam: ativas, a cada 10 minutos.

## v2026.11.26-5 — Sinal das ONUs EPON pelo ACS

- O medidor "ONU Rx" da página do aparelho passa a ler também o sinal das ONUs **EPON** padrão China Telecom (além das
  GPON). Para as ONUs da OLT Cianet, que não informa o sinal, o gráfico "Sinal e estado" usa esse valor lido pelo ACS.
- Vale para os aparelhos que informam ao ACS; o primeiro valor aparece em até 10 minutos depois da atualização.

## v2026.11.26-4 — OLT Cianet EPON (4 PON)

- **Novo tipo de OLT: Cianet EPON (4 PON)**, lido por SNMP (cadastre a community). Mostra as ONUs online e as offline
  (autorizadas na OLT que não estão conectadas). Essa OLT não informa por SNMP o sinal (RX) nem o motivo da queda.
- **Atenção:** se você já cadastrou a Cianet com outro tipo, edite a OLT na página OLTs, troque o tipo para
  "Cianet EPON (4 PON)" e clique em "Ler ONUs agora". MACs antigos que continuam autorizados na OLT aparecem como offline.

## v2026.11.26-3 — Correções: dica do gráfico de sinal e sessões Telnet

- Na página do aparelho, ao passar o mouse no gráfico "Sinal e estado" das OLTs que informam tráfego (ZTE, V-SOL), a dica
  mostrava também download e upload. Agora cada gráfico mostra só os seus valores: tráfego (download/upload) ou sinal (RX e
  estado).
- Leitura das OLTs por Telnet: quando a OLT demorava a mostrar o pedido de usuário ou senha, a conexão ficava aberta até a
  OLT derrubar, ocupando uma das poucas sessões Telnet dela. Agora o portal fecha a conexão em qualquer falha do login.

## v2026.11.26-2 — Correção: página Atualizações logo depois de atualizar

- Logo depois de uma atualização, a página podia continuar mostrando o botão "Atualizar para" a versão que acabou de ser
  instalada; clicando, aparecia "Versão inválida ou não disponível". Agora a versão instalada sai da lista na hora e a página
  confere de novo nos segundos seguintes.

## v2026.11.26 — Conferir instalação e atualização automática

- **Nova página Configuração → Conferir instalação** (como o "validate" do LibreNMS): mostra o que está certo e o que precisa
  de atenção no servidor — Node e sistema, disco, memória, relógio (NTP), GenieACS (API e serviços), atualizador, ACS
  separado, backup e coleta das OLTs —, cada item com a dica de como resolver. Só lê; não muda nada.
- **Atualização automática (opcional):** na página Atualizações, ligue "Atualizar sozinho" e escolha o horário (horário de
  Brasília). Todo dia, nesse horário, o servidor instala a versão nova se houver, com as mesmas conferências e volta
  automática. Vem **desligada**; uma versão que falhar não é tentada de novo sozinha.
- **Aviso de versão nova:** bolinha no menu Atualizações e faixa no Dashboard quando houver versão publicada.

## v2026.11.25-8 — Sinal na OLT e distância na página do aparelho

- O quadro de sinal da página do aparelho mostra agora **ONU Rx** (sinal que chega na ONU) e **OLT Rx** (sinal da ONU que
  chega na OLT), no lugar do TX da ONU. O OLT Rx vem da OLT: ZTE C610, Huawei e Nokia. V-SOL, FiberHome e ZTE C220 não
  informam esse valor.
- A **distância** da ONU até a OLT aparece ao lado do status (ZTE C610, Huawei e V-SOL).
- Corrigido: em servidor sem o backup do ACS configurado, a página do aparelho dizia "OLT / ONU indisponível agora" mesmo com
  a ONU encontrada na OLT.

## v2026.11.25-7 — OLTs Huawei conferidas

- OLTs Huawei conferidas em equipamentos reais (MA5608T, MA5800-X2, X15 e X17): ONUs, motivo da queda, sinal e temperatura
  batem com a tela da OLT.
- Temperatura da Huawei mostra o nome de cada placa e usa limites próprios (aviso a partir de 75 °C, alarme a 85 °C): a placa
  controladora trabalha normalmente perto de 70 °C e antes aparecia como alarme.
- Telnet da Huawei: corrigido o "tempo esgotado" em comandos que pedem confirmação (`{ <cr>||<K> }:`).

## v2026.11.25-6 — OLTs Huawei

- **OLTs novas:** Huawei MA5608T, MA5800-X2, MA5800-X15 e MA5800-X17 (ONUs online, sem energia, sem fibra com o motivo da
  queda, sinal, temperatura das placas e tempo ligada). Lidas por SNMP: cadastre a community. Ainda precisam ser conferidas
  num equipamento real.
- ONTs Huawei são ligadas ao aparelho do ACS pelo serial (ex.: `HWTC1A2B3C4D` na OLT = `485754431A2B3C4D` no ACS).

## v2026.11.25-5 — ACS em servidor separado atualiza junto com o portal

- Quando o ACS fica em outro servidor, ele agora segue a versão do portal: depois de atualizar pelo botão do portal, o ACS
  instala a mesma versão sozinho em até 2 minutos, com as mesmas conferências e volta automática. O andamento aparece na
  página Atualizações, no cartão "ACS".
- **Atenção:** no servidor do ACS separado, esta versão precisa ser instalada uma vez pela linha de comando (como root):
  `globaltech-atualizar aplicar v2026.11.25-5`. Daí em diante ele acompanha o portal sozinho. O IP do ACS precisa estar no
  `WIFI_BACKUP_ALLOW` do `.env` do portal (já está, se a restauração do Wi-Fi funciona).

## v2026.11.25-4 — ONU V-SOL V2802DAC

- **V-SOL V2802DAC:** sinal óptico (RX e TX) correto na página do aparelho. Esse modelo informa o sinal já em dBm; antes o
  portal mostrava o RX vazio e o TX em torno de -35 dBm.
- Wi-Fi: a lista de canais aparece também nos aparelhos que informam os canais como faixa (ex.: "1-11").

## v2026.11.25-3 — Correção: atualizar em servidor sem curl

- O atualizador conferia o portal novo com o comando `curl`, que nem todo servidor tem; sem ele, a atualização parava na
  conferência (sem alterar nada). Agora a conferência usa o próprio Node.

## v2026.11.25-2 — Correção: botões da página Atualizações

- Corrigido o erro "read-only file system" ao clicar em Verificar agora / Atualizar: o serviço do portal não tinha
  permissão para deixar o pedido para o atualizador.
- **Atenção:** servidor que já está na v2026.11.25 precisa receber esta versão pela linha de comando, uma vez
  (como root): `globaltech-atualizar aplicar v2026.11.25-2`. Depois disso os botões do portal funcionam.

## v2026.11.25 — Atualizador pelo portal, novas OLTs e ONUs China Telecom

- **Atualizações pelo portal:** nova página Configuração → Atualizações. Mostra a versão instalada e as novas, com o que
  mudou; o administrador clica em Atualizar. Antes de trocar, o servidor confere a versão nova e, se algo falhar, volta
  sozinho para a anterior. Atualizar o portal não desconecta mais quem está usando.
- **OLTs novas:** ZTE C220, FiberHome AN5516 e FiberHome AN6000 (ONUs online, sem energia, sem fibra, sinal, temperatura
  e tempo ligada). A AN5516 foi conferida num equipamento real; C220 e AN6000 ainda precisam ser conferidas.
- **ONUs padrão China Telecom (ex.: Realtek FW323DAC):** sinal óptico, nome do Wi-Fi e canal na página do aparelho;
  ligação com a ONU na OLT; botão "Alterar Wi-Fi"; Wi-Fi restaurado pelo ACS depois de reset de fábrica.
- Hubsoft: a cópia do Wi-Fi para restaurar após reset também é achada pelo serviço do aparelho ou pelo MAC.
- Telnet das OLTs FiberHome: corrigido o "tempo esgotado" no enable (o prompt muda de `User>` para `Admin#`).
- **Atenção:** em OLT FiberHome com Wi-Fi configurado na própria OLT (`wifi_serv`), tire essa configuração das ONUs
  gerenciadas pelo ACS; senão a OLT pode regravar o Wi-Fi depois que o ACS restaurar.
