import test from "node:test";
import assert from "node:assert/strict";
import { defaultWindow, smoothDerivatives, jointKinematics } from "../src/vision/kinematics.js";
import { LM } from "../src/vision/landmarks.js";
import { wristSeries, extensionFor, MPP } from "./helpers.js";

const peakSpeed = (series) => Math.max(...jointKinematics(series, LM.LEFT_WRIST, { metersPerPixel: MPP }).speed.filter(Number.isFinite));

test("janela padrão cobre ~60 ms, entre 5 e 15 quadros, sempre ímpar", () => {
  assert.equal(defaultWindow(30), 5);
  assert.equal(defaultWindow(60), 5);
  assert.equal(defaultWindow(120), 7);
  assert.equal(defaultWindow(240), 15);
  for (const fps of [24, 30, 60, 90, 120, 240, 480]) assert.equal(defaultWindow(fps) % 2, 1);
});

test("a janela de 5 quadros é respeitada (sem piso de 7): derivada de uma parábola é exata", () => {
  const t = Array.from({ length: 21 }, (_, i) => i / 30);
  const v = t.map((x) => 3 * x * x); // d/dt = 6x
  const { d1 } = smoothDerivatives(t, v, 5, 3);
  assert.ok(Math.abs(d1[10] - 6 * t[10]) < 1e-9);
});

test("pico de velocidade recuperado entre 60 e 240 fps (golpe de 7,5 m/s, sem ruído)", () => {
  for (const fps of [60, 120, 240]) {
    const dOut = 0.12;
    const s = wristSeries({ fps, strikes: [{ t0: 0.4, L: extensionFor(7.5, dOut), dOut, dBack: 0.3 }] });
    const err = (peakSpeed(s) / 7.5 - 1) * 100;
    assert.ok(Math.abs(err) < 4, `${fps} fps: erro ${err.toFixed(1)}%`);
  }
});

test("a 30 fps o pico é subestimado, mas dentro do esperado (regressão da janela)", () => {
  const dOut = 0.12;
  const s = wristSeries({ fps: 30, strikes: [{ t0: 0.4, L: extensionFor(7.5, dOut), dOut, dBack: 0.3 }] });
  const err = (peakSpeed(s) / 7.5 - 1) * 100;
  assert.ok(err < 0 && err > -10, `erro ${err.toFixed(1)}% (com o piso antigo de 7 quadros era −17%)`);
});

test("usa os tempos reais de series.times (fps variável)", () => {
  // movimento a 1 m/s; os quadros chegam em intervalos irregulares
  const times = [0, 0.02, 0.05, 0.07, 0.11, 0.14, 0.16, 0.2, 0.23, 0.25, 0.3];
  const frames = times.map((t) => {
    const lm = Array.from({ length: 33 }, () => [0.5, 0.5, 0, 1]);
    lm[LM.LEFT_WRIST] = [0.5 + (1 * t) / MPP / 1920, 0.5, 0, 1];
    return { t, landmarks: lm };
  });
  const k = jointKinematics({ fps: 30, width: 1920, height: 1080, times, frames }, LM.LEFT_WRIST, { metersPerPixel: MPP });
  const mid = k.speed[5];
  assert.ok(Math.abs(mid - 1) < 0.05, `velocidade ${mid}`);
});
