"""The settings of this form's rules, set under ``validation.aj_bell_bare_trust:`` in a profile
or with ``--set`` (``--set validation.aj_bell_bare_trust.trustee_min_age=21``)."""

from __future__ import annotations

from pydantic import Field

from agentic_extractor.forms.contract import FormSettings


class BareTrustSettings(FormSettings):
    strict_nino_prefix: bool = Field(
        False, description="Treat a NINO prefix HMRC never issues as an error, not a warning."
    )
    trustee_min_age: int = 18
    beneficiary_max_age: int = 18
