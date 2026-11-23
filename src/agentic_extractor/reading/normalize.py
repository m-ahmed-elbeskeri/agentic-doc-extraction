"""Type-aware normalisation and OCR repair for extracted values.

Every function returns a :class:`Normalized` carrying the clean value plus a human-readable
log of any repair applied, so the run report shows *why* a value differs from the raw OCR.
Repairs are deliberately conservative and positional (e.g. a NINO's 3rd-8th characters
must be digits, so an OCR'd "J" there becomes "9").
"""

from __future__ import annotations

import difflib
import re
from collections.abc import Callable
from datetime import date
from typing import Any

from agentic_extractor.config import NormalizationConfig
from agentic_extractor.reading.dates import norm_date
from agentic_extractor.reading.glyphs import (
    TO_DIGIT,
    TO_LETTER,
    Normalized,
    collapse,
    strip_edge_punct,
)
from agentic_extractor.reading.kinds import Normalizer, field_kind, register_kind

PARTICLES = frozenset({"van", "der", "den", "de", "del", "della", "di", "da", "du", "la", "le",
                       "von", "zu", "ten", "ter", "dos", "das", "y"})  # fmt: skip
_MC = re.compile(r"^(Mc|Mac)([A-Z])")  # McDonald, MacLeod, as written: Mack stays Mack


def smart_title(text: str, *, name: bool = False) -> str:
    """Title-case that respects O'Brien, Smith-Jones and St. prefixes. For a ``name``, a
    Mc/Mac prefix written with its capital stays (McDonald), and a particle after the first
    word is lower case (van der Berg)."""

    def cap(word: str) -> str:
        parts = re.split(r"([\-'’])", word)
        return "".join(p[:1].upper() + p[1:].lower() if p and p[0].isalpha() else p for p in parts)

    def name_word(index: int, word: str) -> str:
        if index and word.lower() in PARTICLES:
            return word.lower()
        if m := _MC.match(word):
            return m.group(1) + cap(word[len(m.group(1)) :])
        return cap(word)

    words = text.split(" ")
    if not name:
        return " ".join(cap(w) for w in words)
    return " ".join(name_word(i, w) for i, w in enumerate(words))


# --------------------------------------------------------------------------- normalisers


def norm_text(raw: str, _cfg: NormalizationConfig) -> Normalized:
    return Normalized(collapse(raw))


def norm_free_text(raw: str, cfg: NormalizationConfig) -> Normalized:
    value = strip_edge_punct(collapse(raw))
    return Normalized(smart_title(value) if cfg.title_case_addresses else value)


_NAME_MARKS = frozenset(" -'’.")


def norm_name(raw: str, cfg: NormalizationConfig) -> Normalized:
    """A person's name: letters of any script (José, Müller), spaces, hyphens, apostrophes and
    full stops. A digit is OCR's misreading of a letter ("J0hn") and becomes its look-alike;
    anything else is dropped. Either is a logged repair, never silent."""
    value = strip_edge_punct(collapse(raw))
    kept: list[str] = []
    repairs: list[str] = []
    for ch in value:
        if ch.isalpha() or ch in _NAME_MARKS:
            kept.append(ch)
        elif ch in TO_LETTER:
            kept.append(TO_LETTER[ch])
            repairs.append(f"name: '{ch}' read as '{TO_LETTER[ch]}'")
        else:
            repairs.append(f"name: '{ch}' dropped")
    value = collapse("".join(kept))
    shown = smart_title(value, name=True) if cfg.title_case_names else value
    return Normalized(shown, ok=bool(value), repairs=repairs)


def norm_reference(raw: str, _cfg: NormalizationConfig) -> Normalized:
    value = collapse(raw).upper().replace(" ", "")
    return Normalized(strip_edge_punct(value), ok=bool(value))


def norm_username(raw: str, _cfg: NormalizationConfig) -> Normalized:
    return Normalized(re.sub(r"\s+", "", strip_edge_punct(raw)))


def norm_account_ref(raw: str, _cfg: NormalizationConfig) -> Normalized:
    return Normalized(re.sub(r"[\s\-]", "", raw).upper())


_NINO_LOOSE = re.compile(r"^[A-Z]{2}\d{6}[A-D]$")


