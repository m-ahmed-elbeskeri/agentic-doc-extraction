"""Dates as people write them on a form, and as OCR misreads them, into ISO-8601.

Day first unless ``normalization.day_first_dates`` is off; a month by name; two-digit years
read against the run's date; each "/" OCR'd as "1" undone where only one reading fits, and
the others it could be kept as alternatives (``DATE_AMBIGUOUS``)."""

from __future__ import annotations

import re
from datetime import date

from agentic_extractor.config import NormalizationConfig
from agentic_extractor.reading.glyphs import TO_DIGIT, Normalized, collapse

_DATE_SEP = re.compile(r"[\s/.\-]+")
MONTHS = {
    name: number
    for number, names in enumerate(
        [
            ("jan", "january"), ("feb", "february"), ("mar", "march"), ("apr", "april"),
            ("may",), ("jun", "june"), ("jul", "july"), ("aug", "august"),
            ("sep", "sept", "september"), ("oct", "october"), ("nov", "november"),
            ("dec", "december"),
        ],
        start=1,
    )
    for name in names
}  # fmt: skip
_ORDINAL = r"(?:st|nd|rd|th)?"
_DAY_MONTH_YEAR = re.compile(rf"^(\d{{1,2}}){_ORDINAL}[\s.,-]*([A-Za-z]{{3,9}})\.?[\s.,-]*(\d+)$")
_MONTH_DAY_YEAR = re.compile(rf"^([A-Za-z]{{3,9}})\.?[\s.,-]*(\d{{1,2}}){_ORDINAL}[\s.,-]+(\d+)$")


def _full_year(digits: str, today: date) -> int | None:
    """A written year: four digits as they are; two digits in the most recent century that
    does not put it after ``today`` (every date on a form is past: ``49`` is 1949); any other
    length is no year (``198`` is not 2098)."""
    if len(digits) == 4:
        return int(digits)
    if len(digits) == 2:
        year = 2000 + int(digits)
        return year if year <= today.year else year - 100
    return None


def _named_month(text: str, today: date) -> Normalized | None:
    """``12 Mar 1985``, ``12th March 1985``, ``March 12, 1985``; None if it is not one."""
    found = _DAY_MONTH_YEAR.match(text)
    day, month, year = (found.group(1), found.group(2), found.group(3)) if found else ("", "", "")
    if not found and (found := _MONTH_DAY_YEAR.match(text)):
        month, day, year = found.group(1), found.group(2), found.group(3)
    if not found or month.lower() not in MONTHS:
        return None
    full = _full_year(year, today)
    if full is None:
        return Normalized(text, ok=False)
    return _mk_date(full, MONTHS[month.lower()], int(day), [], collapse(text))


def norm_date(raw: str, cfg: NormalizationConfig, today: date | None = None) -> Normalized:
    """Parse a handwritten date into ISO-8601, day first unless ``day_first_dates`` is off.

    Handles ``1/1/1980``, ``01.01.1980``, ``1980-01-01`` (or ``1980/01/01``), a month by name
    (``12 Mar 1985``)
    and the common OCR failure where each "/" is read as "1" (``11111980`` == ``1/1/1980``).
    Two-digit years are read against ``today`` (the run's date; the clock's when not given).
    """
    today = today or date.today()
    text = raw.strip()
    # Year first when the first part has four digits, with any one separator used twice:
    # 1980-01-02, 1980/01/02, 1980.01.02.
    iso = re.match(r"^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$", text)
    if iso:
        return _mk_date(int(iso.group(1)), int(iso.group(3)), int(iso.group(4)), [], collapse(text))
    if (named := _named_month(text, today)) is not None:
        return named
    cleaned = "".join(TO_DIGIT.get(c, c) if c.isalpha() else c for c in text)
    repairs = [f"glyph repair {text!r} -> {cleaned!r}"] if cleaned != text else []
    parts = [p for p in _DATE_SEP.split(cleaned) if p]
    if len(parts) == 3 and all(p.isdigit() for p in parts):
        year = _full_year(parts[2], today)
        if year is None:  # a year of three digits, or five: not one a person writes
            return Normalized(raw, ok=False, repairs=repairs)
        a, b = int(parts[0]), int(parts[1])
        day, month = (a, b) if cfg.day_first_dates else (b, a)
        return _mk_date(year, month, day, repairs, collapse(text))
    readings: list[Normalized] = []
    if len(parts) == 2 and all(p.isdigit() for p in parts) and len(parts[1]) == 4:
        # One separator survived: "111/2015" == "1/1/2015" with the first "/" read as "1".
        readings = [
            _mk_date(int(parts[1]), month, day, [*repairs, how])
            for day, month, how in _slash_as_one_candidates(parts[0] + "1", cfg.day_first_dates)
        ]
    digits = re.sub(r"\D", "", cleaned)
    if not any(r.ok for r in readings) and len(digits) >= 6:
        year = int(digits[-4:])
        readings = [
            _mk_date(year, month, day, [*repairs, how])
            for day, month, how in _slash_as_one_candidates(digits[:-4], cfg.day_first_dates)
        ]
        if len(digits) == 8:
            first, second = int(digits[:2]), int(digits[2:4])
            day, month = (first, second) if cfg.day_first_dates else (second, first)
            order = "DDMMYYYY" if cfg.day_first_dates else "MMDDYYYY"
            readings.append(_mk_date(int(digits[4:]), month, day, [*repairs, f"read as {order}"]))
    valid = [r for r in readings if r.ok]
    if not valid:
        return Normalized(raw, ok=False, repairs=repairs)
    # The first valid reading; the others it could equally be are kept as alternatives.
    chosen = valid[0]
    chosen.alternatives = sorted({r.value for r in valid[1:]} - {chosen.value})
    return chosen


def _slash_as_one_candidates(prefix: str, day_first: bool = True) -> list[tuple[int, int, str]]:
    """(day, month, how) readings of a ``d1m1`` prefix whose separators were both OCR'd as
    ``1`` (``m1d1`` when not ``day_first``)."""
    out: list[tuple[int, int, str]] = []
    if len(prefix) < 3 or prefix[-1] != "1":
        return out
    body = prefix[:-1]  # drop the trailing separator
    for split in range(1, len(body) - 1):
        if body[split] != "1":
            continue
        first, second = body[:split], body[split + 1 :]
        if 1 <= len(first) <= 2 and 1 <= len(second) <= 2:
            day, month = (first, second) if day_first else (second, first)
            how = f"'/' read as '1': {prefix} -> {first}/{second}/"
            out.append((int(day), int(month), how))
    return out


def _mk_date(year: int, month: int, day: int, repairs: list[str], written: str = "") -> Normalized:
    """The ISO date, or, for no such date, what was written (``written``) marked invalid."""
    try:
        return Normalized(date(year, month, day).isoformat(), repairs=repairs)
    except ValueError:
        return Normalized(written or f"{day}/{month}/{year}", ok=False, repairs=repairs)
