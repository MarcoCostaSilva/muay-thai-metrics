"""Configuração por variáveis de ambiente (prefixo ``MTM_``)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field


def _bool(name: str, default: bool) -> bool:
    v = os.environ.get(name)
    return default if v is None else v.strip().lower() in ("1", "true", "yes", "sim", "on")


@dataclass
class Settings:
    #: Origens permitidas pelo CORS (frontend Vite em desenvolvimento por padrão).
    cors_origins: list = field(default_factory=lambda: ["http://localhost:5173", "http://127.0.0.1:5173"])
    #: Exige token JWT do Supabase (cabeçalho Authorization: Bearer ...).
    auth_required: bool = False
    #: Segredo HS256 do JWT do Supabase (Project Settings > API > JWT Secret).
    supabase_jwt_secret: str = ""
    #: Alternativa para projetos com chaves assimétricas: URL JWKS do Supabase.
    supabase_jwks_url: str = ""
    max_upload_mb: int = 800
    max_workers: int = 2  # análises de vídeo simultâneas (cada uma usa muita CPU)
    series_ttl_s: int = 3600
    series_max: int = 8
    job_ttl_s: int = 3600
    default_model: str = "heavy"
    tmp_dir: str = ""

    @classmethod
    def from_env(cls) -> "Settings":
        s = cls()
        origins = os.environ.get("MTM_CORS_ORIGINS")
        if origins:
            s.cors_origins = [o.strip() for o in origins.split(",") if o.strip()]
        s.auth_required = _bool("MTM_AUTH_REQUIRED", s.auth_required)
        s.supabase_jwt_secret = os.environ.get("SUPABASE_JWT_SECRET", "")
        s.supabase_jwks_url = os.environ.get("SUPABASE_JWKS_URL", "")
        s.max_upload_mb = int(os.environ.get("MTM_MAX_UPLOAD_MB", s.max_upload_mb))
        s.max_workers = int(os.environ.get("MTM_MAX_WORKERS", s.max_workers))
        s.series_ttl_s = int(os.environ.get("MTM_SERIES_TTL_S", s.series_ttl_s))
        s.series_max = int(os.environ.get("MTM_SERIES_MAX", s.series_max))
        s.default_model = os.environ.get("MTM_DEFAULT_MODEL", s.default_model)
        s.tmp_dir = os.environ.get("MTM_TMP_DIR", "")
        return s
