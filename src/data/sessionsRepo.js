/**
 * sessionsRepo.js
 * ---------------------------------------------------------------
 * Salva e consulta sessões de treino e golpes no Supabase
 * (tabelas "sessions", "strikes" e "reference_forces" do schema.sql).
 * Guarda só as métricas: o vídeo e os keypoints brutos não vão para o banco.
 *
 * Fluxo completo de uma análise:
 *
 *   const series   = await extractPoseSeries(video, landmarker);
 *   const cal      = calibrate(series, { heightM: athlete.heightM });
 *   const detected = detectStrikes(series, { metersPerPixel: cal.metersPerPixel, stance: athlete.stance });
 *   const strikes  = addPowerMetrics(detected.strikes, { massKg: athlete.massKg, sex: athlete.sex });
 *
 *   const sessionId = await saveSession({
 *     athlete, series, calibration: cal, strikes,
 *     detectionRate: detectionRate(series),
 *     warnings: detected.warnings,
 *     trainingType: "bag",
 *   });
 */

import { supabase } from "../supabaseClient.js";
import { DataError, unwrap } from "./athletesRepo.js";

/**
 * Versão do código de análise usada quando a API não informa a sua (a API Python devolve
 * `analysisVersion` em cada resultado e ela tem prioridade). Aumente quando mudar limiares
 * ou fórmulas. 0.2.0 = núcleo migrado para Python + correções (janela de 60 ms, retração, passo).
 */
export const ANALYSIS_VERSION = "0.2.0";

const STRIKE_CHUNK = 500; // golpes enviados por requisição
const PAGE = 1000; // limite padrão de linhas por consulta do Supabase

/** Número finito ou null (NaN/Infinity não existem em JSON). */
const num = (x) => (Number.isFinite(x) ? x : null);

function strikeRow(s, sessionId, seq) {
  const p = s.power ?? {}; // golpes do adversário não têm índices de potência (peso desconhecido)
  return {
    session_id: sessionId,
    seq,
    fighter: s.fighter ?? "athlete",
    target_proximity: num(s.targetProximity),
    type: s.type,
    strike_group: s.group,
    side: s.side,
    segment: s.segment,
    t_start_s: num(s.tStart),
    t_peak_s: num(s.tPeak),
    t_end_s: num(s.tEnd),
    duration_ms: num(s.durationMs),
    time_to_peak_ms: num(s.timeToPeakMs),
    peak_speed_ms: num(s.peakSpeed),
    mean_speed_ms: num(s.meanSpeed),
    peak_accel_ms2: num(s.peakAccel),
    displacement_m: num(s.displacementM),
    path_length_m: num(s.pathLengthM),
    straightness: num(s.straightness),
    height_rel_hip_m: num(s.heightRelHipM),
    confidence: num(s.confidence),
    flags: s.flags ?? [],
    effective_mass_kg: num(p.effectiveMassKg),
    momentum: num(p.momentum),
    kinetic_energy_j: num(p.kineticEnergyJ),
    mean_power_w: num(p.meanPowerW),
    accel_force_n: num(p.accelForceN),
    momentum_per_kg: num(p.momentumPerKg),
    manual_type: s.manualType ?? null,
    false_positive: s.falsePositive === true,
  };
}

/**
 * Salva uma sessão e todos os seus golpes. Devolve o id da sessão.
 * Se o envio dos golpes falhar, a sessão é apagada para não ficar pela metade.
 *
 * @param {{
 *   athlete: { id:string, massKg:number, heightM:number, stance:string },
 *   series: object,                 // saída de extractPoseSeries
 *   calibration: object,            // saída de calibrate
 *   strikes: object[],              // saída de addPowerMetrics (com .power)
 *   detectionRate?: number,
 *   trainingType?: "bag"|"pads"|"shadow"|"sparring",
 *   recordedAt?: string|Date,
 *   notes?: string, cameraDistanceM?: number, cameraNote?: string,
 *   poseModel?: string, warnings?: string[],
 *   analysisMode?: "single"|"two_fighters", cameraMode?: "fixed"|"handheld", opponentHeightM?: number,
 * }} input
 */
