"""The issue codes only this form's rules raise. The value is what reports and the web app show.

The generic codes (formats, schema, review, signatures, missing answers) are in
:class:`agentic_extractor.core.records.IssueCode`.
"""

from __future__ import annotations

from enum import StrEnum


class BareTrustCode(StrEnum):
    NINO_PREFIX_NOT_ISSUED = "NINO_PREFIX_NOT_ISSUED"
    NON_UK_DETAILS_MISSING = "NON_UK_DETAILS_MISSING"
    ACCOUNT_NUMBER_MISSING = "ACCOUNT_NUMBER_MISSING"
    ACCOUNT_NUMBER_UNEXPECTED = "ACCOUNT_NUMBER_UNEXPECTED"
    TRUSTEE_UNDER_AGE = "TRUSTEE_UNDER_AGE"
    BENEFICIARY_ADULT = "BENEFICIARY_ADULT"
    ACCOUNT_HOLDER_NOT_TRUSTEE = "ACCOUNT_HOLDER_NOT_TRUSTEE"
    DECEASED_DONOR_HAS_ADDRESS = "DECEASED_DONOR_HAS_ADDRESS"


# Advisory (FormContract.advisory): worth a person's note, but the application can go ahead on
# its own: an adult beneficiary is unusual, not wrong; a number written without its box ticked
# and a deceased donor's address are the form's own instructions not followed, with nothing
# misread. Every other code here blocks: an NI number HMRC never issued, an under-age trustee,
# an account not in a trustee's name, missing details.
ADVISORY_CODES: frozenset[str] = frozenset(
    {
        "BENEFICIARY_ADULT",
        "ACCOUNT_NUMBER_UNEXPECTED",
        "DECEASED_DONOR_HAS_ADDRESS",
    }
)

# What each code means (FormContract.meanings): a reviewing model is shown it beside the code.
MEANINGS: dict[str, str] = {
    BareTrustCode.NINO_PREFIX_NOT_ISSUED: "an NI number starts with a prefix HMRC never issues",
    BareTrustCode.NON_UK_DETAILS_MISSING: "a person not born in the UK has no nationality details",
    BareTrustCode.ACCOUNT_NUMBER_MISSING: "an existing account is ticked but has no number",
    BareTrustCode.ACCOUNT_NUMBER_UNEXPECTED: "an account number is given without the box ticked",
    BareTrustCode.TRUSTEE_UNDER_AGE: "a trustee is under the minimum age",
    BareTrustCode.BENEFICIARY_ADULT: "the beneficiary is an adult",
    BareTrustCode.ACCOUNT_HOLDER_NOT_TRUSTEE: "the bank account holder is not a trustee",
    BareTrustCode.DECEASED_DONOR_HAS_ADDRESS: "a deceased donor has a current address",
}
