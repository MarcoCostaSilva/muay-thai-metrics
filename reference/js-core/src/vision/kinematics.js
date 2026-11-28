/**
 * kinematics.js
 * ---------------------------------------------------------------
 * Converte a série de keypoints (saída do extrator de pose) em
 * trajetória suavizada, velocidade e aceleração de uma articulação.
 *
 * Método: regressão polinomial local (equivalente ao filtro
 * Savitzky-Golay), mas usando os TIMESTAMPS REAIS de cada quadro.
 * Assim, se o celular gravou com taxa de quadros variável, a
 * velocidade continua correta.
 *
 * Uso:
 *   import { jointKinematics } from "./kinematics.js";
 *   import { LM } from "./landmarks.js";
 *
 *   const k = jointKinematics(series, LM.RIGHT_WRIST, { metersPerPixel: 0.0021 });
 *   // k.t[i] (s), k.speed[i] (m/s), k.accel[i] (m/s²), k.x[i], k.y[i] (m)
 *
 * O `metersPerPixel` virá do calibration.js (próximo passo).
 * Enquanto isso, é possível usar { source: "world" }, que já vem em metros
 * (porém é menos preciso: estimado pelo modelo, não medido).
 */

/* ------------------------------------------------------------------ */
/* 1. Trajetória bruta de uma articulação                              */
/* ------------------------------------------------------------------ */

/**
 * Extrai a trajetória (t, x, y[, z]) de um ponto, preenchendo falhas curtas.
 *
 * @param {object} series  retorno de extractPoseSeries
 * @param {number} index   índice do ponto (use as constantes LM)
 * @param {{
 *   source?: "image"|"world",   // "image": pixels × metersPerPixel | "world": metros do modelo
 *   metersPerPixel?: number,    // escala (só para source "image")
 *   minVisibility?: number,     // abaixo disso o quadro é tratado como falha
 *   maxGapFrames?: number,      // maior falha preenchida por interpolação linear
 * }} [opts]
 * @returns {{ t:number[], x:number[], y:number[], z:(number[]|null), valid:boolean[] }}
 *   Quadros sem dado (falha longa) ficam com NaN e valid=false.
 *   Obs.: em "image", o eixo y cresce para baixo (padrão de imagem).
 */
export function getTrajectory(series, index, opts = {}) {
  const {
    source = "image",
    metersPerPixel = 1,
    minVisibility = 0.5,
    maxGapFrames = 6,
  } = opts;

  const n = series.frames.length;
  const t = new Array(n);
  const x = new Array(n).fill(NaN);
  const y = new Array(n).fill(NaN);
  const z = source === "world" ? new Array(n).fill(NaN) : null;
  const valid = new Array(n).fill(false);

  // Tempo de cada quadro: series.times (inclui quadros sem pessoa) > frame.t > estimativa pelo vizinho + passo.
  const dt0 = 1 / series.fps;
  for (let i = 0; i < n; i++) t[i] = frameTime(series, i);
  // preenche tempos ausentes
  fillMissingTimes(t, dt0);

  for (let i = 0; i < n; i++) {
    const f = series.frames[i];
    if (!f) continue;
    const arr = source === "world" ? f.world : f.landmarks;
    const p = arr[index];
    if (!p || p[3] < minVisibility) continue;

    if (source === "world") {
      x[i] = p[0];
      y[i] = p[1];
      z[i] = p[2];
    } else {
      x[i] = p[0] * series.width * metersPerPixel;
      y[i] = p[1] * series.height * metersPerPixel;
    }
    valid[i] = true;
  }

  interpolateGaps(t, x, valid, maxGapFrames);
  interpolateGaps(t, y, valid, maxGapFrames);
  if (z) interpolateGaps(t, z, valid, maxGapFrames);

  // após interpolar, "valid" = tem número finito
  for (let i = 0; i < n; i++) valid[i] = Number.isFinite(x[i]) && Number.isFinite(y[i]);

  return { t, x, y, z, valid };
}

/** Instante real do quadro i: series.times[i] (preferido), senão frame.t, senão NaN. */
export function frameTime(series, i) {
  const ts = series.times?.[i];
  if (Number.isFinite(ts)) return ts;
  const f = series.frames[i];
  return f && Number.isFinite(f.t) ? f.t : NaN;
}

function fillMissingTimes(t, dt0) {
  const n = t.length;
  // primeiro quadro conhecido
  let first = t.findIndex(Number.isFinite);
  if (first === -1) {
    for (let i = 0; i < n; i++) t[i] = i * dt0;
    return;
  }
  for (let i = first - 1; i >= 0; i--) t[i] = t[i + 1] - dt0;
  for (let i = first + 1; i < n; i++) {
    if (!Number.isFinite(t[i])) t[i] = t[i - 1] + dt0;
  }
}

