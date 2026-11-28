"""Saúde e metadados do servidor."""

from __future__ import annotations

from fastapi import APIRouter, Request

from mtm_core.calibration import HEIGHT_RATIO
from mtm_core.pipeline import ANALYSIS_VERSION
from mtm_core.power_index import ANTHROPOMETRY, EFFECTIVE_MASS_WEIGHTS
from mtm_core.strike_detector import MIN_FOOT_RISE_M, SEGMENTS

router = APIRouter(tags=["sistema"])


@router.get("/health")
def health():
    return {"status": "ok", "analysisVersion": ANALYSIS_VERSION}


@router.get("/meta")
def meta(request: Request):
    """Constantes e limiares do núcleo (documentam as premissas dos cálculos)."""
    return {
        "analysisVersion": ANALYSIS_VERSION,
        "authRequired": request.app.state.settings.auth_required,
        "maxUploadMb": request.app.state.settings.max_upload_mb,
        "heightRatio": HEIGHT_RATIO,
        "minFootRiseM": MIN_FOOT_RISE_M,
        "strikeThresholds": {s["group"]: {"minPeak": s["min_peak"], "minSepS": s["min_sep_s"],
                                         "maxPlausible": s["max_plausible"]} for s in SEGMENTS},
        "anthropometry": ANTHROPOMETRY,
        "effectiveMassWeights": EFFECTIVE_MASS_WEIGHTS,
    }
