"""Guards for a server on this machine: which host names it answers, and no cross-site writes.

* **Host names.** Only requests whose ``Host`` is ``127.0.0.1``, ``localhost`` or ``[::1]`` are
  answered (400 otherwise), so a web page cannot reach the server through a name it controls
  that resolves to this machine (DNS rebinding). ``AGX_ALLOWED_HOSTS`` adds names, comma
  separated (``extract.example.com``, ``*.example.com``); ``*`` turns the check off.
* **Cross-site writes.** A browser sends a form POST (``multipart/form-data``) to any site
  without asking it first, so any page the user opens could queue paid extractions. A request
  that is not a GET, HEAD or OPTIONS is refused with 403 when the browser says it comes from
  another site (``Sec-Fetch-Site: cross-site``) or its ``Origin`` is not this server (the
  ``Host`` it was sent to). Requests without either header (curl, scripts) are not browsers'
  and pass. With ``AGX_ALLOWED_HOSTS`` set (a server reached by a real name), a write must
  also say ``Sec-Fetch-Site: same-origin`` or ``none``: ``same-site`` is any page under the
  same domain (``other.example.com`` for ``extract.example.com``), which is not this app.

Both apply whether or not an API token is set (``server/auth.py``); ``server/app.py`` adds
them, the host check through Starlette's ``TrustedHostMiddleware``.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from urllib.parse import urlsplit

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from agentic_extractor.environment import LOOPBACK_HOSTS

HOSTS_VAR = "AGX_ALLOWED_HOSTS"
SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})


def allowed_hosts(env: Mapping[str, str]) -> list[str]:
    """The host names the server answers: this machine's, plus ``AGX_ALLOWED_HOSTS`` in ``env``
    (the server's variables, ``EnvStore.snapshot``)."""
    extra = [h.strip().lower() for h in env.get(HOSTS_VAR, "").split(",") if h.strip()]
    return [*LOOPBACK_HOSTS, *extra]


# What the browser may say of a write's origin when the server has a real name: this page, or
# the user's own action (typing the address, a bookmark).
OWN_FETCH_SITES = frozenset({"same-origin", "none"})


def cross_site_reason(method: str, headers: dict[str, str], *, named: bool = False) -> str | None:
    """Why a request is refused as cross-site, or None when it may go on. ``named``: the
    server is reached by a name of its own (``AGX_ALLOWED_HOSTS`` is set), so another page of
    the same site is refused too."""
    if method in SAFE_METHODS:
        return None
    fetch_site = headers.get("sec-fetch-site", "").lower()
    if fetch_site == "cross-site" or (named and fetch_site and fetch_site not in OWN_FETCH_SITES):
        return "a request from another site may not change anything here"
    origin = headers.get("origin")
    if origin is None:
        return None
    own = headers.get("host", "").lower()
    if origin == "null" or urlsplit(origin).netloc.lower() != own:
        return f"a request from {origin} may not change anything here"
    return None


class CrossSiteGuard:
    """ASGI middleware refusing cross-site writes (see the module docstring)."""

    def __init__(self, app: ASGIApp, *, named: bool = False) -> None:
        self.app = app
        self.named = named  # AGX_ALLOWED_HOSTS is set: see cross_site_reason

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            headers = {k.decode("latin-1"): v.decode("latin-1") for k, v in scope["headers"]}
            reason = cross_site_reason(scope["method"], headers, named=self.named)
            if reason is not None:
                body = json.dumps({"detail": reason}).encode()
                await send(
                    {
                        "type": "http.response.start",
                        "status": 403,
                        "headers": [
                            (b"content-type", b"application/json"),
                            (b"content-length", str(len(body)).encode()),
                        ],
                    }
                )
                await send({"type": "http.response.body", "body": body})
                return
        await self.app(scope, receive, send)


# Sent with every response: never framed by another page (clickjacking the Settings page or a
# delete button), and never sniffed into another content type than the one declared.
SECURITY_HEADERS: tuple[tuple[bytes, bytes], ...] = (
    (b"x-frame-options", b"DENY"),
    (b"content-security-policy", b"frame-ancestors 'none'"),
    (b"x-content-type-options", b"nosniff"),
)


class SecurityHeaders:
    """ASGI middleware adding :data:`SECURITY_HEADERS` to every HTTP response, the refusals of
    the other guards and the web app's own files included (a header already set is kept)."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                present = {k.lower() for k, _ in message.get("headers", [])}
                extra = [(k, v) for k, v in SECURITY_HEADERS if k not in present]
                message = {**message, "headers": [*message.get("headers", []), *extra]}
            await send(message)

        await self.app(scope, receive, with_headers)
