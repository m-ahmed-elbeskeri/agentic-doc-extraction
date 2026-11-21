"""Plug-ins: installed packages that register providers, OCR engines or forms.

A package declares an entry point in the group :data:`GROUP` naming a module; importing that
module registers what it adds (``vlm.register_provider``, ``ocr_engines.register``,
``forms.register_form``). :func:`load_plugins` imports every one, once per process. Nothing
calls it at start-up: the registries call it at their first lookup (``vlm.providers`` and
``create_vlm_client``, ``ocr_engines.create_engine``, ``forms.form_contract`` and the
``validation`` settings), so the CLI, the server, scripts and tests all see plug-ins without
doing anything, and before any settings are checked against a registry.

A plug-in that fails to import is logged, with its name, and skipped; the rest still load.
"""

from __future__ import annotations

import importlib.metadata
import logging
import threading

log = logging.getLogger(__name__)

GROUP = "agentic_extractor.plugins"

_lock = threading.RLock()  # re-entrant: a plug-in's import may look a registry up itself
_loaded = False


def load_plugins() -> list[str]:
    """Import every plug-in entry point, the first time only; the names of those imported."""
    global _loaded  # noqa: PLW0603  (once per process, by design)
    with _lock:  # another thread waits until every plug-in has registered
        if _loaded:
            return []
        _loaded = True  # set first, so a registry looked up during an import does not recurse
        imported = []
        for entry in importlib.metadata.entry_points(group=GROUP):
            try:
                entry.load()
            except Exception:  # a broken plug-in must not stop the others, or the app
                log.exception("plug-in %r (%s) failed to load; skipped", entry.name, entry.value)
                continue
            imported.append(entry.name)
        if imported:
            log.info("loaded plug-ins: %s", ", ".join(imported))
        return imported
