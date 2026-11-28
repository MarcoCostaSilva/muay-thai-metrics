"""
Detecção e classificação de golpes. Equivalente a ``strikeDetector.js`` (versão corrigida).

Para cada pico de velocidade de punho, tornozelo ou joelho, delimita o golpe (início, pico,
fim), calcula as métricas e classifica o tipo por regras simples.

ATENÇÃO: a classificação do tipo é HEURÍSTICA (regras de trajetória em 2D). Velocidade e
tempo são medidos; o "tipo" deve ser validado com anotação manual antes de uso em decisões.
Golpes em direção à câmera têm pouco deslocamento no plano da imagem e podem ser subestimados.

Correções incorporadas a partir dos testes complementares (ver docs/MIGRATION.md):

* a volta (retração) do membro, quando mais rápida que a ida, não suprime mais o golpe: os
  filtros de retração e de passo rodam ANTES da supressão por intervalo mínimo;
* a retilinidade é medida só na IDA (início → ponto de maior extensão);
* pé que sobe menos de ``MIN_FOOT_RISE_M`` é passo, não chute (``meta.discardedSteps``).

A classificação é feita por um ``StrikeClassifier`` (padrão: ``RuleBasedClassifier``, as
regras originais), ponto de extensão para futuros modelos de IA (ex.: PyTorch) sem alterar
o detector.
"""

from __future__ import annotations

import math
from collections import Counter
from typing import Optional, Protocol

import numpy as np

from ._jsmath import js_round, median_finite
from .kinematics import Kinematics, joint_kinematics
from .landmarks import LM
from .series import PoseSeries

SEGMENTS = [
    {
        "name": "wrist",
        "group": "hand",
        "index": {"left": LM.LEFT_WRIST, "right": LM.RIGHT_WRIST},
        "min_peak": 3.0,  # m/s: abaixo disso é movimento de guarda, não golpe
        "min_sep_s": 0.15,  # intervalo mínimo entre dois golpes da mesma mão
        "max_plausible": 20,  # acima disso provavelmente é erro de tracking
    },
    {
        "name": "ankle",
        "group": "foot",
        "index": {"left": LM.LEFT_ANKLE, "right": LM.RIGHT_ANKLE},
        "min_peak": 3.5,
        "min_sep_s": 0.3,
        "max_plausible": 30,
    },
    {
        "name": "knee",
        "group": "knee",
        "index": {"left": LM.LEFT_KNEE, "right": LM.RIGHT_KNEE},
        "min_peak": 2.5,
        "min_sep_s": 0.3,
        "max_plausible": 20,
    },
]

MIN_DISPLACEMENT_M = 0.15  # golpes com menos que isso são ignorados
RETRACTION_BACK_M = 0.05  # recuo maior que isso = retração do golpe
MIN_FOOT_RISE_M = 0.15  # pé que sobe menos que isso em todo o movimento = passo


# ------------------------------------------------------------------ #
# Classificação (ponto de extensão)                                   #
# ------------------------------------------------------------------ #


class StrikeClassifier(Protocol):
    def __call__(self, strike: dict, lead_side: Optional[str]) -> str: ...


class RuleBasedClassifier:
    """Regras originais: retilinidade da ida + lado da mão + altura do pé em relação ao quadril."""

    def __call__(self, e: dict, lead_side: Optional[str]) -> str:
        if e["group"] == "hand":
            if e["straightness"] >= 0.8:
                if lead_side is None:
                    return "soco reto"  # base desconhecida (adversário)
                return "jab" if e["side"] == lead_side else "direto (cross)"
            return "gancho/soco curvo"
        if e["group"] == "knee":
            return "joelhada"
        # Pé: trajetória reta e baixa = teep; curva = chute circular
        if e["straightness"] >= 0.75 and not (e["heightRelHipM"] > 0.15):
            return "teep (chute frontal)"
        return "chute circular"


def kick_height_label(strike: dict) -> Optional[str]:
    """Altura do alvo estimada a partir do ponto mais alto do tornozelo (regra aproximada)."""
    h = strike.get("heightRelHipM")
    if strike.get("group") != "foot" or h is None or not math.isfinite(h):
        return None
    if h < -0.15:
        return "baixo"
    if h <= 0.25:
        return "médio"
    return "alto"


