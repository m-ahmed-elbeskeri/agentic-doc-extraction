"""Typed domain model of the extracted application (Pydantic v2).

The JSON Schema in ``resources/output.schema.json`` is the *contract* (it mirrors the
supplied JSONSchema.txt); these models are the *domain* view of the same document and add
format constraints the contract leaves implicit (ISO dates, NN-NN-NN sort codes, 8-digit
account numbers, NINO/postcode shape). The validation agent checks both, and a unit test
keeps the two structurally identical.

Absent vs null: JSON-Schema fields are optional but only some are nullable. ``_Model``
reproduces that exactly - an omitted key is fine, an explicit ``null`` is accepted only for
the fields listed in ``NULLABLE``.
"""

from __future__ import annotations

import datetime as dt
from typing import Annotated, Any, ClassVar, Literal

from pydantic import BaseModel, ConfigDict, StringConstraints, model_validator

Title = Literal["Dr", "Mr", "Mrs", "Miss", "Ms", "Other"]
Email = Annotated[str, StringConstraints(pattern=r"^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$")]
Nino = Annotated[str, StringConstraints(pattern=r"^[A-Z]{2}\d{6}[A-D]$")]
Postcode = Annotated[str, StringConstraints(pattern=r"^[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}$")]
SortCode = Annotated[str, StringConstraints(pattern=r"^\d{2}-\d{2}-\d{2}$")]
AccountNumber = Annotated[str, StringConstraints(pattern=r"^\d{8}$")]
Phone = Annotated[str, StringConstraints(pattern=r"^\+?\d{8,15}$")]


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    NULLABLE: ClassVar[frozenset[str]] = frozenset()

    @model_validator(mode="before")
    @classmethod
    def _no_null_for_non_nullable(cls, data: Any) -> Any:
        if isinstance(data, dict):
            bad = [k for k, v in data.items() if v is None and k not in cls.NULLABLE]
            if bad:
                raise ValueError(f"null is not allowed for {', '.join(sorted(bad))}")
        return data


class TrustRegistrationDetails(_Model):
    HMRC_unique_reference_number: str | None = None
    proof_of_registration_attached: bool | None = None


class DonorDetails(_Model):
    title: Title | None = None
    surname: str | None = None
    forenames: str | None = None
    date_of_birth: dt.date | None = None
    national_insurance_number: Nino | None = None
    permanent_residential_address: str | None = None
    postcode: Postcode | None = None
    country_of_residence: str | None = None
    country_of_nationality: str | None = None
    deceased: bool | None = None


class TrusteeNonUk(_Model):
    country_of_birth: str | None = None
    nationality: str | None = None
    id_number: str | None = None
    type_of_number: str | None = None
    passport_number: str | None = None
    primary_residence: str | None = None
    secondary_residence: str | None = None
    primary_citizenship: str | None = None
    secondary_citizenship: str | None = None


class TrusteeDetails(_Model):
    NULLABLE: ClassVar[frozenset[str]] = frozenset({"existing_account_number"})
    title: Title | None = None
    surname: str | None = None
    forenames: str | None = None
    date_of_birth: dt.date | None = None
    national_insurance_number: Nino | None = None
    permanent_residential_address: str | None = None
    postcode: Postcode | None = None
    country: str | None = None
    telephone_number: Phone | None = None
    email_address: Email | None = None
    existing_aj_bell_account: bool | None = None
    existing_account_number: str | None = None
    born_in_uk: bool | None = None
    solely_uk_citizen: bool | None = None
    not_born_in_uk: TrusteeNonUk | None = None


class BeneficiaryNonUk(_Model):
    country_of_birth: str | None = None
    nationality: str | None = None
    id_number: str | None = None
    type_of_number: str | None = None
    passport_number: str | None = None
    primary_residence: str | None = None
    secondary_residence: str | None = None
    country_of_citizenship: str | None = None
    second_country_of_citizenship: str | None = None


class BeneficiaryDetails(_Model):
    NULLABLE: ClassVar[frozenset[str]] = frozenset({"national_insurance_number"})
    title: Title | None = None
    surname: str | None = None
    forenames: str | None = None
    date_of_birth: dt.date | None = None
    national_insurance_number: Nino | None = None
    permanent_residential_address: str | None = None
    postcode: Postcode | None = None
    country: str | None = None
    telephone_number: Phone | None = None
    email_address: Email | None = None
    born_in_uk: bool | None = None
    not_born_in_uk: BeneficiaryNonUk | None = None


class NominatedBankAccount(_Model):
    account_holder_name: str | None = None
    account_number: AccountNumber | None = None
    sort_code: SortCode | None = None


class SecurityQuestions(_Model):
    mother_maiden_name: str | None = None
    first_school_name: str | None = None


class SecurityInformation(_Model):
    username: str | None = None
    security_questions: SecurityQuestions | None = None


class TrusteeSignature(_Model):
    name: str | None = None
    date: dt.date | None = None
    signature: str | None = None


class DataPrivacyStatement(_Model):
    identity_verification_consent: bool | None = None
    fraud_prevention_checks_consent: bool | None = None
    communication_preference_consent: bool | None = None
    trustee_signatures: list[TrusteeSignature] | None = None


class BareTrustApplication(_Model):
    """The complete extraction output (root document)."""

    trust_registration_details: TrustRegistrationDetails | None = None
    donor_details: DonorDetails | None = None
    trustee_details: list[TrusteeDetails] | None = None
    beneficiary_details: BeneficiaryDetails | None = None
    nominated_bank_account: NominatedBankAccount | None = None
    security_information: SecurityInformation | None = None
    data_privacy_statement: DataPrivacyStatement | None = None

    def to_json_dict(self) -> dict[str, Any]:
        """Serialise exactly what was set (explicit nulls kept, absent keys omitted)."""
        return self.model_dump(mode="json", exclude_unset=True)
