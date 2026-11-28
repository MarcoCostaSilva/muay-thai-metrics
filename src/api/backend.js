/**
 * api/backend.js
 * ---------------------------------------------------------------
 * Cliente da API Python (FastAPI) que faz o processamento do vídeo.
 *
 * O frontend continua falando direto com o Supabase para login, atletas e
 * sessões; este módulo só cuida da análise do vídeo:
 *
 *   1. extractPoses()      envia o vídeo, acompanha o progresso e devolve a série extraída
 *   2. analyzeTraining()   calibra, detecta golpes e calcula potência (câmera fixa)
 *   3. analyzeFight()      análise do lutador escolhido e do adversário
 *
 * O vídeo é enviado ao servidor SÓ para a extração e apagado em seguida.
 *
 * Configuração: VITE_API_URL (padrão http://localhost:8000).
 */

import { supabase } from "../supabaseClient.js";

const BASE = `${(import.meta.env.VITE_API_URL ?? "http://localhost:8000").replace(/\/$/, "")}/api/v1`;

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

const abortError = () => new DOMException("Análise cancelada", "AbortError");

async function authHeaders() {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** Extrai a mensagem de erro de uma resposta do FastAPI (texto ou lista de validação). */
export function errorMessage(body, status) {
  const d = body?.detail;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) {
    return d.map((e) => `${(e.loc ?? []).filter((x) => x !== "body").join(".")}: ${e.msg}`).join("; ");
  }
  if (status === 401) return "Sessão expirada: entre novamente.";
  return `Erro do servidor (${status}).`;
}

async function request(method, path, { json, signal } = {}) {
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: { ...(await authHeaders()), ...(json ? { "Content-Type": "application/json" } : {}) },
      body: json ? JSON.stringify(json) : undefined,
      signal,
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new ApiError("Não foi possível conectar ao servidor de análise. Confirme se a API está rodando.", 0);
  }
  if (res.status === 204) return null;
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(errorMessage(body, res.status), res.status);
  return body;
}

/** Envia o vídeo (com progresso de upload). Devolve { jobId }. */
async function uploadVideo(file, options, { signal, onUploadProgress }) {
  const headers = await authHeaders();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${BASE}/jobs/extract`);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && onUploadProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      let body = null;
      try { body = JSON.parse(xhr.responseText); } catch { /* resposta sem JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body);
      else reject(new ApiError(errorMessage(body, xhr.status), xhr.status));
    };
    xhr.onerror = () => reject(new ApiError("Não foi possível enviar o vídeo ao servidor de análise. Confirme se a API está rodando.", 0));
    signal?.addEventListener("abort", () => { xhr.abort(); reject(abortError()); }, { once: true });
    const form = new FormData();
    form.append("video", file, file.name);
    form.append("options", JSON.stringify(options));
    xhr.send(form);
  });
}

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const id = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(id); reject(abortError()); }, { once: true });
  });

/**
 * Envia o vídeo e espera a extração de poses.
 * @param {File} file
 * @param {{ mode: "training"|"fight", model?: string, fps?: number, startTime?: number, endTime?: number }} options
 * @param {{ signal?: AbortSignal, onProgress?: (p: number, stage: string) => void, pollMs?: number }} [hooks]
 *   onProgress recebe 0..1 e uma descrição da etapa ("Enviando o vídeo", "Extraindo poses"...).
 * @returns {Promise<object>} { seriesId, series, detectionRate, tracks?, boxes?, previewTime?, ... }
 */
export async function extractPoses(file, options, { signal, onProgress, pollMs = 800 } = {}) {
  const clean = Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined));
  const { jobId } = await uploadVideo(file, clean, {
    signal,
    onUploadProgress: (p) => onProgress?.(p, "Enviando o vídeo"),
  });

  const cancelOnServer = () => request("DELETE", `/jobs/${jobId}`).catch(() => {});
  try {
    for (;;) {
      if (signal?.aborted) throw abortError();
      const st = await request("GET", `/jobs/${jobId}`, { signal });
      if (st.status === "done") return st.result;
      if (st.status === "error") throw new ApiError(st.error?.message ?? "Erro na análise do vídeo.", 422);
      if (st.status === "cancelled") throw abortError();
      onProgress?.(st.progress, st.stage);
      await sleep(pollMs, signal);
    }
  } catch (err) {
    if (err.name === "AbortError") await cancelOnServer();
    throw err;
  }
}

/** Treino (câmera fixa): athlete = { massKg, heightM, sex, stance }. */
export const analyzeTraining = (seriesId, body, signal) =>
  request("POST", `/series/${seriesId}/training`, { json: body, signal });

/** Luta: body = { athlete, trackId, opponentHeightM?, cameraMode }. */
export const analyzeFight = (seriesId, body, signal) =>
  request("POST", `/series/${seriesId}/fight`, { json: body, signal });

/** Libera a série no servidor (opcional: ela também expira sozinha). */
export const discardSeries = (seriesId) => request("DELETE", `/series/${seriesId}`).catch(() => {});

/** Recorte do atleta cadastrado no formato aceito pela API. */
export const athleteForApi = (a) => ({ massKg: a.massKg, heightM: a.heightM, sex: a.sex, stance: a.stance });
