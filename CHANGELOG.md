# Changelog

## 0.2.0

Correções a partir da análise do projeto (verificadas com testes sintéticos; ver `npm test`).

**Detecção e cinemática**
- **Soco perdido com retorno rápido.** A separação mínima entre picos era aplicada ANTES de descartar retrações,
  e uma retração mais forte apagava o golpe de ida. Agora a retração é descartada primeiro (pela direção da
  velocidade no pico) e a separação mínima vale só entre golpes válidos. Antes, 6 de 10 combinações de
  ida/volta a 120 e 240 fps perdiam o golpe; agora nenhuma.
- **Passos não viram chute.** Um pé só conta como chute se subir pelo menos 18 cm (`minFootRiseM`).
- **Retilinidade.** Em mãos e joelhos é medida só na ida, até o ponto mais distante. Nos pés continua no
  segmento todo (no chute, o ponto mais distante cai no meio do arco).
- **Janela de suavização.** O piso de 7 quadros foi removido e a janela padrão passou de 45 para 60 ms
  (5 a 15 quadros). Erro do pico (golpe de 7,5 m/s em 120 ms): a 30 fps de −17% para −4%; a 60 fps −2%;
  a 120 e 240 fps ~0%. Com 45 ms, ruído de 2 px inflava o pico a 120 fps.
- **Tempo real dos quadros.** Novo `frameSeek.js`: usa `requestVideoFrameCallback` (`mediaTime`) em vez de
  `currentTime` (que devolve o instante pedido, não o do quadro exibido), descarta quadros repetidos e guarda
  o tempo de todos os quadros em `series.times`. Se o navegador não suportar, ou a aba estiver em segundo plano,
  volta ao método antigo e o resultado avisa quantos quadros ficaram com tempo aproximado.
  **Este trecho foi testado com um vídeo falso (lógica), não no navegador real.**
- Pontos "world" do MediaPipe deixaram de ser guardados (nunca eram usados): metade da memória em vídeos longos.
- Modelos de pose fixados na versão `1` (antes `latest`).
- `landmarks.js` separado: módulos e testes não carregam o MediaPipe.

**Banco e telas**
- `athlete_progress` expõe método de escala, modo, câmera, fps e versão da análise; nova view `session_overview`
  (golpes do atleta confiáveis / salvos, e do adversário).
- Dashboard: filtro por método de escala (começa no da sessão mais recente), avisos de fps baixo ou misturado,
  coluna FPS, contagem confiáveis / salvos.
- Campo de data e hora do treino (padrão: data do arquivo de vídeo); a evolução usa essa data.
- Tipos de treino por modo (treino: saco, sombra, manopla; luta: luta, sparring, manopla).
- Resumo e números da análise atualizam ao marcar falso positivo ou corrigir o tipo; `summarizeByType` usa o
  tipo corrigido e ignora falsos positivos.
- O botão Cancelar também vale na escolha do atleta; clicar em outro golpe não acumula ouvintes.
- Recuperação de senha: tela `#/reset` para definir a nova senha.
- LGPD: data do consentimento gravada pelo servidor; guarda quem consentiu (próprio ou responsável legal),
  o texto aceito e uma versão do termo diferente para menores; data de nascimento passou a ser obrigatória.
- Políticas de UPDATE conferem a posse de `athlete_id`, `session_id` e `strike_id`.

**Não alterado (precisa de vídeos anotados)**
- Arcos de até 90° no plano da imagem ainda saem como soco reto (um teste documenta isso). Os rótulos
  jab / direto / gancho devem ser lidos com cautela; a velocidade é mais confiável que o tipo.
- Abaixo de 60 fps o pico de golpes rápidos continua subestimado.
- Índices de potência (pesos 0,8 / 0,4 / 0,7 da massa efetiva) seguem aproximados; o dashboard mostra só momentum e energia.

## 0.1.0
Primeira versão: análise de treino (câmera fixa) e de luta (dois lutadores), banco no Supabase, dashboard.
