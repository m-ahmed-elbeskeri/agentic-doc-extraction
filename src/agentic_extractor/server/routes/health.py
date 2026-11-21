"""GET /api/health: whether the server answers. Open even with an API token (the container's
health check calls it), and it says nothing else."""

from __future__ import annotations

from fastapi import APIRouter

from agentic_extractor.server.models import Health

router = APIRouter(prefix="/api")


@router.get("/health", response_model=Health)
def health() -> Health:
    return {"status": "ok"}
