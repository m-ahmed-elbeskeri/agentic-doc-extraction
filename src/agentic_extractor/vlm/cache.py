"""On-disk response cache: re-running an eval never re-bills identical VLM requests."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

from agentic_extractor.files import read_json_cache, write_json_atomic
from agentic_extractor.vlm.base import VlmClient, VlmRequest, VlmResponse

log = logging.getLogger(__name__)


class CachingVlm(VlmClient):
    def __init__(self, inner: VlmClient, cache_dir: str | Path) -> None:
        self.inner = inner
        self.provider = inner.provider
        self.model = inner.model
        self.cache_dir = Path(cache_dir)

    def close(self) -> None:
        self.inner.close()

    def cache_identity(self) -> tuple[Any, ...]:
        return self.inner.cache_identity()

    def complete_json(self, request: VlmRequest) -> VlmResponse:
        key = request.fingerprint(*self.inner.cache_identity())
        path = self.cache_dir / f"{key[:32]}.json"
        stored = read_json_cache(path)  # a damaged entry is a miss: ask again and rewrite it
        if isinstance(stored, dict) and "data" in stored and "model" in stored:
            log.debug("vlm cache hit %s", path.name)
            return VlmResponse(
                stored["data"], stored["model"], stored.get("usage", {}), cached=True
            )
        response = self.inner.complete_json(request)
        write_json_atomic(
            path, {"data": response.data, "model": response.model, "usage": response.usage}
        )
        return response
