import test from "node:test";
import assert from "node:assert/strict";
import { detectStrikes } from "../src/vision/strikeDetector.js";
import { wristSeries, extensionFor, MPP } from "./helpers.js";

const detect = (series) => detectStrikes(series, { metersPerPixel: MPP, facing: 1 });

test("REGRESSÃO: o retorno mais rápido que a ida não apaga o golpe (120 e 240 fps)", () => {
  let falhas = 0;
  const casos = [];
  for (const fps of [120, 240]) {
    for (const dOut of [0.12, 0.2]) {
      for (const dBack of [0.08, 0.1, 0.12]) {
        if (dBack >= dOut) continue;
        const s = wristSeries({ fps, strikes: [{ t0: 0.4, L: extensionFor(7.5, dOut), dOut, dBack }] });
        const r = detect(s);
        casos.push(`${fps}fps ida ${dOut * 1000}ms volta ${dBack * 1000}ms => ${r.strikes.length}`);
        if (r.strikes.length !== 1) falhas++;
      }
    }
  }
  assert.equal(falhas, 0, casos.join("\n"));
});

test("o golpe detectado é o da IDA (não o da retração) e a retração é contada como descartada", () => {
  const dOut = 0.12;
  const s = wristSeries({ fps: 240, strikes: [{ t0: 0.4, L: extensionFor(7.5, dOut), dOut, dBack: 0.08 }] });
  const r = detect(s);
  assert.equal(r.strikes.length, 1);
  assert.ok(r.strikes[0].tPeak < 0.4 + dOut + 0.02, `pico em ${r.strikes[0].tPeak}`);
  assert.ok(r.meta.discardedRetractions >= 1);
  assert.ok(r.strikes[0].forwardM > 0.3);
});

test("dois socos seguidos (jab-direto em 0,3 s) são dois golpes", () => {
  const dOut = 0.12;
  const L = extensionFor(7.5, dOut);
  const s = wristSeries({ fps: 120, duration: 1.6, strikes: [{ t0: 0.3, L, dOut, dBack: 0.12 }, { t0: 0.7, L, dOut, dBack: 0.12 }] });
  assert.equal(detect(s).strikes.length, 2);
});

test("movimento lento de guarda (1 m/s) não é golpe", () => {
  const s = wristSeries({ fps: 120, strikes: [{ t0: 0.4, L: extensionFor(1, 0.4), dOut: 0.4, dBack: 0.4 }] });
  assert.equal(detect(s).strikes.length, 0);
});

test("retilinidade da ida: soco reto é ~1 mesmo com a volta incluída", () => {
  const dOut = 0.12;
  const s = wristSeries({ fps: 240, strikes: [{ t0: 0.4, L: extensionFor(7.5, dOut), dOut, dBack: 0.1 }] });
  const e = detect(s).strikes[0];
  assert.ok(e.straightness > 0.97, `retilinidade ${e.straightness}`);
  assert.ok(["jab", "direto (cross)"].includes(e.type));
});

test("LIMITAÇÃO DOCUMENTADA: arco de até 90° no plano da imagem ainda sai como soco reto", () => {
  // gancho: a mão percorre um quarto de círculo de raio 0,5 m (retilinidade teórica 0,90)
  const fps = 240;
  const frames = [];
  for (let i = 0; i < Math.round(fps * 1.2); i++) {
    const t = i / fps;
    const a = (Math.PI / 2) * (0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, (t - 0.4) / 0.15))));
    const lm = Array.from({ length: 33 }, () => [0.5, 0.5, 0, 1]);
    lm[15] = [0.4 + (0.5 * Math.sin(a)) / MPP / 1920, 0.5 - (0.5 * (1 - Math.cos(a))) / MPP / 1080, 0, 1];
    frames.push({ t, landmarks: lm });
  }
  const r = detectStrikes({ fps, width: 1920, height: 1080, duration: 1.2, frames }, { metersPerPixel: MPP, facing: 1 });
  assert.equal(r.strikes.length, 1);
  assert.ok(r.strikes[0].straightness > 0.8, "se este teste falhar, a classificação de gancho mudou: atualize a documentação");
  assert.notEqual(r.strikes[0].type, "gancho/soco curvo");
});
