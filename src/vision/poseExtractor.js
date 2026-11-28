/**
 * poseExtractor.js
 * ---------------------------------------------------------------
 * Lê um arquivo de vídeo no navegador e devolve a série temporal de
 * keypoints (MediaPipe Pose), com o TIMESTAMP REAL de cada quadro.
 *
 * Dependência:  npm install @mediapipe/tasks-vision
 *
 * Uso básico:
 *   import { createPoseLandmarker, extractPoseSeries } from "./poseExtractor.js";
 *
 *   const landmarker = await createPoseLandmarker();
 *   const video = document.createElement("video");
 *   video.src = URL.createObjectURL(file);
 *   const series = await extractPoseSeries(video, landmarker, {
 *     onProgress: (p) => console.log(`${Math.round(p * 100)}%`),
 *   });
 *   // series.frames[i] = { t, landmarks, world } ou null (pessoa não detectada)
 */

import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import { FrameClock } from "./frameSeek.js";

// Versões fixas (WASM pelo package.json; modelos pela pasta "1") para resultados reprodutíveis.
const WASM_URL =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";

const MODEL_URLS = {
  // "heavy" é mais preciso (melhor para golpes rápidos); "lite" é mais veloz.
  heavy:
    "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task",
  full:
    "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task",
  lite:
    "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
};

/** Índices dos pontos do corpo (definidos em landmarks.js). */
export { LM } from "./landmarks.js";

/**
 * Cria e inicializa o detector de pose (faz o download do modelo na 1ª vez).
 * @param {{ model?: "heavy"|"full"|"lite", numPoses?: number }} [opts]
 */
export async function createPoseLandmarker({ model = "heavy", numPoses = 1 } = {}) {
  const fileset = await FilesetResolver.forVisionTasks(WASM_URL);

  const build = (delegate) =>
    PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URLS[model], delegate },
      runningMode: "VIDEO",
      numPoses, // 1 = treino com um atleta; 2 = luta/sparring (use com tracker.js)
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });

  try {
    return await build("GPU");
  } catch (err) {
    console.warn("GPU indisponível, usando CPU:", err);
    return await build("CPU");
  }
}

/** Garante que os metadados do vídeo estão carregados. */
function waitForMetadata(video) {
  if (video.readyState >= 1 && video.videoWidth > 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    video.addEventListener("loadedmetadata", () => resolve(), { once: true });
    video.addEventListener("error", () => reject(new Error("Falha ao carregar o vídeo")), {
      once: true,
    });
  });
}

/** Move o vídeo para o instante t e espera o quadro estar pronto. */
function seekTo(video, t) {
  return new Promise((resolve, reject) => {
    const onSeeked = () => {
      video.removeEventListener("error", onError);
      resolve();
    };
    const onError = () => {
      video.removeEventListener("seeked", onSeeked);
      reject(new Error("Erro ao posicionar o vídeo"));
    };
    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onError, { once: true });
    video.currentTime = t;
  });
}

/**
 * Estima o FPS real do arquivo reproduzindo alguns quadros e medindo
 * o intervalo de `mediaTime` entre eles (mediana, robusta a quadros perdidos).
 * Necessita de requestVideoFrameCallback (Chrome, Edge, Safari 15.4+, Firefox 132+).
 *
 * Observação: vídeos em câmera lenta do iPhone podem ter o trecho lento
 * "esticado" no arquivo; nesse caso o fps medido reflete o tempo do arquivo.
 * Confira o resultado e, se necessário, informe `fps` manualmente.
 *
 * @returns {Promise<number|null>}
 */
export async function estimateFrameRate(video, sampleFrames = 15) {
  if (!("requestVideoFrameCallback" in video)) return null;
  await waitForMetadata(video);

  const wasMuted = video.muted;
  video.muted = true; // necessário para autoplay
  video.playbackRate = 0.25;
  await seekTo(video, 0);

  const times = [];
  await new Promise((resolve) => {
    const onFrame = (_now, meta) => {
      times.push(meta.mediaTime);
      if (times.length >= sampleFrames || video.ended) return resolve();
      video.requestVideoFrameCallback(onFrame);
    };
    video.requestVideoFrameCallback(onFrame);
    video.play().catch(resolve);
    setTimeout(resolve, 4000); // segurança contra travar
  });

  video.pause();
  video.muted = wasMuted;
  video.playbackRate = 1;

  const deltas = [];
  for (let i = 1; i < times.length; i++) {
    const d = times[i] - times[i - 1];
    if (d > 0) deltas.push(d);
  }
  if (deltas.length < 3) return null;
  deltas.sort((a, b) => a - b);
  const median = deltas[Math.floor(deltas.length / 2)];
  return 1 / median;
}

