"""FastAPI backend for the web app: ``create_app`` wires the pieces together.

server/
  context.py    AppContext: project root, folders, settings, datasets, runs and jobs
  auth.py       the optional API token (AGX_API_TOKEN) for every /api route (open: only
                /api/session and /api/health), as a bearer header or the session cookie
  routes/       one APIRouter per area (see each module's docstring for its endpoints)
    meta.py       /api/meta, /api/profiles/{name}
    extract.py    /api/extract, /api/jobs, /api/runs/{id}/pages/{n}, /api/validate
    datasets.py   /api/dataset*, /api/datasets*, /api/documents/{name}/pages/{n}
    evals.py      /api/eval, /api/eval/runs*
    env.py        /api/env
  schemas.py    request bodies
  tunables.py   the settings the app offers as controls
  env.py        environment variables the Settings page can show and set
  jobs.py       the in-process job queue (extractions and evals), with cancelling
  queued.py     running a job from a route and waiting for it
  static.py     the built React app at /
  guards.py     the host names answered, and no cross-site writes (DNS rebinding, CSRF)
"""

from __future__ import annotations

import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from starlette.middleware.trustedhost import TrustedHostMiddleware

from agentic_extractor import __version__
from agentic_extractor.environment import load_dotenv, project_root
from agentic_extractor.server import auth
from agentic_extractor.server.context import AppContext, RunStore
from agentic_extractor.server.env import EnvStore
from agentic_extractor.server.guards import CrossSiteGuard, SecurityHeaders, allowed_hosts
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
    env = EnvStore(dict(os.environ))  # what the server reads from now on (server/env.py)
    limits = Limits.from_env(env.snapshot())  # a bad value stops the server, naming it
    context = AppContext(
        root=project,
        jobs=JobQueue(
            workers=job_workers or limits.job_workers,
            max_queued=max_queued or limits.job_queue,
            keep=limits.jobs_keep,
            keep_bytes=limits.jobs_keep_mb * 2**20,
            describe_failure=route_failure_message,  # with the routes' HTTP errors
        ),
        runs=RunStore(limits.jobs_keep),
        limits=limits,
        env=env,
        pages=PageCache(limits.page_cache_mb * 2**20),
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
    # Middleware runs last-added first: the security headers (on every answer, refusals too),
    # the host check, then the body size, then cross-site.
    app.add_middleware(CrossSiteGuard)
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
