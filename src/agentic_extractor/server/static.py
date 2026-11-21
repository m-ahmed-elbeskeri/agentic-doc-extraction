"""Serves the built React app (``web/`` -> ``server/static``) when it has been built."""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

STATIC_DIR = Path(__file__).with_name("static")


def mount_web_app(app: FastAPI, static_dir: Path = STATIC_DIR) -> bool:
    """Serve the single-page app at ``/``; False (and nothing mounted) if it is not built.

    Register it after every API route: its catch-all route answers any path not taken.
    """
    if not (static_dir.is_dir() and (static_dir / "index.html").exists()):
        return False
    app.mount("/assets", StaticFiles(directory=static_dir / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str) -> FileResponse:
        if path.startswith("api/"):
            raise HTTPException(404, "unknown API route")
        candidate = (static_dir / path).resolve()
        if path and candidate.is_file() and static_dir.resolve() in candidate.parents:
            return FileResponse(candidate)
        # Always revalidate the shell so a rebuilt bundle (hashed asset names) is picked up.
        return FileResponse(static_dir / "index.html", headers={"Cache-Control": "no-cache"})

    return True
