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

The cookie holds an HMAC of the token, not the token: it opens this API only (HttpOnly,
SameSite=Strict, Path=/api), never shows the token itself to anything that sees the cookie, and
stops working as soon as the token changes. Every comparison is constant-time.

:data:`REQUIRE_TOKEN` is applied once, where the routers are included (``server/app.py``);
:data:`router` is ``/api/session``, which checks the bearer token itself.
"""

from __future__ import annotations

import hashlib
import hmac
import os
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from agentic_extractor.config import TOKEN_VAR
from agentic_extractor.server.models import Session

COOKIE = "agx_session"

router = APIRouter(prefix="/api/session")


def expected_token() -> str:
    """The configured token; "" when none is (then nothing is checked)."""
    return os.environ.get(TOKEN_VAR, "")


def session_value(token: str) -> str:
    """What the ``agx_session`` cookie holds for ``token``."""
    return hmac.new(token.encode(), b"agx_session v1", hashlib.sha256).hexdigest()


def require_token(request: Request) -> None:
    """Refuse an API request without the token (bearer or session cookie), when one is set."""
    expected = expected_token()
    if not expected:
        return
    cookie = request.cookies.get(COOKIE)
    if cookie and hmac.compare_digest(cookie.encode(), session_value(expected).encode()):
        return
    check_bearer(request, expected)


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
    expected = expected_token()
    if not expected:
        return {"token_required": False}
    check_bearer(request, expected)
    response.set_cookie(
        COOKIE,
        session_value(expected),
        httponly=True,
        samesite="strict",
        path="/api",
        secure=request.url.scheme == "https",
    )
    return {"token_required": True}


@router.delete("", response_model=Session)
def end_session(response: Response) -> dict[str, Any]:
    """Clear the session cookie (open: ending a session needs no token)."""
    response.delete_cookie(COOKIE, path="/api", httponly=True, samesite="strict")
    return {"token_required": bool(expected_token())}
