"""REST API + web app (optional extra ``[server]``). Launch with ``agx serve``."""

from agentic_extractor.server.app import create_app

__all__ = ["create_app"]
