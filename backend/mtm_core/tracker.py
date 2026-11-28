"""
Modo luta: separa e acompanha os dois lutadores ao longo do vídeo. Equivalente a ``tracker.js``.

O MediaPipe devolve, a cada quadro, uma lista de pessoas SEM identidade (a ordem pode trocar
entre quadros). Este módulo liga as pessoas de quadros consecutivos pela continuidade da
posição e do tamanho do corpo e devolve uma "trilha" por lutador.

LIMITES: a identidade é acompanhada só por posição, sem olhar a roupa. Quando os dois se
sobrepõem (clinch) a troca de identidade é possível; esses trechos ficam em ``contested`` e
viram aviso para o treinador conferir.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Optional

from ._jsmath import js_round, sign
from .landmarks import LM
from .series import Frame, PoseSeries

MIN_VISIBLE = 0.3


def _center_and_size(landmarks, W: int, H: int) -> Optional[dict]:
    L = landmarks

    def vis(i):
        return L[i][3] >= MIN_VISIBLE

    def px(i):
        return (L[i][0] * W, L[i][1] * H)

    def mid(a, b):
        return ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)

    visible = [i for i in range(len(L)) if vis(i)]
    if len(visible) < 6:
        return None  # detecção fraca demais: provavelmente falsa

    has_hips = vis(LM.LEFT_HIP) and vis(LM.RIGHT_HIP)
    has_sh = vis(LM.LEFT_SHOULDER) and vis(LM.RIGHT_SHOULDER)

    if has_hips:
        center = mid(px(LM.LEFT_HIP), px(LM.RIGHT_HIP))
    elif has_sh:
        center = mid(px(LM.LEFT_SHOULDER), px(LM.RIGHT_SHOULDER))
    else:
        pts = [px(i) for i in visible]
        center = (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))

    if has_hips and has_sh:
        sh = mid(px(LM.LEFT_SHOULDER), px(LM.RIGHT_SHOULDER))
        size = math.hypot(sh[0] - center[0], sh[1] - center[1])
    elif has_sh:
        a, b = px(LM.LEFT_SHOULDER), px(LM.RIGHT_SHOULDER)
        size = math.hypot(a[0] - b[0], a[1] - b[1]) * 1.3
    else:
        ys = [L[i][1] * H for i in visible]
        size = (max(ys) - min(ys)) * 0.3
    return {"center": center, "size": max(size, 20)}


@dataclass
class Track:
    id: str
    label: str
    pose_idx: list  # por quadro: índice em frames[i].poses, ou -1
    coverage: float  # fração de quadros em que aparece (0 a 1)
    contested: list  # quadros em que está colado no outro lutador
    contested_fraction: float

    def to_dict(self, include_indices: bool = False) -> dict:
        out = {
            "id": self.id,
            "label": self.label,
            "coverage": self.coverage,
            "contestedFraction": self.contested_fraction,
        }
        if include_indices:
            out["poseIdx"] = self.pose_idx
            out["contested"] = self.contested
        return out


def track_fighters(
    series: PoseSeries, *, max_tracks: int = 2, gate: float = 3, max_missing_s: float = 1.5
) -> tuple:
    """Rastreia os lutadores. Devolve ``(tracks, warnings)``.

    ``gate``: distância máxima de ligação, em "tamanhos de tronco".
    ``max_missing_s``: tempo sem ver o lutador antes de ele ser "reencontrado".
    """
    if not series.multi:
        raise ValueError("Use extractPoseSeries com { multi: true } para o modo luta")
    W, H = series.width, series.height
    n = len(series.frames)

    tracks: list = []

    def new_track(det, i, t):
        tr = {
            "cx": det["center"][0], "cy": det["center"][1], "vx": 0.0, "vy": 0.0, "size": det["size"],
            "lastT": t, "poseIdx": [-1] * n, "contested": [False] * n,
        }
        tr["poseIdx"][i] = det["k"]
        tracks.append(tr)

    for i in range(n):
        f = series.frames[i]
        if f is None:
            continue

        dets = []
        for k, p in enumerate(f.poses):
            cs = _center_and_size(p.landmarks, W, H)
            if cs:
                dets.append({"k": k, "center": cs["center"], "size": cs["size"]})

        pairs = []
        for ti, tr in enumerate(tracks):
            dt = f.t - tr["lastT"]
            lost = dt > max_missing_s
            ahead = min(dt, 0.3)
            px = tr["cx"] + (0 if lost else tr["vx"] * ahead)
            py = tr["cy"] + (0 if lost else tr["vy"] * ahead)
            for di, d in enumerate(dets):
                cost = math.hypot(d["center"][0] - px, d["center"][1] - py) / max(tr["size"], d["size"])
                if cost <= gate * (2 if lost else 1):
                    pairs.append((cost, ti, di))
        pairs.sort(key=lambda p: p[0])  # estável, como o sort do JS

        used_t, used_d = set(), set()
        for _cost, ti, di in pairs:
            if ti in used_t or di in used_d:
                continue
            used_t.add(ti)
            used_d.add(di)
            tr, d = tracks[ti], dets[di]
            dt = max(1e-3, f.t - tr["lastT"])
            if dt < max_missing_s:
                tr["vx"] = 0.5 * tr["vx"] + 0.5 * ((d["center"][0] - tr["cx"]) / dt)
                tr["vy"] = 0.5 * tr["vy"] + 0.5 * ((d["center"][1] - tr["cy"]) / dt)
            else:
                tr["vx"] = 0.0
                tr["vy"] = 0.0
            tr["cx"], tr["cy"] = d["center"]
            tr["size"] = 0.7 * tr["size"] + 0.3 * d["size"]
            tr["lastT"] = f.t
            tr["poseIdx"][i] = d["k"]

        for di, d in enumerate(dets):  # pessoa sem trilha vira novo lutador, se houver vaga
            if di not in used_d and len(tracks) < max_tracks:
                new_track(d, i, f.t)

        if len(tracks) >= 2:  # dois lutadores colados: a identidade pode ter trocado
            a, b = tracks[0], tracks[1]
            if a["poseIdx"][i] >= 0 and b["poseIdx"][i] >= 0:
                dist = math.hypot(a["cx"] - b["cx"], a["cy"] - b["cy"])
                if dist < 0.8 * ((a["size"] + b["size"]) / 2):
                    a["contested"][i] = b["contested"][i] = True

    labels = ["A", "B", "C", "D"]
    out = []
    for k, tr in enumerate(tracks):
        present = sum(1 for v in tr["poseIdx"] if v >= 0)
        contested = sum(1 for v in tr["contested"] if v)
        out.append(
            Track(
                id=labels[k], label=labels[k], pose_idx=tr["poseIdx"],
                coverage=present / n if n else 0.0, contested=tr["contested"],
                contested_fraction=contested / present if present else 0.0,
            )
        )

    warnings = []
    if len(out) < 2:
        warnings.append("Só um lutador foi detectado: a análise do adversário não está disponível neste vídeo.")
    for tr in out:
        if tr.coverage < 0.5:
            warnings.append(f"O lutador {tr.label} aparece em só {js_round(tr.coverage * 100)}% do vídeo.")
        if tr.contested_fraction > 0.15:
            warnings.append(
                f"O lutador {tr.label} fica colado no outro em {js_round(tr.contested_fraction * 100)}% do tempo: "
                "a identidade pode ter trocado nesses trechos. Confira os golpes marcados."
            )
    return out, warnings


def track_to_series(series: PoseSeries, track: Track) -> PoseSeries:
    """Série de um único lutador (formato usado por cinemática e detector). Preserva ``times``."""
    frames = []
    for i, f in enumerate(series.frames):
        k = track.pose_idx[i]
        if f is None or k < 0:
            frames.append(None)
            continue
        pose = f.poses[k]
        frames.append(Frame(t=f.t, landmarks=pose.landmarks, world=pose.world))
    return PoseSeries(
        fps=series.fps, width=series.width, height=series.height, duration=series.duration,
        frames=frames, times=series.times, multi=False, timing=series.timing,
    )


def box_at(series: PoseSeries, track: Track, i: int) -> Optional[dict]:
    """Caixa (pixels do vídeo) em volta do lutador no quadro ``i``, para a tela de escolha."""
    f = series.frames[i]
    k = track.pose_idx[i]
    if f is None or k < 0:
        return None
    pts = [(p[0] * series.width, p[1] * series.height) for p in f.poses[k].landmarks if p[3] >= MIN_VISIBLE]
    if len(pts) < 4:
        return None
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    pad_x = (max(xs) - min(xs)) * 0.08
    pad_y = (max(ys) - min(ys)) * 0.05
    return {
        "x0": max(0.0, min(xs) - pad_x),
        "y0": max(0.0, min(ys) - pad_y),
        "x1": min(float(series.width), max(xs) + pad_x),
        "y1": min(float(series.height), max(ys) + pad_y),
    }


def best_preview_index(series: PoseSeries, tracks: list) -> int:
    """Quadro bom para o treinador identificar os lutadores: os dois presentes, sem colar,
    entre os do terço inicial do vídeo."""
    n = len(series.frames)
    both = [i for i in range(n) if all(tr.pose_idx[i] >= 0 and not tr.contested[i] for tr in tracks)]
    if both:
        head = both[: max(1, len(both) // 3)]
        return head[len(head) // 2]
    first = next((i for i, v in enumerate(tracks[0].pose_idx) if v >= 0), -1) if tracks else -1
    return first if first >= 0 else 0


def _hip_center_x(series: PoseSeries) -> list:
    out = []
    for f in series.frames:
        if f is None:
            out.append(None)
            continue
        a, b = f.landmarks[LM.LEFT_HIP], f.landmarks[LM.RIGHT_HIP]
        out.append(float((a[0] + b[0]) / 2) if a[3] >= MIN_VISIBLE and b[3] >= MIN_VISIBLE else None)
    return out


def facing_from_opponent(self_series: PoseSeries, other_series: PoseSeries, smooth: int = 9) -> list:
    """Direção (+1 = direita da imagem, -1 = esquerda) em que cada lutador olha, definida pela
    posição do adversário; suavizada por votação numa janela. Devolve um valor por quadro."""
    a = _hip_center_x(self_series)
    b = _hip_center_x(other_series)
    raw = [
        sign(b[i] - x) if x is not None and b[i] is not None and abs(b[i] - x) > 0.01 else 0
        for i, x in enumerate(a)
    ]
    last = next((v for v in raw if v != 0), 1)
    filled = []
    for v in raw:
        if v != 0:
            last = v
        filled.append(last)

    half = smooth // 2
    out = []
    for i in range(len(filled)):
        total = sum(filled[max(0, i - half) : min(len(filled) - 1, i + half) + 1])
        out.append(1 if total >= 0 else -1)
    return out


# ------------------------------------------------------------------ #
# Proximidade do alvo                                                 #
# ------------------------------------------------------------------ #

_STRIKE_JOINT = {
    "wrist": {"left": LM.LEFT_WRIST, "right": LM.RIGHT_WRIST},
    "ankle": {"left": LM.LEFT_ANKLE, "right": LM.RIGHT_ANKLE},
    "knee": {"left": LM.LEFT_KNEE, "right": LM.RIGHT_KNEE},
}
_TARGET_POINTS = [
    LM.NOSE, LM.LEFT_SHOULDER, LM.RIGHT_SHOULDER, LM.LEFT_HIP, LM.RIGHT_HIP, LM.LEFT_KNEE, LM.RIGHT_KNEE,
]


def annotate_target_proximity(strikes: list, self_series: PoseSeries, other_series: Optional[PoseSeries]) -> list:
    """Mede quão perto o membro chegou do corpo do adversário no pico, em "comprimentos de
    tronco" do atacante (0 = encostou). Acrescenta ``targetProximity`` e ``nearTarget``
    (``True`` se a menos de 0,6 tronco).

    É um INDÍCIO, não prova de acerto: em 2D, golpe que passa na frente do adversário (outra
    profundidade) ou que bate na luva parece "perto". Confirme na revisão manual.
    """
    W, H = self_series.width, self_series.height
    out = []
    for s in strikes:
        i = s["framePeak"]
        me = self_series.frames[i]
        op = other_series.frames[i] if other_series is not None else None
        joint = _STRIKE_JOINT.get(s["segment"], {}).get(s["side"])
        none = {**s, "targetProximity": None, "nearTarget": None}
        if me is None or op is None or joint is None or me.landmarks[joint][3] < MIN_VISIBLE:
            out.append(none)
            continue
        L = me.landmarks
        sh = ((L[LM.LEFT_SHOULDER][0] + L[LM.RIGHT_SHOULDER][0]) / 2, (L[LM.LEFT_SHOULDER][1] + L[LM.RIGHT_SHOULDER][1]) / 2)
        hp = ((L[LM.LEFT_HIP][0] + L[LM.RIGHT_HIP][0]) / 2, (L[LM.LEFT_HIP][1] + L[LM.RIGHT_HIP][1]) / 2)
        torso_px = math.hypot((sh[0] - hp[0]) * W, (sh[1] - hp[1]) * H)
        if not (torso_px > 10):
            out.append(none)
            continue
        p = L[joint]
        best = math.inf
        for idx in _TARGET_POINTS:
            q = op.landmarks[idx]
            if q[3] < MIN_VISIBLE:
                continue
            best = min(best, math.hypot((p[0] - q[0]) * W, (p[1] - q[1]) * H))
        if not math.isfinite(best):
            out.append(none)
            continue
        prox = best / torso_px
        out.append({**s, "targetProximity": prox, "nearTarget": prox < 0.6})
    return out
