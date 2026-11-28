"""
Estruturas de dados da série temporal de poses (equivalente ao objeto ``series`` do JS).

Formato dos landmarks: matriz (33, 4) com ``[x, y, z, visibilidade]``; ``x`` e ``y``
normalizados de 0 a 1 (multiplicar por largura/altura para obter pixels). ``world``
(opcional) está em metros, com origem no quadril.

``times`` guarda o instante REAL de cada quadro (inclusive dos quadros sem pessoa
detectada, que ficam como ``None`` em ``frames``). É o que mantém a velocidade correta
em vídeo de taxa variável (celular).
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, Optional

import numpy as np

from .landmarks import NUM_LANDMARKS


def _as_lm(raw: Any) -> np.ndarray:
    arr = np.asarray(raw, dtype=float)
    if arr.ndim != 2 or arr.shape[0] != NUM_LANDMARKS or arr.shape[1] not in (3, 4):
        raise ValueError(f"landmarks devem ter formato ({NUM_LANDMARKS}, 4): recebido {arr.shape}")
    if arr.shape[1] == 3:  # sem visibilidade: assume visível (como ``p.visibility ?? 1`` do JS)
        arr = np.hstack([arr, np.ones((arr.shape[0], 1))])
    return arr


@dataclass
class Pose:
    """Uma pessoa detectada em um quadro."""

    landmarks: np.ndarray
    world: Optional[np.ndarray] = None


@dataclass
class Frame:
    """Quadro com pessoa detectada. Em modo luta, ``poses`` traz todas as pessoas."""

    t: float
    landmarks: Optional[np.ndarray] = None
    world: Optional[np.ndarray] = None
    poses: Optional[list] = None


@dataclass
class PoseSeries:
    fps: float
    width: int
    height: int
    duration: float
    frames: list
    times: Optional[list] = None
    multi: bool = False
    timing: Optional[dict] = None  # estatísticas de temporização da extração (FrameClock)

    def __len__(self) -> int:
        return len(self.frames)

    # ----------------------------- JSON -----------------------------

    def to_dict(self, include_frames: bool = True) -> dict:
        out: dict[str, Any] = {
            "fps": self.fps,
            "width": self.width,
            "height": self.height,
            "duration": self.duration,
            "multi": self.multi,
            "frameCount": len(self.frames),
        }
        if self.times is not None:
            out["times"] = [t if math.isfinite(t) else None for t in self.times]
        if self.timing is not None:
            out["timing"] = self.timing
        if include_frames:
            out["frames"] = [_frame_to_dict(f) for f in self.frames]
        return out

    @classmethod
    def from_dict(cls, d: dict) -> "PoseSeries":
        frames: list = []
        multi = bool(d.get("multi", False))
        for f in d["frames"]:
            if f is None:
                frames.append(None)
                continue
            if f.get("poses") is not None:
                multi = True
                poses = [
                    Pose(_as_lm(p["landmarks"]), _as_lm(p["world"]) if p.get("world") is not None else None)
                    for p in f["poses"]
                ]
                frames.append(Frame(t=float(f["t"]), poses=poses))
            else:
                frames.append(
                    Frame(
                        t=float(f["t"]),
                        landmarks=_as_lm(f["landmarks"]),
                        world=_as_lm(f["world"]) if f.get("world") is not None else None,
                    )
                )
        times = d.get("times")
        return cls(
            fps=float(d["fps"]),
            width=int(d["width"]),
            height=int(d["height"]),
            duration=float(d.get("duration", 0.0)),
            frames=frames,
            times=[math.nan if t is None else float(t) for t in times] if times is not None else None,
            multi=multi,
            timing=d.get("timing"),
        )


def _frame_to_dict(f: Optional[Frame]) -> Optional[dict]:
    if f is None:
        return None
    if f.poses is not None:
        return {
            "t": f.t,
            "poses": [
                {"landmarks": p.landmarks.tolist(), "world": p.world.tolist() if p.world is not None else None}
                for p in f.poses
            ],
        }
    return {
        "t": f.t,
        "landmarks": f.landmarks.tolist(),
        "world": f.world.tolist() if f.world is not None else None,
    }


def detection_rate(series: PoseSeries) -> float:
    """Fração de quadros com pessoa detectada (valida a qualidade do vídeo)."""
    if not series.frames:
        return 0.0
    return sum(1 for f in series.frames if f is not None) / len(series.frames)


def frame_time(series: PoseSeries, i: int) -> float:
    """Instante real do quadro ``i``: ``series.times[i]`` (preferido), senão ``frame.t``, senão NaN."""
    if series.times is not None and i < len(series.times):
        ts = series.times[i]
        if ts is not None and math.isfinite(ts):
            return float(ts)
    f = series.frames[i]
    if f is not None and f.t is not None and math.isfinite(f.t):
        return float(f.t)
    return math.nan
