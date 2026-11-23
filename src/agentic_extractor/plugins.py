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
from typing import Generic, TypeVar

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


T = TypeVar("T")


class Registry(Generic[T]):
    """Things registered by name that a setting or a template names: the OCR engines, the model
    providers, the forms, the field kinds, the derived rules. Built-ins register like any
    plug-in; a name already taken is an error unless ``replace`` is set (a copied plug-in that
    kept a name would otherwise replace the original without a word). Looking one up loads the
    plug-ins first (``plugins=False``: a registry plug-ins fill while they load)."""

    def __init__(self, what: str, *, plugins: bool = True) -> None:
        self.what = what  # "an OCR engine": for the messages
        self._plugins = plugins
        self._items: dict[str, T] = {}

    def register(self, name: str, item: T, *, replace: bool = False) -> T:
        if name in self._items and not replace:
            raise ValueError(
                f"{self.what} named {name!r} is already registered: give yours its own name, "
                "or pass replace=True"
            )
        self._items[name] = item
        return item

    def taken(self, name: str) -> bool:
        """Whether ``name`` is registered already (no plug-in is loaded to tell)."""
        return name in self._items

    def get(self, name: str) -> T | None:
        """The item registered as ``name``, or None."""
        self._load()
        return self._items.get(name)

    def names(self) -> list[str]:
        """Every registered name, in the order they were registered."""
        self._load()
        return list(self._items)

    def items(self) -> list[T]:
        self._load()
        return list(self._items.values())

    def _load(self) -> None:
        if self._plugins:
            load_plugins()
