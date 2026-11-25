"""The web app's backend: :func:`create_app` builds the stores (jobs, runs, page images, the
server's variables), adds the guards and mounts the routers (``server/routes/``, one per area).
docs/DEVELOPMENT.md maps the rest of ``server/``."""

from __future__ import annotations

import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from agentic_extractor import __version__
from agentic_extractor.environment import load_dotenv, project_root
from agentic_extractor.errors import SERVER_ERRORS, USER_MISTAKES, http_status, one_line
from agentic_extractor.folders import without_root
from agentic_extractor.server import auth
from agentic_extractor.server.context import AppContext, RunStore
from agentic_extractor.server.env_store import EnvStore
from agentic_extractor.server.guards import (
    HOSTS_VAR,
    CrossSiteGuard,
    SecurityHeaders,
    allowed_hosts,
)
from agentic_extractor.server.jobs import JobQueue
from agentic_extractor.server.limits import BodyLimit, Limits
from agentic_extractor.server.pages import PageCache
from agentic_extractor.server.queued import route_failure_message
from agentic_extractor.server.routes import ROUTERS, health
from agentic_extractor.server.static import mount_web_app


def create_app(
    root: Path | None = None, *, job_workers: int | None = None, max_queued: int | None = None
) -> FastAPI:
    project = (root or project_root()).resolve()
    load_dotenv(project / ".env")  # first: its values count for the limits below
    env = EnvStore(dict(os.environ))  # what the server reads from now on (server/env_store.py)
    limits = Limits.from_env(env.snapshot())  # a bad value stops the server, naming it
    context = AppContext(
        root=project,
        jobs=JobQueue(
            workers=job_workers or limits.job_workers,
            max_queued=max_queued or limits.job_queue,
            keep=limits.jobs_keep,
            keep_bytes=limits.jobs_keep_mb * 2**20,
            # With the routes' HTTP errors, naming files relative to the project.
            describe_failure=lambda exc: without_root(route_failure_message(exc), project),
        ),
        runs=RunStore(limits.jobs_keep),
        limits=limits,
        env=env,
        pages=PageCache(limits.page_cache_mb * 2**20, renders=limits.page_renders),
    )

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        yield
        # Queued jobs fail and running ones stop at their next step, so no waiter hangs.
        context.jobs.shutdown()

    # The API's docs are served by routes of our own (server/docs.py), behind the token.
    app = FastAPI(
        lifespan=lifespan,
        title="Agentic Extractor",
        version=__version__,
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
    )
    app.state.context = context
    # A user's mistake raised anywhere under a route (a suite, profile or template that does not
    # load, a key refused, a form not installed): 400 or 422, in one line, never a 500.
    # The server's own lookups (errors.SERVER_ERRORS) the same way: 404, 410, 409, 503.
    for mistake in (*USER_MISTAKES, *SERVER_ERRORS):
        app.add_exception_handler(mistake, _user_mistake)
    # Middleware runs last-added first: the security headers (on every answer, refusals too),
    # the host check, then the body size, then cross-site.
    app.add_middleware(CrossSiteGuard, named=bool((env.get(HOSTS_VAR) or "").strip()))
    app.add_middleware(BodyLimit, max_bytes=limits.max_upload_bytes)
    app.add_middleware(
        TrustedHostMiddleware, allowed_hosts=allowed_hosts(env.snapshot()), www_redirect=False
    )
    app.add_middleware(SecurityHeaders)
    for router in ROUTERS:
        app.include_router(router, dependencies=auth.REQUIRE_TOKEN)
    app.include_router(auth.router)  # /api/session checks the bearer token itself
    app.include_router(health.router)  # open: the container's health check
    mount_web_app(app)  # last: its catch-all route must not shadow the API
    return app


async def _user_mistake(request: Request, exc: Exception) -> JSONResponse:
    """The API's answer to a user's mistake (``errors.USER_MISTAKES``): 400, or 422 for a
    refused setting, with what went wrong in one line, files named relative to the project
    (the client is told no folder of the server's machine)."""
    retry = getattr(exc, "retry_after_s", None)
    headers = {"Retry-After": str(retry)} if retry is not None else None
    detail = without_root(one_line(exc), request.app.state.context.root)
    return JSONResponse({"detail": detail}, status_code=http_status(exc), headers=headers)
