"""Dependências compartilhadas dos roteadores (acesso aos serviços e ao usuário autenticado)."""

from __future__ import annotations

from typing import Optional

from fastapi import Header, HTTPException, Request

from .services.analysis import AnalysisService
from .services.auth import AuthError, bearer_from_header, verify_token
from .services.jobs import JobManager


def get_service(request: Request) -> AnalysisService:
    return request.app.state.service


def get_jobs(request: Request) -> JobManager:
    return request.app.state.jobs


def current_user(request: Request, authorization: Optional[str] = Header(default=None)) -> Optional[str]:
    """Id do usuário do Supabase (ou ``None`` com a autenticação desligada)."""
    try:
        return verify_token(bearer_from_header(authorization), request.app.state.settings)
    except AuthError as e:
        raise HTTPException(status_code=401, detail=str(e), headers={"WWW-Authenticate": "Bearer"}) from e
