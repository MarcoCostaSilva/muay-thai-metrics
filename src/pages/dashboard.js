/**
 * pages/dashboard.js  |  Rota: #/dashboard/<id do atleta>
 * ---------------------------------------------------------------
 * Evolução do atleta ao longo das sessões salvas:
 * velocidade, momentum, energia e ritmo de golpes por tipo, e o peso nas sessões
 * (para cruzar variação de peso com desempenho).
 *
 * Os gráficos só comparam sessões de forma justa se o setup de gravação for o
 * mesmo (ângulo, distância, fps, tipo de treino).
 */

import { getAthlete } from "../data/athletesRepo.js";
import { listSessions, getProgress, deleteSession } from "../data/sessionsRepo.js";
import { lineChart } from "../charts.js";
import { h, field, notice, formatNumber } from "../ui.js";

const TYPE_ORDER = ["jab", "direto (cross)", "gancho/soco curvo", "teep (chute frontal)", "chute circular", "joelhada"];

const TRAINING_LABEL = { bag: "Saco", pads: "Manopla", shadow: "Sombra", sparring: "Sparring", fight: "Luta" };
const SCALE_LABEL = { reference: "fita", height: "altura", body: "corpo (relativa)" };

const METRICS = {
  mean_peak_speed_ms: { label: "Velocidade de pico média (m/s)", digits: 1 },
  max_peak_speed_ms: { label: "Velocidade de pico máxima (m/s)", digits: 1 },
  mean_momentum: { label: "Momentum médio (kg·m/s)", digits: 1 },
  mean_energy_j: { label: "Energia cinética média (J)", digits: 0 },
  strikes_per_minute: { label: "Golpes por minuto", digits: 1 },
  strike_count: { label: "Quantidade de golpes", digits: 0 },
};
const SUMMABLE = new Set(["strikes_per_minute", "strike_count"]); // permitem uma linha "Total"

