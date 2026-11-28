/**
 * calibration.js
 * ---------------------------------------------------------------
 * Descobre quantos METROS vale cada PIXEL da imagem (metersPerPixel),
 * valor que o kinematics.js usa para converter movimento em velocidade real.
 *
 * Dois métodos:
 *
 * 1) REFERÊNCIA (mais preciso, recomendado): um objeto de tamanho conhecido
 *    (ex.: fita de 1 m no chão ou na parede) filmado no MESMO PLANO do atleta.
 *    O usuário clica nas duas pontas na imagem.
 *
 * 2) ALTURA DO ATLETA (prático, menos preciso): usa a altura cadastrada e a
 *    distância nariz→calcanhar medida nos ~2 s iniciais em que o atleta fica
 *    parado em pé. Depende de uma razão antropométrica aproximada (ver
 *    HEIGHT_RATIO); por isso a incerteza é maior (cerca de ±4%).
 *
 * Uso:
 *   import { calibrate } from "./calibration.js";
 *
 *   const cal = calibrate(series, { heightM: 1.75 });
 *   // ou, com fita de 1 m clicada nos pixels (x1,y1) e (x2,y2) do vídeo:
 *   const cal = calibrate(series, {
 *     heightM: 1.75,
 *     reference: { p1: {x: 210, y: 880}, p2: {x: 690, y: 884}, lengthM: 1 },
 *   });
 *
 *   const k = jointKinematics(series, LM.RIGHT_WRIST, { metersPerPixel: cal.metersPerPixel });
 *
 * IMPORTANTE: a escala só vale para objetos no plano em que ela foi medida
 * (o plano do atleta, paralelo à lente). Um punho que se aproxima da câmera
 * ou se afasta fica em outra profundidade, e sua velocidade será subestimada
 * ou superestimada. Por isso a câmera deve ficar de lado para o golpe.
 */

import { LM } from "./poseExtractor.js";

/**
 * Razão (distância vertical nariz→calcanhar) / (estatura) com o atleta em pé.
 * Valor aproximado a partir de tabelas antropométricas (a ponta do nariz fica
 * a cerca de 92% da estatura e o ponto do calcanhar do MediaPipe, um pouco
 * acima do solo). Para refinar com os seus atletas, use
 * `heightRatioFromReference()` numa sessão com fita.
 */
export const HEIGHT_RATIO = 0.9;

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

