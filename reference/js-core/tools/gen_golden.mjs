/**
 * Gera os resultados de REFERÊNCIA (golden) do núcleo JS para os testes de equivalência do Python.
 *
 *   cd reference/js-core && node tools/gen_golden.mjs
 *
 * Saída: backend/tests/fixtures/golden_js.json. Os dados de entrada vêm de tests/helpers.js
 * (geradores determinísticos); o Python tem um porte idêntico e recalcula tudo a partir dele.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { wristSeries, extensionFor, makeFight, MPP, bump, W, H } from "../tests/helpers.js";
import { LM } from "../src/vision/landmarks.js";
import { defaultWindow, smoothDerivatives, jointKinematics } from "../src/vision/kinematics.js";
import { calibrateFromReference, calibrateFromHeight, calibrate, heightRatioFromReference } from "../src/vision/calibration.js";
import { detectStrikes, estimateFacing, kickHeightLabel } from "../src/vision/strikeDetector.js";
import { effectiveMass, computePowerMetrics, addPowerMetrics, summarizeByType, fitImpactModels, predictImpactForce } from "../src/vision/powerIndex.js";
import { trackFighters, trackToSeries, facingFromOpponent, annotateTargetProximity, bestPreviewIndex, boxAt } from "../src/vision/tracker.js";

const out = {};
const nums = (a) => Array.from(a);

/** Soma de verificação da entrada: garante que Python e JS geraram os MESMOS dados sintéticos. */
function checksum(series) {
  let s = 0;
  let nulls = 0;
  const add = (lm) => lm.forEach((p) => p.forEach((v) => (s += v)));
  for (const f of series.frames) {
    if (!f) nulls++;
    else if (f.poses) f.poses.forEach((p) => add(p.landmarks));
    else add(f.landmarks);
  }
  return { sum: s, nulls, frames: series.frames.length };
}

/* 1. janela padrão */
out.defaultWindow = Object.fromEntries([24, 25, 30, 45, 60, 75, 90, 100, 120, 240, 480].map((f) => [f, defaultWindow(f)]));

/* 2. derivadas suavizadas (tempo irregular, com falhas) */
{
  const t = [];
  let acc = 0;
  let s = 7;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 120; i++) {
    acc += 0.008 + 0.004 * r();
    t.push(acc);
  }
  const v = t.map((x) => Math.cos(3 * x) + 0.02 * (r() - 0.5));
  v[30] = NaN;
  v[31] = NaN;
  v[77] = NaN;
  out.smooth = { t, v: v.map((x) => (Number.isFinite(x) ? x : null)), cases: {} };
  for (const [w, o] of [[5, 3], [7, 3], [9, 3], [15, 3], [9, 2]]) {
    const r2 = smoothDerivatives(t, v, w, o);
    out.smooth.cases[`${w},${o}`] = { value: nums(r2.value), d1: nums(r2.d1), d2: nums(r2.d2) };
  }
}

/* 3. séries de punho: cinemática e golpes */
out.wrist = {};
const wristCases = {
  clean240_fast_back: { fps: 240, strikes: [{ t0: 0.4, L: extensionFor(7.5, 0.12), dOut: 0.12, dBack: 0.08 }] },
  clean120_two: { fps: 120, duration: 1.6, strikes: [{ t0: 0.3, L: extensionFor(7.5, 0.12), dOut: 0.12, dBack: 0.12 }, { t0: 0.7, L: extensionFor(7.5, 0.12), dOut: 0.12, dBack: 0.12 }] },
  clean60: { fps: 60, strikes: [{ t0: 0.4, L: extensionFor(7.5, 0.12), dOut: 0.12, dBack: 0.3 }] },
  clean30: { fps: 30, strikes: [{ t0: 0.4, L: extensionFor(7.5, 0.12), dOut: 0.12, dBack: 0.3 }] },
  slow120: { fps: 120, strikes: [{ t0: 0.4, L: extensionFor(1, 0.4), dOut: 0.4, dBack: 0.4 }] },
  noisy240: { fps: 240, duration: 2.0, noisePx: 1.5, seed: 9, strikes: [{ t0: 0.4, L: extensionFor(8, 0.14), dOut: 0.14, dBack: 0.1 }, { t0: 1.1, L: extensionFor(6, 0.16), dOut: 0.16, dBack: 0.12 }] },
};
for (const [name, c] of Object.entries(wristCases)) {
  const series = wristSeries(c);
  const k = jointKinematics(series, LM.LEFT_WRIST, { metersPerPixel: MPP });
  const det = detectStrikes(series, { metersPerPixel: MPP, facing: 1 });
  out.wrist[name] = {
    checksum: checksum(series),
    kin: { t: nums(k.t), x: nums(k.x), y: nums(k.y), speed: nums(k.speed), accel: nums(k.accel) },
    detection: det,
  };
}


