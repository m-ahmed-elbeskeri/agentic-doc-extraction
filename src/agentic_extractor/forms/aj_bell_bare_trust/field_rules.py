"""This form's checks on one value at a time, beyond the generic ones."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

from agentic_extractor.config import ValidationConfig
from agentic_extractor.core.records import Kind, Severity
from agentic_extractor.forms.aj_bell_bare_trust.codes import BareTrustCode
from agentic_extractor.forms.aj_bell_bare_trust.settings import BareTrustSettings
from agentic_extractor.forms.contract import Finding

# HMRC never issues these prefixes / letters (gov.uk NIM39110).
_NINO_BAD_FIRST = set("DFIQUV")
_NINO_BAD_SECOND = set("DFIOQUV")
_NINO_BAD_PREFIXES = {"BG", "GB", "KN", "NK", "NT", "TN", "ZZ"}


def nino_prefix_issued(nino: str) -> bool:
    return not (
        len(nino) < 2
        or nino[0] in _NINO_BAD_FIRST
        or nino[1] in _NINO_BAD_SECOND
        or nino[:2] in _NINO_BAD_PREFIXES
    )


def field_findings(
    path: str, value: Any, kind: Kind, config: ValidationConfig
) -> Iterator[Finding]:
    """Checks on one value of this form: a UK NI number must start with an issued prefix."""
    if (
        kind == "nino"
        and isinstance(value, str)
        and len(value) == 9
        and not nino_prefix_issued(value)
    ):
        strict = BareTrustSettings.from_config(config).strict_nino_prefix
        yield Finding(
            Severity.ERROR if strict else Severity.WARNING,
            BareTrustCode.NINO_PREFIX_NOT_ISSUED,
            f"{value[:2]!r} is not a prefix HMRC issues - check the number",
            path,
        )
