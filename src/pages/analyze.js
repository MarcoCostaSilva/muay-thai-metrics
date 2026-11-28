/**
 * pages/analyze.js  |  Rota: #/analyze/<id do atleta>
 * ---------------------------------------------------------------
 * Dois modos de análise:
 *
 *  • TREINO (câmera fixa, um atleta): calibra a escala (altura ou fita) e mede
 *    velocidade e potência em m/s, em relação ao chão.
 *
 *  • LUTA / CÂMERA NA MÃO (dois lutadores): separa e acompanha os dois lutadores,
 *    você indica quem é o atleta, e a velocidade é medida em relação ao quadril de
 *    cada lutador, com a escala acompanhando o tamanho do corpo na imagem. Compensa
 *    câmera na mão, panorâmica e zoom, com menos precisão que o modo treino.
 *
 * ARQUITETURA HÍBRIDA: esta página só cuida da interface. O processamento do vídeo
 * (poses, rastreamento, calibração, cinemática, golpes e potência) roda na API Python
 * (backend/, FastAPI + OpenCV + MediaPipe); veja src/api/backend.js. O vídeo é enviado
 * ao servidor apenas para a extração e apagado em seguida (nunca fica armazenado). Só as
 * métricas dos golpes vão para o banco (Supabase), quando o treinador clica em Salvar.
 */

import { getAthlete } from "../data/athletesRepo.js";
import { saveSession } from "../data/sessionsRepo.js";
import { extractPoses, analyzeTraining, analyzeFight, discardSeries, athleteForApi } from "../api/backend.js";
import { h, field, notice, parseNumber, formatNumber, withBusy } from "../ui.js";

const STRIKE_TYPES = [
  "jab",
  "direto (cross)",
  "soco reto",
  "gancho/soco curvo",
  "teep (chute frontal)",
  "chute circular",
  "joelhada",
];

const TRAINING_TYPES = [
  ["bag", "Saco de pancada"],
  ["pads", "Manopla"],
  ["shadow", "Sombra"],
  ["sparring", "Sparring"],
  ["fight", "Luta"],
];

const FIGHTER_COLORS = ["#ff3b30", "#1d9bf0"];
const FIGHTER_COLOR_NAMES = ["vermelho", "azul"];

const SEGMENT_PT = { wrist: "mão", ankle: "pé", knee: "joelho" };
const SIDE_PT = { left: "esquerda", right: "direita" };
const limbLabel = (s) => `${SEGMENT_PT[s.segment] ?? s.segment} ${SIDE_PT[s.side] ?? s.side}`;

function fmtTime(t) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

function fmtDuration(seconds) {
  if (!Number.isFinite(seconds)) return "?";
  if (seconds < 90) return `${Math.round(seconds)} s`;
  return `${Math.round(seconds / 60)} min`;
}

/** Número formatado, ou "–" quando não existe (ex.: potência do adversário). */
const fmt = (n, digits = 0) => (Number.isFinite(n) ? formatNumber(n, digits) : "–");