/* 3b. cenários de limiares e de sobreposição entre membros (joelho x tornozelo x mão) */
function limbSeries(kind, fps = 120, dur = 1.4) {
  const frames = [];
  const n = Math.round(fps * dur);
  const put = (lm, j, xm, ym) => (lm[j] = [0.4 + xm / MPP / W, 0.5 + ym / MPP / H, 0, 1]);
  for (let i = 0; i < n; i++) {
    const t = i / fps;
    const lm = Array.from({ length: 33 }, () => [0.5, 0.5, 0, 1]);
    const s = bump(t, 0.4, 0.15) - bump(t, 0.55, 0.2);
    if (kind === "knee") {
      put(lm, LM.LEFT_KNEE, 0.55 * s, -0.3 * s);
      put(lm, LM.LEFT_ANKLE, 0.3 * s, -0.15 * s);
      put(lm, LM.RIGHT_WRIST, 0.3 * s, 0);
    } else if (kind === "kick") {
      put(lm, LM.LEFT_ANKLE, 1.0 * s, -0.5 * s);
      put(lm, LM.LEFT_KNEE, 0.5 * s, -0.2 * s);
      put(lm, LM.RIGHT_WRIST, 0.3 * s, 0);
    } else if (kind === "teep") {
      put(lm, LM.RIGHT_ANKLE, 0.9 * s, -0.45 * s);
      put(lm, LM.RIGHT_KNEE, 0.1 * s, -0.05 * s);
    } else if (kind === "closepunches") {
      const a = bump(t, 0.3, 0.08) - bump(t, 0.38, 0.05);
      const b = bump(t, 0.47, 0.08) - bump(t, 0.55, 0.05);
      put(lm, LM.LEFT_WRIST, 0.5 * a + 0.5 * b, 0);
    } else if (kind === "kickhand") {
      put(lm, LM.LEFT_ANKLE, 1.0 * s, -0.5 * s);
      put(lm, LM.RIGHT_WRIST, 0.6 * s, 0);
    } else if (kind === "backshort") {
      put(lm, LM.RIGHT_WRIST, -0.21 * (bump(t, 0.4, 0.08) - bump(t, 0.48, 0.3)), 0);
    } else if (kind === "backwards") {
      put(lm, LM.RIGHT_WRIST, -0.55 * (bump(t, 0.4, 0.12) - bump(t, 0.52, 0.3)), 0);
    }
    frames.push({ t, landmarks: lm, world: null });
  }
  return { fps, width: W, height: H, duration: dur, frames };
}
out.limbs = {};
for (const kind of ["knee", "kick", "teep", "closepunches", "backwards", "kickhand", "backshort"]) {
  const series = limbSeries(kind);
  out.limbs[kind] = {
    checksum: checksum(series),
    orthodox: detectStrikes(series, { metersPerPixel: MPP, facing: 1 }),
    southpaw: detectStrikes(series, { metersPerPixel: MPP, facing: 1, stance: "southpaw" }),
    unknownFacingLeft: detectStrikes(series, { metersPerPixel: MPP, facing: -1, stance: "unknown", thresholds: { hand: 1.5, foot: 2.0, knee: 1.5 } }),
    estimated: detectStrikes(series, { metersPerPixel: MPP }),
  };
}

/* 4. luta: rastreamento, direção, golpes, potência, proximidade, calibração */
function fight(opts) {
  const { series, truth } = makeFight(opts);
  const { tracks, warnings } = trackFighters(series);
  const purity = tracks.map((tr) => {
    const c = { A: 0, B: 0 };
    tr.poseIdx.forEach((k, i) => k >= 0 && c[truth[i][k]]++);
    return c;
  });
  const ath = tracks[purity.findIndex((c) => c.A > c.B)];
  const opp = tracks.find((t) => t !== ath);
  const sa = trackToSeries(series, ath);
  const so = trackToSeries(series, opp);
  const fa = facingFromOpponent(sa, so);
  const fo = facingFromOpponent(so, sa);
  const THR = { hand: 2.2, foot: 2.8, knee: 2.0 };
  const dA = detectStrikes(sa, { bodyFrame: { heightM: 1.8 }, facingByFrame: fa, thresholds: THR });
  const dO = detectStrikes(so, { bodyFrame: { heightM: 1.75 }, stance: "unknown", facingByFrame: fo, fighter: "opponent", thresholds: THR });
  const ps = addPowerMetrics(dA.strikes, { massKg: 75, sex: "male" });
  const prox = annotateTargetProximity(ps, sa, so);
  const proxO = annotateTargetProximity(dO.strikes, so, sa);
  const kin = jointKinematics(sa, LM.RIGHT_WRIST, { bodyFrame: { heightM: 1.8 } });
  const prev = bestPreviewIndex(series, tracks);
  return {
    checksum: checksum(series),
    tracks: tracks.map((t) => ({ id: t.id, poseIdx: t.poseIdx, coverage: t.coverage, contested: t.contested, contestedFraction: t.contestedFraction })),
    warnings,
    athleteTrackId: ath.id,
    facingA: fa,
    facingO: fo,
    detA: dA,
    detO: dO,
    withPower: ps,
    withProximity: prox,
    oppProximity: proxO,
    kinRightWristBody: { t: nums(kin.t), x: nums(kin.x), y: nums(kin.y), speed: nums(kin.speed), accel: nums(kin.accel) },
    previewIndex: prev,
    boxA: boxAt(series, ath, prev),
    boxO: boxAt(series, opp, prev),
    estimateFacing: estimateFacing(sa),
  };
}
out.fight = {
  default: fight({}),
  nodrop: fight({ dropout: false, pan: 0, zoomGain: 0 }),
  seed5_60fps: fight({ seed: 5, fps: 60, dur: 16 }),
};

