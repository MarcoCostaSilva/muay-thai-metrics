<h1 align="center">Muay Thai Metrics<br>Biomecânica de golpes por vídeo<br>Video-based strike biomechanics</h1>

<p align="center">
  <a href="https://www.python.org/"><img alt="Python" src="https://img.shields.io/badge/Python-3.12-3776AB?style=flat&logo=python&logoColor=white"></a>
  <a href="https://fastapi.tiangolo.com/"><img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-REST-009688?style=flat&logo=fastapi&logoColor=white"></a>
  <a href="https://www.uvicorn.org/"><img alt="Uvicorn" src="https://img.shields.io/badge/Uvicorn-ASGI-2E7D32?style=flat"></a>
  <a href="https://opencv.org/"><img alt="OpenCV" src="https://img.shields.io/badge/OpenCV-headless-5C3EE8?style=flat&logo=opencv&logoColor=white"></a>
  <a href="https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker"><img alt="MediaPipe" src="https://img.shields.io/badge/MediaPipe-Pose%20Landmarker-0097A7?style=flat&logo=google&logoColor=white"></a>
  <a href="https://numpy.org/"><img alt="NumPy" src="https://img.shields.io/badge/NumPy-013243?style=flat&logo=numpy&logoColor=white"></a>
  <a href="https://scipy.org/"><img alt="SciPy" src="https://img.shields.io/badge/SciPy-8CAAE6?style=flat&logo=scipy&logoColor=white"></a>
  <a href="https://pandas.pydata.org/"><img alt="Pandas" src="https://img.shields.io/badge/Pandas-150458?style=flat&logo=pandas&logoColor=white"></a>
  <a href="https://scikit-learn.org/"><img alt="scikit-learn" src="https://img.shields.io/badge/scikit--learn-F7931E?style=flat&logo=scikitlearn&logoColor=white"></a>
  <a href="https://pytorch.org/"><img alt="PyTorch" src="https://img.shields.io/badge/PyTorch-opcional-EE4C2C?style=flat&logo=pytorch&logoColor=white"></a>
  <a href="https://vite.dev/"><img alt="Vite" src="https://img.shields.io/badge/Vite-5-646CFF?style=flat&logo=vite&logoColor=white"></a>
  <img alt="JavaScript" src="https://img.shields.io/badge/JavaScript-ES%20Modules-F7DF1E?style=flat&logo=javascript&logoColor=black">
  <a href="https://nodejs.org/"><img alt="Node.js" src="https://img.shields.io/badge/Node.js-18+-5FA04E?style=flat&logo=nodedotjs&logoColor=white"></a>
  <a href="https://supabase.com/"><img alt="Supabase" src="https://img.shields.io/badge/Supabase-Auth%20%2B%20Postgres-3ECF8E?style=flat&logo=supabase&logoColor=white"></a>
  <a href="https://www.postgresql.org/"><img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-RLS-4169E1?style=flat&logo=postgresql&logoColor=white"></a>
  <img alt="Git" src="https://img.shields.io/badge/Git-F05032?style=flat&logo=git&logoColor=white">
  <img alt="GitHub" src="https://img.shields.io/badge/GitHub-181717?style=flat&logo=github&logoColor=white">
</p>

<p align="center">
  <img alt="Versão / Version" src="https://img.shields.io/badge/vers%C3%A3o%20%2F%20version-0.2.0-blue?style=flat">
  <img alt="Testes Python / Python tests" src="https://img.shields.io/badge/testes%20Python-86-brightgreen?style=flat&logo=pytest&logoColor=white">
  <img alt="Testes JS / JS tests" src="https://img.shields.io/badge/testes%20JS%20(refer%C3%AAncia)-32-brightgreen?style=flat&logo=nodedotjs&logoColor=white">
  <img alt="Equivalência / Equivalence" src="https://img.shields.io/badge/equival%C3%AAncia%20Python%20%E2%86%94%20JS-verificada-success?style=flat">
</p>

<p align="center"><a href="#pt">Português</a> | <a href="#en">English</a></p>

---

<a id="pt"></a>

# 🇧🇷 Português