export async function render(container, { params }) {
  if (!params[0]) throw new Error("Atleta não informado. Volte e escolha um atleta.");
  const athlete = await getAthlete(params[0]);

  /* ---------------- estado ---------------- */
  let previewUrl = null;
  let file = null;
  let marking = false;
  let refPoints = []; // pontos da fita, em pixels do vídeo (modo treino)
  let overlayBoxes = []; // caixas dos lutadores na escolha do atleta (modo luta)
  let result = null; // { series, cal, strikes, rate, warnings, model, mode, ... }
  let abort = null;
  let saved = false;

  const isFight = () => modeSelect.value === "fight";

  /* ---------------- vídeo, fita de referência e caixas ---------------- */
  const preview = h("video", { class: "preview", controls: true, playsinline: true, muted: true });
  const overlay = h("canvas", { class: "overlay" });
  const fileInput = h("input", { type: "file", accept: "video/*" });
  const videoInfo = h("p", { class: "muted" }, "Escolha o arquivo de vídeo do treino ou da luta.");

  const refLength = h("input", { type: "text", inputmode: "decimal", value: "1" });
  const refInfo = h("p", { class: "muted" });
  const markBtn = h(
    "button",
    {
      type: "button",
      onClick: () => {
        marking = !marking;
        overlay.classList.toggle("marking", marking);
        markBtn.textContent = marking ? "Terminar marcação" : "Marcar fita de referência";
        if (marking) preview.pause();
      },
    },
    "Marcar fita de referência"
  );
  const clearBtn = h(
    "button",
    {
      type: "button",
      class: "link",
      onClick: () => {
        refPoints = [];
        drawOverlay();
        updateRefInfo();
      },
    },
    "Limpar marcação"
  );
  const refSection = h(
    "div",
    { class: "stack" },
    h("div", { class: "row-actions" }, markBtn, clearBtn),
    refInfo,
    field("Comprimento da fita (m)", refLength)
  );

  function updateRefInfo() {
    refInfo.textContent =
      refPoints.length === 0
        ? "Opcional, mas deixa a velocidade mais precisa: pause no começo do vídeo, clique em \"Marcar\" e depois nas duas pontas da fita. Sem isso, a escala vem da altura do atleta (menos precisa)."
        : refPoints.length === 1
        ? "Agora clique na outra ponta da fita."
        : "Fita marcada. Confira se o comprimento abaixo está correto.";
  }

  function drawOverlay() {
    overlay.width = preview.clientWidth;
    overlay.height = preview.clientHeight;
    const ctx = overlay.getContext("2d");
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    if (!preview.videoWidth) return;
    const sx = overlay.width / preview.videoWidth;
    const sy = overlay.height / preview.videoHeight;

    ctx.strokeStyle = "#ffd21f";
    ctx.fillStyle = "#ffd21f";
    ctx.lineWidth = 3;
    if (refPoints.length === 2) {
      ctx.beginPath();
      ctx.moveTo(refPoints[0].x * sx, refPoints[0].y * sy);
      ctx.lineTo(refPoints[1].x * sx, refPoints[1].y * sy);
      ctx.stroke();
    }
    for (const p of refPoints) {
      ctx.beginPath();
      ctx.arc(p.x * sx, p.y * sy, 6, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const b of overlayBoxes) {
      const x = b.box.x0 * sx;
      const y = b.box.y0 * sy;
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y, (b.box.x1 - b.box.x0) * sx, (b.box.y1 - b.box.y0) * sy);
      ctx.fillStyle = b.color;
      ctx.fillRect(x, y, 30, 26);
      ctx.fillStyle = "#fff";
      ctx.font = "bold 18px sans-serif";
      ctx.fillText(b.label, x + 8, y + 19);
    }
  }

  overlay.addEventListener("click", (e) => {
    if (!marking || !preview.videoWidth) return;
    const r = overlay.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * preview.videoWidth;
    const y = ((e.clientY - r.top) / r.height) * preview.videoHeight;
    if (refPoints.length >= 2) refPoints = [];
    refPoints.push({ x, y });
    drawOverlay();
    updateRefInfo();
  });
  preview.addEventListener("loadedmetadata", () => {
    videoInfo.textContent = `${preview.videoWidth}×${preview.videoHeight}, duração ${fmtDuration(preview.duration)}.`;
    drawOverlay();
  });
  window.addEventListener("resize", drawOverlay);

  fileInput.addEventListener("change", () => {
    file = fileInput.files[0] ?? null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = file ? URL.createObjectURL(file) : null;
    preview.src = previewUrl ?? "";
    refPoints = [];
    overlayBoxes = [];
    result = null;
    saved = false;
    resultsBox.replaceChildren();
    pickerBox.replaceChildren();
    updateRefInfo();
    drawOverlay();
  });

  /* ---------------- modo e ajustes ---------------- */
  const modeSelect = h(
    "select",
    { onChange: () => applyMode() },
    h("option", { value: "training" }, "Treino: câmera fixa, um atleta"),
    h("option", { value: "fight" }, "Luta ou câmera na mão: dois lutadores")
  );
  const modeHint = h("p", { class: "muted" });

  const trainingType = h("select", {}, ...TRAINING_TYPES.map(([v, label]) => h("option", { value: v }, label)));
  const poseModel = h(
    "select",
    {},
    h("option", { value: "lite" }, "Rápido (lite)"),
    h("option", { value: "full" }, "Equilibrado (full)"),
    h("option", { value: "heavy", selected: true }, "Mais preciso (heavy)")
  );
  const startInput = h("input", { type: "text", inputmode: "decimal", placeholder: "0" });
  const endInput = h("input", { type: "text", inputmode: "decimal", placeholder: "fim do vídeo" });
  const startHint = h("span", { class: "field-hint" });
  const fpsInput = h("input", { type: "text", inputmode: "decimal", placeholder: "automático" });
  const distanceInput = h("input", { type: "text", inputmode: "decimal", placeholder: "ex.: 3,5" });
  const notesInput = h("input", { type: "text", maxlength: 300 });

  const cameraMode = h(
    "select",
    {},
    h("option", { value: "handheld" }, "Na mão (ou movimentando)"),
    h("option", { value: "fixed" }, "Fixa em tripé")
  );
  const opponentHeight = h("input", { type: "text", inputmode: "decimal", placeholder: "175" });
  const fightFields = h(
    "div",
    { class: "grid-2" },
    field("Câmera", cameraMode),
    field("Altura do adversário (cm)", opponentHeight, "Opcional. Melhora a escala dele; sem isso, usamos 175 cm. O adversário não é identificado nem recebe índice de potência.")
  );
  const startField = h("label", { class: "field" }, h("span", { class: "field-label" }, "Início do trecho (s)"), startInput, startHint);

  function applyMode() {
    const fight = isFight();
    refSection.hidden = fight;
    fightFields.hidden = !fight;
    trainingType.value = fight ? "fight" : "bag";
    poseModel.value = fight ? "full" : "heavy";
    modeHint.textContent = fight
      ? "Para luta, sparring ou vídeos com câmera na mão. Detecta os dois lutadores e você indica qual é o atleta. As velocidades são relativas ao quadril de cada um (escala pelo tamanho do tronco, incerteza de 10 a 15%): servem para comparar golpes e ritmo, e não substituem a medição em m/s do modo treino."
      : "Para treino com câmera fixa e um único atleta (saco, manopla, sombra). Mede em m/s em relação ao chão. Pede um trecho de 2 s com o atleta parado em pé, ou a fita de referência.";
    startHint.textContent = fight
      ? "Para rounds longos, analise por partes."
      : "O atleta deve estar parado em pé nos 2 primeiros segundos do trecho.";
  }

  /* ---------------- andamento ---------------- */
  const progress = h("progress", { max: "1", value: "0", hidden: true });
  const progressText = h("p", { class: "muted", "aria-live": "polite" });
  const message = h("div", { "aria-live": "polite" });
  const cancelBtn = h("button", { type: "button", hidden: true, onClick: () => abort?.abort() }, "Cancelar");
  const runBtn = h("button", { class: "primary", type: "button", onClick: () => runAnalysis() }, "Analisar vídeo");
  const pickerBox = h("div", { "aria-live": "polite" });
  const resultsBox = h("div", {});

  function seekPreview(t) {
    return new Promise((resolve) => {
      preview.addEventListener("seeked", () => resolve(), { once: true });
      preview.currentTime = t;
    });
  }

  /** Mostra os lutadores no vídeo e espera o treinador dizer qual é o atleta. */
  async function chooseAthlete(extraction) {
    const tracks = extraction.tracks;
    preview.pause();
    await seekPreview(extraction.previewTime ?? 0);
    overlayBoxes = extraction.boxes.map((b) => ({ label: b.label, color: FIGHTER_COLORS[b.colorIndex % 2], box: b.box }));
    drawOverlay();
    preview.scrollIntoView({ block: "nearest", behavior: "smooth" });

    return new Promise((resolve) => {
      const done = (id) => {
        overlayBoxes = [];
        drawOverlay();
        pickerBox.replaceChildren();
        resolve(id);
      };
      pickerBox.replaceChildren(
        h(
          "div",
          { class: "panel stack" },
          h("h3", {}, `Qual é ${athlete.name}?`),
          h("p", { class: "muted" }, "Os lutadores estão marcados no vídeo. Escolha qual deles é o atleta; o outro será analisado como adversário."),
          h(
            "div",
            { class: "row-actions" },
            ...tracks.map((tr, k) =>
              h("button", { type: "button", class: "primary", onClick: () => done(tr.id) }, `Lutador ${tr.label} (${FIGHTER_COLOR_NAMES[k % 2]})`)
            ),
            h("button", { type: "button", class: "link", onClick: () => done(null) }, "Cancelar")
          )
        )
      );
    });
  }

  async function runAnalysis() {
    message.replaceChildren();
    resultsBox.replaceChildren();
    pickerBox.replaceChildren();
    result = null;
    saved = false;

    if (!file) return message.replaceChildren(notice("Escolha um vídeo primeiro.", "error"));
    if (marking) overlay.classList.remove("marking");
    marking = false;
    markBtn.textContent = "Marcar fita de referência";

    const fight = isFight();
    const refLen = parseNumber(refLength.value);
    if (!fight) {
      if (refPoints.length === 1) return message.replaceChildren(notice("Termine de marcar a fita (falta uma ponta) ou limpe a marcação.", "error"));
      if (refPoints.length === 2 && !(refLen > 0)) return message.replaceChildren(notice("Informe o comprimento da fita em metros.", "error"));
    }

    const startTime = startInput.value ? parseNumber(startInput.value) : undefined;
    const endTime = endInput.value ? parseNumber(endInput.value) : undefined;
    const fps = fpsInput.value ? parseNumber(fpsInput.value) : undefined;
    for (const [v, nome] of [[startTime, "início"], [endTime, "fim"], [fps, "FPS"]]) {
      if (v !== undefined && !(v >= 0)) return message.replaceChildren(notice(`Valor inválido em ${nome}.`, "error"));
    }
    const oppHeightCm = opponentHeight.value ? parseNumber(opponentHeight.value) : undefined;
    if (fight && oppHeightCm !== undefined && !(oppHeightCm >= 100 && oppHeightCm <= 230)) {
      return message.replaceChildren(notice("Altura do adversário inválida: informe em cm (ex.: 175).", "error"));
    }

    abort = new AbortController();
    runBtn.disabled = true;
    cancelBtn.hidden = false;
    progress.hidden = false;
    progress.value = 0;
    let phase = "";
    let phaseStart = performance.now();
    let seriesId = null;

    try {
      progressText.textContent = "Enviando o vídeo ao servidor de análise...";
      const model = poseModel.value;
      const extraction = await extractPoses(
        file,
        { mode: fight ? "fight" : "training", model, fps, startTime, endTime },
        {
          signal: abort.signal,
          onProgress: (p, stage) => {
            if (stage !== phase) {
              phase = stage;
              phaseStart = performance.now();
            }
            progress.value = p;
            const elapsed = (performance.now() - phaseStart) / 1000;
            const eta = p > 0.03 ? (elapsed * (1 - p)) / p : NaN;
            progressText.textContent =
              `${stage}: ${Math.round(p * 100)}%` + (Number.isFinite(eta) ? `, faltam cerca de ${fmtDuration(eta)}.` : ".");
          },
        }
      );
      seriesId = extraction.seriesId;

      result = fight ? await analyzeFightFlow(extraction, model, oppHeightCm) : await analyzeTrainingFlow(extraction, model, refLen);
      renderResults();
    } catch (err) {
      const aborted = err.name === "AbortError";
      message.replaceChildren(notice(aborted ? "Análise cancelada." : err.message || "Erro na análise do vídeo.", aborted ? "info" : "error"));
    } finally {
      if (seriesId) discardSeries(seriesId); // a série extraída não é mais necessária no servidor
      runBtn.disabled = false;
      cancelBtn.hidden = true;
      progress.hidden = true;
      progressText.textContent = "";
      abort = null;
    }
  }

  /** Converte a resposta da API no formato usado pela tela de resultados e por saveSession. */
  function toResult(res, model) {
    return {
      series: res.series,
      cal: res.calibration,
      strikes: res.strikes,
      summary: res.summary,
      rate: res.detectionRate,
      warnings: res.warnings,
      model,
      mode: res.mode,
      cameraMode: res.cameraMode,
      opponentHeightM: res.opponentHeightM ?? undefined,
      hasOpponent: Boolean(res.hasOpponent),
      analysisVersion: res.analysisVersion,
    };
  }

  /* ---------------- modo treino (calibração, golpes e potência calculados na API) ---------------- */
  async function analyzeTrainingFlow(extraction, model, refLen) {
    progressText.textContent = "Calculando velocidades e golpes...";
    const reference = refPoints.length === 2 ? { p1: refPoints[0], p2: refPoints[1], lengthM: refLen } : undefined;
    const res = await analyzeTraining(
      extraction.seriesId,
      { athlete: athleteForApi(athlete), reference, trainingType: trainingType.value },
      abort?.signal
    );
    return toResult(res, model);
  }

  /* ---------------- modo luta (rastreamento e golpes dos dois lutadores na API) ---------------- */
  async function analyzeFightFlow(extraction, model, oppHeightCm) {
    progressText.textContent = "Escolha qual lutador é o atleta.";
    const chosen = await chooseAthlete(extraction);
    if (chosen === null) throw new DOMException("Análise cancelada", "AbortError");

    progressText.textContent = "Calculando golpes dos dois lutadores...";
    const res = await analyzeFight(
      extraction.seriesId,
      {
        athlete: athleteForApi(athlete),
        trackId: chosen,
        opponentHeightM: oppHeightCm ? oppHeightCm / 100 : undefined,
        cameraMode: cameraMode.value,
      },
      abort?.signal
    );
    return toResult(res, model);
  }

  /* ---------------- resultados ---------------- */
  function playStrike(s) {
    preview.currentTime = Math.max(0, s.tStart - 0.3);
    preview.playbackRate = 0.25;
    preview.scrollIntoView({ block: "nearest", behavior: "smooth" });
    preview.play();
    const stop = () => {
      if (preview.currentTime >= s.tEnd + 0.3) {
        preview.pause();
        preview.playbackRate = 1;
        preview.removeEventListener("timeupdate", stop);
      }
    };
    preview.addEventListener("timeupdate", stop);
  }

  function strikeRow(s, fight) {
    const typeSelect = h(
      "select",
      {
        "aria-label": "Tipo do golpe",
        onChange: (e) => {
          s.manualType = e.target.value === s.type ? null : e.target.value;
        },
      },
      ...STRIKE_TYPES.map((t) => h("option", { value: t, selected: t === s.type }, t))
    );
    const fp = h("input", {
      type: "checkbox",
      "aria-label": "Falso positivo",
      onChange: (e) => {
        s.falsePositive = e.target.checked;
        row.classList.toggle("discarded", s.falsePositive);
      },
    });
    const opp = s.fighter === "opponent";
    const target =
      s.nearTarget === null || s.nearTarget === undefined
        ? "–"
        : h("span", { title: `${formatNumber(s.targetProximity, 2)} comprimentos de tronco do adversário` }, s.nearTarget ? "perto" : "longe");

    const row = h(
      "tr",
      { class: opp ? "opp" : "" },
      h("td", { class: "num" }, s.id),
      fight ? h("td", {}, opp ? "Adversário" : "Atleta") : null,
      h("td", {}, h("button", { class: "link", type: "button", onClick: () => playStrike(s) }, fmtTime(s.tPeak))),
      h("td", {}, typeSelect),
      h("td", {}, limbLabel(s)),
      h("td", { class: "num" }, fmt(s.peakSpeed, 1)),
      h("td", { class: "num" }, fmt(s.power?.momentum, 1)),
      h("td", { class: "num" }, fmt(s.power?.kineticEnergyJ, 0)),
      fight ? h("td", {}, target) : null,
      h("td", {}, s.flags.length ? h("span", { class: "flag" }, s.flags.join(", ").replaceAll("_", " ")) : ""),
      h("td", {}, fp)
    );
    return row;
  }

  function summaryTable(summary, title) {
    const rows = Object.entries(summary ?? {}).map(([type, v]) =>
      h(
        "tr",
        {},
        h("td", {}, type),
        h("td", { class: "num" }, v.count),
        h("td", { class: "num" }, fmt(v.meanPeakSpeed, 1)),
        h("td", { class: "num" }, fmt(v.maxPeakSpeed, 1)),
        h("td", { class: "num" }, fmt(v.meanMomentum, 1))
      )
    );
    if (!rows.length) return h("p", { class: "muted" }, `${title}: nenhum golpe confiável para resumir.`);
    return h(
      "div",
      { class: "table-wrap" },
      title ? h("h3", {}, title) : null,
      h(
        "table",
        {},
        h("thead", {}, h("tr", {}, ...["Tipo", "Qtde", "Vel. média (m/s)", "Vel. máx (m/s)", "Momentum médio"].map((t) => h("th", {}, t)))),
        h("tbody", {}, ...rows)
      )
    );
  }

  function renderResults() {
    const { series, cal, strikes, rate, warnings, mode, summary } = result;
    const fight = mode === "fight";
    const mine = strikes.filter((s) => s.fighter !== "opponent");
    const theirs = strikes.filter((s) => s.fighter === "opponent");
    const valid = mine.filter((s) => !s.flags.length).length;
    const minutes = series.duration / 60;
    const scaleLabel = cal.method === "reference" ? "fita" : cal.method === "height" ? "altura" : "corpo";

    const saveMsg = h("div", { "aria-live": "polite" });
    const saveBtn = h("button", { class: "primary", type: "button" }, "Salvar sessão");
    saveBtn.addEventListener("click", () =>
      withBusy(saveBtn, async () => {
        if (saved) return;
        try {
          const sessionId = await saveSession({
            athlete,
            series,
            calibration: cal,
            strikes,
            detectionRate: rate,
            warnings,
            trainingType: trainingType.value,
            cameraDistanceM: distanceInput.value ? parseNumber(distanceInput.value) : undefined,
            poseModel: result.model,
            analysisVersion: result.analysisVersion,
            notes: notesInput.value.trim() || undefined,
            analysisMode: fight ? "two_fighters" : "single",
            cameraMode: result.cameraMode,
            opponentHeightM: result.opponentHeightM,
          });
          saved = true;
          saveBtn.disabled = true;
          saveMsg.replaceChildren(
            notice("Sessão salva.", "success"),
            h("a", { href: `#/dashboard/${athlete.id}` }, "Ver evolução do atleta"),
            h("span", {}, ` (código ${sessionId.slice(0, 8)})`)
          );
        } catch (err) {
          saveMsg.replaceChildren(notice(err.message, "error"));
        }
      })
    );

    const headers = ["#", fight ? "Lutador" : null, "Tempo", "Tipo", "Membro", "m/s", "Momentum", "Energia (J)", fight ? "Alvo" : null, "Avisos", "Falso +"].filter(Boolean);

    resultsBox.replaceChildren(
      h(
        "section",
        { class: "panel stack" },
        h("h2", {}, "Resultado"),
        ...warnings.map((w) => notice(w, "info")),
        h(
          "div",
          { class: "stats" },
          h("div", { class: "stat" }, h("strong", {}, mine.length), fight ? "golpes do atleta" : "golpes detectados"),
          fight && result.hasOpponent ? h("div", { class: "stat" }, h("strong", {}, theirs.length), "golpes do adversário") : null,
          h("div", { class: "stat" }, h("strong", {}, fmt(minutes > 0 ? valid / minutes : 0, 1)), "golpes do atleta por minuto (confiáveis)"),
          h("div", { class: "stat" }, h("strong", {}, `${Math.round(rate * 100)}%`), fight ? "do vídeo com o atleta acompanhado" : "quadros com atleta detectado"),
          h("div", { class: "stat" }, h("strong", {}, `±${fmt(cal.uncertaintyPct, 0)}%`), `incerteza da escala (${scaleLabel})`)
        ),
        ...cal.warnings.map((w) => notice(w, "info")),
        summaryTable(summary?.athlete, fight ? "Atleta" : null),
        fight && result.hasOpponent ? summaryTable(summary?.opponent, "Adversário") : null,
        h("h3", {}, "Golpes, um a um"),
        h("p", { class: "muted" }, "Clique no tempo para rever o golpe em câmera lenta. Corrija o tipo ou marque falso positivo: isso mede a taxa de acerto do detector."),
        h(
          "div",
          { class: "table-wrap" },
          h(
            "table",
            {},
            h("thead", {}, h("tr", {}, ...headers.map((t) => h("th", {}, t)))),
            h("tbody", {}, ...strikes.map((s) => strikeRow(s, fight)))
          )
        ),
        saveBtn,
        saveMsg
      )
    );
  }

  /* ---------------- montagem da página ---------------- */
  updateRefInfo();
  applyMode();

  container.replaceChildren(
    h(
      "div",
      { class: "analyze" },
      h("div", {}, h("a", { href: "#/athletes" }, "← Atletas"), h("h1", {}, `Analisar ${athlete.name}`)),
      h("section", { class: "panel stack" }, h("h2", {}, "Tipo de análise"), field("Modo", modeSelect), modeHint),
      h(
        "section",
        { class: "panel stack" },
        h("h2", {}, "1. Vídeo"),
        field("Arquivo de vídeo", fileInput, "O vídeo é enviado ao servidor de análise só para extrair os movimentos e é apagado em seguida; não fica armazenado. Quanto maior o fps (60, 120, 240), melhor a medição da velocidade."),
        videoInfo,
        h("div", { class: "video-wrap" }, preview, overlay),
        pickerBox,
        refSection
      ),
      h(
        "section",
        { class: "panel stack" },
        h("h2", {}, "2. Ajustes"),
        h(
          "div",
          { class: "grid-2" },
          field("Tipo de treino", trainingType),
          field("Precisão da pose", poseModel, "O modo preciso é mais lento. Em luta (dois lutadores), o equilibrado costuma bastar."),
          startField,
          field("Fim do trecho (s)", endInput),
          field("FPS do vídeo", fpsInput, "Deixe automático; informe só se o resultado parecer errado."),
          field("Distância da câmera (m)", distanceInput),
          field("Observações", notesInput)
        ),
        fightFields,
        h("div", { class: "row-actions" }, runBtn, cancelBtn),
        progress,
        progressText,
        message
      ),
      resultsBox
    )
  );

  /* limpeza ao sair da página */
  return () => {
    abort?.abort();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    window.removeEventListener("resize", drawOverlay);
  };
}