# ------------------------------------------------------------------ #
# Utilidades                                                          #
# ------------------------------------------------------------------ #


def estimate_facing(series: PoseSeries) -> int:
    """Direção para onde o atleta olha no plano da imagem: +1 (direita) ou -1 (esquerda).

    Usa a ponta do pé em relação ao calcanhar, mais estável que o nariz.
    """
    diffs = []
    for f in series.frames:
        if f is None:
            continue
        lh, rh = f.landmarks[LM.LEFT_HEEL], f.landmarks[LM.RIGHT_HEEL]
        lt, rt = f.landmarks[LM.LEFT_FOOT_INDEX], f.landmarks[LM.RIGHT_FOOT_INDEX]
        if lh[3] < 0.5 or rh[3] < 0.5 or lt[3] < 0.5 or rt[3] < 0.5:
            continue
        diffs.append((lt[0] - lh[0] + (rt[0] - rh[0])) / 2)
    m = median_finite(diffs)
    return -1 if math.isfinite(m) and m < 0 else 1


def _local_maxima(speed: list, min_peak: float) -> list:
    out = []
    for i in range(1, len(speed) - 1):
        s = speed[i]
        if not math.isfinite(s) or s < min_peak:
            continue
        if s > speed[i - 1] and s >= speed[i + 1]:
            out.append(i)
    return out


def _suppress_nearby(events: list, min_sep_s: float) -> list:
    """Mantém só o maior golpe dentro de ``min_sep_s`` (depois dos filtros de retração e passo)."""
    kept: list = []
    for e in sorted(events, key=lambda e: -e["peakSpeed"]):
        if all(abs(e["tPeak"] - o["tPeak"]) >= min_sep_s for o in kept):
            kept.append(e)
    return kept


def _segment_around(speed: list, peak_idx: int) -> tuple:
    """Delimita o golpe: anda do pico para cada lado até a velocidade cair abaixo de 15% do
    pico ou chegar a um vale fundo (< 30% do pico) seguido de novo aumento."""
    peak = speed[peak_idx]
    floor = max(0.15 * peak, 0.5)

    def walk(direction: int) -> int:
        i = peak_idx
        run_min = peak
        while True:
            n = i + direction
            if n < 0 or n >= len(speed) or not math.isfinite(speed[n]):
                break
            s = speed[n]
            if s < floor:
                break
            run_min = min(run_min, s)
            if s > run_min * 1.15 and run_min < 0.3 * peak:
                break
            i = n
        return i

    return walk(-1), walk(1)


def _mean_visibility(series: PoseSeries, index: int, a: int, b: int) -> float:
    total, n = 0.0, 0
    for i in range(a, b + 1):
        f = series.frames[i]
        total += float(f.landmarks[index][3]) if f is not None else 0.0
        n += 1
    return total / n if n else 0.0


def _overlaps(p: dict, q: dict, tol: float = 0.05) -> bool:
    return p["tStart"] - tol < q["tEnd"] and q["tStart"] - tol < p["tEnd"]


def _nanmean2(a: float, b: float) -> float:
    vals = [v for v in (a, b) if math.isfinite(v)]
    return sum(vals) / len(vals) if vals else math.nan


# ------------------------------------------------------------------ #
# Detecção                                                            #
# ------------------------------------------------------------------ #


