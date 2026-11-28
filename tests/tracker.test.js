import test from "node:test";
import assert from "node:assert/strict";
import { trackFighters, trackToSeries, facingFromOpponent, annotateTargetProximity, bestPreviewIndex } from "../src/vision/tracker.js";
import { detectStrikes } from "../src/vision/strikeDetector.js";
import { addPowerMetrics } from "../src/vision/powerIndex.js";
import { makeFight } from "./helpers.js";

const THR = { hand: 2.2, foot: 2.8, knee: 2.0 };

function setup(opts) {
  const { series, truth } = makeFight(opts);
  const { tracks } = trackFighters(series);
  const pure = {};
  for (const tr of tracks) {
    const c = { A: 0, B: 0 };
    tr.poseIdx.forEach((k, i) => {
      if (k >= 0) c[truth[i][k]]++;
    });
    pure[tr.id] = c;
  }
  const ath = tracks.find((t) => pure[t.id].A > pure[t.id].B);
  const opp = tracks.find((t) => t !== ath);
  return { series, truth, tracks, pure, ath, opp };
}

test("o rastreamento mantém a identidade de cada lutador (pan, zoom, ordem embaralhada, falhas)", () => {
  const { tracks, pure, series } = setup();
  assert.equal(tracks.length, 2);
  for (const c of Object.values(pure)) {
    assert.equal(Math.min(c.A, c.B), 0, "uma trilha misturou as duas pessoas");
    assert.ok(Math.max(c.A, c.B) > 0.85 * series.frames.length);
  }
});

test("a direção de cada lutador vem da posição do adversário", () => {
  const { series, ath, opp } = setup();
  const sa = trackToSeries(series, ath);
  const so = trackToSeries(series, opp);
  const fa = facingFromOpponent(sa, so);
  const fo = facingFromOpponent(so, sa);
  assert.ok(fa.filter((v) => v === 1).length / fa.length > 0.95);
  assert.ok(fo.filter((v) => v === -1).length / fo.length > 0.95);
});

test("modo corpo: acha os 5 golpes do atleta, com velocidade ~4,7 m/s, apesar da câmera na mão", () => {
  const { series, ath, opp } = setup();
  const sa = trackToSeries(series, ath);
  const so = trackToSeries(series, opp);
  const r = detectStrikes(sa, { bodyFrame: { heightM: 1.8 }, facingByFrame: facingFromOpponent(sa, so), thresholds: THR });
  const tipos = r.strikes.map((s) => s.type);
  assert.equal(tipos.filter((t) => t === "jab").length, 4);
  assert.equal(tipos.filter((t) => t === "direto (cross)").length, 1);
  assert.equal(tipos.length, 5);
  for (const s of r.strikes) assert.ok(s.peakSpeed > 3.9 && s.peakSpeed < 5.3, `pico ${s.peakSpeed}`);
});

test("adversário: o chute circular é detectado e o PASSO rápido (sobe 8 cm) é descartado", () => {
  const { series, ath, opp } = setup();
  const sa = trackToSeries(series, ath);
  const so = trackToSeries(series, opp);
  const r = detectStrikes(so, { bodyFrame: { heightM: 1.75 }, stance: "unknown", facingByFrame: facingFromOpponent(so, sa), fighter: "opponent", thresholds: THR });
  assert.deepEqual(r.strikes.map((s) => s.type), ["chute circular"]);
  assert.ok(r.meta.discardedSteps >= 1, "o passo deveria ter sido descartado pelo filtro de subida do pé");
});

test("proximidade do alvo e índices de potência são calculados", () => {
  const { series, ath, opp } = setup();
  const sa = trackToSeries(series, ath);
  const so = trackToSeries(series, opp);
  const r = detectStrikes(sa, { bodyFrame: { heightM: 1.8 }, facingByFrame: facingFromOpponent(sa, so), thresholds: THR });
  const comPotencia = addPowerMetrics(r.strikes, { massKg: 75, sex: "male" });
  const comAlvo = annotateTargetProximity(comPotencia, sa, so);
  for (const s of comAlvo) {
    assert.ok(Number.isFinite(s.targetProximity));
    assert.ok(s.power.momentum > 0);
  }
  assert.ok(Number.isInteger(bestPreviewIndex(series, setup().tracks)));
});
