// Typed output contract for the VLM, mirroring output.schema.json / models.py.
// Every field is optional: blank boxes come back as null and are pruned downstream.

enum Title {
  Dr
  Mr
  Mrs
  Miss
  Ms
  Other
}

class TrustRegistrationDetails {
  HMRC_unique_reference_number string?
  proof_of_registration_attached bool? @description("true only if a separate TRS proof-of-registration document is attached")
}

class DonorDetails {
  title Title?
  surname string?
  forenames string?
  date_of_birth string? @description("ISO 8601, YYYY-MM-DD")
  national_insurance_number string?
  permanent_residential_address string?
  postcode string?
  country_of_residence string?
  country_of_nationality string?
  deceased bool? @description("the 'donor has passed away' box is ticked")
}

class TrusteeNonUk {
  country_of_birth string?
  nationality string?
  id_number string?
  type_of_number string?
  passport_number string?
  primary_residence string? @description("primary country of residence for tax purposes")
  secondary_residence string? @description("secondary country of residence for tax purposes")
  primary_citizenship string?
  secondary_citizenship string?
}

class TrusteeDetails {
  title Title?
  surname string?
  forenames string?
  date_of_birth string? @description("ISO 8601, YYYY-MM-DD")
  national_insurance_number string?
  permanent_residential_address string?
  postcode string?
  country string?
  telephone_number string?
  email_address string?
  existing_aj_bell_account bool?
  existing_account_number string?
  born_in_uk bool?
  solely_uk_citizen bool?
  not_born_in_uk TrusteeNonUk?
}

class BeneficiaryNonUk {
  country_of_birth string?
  nationality string?
  id_number string?
  type_of_number string?
  passport_number string?
  primary_residence string?
  secondary_residence string?
  country_of_citizenship string?
  second_country_of_citizenship string?
}

class BeneficiaryDetails {
  title Title?
  surname string?
  forenames string?
  date_of_birth string? @description("ISO 8601, YYYY-MM-DD")
  national_insurance_number string?
  permanent_residential_address string?
  postcode string?
  country string?
  telephone_number string?
  email_address string?
  born_in_uk bool?
  not_born_in_uk BeneficiaryNonUk?
}

class NominatedBankAccount {
  account_holder_name string?
  account_number string? @description("digits only, keep leading zeros")
  sort_code string? @description("NN-NN-NN")
}

class SecurityQuestions {
  mother_maiden_name string?
  first_school_name string?
}

class SecurityInformation {
  username string?
  security_questions SecurityQuestions?
}

class TrusteeSignature {
  name string?
  date string? @description("ISO 8601, YYYY-MM-DD")
  signature string? @description("'[signature present]' if the box has a mark, else null")
}

class DataPrivacyStatement {
  identity_verification_consent bool?
  fraud_prevention_checks_consent bool?
  communication_preference_consent bool?
  trustee_signatures TrusteeSignature[]
}

// What a section's function returns: its values, and how sure the model is of them (one
// confidence a section, as the other providers' answers give it). A reading without one
// leaves every value of the section for a person to check (CONFIDENCE_MISSING).
class TrustRegistrationDetailsReading {
  trust_registration_details TrustRegistrationDetails
  confidence float? @description("How sure you are, from 0 to 1, that every value in this section is exactly what is written on the page")
}

class DonorDetailsReading {
  donor_details DonorDetails
  confidence float? @description("How sure you are, from 0 to 1, that every value in this section is exactly what is written on the page")
}

class TrusteeDetailsReading {
  trustee_details TrusteeDetails[]
  confidence float? @description("How sure you are, from 0 to 1, that every value in this section is exactly what is written on the page")
}

class BeneficiaryDetailsReading {
  beneficiary_details BeneficiaryDetails
  confidence float? @description("How sure you are, from 0 to 1, that every value in this section is exactly what is written on the page")
}

class NominatedBankAccountReading {
  nominated_bank_account NominatedBankAccount
  confidence float? @description("How sure you are, from 0 to 1, that every value in this section is exactly what is written on the page")
}

class SecurityInformationReading {
  security_information SecurityInformation
  confidence float? @description("How sure you are, from 0 to 1, that every value in this section is exactly what is written on the page")
}

class DataPrivacyStatementReading {
  data_privacy_statement DataPrivacyStatement
  confidence float? @description("How sure you are, from 0 to 1, that every value in this section is exactly what is written on the page")
}

class FieldReview {
  path string
  value string? @description("value as written; 'true'/'false' for tick boxes; null if blank")
  confidence float @description("0 to 1")
  reason string
}
