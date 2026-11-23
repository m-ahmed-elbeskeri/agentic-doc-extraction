"""What every normaliser returns (:class:`Normalized`) and the OCR look-alike glyphs they
repair, shared by :mod:`~agentic_extractor.reading.normalize` and
:mod:`~agentic_extractor.reading.dates`."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any


@dataclass(slots=True)
class Normalized:
    value: Any
    ok: bool = True
    repairs: list[str] = field(default_factory=list)  # OCR misreads undone: doubted
    # How the value is written, changed without guessing at a misread (an alias such as "U K"
    # for the United Kingdom): logged in the field's history, never doubted or refused.
    formatted: list[str] = field(default_factory=list)
    # Other values the same reading allows (a repaired date that parses two ways): the value
    # chosen is a guess between them, which the normaliser agent flags.
    alternatives: list[Any] = field(default_factory=list)


# The closest look-alikes (letter -> digit): pairs OCR, and people, confuse either way. A
# critical value with one of these among the other kind is doubted (GLYPH_AMBIGUOUS).
CLOSE_LOOK_ALIKES = {"O": "0", "o": "0", "I": "1", "l": "1", "S": "5", "B": "8", "Z": "2"}
# OCR confusions between look-alike glyphs, applied only where the expected class is known:
# the close ones above, and the further ones a repair may still undo.
TO_DIGIT = {
    **CLOSE_LOOK_ALIKES,
    "D": "0",
    "Q": "0",
    "i": "1",
    "|": "1",
    "L": "1",
    "!": "1",
    "z": "2",
    "s": "5",
    "G": "6",
    "b": "6",
    "T": "7",
    "J": "9",
    "g": "9",
    "q": "9",
    "H": "4",
    "A": "4",
    "y": "4",
}
TO_LETTER = {
    "0": "O",
    "1": "I",
    "2": "Z",
    "5": "S",
    "8": "B",
    "6": "G",
    "4": "A",
    "7": "T",
    "9": "G",
    "3": "B",
}

_WS = re.compile(r"\s+")


def collapse(text: str) -> str:
    return _WS.sub(" ", text).strip()


def strip_edge_punct(text: str) -> str:
    return text.strip(" ,.;:-_/\\|'\"`~")


# Surname particles written in lower case after the first word (Van der Berg, Da Silva).