/* 5. calibração (câmera fixa, escala conhecida de 250 px/m) */
{
  const { series, truth } = makeFight({ pan: 0, zoomGain: 0, dropout: false });
  const { tracks } = trackFighters(series);
  const tr = tracks.find((t) => t.poseIdx.every((k, i) => k < 0 || truth[i][k] === "A"));
  const s = trackToSeries(series, tr);
  const cap = (f) => {
    try { return f(); } catch (e) { return { error: e.message }; }
  };
  out.calibration = {
    reference: calibrateFromReference({ x: 100, y: 900 }, { x: 600, y: 900 }, 1),
    referenceSmall: calibrateFromReference({ x: 0, y: 0 }, { x: 60, y: 0 }, 0.5),
    referenceTooClose: cap(() => calibrateFromReference({ x: 0, y: 0 }, { x: 5, y: 0 }, 1)),
    height: calibrateFromHeight(s, 1.8),
    heightRatio: calibrateFromHeight(s, 1.8, { ratio: 0.88 }),
    heightInvalid: cap(() => calibrateFromHeight(s, 3)),
    heightNoFrames: cap(() => calibrateFromHeight({ ...s, frames: s.frames.map(() => null) }, 1.8)),
    both: calibrate(s, { heightM: 1.8, reference: { p1: { x: 0, y: 900 }, p2: { x: 250, y: 900 }, lengthM: 1 } }),
    bothMismatch: calibrate(s, { heightM: 1.8, reference: { p1: { x: 0, y: 900 }, p2: { x: 320, y: 900 }, lengthM: 1 } }),
    ratioFromRef: heightRatioFromReference(s, 1.8, { p1: { x: 0, y: 900 }, p2: { x: 250, y: 900 }, lengthM: 1 }),
  };
}

/* 6. potência */
{
  const athlete = { massKg: 75, sex: "male" };
  const athleteF = { massKg: 60, sex: "female" };
  const strike = { group: "foot", peakSpeed: 11.2, peakAccel: 640, timeToPeakMs: 85 };
  const mk = (type, v, extra = {}) => ({ type, peakSpeed: v, flags: [], power: { momentum: v * 2, kineticEnergyJ: v * 10 }, ...extra });
  let s = 7;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const samples = [];
  for (let i = 0; i < 40; i++) {
    const p = 8 + r() * 30;
    samples.push({ type: i % 2 ? "jab" : "chute circular", momentum: p, forceN: 250 * p ** 1.15 * Math.exp(0.1 * (r() - 0.5)) });
  }
  const models = fitImpactModels(samples);
  out.power = {
    samples,
    effectiveMass: { hand: effectiveMass("hand", athlete), foot: effectiveMass("foot", athlete), knee: effectiveMass("knee", athlete), femaleKnee: effectiveMass("knee", athleteF) },
    metrics: computePowerMetrics(strike, athlete),
    metricsF: computePowerMetrics({ group: "hand", peakSpeed: 7, peakAccel: 300, timeToPeakMs: 0 }, athleteF),
    summarizeInput: [mk("jab", 6), mk("jab", 8), mk("jab", 20, { falsePositive: true }), mk("jab", 9, { flags: ["x"] }), mk("direto (cross)", 7, { manualType: "jab" }), mk("chute circular", 11)],
    summarize: summarizeByType([mk("jab", 6), mk("jab", 8), mk("jab", 20, { falsePositive: true }), mk("jab", 9, { flags: ["x"] }), mk("direto (cross)", 7, { manualType: "jab" }), mk("chute circular", 11)]),
    models,
    predictInside: predictImpactForce(models, { type: "jab", power: { momentum: 20 } }),
    predictOutside: predictImpactForce(models, { type: "jab", power: { momentum: 200 } }),
    predictGlobal: predictImpactForce(models, { type: "teep (chute frontal)", power: { momentum: 20 } }),
    fewSamples: fitImpactModels(samples.slice(0, 3)),
    kickLabels: [-0.3, 0, 0.25, 0.4].map((h) => kickHeightLabel({ group: "foot", heightRelHipM: h })),
  };
}

const here = path.dirname(fileURLToPath(import.meta.url));
const dest = path.resolve(here, "../../../backend/tests/fixtures/golden_js.json");
writeFileSync(dest, JSON.stringify(out));
console.log("golden gerado:", dest);