def norm_nino(raw: str, _cfg: NormalizationConfig) -> Normalized:
    """UK National Insurance number: 2 letters, 6 digits, 1 letter (A-D)."""
    chars = re.sub(r"[^A-Za-z0-9]", "", raw).upper()
    repairs: list[str] = []
    if len(chars) == 9 and not _NINO_LOOSE.match(chars):
        fixed = []
        for i, ch in enumerate(chars):
            want_digit = 2 <= i <= 7
            if want_digit and not ch.isdigit() and ch in TO_DIGIT:
                fixed.append(TO_DIGIT[ch])
            elif not want_digit and ch.isdigit() and ch in TO_LETTER:
                fixed.append(TO_LETTER[ch])
            else:
                fixed.append(ch)
        candidate = "".join(fixed)
        if candidate != chars:
            repairs.append(f"positional OCR repair {chars} -> {candidate}")
            chars = candidate
    return Normalized(chars, ok=bool(_NINO_LOOSE.match(chars)), repairs=repairs)


_POSTCODE = re.compile(r"^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$")


def norm_postcode(raw: str, _cfg: NormalizationConfig) -> Normalized:
    chars = re.sub(r"[^A-Za-z0-9]", "", raw).upper()
    repairs: list[str] = []
    if len(chars) >= 5 and not _POSTCODE.match(chars):
        # Inward code is always digit + 2 letters.
        inward = chars[-3:]
        fixed_inward = TO_DIGIT.get(inward[0], inward[0]) + "".join(
            TO_LETTER.get(c, c) for c in inward[1:]
        )
        outward = chars[:-3]
        fixed_outward = TO_LETTER.get(outward[0], outward[0]) + outward[1:]
        candidate = fixed_outward + fixed_inward
        changed = sum(a != b for a, b in zip(chars, candidate, strict=True))
        # A misread letter or two in an otherwise well-formed postcode; more than that is not
        # a postcode misread but something else, never one invented from it ("12345").
        if 0 < changed <= 2 and _POSTCODE.match(candidate):
            repairs.append(f"positional OCR repair {chars} -> {candidate}")
            chars = candidate
    ok = bool(_POSTCODE.match(chars))
    value = f"{chars[:-3]} {chars[-3:]}" if ok else chars
    return Normalized(value, ok=ok, repairs=repairs)


def norm_country(raw: str, cfg: NormalizationConfig) -> Normalized:
    value = strip_edge_punct(collapse(raw))
    key = value.lower()
    if key in cfg.country_aliases:
        return Normalized(cfg.country_aliases[key])
    squashed = re.sub(r"[^a-z]", "", key)
    for alias, canonical in cfg.country_aliases.items():
        if squashed and squashed == re.sub(r"[^a-z]", "", alias):
            return Normalized(canonical, formatted=[f"alias {value!r} -> {canonical!r}"])
    return Normalized(smart_title(value), ok=bool(value))


# "+44 (0)20 ...": the bracketed trunk 0 is dialled only from inside the country, never after
# its code.
_TRUNK_ZERO = re.compile(r"\(\s*0\s*\)")


def norm_phone(raw: str, _cfg: NormalizationConfig) -> Normalized:
    text = raw.strip()
    plus = text.startswith("+")
    if plus:
        text = _TRUNK_ZERO.sub("", text)
    repaired = "".join(TO_DIGIT.get(c, c) for c in text if c.isalnum())
    digits = re.sub(r"\D", "", repaired)
    repairs = (
        [f"digit repair {text!r} -> {digits!r}"] if repaired != re.sub(r"\W", "", text) else []
    )
    value = ("+" if plus else "") + digits
    return Normalized(value, ok=8 <= len(digits) <= 15, repairs=repairs)


_EMAIL = re.compile(r"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$")


# A domain as one can be: letters, hyphens and dots, ending in a top-level domain.
_PLAUSIBLE_DOMAIN = re.compile(r"^[a-z-]+(\.[a-z-]+)*\.[a-z]{2,}$")


