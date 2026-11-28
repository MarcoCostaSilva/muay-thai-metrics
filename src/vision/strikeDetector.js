/**
 * strikeDetector.js
 * ---------------------------------------------------------------
 * Encontra os golpes num vídeo: para cada pico de velocidade de punho,
 * tornozelo ou joelho, delimita o golpe (início, pico, fim), calcula as
 * métricas e classifica o tipo por regras simples.
 *
 * Uso:
 *   import { detectStrikes } from "./strikeDetector.js";
 *
 *   const cal = calibrate(series, { heightM: 1.75 });
 *   const result = detectStrikes(series, {
 *     metersPerPixel: cal.metersPerPixel,
 *     stance: "orthodox",            // "orthodox" (esquerda à frente) ou "southpaw"
 *   });
 *   result.strikes.forEach(s => console.log(s.type, s.peakSpeed.toFixed(1), "m/s"));
 *
 * ATENÇÃO: a classificação do tipo é HEURÍSTICA (regras de trajetória em 2D).
 * A velocidade e o tempo são medidas; o "tipo" deve ser validado com
 * anotação manual de alguns vídeos antes de ser usado em decisões.
 * Golpes que vão em direção à câmera (ex.: gancho visto de lado) têm
 * pouco deslocamento no plano da imagem e podem ser subestimados.
 */

import { LM } from "./landmarks.js";
import { jointKinematics } from "./kinematics.js";

/* ------------------------------------------------------------------ */
/* Configuração padrão (ajustável via opções)                          */
/* ------------------------------------------------------------------ */

const SEGMENTS = [
  {
    name: "wrist",
    group: "hand",
    index: { left: LM.LEFT_WRIST, right: LM.RIGHT_WRIST },
    minPeak: 3.0, // m/s: abaixo disso é movimento de guarda, não golpe
    minSepS: 0.15, // intervalo mínimo entre dois golpes da mesma mão
    maxPlausible: 20, // acima disso provavelmente é erro de tracking
  },
  {
    name: "ankle",
    group: "foot",
    index: { left: LM.LEFT_ANKLE, right: LM.RIGHT_ANKLE },
    minPeak: 3.5,
    minSepS: 0.3,
    maxPlausible: 30,
  },
  {
    name: "knee",
    group: "knee",
    index: { left: LM.LEFT_KNEE, right: LM.RIGHT_KNEE },
    minPeak: 2.5,
    minSepS: 0.3,
    maxPlausible: 20,
  },
];

const MIN_DISPLACEMENT_M = 0.15; // golpes com menos que isso são ignorados
const RETRACTION_BACK_M = 0.05; // recuo maior que isso = retração do golpe
const MIN_FOOT_RISE_M = 0.18; // um pé só vira chute se subir pelo menos isto (senão é passo)

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