def detect_strikes(
    series: PoseSeries,
    *,
    meters_per_pixel: Optional[float] = None,
    stance: str = "orthodox",
    body_frame: Optional[dict] = None,
    facing_by_frame: Optional[list] = None,
    fighter: str = "athlete",
    facing: Optional[int] = None,
    thresholds: Optional[dict] = None,
    window: Optional[int] = None,
    order: Optional[int] = None,
    classifier: Optional[StrikeClassifier] = None,
) -> dict:
    """Detecta golpes. Devolve ``{"strikes": [...], "meta": {...}, "warnings": [...]}``.

    ``meters_per_pixel`` (câmera fixa, vem de ``calibrate``) ou ``body_frame={"heightM": ...}``
    (câmera na mão). ``stance``: "orthodox" (esquerda à frente), "southpaw" ou outro valor
    (base desconhecida). ``facing_by_frame``: +1/-1 por quadro (ex.: voltado ao adversário).
    ``thresholds``: ``{"hand", "foot", "knee"}`` em m/s. Os golpes usam as chaves camelCase do JS.
    """
    thresholds = thresholds or {}
    if not body_frame and not (meters_per_pixel is not None and meters_per_pixel > 0):
        raise ValueError("Informe metersPerPixel (calibrate()) ou bodyFrame: { heightM } (câmera na mão)")

    classify = classifier or RuleBasedClassifier()
    facing_v = facing if facing is not None else estimate_facing(series)

    def facing_at(i: int) -> int:
        if facing_by_frame is not None and i < len(facing_by_frame) and facing_by_frame[i] is not None:
            return facing_by_frame[i]
        return facing_v

    lead_side = "right" if stance == "southpaw" else "left" if stance == "orthodox" else None
    kin_kwargs = dict(window=window, order=order)
    if body_frame:
        kin_kwargs["body_frame"] = body_frame
    else:
        kin_kwargs["meters_per_pixel"] = meters_per_pixel

    warnings = []
    if series.fps < 120:
        warnings.append(
            f"Vídeo com {js_round(series.fps)} fps: os picos de velocidade tendem a ser "
            "subestimados. Use 120 a 240 fps para golpes rápidos."
        )
    if body_frame:
        warnings.append(
            "Modo corpo: velocidades relativas ao quadril do lutador (não ao chão), com escala pelo tamanho do tronco "
            "(incerteza de 10 a 15%). Não compare diretamente com sessões de câmera fixa calibrada."
        )

    kin: dict = {}
    for seg in SEGMENTS:
        for side in ("left", "right"):
            kin[f"{seg['name']}:{side}"] = joint_kinematics(series, seg["index"][side], **kin_kwargs)
    hip_l = joint_kinematics(series, LM.LEFT_HIP, **kin_kwargs)
    hip_r = joint_kinematics(series, LM.RIGHT_HIP, **kin_kwargs)
    hip_y = [_nanmean2(a, b) for a, b in zip(hip_l.y.tolist(), hip_r.y.tolist())]

    events: list = []
    discarded_retractions = 0
    discarded_steps = 0

    for seg in SEGMENTS:
        min_peak = thresholds.get(seg["group"])
        if min_peak is None:
            min_peak = seg["min_peak"]

        for side in ("left", "right"):
            k: Kinematics = kin[f"{seg['name']}:{side}"]
            speed = k.speed.tolist()
            kx, ky, kt, kaccel = k.x.tolist(), k.y.tolist(), k.t.tolist(), k.accel.tolist()
            accepted: list = []

            for pk in _local_maxima(speed, min_peak):
                a, b = _segment_around(speed, pk)
                if b <= a:
                    continue

                # Ponto de maior extensão (mais distante do início) e trajetória até lá
                far, far_dist, path, path_to_far = a, 0.0, 0.0, 0.0
                for i in range(a + 1, b + 1):
                    if not math.isfinite(kx[i]) or not math.isfinite(kx[i - 1]):
                        continue
                    path += math.hypot(kx[i] - kx[i - 1], ky[i] - ky[i - 1])
                    d = math.hypot(kx[i] - kx[a], ky[i] - ky[a])
                    if d > far_dist:
                        far_dist, far, path_to_far = d, i, path
                if far_dist < MIN_DISPLACEMENT_M:
                    continue

                forward_m = (kx[far] - kx[a]) * facing_at(pk)  # + = para frente
                rise_m = ky[a] - ky[far]  # + = subiu (y da imagem cresce para baixo)

                max_rise_m = 0.0  # subida máxima em relação ao início do golpe
                for i in range(a, b + 1):
                    r = ky[a] - ky[i]
                    if math.isfinite(r) and r > max_rise_m:
                        max_rise_m = r

                # Retração: o membro voltando depois do golpe também tem velocidade alta
                is_knee = seg["group"] == "knee"
                if forward_m < -RETRACTION_BACK_M and not (is_knee and rise_m > 0.1):
                    discarded_retractions += 1
                    continue

                # Passo: o pé avança rente ao chão (deslocamento do lutador, não chute)
                if seg["group"] == "foot" and max_rise_m < MIN_FOOT_RISE_M:
                    discarded_steps += 1
                    continue

                peak_accel, speed_sum, speed_n = 0.0, 0.0, 0
                for i in range(a, b + 1):
                    if math.isfinite(kaccel[i]) and kaccel[i] > peak_accel:
                        peak_accel = kaccel[i]
                    if math.isfinite(speed[i]):
                        speed_sum += speed[i]
                        speed_n += 1

                # Retilinidade da IDA (a volta do membro não entra na conta)
                straightness = min(1.0, far_dist / path_to_far) if path_to_far > 0 else 0.0
                confidence = _mean_visibility(series, seg["index"][side], a, b)

                height_rel_hip = math.nan  # ponto mais alto do segmento em relação ao quadril
                for i in range(a, b + 1):
                    h = hip_y[i] - ky[i]
                    if math.isfinite(h) and not (h <= height_rel_hip):
                        height_rel_hip = h

                flags = []
                if confidence < 0.6:
                    flags.append("baixa_visibilidade")
                if speed[pk] > seg["max_plausible"]:
                    flags.append("velocidade_implausivel")

                accepted.append(
                    {
                        "fighter": fighter,
                        "segment": seg["name"],
                        "group": seg["group"],
                        "side": side,
                        "limb": f"{seg['name']}_{side}",
                        "frameStart": a,
                        "framePeak": pk,
                        "frameEnd": b,
                        "tStart": kt[a],
                        "tPeak": kt[pk],
                        "tEnd": kt[b],
                        "durationMs": (kt[b] - kt[a]) * 1000,
                        "timeToPeakMs": (kt[pk] - kt[a]) * 1000,
                        "peakSpeed": speed[pk],
                        "meanSpeed": speed_sum / speed_n if speed_n else math.nan,
                        "peakAccel": peak_accel,
                        "displacementM": far_dist,
                        "pathLengthM": path_to_far,
                        "straightness": straightness,
                        "forwardM": forward_m,
                        "riseM": rise_m,
                        "maxRiseM": max_rise_m,
                        "heightRelHipM": height_rel_hip,
                        "confidence": confidence,
                        "flags": flags,
                    }
                )
            events.extend(_suppress_nearby(accepted, seg["min_sep_s"]))

    # --- Resolução de sobreposições entre membros ---

    def first(pred, pool):
        return next((o for o in pool if pred(o)), None)

    # 1) Joelho x tornozelo do mesmo lado: fica quem tem o pico maior
    pool = events
    kept = []
    for e in pool:
        if e["group"] == "knee":
            foot = first(lambda o: o["group"] == "foot" and o["side"] == e["side"] and _overlaps(e, o), pool)
            if foot and not (e["peakSpeed"] > foot["peakSpeed"] * 1.1):
                continue
        elif e["group"] == "foot":
            knee = first(lambda o: o["group"] == "knee" and o["side"] == e["side"] and _overlaps(e, o), pool)
            if knee and knee["peakSpeed"] > e["peakSpeed"] * 1.1:
                continue
        kept.append(e)
    events = kept

    # 2) Mãos balançando durante um chute/joelhada: descarta se bem mais lentas
    pool = events
    events = [
        e
        for e in pool
        if e["group"] != "hand"
        or not first(lambda o: o["group"] != "hand" and _overlaps(e, o) and e["peakSpeed"] < o["peakSpeed"] * 0.7, pool)
    ]

    for e in events:
        e["type"] = classify(e, lead_side)

    events.sort(key=lambda e: e["tPeak"])
    for i, e in enumerate(events):
        e["id"] = i + 1

    return {
        "strikes": events,
        "warnings": warnings,
        "meta": {
            "fps": series.fps,
            "facing": "direita" if facing_v == 1 else "esquerda",
            "stance": stance,
            "fighter": fighter,
            "frame": "body" if body_frame else "image",
            "discardedRetractions": discarded_retractions,
            "discardedSteps": discarded_steps,
            "counts": dict(Counter(e["type"] for e in events)),
        },
    }
