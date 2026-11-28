/**
 * tracker.js
 * ---------------------------------------------------------------
 * Modo luta: separa e acompanha os dois lutadores ao longo do vídeo.
 *
 * O MediaPipe devolve, a cada quadro, uma lista de pessoas SEM identidade
 * (a ordem pode trocar de um quadro para o outro). Este módulo liga as pessoas
 * de quadros consecutivos pela continuidade da posição e do tamanho do corpo,
 * e devolve uma "trilha" por lutador.
 *
 * Uso:
 *   const series = await extractPoseSeries(video, landmarker, { multi: true });
 *   const { tracks } = trackFighters(series);
 *   // o treinador escolhe qual trilha é o atleta (ver pages/analyze.js)
 *   const athlete  = trackToSeries(series, tracks[0]);   // série no formato de um único atleta
 *   const opponent = trackToSeries(series, tracks[1]);
 *
 * LIMITES: a identidade só é acompanhada por posição, sem olhar a roupa.
 * Quando os dois se sobrepõem (clinch, um na frente do outro) a troca de
 * identidade é possível. Esses trechos ficam marcados em `contested` e
 * viram aviso para o treinador conferir.
 */

import { LM } from "./landmarks.js";

const MIN_VISIBLE = 0.3;

/* ------------------------------------------------------------------ */
/* Centro e tamanho de uma pose                                        */
/* ------------------------------------------------------------------ */