const fmtDay = (iso) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
const fmtDateTime = (iso) =>
  new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export async function render(container, { params }) {
  if (!params[0]) throw new Error("Atleta não informado. Volte e escolha um atleta.");
  const athlete = await getAthlete(params[0]);

  let sessionsAsc = [];
  let progress = [];
  let metric = "mean_peak_speed_ms";
  let training = "all";

  const body = h("div", {});
  container.replaceChildren(
    h(
      "div",
      { class: "analyze" },
      h(
        "div",
        {},
        h("a", { href: "#/athletes" }, "← Atletas"),
        h("h1", {}, `Evolução de ${athlete.name}`),
        h("p", {}, h("a", { class: "button primary", href: `#/analyze/${athlete.id}` }, "Analisar novo vídeo"))
      ),
      body
    )
  );

  async function load() {
    body.replaceChildren(h("p", { class: "muted" }, "Carregando..."));
    try {
      const [sessions, rows] = await Promise.all([listSessions(athlete.id), getProgress(athlete.id)]);
      sessionsAsc = [...sessions].sort((a, b) => new Date(a.recorded_at) - new Date(b.recorded_at));
      progress = rows;
      draw();
    } catch (err) {
      body.replaceChildren(notice(err.message, "error"));
    }
  }

  function draw() {
    if (!sessionsAsc.length) {
      body.replaceChildren(h("p", { class: "empty" }, "Nenhuma sessão salva ainda para este atleta."));
      return;
    }

    const totalStrikes = sessionsAsc.reduce((a, s) => a + s.strikeCount, 0);
    const topSpeed = Math.max(0, ...progress.map((r) => Number(r.max_peak_speed_ms) || 0));
    const versions = new Set(sessionsAsc.map((s) => s.analysis_version).filter(Boolean));
    const trainingTypes = new Set(sessionsAsc.map((s) => s.training_type));

    const metricSelect = h(
      "select",
      { onChange: (e) => ((metric = e.target.value), drawCharts()) },
      ...Object.entries(METRICS).map(([k, v]) => h("option", { value: k, selected: k === metric }, v.label))
    );
    const trainingSelect = h(
      "select",
      { onChange: (e) => ((training = e.target.value), drawCharts()) },
      h("option", { value: "all" }, "Todos os treinos"),
      ...[...trainingTypes].map((t) => h("option", { value: t, selected: t === training }, TRAINING_LABEL[t] ?? t))
    );

    chartBox = h("div", {});
    body.replaceChildren(
      h(
        "section",
        { class: "stats panel" },
        h("div", { class: "stat" }, h("strong", {}, sessionsAsc.length), "sessões salvas"),
        h("div", { class: "stat" }, h("strong", {}, totalStrikes), "golpes registrados"),
        h("div", { class: "stat" }, h("strong", {}, formatNumber(topSpeed, 1)), "maior velocidade de pico (m/s)")
      ),
      sessionsAsc.some((s) => s.calibration_method === "body") && sessionsAsc.some((s) => s.calibration_method !== "body")
        ? notice("Há sessões em modo corpo (câmera na mão), cujas velocidades são relativas ao quadril. Não as compare diretamente com sessões de câmera fixa calibrada: filtre por tipo de treino.", "info")
        : null,
      versions.size > 1
        ? notice("Estas sessões foram analisadas com versões diferentes do código de análise. Ao comparar, considere que limiares ou fórmulas podem ter mudado.", "info")
        : null,
      h(
        "section",
        { class: "panel stack" },
        h("h2", {}, "Desempenho por sessão"),
        h("div", { class: "grid-2" }, field("Métrica", metricSelect), field("Tipo de treino", trainingSelect, trainingTypes.size > 1 ? "Compare sessões do mesmo tipo de treino." : null)),
        chartBox
      ),
      h("section", { class: "panel stack" }, h("h2", {}, "Peso do atleta nas sessões"), weightChart()),
      h("section", { class: "panel stack" }, h("h2", {}, "Sessões"), sessionsTable())
    );
    drawCharts();
  }

  let chartBox = null;

  function drawCharts() {
    const sess = training === "all" ? sessionsAsc : sessionsAsc.filter((s) => s.training_type === training);
    const idx = new Map(sess.map((s, i) => [s.id, i]));
    const m = METRICS[metric];

    const byType = new Map();
    const totals = new Map();
    for (const r of progress) {
      const i = idx.get(r.session_id);
      const v = Number(r[metric]);
      if (i === undefined || !Number.isFinite(v)) continue;
      if (!byType.has(r.type)) byType.set(r.type, []);
      byType.get(r.type).push({ x: i, y: v });
      totals.set(i, (totals.get(i) ?? 0) + v);
    }

    const types = [...byType.keys()].sort((a, b) => {
      const ia = TYPE_ORDER.indexOf(a);
      const ib = TYPE_ORDER.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    const series = types.map((t, k) => {
      const pos = TYPE_ORDER.indexOf(t);
      return { name: t, cls: `s${(pos === -1 ? k : pos) + 1}`, points: byType.get(t) };
    });
    if (SUMMABLE.has(metric) && types.length > 1) {
      series.push({ name: "Total", cls: "total", points: [...totals].map(([x, y]) => ({ x, y })) });
    }

    const svg = lineChart({
      categories: sess.map((s) => fmtDay(s.recorded_at)),
      series,
      yFormat: (v) => formatNumber(v, m.digits),
      ariaLabel: `${m.label} por sessão`,
    });

    chartBox.replaceChildren(
      svg ?? h("p", { class: "muted" }, "Sem dados confiáveis para esta combinação de filtros."),
      svg
        ? h(
            "div",
            { class: "legend" },
            ...series.map((s) => h("span", { class: `s ${s.cls}` }, h("span", { class: "swatch" }), s.name))
          )
        : null
    );
  }

  function weightChart() {
    const svg = lineChart({
      categories: sessionsAsc.map((s) => fmtDay(s.recorded_at)),
      series: [{ name: "Peso (kg)", cls: "total", points: sessionsAsc.map((s, i) => ({ x: i, y: Number(s.mass_kg_snapshot) })) }],
      yFormat: (v) => formatNumber(v, 1),
      ariaLabel: "Peso do atleta em cada sessão",
    });
    return svg ?? h("p", { class: "muted" }, "Sem dados de peso.");
  }

  function sessionsTable() {
    const rows = [...sessionsAsc].reverse().map((s) =>
      h(
        "tr",
        {},
        h("td", {}, fmtDateTime(s.recorded_at)),
        h("td", {}, TRAINING_LABEL[s.training_type] ?? s.training_type),
        h("td", { class: "num" }, s.strikeCount),
        h("td", { class: "num" }, formatNumber(s.mass_kg_snapshot, 1)),
        h("td", {}, `${SCALE_LABEL[s.calibration_method] ?? "?"}, ±${formatNumber(s.calibration_uncertainty_pct ?? 0, 0)}%`),
        h(
          "td",
          {},
          h(
            "button",
            {
              class: "link danger",
              type: "button",
              onClick: async () => {
                if (!confirm("Excluir esta sessão e todos os golpes dela? Não dá para desfazer.")) return;
                try {
                  await deleteSession(s.id);
                  await load();
                } catch (err) {
                  alert(err.message);
                }
              },
            },
            "Excluir"
          )
        )
      )
    );
    return h(
      "div",
      { class: "table-wrap" },
      h(
        "table",
        {},
        h("thead", {}, h("tr", {}, ...["Data", "Treino", "Golpes salvos", "Peso (kg)", "Escala", ""].map((t) => h("th", {}, t)))),
        h("tbody", {}, ...rows)
      )
    );
  }

  await load();
}