def norm_email(raw: str, cfg: NormalizationConfig) -> Normalized:
    """An email address. A domain that could be real (``mail.com``, ``live.co.za``) is never
    changed. One that cannot (a bracket or a digit in it, no top-level domain) is OCR's misread
    of one: it becomes the known domain it is closest to, if one is close enough. A logged
    repair either way."""
    text = re.sub(r"\s+", "", raw).strip(".,;:")
    text = text.replace("(at)", "@").replace("[at]", "@").replace("@@", "@")
    repairs: list[str] = []
    if "@" in text:
        local, _, domain = text.rpartition("@")
        domain = domain.lower().strip(".")
        known = cfg.email_domains()
        if not _PLAUSIBLE_DOMAIN.match(domain) and domain not in known:
            match = difflib.get_close_matches(
                domain, known, n=1, cutoff=cfg.email_domain_min_similarity
            )
            if match:
                repairs.append(f"domain {domain!r} -> {match[0]!r} (closest known domain)")
                domain = match[0]
        text = f"{local}@{domain}"
    value = text.lower()
    return Normalized(value, ok=bool(_EMAIL.match(value)), repairs=repairs)


_STREET_SUFFIXES = [
    "Street",
    "Road",
    "Rd",
    "Avenue",
    "Ave",
    "Lane",
    "Close",
    "Drive",
    "Way",
    "Court",
    "Place",
    "Crescent",
    "Gardens",
    "Grove",
    "Terrace",
    "Square",
    "Hill",
    "Park",
    "Row",
    "Walk",
    "Mews",
    "View",
]


# Letters a pen or OCR turns into one another; a word one of these apart from a street suffix
# is that suffix misread.
_LETTER_LOOK_ALIKE: frozenset[frozenset[str]] = frozenset(
    frozenset(pair) for pair in ("rt", "tf", "ec", "ao", "il", "nm", "uv", "hb", "nr", "cl")
)


def _one_look_alike(word: str, suffix: str) -> bool:
    """Whether ``word`` is ``suffix`` with exactly one letter read as its look-alike."""
    if len(word) != len(suffix):
        return False
    differ = [
        frozenset((a, b)) for a, b in zip(word.lower(), suffix.lower(), strict=True) if a != b
    ]
    return len(differ) == 1 and differ[0] in _LETTER_LOOK_ALIKE


def norm_address(raw: str, cfg: NormalizationConfig) -> Normalized:
    value = strip_edge_punct(collapse(raw))
    repairs: list[str] = []
    # Split a house number glued to the street ("456Main" -> "456 Main").
    glued = re.match(r"^([A-Za-z0-9]{1,4}?)([A-Z][a-z].*)$", value)
    if glued and any(c.isdigit() for c in glued.group(1)):
        value = f"{glued.group(1)} {glued.group(2)}"
    # Leading house number: repair look-alike glyphs if the token is mostly digits.
    first, _, rest = value.partition(" ")
    if first and sum(c.isdigit() for c in first) >= max(1, len(first) - 1) and not first.isdigit():
        fixed = "".join(TO_DIGIT.get(c, c) for c in first)
        if fixed.isdigit():
            repairs.append(f"house number {first!r} -> {fixed!r}")
            value = f"{fixed} {rest}".strip()
    # A street suffix with one letter misread as its look-alike ("streer" -> "Street"); never
    # one real word for another ("Drove" stays "Drove", though "Grove" is a suffix too).
    words = value.split(" ")
    if len(words) >= 2:
        last = words[-1]
        if last.lower() not in {s.lower() for s in _STREET_SUFFIXES} and len(last) >= 4:
            match = next((s for s in _STREET_SUFFIXES if _one_look_alike(last, s)), None)
            if match:
                repairs.append(f"street suffix {last!r} -> {match!r}")
                words[-1] = match
                value = " ".join(words)
    value = smart_title(value) if cfg.title_case_addresses else value
    return Normalized(value, ok=bool(value), repairs=repairs)


def norm_account_number(raw: str, _cfg: NormalizationConfig) -> Normalized:
    repaired = "".join(TO_DIGIT.get(c, c) for c in raw if not c.isspace())
    digits = re.sub(r"\D", "", repaired)
    repairs = [f"digit repair {raw!r} -> {digits!r}"] if digits != re.sub(r"\D", "", raw) else []
    return Normalized(digits, ok=len(digits) == 8, repairs=repairs)


