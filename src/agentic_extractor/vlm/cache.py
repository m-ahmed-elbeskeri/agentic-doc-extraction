"""On-disk response cache: re-running an eval never re-bills identical VLM requests."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from agentic_extractor.vlm.base import VlmClient, VlmRequest, VlmResponse

log = logging.getLogger(__name__)


class CachingVlm(VlmClient):
    def __init__(self, inner: VlmClient, cache_dir: str | Path) -> None:
        self.inner = inner
        self.provider = inner.provider
        self.model = inner.model
        self.cache_dir = Path(cache_dir)

    def cache_identity(self) -> tuple[Any, ...]:
        return self.inner.cache_identity()

    def complete_json(self, request: VlmRequest) -> VlmResponse:
        key = request.fingerprint(*self.inner.cache_identity())
        path = self.cache_dir / f"{key[:32]}.json"
        if path.exists():
            stored = json.loads(path.read_text(encoding="utf-8"))
            log.debug("vlm cache hit %s", path.name)
            return VlmResponse(
                stored["data"], stored["model"], stored.get("usage", {}), cached=True
            )
        response = self.inner.complete_json(request)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(
            json.dumps({"data": response.data, "model": response.model, "usage": response.usage}),
            encoding="utf-8",
        )
        return response
