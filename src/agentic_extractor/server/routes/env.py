"""The Settings page: environment variables (keys, tracing secrets, folders).

GET /api/env          every variable the app knows, values masked, and whether each may be
                      changed by this request (``editable``)
PUT /api/env/{name}   set or unset one (for this process, or also in the project's .env)
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Request

from agentic_extractor.environment import is_loopback
from agentic_extractor.server.context import Ctx, get_context
from agentic_extractor.server.env_store import check_path, describe, write
from agentic_extractor.server.models import EnvListing
from agentic_extractor.server.schemas import EnvBody

router = APIRouter(prefix="/api/env")


def env_editable(request: Request) -> bool:
    """Whether this request may change the environment (API keys, folders).

    ``AGX_ENV_EDIT=1`` or ``0`` decides outright. Otherwise only a client on this machine may,
    judged by the connection's peer address. That is *not* safe behind a reverse proxy running
    on the same host (nginx, Caddy, a Kubernetes sidecar): every request then arrives from
    127.0.0.1, so everyone counts as local. Deployments behind a proxy must set
    ``AGX_ENV_EDIT=0``. Forwarded headers are deliberately not trusted, since any client can
    send them.
    """
    forced = get_context(request).env.get("AGX_ENV_EDIT")
    if forced in {"0", "1"}:
        return forced == "1"
    host = request.client.host if request.client else ""
    return is_loopback(host)


@router.get("", response_model=EnvListing)
def env_list(request: Request, ctx: Ctx) -> dict[str, Any]:
    editable = env_editable(request)
    return {
        "editable": editable,
        "dotenv": ctx.dotenv.name,
        # What the page's relative folders are relative to: the project folder, by its name
        # (where it is on the server is not the client's business).
        "root": ctx.root.name,
        "vars": describe(ctx.dotenv, ctx.env, ctx.root, editable=editable),
    }


@router.put("/{name}", response_model=EnvListing)
def env_set(name: str, body: EnvBody, request: Request, ctx: Ctx) -> dict[str, Any]:
    if not env_editable(request):
        raise HTTPException(403, "the environment can only be changed from this machine")
    if body.value and (problem := check_path(ctx.root, name, body.value, ctx.env)):
        raise HTTPException(400, problem)
    try:
        write(ctx.env, ctx.dotenv, name, body.value or None, persist=body.persist)
    except KeyError as exc:
        raise HTTPException(400, f"{name} cannot be set from the app") from exc
    return env_list(request, ctx)
