# Backend: núcleo Python + API FastAPI

## Módulos (`mtm_core/`, independentes de framework web)

| Módulo | Responsabilidade | Origem (JS) |
|---|---|---|
| `landmarks.py` | Índices dos 33 pontos do MediaPipe | `landmarks.js` |
| `series.py` | `PoseSeries`/`Frame`/`Pose`, `times` reais, JSON | objeto `series` |
| `frame_clock.py` | `FrameClock`: instante real do quadro, exato/aproximado/repetido | `frameSeek.js` |
| `video.py` | Leitura OpenCV com PTS real de cada quadro; FPS pela mediana dos intervalos | `poseExtractor.js` |
| `pose_extractor.py` | MediaPipe Pose Landmarker (Tasks API), modo nativo e reamostrado, cancelamento | `poseExtractor.js` |
| `calibration.py` | Escala m/pixel por fita de referência ou altura do atleta | `calibration.js` |
| `kinematics.py` | Trajetória, referencial do corpo, regressão polinomial local (tempo real), v e a | `kinematics.js` |
| `tracker.py` | Rastreamento de lutadores, direção, proximidade do alvo | `tracker.js` |
| `strike_detector.py` | Detecção e classificação de golpes (`StrikeClassifier` plugável) | `strikeDetector.js` |
| `power_index.py` | Massa efetiva, momentum, energia, potência, resumo, modelo de impacto | `powerIndex.js` |
| `pipeline.py` | Treino e luta de ponta a ponta (mesmo fluxo de `analyze.js`) | lógica de `analyze.js` |
| `_jsmath.py` | `Math.round`, `toFixed`, medianas com a semântica do JS | — |

Os golpes saem com os mesmos nomes camelCase do JS (`peakSpeed`, `tPeak`, `power`...), então
`sessionsRepo.js` salva o resultado sem mudanças.

## API (`/api/v1`, documentação interativa em `/docs`)

| Método e rota | Função |
|---|---|
| `GET /health`, `GET /meta` | Saúde; constantes e limiares do núcleo |
| `POST /jobs/extract` | Envia o vídeo (multipart: `video`, `options` JSON) e inicia a extração → `{jobId}` |
| `GET /jobs/{id}`, `DELETE /jobs/{id}` | Estado/progresso/resultado; cancelar |
| `GET/DELETE /series/{id}` | Série extraída (expira em 1 h, memória do servidor) |
| `POST /series/{id}/training` | Calibração + golpes + potência (câmera fixa) |
| `POST /series/{id}/fight` | Lutador escolhido + adversário (câmera na mão) |
| `POST /series/{id}/calibration` · `/kinematics` | Escala; posição/velocidade/aceleração de uma articulação |
| `POST /calibration/reference` | Escala por fita (sem vídeo) |
| `POST /power/metrics` · `/summary` · `/effective-mass` | Índices de potência e resumo por tipo |
| `POST /power/impact-models/fit` · `/predict` | Calibração com sensor e estimativa de força de impacto |
| `POST /power/export/strikes.csv` | CSV dos golpes (Pandas) |

`options` do upload: `{"mode":"training"|"fight","model":"heavy|full|lite","fps":?,"startTime":?,"endTime":?}`.

Autenticação: com `MTM_AUTH_REQUIRED=true` toda rota (exceto `/health`) exige `Authorization: Bearer <token do Supabase>`;
o servidor valida a assinatura com `SUPABASE_JWT_SECRET` (HS256) ou `SUPABASE_JWKS_URL`.

## Testes

`python -m unittest discover -s tests -t .` (ou `pytest`). Testes da API HTTP (`test_api.py`) exigem
`pip install -r requirements-dev.txt` e são ignorados se o FastAPI não estiver instalado.
Para regerar o `fixtures/golden_js.json`: `npm run golden` (na raiz; usa Node).

## IA futura (PyTorch)

`pip install -r requirements-ai.txt` é opcional. O ponto de extensão é `StrikeClassifier`
(`detect_strikes(..., classifier=...)`): um modelo treinado pode substituir as regras sem tocar no detector.
Nenhum modelo de IA é fornecido hoje.
