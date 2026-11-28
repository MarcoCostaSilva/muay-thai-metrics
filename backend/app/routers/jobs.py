"""Envio do vídeo e acompanhamento da extração de poses (tarefa em segundo plano)."""

from __future__ import annotations

import os
import re
import tempfile
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile

from ..deps import current_user, get_jobs, get_service
from ..schemas import ExtractOptions
from ..services.analysis import AnalysisService
from ..services.jobs import JobManager

router = APIRouter(prefix="/jobs", tags=["extração"])

_CHUNK = 1024 * 1024


async def _save_upload(video: UploadFile, max_bytes: int, tmp_dir: str) -> str:
    suffix = os.path.splitext(video.filename or "")[1].lower()
    suffix = suffix if re.fullmatch(r"\.[a-z0-9]{1,5}", suffix) else ".mp4"
    fd, path = tempfile.mkstemp(suffix=suffix, prefix="mtm-", dir=tmp_dir or None)
    size = 0
    try:
        with os.fdopen(fd, "wb") as out:
            while chunk := await video.read(_CHUNK):
                size += len(chunk)
                if size > max_bytes:
                    raise HTTPException(status_code=413, detail=f"Vídeo maior que o limite de {max_bytes // (1024 * 1024)} MB")
                out.write(chunk)
    except BaseException:
        try:
            os.remove(path)
        except OSError:
            pass
        raise
    if size == 0:
        os.remove(path)
        raise HTTPException(status_code=400, detail="Arquivo de vídeo vazio")
    return path


@router.post("/extract", status_code=202)
async def start_extraction(
    request: Request,
    video: UploadFile = File(...),
    options: str = Form("{}"),
    user: Optional[str] = Depends(current_user),
    service: AnalysisService = Depends(get_service),
    jobs: JobManager = Depends(get_jobs),
):
    """Recebe o vídeo (multipart) e inicia a extração de poses. O vídeo é apagado ao final."""
    try:
        opts = ExtractOptions.model_validate_json(options)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=f"Opções inválidas: {e}") from e
    settings = request.app.state.settings
    path = await _save_upload(video, settings.max_upload_mb * 1024 * 1024, settings.tmp_dir)
    params = opts.to_params()
    params.setdefault("model", settings.default_model)
    return {"jobId": jobs.submit(service.make_extraction_job(path, params, user), user)}


@router.get("/{job_id}")
def job_status(job_id: str, user: Optional[str] = Depends(current_user), jobs: JobManager = Depends(get_jobs)):
    return jobs.status(job_id, user)


@router.delete("/{job_id}")
def cancel_job(job_id: str, user: Optional[str] = Depends(current_user), jobs: JobManager = Depends(get_jobs)):
    return jobs.cancel(job_id, user)