function centerAndSize(pose, W, H) {
  const L = pose.landmarks;
  const vis = (i) => L[i][3] >= MIN_VISIBLE;
  const px = (i) => [L[i][0] * W, L[i][1] * H];
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

  const visible = L.map((_, i) => i).filter(vis);
  if (visible.length < 6) return null; // detecção fraca demais: provavelmente falsa

  const hasHips = vis(LM.LEFT_HIP) && vis(LM.RIGHT_HIP);
  const hasShoulders = vis(LM.LEFT_SHOULDER) && vis(LM.RIGHT_SHOULDER);

  let center;
  if (hasHips) center = mid(px(LM.LEFT_HIP), px(LM.RIGHT_HIP));
  else if (hasShoulders) center = mid(px(LM.LEFT_SHOULDER), px(LM.RIGHT_SHOULDER));
  else {
    const pts = visible.map(px);
    center = [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
  }

  let size;
  if (hasHips && hasShoulders) {
    const sh = mid(px(LM.LEFT_SHOULDER), px(LM.RIGHT_SHOULDER));
    size = Math.hypot(sh[0] - center[0], sh[1] - center[1]);
  } else if (hasShoulders) {
    const a = px(LM.LEFT_SHOULDER);
    const b = px(LM.RIGHT_SHOULDER);
    size = Math.hypot(a[0] - b[0], a[1] - b[1]) * 1.3;
  } else {
    const ys = visible.map((i) => L[i][1] * H);
    size = (Math.max(...ys) - Math.min(...ys)) * 0.3;
  }
  return { center, size: Math.max(size, 20) };
}

/* ------------------------------------------------------------------ */
/* Rastreamento                                                        */
/* ------------------------------------------------------------------ */

/**
 * @param {object} series  retorno de extractPoseSeries com { multi: true }
 * @param {{
 *   maxTracks?: number,      // nº de lutadores (padrão 2)
 *   gate?: number,           // distância máxima de ligação, em "tamanhos de tronco" (padrão 3)
 *   maxMissingS?: number,    // tempo sem ver o lutador antes de ele ser "reencontrado" (padrão 1,5 s)
 * }} [opts]
 * @returns {{
 *   tracks: Array<{
 *     id: string, label: string,        // "A", "B"
 *     poseIdx: number[],                // por quadro: índice em frames[i].poses, ou -1
 *     coverage: number,                 // fração de quadros em que aparece (0 a 1)
 *     contested: boolean[],             // quadros em que está colado no outro lutador
 *     contestedFraction: number,
 *   }>,
 *   warnings: string[],
 * }}
 */
export function trackFighters(series, opts = {}) {
  if (!series.multi) throw new Error("Use extractPoseSeries com { multi: true } para o modo luta");
  const { maxTracks = 2, gate = 3, maxMissingS = 1.5 } = opts;
  const W = series.width;
  const H = series.height;
  const n = series.frames.length;

  const tracks = [];
  const newTrack = (det, i, t) => {
    const tr = {
      cx: det.center[0], cy: det.center[1], vx: 0, vy: 0, size: det.size,
      lastT: t, poseIdx: new Array(n).fill(-1), contested: new Array(n).fill(false),
    };
    tr.poseIdx[i] = det.k;
    tracks.push(tr);
  };

  for (let i = 0; i < n; i++) {
    const f = series.frames[i];
    if (!f) continue;

    const dets = f.poses
      .map((p, k) => {
        const cs = centerAndSize(p, W, H);
        return cs ? { k, center: cs.center, size: cs.size } : null;
      })
      .filter(Boolean);

    // custos de ligação entre trilhas existentes e detecções deste quadro
    const pairs = [];
    tracks.forEach((tr, ti) => {
      const dt = f.t - tr.lastT;
      const lost = dt > maxMissingS;
      const ahead = Math.min(dt, 0.3);
      const px = tr.cx + (lost ? 0 : tr.vx * ahead);
      const py = tr.cy + (lost ? 0 : tr.vy * ahead);
      dets.forEach((d, di) => {
        const cost = Math.hypot(d.center[0] - px, d.center[1] - py) / Math.max(tr.size, d.size);
        if (cost <= gate * (lost ? 2 : 1)) pairs.push({ ti, di, cost });
      });
    });
    pairs.sort((a, b) => a.cost - b.cost);

    const usedT = new Set();
    const usedD = new Set();
    for (const { ti, di } of pairs) {
      if (usedT.has(ti) || usedD.has(di)) continue;
      usedT.add(ti);
      usedD.add(di);
      const tr = tracks[ti];
      const d = dets[di];
      const dt = Math.max(1e-3, f.t - tr.lastT);
      if (dt < maxMissingS) {
        tr.vx = 0.5 * tr.vx + 0.5 * ((d.center[0] - tr.cx) / dt);
        tr.vy = 0.5 * tr.vy + 0.5 * ((d.center[1] - tr.cy) / dt);
      } else {
        tr.vx = 0;
        tr.vy = 0;
      }
      tr.cx = d.center[0];
      tr.cy = d.center[1];
      tr.size = 0.7 * tr.size + 0.3 * d.size;
      tr.lastT = f.t;
      tr.poseIdx[i] = d.k;
    }

    // pessoa sem trilha: vira um novo lutador, se ainda houver vaga
    dets.forEach((d, di) => {
      if (!usedD.has(di) && tracks.length < maxTracks) newTrack(d, i, f.t);
    });

    // dois lutadores colados: a identidade pode ter trocado
    if (tracks.length >= 2) {
      const [a, b] = tracks;
      if (a.poseIdx[i] >= 0 && b.poseIdx[i] >= 0) {
        const dist = Math.hypot(a.cx - b.cx, a.cy - b.cy);
        if (dist < 0.8 * ((a.size + b.size) / 2)) a.contested[i] = b.contested[i] = true;
      }
    }
  }

  const labels = ["A", "B", "C", "D"];
  const out = tracks.map((tr, k) => {
    const present = tr.poseIdx.filter((v) => v >= 0).length;
    const contested = tr.contested.filter(Boolean).length;
    return {
      id: labels[k],
      label: labels[k],
      poseIdx: tr.poseIdx,
      coverage: n ? present / n : 0,
      contested: tr.contested,
      contestedFraction: present ? contested / present : 0,
    };
  });

  const warnings = [];
  if (out.length < 2) {
    warnings.push("Só um lutador foi detectado: a análise do adversário não está disponível neste vídeo.");
  }
  for (const tr of out) {
    if (tr.coverage < 0.5) {
      warnings.push(`O lutador ${tr.label} aparece em só ${Math.round(tr.coverage * 100)}% do vídeo.`);
    }
    if (tr.contestedFraction > 0.15) {
      warnings.push(
        `O lutador ${tr.label} fica colado no outro em ${Math.round(tr.contestedFraction * 100)}% do tempo: ` +
          "a identidade pode ter trocado nesses trechos. Confira os golpes marcados."
      );
    }
  }
  return { tracks: out, warnings };
}

/* ------------------------------------------------------------------ */
/* Conversões e utilitários                                            */
/* ------------------------------------------------------------------ */

/** Transforma uma trilha numa série de um único lutador (formato usado por kinematics e strikeDetector). */
export function trackToSeries(series, track) {
  const frames = series.frames.map((f, i) => {
    const k = track.poseIdx[i];
    if (!f || k < 0) return null;
    const pose = f.poses[k];
    return { t: f.t, landmarks: pose.landmarks, world: pose.world ?? null };
  });
  return { fps: series.fps, width: series.width, height: series.height, duration: series.duration, times: series.times, frames };
}

/** Caixa (em pixels do vídeo) em volta do lutador no quadro i, para desenhar na tela de escolha. */
export function boxAt(series, track, i) {
  const f = series.frames[i];
  const k = track.poseIdx[i];
  if (!f || k < 0) return null;
  const pts = f.poses[k].landmarks
    .filter((p) => p[3] >= MIN_VISIBLE)
    .map((p) => [p[0] * series.width, p[1] * series.height]);
  if (pts.length < 4) return null;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const padX = (Math.max(...xs) - Math.min(...xs)) * 0.08;
  const padY = (Math.max(...ys) - Math.min(...ys)) * 0.05;
  return {
    x0: Math.max(0, Math.min(...xs) - padX),
    y0: Math.max(0, Math.min(...ys) - padY),
    x1: Math.min(series.width, Math.max(...xs) + padX),
    y1: Math.min(series.height, Math.max(...ys) + padY),
  };
}

/**
 * Quadro bom para o treinador identificar os lutadores: os dois presentes, sem
 * estarem colados e o mais separados possível, entre os que ficam no terço
 * inicial do vídeo (para a escolha ser rápida).
 */
export function bestPreviewIndex(series, tracks) {
  const n = series.frames.length;
  const both = [];
  for (let i = 0; i < n; i++) {
    if (tracks.every((tr) => tr.poseIdx[i] >= 0 && !tr.contested[i])) both.push(i);
  }
  if (both.length) {
    const head = both.slice(0, Math.max(1, Math.floor(both.length / 3)));
    return head[Math.floor(head.length / 2)];
  }
  // sem quadro com os dois: primeiro quadro em que a trilha mais longa aparece
  const first = tracks[0]?.poseIdx.findIndex((v) => v >= 0);
  return first >= 0 ? first : 0;
}

/** Centro do quadril (normalizado 0..1) de uma série, por quadro; null onde não há. */
function hipCenterX(series) {
  return series.frames.map((f) => {
    if (!f) return null;
    const a = f.landmarks[LM.LEFT_HIP];
    const b = f.landmarks[LM.RIGHT_HIP];
    return a[3] >= MIN_VISIBLE && b[3] >= MIN_VISIBLE ? (a[0] + b[0]) / 2 : null;
  });
}

/**
 * Direção (+1 = para a direita da imagem, -1 = esquerda) em que cada lutador
 * olha, definida pela posição do adversário. É mais confiável em luta do que a
 * posição dos pés, porque os golpes vão em direção ao adversário.
 * Quadros sem informação herdam o valor mais recente; o resultado é suavizado
 * por votação numa janela, para não oscilar quando os dois se cruzam.
 *
 * @returns {number[]} um valor (+1 ou -1) por quadro
 */
export function facingFromOpponent(selfSeries, otherSeries, smooth = 9) {
  const a = hipCenterX(selfSeries);
  const b = hipCenterX(otherSeries);
  const raw = a.map((x, i) => (x !== null && b[i] !== null && Math.abs(b[i] - x) > 0.01 ? Math.sign(b[i] - x) : 0));

  // herda o último valor conhecido (e, no início, o primeiro que aparecer)
  let last = raw.find((v) => v !== 0) ?? 1;
  const filled = raw.map((v) => (v !== 0 ? (last = v) : last));

  const half = Math.floor(smooth / 2);
  return filled.map((_, i) => {
    let sum = 0;
    for (let j = Math.max(0, i - half); j <= Math.min(filled.length - 1, i + half); j++) sum += filled[j];
    return sum >= 0 ? 1 : -1;
  });
}

/* ------------------------------------------------------------------ */
/* Proximidade do alvo (indício de que o golpe "chegou" no adversário)  */
/* ------------------------------------------------------------------ */

const STRIKE_JOINT = {
  wrist: { left: LM.LEFT_WRIST, right: LM.RIGHT_WRIST },
  ankle: { left: LM.LEFT_ANKLE, right: LM.RIGHT_ANKLE },
  knee: { left: LM.LEFT_KNEE, right: LM.RIGHT_KNEE },
};
const TARGET_POINTS = [
  LM.NOSE, LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER, LM.LEFT_HIP, LM.RIGHT_HIP, LM.LEFT_KNEE, LM.RIGHT_KNEE,
];

/**
 * Para cada golpe, mede quão perto o membro chegou do corpo do adversário no
 * instante do pico, em "comprimentos de tronco" do atacante (0 = encostou).
 * Acrescenta `targetProximity` e `nearTarget` (true se a menos de 0,6 tronco).
 *
 * ⚠ É um INDÍCIO, não prova de acerto: em 2D, um golpe que passa na frente do
 * adversário (em outra profundidade) ou que bate na luva parece "perto".
 * Confirme na revisão manual.
 *
 * @param {object[]} strikes     golpes do lutador atacante (com framePeak)
 * @param {object} selfSeries    série do atacante
 * @param {object} otherSeries   série do adversário
 */
export function annotateTargetProximity(strikes, selfSeries, otherSeries) {
  const W = selfSeries.width;
  const H = selfSeries.height;
  return strikes.map((s) => {
    const i = s.framePeak;
    const me = selfSeries.frames[i];
    const op = otherSeries?.frames[i];
    const jointIdx = STRIKE_JOINT[s.segment]?.[s.side];
    if (!me || !op || jointIdx === undefined || me.landmarks[jointIdx][3] < MIN_VISIBLE) {
      return { ...s, targetProximity: null, nearTarget: null };
    }
    const sh = [
      (me.landmarks[LM.LEFT_SHOULDER][0] + me.landmarks[LM.RIGHT_SHOULDER][0]) / 2,
      (me.landmarks[LM.LEFT_SHOULDER][1] + me.landmarks[LM.RIGHT_SHOULDER][1]) / 2,
    ];
    const hp = [
      (me.landmarks[LM.LEFT_HIP][0] + me.landmarks[LM.RIGHT_HIP][0]) / 2,
      (me.landmarks[LM.LEFT_HIP][1] + me.landmarks[LM.RIGHT_HIP][1]) / 2,
    ];
    const torsoPx = Math.hypot((sh[0] - hp[0]) * W, (sh[1] - hp[1]) * H);
    if (!(torsoPx > 10)) return { ...s, targetProximity: null, nearTarget: null };

    const p = me.landmarks[jointIdx];
    let best = Infinity;
    for (const idx of TARGET_POINTS) {
      const q = op.landmarks[idx];
      if (q[3] < MIN_VISIBLE) continue;
      best = Math.min(best, Math.hypot((p[0] - q[0]) * W, (p[1] - q[1]) * H));
    }
    if (!Number.isFinite(best)) return { ...s, targetProximity: null, nearTarget: null };
    const prox = best / torsoPx;
    return { ...s, targetProximity: prox, nearTarget: prox < 0.6 };
  });
}
