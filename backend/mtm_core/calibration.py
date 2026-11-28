"""
Calibração: descobre quantos METROS vale cada PIXEL da imagem (``meters_per_pixel``).

Equivalente a ``calibration.js``. Dois métodos:

1. REFERÊNCIA (mais preciso): objeto de tamanho conhecido (fita de 1 m) filmado no MESMO
   PLANO do atleta; o usuário marca as duas pontas na imagem.
2. ALTURA DO ATLETA (prático, menos preciso): usa a altura cadastrada e a distância
   nariz→calcanhar medida nos ~2 s iniciais com o atleta parado em pé. Depende de uma razão
   antropométrica aproximada (``HEIGHT_RATIO``); incerteza típica de ±4%.

A escala só vale para objetos no plano em que foi medida (paralelo à lente): um punho que
se aproxima da câmera fica em outra profundidade e tem a velocidade sub/superestimada.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Optional

from ._jsmath import js_to_fixed, median
from .landmarks import LM
from .series import PoseSeries

#: Razão (distância vertical nariz→calcanhar) / (estatura) com o atleta em pé (aproximada).
HEIGHT_RATIO = 0.9


@dataclass
class Calibration:
    method: str
    meters_per_pixel: Optional[float]
    uncertainty_pct: float
    quality: str = "ok"
    warnings: list = field(default_factory=list)
    pixel_height: Optional[float] = None
    cross_check_diff_pct: Optional[float] = None

    def to_dict(self) -> dict:
        out = {
            "method": self.method,
            "metersPerPixel": self.meters_per_pixel,
            "uncertaintyPct": self.uncertainty_pct,
            "quality": self.quality,
            "warnings": list(self.warnings),
        }
        if self.pixel_height is not None:
            out["pixelHeight"] = self.pixel_height
        if self.cross_check_diff_pct is not None:
            out["crossCheckDiffPct"] = self.cross_check_diff_pct
        return out


def _relative_spread(values: list) -> float:
    """Desvio absoluto mediano relativo (robusto a quadros ruins)."""
    med = median(values)
    if med == 0:
        return math.inf
    return median([abs(v - med) for v in values]) / med


def calibrate_from_reference(p1: dict, p2: dict, length_m: float) -> Calibration:
    """Escala a partir de um objeto de tamanho conhecido. ``p1``/``p2``: ``{"x", "y"}`` em pixels."""
    pixel_length = math.hypot(p2["x"] - p1["x"], p2["y"] - p1["y"])
    if not (length_m > 0):
        raise ValueError("lengthM deve ser maior que zero")
    if pixel_length < 20:
        raise ValueError("Pontos de referência muito próximos: clique nas duas pontas do objeto")

    uncertainty_pct = ((2 * math.sqrt(2)) / pixel_length) * 100  # erro de clique típico de ~2 px
    warnings = []
    if uncertainty_pct > 2:
        warnings.append("Referência pequena na imagem: use um objeto maior ou aproxime a câmera.")
    return Calibration(
        method="reference",
        meters_per_pixel=length_m / pixel_length,
        uncertainty_pct=uncertainty_pct,
        quality="warning" if warnings else "ok",
        warnings=warnings,
    )


def calibrate_from_height(
    series: PoseSeries,
    height_m: float,
    *,
    duration_s: float = 2,
    ratio: float = HEIGHT_RATIO,
    min_visibility: float = 0.6,
    start_time: Optional[float] = None,
) -> Calibration:
    """Mede a altura em pixels (nariz→calcanhar) nos primeiros segundos e converte."""
    if not (0.5 < height_m < 2.5):
        raise ValueError("Altura inválida: informe em metros (ex.: 1.75)")

    first = next((f for f in series.frames if f is not None), None)
    if first is None:
        raise ValueError("Nenhum quadro com atleta detectado")
    t0 = start_time if start_time is not None else first.t

    heights_px: list = []
    tilts: list = []
    for f in series.frames:
        if f is None or f.t < t0 or f.t > t0 + duration_s:
            continue
        nose = f.landmarks[LM.NOSE]
        l_heel = f.landmarks[LM.LEFT_HEEL]
        r_heel = f.landmarks[LM.RIGHT_HEEL]
        if nose[3] < min_visibility or l_heel[3] < min_visibility or r_heel[3] < min_visibility:
            continue
        hx = ((l_heel[0] + r_heel[0]) / 2) * series.width
        hy = ((l_heel[1] + r_heel[1]) / 2) * series.height
        nx = nose[0] * series.width
        ny = nose[1] * series.height
        dx = nx - hx
        dy = ny - hy
        heights_px.append(math.hypot(dx, dy))
        tilts.append(abs(dx) / max(1.0, abs(dy)))  # 0 = totalmente vertical

    if len(heights_px) < 10:
        raise ValueError(
            "Poucos quadros com corpo inteiro visível no início do vídeo. "
            "Peça ao atleta para ficar parado em pé, com o corpo todo no quadro, por 2 s."
        )

    pixel_height = median(heights_px)
    spread = _relative_spread(heights_px)
    tilt = median(tilts)

    warnings = []
    if spread > 0.03:
        warnings.append("O atleta se mexeu durante a calibração: peça para ficar parado.")
    if tilt > 0.12:
        warnings.append("O atleta não está ereto ou está de frente/diagonal: a escala pode errar.")
    if pixel_height < 0.3 * series.height:
        warnings.append("O atleta ocupa pouco da imagem: aproxime a câmera para ganhar precisão.")

    return Calibration(
        method="height",
        meters_per_pixel=(height_m * ratio) / pixel_height,
        pixel_height=pixel_height,
        uncertainty_pct=4 + spread * 100,  # 4% da razão antropométrica + instabilidade
        quality="warning" if warnings else "ok",
        warnings=warnings,
    )


def calibrate(
    series: PoseSeries,
    *,
    height_m: Optional[float] = None,
    reference: Optional[dict] = None,
    ratio: float = HEIGHT_RATIO,
    start_time: Optional[float] = None,
    duration_s: float = 2,
) -> Calibration:
    """Escolhe o melhor método disponível: referência (se informada) ou altura.

    ``reference``: ``{"p1": {"x","y"}, "p2": {"x","y"}, "lengthM": float}``.
    """
    if reference:
        result = calibrate_from_reference(reference["p1"], reference["p2"], reference["lengthM"])
        if height_m:
            try:  # verificação cruzada com a altura
                by_height = calibrate_from_height(
                    series, height_m, ratio=ratio, start_time=start_time, duration_s=duration_s
                )
                diff = abs(by_height.meters_per_pixel - result.meters_per_pixel) / result.meters_per_pixel * 100
                result.cross_check_diff_pct = diff
                if diff > 8:
                    result.warnings.append(
                        f"A escala pela altura difere {js_to_fixed(diff, 0)}% da referência: "
                        "confira se a fita está no plano do atleta e se a altura cadastrada está correta."
                    )
                    result.quality = "warning"
            except Exception:  # noqa: BLE001 - sem corpo inteiro: segue só com a referência
                pass
        return result

    if not height_m:
        raise ValueError("Informe heightM (altura do atleta) ou reference (objeto de tamanho conhecido)")
    return calibrate_from_height(series, height_m, ratio=ratio, start_time=start_time, duration_s=duration_s)


def height_ratio_from_reference(series: PoseSeries, height_m: float, reference: dict, **opts) -> float:
    """Razão nariz→calcanhar/estatura dos SEUS atletas, medida numa sessão com fita de referência."""
    ref = calibrate_from_reference(reference["p1"], reference["p2"], reference["lengthM"])
    opts = {**opts, "ratio": 1}
    h = calibrate_from_height(series, height_m, **opts)
    segment_m = h.pixel_height * ref.meters_per_pixel
    return segment_m / height_m