> Plataforma para treinadores e atletas de Muay Thai medirem **velocidade de pico, tempo até o pico, aceleração e índices de potência** de cada golpe a partir de vídeo comum, com cadastro de atletas, sessões e evolução ao longo do tempo.

**Arquitetura híbrida:** interface em **JavaScript** (Vite + Supabase) e todo o processamento de vídeo em **Python** (FastAPI, OpenCV, MediaPipe, NumPy, SciPy, Pandas e scikit-learn).

## Sumário

- [Funcionalidades](#funcionalidades)
- [Arquitetura](#arquitetura)
- [Início rápido](#início-rápido)
- [Configuração](#configuração)
- [API REST](#api-rest)
- [Metodologia e fórmulas](#metodologia-e-fórmulas)
- [Testes e equivalência](#testes-e-equivalência)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Limitações e uso responsável](#limitações-e-uso-responsável)
- [Roadmap](#roadmap)
- [Licença](#licença)
- [Contato](#contato)

## Funcionalidades

| Área | O que faz |
|---|---|
| **Extração de poses** | MediaPipe Pose Landmarker (33 pontos) em modelo *heavy*, *full* ou *lite*, com o **timestamp real (PTS)** de cada quadro, inclusive em vídeo de taxa variável (celular). |
| **FrameClock** | Informa o instante real do quadro exibido (exato, aproximado ou repetido) e descarta quadros repetidos na varredura reamostrada. |
| **Calibração** | Escala metros/pixel por **fita de referência** ou pela **altura do atleta**, com incerteza estimada e verificação cruzada. |
| **Cinemática** | Posição, velocidade e aceleração por regressão polinomial local com tempos reais; referencial fixo (câmera parada) ou **relativo ao quadril** (câmera na mão). |
| **Golpes** | Detecção de picos, delimitação (início, pico, fim), filtros de retração e de passo, e classificação: jab, direto, gancho, teep, chute circular e joelhada. |
| **Luta (2 lutadores)** | Rastreamento dos dois lutadores, escolha do atleta, direção pelo adversário e proximidade do alvo como indício de acerto. |
| **Potência** | Massa efetiva, momentum, energia cinética, potência média e força de aceleração; calibração opcional com sensor para estimar força de impacto. |
| **Revisão manual** | Tipo corrigido e marcação de falso positivo, respeitados nos resumos. |
| **Cadastro e sessões** | Login, atletas, sessões e evolução no Supabase (Postgres com RLS), sem alteração no esquema. |
| **Exportação** | CSV dos golpes (Pandas). |

## Arquitetura

```mermaid
flowchart LR
  subgraph FE["Frontend (JavaScript, Vite)"]
    UI["Páginas e UI"]
    CL["src/api/backend.js"]
  end
  subgraph BE["API Python (FastAPI + Uvicorn)"]
    RT["Rotas /api/v1"]
    JB["Jobs e armazenamento temporário"]
    subgraph CORE["mtm_core (sem dependência web)"]
      EX["Poses + FrameClock + Vídeo"]
      TR["Rastreamento"]
      CA["Calibração"]
      KI["Cinemática"]
      ST["Golpes"]
      PW["Potência"]
    end
  end
  SB[("Supabase: Auth + Postgres")]
  UI --> CL
  CL -- "vídeo (multipart), JSON" --> RT
  RT --> JB --> CORE
  UI -- "login, atletas, sessões" --> SB
```

- O **frontend** continua falando direto com o Supabase para login, atletas e sessões.
- O **vídeo** é enviado à API só para a extração de poses e **apagado em seguida**; apenas as métricas são salvas, quando o treinador clica em *Salvar*.
- O núcleo `mtm_core` não depende de framework web: é testável isoladamente e reutilizável.

## Início rápido

**Pré-requisitos:** Python 3.10+ (testado em 3.12), Node.js 18+ e um projeto Supabase com `supabase/schema.sql` aplicado. `ffmpeg` é opcional (apenas para gerar vídeos de teste).

```bash
# 1) API Python
cd backend
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000              # documentação interativa em /docs

# 2) Frontend (outro terminal, na raiz do repositório)
cp .env.example .env     # preencha VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY e VITE_API_URL
npm install
npm run dev
```

Atalhos na raiz: `npm run api`, `npm run dev`, `npm test`, `npm run golden`.

Na primeira análise a API baixa o modelo do MediaPipe (`.task`) para `~/.cache/muaythai-metrics`. Em servidor sem internet, copie `pose_landmarker_heavy.task` (ou `full`/`lite`) para o diretório definido em `MTM_MODEL_DIR`.

## Configuração

| Variável | Onde | Descrição |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | frontend | Projeto Supabase |
| `VITE_API_URL` | frontend | URL da API (padrão `http://localhost:8000`) |
| `MTM_CORS_ORIGINS` | API | Origens do frontend permitidas, separadas por vírgula |
| `MTM_AUTH_REQUIRED` | API | `true` exige o token JWT do Supabase (exceto `/health`) |
| `SUPABASE_JWT_SECRET` / `SUPABASE_JWKS_URL` | API | Validação do token (HS256 ou JWKS) |
| `MTM_MAX_UPLOAD_MB`, `MTM_MAX_WORKERS` | API | Limite de upload e análises simultâneas |
| `MTM_MODEL_DIR`, `MTM_DEFAULT_MODEL`, `MTM_POSE_DELEGATE` | API | Modelos do MediaPipe, modelo padrão e `cpu`/`gpu` |

Veja `backend/.env.example`.

## API REST

Prefixo `/api/v1`; documentação interativa em `/docs`.

| Método e rota | Função |
|---|---|
| `GET /health`, `GET /meta` | Saúde; constantes e limiares do núcleo |
| `POST /jobs/extract` | Envia o vídeo e inicia a extração, devolve `{jobId}` |
| `GET /jobs/{id}` · `DELETE /jobs/{id}` | Progresso e resultado; cancelar |
| `GET /series/{id}` · `DELETE /series/{id}` | Consulta e remoção de uma série em memória |
| `POST /series/{id}/training` | Calibração, golpes e potência (câmera fixa) |
| `POST /series/{id}/fight` | Lutador escolhido e adversário (câmera na mão) |
| `POST /series/{id}/calibration` · `/kinematics` | Escala; posição, velocidade e aceleração de uma articulação |
| `POST /calibration/reference` | Escala por fita, sem vídeo |
| `POST /power/metrics` · `/summary` · `/effective-mass` | Índices de potência e resumo por tipo |
| `POST /power/impact-models/fit` · `/predict` | Calibração com sensor e estimativa de força de impacto |
| `POST /power/export/strikes.csv` | CSV dos golpes |

```bash
# 1) enviar o vídeo
curl -X POST http://localhost:8000/api/v1/jobs/extract \
  -F "video=@treino.mp4" -F 'options={"mode":"training","model":"heavy"}'
# 2) acompanhar:  GET /api/v1/jobs/{jobId}   ->  result.seriesId
# 3) analisar
curl -X POST http://localhost:8000/api/v1/series/{seriesId}/training \
  -H "Content-Type: application/json" \
  -d '{"athlete":{"massKg":75,"heightM":1.8,"sex":"male","stance":"orthodox"}}'
```

## Metodologia e fórmulas

1. **Tempo real.** Cada amostra usa o timestamp do próprio quadro (nunca `i/fps`), o que mantém a velocidade correta em vídeo de taxa variável.
2. **Cinemática.** Regressão polinomial local de grau 3 (equivalente ao Savitzky-Golay, mas com tempos reais). Janela de **~60 ms**, entre 5 e 15 quadros: 5 a 60 fps, 7 a 120 fps, 15 a 240 fps. Falhas curtas (até 6 quadros) são interpoladas; falhas maiores ficam sem dado, nada é inventado.
3. **Calibração.** Fita: `m/px = comprimento / distância em pixels`. Altura: `m/px = (altura × 0,9) / distância nariz→calcanhar em pixels` (razão antropométrica aproximada, incerteza típica de ±4%).
4. **Golpes.** Pico de velocidade acima do limiar (mão 3,0; pé 3,5; joelho 2,5 m/s), segmento delimitado por 15% do pico, retração e passo descartados antes da supressão por intervalo mínimo, retilinidade medida só na ida.
5. **Potência.** Massa efetiva por segmento (Leva, 1996, ajuste de Zatsiorsky), com pesos iniciais a calibrar:

   `momentum = m · v` · `E = ½ · m · v²` · `P = E / t_aceleração` · `F_acel = m · a_pico`

6. **Força de impacto** só com calibração por sensor: modelo log-log `F = a · momentum^b`, com alerta de extrapolação.

## Testes e equivalência

```bash
cd backend && pip install -r requirements-dev.txt
python -m pytest                       # ou: python -m unittest discover -s tests -t .
cd ../reference/js-core && node --test "tests/*.test.js"
npm run golden                         # regera os resultados de referência do JS
```

- **86 testes Python** (núcleo, extrator, serviços, autenticação, CSV e API HTTP) e **32 testes do JS de referência**.
- **Equivalência Python × JavaScript:** resultados do JS (`reference/js-core`) sobre dados sintéticos determinísticos são comparados aos do Python (inteiros e textos exatos; números com tolerância ≤ 1e-7). Validada também por mutação de constantes.
- **Validação cruzada:** o ajuste local confere com `scipy.signal.savgol_filter`; a regressão de impacto, com `scipy.stats.linregress` e `sklearn.LinearRegression`.
- Os testes de API HTTP exigem `requirements-dev.txt` e são ignorados se o FastAPI não estiver instalado.

Relatório completo da migração, incompatibilidades corrigidas e pendências: [`docs/MIGRATION.md`](docs/MIGRATION.md).

## Estrutura do repositório

```text
.
├── src/                    # Frontend: páginas, UI, repositórios Supabase, api/backend.js, vision/
├── tests/                  # Testes JS do frontend (src/vision)
├── supabase/               # schema.sql (Postgres + RLS)
├── backend/
│   ├── mtm_core/           # Núcleo Python: poses, FrameClock, calibração, cinemática, golpes, potência
│   ├── app/                # API FastAPI: rotas, jobs, autenticação, CSV
│   └── tests/              # Testes do núcleo, equivalência com o JS e API
├── reference/js-core/      # Núcleo JS de referência (só para testes de equivalência)
│   └── legacy/original-0.1.0/   # Arquivos originais, para auditoria
├── docs/MIGRATION.md       # Relatório da migração
├── CHANGELOG.md            # Histórico de versões
├── index.html · package.json · .env.example
```

## Limitações e uso responsável

- **Potência é índice, não força de impacto.** Vídeo comum mede movimento. Força de impacto em newtons exige calibração com sensor e só vale dentro da faixa calibrada.
- **A classificação do tipo de golpe é heurística** (regras 2D) e deve ser validada por revisão manual. Golpes em direção à câmera tendem a ser subestimados.
- A escala vale para o plano em que foi medida. Em câmera na mão, a incerteza da escala é de 10 a 15%.
- **Prefira 120 a 240 fps** para golpes rápidos; abaixo de 120 fps os picos tendem a ser subestimados.
- **Privacidade:** o vídeo é enviado ao servidor e apagado após a extração. Use HTTPS e atualize termos e consentimento (LGPD).
- **Estado em memória:** séries (1 h) e tarefas valem para um único processo; para vários workers use armazenamento compartilhado.
- A camada FastAPI, a inferência real do MediaPipe e o frontend no navegador ainda precisam de validação de ponta a ponta no seu ambiente (veja `docs/MIGRATION.md`).

## Roadmap

- [ ] Armazenamento compartilhado (Redis ou disco) para vários workers
- [ ] Classificador de golpes treinado (PyTorch) via `StrikeClassifier`, com dados anotados
- [ ] Validação dos limiares e coeficientes com dados reais e sensores
- [ ] Execução de ponta a ponta no navegador e pipeline de CI

## Licença

Este repositório ainda não define uma licença. Até que uma seja adicionada, todos os direitos permanecem com o autor.

## Contato

Contato do autor, Marco Aurélio Costa da Silva:

[![LinkedIn](https://img.shields.io/badge/LinkedIn-0077B5?style=flat&logo=linkedin&logoColor=white)](https://linkedin.com/in/marco-costadasilva)
[![Email](https://img.shields.io/badge/Email-D14836?style=flat&logo=gmail&logoColor=white)](mailto:marco.dev.data@gmail.com)
[![GitHub](https://img.shields.io/badge/GitHub-181717?style=flat&logo=github&logoColor=white)](https://github.com/MarcoCostaSilva)
[![Lattes](https://img.shields.io/badge/Lattes-CNPq-blue?style=flat)](https://lattes.cnpq.br/8887305754672433)
[![Portfólio](https://img.shields.io/badge/Portf%C3%B3lio-050D1A?style=flat&logo=githubpages&logoColor=00C8FF)](https://marcocostasilva.github.io)


<p align="right"><a href="#pt">⬆ Voltar ao topo</a> · <a href="#en">English ➜</a></p>

---

<a id="en"></a>

# 🇺🇸 English

> A platform for Muay Thai coaches and athletes to measure **peak speed, time to peak, acceleration and power indices** of each strike from ordinary video, with athlete records, sessions and progress tracking over time.

**Hybrid architecture:** **JavaScript** front end (Vite + Supabase) and all video processing in **Python** (FastAPI, OpenCV, MediaPipe, NumPy, SciPy, Pandas and scikit-learn).

## Table of contents

- [Features](#features)
- [Architecture](#architecture)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [REST API](#rest-api)
- [Methodology and formulas](#methodology-and-formulas)
- [Tests and equivalence](#tests-and-equivalence)
- [Repository layout](#repository-layout)
- [Limitations and responsible use](#limitations-and-responsible-use)
- [Roadmap](#roadmap-1)
- [License](#license)
- [Contact](#contact)

## Features

| Area | What it does |
|---|---|
| **Pose extraction** | MediaPipe Pose Landmarker (33 keypoints) in *heavy*, *full* or *lite* model, using the **real timestamp (PTS)** of every frame, including variable frame rate phone video. |
| **FrameClock** | Reports the real instant of the displayed frame (exact, approximate or repeated) and drops repeated frames in resampled scanning. |
| **Calibration** | Meters-per-pixel scale from a **reference tape** or from the **athlete's height**, with estimated uncertainty and cross-checking. |
| **Kinematics** | Position, velocity and acceleration via local polynomial regression with real timestamps; fixed frame (static camera) or **hip-relative** frame (handheld camera). |
| **Strikes** | Peak detection, segmentation (start, peak, end), retraction and step filters, and classification: jab, cross, hook, teep, round kick and knee. |
| **Fight mode (2 fighters)** | Fighter tracking, athlete selection, facing direction from the opponent and target proximity as a hit hint. |
| **Power** | Effective mass, momentum, kinetic energy, mean power and acceleration force; optional sensor calibration to estimate impact force. |
| **Manual review** | Corrected type and false-positive flag, honored in summaries. |
| **Records and sessions** | Login, athletes, sessions and progress in Supabase (Postgres with RLS), with no schema change. |
| **Export** | Strike CSV (Pandas). |

## Architecture

```mermaid
flowchart LR
  subgraph FE["Frontend (JavaScript, Vite)"]
    UI["Pages and UI"]
    CL["src/api/backend.js"]
  end
  subgraph BE["Python API (FastAPI + Uvicorn)"]
    RT["Routes /api/v1"]
    JB["Jobs and temporary store"]
    subgraph CORE["mtm_core (no web dependency)"]
      EX["Poses + FrameClock + Video"]
      TR["Tracking"]
      CA["Calibration"]
      KI["Kinematics"]
      ST["Strikes"]
      PW["Power"]
    end
  end
  SB[("Supabase: Auth + Postgres")]
  UI --> CL
  CL -- "video (multipart), JSON" --> RT
  RT --> JB --> CORE
  UI -- "login, athletes, sessions" --> SB
```

- The **front end** still talks directly to Supabase for login, athletes and sessions.
- The **video** is sent to the API only for pose extraction and **deleted right after**; only the metrics are saved, when the coach clicks *Save*.
- The `mtm_core` package has no web-framework dependency: it is independently testable and reusable.

## Quick start

**Prerequisites:** Python 3.10+ (tested on 3.12), Node.js 18+ and a Supabase project with `supabase/schema.sql` applied. `ffmpeg` is optional (only to generate test videos).

```bash
# 1) Python API
cd backend
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000              # interactive docs at /docs

# 2) Frontend (another terminal, repository root)
cp .env.example .env     # fill VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY and VITE_API_URL
npm install
npm run dev
```

Root shortcuts: `npm run api`, `npm run dev`, `npm test`, `npm run golden`.

On the first analysis the API downloads the MediaPipe model (`.task`) to `~/.cache/muaythai-metrics`. On an offline server, copy `pose_landmarker_heavy.task` (or `full`/`lite`) to the directory set in `MTM_MODEL_DIR`.

## Configuration

| Variable | Where | Description |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | frontend | Supabase project |
| `VITE_API_URL` | frontend | API URL (default `http://localhost:8000`) |
| `MTM_CORS_ORIGINS` | API | Allowed front-end origins, comma separated |
| `MTM_AUTH_REQUIRED` | API | `true` requires the Supabase JWT (except `/health`) |
| `SUPABASE_JWT_SECRET` / `SUPABASE_JWKS_URL` | API | Token validation (HS256 or JWKS) |
| `MTM_MAX_UPLOAD_MB`, `MTM_MAX_WORKERS` | API | Upload limit and concurrent analyses |
| `MTM_MODEL_DIR`, `MTM_DEFAULT_MODEL`, `MTM_POSE_DELEGATE` | API | MediaPipe models, default model and `cpu`/`gpu` |

See `backend/.env.example`.

## REST API

Prefix `/api/v1`; interactive documentation at `/docs`.

| Method and route | Purpose |
|---|---|
| `GET /health`, `GET /meta` | Health; core constants and thresholds |
| `POST /jobs/extract` | Uploads the video and starts extraction, returns `{jobId}` |
| `GET /jobs/{id}` · `DELETE /jobs/{id}` | Progress and result; cancel |
| `GET /series/{id}` · `DELETE /series/{id}` | Fetch and delete an in-memory series |
| `POST /series/{id}/training` | Calibration, strikes and power (static camera) |
| `POST /series/{id}/fight` | Chosen fighter and opponent (handheld camera) |
| `POST /series/{id}/calibration` · `/kinematics` | Scale; position, velocity and acceleration of a joint |
| `POST /calibration/reference` | Tape-based scale, no video needed |
| `POST /power/metrics` · `/summary` · `/effective-mass` | Power indices and per-type summary |
| `POST /power/impact-models/fit` · `/predict` | Sensor calibration and impact force estimate |
| `POST /power/export/strikes.csv` | Strike CSV |

```bash
# 1) upload the video
curl -X POST http://localhost:8000/api/v1/jobs/extract \
  -F "video=@training.mp4" -F 'options={"mode":"training","model":"heavy"}'
# 2) poll:  GET /api/v1/jobs/{jobId}   ->  result.seriesId
# 3) analyze
curl -X POST http://localhost:8000/api/v1/series/{seriesId}/training \
  -H "Content-Type: application/json" \
  -d '{"athlete":{"massKg":75,"heightM":1.8,"sex":"male","stance":"orthodox"}}'
```

## Methodology and formulas

1. **Real time.** Every sample uses the frame's own timestamp (never `i/fps`), which keeps speed correct on variable frame rate video.
2. **Kinematics.** Degree-3 local polynomial regression (equivalent to Savitzky-Golay, but with real timestamps). A **~60 ms** window, between 5 and 15 frames: 5 at 60 fps, 7 at 120 fps, 15 at 240 fps. Short gaps (up to 6 frames) are interpolated; longer gaps stay empty, nothing is invented.
3. **Calibration.** Tape: `m/px = length / pixel distance`. Height: `m/px = (height × 0.9) / nose→heel pixel distance` (approximate anthropometric ratio, typical uncertainty ±4%).
4. **Strikes.** Speed peak above threshold (hand 3.0; foot 3.5; knee 2.5 m/s), segment bounded at 15% of the peak, retractions and steps discarded before minimum-interval suppression, straightness measured on the outbound movement only.
5. **Power.** Effective mass per segment (Leva, 1996, Zatsiorsky adjustment), with initial weights to be calibrated:

   `momentum = m · v` · `E = ½ · m · v²` · `P = E / t_accel` · `F_accel = m · a_peak`

6. **Impact force** only with sensor calibration: log-log model `F = a · momentum^b`, with an extrapolation warning.

## Tests and equivalence

```bash
cd backend && pip install -r requirements-dev.txt
python -m pytest                       # or: python -m unittest discover -s tests -t .
cd ../reference/js-core && node --test "tests/*.test.js"
npm run golden                         # regenerates the JS reference results
```

- **86 Python tests** (core, extractor, services, authentication, CSV and HTTP API) and **32 reference JS tests**.
- **Python × JavaScript equivalence:** JS results (`reference/js-core`) on deterministic synthetic data are compared with Python's (integers and strings exact; numbers within ≤ 1e-7). Also validated by mutating constants.
- **Cross-validation:** the local fit matches `scipy.signal.savgol_filter`; the impact regression matches `scipy.stats.linregress` and `sklearn.LinearRegression`.
- HTTP API tests need `requirements-dev.txt` and are skipped when FastAPI is not installed.

Full migration report, fixed incompatibilities and pending items: [`docs/MIGRATION.md`](docs/MIGRATION.md).

## Repository layout

```text
.
├── src/                    # Frontend: pages, UI, Supabase repositories, api/backend.js, vision/
├── tests/                  # Frontend JS tests (src/vision)
├── supabase/               # schema.sql (Postgres + RLS)
├── backend/
│   ├── mtm_core/           # Python core: poses, FrameClock, calibration, kinematics, strikes, power
│   ├── app/                # FastAPI API: routes, jobs, authentication, CSV
│   └── tests/              # Core tests, JS equivalence and API
├── reference/js-core/      # Reference JS core (equivalence tests only)
│   └── legacy/original-0.1.0/   # Original files, for audit
├── docs/MIGRATION.md       # Migration report
├── CHANGELOG.md            # Version history
├── index.html · package.json · .env.example
```

## Limitations and responsible use

- **Power is an index, not impact force.** Ordinary video measures motion. Impact force in newtons requires sensor calibration and is only valid within the calibrated range.
- **Strike type classification is heuristic** (2D rules) and should be validated by manual review. Strikes toward the camera tend to be underestimated.
- The scale holds for the plane where it was measured. With a handheld camera, scale uncertainty is 10 to 15%.
- **Prefer 120 to 240 fps** for fast strikes; below 120 fps, peaks tend to be underestimated.
- **Privacy:** the video is sent to the server and deleted after extraction. Use HTTPS and update your terms and consent (GDPR/LGPD).
- **In-memory state:** series (1 h) and jobs are valid for a single process; use shared storage for multiple workers.
- The FastAPI layer, real MediaPipe inference and the browser front end still need end-to-end validation in your environment (see `docs/MIGRATION.md`).

## Roadmap

- [ ] Shared storage (Redis or disk) for multiple workers
- [ ] Trained strike classifier (PyTorch) through `StrikeClassifier`, with annotated data
- [ ] Validation of thresholds and coefficients with real data and sensors
- [ ] In-browser end-to-end run and a CI pipeline

## License

This repository does not define a license yet. Until one is added, all rights remain with the author.

## Contact

Author contact, Marco Aurélio Costa da Silva:

[![LinkedIn](https://img.shields.io/badge/LinkedIn-0077B5?style=flat&logo=linkedin&logoColor=white)](https://linkedin.com/in/marco-costadasilva)
[![Email](https://img.shields.io/badge/Email-D14836?style=flat&logo=gmail&logoColor=white)](mailto:marco.dev.data@gmail.com)
[![GitHub](https://img.shields.io/badge/GitHub-181717?style=flat&logo=github&logoColor=white)](https://github.com/MarcoCostaSilva)
[![Lattes](https://img.shields.io/badge/Lattes-CNPq-blue?style=flat)](https://lattes.cnpq.br/8887305754672433)
[![Portfolio](https://img.shields.io/badge/Portfolio-050D1A?style=flat&logo=githubpages&logoColor=00C8FF)](https://marcocostasilva.github.io)


<p align="right"><a href="#en">⬆ Back to top</a> · <a href="#pt">Português ➜</a></p>
