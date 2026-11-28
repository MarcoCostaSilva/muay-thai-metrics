"""Aplicação FastAPI. Execute com: ``uvicorn app.main:app --reload`` (a partir de ``backend/``)."""

from __future__ import annotations

from contextlib import asynccontextmanager
from typing import Optional

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from mtm_core.pipeline import ANALYSIS_VERSION

from .config import Settings
from .routers import analysis, jobs, power, system
from .services.analysis import AnalysisService
from .services.jobs import JobManager
from .services.store import NotFoundError, SeriesStore

API_PREFIX = "/api/v1"


def create_app(
    settings: Optional[Settings] = None,
    service: Optional[AnalysisService] = None,
    job_manager: Optional[JobManager] = None,
) -> FastAPI:
    """Fábrica da aplicação. ``service`` permite injetar um detector falso nos testes."""
    settings = settings or Settings.from_env()
    store = SeriesStore(ttl_s=settings.series_ttl_s, max_items=settings.series_max)
    svc = service or AnalysisService(store)
    jobs_mgr = job_manager or JobManager(max_workers=settings.max_workers, ttl_s=settings.job_ttl_s)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        yield
        jobs_mgr.shutdown()

    app = FastAPI(title="Muay Thai Metrics API", version=ANALYSIS_VERSION, lifespan=lifespan,
                  description="Processamento de vídeo (poses, calibração, cinemática, golpes e potência).")
    app.state.settings = settings
    app.state.service = svc
    app.state.jobs = jobs_mgr

    app.add_middleware(
        CORSMiddleware, allow_origins=settings.cors_origins, allow_credentials=False,
        allow_methods=["*"], allow_headers=["*"],
    )

    @app.exception_handler(NotFoundError)
    async def _not_found(_r: Request, exc: NotFoundError):
        return JSONResponse(status_code=404, content={"detail": str(exc.args[0] if exc.args else "Não encontrado")})

    @app.exception_handler(ValueError)
    async def _invalid(_r: Request, exc: ValueError):
        return JSONResponse(status_code=422, content={"detail": str(exc)})

    for r in (system.router, jobs.router, analysis.router, power.router):
        app.include_router(r, prefix=API_PREFIX)
    return app


app = create_app()
