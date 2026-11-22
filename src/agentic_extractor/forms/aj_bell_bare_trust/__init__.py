"""The AJ Bell bare-trust application form's output contract.

Everything this form adds to the generic pipeline is in this package: its typed model
(:mod:`.model`) and JSON Schema (``output.schema.json``), its business rules (:mod:`.rules`,
:mod:`.field_rules`), the issue codes only they raise (:mod:`.codes`) and their settings
(:mod:`.settings`), its layout (``template.yaml``) and the names of its typed BAML functions
(defined in ``baml_src/``, which BAML compiles into one client for the whole project).
"""

from __future__ import annotations

from importlib import resources

from agentic_extractor.forms.aj_bell_bare_trust import field_rules, rules
from agentic_extractor.forms.aj_bell_bare_trust.codes import ADVISORY_CODES, MEANINGS, BareTrustCode
from agentic_extractor.forms.aj_bell_bare_trust.model import BareTrustApplication
from agentic_extractor.forms.aj_bell_bare_trust.settings import BareTrustSettings
from agentic_extractor.forms.contract import FormContract, register_form

_FILES = resources.files(__name__)

register_form(
    FormContract(
        template_id="aj_bell_bare_trust",
        schema_resource=_FILES.joinpath("output.schema.json"),
        model=BareTrustApplication,
        rules=rules.findings,
        field_rules=field_rules.field_findings,
        codes=BareTrustCode,
        meanings=MEANINGS,
        advisory=ADVISORY_CODES,
        critical_fields=(
            "*.surname",
            "*.forenames",
            "*.date_of_birth",
            "*.national_insurance_number",
            "trustee_details[*].surname",
            "trustee_details[*].forenames",
            "trustee_details[*].date_of_birth",
            "trustee_details[*].national_insurance_number",
            "trust_registration_details.HMRC_unique_reference_number",
            "nominated_bank_account.*",
            "data_privacy_statement.*_consent",
        ),
        settings=BareTrustSettings,
        labels={
            "trustee_signatures": "Signature",
            "not_born_in_uk": "Non-UK",
            "HMRC_unique_reference_number": "HMRC reference (URN)",
            "security_questions": "",
        },
        acronyms=("aj", "hmrc", "ni", "uk"),
        template_resource=_FILES.joinpath("template.yaml"),
        baml_functions={
            "extract_trust_registration_details": "ExtractTrustRegistrationDetails",
            "extract_donor_details": "ExtractDonorDetails",
            "extract_trustee_details": "ExtractTrusteeDetails",
            "extract_beneficiary_details": "ExtractBeneficiaryDetails",
            "extract_nominated_bank_account": "ExtractNominatedBankAccount",
            "extract_security_information": "ExtractSecurityInformation",
            "extract_data_privacy_statement": "ExtractDataPrivacyStatement",
        },
    )
)

__all__ = ["BareTrustApplication", "BareTrustCode", "BareTrustSettings"]
