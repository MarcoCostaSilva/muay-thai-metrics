# Migração do núcleo para Python (v0.1.0 → v0.2.0)

## 1. Incompatibilidades encontradas no ZIP complementar e correções

O ZIP trazia `frameSeek.js`, `landmarks.js`, um `tracker.js` ajustado, `helpers.js` e 6 arquivos de teste,
mas **não** trazia as versões de `kinematics`, `strikeDetector`, `powerIndex` e `calibration` que os testes
pressupõem. Rodando os 32 testes contra o código 0.1.0, **7 falhavam**. Correções (em `reference/js-core` e no Python):

| Incompatibilidade | Correção |
|---|---|
| Janela de suavização: testes esperam ~60 ms (7 quadros a 120 fps, 15 a 240); o código usava 45 ms | `default_window(fps, 60)` |
| `smoothDerivatives(t, v, 5, 3)` posicional; piso de 7 quadros ignorava a janela pedida (erro de −18% a 30 fps) | Assinatura posicional (e objeto), janela exata, erro se `window < order+1` |
| `series.times` (instante real, inclusive de quadros sem pessoa) não era consumido pela cinemática | `frame_time()`: `times[i]` > `frame.t` > estimativa |
| Retração mais rápida que a ida suprimia o golpe (supressão por intervalo antes do filtro de retração) | Filtros de retração e passo rodam **antes** da supressão por intervalo mínimo |
| Retilinidade medida no segmento todo (a volta derrubava a nota) | Retilinidade só da **ida** (início → maior extensão) |
| Passo rápido era classificado como chute (`meta.discardedSteps` esperado) | Pé que sobe < 0,15 m em todo o movimento é passo (`MIN_FOOT_RISE_M`, heurística) |
| `summarizeByType` ignorava `falsePositive` e `manualType` | Corrigido |
| Testes esperam `tests/` + `../src/vision/*.js` e `landmarks.js`; `poseExtractor.js` duplicava `LM`; sem script de teste | Estrutura criada em `reference/js-core`; `landmarks.py` separado do extrator |
| `FrameClock` existia só como utilitário de navegador, sem uso no extrator | Porte para Python (`frame_clock.py`) e uso real no modo reamostrado; modo nativo usa o PTS do arquivo |

**Mudança intencional de resultados em relação à 0.1.0:** janela de 60 ms, filtros de retração/passo e retilinidade da ida.
Por isso `ANALYSIS_VERSION` passou a `0.2.0` (gravada em cada sessão). As fórmulas de calibração, potência, rastreamento e
regressão de impacto foram **preservadas sem alteração**.

## 2. Equivalência Python × JavaScript

`backend/tests/fixtures/golden_js.json` é gerado pelo JS de referência (`npm run golden`) sobre dados sintéticos
determinísticos (`helpers.js` ↔ `tests/helpers.py`, com o mesmo gerador pseudo-aleatório; uma soma de verificação confirma
que as entradas são idênticas). Compara-se: janelas, derivadas suavizadas (tempo irregular e falhas), cinemática, golpes
(classificação, limiares, supressão, sobreposição joelho/pé/mão, base orthodox/southpaw/desconhecida, direção), rastreamento,
direção pelo adversário, proximidade do alvo, calibração (fita, altura, cruzada, erros), potência, resumo e modelo de impacto.
Inteiros, textos e booleanos: exatos; números: tolerância relativa ≤ 1e-7 (ponto flutuante).
Validado também por mutação: alterar `TORSO_RATIO`, `min_sep_s`, `RETRACTION_BACK_M`, `MIN_FOOT_RISE_M`, a razão mão/membro
(0,7) ou o limiar de retilinidade do teep faz o teste falhar.

Verificações independentes: o ajuste local coincide com `scipy.signal.savgol_filter` (tempo uniforme); a regressão de
impacto coincide com `scipy.stats.linregress` e `sklearn.LinearRegression`; o resumo Pandas coincide com `summarize_by_type`.

## 3. Execução dos testes (neste ambiente)

| Suíte | Resultado |
|---|---|
| Python (`unittest`) | 86 testes: **80 passaram, 6 ignorados** (HTTP, ver pendências) |
| JS de referência (`node --test`) | 32/32 |
| Vídeo H.264 real de taxa variável (ffmpeg, mesmos instantes do teste do `FrameClock`) | OpenCV devolve o PTS exato; `FrameClock` e extrator conferem |
| Desempenho | 60 s a 240 fps (14.400 quadros): ~1 s para golpes (caminho vetorizado ~6× mais rápido que o escalar) |

## 4. Pendências e limites (importante)

1. **Camada FastAPI não foi executada aqui** (sem rede: FastAPI, pydantic, pytest e httpx não puderam ser instalados). Foi
   verificada por compilação, por importação contra stubs e chamando os handlers diretamente sobre os serviços reais
   (testados). `tests/test_api.py` (HTTP, CORS, 401/404/422, upload) está escrito e roda com `pip install -r requirements-dev.txt`.
2. **Inferência real do MediaPipe não foi executada** (sem o modelo `.task` e sem rede). O extrator foi testado com detector
   falso sobre vídeo real. Pequenas diferenças entre os resultados do MediaPipe em WASM (navegador) e em Python são possíveis;
   rode um vídeo conhecido nas duas versões antes de comparar sessões antigas e novas.
3. **Frontend não foi executado no navegador** (`vite` indisponível): só `node --check` e revisão. Teste o fluxo completo
   (treino e luta) com a API no ar.
4. **Privacidade:** antes o vídeo nunca saía do aparelho; agora é enviado ao servidor e apagado após a extração. Atualize o
   consentimento/termos (LGPD) e use HTTPS na implantação.
5. Estado em memória (séries 1 h, tarefas): vale para **um processo**. Com vários workers/instâncias é preciso armazenamento
   compartilhado (Redis/disco).
6. GPU do MediaPipe não é tentada por padrão (`MTM_POSE_DELEGATE=gpu`).
7. **IA/PyTorch:** só o ponto de extensão (`StrikeClassifier`); nenhum modelo treinado. SciPy/scikit-learn são usados como
   verificação cruzada nos testes e Pandas na exportação CSV (não alteram os algoritmos).
8. Heurísticas não validadas com dados reais (herdadas): classificação de tipo por regras 2D, `MIN_FOOT_RISE_M = 0,15 m`,
   coeficientes de massa efetiva, razão nariz→calcanhar 0,9. Potência = índice, não força de impacto sem calibração com sensor.
9. Sem mudança no banco: `schema.sql` inalterado; só o valor de `analysis_version` muda para `0.2.0`.