/** Interpolação linear de falhas curtas (até maxGap quadros consecutivos). */
function interpolateGaps(t, v, valid, maxGap) {
  const n = v.length;
  let i = 0;
  while (i < n) {
    if (valid[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && !valid[j]) j++;
    const gap = j - i;
    if (i > 0 && j < n && gap <= maxGap) {
      const a = i - 1;
      const b = j;
      for (let k = i; k < j; k++) {
        const w = (t[k] - t[a]) / (t[b] - t[a]);
        v[k] = v[a] + w * (v[b] - v[a]);
      }
    }
    i = j;
  }
}

/**
 * Razão (distância ombros→quadril) / estatura, de tabelas antropométricas
 * (altura do ombro ~0,818 H e do quadril ~0,530 H, logo ~0,288 H).
 */
export const TORSO_RATIO = 0.288;

const SHOULDER_L = 11;
const SHOULDER_R = 12;
const HIP_L = 23;
const HIP_R = 24;

/**
 * Trajetória de uma articulação RELATIVA AO QUADRIL do próprio lutador, com a
 * escala (metros por pixel) calculada quadro a quadro pelo tamanho do tronco.
 *
 * Serve para vídeo com câmera na mão, panorâmica ou zoom (luta, vídeo de
 * celular): o movimento da câmera e o movimento do corpo todo saem da conta,
 * e a escala acompanha o zoom. Em troca:
 *   • a velocidade é do membro em relação ao quadril, não ao chão;
 *   • o tronco "encolhe" na imagem se o lutador gira ou se inclina, e isso
 *     erra a escala (incerteza típica de 10 a 15%).
 *
 * @param {{ heightM:number, minVisibility?:number, maxGapFrames?:number, scaleFrames?:number }} opts
 */
export function getBodyRelativeTrajectory(series, index, opts = {}) {
  const { heightM, minVisibility = 0.5, maxGapFrames = 6, scaleFrames = 15 } = opts;
  if (!(heightM > 0.5)) throw new Error("Informe a altura do lutador (bodyFrame.heightM)");

  const n = series.frames.length;
  const W = series.width;
  const H = series.height;
  const t = new Array(n).fill(NaN);
  const x = new Array(n).fill(NaN);
  const y = new Array(n).fill(NaN);
  const valid = new Array(n).fill(false);
  const rawMpp = new Array(n).fill(NaN);
  const hip = new Array(n).fill(null);

  for (let i = 0; i < n; i++) {
    t[i] = frameTime(series, i);
    const f = series.frames[i];
    if (!f) continue;
    const L = f.landmarks;
    if (L[HIP_L][3] < minVisibility || L[HIP_R][3] < minVisibility) continue;
    const hx = ((L[HIP_L][0] + L[HIP_R][0]) / 2) * W;
    const hy = ((L[HIP_L][1] + L[HIP_R][1]) / 2) * H;
    hip[i] = [hx, hy];
    if (L[SHOULDER_L][3] >= minVisibility && L[SHOULDER_R][3] >= minVisibility) {
      const sx = ((L[SHOULDER_L][0] + L[SHOULDER_R][0]) / 2) * W;
      const sy = ((L[SHOULDER_L][1] + L[SHOULDER_R][1]) / 2) * H;
      const torsoPx = Math.hypot(sx - hx, sy - hy);
      if (torsoPx > 10) rawMpp[i] = (TORSO_RATIO * heightM) / torsoPx;
    }
  }
  fillMissingTimes(t, 1 / series.fps);

  // escala suavizada por mediana (reduz o ruído do tamanho do tronco)
  const half = Math.floor(scaleFrames / 2);
  const mpp = new Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const win = [];
    for (let j = Math.max(0, i - half); j <= Math.min(n - 1, i + half); j++) {
      if (Number.isFinite(rawMpp[j])) win.push(rawMpp[j]);
    }
    if (win.length) {
      win.sort((a, b) => a - b);
      mpp[i] = win[Math.floor(win.length / 2)];
    }
  }

  for (let i = 0; i < n; i++) {
    const f = series.frames[i];
    if (!f || !hip[i] || !Number.isFinite(mpp[i])) continue;
    const p = f.landmarks[index];
    if (!p || p[3] < minVisibility) continue;
    x[i] = (p[0] * W - hip[i][0]) * mpp[i];
    y[i] = (p[1] * H - hip[i][1]) * mpp[i];
    valid[i] = true;
  }
  interpolateGaps(t, x, valid, maxGapFrames);
  interpolateGaps(t, y, valid, maxGapFrames);
  for (let i = 0; i < n; i++) valid[i] = Number.isFinite(x[i]) && Number.isFinite(y[i]);

  return { t, x, y, z: null, valid };
}

/* ------------------------------------------------------------------ */
/* 2. Regressão polinomial local (Savitzky-Golay com tempo real)       */
/* ------------------------------------------------------------------ */

/** Resolve Ax = b por eliminação de Gauss com pivotamento parcial. */
function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null; // sistema singular
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}

/**
 * Ajusta um polinômio de grau `order` aos pontos vizinhos de i (janela
 * [i-half, i+half], usando só pontos válidos) e devolve valor, 1ª e 2ª derivada
 * no instante t[i].
 */
