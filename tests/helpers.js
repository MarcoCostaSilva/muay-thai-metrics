/**
 * Dados sintéticos para os testes: trajetórias de golpe com velocidade real CONHECIDA.
 * Nenhum teste usa vídeo real nem o navegador.
 */
import { LM } from "../src/vision/landmarks.js";

export const W = 1920;
export const H = 1080;
export const MPP = 0.002; // metros por pixel dos testes de câmera fixa

/** Subida suave de 0 a 1 entre t0 e t0+d (cosseno). */
export const bump = (t, t0, d) => {
  const s = Math.min(1, Math.max(0, (t - t0) / d));
  return (1 - Math.cos(Math.PI * s)) / 2;
};

/** Gerador pseudo-aleatório reprodutível (0..1). */
export function rng(seed = 1) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

export function gauss(r) {
  return Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
}

const emptyLandmarks = () => Array.from({ length: 33 }, () => [0.5, 0.5, 0, 1]);

/**
 * Série de UM atleta em câmera fixa com o punho esquerdo seguindo x(t) (metros).
 * `strikes`: lista de { t0, L, dOut, dBack } (extensão L em dOut s, retorno em dBack s).
 */
export function wristSeries({ fps, duration = 1.2, strikes, noisePx = 0, seed = 5 }) {
  const r = rng(seed);
  const n = Math.round(fps * duration);
  const frames = [];
  for (let i = 0; i < n; i++) {
    const t = i / fps;
    let x = 0;
    for (const s of strikes) x += s.L * (bump(t, s.t0, s.dOut) - bump(t, s.t0 + s.dOut, s.dBack));
    const lm = emptyLandmarks();
    lm[LM.LEFT_WRIST] = [0.4 + (x / MPP + noisePx * gauss(r)) / W, 0.4 + (noisePx * gauss(r)) / H, 0, 1];
    frames.push({ t, landmarks: lm, world: null });
  }
  return { fps, width: W, height: H, duration, frames };
}

/** Extensão L (m) para um pico de velocidade `v` (m/s) num movimento de cosseno em `dOut` s. */
export const extensionFor = (v, dOut) => (v * 2 * dOut) / Math.PI;

/* ---------------------- dois lutadores, câmera na mão ---------------------- */

function body(person, t) {
  const k = person.h / 1.8;
  const d = person.d;
  const torso = 0.288 * person.h;
  const L = Array.from({ length: 33 }, () => [0, 0, 0.95]);
  const set = (j, x, y) => (L[j] = [x, y, 0.95]);

  set(LM.NOSE, 0.05 * d, -torso - 0.2 * k);
  set(LM.LEFT_SHOULDER, -0.19 * k, -torso);
  set(LM.RIGHT_SHOULDER, 0.19 * k, -torso);
  set(LM.LEFT_HIP, -0.09 * k, 0);
  set(LM.RIGHT_HIP, 0.09 * k, 0);
  set(LM.LEFT_KNEE, -0.1 * k, 0.27 * person.h);
  set(LM.RIGHT_KNEE, 0.1 * k, 0.27 * person.h);
  set(LM.LEFT_ANKLE, -0.12 * k, 0.5 * person.h);
  set(LM.RIGHT_ANKLE, 0.12 * k, 0.5 * person.h);
  set(LM.LEFT_HEEL, -0.12 * k - 0.05 * d, 0.52 * person.h);
  set(LM.RIGHT_HEEL, 0.12 * k - 0.05 * d, 0.52 * person.h);
  set(LM.LEFT_FOOT_INDEX, -0.12 * k + 0.15 * d, 0.52 * person.h);
  set(LM.RIGHT_FOOT_INDEX, 0.12 * k + 0.15 * d, 0.52 * person.h);
  set(LM.LEFT_ELBOW, 0.1 * d, -0.35 * k);
  set(LM.RIGHT_ELBOW, 0.1 * d, -0.35 * k);
  set(LM.LEFT_WRIST, 0.25 * d * k, -0.45 * k);
  set(LM.RIGHT_WRIST, 0.25 * d * k, -0.45 * k);

  if (person.id === "A") {
    let ext = 0;
    for (const t0 of [2, 5, 8, 11]) ext += bump(t, t0, 0.2) - bump(t, t0 + 0.2, 0.3); // 4 jabs
    set(LM.LEFT_WRIST, (0.25 + 0.6 * ext) * d, -0.45 * k);
    const x = bump(t, 13, 0.2) - bump(t, 13.2, 0.3); // 1 direto
    set(LM.RIGHT_WRIST, (0.25 + 0.6 * x) * d, -0.45 * k);
  } else {
    const sp = bump(t, 6, 0.25) - bump(t, 6.25, 0.35); // 1 chute circular
    set(LM.LEFT_ANKLE, -0.12 * k + 0.8 * sp * d, 0.5 * person.h - 0.6 * Math.sin(Math.PI * Math.min(1, sp)));
    const st = bump(t, 9, 0.2) - bump(t, 9.2, 0.3); // 1 PASSO rápido (sobe só 8 cm)
    set(LM.RIGHT_ANKLE, 0.12 * k + 0.5 * st * d, 0.5 * person.h - 0.08 * Math.sin(Math.PI * Math.min(1, st)));
  }
  return L;
}

/**
 * Luta sintética: A (1,80 m) golpeia com a mão e B (1,75 m) dá um chute e um passo; câmera com
 * panorâmica e zoom; ordem das pessoas embaralhada; 2% de quadros sem ninguém e 5% com uma só.
 * Devolve { series (multi), truth } com truth[i] = ids das pessoas na ordem em que aparecem.
 */
export function makeFight({ fps = 30, dur = 16, seed = 11, pan = 150, zoomGain = 0.3, dropout = true } = {}) {
  const r = rng(seed);
  const WW = 476;
  const HH = 848;
  const people = [
    { id: "A", hx: -0.5, h: 1.8, d: 1 },
    { id: "B", hx: 0.5, h: 1.75, d: -1 },
  ];
  const frames = [];
  const truth = [];
  const times = [];
  const n = Math.floor(fps * dur);
  for (let i = 0; i < n; i++) {
    const t = i / fps;
    times.push(t);
    if (dropout && r() < 0.02) {
      frames.push(null);
      truth.push([]);
      continue;
    }
    const scale = 250 * (1 + (zoomGain * t) / dur);
    const panX = pan * Math.sin((2 * Math.PI * t) / 3);
    let list = people.map((p) => ({ p, L: body(p, t) }));
    if (dropout && r() < 0.05) list = [list[Math.floor(r() * 2)]];
    list.sort(() => r() - 0.5);
    truth.push(list.map((o) => o.p.id));
    frames.push({
      t,
      poses: list.map((o) => ({
        landmarks: o.L.map(([x, y, v]) => [(238 + panX + (o.p.hx + x) * scale) / WW, (560 + y * scale) / HH, 0, v]),
      })),
    });
  }
  return { series: { fps, multi: true, width: WW, height: HH, duration: dur, times, frames }, truth };
}
