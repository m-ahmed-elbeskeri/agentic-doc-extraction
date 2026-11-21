"""The API's routers, one module per area of the web app."""

from fastapi import APIRouter

from agentic_extractor.server.routes import datasets, docs, env, evals, extract, meta

ROUTERS: tuple[APIRouter, ...] = (
    meta.router,
    extract.router,
    datasets.router,
    evals.router,
    env.router,
    docs.router,
)

__all__ = ["ROUTERS"]
