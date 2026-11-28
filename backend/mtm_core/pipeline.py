"""
Pipelines de análise: orquestram os módulos do núcleo exatamente como o fluxo do frontend
original (``pages/analyze.js``): treino com câmera fixa e luta/câmera na mão.

Entradas e saídas usam os nomes camelCase do JS (``peakSpeed``, ``tPeak``, ``power``...), de
modo que ``sessionsRepo.js`` salva o resultado sem mudanças.
"""

from __future__ import annotations

from typing import Optional

from ._jsmath import js_round
from .calibration import Calibration, calibrate
from .power_index import add_power_metrics, summarize_by_type
from .series import PoseSeries, detection_rate
from .strike_detector import StrikeClassifier, detect_strikes
from .tracker import (
    Track,
    annotate_target_proximity,
    best_preview_index,
    box_at,
    facing_from_opponent,
    track_fighters,
    track_to_series,
)

#: Versão do código de análise: aumente quando mudar limiares ou fórmulas (gravada em cada sessão).
#: 0.2.0 = migração para Python + correções dos testes complementares (janela 60 ms, retração, passo).
ANALYSIS_VERSION = "0.2.0"

BODY_SCALE_UNCERTAINTY_PCT = 15
DEFAULT_OPPONENT_HEIGHT_M = 1.75
LOW_FPS_THRESHOLDS = {"hand": 2.2, "foot": 2.8, "knee": 2.0}


def with_review_fields(strikes: list) -> list:
    """Campos da revisão manual (tipo corrigido e falso positivo), como no frontend."""
    return [{**s, "manualType": None, "falsePositive": False} for s in strikes]


def series_summary(series: PoseSeries) -> dict:
    return {
        "fps": series.fps,
        "width": series.width,
        "height": series.height,
        "duration": series.duration,
        "frameCount": len(series.frames),
        "timing": series.timing,
    }


def analyze_training(
    series: PoseSeries,
    athlete: dict,
    *,
    reference: Optional[dict] = None,
    training_type: str = "bag",
    thresholds: Optional[dict] = None,
    window: Optional[int] = None,
    order: Optional[int] = None,
    classifier: Optional[StrikeClassifier] = None,
) -> dict:
    """Treino (câmera fixa, um atleta): calibra a escala e mede velocidade e potência em m/s."""
    rate = detection_rate(series)
    cal = calibrate(series, height_m=athlete.get("heightM"), reference=reference)
    detected = detect_strikes(
        series,
        meters_per_pixel=cal.meters_per_pixel,
        stance=athlete.get("stance", "orthodox"),
        thresholds=thresholds,
        window=window,
        order=order,
        classifier=classifier,
    )
    strikes = with_review_fields(add_power_metrics(detected["strikes"], athlete))

    warnings = list(detected["warnings"])
    if rate < 0.85:
        warnings.append(
            f"O atleta foi detectado em só {js_round(rate * 100)}% dos quadros: confira enquadramento e iluminação."
        )
    if training_type == "sparring":
        warnings.append(
            'Em sparring há dois lutadores no quadro. Para analisar os dois, use o modo "Luta ou câmera na mão".'
        )
    return {
        "mode": "training",
        "cameraMode": "fixed",
        "series": series_summary(series),
        "calibration": cal.to_dict(),
        "strikes": strikes,
        "summary": {"athlete": summarize_by_type(strikes), "opponent": {}},
        "detectionRate": rate,
        "warnings": warnings,
        "meta": detected["meta"],
        "analysisVersion": ANALYSIS_VERSION,
    }


def prepare_fight(series: PoseSeries, *, max_tracks: int = 2, gate: float = 3, max_missing_s: float = 1.5) -> dict:
    """Separa os lutadores e escolhe o quadro de pré-visualização (para o treinador indicar o atleta).

    Devolve ``tracks`` (objetos ``Track``), ``warnings``, ``previewIndex``, ``previewTime`` e
    ``boxes`` (caixas em pixels do vídeo, uma por lutador presente no quadro).
    """
    tracks, warnings = track_fighters(series, max_tracks=max_tracks, gate=gate, max_missing_s=max_missing_s)
    if not tracks:
        raise ValueError("Nenhum lutador detectado. Confira se o corpo aparece no vídeo e tente o modelo mais preciso.")
    idx = best_preview_index(series, tracks)
    frame = series.frames[idx]
    boxes = []
    for k, tr in enumerate(tracks):
        b = box_at(series, tr, idx)
        if b:
            boxes.append({"trackId": tr.id, "label": tr.label, "colorIndex": k % 2, "box": b})
    return {
        "tracks": tracks,
        "warnings": warnings,
        "previewIndex": idx,
        "previewTime": frame.t if frame else 0.0,
        "boxes": boxes,
    }


