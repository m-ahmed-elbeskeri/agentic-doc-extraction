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
        ("j.doe@gmail.(om", "j.doe@gmail.com"),  # no domain has a "(": a misread, mended
        ("j.doe@examle.(om", "j.doe@examle.(om"),  # nothing close among the known: left as read
        ("Tane.doe@examle.om.", "tane.doe@examle.om"),  # .om is real: never guessed at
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


def test_every_built_in_normaliser_is_a_registered_field_kind() -> None:
    from agentic_extractor.reading.kinds import field_kind, field_kinds_registered
    from agentic_extractor.reading.normalize import NORMALIZERS, canonical_identifier

    assert set(NORMALIZERS) <= set(field_kinds_registered())
    nino = field_kind("nino")
    assert nino is not None and nino.canonical is canonical_identifier
    name = field_kind("name")
    assert name is not None and name.canonical is None  # compared as text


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


# Values a person may really have written: none is changed, so none is a "repair".
@pytest.mark.parametrize(
    ("kind", "raw"),
    [
        ("email", "jane.doe@mail.com"),  # mail.com is a real domain, not gmail.com misread
        ("email", "a.b@aol.co.uk"),
        ("email", "a.b@live.co.za"),
        ("email", "a.b@yahoo.co.uk"),
        ("email", "a.b@outlook.co.nz"),
        ("email", "first.last@example.org"),
        ("email", "x@my-company.co.uk"),
        ("address", "12 The Drove"),  # Drove and Grove are both real
        ("address", "4 Old Mews"),
        ("address", "9 Cherry Walk"),
        ("address", "21 Long Row"),
        ("address", "7 Market Place"),
        ("address", "3 High Ridge"),
        ("name", "John"),
        ("name", "Ann"),
        ("name", "Siobhán"),
    ],
)
def test_a_value_as_someone_may_write_it_is_never_repaired(kind: str, raw: str) -> None:
    result = normalize(kind, raw, CFG)
    assert result.repairs == [] and result.ok
    assert result.value.casefold() == raw.casefold()


# A misread is mended only where it cannot be what was written, one look-alike at a time.
@pytest.mark.parametrize(
    ("kind", "raw", "mended"),
    [
        ("email", "a@gmai1.com", "a@gmail.com"),  # a digit in a domain's name
        ("email", "a@gmailcom", "a@gmail.com"),  # no top-level domain
        ("address", "456 Main streer", "456 Main Street"),  # t read as r
        ("address", "1 Station Raad", "1 Station Road"),  # o read as a
        ("address", "H56 Main Street", "456 Main Street"),  # a house number's 4 as H
        ("name", "J0hn", "John"),
    ],
)
def test_a_misread_that_cannot_be_real_is_mended_and_logged(
    kind: str, raw: str, mended: str
) -> None:
    result = normalize(kind, raw, CFG)
    assert result.value == mended and result.repairs


def test_a_text_layer_value_is_never_repaired() -> None:
    """A digital PDF's text has no OCR misread: what would need a repair stays as written,
    invalid, for a person."""
    result = normalize("name", "J0hn", CFG, ocr=False)
    assert result.value == "J0hn" and not result.ok and result.repairs == []
    assert normalize("name", "John", CFG, ocr=False).value == "John"


@pytest.mark.parametrize(
    ("raw", "iso"),
    [
        ("12 Mar 1985", "1985-03-12"),
        ("12 March 1985", "1985-03-12"),
        ("12th March 1985", "1985-03-12"),
        ("March 12 1985", "1985-03-12"),
        ("Sept 3, 2001", "2001-09-03"),
        ("1/1/49", "1949-01-01"),  # every date on the form is past: not 2049
        ("1/1/15", "2015-01-01"),
    ],
)
def test_dates_by_month_name_and_two_digit_years(raw: str, iso: str) -> None:
    result = normalize("date", raw, CFG)
    assert result.ok and result.value == iso


@pytest.mark.parametrize("raw", ["1/1/198", "1/1/19800", "12 Mar 198", "12 Foo 1985"])
def test_a_year_that_is_not_two_or_four_digits_is_no_date(raw: str) -> None:
    assert not normalize("date", raw, CFG).ok


def test_two_digit_years_are_read_against_the_runs_date_not_the_clock() -> None:
    """The same reading on any day: ``today`` is the run's (DocumentState.today)."""
    from datetime import date

    assert normalize("date", "1/1/30", CFG, today=date(2031, 1, 1)).value == "2030-01-01"
    assert normalize("date", "1/1/30", CFG, today=date(2026, 1, 1)).value == "1930-01-01"
    assert normalize("date", "12 Mar 30", CFG, today=date(2026, 1, 1)).value == "1930-03-12"


@pytest.mark.parametrize(
    ("raw", "day_first", "expected"),
    [
        ("31411980", True, "1980-04-03"),  # 3/4/1980 with both "/" read as "1": 3 April
        ("31411980", False, "1980-03-04"),  # the same, month first: 4 March
        ("314/1980", True, "1980-04-03"),  # one "/" survived
        ("314/1980", False, "1980-03-04"),
        ("13022025", True, "2025-02-13"),  # separators dropped
        ("02132025", False, "2025-02-13"),  # the same, month first
    ],
)
def test_ocr_read_slashes_follow_the_day_first_setting(
    raw: str, day_first: bool, expected: str
) -> None:
    cfg = NormalizationConfig(day_first_dates=day_first)
    result = normalize("date", raw, cfg)
    assert result.ok and result.value == expected


def test_a_forms_own_email_domain_is_added_by_a_profile_not_a_default() -> None:
    """The test form's example.com is the hand-off profiles' (extra_email_domains), not shipped."""
    assert "example.com" not in NormalizationConfig().email_domains()
    cfg = NormalizationConfig(extra_email_domains=["example.com"])
    assert normalize("email", "j.doe@examle.(om", cfg).value == "j.doe@example.com"


def test_a_text_layer_value_is_formatted_but_never_glyph_repaired() -> None:
    """A PDF's own text has no OCR misreads: an alias or spacing is still tidied ("U K" is the
    United Kingdom), but a value that would need a glyph repair stays as written, invalid."""
    country = normalize("country", "U K", CFG, ocr=False)
    assert country.ok and country.value == "United Kingdom" and country.repairs == []
    assert country.formatted  # logged, as the field's history shows it
    nino = normalize("nino", "N1324567A", CFG, ocr=False)
    assert not nino.ok and nino.value == "N1324567A"


def test_a_bracketed_trunk_zero_after_a_country_code_is_dropped() -> None:
    assert normalize("phone", "+44 (0)20 7946 0958", CFG).value == "+442079460958"
    assert normalize("phone", "(0)20 7946 0958", CFG).value == "02079460958"  # no code: kept


@pytest.mark.parametrize("written", ["1980-01-02", "1980/01/02", "1980.01.02", "1980/1/2"])
def test_a_four_digit_first_part_is_the_year(written: str) -> None:
    assert normalize("date", written, CFG).value == "1980-01-02"


def test_mixed_separators_are_not_read_year_first() -> None:
    assert normalize("date", "1980/01-02", CFG).value != "1980-01-02"