function median(arr) {
  const a = arr.filter(Number.isFinite).sort((x, y) => x - y);
  if (!a.length) return NaN;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/**
 * Direção para onde o atleta olha no plano da imagem: +1 (direita) ou -1
 * (esquerda). Usa a posição da ponta do pé em relação ao calcanhar, que é
 * mais estável que o nariz.
 */
export function estimateFacing(series) {
  const diffs = [];
  for (const f of series.frames) {
    if (!f) continue;
    const lh = f.landmarks[LM.LEFT_HEEL];
    const rh = f.landmarks[LM.RIGHT_HEEL];
    const lt = f.landmarks[LM.LEFT_FOOT_INDEX];
    const rt = f.landmarks[LM.RIGHT_FOOT_INDEX];
    if (lh[3] < 0.5 || rh[3] < 0.5 || lt[3] < 0.5 || rt[3] < 0.5) continue;
    diffs.push((lt[0] - lh[0] + (rt[0] - rh[0])) / 2);
  }
  const m = median(diffs);
  return Number.isFinite(m) && m < 0 ? -1 : 1;
}

/** Máximos locais de velocidade acima do limiar (a separação mínima é aplicada depois, só entre golpes válidos). */
function localMaxima(speed, minPeak) {
  const out = [];
  for (let i = 1; i < speed.length - 1; i++) {
    const s = speed[i];
    if (!Number.isFinite(s) || s < minPeak) continue;
    if (s > speed[i - 1] && s >= speed[i + 1]) out.push(i);
  }
  return out;
}

/**
 * Delimita o golpe: anda a partir do pico, para cada lado, até a velocidade
 * cair abaixo de 15% do pico ou chegar a um "vale" fundo (menos de 30% do pico)
 * seguido de novo aumento. Vales rasos dentro do golpe (ruído ou golpes com
 * dois picos de velocidade) não interrompem a delimitação.
 */
function segmentAround(speed, peakIdx) {
  const peak = speed[peakIdx];
  const floor = Math.max(0.15 * peak, 0.5);

  const walk = (dir) => {
    let i = peakIdx;
    let runMin = peak;
    for (;;) {
      const n = i + dir;
      if (n < 0 || n >= speed.length || !Number.isFinite(speed[n])) break;
      const s = speed[n];
      if (s < floor) break;
      runMin = Math.min(runMin, s);
      if (s > runMin * 1.15 && runMin < 0.3 * peak) break;
      i = n;
    }
    return i;
  };

  return [walk(-1), walk(1)];
}

function meanVisibility(series, index, a, b) {
  let sum = 0;
  let n = 0;
  for (let i = a; i <= b; i++) {
    const f = series.frames[i];
    sum += f ? f.landmarks[index][3] : 0;
    n++;
  }
  return n ? sum / n : 0;
}

function overlaps(p, q, tol = 0.05) {
  return p.tStart - tol < q.tEnd && q.tStart - tol < p.tEnd;
}

/* ------------------------------------------------------------------ */
/* Detecção                                                            */
/* ------------------------------------------------------------------ */

/**
 * @param {object} series  retorno de extractPoseSeries
 * @param {{
 *   metersPerPixel?: number,                 // vem do calibration.js (câmera fixa)
 *   stance?: "orthodox"|"southpaw"|"unknown", // padrão "orthodox"
 *   bodyFrame?: { heightM:number },           // câmera na mão: referencial do corpo (no lugar de metersPerPixel)
 *   facingByFrame?: number[],                 // +1/-1 por quadro (ex.: voltado para o adversário)
 *   fighter?: "athlete"|"opponent",           // rótulo gravado em cada golpe
 *   facing?: 1|-1,                           // +1 olha p/ direita da imagem; se omitido, é estimado
 *   thresholds?: { hand?: number, foot?: number, knee?: number }, // m/s mínimos
 *   minFootRiseM?: number,                   // subida mínima do pé para ser chute (padrão 0,18 m)
 *   window?: number, order?: number,         // suavização (ver kinematics.js)
 * }} options
 * @returns {{ strikes: object[], meta: object, warnings: string[] }}
 */
export function detectStrikes(series, options = {}) {
  const { metersPerPixel, bodyFrame, stance = "orthodox", thresholds = {}, fighter = "athlete" } = options;
  if (!bodyFrame && !(metersPerPixel > 0)) {
    throw new Error("Informe metersPerPixel (calibrate()) ou bodyFrame: { heightM } (câmera na mão)");
  }

  const facing = options.facing ?? estimateFacing(series);
  // Direção por quadro (ex.: voltada para o adversário), se informada
  const facingAt = (i) => options.facingByFrame?.[i] ?? facing;
  // "orthodox" = esquerda à frente; "southpaw" = direita; outro valor = base desconhecida
  const leadSide = stance === "southpaw" ? "right" : stance === "orthodox" ? "left" : null;
  const kinOpts = bodyFrame
    ? { bodyFrame, window: options.window, order: options.order }
    : { metersPerPixel, window: options.window, order: options.order };

  const warnings = [];
  if (series.fps < 120) {
    warnings.push(
      `Vídeo com ${Math.round(series.fps)} fps: os picos de velocidade tendem a ser ` +
        "subestimados. Use 120 a 240 fps para golpes rápidos."
    );
  }

  if (bodyFrame) {
    warnings.push(
      "Modo corpo: velocidades relativas ao quadril do lutador (não ao chão), com escala pelo tamanho do tronco " +
        "(incerteza de 10 a 15%). Não compare diretamente com sessões de câmera fixa calibrada."
    );
  }

  // Cinemática de todas as articulações necessárias
  const kin = {};
  for (const seg of SEGMENTS) {
    for (const side of ["left", "right"]) {
      kin[`${seg.name}:${side}`] = jointKinematics(series, seg.index[side], kinOpts);
    }
  }
  const hipL = jointKinematics(series, LM.LEFT_HIP, kinOpts);
  const hipR = jointKinematics(series, LM.RIGHT_HIP, kinOpts);
  const hipY = hipL.y.map((y, i) => {
    const vals = [y, hipR.y[i]].filter(Number.isFinite);
    return vals.length ? vals.reduce((p, c) => p + c, 0) / vals.length : NaN;
  });

  let events = [];
  let discardedRetractions = 0;
  let discardedSteps = 0;
  const minFootRiseM = options.minFootRiseM ?? MIN_FOOT_RISE_M;

  for (const seg of SEGMENTS) {
    const minPeak = thresholds[seg.group] ?? seg.minPeak;

    for (const side of ["left", "right"]) {
      const k = kin[`${seg.name}:${side}`];
      const accepted = [];

      for (const pk of localMaxima(k.speed, minPeak)) {
        const [a, b] = segmentAround(k.speed, pk);
        if (b <= a) continue;

        // Ponto de maior extensão (mais distante do início) e trajetória até lá
        let far = a;
        let farDist = 0;
        let path = 0;
        let pathToFar = 0;
        let maxRiseM = 0; // quanto o membro subiu, no máximo, em relação ao ponto de partida
        for (let i = a + 1; i <= b; i++) {
          if (!Number.isFinite(k.x[i]) || !Number.isFinite(k.x[i - 1])) continue;
          path += Math.hypot(k.x[i] - k.x[i - 1], k.y[i] - k.y[i - 1]);
          const d = Math.hypot(k.x[i] - k.x[a], k.y[i] - k.y[a]);
          if (d > farDist) {
            farDist = d;
            far = i;
            pathToFar = path;
          }
          if (Number.isFinite(k.y[a])) maxRiseM = Math.max(maxRiseM, k.y[a] - k.y[i]);
        }
        if (farDist < MIN_DISPLACEMENT_M) continue;

        const forwardM = (k.x[far] - k.x[a]) * facingAt(pk); // + = para frente
        const riseM = k.y[a] - k.y[far]; // + = subiu (y da imagem cresce p/ baixo)
        const isKnee = seg.group === "knee";

        // Retração: o membro voltando depois do golpe também tem velocidade alta.
        // Decide pela DIREÇÃO da velocidade no pico (e, como reforço, pelo recuo do segmento).
        // Isto vem ANTES da separação mínima entre picos: um retorno mais rápido que a ida
        // não pode "apagar" o golpe.
        const goingBack = k.vx[pk] * facingAt(pk) < -0.3 * k.speed[pk];
        if ((goingBack || forwardM < -RETRACTION_BACK_M) && !(isKnee && riseM > 0.1)) {
          discardedRetractions++;
          continue;
        }
        // Passo: o pé anda para a frente, mas não sobe o bastante para ser um chute
        if (seg.group === "foot" && maxRiseM < minFootRiseM) {
          discardedSteps++;
          continue;
        }

        let peakAccel = 0;
        let speedSum = 0;
        let speedN = 0;
        for (let i = a; i <= b; i++) {
          if (Number.isFinite(k.accel[i]) && k.accel[i] > peakAccel) peakAccel = k.accel[i];
          if (Number.isFinite(k.speed[i])) {
            speedSum += k.speed[i];
            speedN++;
          }
        }

        // Retilinidade (1 = reto; menor = curvo). Mãos e joelhos: só a IDA, até o ponto mais
        // distante, para a volta não fazer o golpe parecer curvo. Pés: o segmento todo,
        // porque no chute o ponto mais distante cai no meio do arco.
        let straightness;
        if (seg.group === "foot") {
          const chord = Math.hypot(k.x[b] - k.x[a], k.y[b] - k.y[a]);
          straightness = path > 0 && Number.isFinite(chord) ? Math.min(1, chord / path) : 0;
        } else {
          straightness = pathToFar > 0 ? Math.min(1, farDist / pathToFar) : 0;
        }
        const confidence = meanVisibility(series, seg.index[side], a, b);
        // Ponto mais alto do segmento em relação ao quadril (+ = acima do quadril)
        let heightRelHipM = NaN;
        for (let i = a; i <= b; i++) {
          const h = hipY[i] - k.y[i];
          if (Number.isFinite(h) && !(h <= heightRelHipM)) heightRelHipM = h;
        }

        const flags = [];
        if (confidence < 0.6) flags.push("baixa_visibilidade");
        if (k.speed[pk] > seg.maxPlausible) flags.push("velocidade_implausivel");

        accepted.push({
          fighter,
          segment: seg.name,
          group: seg.group,
          side,
          limb: `${seg.name}_${side}`,
          frameStart: a,
          framePeak: pk,
          frameEnd: b,
          tStart: k.t[a],
          tPeak: k.t[pk],
          tEnd: k.t[b],
          durationMs: (k.t[b] - k.t[a]) * 1000,
          timeToPeakMs: (k.t[pk] - k.t[a]) * 1000,
          peakSpeed: k.speed[pk],
          meanSpeed: speedN ? speedSum / speedN : NaN,
          peakAccel,
          displacementM: farDist,
          pathLengthM: seg.group === "foot" ? path : pathToFar,
          straightness,
          forwardM,
          riseM,
          maxRiseM,
          heightRelHipM,
          confidence,
          flags,
        });
      }

      // Separação mínima entre golpes da mesma mão/perna: só agora, entre golpes válidos
      accepted.sort((p, q) => q.peakSpeed - p.peakSpeed);
      const kept = [];
      for (const e of accepted) {
        if (kept.every((o) => Math.abs(e.tPeak - o.tPeak) >= seg.minSepS)) kept.push(e);
      }
      events.push(...kept);
    }
  }

  /* --- Resolução de sobreposições entre membros --- */

  // 1) Joelho x tornozelo do mesmo lado: fica quem tem o pico maior
  //    (joelhada: joelho mais rápido; chute: tornozelo mais rápido)
  events = events.filter((e) => {
    if (e.group === "knee") {
      const foot = events.find(
        (o) => o.group === "foot" && o.side === e.side && overlaps(e, o)
      );
      return !(foot && !(e.peakSpeed > foot.peakSpeed * 1.1));
    }
    if (e.group === "foot") {
      const knee = events.find(
        (o) => o.group === "knee" && o.side === e.side && overlaps(e, o)
      );
      return !(knee && knee.peakSpeed > e.peakSpeed * 1.1);
    }
    return true;
  });

  // 2) Mãos balançando durante um chute/joelhada: descarta se bem mais lentas
  events = events.filter((e) => {
    if (e.group !== "hand") return true;
    const lower = events.find(
      (o) => o.group !== "hand" && overlaps(e, o) && e.peakSpeed < o.peakSpeed * 0.7
    );
    return !lower;
  });

  /* --- Classificação do tipo --- */

  for (const e of events) {
    e.type = classify(e, leadSide);
  }

  events.sort((p, q) => p.tPeak - q.tPeak);
  events.forEach((e, i) => (e.id = i + 1));

  return {
    strikes: events,
    warnings,
    meta: {
      fps: series.fps,
      facing: facing === 1 ? "direita" : "esquerda",
      stance,
      fighter,
      frame: bodyFrame ? "body" : "image",
      discardedRetractions,
      discardedSteps,
      counts: countBy(events, (e) => e.type),
    },
  };
}

/* ------------------------------------------------------------------ */
/* Classificação por regras                                            */
/* ------------------------------------------------------------------ */

function classify(e, leadSide) {
  if (e.group === "hand") {
    if (e.straightness >= 0.8) {
      if (leadSide === null) return "soco reto"; // base desconhecida (adversário)
      return e.side === leadSide ? "jab" : "direto (cross)";
    }
    return "gancho/soco curvo";
  }

  if (e.group === "knee") return "joelhada";

  // Pé: trajetória reta e baixa = teep; curva = chute circular
  if (e.straightness >= 0.75 && !(e.heightRelHipM > 0.15)) return "teep (chute frontal)";
  return "chute circular";
}

/** Altura do alvo estimada a partir do ponto mais alto do tornozelo (regra aproximada). */
export function kickHeightLabel(strike) {
  if (strike.group !== "foot" || !Number.isFinite(strike.heightRelHipM)) return null;
  if (strike.heightRelHipM < -0.15) return "baixo";
  if (strike.heightRelHipM <= 0.25) return "médio";
  return "alto";
}

function countBy(arr, fn) {
  const out = {};
  for (const x of arr) out[fn(x)] = (out[fn(x)] || 0) + 1;
  return out;
}