def norm_sort_code(raw: str, cfg: NormalizationConfig) -> Normalized:
    digits_n = norm_account_number(raw, cfg)
    digits, repairs = digits_n.value, digits_n.repairs
    if len(digits) != 6:
        # A serif "1" in a digit box is often OCR'd as "/" (e.g. "0/-02-03").
        groups = [g for g in re.split(r"[-\s]+", raw.strip()) if g]
        if len(groups) == 3:
            fixed = "".join(
                "".join("1" if c in "/|\\" else TO_DIGIT.get(c, c) for c in g) for g in groups
            )
            if fixed.isdigit() and len(fixed) == 6:
                repairs = [*repairs, f"slash read as '1': {raw!r} -> {fixed!r}"]
                digits = fixed
    if len(digits) == 6:
        return Normalized(f"{digits[0:2]}-{digits[2:4]}-{digits[4:6]}", repairs=repairs)
    return Normalized(digits, ok=False, repairs=repairs)


def norm_bool(raw: Any, _cfg: NormalizationConfig) -> Normalized:
    if isinstance(raw, bool):
        return Normalized(raw)
    text = str(raw).strip().lower()
    if text in {"true", "yes", "y", "1", "ticked", "x"}:
        return Normalized(True)
    if text in {"false", "no", "n", "0", "unticked"}:
        return Normalized(False)
    if not text:  # nothing written: not known, rather than "no"
        return Normalized(None)
    return Normalized(raw, ok=False)


NORMALIZERS: dict[str, Callable[[Any, NormalizationConfig], Normalized]] = {
    "text": norm_text,
    "free_text": norm_free_text,
    "name": norm_name,
    "reference": norm_reference,
    "username": norm_username,
    "account_ref": norm_account_ref,
    "nino": norm_nino,
    "postcode": norm_postcode,
    "country": norm_country,
    "phone": norm_phone,
    "email": norm_email,
    "address": norm_address,
    "account_number": norm_account_number,
    "sort_code": norm_sort_code,
    "bool": norm_bool,
    "date": norm_date,
}


# How the eval compares each built-in kind (reading/kinds.py): an identifier or a number on its
# letters and digits alone (and a leading +); an email address ignoring case; a country after
# the aliases ("UK" is "United Kingdom"); a date as a date. Other kinds: as text.
_SCORING = NormalizationConfig()
_NORM_DATE: Normalizer = norm_date


def canonical_identifier(text: str) -> str:
    return re.sub(r"[^A-Za-z0-9+]", "", text).upper()


def canonical_email(text: str) -> str:
    return text.lower()


def canonical_country(text: str) -> str:
    named = norm_country(text, _SCORING).value
    return re.sub(r"[^a-z ]", "", str(named).lower()).strip()


def canonical_date(text: str) -> str:
    """ "01/02/1980", "1 Feb 1980" and "1980-02-01" are one date. Only a reading that needs no
    OCR repair counts, so scoring never mends a wrong prediction; else the text."""
    parsed = norm_date(text, _SCORING)
    if parsed.ok and not parsed.repairs:
        return str(parsed.value)
    return canonical_text(text)


def canonical_text(text: str) -> str:
    return re.sub(r"[\s.,;:]+", " ", text.casefold()).strip()


_IDENTIFIERS = {
    "nino",
    "postcode",
    "sort_code",
    "account_number",
    "phone",
    "account_ref",
    "reference",
}
_CANONICAL: dict[str, Callable[[str], Any]] = {
    **dict.fromkeys(_IDENTIFIERS, canonical_identifier),
    "email": canonical_email,
    "country": canonical_country,
    "date": canonical_date,
}
for _name, _normalize in NORMALIZERS.items():
    register_kind(_name, _normalize, _CANONICAL.get(_name), replace=True)


def normalize(
    kind: str, raw: Any, cfg: NormalizationConfig, *, ocr: bool = True, today: date | None = None
) -> Normalized:
    """``raw`` in its kind's canonical form. With ``ocr`` off (a value from a PDF's text layer,
    which no OCR misread), no glyph is repaired: a value that would need it stays as written
    and is invalid, for a person to look at. Formatting (an alias, spacing, case) still
    applies. A date is read against ``today`` (the run's)."""
    if raw is None:
        return Normalized(None)
    registered = field_kind(kind)
    func: Normalizer = registered.normalize if registered is not None else norm_text
    if kind != "bool" and not isinstance(raw, str):
        raw = str(raw)
    # The built-in date normaliser reads two-digit years against the run's date.
    result = norm_date(raw, cfg, today) if func is _NORM_DATE else func(raw, cfg)
    if not ocr and result.repairs:
        return Normalized(collapse(raw), ok=False)
    return result
