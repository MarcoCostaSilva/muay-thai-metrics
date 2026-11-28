import test from "node:test";
import assert from "node:assert/strict";
import { calibrateFromReference, calibrateFromHeight, calibrate } from "../src/vision/calibration.js";
import { trackFighters, trackToSeries } from "../src/vision/tracker.js";
import { makeFight } from "./helpers.js";

function athleteSeriesFixed() {
  const { series, truth } = makeFight({ pan: 0, zoomGain: 0, dropout: false }); // escala conhecida: 250 px/m
  const { tracks } = trackFighters(series);
  const tr = tracks.find((t) => t.poseIdx.every((k, i) => k < 0 || truth[i][k] === "A"));
  return trackToSeries(series, tr);
}

test("fita de referência: 1 m em 500 px => 0,002 m/px", () => {
  const c = calibrateFromReference({ x: 100, y: 900 }, { x: 600, y: 900 }, 1);
  assert.ok(Math.abs(c.metersPerPixel - 0.002) < 1e-12);
  assert.equal(c.method, "reference");
});

test("fita: pontos muito próximos são recusados", () => {
  assert.throws(() => calibrateFromReference({ x: 0, y: 0 }, { x: 5, y: 0 }, 1));
});

test("altura: escala dentro de 5% (razão antropométrica aproximada)", () => {
  const c = calibrateFromHeight(athleteSeriesFixed(), 1.8);
  assert.equal(c.method, "height");
  assert.ok(Math.abs(c.metersPerPixel - 1 / 250) / (1 / 250) < 0.05, `escala ${c.metersPerPixel}`);
});

test("altura: sem corpo inteiro nos primeiros segundos dá erro claro", () => {
  const s = athleteSeriesFixed();
  const quebrado = { ...s, frames: s.frames.map(() => null) };
  assert.throws(() => calibrateFromHeight(quebrado, 1.8), /detectado/);
});

test("calibrate(): a fita vence a altura e confere a coerência entre as duas", () => {
  const s = athleteSeriesFixed();
  const c = calibrate(s, { heightM: 1.8, reference: { p1: { x: 0, y: 900 }, p2: { x: 250, y: 900 }, lengthM: 1 } });
  assert.equal(c.method, "reference");
  assert.ok(c.crossCheckDiffPct < 8);
});
