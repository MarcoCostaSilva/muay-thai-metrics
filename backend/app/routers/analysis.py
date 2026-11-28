"""Análises sobre uma série de poses já extraída: treino, luta, calibração e cinemática."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends

from mtm_core.calibration import calibrate_from_reference
from mtm_core.serialization import sanitize

from ..deps import current_user, get_service
from ..schemas import (
    CalibrationRequest, FightRequest, KinematicsRequest, ReferenceCalibrationRequest, TrainingRequest,
)
from ..services.analysis import AnalysisService

router = APIRouter(tags=["análise"])


@router.get("/series/{series_id}")
def series_info(series_id: str, user: Optional[str] = Depends(current_user), svc: AnalysisService = Depends(get_service)):
    return svc.series_info(series_id, user)


@router.delete("/series/{series_id}", status_code=204)
def delete_series(series_id: str, user: Optional[str] = Depends(current_user), svc: AnalysisService = Depends(get_service)):
    svc.store.get(series_id, user)  # valida a posse
    svc.store.delete(series_id)


@router.post("/series/{series_id}/training")
def training(series_id: str, body: TrainingRequest, user: Optional[str] = Depends(current_user),
             svc: AnalysisService = Depends(get_service)):
    """Treino (câmera fixa): calibra, detecta golpes e calcula os índices de potência."""
    return svc.training(series_id, body.to_params(), user)


@router.post("/series/{series_id}/fight")
def fight(series_id: str, body: FightRequest, user: Optional[str] = Depends(current_user),
          svc: AnalysisService = Depends(get_service)):
    """Luta/câmera na mão: análise do lutador escolhido (e do adversário)."""
    return svc.fight(series_id, body.to_params(), user)


@router.post("/series/{series_id}/calibration")
def calibration(series_id: str, body: CalibrationRequest, user: Optional[str] = Depends(current_user),
                svc: AnalysisService = Depends(get_service)):
    return svc.calibration(series_id, body.to_params(), user)


@router.post("/series/{series_id}/kinematics")
def kinematics(series_id: str, body: KinematicsRequest, user: Optional[str] = Depends(current_user),
               svc: AnalysisService = Depends(get_service)):
    """Posição, velocidade e aceleração de uma articulação (para gráficos e conferência)."""
    return svc.kinematics(series_id, body.to_params(), user)


@router.post("/calibration/reference")
def calibration_reference(body: ReferenceCalibrationRequest, _user: Optional[str] = Depends(current_user)):
    """Escala por objeto de tamanho conhecido (não precisa de vídeo)."""
    p = body.to_params()
    return sanitize(calibrate_from_reference(p["p1"], p["p2"], p["lengthM"]))
