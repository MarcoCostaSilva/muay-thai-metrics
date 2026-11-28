"""Verificação do token JWT do Supabase (o frontend continua usando o login do Supabase)."""

from __future__ import annotations

from typing import Optional

from ..config import Settings


class AuthError(Exception):
    """Token ausente, inválido ou expirado."""


def verify_token(token: Optional[str], settings: Settings) -> Optional[str]:
    """Devolve o id do usuário (claim ``sub``) ou ``None`` se a autenticação estiver desligada."""
    if not settings.auth_required:
        return None
    if not token:
        raise AuthError("Faça login: token de acesso ausente.")
    import jwt  # PyJWT

    try:
        if settings.supabase_jwks_url:
            key = jwt.PyJWKClient(settings.supabase_jwks_url).get_signing_key_from_jwt(token).key
            claims = jwt.decode(token, key, algorithms=["ES256", "RS256"], audience="authenticated")
        elif settings.supabase_jwt_secret:
            claims = jwt.decode(token, settings.supabase_jwt_secret, algorithms=["HS256"], audience="authenticated")
        else:
            raise AuthError("Servidor sem SUPABASE_JWT_SECRET/SUPABASE_JWKS_URL configurado.")
    except jwt.PyJWTError as e:
        raise AuthError(f"Token inválido ou expirado: {e}") from e
    sub = claims.get("sub")
    if not sub:
        raise AuthError("Token sem identificação de usuário.")
    return str(sub)


def bearer_from_header(value: Optional[str]) -> Optional[str]:
    if not value:
        return None
    parts = value.split()
    return parts[1] if len(parts) == 2 and parts[0].lower() == "bearer" else None
