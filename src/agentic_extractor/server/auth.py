"""An optional API token for the whole API: the runs, datasets and jobs hold personal data.

With ``AGX_API_TOKEN`` set (in the environment or the project's ``.env``), every ``/api``
request must carry the token, ``/api/meta`` and the API docs (``/api/docs``,
``/api/openapi.json``) included. Only ``POST``/``DELETE /api/session``, ``GET /api/health``
and the built web app's own files (not under ``/api``) are open. A request carries the token either

* as ``Authorization: Bearer <token>`` (scripts, and the web app's own fetches), or
* in the ``agx_session`` cookie, which ``POST /api/session`` sets when called with the bearer
  token, so that page images loaded by ``<img src>`` (which cannot send a header) work too.

Without it a request is refused with 401. Unset (or empty), nothing is checked. The app cannot
change the token (``server/env.py`` READ_ONLY).

The cookie holds when it was issued and an HMAC of that time under the token, not the token:
it opens this API only (HttpOnly, SameSite=Strict, Path=/api), never shows the token itself to
anything that sees the cookie, expires after ``AGX_SESSION_HOURS`` (default 12; the browser
drops it then too, Max-Age) and stops working as soon as the token changes. It is marked
Secure when the request came over https, or always with ``AGX_COOKIE_SECURE=1`` (behind a
proxy that ends TLS, where the server itself sees http); ``AGX_COOKIE_SECURE=0`` never. Every
comparison is constant-time.

:data:`REQUIRE_TOKEN` is applied once, where the routers are included (``server/app.py``);
:data:`router` is ``/api/session``, which checks the bearer token itself.
"""

from __future__ import annotations

import hashlib
import hmac
import time
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from agentic_extractor.environment import TOKEN_VAR
from agentic_extractor.server.models import Session

COOKIE = "agx_session"
SECURE_VAR = "AGX_COOKIE_SECURE"

router = APIRouter(prefix="/api/session")


def expected_token(request: Request) -> str:
    """The configured token; "" when none is (then nothing is checked)."""
    return request.app.state.context.env.get(TOKEN_VAR) or ""


def session_value(token: str, issued: int) -> str:
    """What the ``agx_session`` cookie holds for ``token``, issued at ``issued`` (Unix time)."""
    mac = hmac.new(token.encode(), f"agx_session v2 {issued}".encode(), hashlib.sha256)
    return f"{issued}.{mac.hexdigest()}"


def session_valid(cookie: str, token: str, max_age_s: float, now: float) -> bool:
    """Whether ``cookie`` is a session for ``token`` issued in the last ``max_age_s``."""
    issued, _, _ = cookie.partition(".")
    if not issued.isdigit() or not 0 <= now - int(issued) <= max_age_s:
        return False
    return hmac.compare_digest(cookie.encode(), session_value(token, int(issued)).encode())


def _max_age_s(request: Request) -> float:
    hours: float = request.app.state.context.limits.session_hours
    return hours * 3600


def require_token(request: Request) -> None:
    """Refuse an API request without the token (bearer or session cookie), when one is set."""
    expected = expected_token(request)
    if not expected:
        return
    cookie = request.cookies.get(COOKIE)
    if cookie and session_valid(cookie, expected, _max_age_s(request), time.time()):
        return
    check_bearer(request, expected)


def _secure(request: Request) -> bool:
    forced = request.app.state.context.env.get(SECURE_VAR)
    return forced == "1" if forced in {"0", "1"} else request.url.scheme == "https"


def check_bearer(request: Request, expected: str) -> None:
    """Refuse ``request`` unless it sends ``Authorization: Bearer <expected>``."""
    scheme, _, given = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not given.strip():
        raise _unauthorised("this server needs its API token: send Authorization: Bearer <token>")
    if not hmac.compare_digest(given.strip().encode(), expected.encode()):
        raise _unauthorised("the API token is wrong")


def _unauthorised(detail: str) -> HTTPException:
    return HTTPException(401, detail, headers={"WWW-Authenticate": "Bearer"})


REQUIRE_TOKEN = [Depends(require_token)]


@router.post("", response_model=Session)
def start_session(request: Request, response: Response) -> dict[str, Any]:
    """Set the session cookie, given the bearer token (nothing to do when none is set)."""
    expected = expected_token(request)
    if not expected:
        return {"token_required": False}
    check_bearer(request, expected)
    response.set_cookie(
        COOKIE,
        session_value(expected, int(time.time())),
        max_age=int(_max_age_s(request)),
        httponly=True,
        samesite="strict",
        path="/api",
        secure=_secure(request),
    )
    return {"token_required": True}


@router.delete("", response_model=Session)
def end_session(request: Request, response: Response) -> dict[str, Any]:
    """Clear the session cookie (open: ending a session needs no token)."""
    response.delete_cookie(COOKIE, path="/api", httponly=True, samesite="strict")
    return {"token_required": bool(expected_token(request))}
