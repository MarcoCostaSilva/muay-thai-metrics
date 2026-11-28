"""Conversão dos resultados para JSON seguro (NaN/Infinity não existem em JSON)."""

from __future__ import annotations

import math
from typing import Any

import numpy as np


def sanitize(obj: Any) -> Any:
    """Converte recursivamente tipos NumPy em nativos e NaN/Infinity em ``None``."""
    if obj is None or isinstance(obj, (str, bool)):
        return obj
    if isinstance(obj, (np.bool_,)):
        return bool(obj)
    if isinstance(obj, (int, np.integer)):
        return int(obj)
    if isinstance(obj, (float, np.floating)):
        f = float(obj)
        return f if math.isfinite(f) else None
    if isinstance(obj, np.ndarray):
        return sanitize(obj.tolist())
    if isinstance(obj, dict):
        return {str(k): sanitize(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple, set)):
        return [sanitize(v) for v in obj]
    if hasattr(obj, "to_dict"):
        return sanitize(obj.to_dict())
    raise TypeError(f"Tipo não serializável: {type(obj).__name__}")