def analyze_fight(
    series: PoseSeries,
    tracks: list,
    chosen_id: str,
    athlete: dict,
    *,
    track_warnings: Optional[list] = None,
    opponent_height_m: Optional[float] = None,
    camera_mode: str = "handheld",
    window: Optional[int] = None,
    order: Optional[int] = None,
    classifier: Optional[StrikeClassifier] = None,
) -> dict:
    """Luta/câmera na mão: velocidade relativa ao quadril de cada lutador, escala pelo tronco."""
    athlete_track: Optional[Track] = next((t for t in tracks if t.id == chosen_id), None)
    if athlete_track is None:
        raise ValueError(f"Lutador desconhecido: {chosen_id}")
    others = sorted((t for t in tracks if t is not athlete_track), key=lambda t: -t.coverage)
    opp_track = others[0] if others else None

    sa = track_to_series(series, athlete_track)
    so = track_to_series(series, opp_track) if opp_track else None
    facing_a = facing_from_opponent(sa, so) if so else None
    facing_o = facing_from_opponent(so, sa) if so else None

    low_fps = series.fps < 60
    thresholds = dict(LOW_FPS_THRESHOLDS) if low_fps else {}
    warnings = list(track_warnings or [])
    common = dict(window=window, order=order, classifier=classifier)

    det_a = detect_strikes(
        sa, body_frame={"heightM": athlete["heightM"]}, stance=athlete.get("stance", "orthodox"),
        facing_by_frame=facing_a, fighter="athlete", thresholds=thresholds, **common,
    )
    strikes_a = add_power_metrics(det_a["strikes"], athlete)
    if so:
        strikes_a = annotate_target_proximity(strikes_a, sa, so)

    strikes_o: list = []
    opp_warnings: list = []
    if so:
        det_o = detect_strikes(
            so, body_frame={"heightM": opponent_height_m or DEFAULT_OPPONENT_HEIGHT_M},
            stance="unknown",  # não sabemos a base do adversário
            facing_by_frame=facing_o, fighter="opponent", thresholds=thresholds, **common,
        )
        strikes_o = annotate_target_proximity(det_o["strikes"], so, sa)
        opp_warnings = det_o["warnings"]
        if not opponent_height_m:
            warnings.append(
                f"Altura do adversário não informada: usamos {js_round(DEFAULT_OPPONENT_HEIGHT_M * 100)} cm na escala "
                "dele (afeta a velocidade)."
            )

    if low_fps:
        warnings.append(
            f"Vídeo com {js_round(series.fps)} fps: reduzimos os limiares de detecção para não perder golpes, o que "
            "aumenta os falsos positivos. Revise a lista. Para luta, prefira 60 fps ou mais."
        )
    extra = [w for w in (*det_a["warnings"], *opp_warnings) if "fps" not in w]
    warnings.extend(dict.fromkeys(extra))
    warnings.append("A proximidade do alvo é um indício, não prova de acerto: confirme revendo o golpe.")

    merged = sorted([*strikes_a, *strikes_o], key=lambda s: s["tPeak"])
    strikes = [{**s, "id": i + 1} for i, s in enumerate(with_review_fields(merged))]

    cal = Calibration(
        method="body", meters_per_pixel=None, uncertainty_pct=BODY_SCALE_UNCERTAINTY_PCT, quality="warning", warnings=[]
    )
    return {
        "mode": "fight",
        "cameraMode": camera_mode,
        "series": series_summary(sa),
        "calibration": cal.to_dict(),
        "strikes": strikes,
        "summary": {
            "athlete": summarize_by_type([s for s in strikes if s["fighter"] != "opponent"]),
            "opponent": summarize_by_type([s for s in strikes if s["fighter"] == "opponent"]),
        },
        "detectionRate": athlete_track.coverage,
        "warnings": warnings,
        "opponentHeightM": opponent_height_m,
        "hasOpponent": so is not None,
        "meta": {"athlete": det_a["meta"], "opponent": det_o["meta"] if so else None},
        "analysisVersion": ANALYSIS_VERSION,
    }
