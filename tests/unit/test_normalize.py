from __future__ import annotations

import pytest

from agentic_extractor.config import NormalizationConfig
from agentic_extractor.reading.normalize import normalize, smart_title

CFG = NormalizationConfig()


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("1/1/1980", "1980-01-01"),
        ("01.01.1980", "1980-01-01"),
        ("13/02/2025", "2025-02-13"),
        ("1980-01-01", "1980-01-01"),  # idempotent on ISO input
        ("11111980", "1980-01-01"),  # both "/" OCR'd as "1"
        ("111/2015", "2015-01-01"),  # first "/" OCR'd as "1"
        ("13022025", "2025-02-13"),  # separators dropped
        ("1/1/15", "2015-01-01"),
    ],
)
def test_dates(raw: str, expected: str) -> None:
    result = normalize("date", raw, CFG)
    assert result.ok
    assert result.value == expected


def test_unparseable_date_is_flagged_not_guessed() -> None:
    result = normalize("date", "1/2015", CFG)
    assert not result.ok
    assert result.value == "1/2015"


@pytest.mark.parametrize(
    ("raw", "expected", "repaired"),
    [
        ("NI324567A", "NI324567A", False),
        ("N1324567A", "NI324567A", True),  # 2nd char must be a letter
        ("N145678JB", "NI456789B", True),  # 'J' in a digit slot -> '9'
        ("ab 12 34 56 c", "AB123456C", False),
    ],
)
def test_nino(raw: str, expected: str, repaired: bool) -> None:
    result = normalize("nino", raw, CFG)
    assert result.ok
    assert result.value == expected
    assert bool(result.repairs) is repaired


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("L123AB", "L12 3AB"),
        ("m12 3bc", "M12 3BC"),
        ("M12 4CD", "M12 4CD"),
        ("SW1A1AA", "SW1A 1AA"),
    ],
)
def test_postcode(raw: str, expected: str) -> None:
    assert normalize("postcode", raw, CFG).value == expected


def test_invalid_postcode_is_not_ok() -> None:
    assert not normalize("postcode", "IFYOUVEBEENRESIDENT", CFG).ok


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("01-02-03", "01-02-03"),
        ("010203", "01-02-03"),
        ("0/-02-03", "01-02-03"),
        ("O1 02 03", "01-02-03"),
    ],
)
def test_sort_code(raw: str, expected: str) -> None:
    result = normalize("sort_code", raw, CFG)
    assert result.ok
    assert result.value == expected


def test_account_number_keeps_leading_zero() -> None:
    assert normalize("account_number", "0 2 0 8 8 7 6 5", CFG).value == "02088765"


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("Jane.doe@example.com.", "jane.doe@example.com"),
        ("Tane.doe@examle.om.", "tane.doe@example.com"),  # domain snapped to a known domain
        ("T.doe @ e xamp le. Com", "t.doe@example.com"),
    ],
)
def test_email(raw: str, expected: str) -> None:
    assert normalize("email", raw, CFG).value == expected


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("123 Main Rd,", "123 Main Rd"),
        ("H56Main streer", "456 Main Street"),  # glued number, H->4, fuzzy suffix
        ("678 Bridge street", "678 Bridge Street"),
    ],
)
def test_address(raw: str, expected: str) -> None:
    assert normalize("address", raw, CFG).value == expected


@pytest.mark.parametrize(
    ("raw", "expected"),
    [("UK", "United Kingdom"), ("u.k.", "United Kingdom"), ("france", "France")],
)
def test_country(raw: str, expected: str) -> None:
    assert normalize("country", raw, CFG).value == expected


def test_phone_digits_only() -> None:
    assert normalize("phone", "01234 567891", CFG).value == "01234567891"
    assert normalize("phone", "+44 1234 567891", CFG).value == "+441234567891"


@pytest.mark.parametrize(
    ("raw", "expected"), [(True, True), ("yes", True), ("false", False), ("No", False)]
)
def test_bool(raw: object, expected: bool) -> None:
    assert normalize("bool", raw, CFG).value is expected


def test_names_title_cased_and_cleaned() -> None:
    assert normalize("name", "DOE", CFG).value == "Doe"
    assert normalize("name", "o'brien-smith", CFG).value == "O'Brien-Smith"
    assert smart_title("st. paul primary school, liverpool") == "St. Paul Primary School, Liverpool"


def test_none_passes_through() -> None:
    assert normalize("date", None, CFG).value is None


@pytest.mark.parametrize(
    "kind",
    ["date", "nino", "postcode", "sort_code", "email", "address", "country", "phone", "name"],
)
def test_normalisers_are_idempotent(kind: str) -> None:
    samples = {
        "date": "11111980",
        "nino": "N145678JB",
        "postcode": "L123AB",
        "sort_code": "0/-02-03",
        "email": "Jane.doe@examle.com",
        "address": "H56Main streer",
        "country": "UK",
        "phone": "01234 567891",
        "name": "DOE",
    }
    once = normalize(kind, samples[kind], CFG).value
    assert normalize(kind, once, CFG).value == once


def test_every_field_kind_has_a_normaliser() -> None:
    from typing import get_args

    from agentic_extractor.core.records import Kind
    from agentic_extractor.reading.normalize import NORMALIZERS

    assert set(get_args(Kind)) == set(NORMALIZERS)


def test_a_blank_tick_box_answer_is_unknown_not_no() -> None:
    assert normalize("bool", "", CFG).value is None
    assert normalize("bool", "  ", CFG).value is None
    assert normalize("bool", "no", CFG).value is False


@pytest.mark.parametrize(
    ("raw", "expected", "repaired"),
    [
        ("José Müller", "José Müller", False),  # letters of any script are kept
        ("ŁUKASZ DĄBROWSKI", "Łukasz Dąbrowski", False),
        ("J0hn", "John", True),  # a digit is OCR's misreading of a letter
        ("Jane#", "Jane", True),  # anything else is dropped, and said so
    ],
)
def test_a_name_keeps_its_letters_and_repairs_out_loud(
    raw: str, expected: str, repaired: bool
) -> None:
    result = normalize("name", raw, CFG)
    assert result.value == expected and result.ok
    assert bool(result.repairs) is repaired


@pytest.mark.parametrize(
    ("raw", "shown"),
    [
        ("McDonald", "McDonald"),
        ("MacLeod", "MacLeod"),
        ("mack", "Mack"),
        ("O'Brien", "O'Brien"),
        ("van der Berg", "Van der Berg"),
        ("Pieter van der Berg", "Pieter van der Berg"),
        ("DA SILVA", "Da Silva"),
        ("smith-jones", "Smith-Jones"),
    ],
)
def test_names_keep_their_prefixes_and_particles(raw: str, shown: str) -> None:
    from agentic_extractor.config import NormalizationConfig

    assert normalize("name", raw, NormalizationConfig()).value == shown


def test_a_name_whose_case_alone_changed_gets_a_note_not_a_repair() -> None:
    from agentic_extractor.agents.normalizer import NormalizationAgent
    from tests.conftest import make_state

    state = make_state({"donor_details.surname": ("DOE", "name")})
    NormalizationAgent()(state)
    cand = state.candidates["donor_details.surname"]
    assert cand.value == "Doe" and cand.repairs == 0
    assert any("case 'DOE' written as 'Doe'" in n for n in cand.notes)
