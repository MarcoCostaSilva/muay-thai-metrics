"""
Utilitários numéricos que reproduzem o comportamento exato de funções do JavaScript.

O núcleo original (JS) usa ``Math.round``, ``Number.prototype.toFixed`` e a mediana
"superior" em vários pontos. O ``round`` do Python arredonda metades para o par mais
próximo, e ``format`` arredonda de outro modo, o que mudaria janelas de suavização e
textos de aviso em casos-limite. Estas funções evitam essa divergência.
"""

from __future__ import annotations

import math
from decimal import ROUND_HALF_UP, Decimal
from typing import Iterable, Sequence


def js_round(x: float) -> int:
    """``Math.round``: metades arredondam para cima (+∞)."""
    return int(math.floor(x + 0.5))


def js_to_fixed(x: float, digits: int = 0) -> str:
    """``Number.prototype.toFixed``: arredonda a expansão decimal exata, metades para longe do zero."""
    if math.isnan(x):
        return "NaN"
    if math.isinf(x):
        return "Infinity" if x > 0 else "-Infinity"
    q = Decimal(abs(x)).quantize(Decimal(1).scaleb(-digits), rounding=ROUND_HALF_UP)
    out = f"{q:.{digits}f}"
    return f"-{out}" if x < 0 and Decimal(out) != 0 else out


def median(values: Iterable[float]) -> float:
    """Mediana clássica (média dos dois centrais em quantidade par). Vazio → NaN."""
    a = sorted(values)
    if not a:
        return math.nan
    m = len(a) // 2
    return a[m] if len(a) % 2 else (a[m - 1] + a[m]) / 2


def median_finite(values: Iterable[float]) -> float:
    """Mediana ignorando NaN/Infinity (``median`` de strikeDetector.js)."""
    return median(v for v in values if math.isfinite(v))


def upper_median(values: Sequence[float]) -> float:
    """Elemento ``floor(n/2)`` da lista ordenada (mediana "superior", usada em escala e fps)."""
    a = sorted(values)
    return a[len(a) // 2]


def sign(x: float) -> int:
    """``Math.sign`` para valores finitos."""
    x = float(x)
    return int(x > 0) - int(x < 0)
