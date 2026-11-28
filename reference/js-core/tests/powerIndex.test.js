import test from "node:test";
import assert from "node:assert/strict";
import { effectiveMass, computePowerMetrics, summarizeByType, fitImpactModels, predictImpactForce } from "../src/vision/powerIndex.js";

const atleta = { massKg: 75, sex: "male" };

test("massa efetiva do soco, chute e joelhada (75 kg, homem)", () => {
  assert.ok(Math.abs(effectiveMass("hand", atleta) - 2.24) < 0.02);
  assert.ok(Math.abs(effectiveMass("foot", atleta) - 7.87) < 0.02);
  assert.ok(Math.abs(effectiveMass("knee", atleta) - 13.61) < 0.02);
});

test("momentum e energia seguem as fórmulas", () => {
  const p = computePowerMetrics({ group: "hand", peakSpeed: 8, peakAccel: 300, timeToPeakMs: 60 }, atleta);
  assert.ok(Math.abs(p.momentum - p.effectiveMassKg * 8) < 1e-9);
  assert.ok(Math.abs(p.kineticEnergyJ - 0.5 * p.effectiveMassKg * 64) < 1e-9);
});

test("massa ou sexo inválidos são recusados", () => {
  assert.throws(() => effectiveMass("hand", { massKg: 10, sex: "male" }));
  assert.throws(() => effectiveMass("hand", { massKg: 70, sex: "x" }));
});

const golpe = (type, v, extra = {}) => ({ type, peakSpeed: v, flags: [], power: { momentum: v * 2, kineticEnergyJ: v * 10 }, ...extra });

test("resumo: ignora falsos positivos e golpes com flags, e usa o tipo corrigido", () => {
  const r = summarizeByType([
    golpe("jab", 6),
    golpe("jab", 8),
    golpe("jab", 20, { falsePositive: true }),
    golpe("jab", 9, { flags: ["baixa_visibilidade"] }),
    golpe("direto (cross)", 7, { manualType: "jab" }), // corrigido para jab
  ]);
  assert.equal(r.jab.count, 3);
  assert.ok(Math.abs(r.jab.meanPeakSpeed - 7) < 1e-9);
  assert.equal(r["direto (cross)"], undefined);
  assert.equal(summarizeByType([golpe("jab", 9, { flags: ["x"] })], { includeFlagged: true }).jab.count, 1);
});

test("resumo: sem potência (adversário) dá NaN no momentum, não erro", () => {
  const r = summarizeByType([{ type: "soco reto", peakSpeed: 4, flags: [] }]);
  assert.ok(Number.isNaN(r["soco reto"].meanMomentum));
});

test("calibração de força: recupera a lei F = a·p^b e avisa quando extrapola", () => {
  let s = 7;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const amostras = [];
  for (let i = 0; i < 40; i++) {
    const p = 8 + r() * 30;
    amostras.push({ type: i % 2 ? "jab" : "chute circular", momentum: p, forceN: 250 * p ** 1.15 * Math.exp(0.1 * (r() - 0.5)) });
  }
  const m = fitImpactModels(amostras);
  assert.ok(Math.abs(m.global.b - 1.15) < 0.1 && m.global.r2 > 0.9);
  const dentro = predictImpactForce(m, { type: "jab", power: { momentum: 20 } });
  assert.ok(Math.abs(dentro.forceN / (250 * 20 ** 1.15) - 1) < 0.15);
  assert.ok(dentro.lowN < dentro.forceN && dentro.forceN < dentro.highN);
  assert.ok(predictImpactForce(m, { type: "jab", power: { momentum: 200 } }).warnings.some((w) => /fora da faixa/.test(w)));
  assert.equal(fitImpactModels(amostras.slice(0, 3)).global, null); // poucas amostras
});