function localFit(t, v, i, half, order) {
  const n = t.length;
  const lo = Math.max(0, i - half);
  const hi = Math.min(n - 1, i + half);

  // escala de tempo para manter a matriz bem condicionada
  const s = Math.max(1e-6, ((hi - lo) / 2) * ((t[hi] - t[lo]) / Math.max(1, hi - lo)));

  const m = order + 1;
  const A = Array.from({ length: m }, () => new Array(m).fill(0));
  const b = new Array(m).fill(0);
  let count = 0;

  for (let j = lo; j <= hi; j++) {
    if (!Number.isFinite(v[j])) continue;
    const tau = (t[j] - t[i]) / s;
    const pw = [1];
    for (let k = 1; k < 2 * m; k++) pw.push(pw[k - 1] * tau);
    for (let r = 0; r < m; r++) {
      b[r] += pw[r] * v[j];
      for (let c = 0; c < m; c++) A[r][c] += pw[r + c];
    }
    count++;
  }
  if (count < m) return null;

  const c = solveLinear(A, b);
  if (!c) return null;
  return {
    value: c[0],
    d1: c[1] / s,
    d2: order >= 2 ? (2 * c[2]) / (s * s) : 0,
  };
}

/**
 * Suaviza uma série e calcula 1ª e 2ª derivadas.
 * @param {number[]} t  tempos (s)
 * @param {number[]} v  valores (NaN = sem dado)
 * @param {number|{ window?: number, order?: number }} [windowOrOpts]
 *   window: nº ímpar de quadros (padrão 9), respeitado exatamente (sem piso).
 *   Aceita também o objeto { window, order }.
 * @param {number} [orderArg]  grau do polinômio (padrão 3)
 */
export function smoothDerivatives(t, v, windowOrOpts = {}, orderArg) {
  const o = typeof windowOrOpts === "object" && windowOrOpts !== null ? windowOrOpts : { window: windowOrOpts, order: orderArg };
  const window = o.window ?? 9;
  const order = o.order ?? 3;
  if (order < 2) throw new Error("order deve ser >= 2 para calcular aceleração");
  if (window < order + 1) throw new Error("window deve ter pelo menos order + 1 quadros");
  const half = Math.floor(window / 2);
  const n = v.length;
  const value = new Array(n).fill(NaN);
  const d1 = new Array(n).fill(NaN);
  const d2 = new Array(n).fill(NaN);

  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(v[i])) continue; // não inventa dado onde não há
    const fit = localFit(t, v, i, half, order);
    if (!fit) continue;
    value[i] = fit.value;
    d1[i] = fit.d1;
    d2[i] = fit.d2;
  }
  return { value, d1, d2 };
}

/* ------------------------------------------------------------------ */
/* 3. API principal                                                    */
/* ------------------------------------------------------------------ */

/**
 * Janela de suavização sugerida (nº ímpar de quadros) para cobrir ~60 ms,
 * limitada entre 5 e 15 quadros. A 240 fps → 15; a 120 fps → 7; a 60 fps → 5.
 */
export function defaultWindow(fps, windowMs = 60) {
  let w = Math.round((windowMs / 1000) * fps);
  if (w % 2 === 0) w += 1;
  return Math.min(15, Math.max(5, w));
}

/**
 * Cinemática de uma articulação: posição suavizada, velocidade e aceleração.
 *
 * @param {object} series  retorno de extractPoseSeries
 * @param {number} index   índice do ponto (LM.RIGHT_WRIST etc.)
 * @param {object} [opts]  opções de getTrajectory + { window, order }.
 *   Com { bodyFrame: { heightM } } usa o referencial do corpo (câmera na mão):
 *   ver getBodyRelativeTrajectory.
 * @returns {{
 *   t:number[], x:number[], y:number[],
 *   vx:number[], vy:number[], speed:number[],     // m/s
 *   ax:number[], ay:number[], accel:number[],     // m/s²
 *   fps:number,
 * }}
 */
export function jointKinematics(series, index, opts = {}) {
  const traj = opts.bodyFrame
    ? getBodyRelativeTrajectory(series, index, opts.bodyFrame)
    : getTrajectory(series, index, opts);
  const window = opts.window ?? defaultWindow(series.fps);
  const order = opts.order ?? 3;

  const X = smoothDerivatives(traj.t, traj.x, { window, order });
  const Y = smoothDerivatives(traj.t, traj.y, { window, order });

  const n = traj.t.length;
  const speed = new Array(n);
  const accel = new Array(n);
  for (let i = 0; i < n; i++) {
    speed[i] = Math.hypot(X.d1[i], Y.d1[i]);
    // módulo do vetor aceleração (inclui a parte centrípeta, comum em chutes circulares)
    accel[i] = Math.hypot(X.d2[i], Y.d2[i]);
  }

  return {
    t: traj.t,
    x: X.value,
    y: Y.value,
    vx: X.d1,
    vy: Y.d1,
    speed,
    ax: X.d2,
    ay: Y.d2,
    accel,
    fps: series.fps,
  };
}

/** Maior valor finito de um vetor (e seu índice). Útil para testes rápidos. */
export function peak(values) {
  let best = -Infinity;
  let at = -1;
  for (let i = 0; i < values.length; i++) {
    if (Number.isFinite(values[i]) && values[i] > best) {
      best = values[i];
      at = i;
    }
  }
  return { value: best, index: at };
}
