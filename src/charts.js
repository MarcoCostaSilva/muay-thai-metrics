/**
 * charts.js
 * ---------------------------------------------------------------
 * Gráfico de linhas em SVG puro (sem biblioteca, sem custo, sem dependência).
 *
 * lineChart({
 *   categories: ["12/10", "19/10", ...],          // um rótulo por sessão (eixo x)
 *   series: [{ name: "jab", cls: "s1",
 *              points: [{ x: 0, y: 7.9 }, { x: 2, y: 8.3 }] }],   // x = índice da categoria
 *   yFormat: (v) => v.toFixed(1),
 *   ariaLabel: "Velocidade média por sessão",
 * })  ->  elemento <svg> (ou null se não houver dados)
 *
 * Sessões em que a série não tem valor ficam como "buraco" na linha.
 * Cada ponto tem um <title> (aparece ao passar o mouse ou ao tocar).
 * As cores vêm das classes CSS (.s1 ... .s6, .total) em styles.css.
 */

const NS = "http://www.w3.org/2000/svg";

function el(tag, attrs = {}, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) node.setAttribute(k, v);
  for (const c of children.flat()) if (c != null) node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return node;
}

/** Marcas "redondas" para o eixo y (ex.: 6, 7, 8, 9, 10). */
export function niceTicks(min, max, count = 5) {
  if (min === max) {
    const d = Math.abs(min) * 0.1 || 1;
    min -= d;
    max += d;
  }
  const raw = (max - min) / (count - 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const n = Math.round((end - start) / step);
  return Array.from({ length: n + 1 }, (_, i) => Number((start + i * step).toFixed(10)));
}

export function lineChart({ categories, series, yFormat = (v) => String(v), ariaLabel = "Gráfico" }) {
  const values = series.flatMap((s) => s.points.map((p) => p.y)).filter(Number.isFinite);
  if (!values.length || !categories.length) return null;

  const W = 720;
  const H = 320;
  const m = { l: 56, r: 16, t: 16, b: 40 };
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;

  const ticks = niceTicks(Math.min(...values), Math.max(...values));
  const y0 = ticks[0];
  const y1 = ticks[ticks.length - 1];
  const n = categories.length;
  const X = (i) => m.l + ((i + 0.5) * pw) / n;
  const Y = (v) => m.t + ph - ((v - y0) / (y1 - y0)) * ph;

  const svg = el("svg", { class: "chart", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": ariaLabel });

  // grade e marcas do eixo y
  for (const t of ticks) {
    svg.append(
      el("line", { class: "grid", x1: m.l, x2: W - m.r, y1: Y(t), y2: Y(t) }),
      el("text", { class: "tick", x: m.l - 8, y: Y(t) + 4, "text-anchor": "end" }, yFormat(t))
    );
  }

  // rótulos do eixo x (no máximo ~8, para não encavalar)
  const every = Math.ceil(n / 8);
  categories.forEach((c, i) => {
    if (i % every !== 0 && i !== n - 1) return;
    svg.append(el("text", { class: "tick", x: X(i), y: H - m.b + 22, "text-anchor": "middle" }, c));
  });

  // linhas e pontos
  for (const s of series) {
    const pts = [...s.points].sort((a, b) => a.x - b.x);
    let d = "";
    let prev = null;
    for (const p of pts) {
      d += prev !== null && p.x === prev + 1 ? ` L${X(p.x)} ${Y(p.y)}` : ` M${X(p.x)} ${Y(p.y)}`;
      prev = p.x;
    }
    const group = el("g", { class: `series ${s.cls}` });
    group.append(el("path", { class: "line", d: d.trim() }));
    for (const p of pts) {
      group.append(el("circle", { class: "dot", cx: X(p.x), cy: Y(p.y), r: 4 }, el("title", {}, `${s.name}, ${categories[p.x]}: ${yFormat(p.y)}`)));
    }
    svg.append(group);
  }
  return svg;
}
