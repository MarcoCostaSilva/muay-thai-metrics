"""Índices de potência, resumo por tipo, modelos de força de impacto e exportação CSV."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends
from fastapi.responses import Response

from mtm_core.power_index import (
    add_power_metrics, effective_mass, fit_impact_models, predict_impact_force, summarize_by_type,
)
from mtm_core.serialization import sanitize

from ..deps import current_user
from ..schemas import FitImpactRequest, PowerMetricsRequest, PredictImpactRequest, SummaryRequest
from ..services.reporting import strikes_to_csv

router = APIRouter(prefix="/power", tags=["potência"])


@router.post("/effective-mass")
def effective_mass_endpoint(body: PowerMetricsRequest, _u: Optional[str] = Depends(current_user)):
    ath = body.athlete.to_params()
    return {g: effective_mass(g, ath) for g in ("hand", "foot", "knee")}


@router.post("/metrics")
def metrics(body: PowerMetricsRequest, _u: Optional[str] = Depends(current_user)):
    """Acrescenta ``power`` a cada golpe (massa efetiva, momentum, energia, potência, força de aceleração)."""
    return sanitize({"strikes": add_power_metrics(body.strikes, body.athlete.to_params())})


@router.post("/summary")
def summary(body: SummaryRequest, _u: Optional[str] = Depends(current_user)):
    return sanitize(summarize_by_type(body.strikes, body.include_flagged))


@router.post("/impact-models/fit")
def fit(body: FitImpactRequest, _u: Optional[str] = Depends(current_user)):
    """Calibra força de impacto x momentum com golpes medidos em sensor (log-log)."""
    samples = [s.to_params() | {"forceN": s.force_n} for s in body.samples]
    return sanitize(fit_impact_models(samples, body.min_samples))


@router.post("/impact-models/predict")
def predict(body: PredictImpactRequest, _u: Optional[str] = Depends(current_user)):
    return sanitize({"prediction": predict_impact_force(body.models, body.strike)})


@router.post("/export/strikes.csv")
def export_csv(body: SummaryRequest, _u: Optional[str] = Depends(current_user)):
    return Response(strikes_to_csv(body.strikes), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="golpes.csv"'})