function median(arr) {
  const a = [...arr].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/** Desvio absoluto mediano relativo (robusto a quadros ruins). */
function relativeSpread(arr) {
  const med = median(arr);
  if (med === 0) return Infinity;
  return median(arr.map((v) => Math.abs(v - med))) / med;
}

/* ------------------------------------------------------------------ */
/* Método 1: objeto de referência                                      */
/* ------------------------------------------------------------------ */

/**
 * @param {{x:number,y:number}} p1  ponta 1, em pixels do vídeo
 * @param {{x:number,y:number}} p2  ponta 2, em pixels do vídeo
 * @param {number} lengthM          comprimento real entre as pontas, em metros
 */
export function calibrateFromReference(p1, p2, lengthM) {
  const pixelLength = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  if (!(lengthM > 0)) throw new Error("lengthM deve ser maior que zero");
  if (pixelLength < 20) {
    throw new Error("Pontos de referência muito próximos: clique nas duas pontas do objeto");
  }

  // Erro de clique típico de ~2 px em cada ponta
  const uncertaintyPct = ((2 * Math.SQRT2) / pixelLength) * 100;
  const warnings = [];
  if (uncertaintyPct > 2) {
    warnings.push("Referência pequena na imagem: use um objeto maior ou aproxime a câmera.");
  }

  return {
    method: "reference",
    metersPerPixel: lengthM / pixelLength,
    uncertaintyPct,
    quality: warnings.length ? "warning" : "ok",
    warnings,
  };
}

/* ------------------------------------------------------------------ */
/* Método 2: altura do atleta                                          */
/* ------------------------------------------------------------------ */

/**
 * Mede a altura em pixels (nariz→calcanhar) nos primeiros segundos e converte.
 *
 * @param {object} series  retorno de extractPoseSeries
 * @param {number} heightM altura do atleta em metros (ex.: 1.75)
 * @param {{
 *   startTime?: number,    // início da janela "parado" (padrão: 1º quadro detectado)
 *   durationS?: number,    // duração da janela (padrão 2 s)
 *   ratio?: number,        // razão nariz→calcanhar / estatura (padrão HEIGHT_RATIO)
 *   minVisibility?: number // visibilidade mínima dos pontos usados
 * }} [opts]
 */
export function calibrateFromHeight(series, heightM, opts = {}) {
  const { durationS = 2, ratio = HEIGHT_RATIO, minVisibility = 0.6 } = opts;
  if (!(heightM > 0.5 && heightM < 2.5)) {
    throw new Error("Altura inválida: informe em metros (ex.: 1.75)");
  }

  const firstDetected = series.frames.find(Boolean);
  if (!firstDetected) throw new Error("Nenhum quadro com atleta detectado");
  const t0 = opts.startTime ?? firstDetected.t;

  const heightsPx = [];
  const tilts = [];

  for (const f of series.frames) {
    if (!f || f.t < t0 || f.t > t0 + durationS) continue;
    const nose = f.landmarks[LM.NOSE];
    const lHeel = f.landmarks[LM.LEFT_HEEL];
    const rHeel = f.landmarks[LM.RIGHT_HEEL];
    if (nose[3] < minVisibility || lHeel[3] < minVisibility || rHeel[3] < minVisibility) continue;

    // ponto médio dos calcanhares, em pixels
    const hx = ((lHeel[0] + rHeel[0]) / 2) * series.width;
    const hy = ((lHeel[1] + rHeel[1]) / 2) * series.height;
    const nx = nose[0] * series.width;
    const ny = nose[1] * series.height;

    const dx = nx - hx;
    const dy = ny - hy;
    heightsPx.push(Math.hypot(dx, dy));
    tilts.push(Math.abs(dx) / Math.max(1, Math.abs(dy))); // 0 = totalmente vertical
  }

  const warnings = [];
  if (heightsPx.length < 10) {
    throw new Error(
      "Poucos quadros com corpo inteiro visível no início do vídeo. " +
        "Peça ao atleta para ficar parado em pé, com o corpo todo no quadro, por 2 s."
    );
  }

  const pixelHeight = median(heightsPx);
  const spread = relativeSpread(heightsPx);
  const tilt = median(tilts);

  if (spread > 0.03) {
    warnings.push("O atleta se mexeu durante a calibração: peça para ficar parado.");
  }
  if (tilt > 0.12) {
    warnings.push("O atleta não está ereto ou está de frente/diagonal: a escala pode errar.");
  }
  if (pixelHeight < 0.3 * series.height) {
    warnings.push("O atleta ocupa pouco da imagem: aproxime a câmera para ganhar precisão.");
  }

  const metersPerPixel = (heightM * ratio) / pixelHeight;
  const uncertaintyPct = 4 + spread * 100; // 4% da razão antropométrica + instabilidade

  return {
    method: "height",
    metersPerPixel,
    pixelHeight,
    uncertaintyPct,
    quality: warnings.length ? "warning" : "ok",
    warnings,
  };
}

/* ------------------------------------------------------------------ */
/* API principal                                                       */
/* ------------------------------------------------------------------ */

/**
 * Escolhe o melhor método disponível: referência (se informada) ou altura.
 *
 * @param {object} series
 * @param {{
 *   heightM?: number,
 *   reference?: { p1:{x:number,y:number}, p2:{x:number,y:number}, lengthM:number },
 *   ratio?: number,
 *   startTime?: number,
 *   durationS?: number,
 * }} options
 */
export function calibrate(series, options = {}) {
  const { reference, heightM } = options;

  if (reference) {
    const result = calibrateFromReference(reference.p1, reference.p2, reference.lengthM);
    if (heightM) {
      // Confere a coerência com a altura, como verificação cruzada
      try {
        const byHeight = calibrateFromHeight(series, heightM, options);
        const diffPct = (Math.abs(byHeight.metersPerPixel - result.metersPerPixel) / result.metersPerPixel) * 100;
        result.crossCheckDiffPct = diffPct;
        if (diffPct > 8) {
          result.warnings.push(
            `A escala pela altura difere ${diffPct.toFixed(0)}% da referência: ` +
              "confira se a fita está no plano do atleta e se a altura cadastrada está correta."
          );
          result.quality = "warning";
        }
      } catch {
        /* sem corpo inteiro nos primeiros segundos: segue só com a referência */
      }
    }
    return result;
  }

  if (!heightM) {
    throw new Error("Informe heightM (altura do atleta) ou reference (objeto de tamanho conhecido)");
  }
  return calibrateFromHeight(series, heightM, options);
}

/**
 * Descobre a razão nariz→calcanhar/estatura dos SEUS atletas: numa sessão com
 * fita de referência, compara a escala da fita com a altura real do atleta.
 * Guarde o valor (média de vários atletas) e passe como `ratio` nas sessões
 * sem fita.
 *
 * @returns {number} razão calibrada
 */
export function heightRatioFromReference(series, heightM, reference, opts = {}) {
  const ref = calibrateFromReference(reference.p1, reference.p2, reference.lengthM);
  const h = calibrateFromHeight(series, heightM, { ...opts, ratio: 1 });
  // altura em metros do segmento nariz→calcanhar, medida pela fita
  const segmentM = h.pixelHeight * ref.metersPerPixel;
  return segmentM / heightM;
}