/** Converte os resultados do MediaPipe em objetos simples e serializáveis. */
function packLandmarks(list) {
  return list.map((p) => [p.x, p.y, p.z, p.visibility ?? 1]);
}

/**
 * Percorre o vídeo quadro a quadro e extrai os keypoints.
 *
 * Em vez de tocar o vídeo (o que descartaria quadros se a inferência for
 * mais lenta que o vídeo), o vídeo fica pausado e avança em passos de 1/fps.
 * O timestamp de cada amostra é lido do próprio elemento <video>, nunca
 * assumido.
 *
 * @param {HTMLVideoElement} video
 * @param {PoseLandmarker} landmarker
 * @param {{
 *   multi?: boolean,              // true: guarda todas as pessoas do quadro em frames[i].poses
 *   fps?: number,                 // se omitido, é estimado do arquivo
 *   startTime?: number,           // segundos
 *   endTime?: number,             // segundos
 *   onProgress?: (p:number)=>void,
 *   signal?: AbortSignal,
 * }} [opts]
 * @returns {Promise<{
 *   fps: number, width: number, height: number, duration: number,
 *   frames: Array<null | {
 *     t: number,
 *     landmarks: number[][],  // [x, y, z, visibilidade], x/y normalizados 0..1
 *     world?: number[][],     // só com keepWorld: [x, y, z, visibilidade] em metros, origem no quadril
 *   }>
 * }>}
 */
export async function extractPoseSeries(video, landmarker, opts = {}) {
  const { onProgress, signal } = opts;
  await waitForMetadata(video);
  video.pause();

  const fps = opts.fps ?? (await estimateFrameRate(video)) ?? 30;
  const step = 1 / fps;
  const duration = video.duration;
  const start = Math.max(0, opts.startTime ?? 0);
  const end = Math.min(duration, opts.endTime ?? duration);

  const clock = new FrameClock(video);
  const frames = [];
  const times = []; // instante real de cada quadro (inclusive dos sem detecção)
  let lastTimestampMs = -1;
  let lastTime = null;
  const totalSteps = Math.max(1, Math.floor((end - start) / step));

  for (let i = 0; i < totalSteps; i++) {
    if (signal?.aborted) throw new DOMException("Análise cancelada", "AbortError");

    // +step/2: cai no meio do quadro, evitando erro de arredondamento
    // que faria o seek pousar no quadro vizinho.
    const { time: t, repeated } = await clock.seek(start + i * step + step / 2);

    // quadro repetido (o seek caiu no que já estava na tela): não conta duas vezes
    if (repeated || (lastTime !== null && Math.abs(t - lastTime) < 1e-4)) continue;
    lastTime = t;
    times.push(t);

    // O MediaPipe exige timestamps estritamente crescentes (ms).
    let tsMs = Math.round(t * 1000);
    if (tsMs <= lastTimestampMs) tsMs = lastTimestampMs + 1;
    lastTimestampMs = tsMs;

    const result = landmarker.detectForVideo(video, tsMs);
    const keepWorld = !!opts.keepWorld; // os pontos "world" não são usados na análise: só guardamos se pedir

    if (result.landmarks?.length) {
      if (opts.multi) {
        // modo luta: todas as pessoas detectadas no quadro (use trackFighters depois)
        frames.push({
          t,
          poses: result.landmarks.map((lm, k) => ({
            landmarks: packLandmarks(lm),
            ...(keepWorld ? { world: packLandmarks(result.worldLandmarks[k]) } : {}),
          })),
        });
      } else {
        frames.push({
          t,
          landmarks: packLandmarks(result.landmarks[0]),
          ...(keepWorld ? { world: packLandmarks(result.worldLandmarks[0]) } : {}),
        });
      }
    } else {
      frames.push(null); // mantém o índice alinhado com o tempo
    }

    if (onProgress && i % 5 === 0) onProgress((i + 1) / totalSteps);
  }

  onProgress?.(1);

  return {
    fps,
    multi: !!opts.multi,
    width: video.videoWidth,
    height: video.videoHeight,
    duration: end - start,
    times,
    timing: clock.stats, // { exact, approximate, repeated }
    frames,
  };
}

/** Fração de quadros com pessoa detectada (use para validar a qualidade do vídeo). */
export function detectionRate(series) {
  if (!series.frames.length) return 0;
  return series.frames.filter(Boolean).length / series.frames.length;
}