export async function saveSession(input) {
  const {
    athlete, series, calibration, strikes,
    detectionRate, trainingType = "bag", recordedAt, notes,
    cameraDistanceM, cameraNote, poseModel, warnings = [],
    analysisMode = "single", cameraMode = "fixed", opponentHeightM, analysisVersion,
  } = input;

  if (!athlete?.id) throw new DataError("Atleta não informado.");
  if (strikes.some((s) => !s.power && (s.fighter ?? "athlete") === "athlete")) {
    throw new DataError("Os golpes precisam dos índices de potência: use addPowerMetrics() antes de salvar.");
  }

  const sessionRow = {
    athlete_id: athlete.id,
    recorded_at: recordedAt ? new Date(recordedAt).toISOString() : undefined,
    training_type: trainingType,
    notes: notes ?? null,
    mass_kg_snapshot: athlete.massKg,
    height_m_snapshot: athlete.heightM,
    stance: athlete.stance,
    fps: num(series.fps),
    video_duration_s: num(series.duration),
    video_width: series.width ?? null,
    video_height: series.height ?? null,
    camera_distance_m: cameraDistanceM ?? null,
    camera_note: cameraNote ?? null,
    analysis_mode: analysisMode,
    camera_mode: cameraMode,
    opponent_height_m: opponentHeightM ?? null,
    calibration_method: calibration?.method ?? null,
    meters_per_pixel: num(calibration?.metersPerPixel),
    calibration_uncertainty_pct: num(calibration?.uncertaintyPct),
    calibration_quality: calibration?.quality ?? null,
    detection_rate: num(detectionRate),
    pose_model: poseModel ?? null,
    analysis_version: analysisVersion ?? ANALYSIS_VERSION,
    warnings: [...(calibration?.warnings ?? []), ...warnings],
  };

  const session = unwrap(await supabase.from("sessions").insert(sessionRow).select("id").single());

  try {
    const rows = strikes.map((s, i) => strikeRow(s, session.id, i + 1));
    for (let i = 0; i < rows.length; i += STRIKE_CHUNK) {
      unwrap(await supabase.from("strikes").insert(rows.slice(i, i + STRIKE_CHUNK)));
    }
  } catch (err) {
    await supabase.from("sessions").delete().eq("id", session.id); // desfaz
    throw err;
  }
  return session.id;
}

/** Sessões de um atleta, da mais recente para a mais antiga (com contagem de golpes). */
export async function listSessions(athleteId) {
  const rows = unwrap(
    await supabase
      .from("sessions")
      .select("*, strikes(count)")
      .eq("athlete_id", athleteId)
      .order("recorded_at", { ascending: false })
  );
  return rows.map((r) => ({ ...r, strikeCount: r.strikes?.[0]?.count ?? 0 }));
}

/** Busca todas as linhas de uma consulta paginada (o Supabase limita a 1000 por vez). */
async function fetchAll(buildQuery) {
  const all = [];
  for (let from = 0; ; from += PAGE) {
    const rows = unwrap(await buildQuery().range(from, from + PAGE - 1));
    all.push(...rows);
    if (rows.length < PAGE) break;
  }
  return all;
}

/** Sessão completa com a lista de golpes em ordem. */
export async function getSession(sessionId) {
  const session = unwrap(await supabase.from("sessions").select("*").eq("id", sessionId).single());
  const strikes = await fetchAll(() =>
    supabase.from("strikes").select("*").eq("session_id", sessionId).order("seq", { ascending: true })
  );
  return { ...session, strikes };
}

export async function deleteSession(sessionId) {
  unwrap(await supabase.from("sessions").delete().eq("id", sessionId));
  return { ok: true };
}

/** Evolução do atleta por sessão e tipo de golpe (view athlete_progress, usada no dashboard). */
export async function getProgress(athleteId) {
  return fetchAll(() =>
    supabase
      .from("athlete_progress")
      .select("*")
      .eq("athlete_id", athleteId)
      .order("recorded_at", { ascending: true })
  );
}

/** O treinador corrige o tipo do golpe ou marca falso positivo (mede a taxa de acerto do detector). */
export async function reviewStrike(strikeId, { manualType, falsePositive } = {}) {
  const changes = {};
  if (manualType !== undefined) changes.manual_type = manualType;
  if (falsePositive !== undefined) changes.false_positive = falsePositive;
  if (!Object.keys(changes).length) throw new DataError("Nada para atualizar.");
  unwrap(await supabase.from("strikes").update(changes).eq("id", strikeId));
  return { ok: true };
}

/** Registra a força medida por um sensor para um golpe (base da calibração de força). */
export async function addReferenceForce(strikeId, forceN, sensor) {
  if (!(forceN > 0)) throw new DataError("Informe a força medida em Newtons (maior que zero).");
  if (!sensor?.trim()) throw new DataError("Informe qual sensor mediu a força.");
  unwrap(
    await supabase
      .from("reference_forces")
      .upsert({ strike_id: strikeId, force_n: forceN, sensor: sensor.trim() }, { onConflict: "strike_id" })
  );
  return { ok: true };
}

/**
 * Amostras para fitImpactModels() do powerIndex.js:
 * golpes que têm força de referência medida.
 * @returns {Promise<Array<{ type:string, momentum:number, forceN:number }>>}
 */
export async function getCalibrationSamples() {
  const rows = await fetchAll(() =>
    supabase.from("reference_forces").select("force_n, strikes(type, momentum, false_positive, flags)")
  );
  return rows
    .filter((r) => r.strikes && !r.strikes.false_positive && r.strikes.momentum != null)
    .map((r) => ({
      type: r.strikes.type,
      momentum: Number(r.strikes.momentum),
      forceN: Number(r.force_n),
    }));
}
