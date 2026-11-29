import asyncio
import logging
import uuid
from dataclasses import dataclass
from typing import Any

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import httpx
from jose import ExpiredSignatureError, JWTError, jwt

from app.core.config import get_settings

logger = logging.getLogger(__name__)
_bearer = HTTPBearer(auto_error=False)

FALLBACK_JWKS: dict[str, Any] = {
    "17ff08fb-b983-4013-be48-04caa4068c2e": {
        "alg": "ES256",
        "crv": "P-256",
        "ext": True,
        "key_ops": ["verify"],
        "kid": "17ff08fb-b983-4013-be48-04caa4068c2e",
        "kty": "EC",
        "use": "sig",
        "x": "9OrJA9qGH2M1tc0CRzBMYjp0UD3B33GlkYntzS_sYlQ",
        "y": "cDimuXJvOJ0kwiiDJHw-RyzSgIxDlheXlCGhnNSUsME",
    }
}

_jwks_cache: dict[str, Any] = dict(FALLBACK_JWKS)
_jwks_cache_expires = float("inf")
_jwks_lock = asyncio.Lock()


async def _load_jwks(supabase_url: str, force_refresh: bool = False) -> dict[str, Any]:
    global _jwks_cache, _jwks_cache_expires
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        loop = asyncio.get_event_loop()

    if not force_refresh and _jwks_cache and loop.time() < _jwks_cache_expires:
        return _jwks_cache

    async with _jwks_lock:
        if not force_refresh and _jwks_cache and loop.time() < _jwks_cache_expires:
            return _jwks_cache

        last_error: Exception | None = None
        for attempt in range(2):
            try:
                async with httpx.AsyncClient(timeout=10.0) as client:
                    response = await client.get(f"{supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json")
                response.raise_for_status()
                payload = response.json()
                keys = payload.get("keys") if isinstance(payload, dict) else None
                if isinstance(keys, list):
                    _jwks_cache = {key["kid"]: key for key in keys if isinstance(key, dict) and isinstance(key.get("kid"), str)}
                    _jwks_cache_expires = loop.time() + 86400  # 24h cache
                    return _jwks_cache
            except Exception as error:
                last_error = error
                if attempt == 0:
                    await asyncio.sleep(0.5)

        # If network call failed, fallback to existing cache or known keys
        if _jwks_cache:
            return _jwks_cache
        if FALLBACK_JWKS:
            _jwks_cache = dict(FALLBACK_JWKS)
            _jwks_cache_expires = loop.time() + 86400
            return _jwks_cache

        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase signing keys could not be retrieved.",
        ) from last_error


@dataclass(frozen=True)
class AuthenticatedUser:
    id: uuid.UUID
    email: str | None
    claims: dict[str, Any]


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
) -> AuthenticatedUser:
    settings = get_settings()
    secret = settings.supabase_jwt_secret
    if (secret is None or not secret.get_secret_value()) and not settings.supabase_url:
        logger.error("auth.failed reason=jwt_verification_unconfigured")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Supabase JWT verification is not configured. Set SUPABASE_JWT_SECRET or SUPABASE_URL for signing-key verification.",
        )
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        logger.warning("auth.failed reason=missing_or_invalid_bearer_header")
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="A bearer access token is required.")

    algorithm = None
    try:
        try:
            header = jwt.get_unverified_header(credentials.credentials)
        except JWTError:
            logger.warning("auth.failed reason=invalid_jwt_header")
            raise
        algorithm = header.get("alg")
        if algorithm == "HS256" and secret is not None and secret.get_secret_value():
            signing_key = secret.get_secret_value()
        elif algorithm in {"RS256", "ES256"} and settings.supabase_url:
            kid = header.get("kid")
            jwks = await _load_jwks(settings.supabase_url)
            signing_key = jwks.get(kid)
            if signing_key is None:
                jwks = await _load_jwks(settings.supabase_url, force_refresh=True)
                signing_key = jwks.get(kid)
            if signing_key is None:
                logger.warning("auth.failed reason=unknown_signing_key alg=%s", algorithm)
                raise JWTError("No matching Supabase public key.")
        else:
            logger.warning("auth.failed reason=unsupported_algorithm alg=%s", algorithm)
            raise JWTError("Unsupported token signing algorithm.")
        options = {"require_sub": True, "require_exp": True}
        decode_args = {"algorithms": [algorithm], "audience": "authenticated", "options": options}
        if settings.supabase_url:
            decode_args["issuer"] = f"{settings.supabase_url.rstrip('/')}/auth/v1"
        claims = jwt.decode(credentials.credentials, signing_key, **decode_args)
        user_id = uuid.UUID(claims["sub"])
    except ExpiredSignatureError:
        logger.warning("auth.failed reason=token_expired alg=%s", algorithm)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Access token is invalid or expired.") from None
    except (JWTError, KeyError, TypeError, ValueError) as error:
        logger.warning("auth.failed reason=token_verification_failed alg=%s error_type=%s", algorithm, type(error).__name__)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Access token is invalid or expired.") from None

    # Defense-in-depth: Reject unverified users if an unconfirmed email is present in claims
    if claims.get("email") and "email_confirmed_at" in claims and claims["email_confirmed_at"] is None and claims.get("role") != "anon":
        logger.warning("auth.failed reason=email_not_confirmed")
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Email address is not confirmed. Please verify your email before accessing Bill Snap APIs.",
        )

    return AuthenticatedUser(id=user_id, email=claims.get("email"), claims=claims)
