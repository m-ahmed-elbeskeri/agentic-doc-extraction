"""The registry of field kinds: what a value is (a name, a date, an NI number, ...), so how it is
normalised and how the eval compares it.

A template's field names its kind (``normalize:``). Each kind has a normaliser (the raw reading
in, a :class:`~agentic_extractor.reading.glyphs.Normalized` out) and, optionally, a comparison
form for scoring (``canonical``: a value's text in, what two values must agree on out); without
one a value is compared as text, ignoring case and spacing. The built-in kinds are registered by
:mod:`~agentic_extractor.reading.normalize`; a form package registers its own with
:func:`register_kind` when it is imported, as it registers its form.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from agentic_extractor.config import NormalizationConfig
from agentic_extractor.plugins import Registry
from agentic_extractor.reading.glyphs import Normalized

Normalizer = Callable[[Any, NormalizationConfig], Normalized]
Canonical = Callable[[str], Any]


@dataclass(frozen=True)
class FieldKind:
    name: str
    normalize: Normalizer
    canonical: Canonical | None = None  # None: compared as text


# Looked up for every value read, and filled by plug-ins as they load: no plug-in loading here.
KINDS: Registry[FieldKind] = Registry("a field kind", plugins=False)


def register_kind(
    name: str, normalize: Normalizer, canonical: Canonical | None = None, *, replace: bool = False
) -> FieldKind:
    """Make ``name`` a field kind a template may name. A name already taken is an error unless
    ``replace`` is set, as for ``register_form``."""
    return KINDS.register(name, FieldKind(name, normalize, canonical), replace=replace)


def field_kind(name: str) -> FieldKind | None:
    """The kind registered as ``name``, if one is."""
    return KINDS.get(name)


def field_kinds_registered() -> list[str]:
    """Every registered kind's name, sorted."""
    return sorted(KINDS.names())
