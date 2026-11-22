## Extraction eval — `aj-bell-bare-trust` — strategy `hybrid` — FAILED

| case | F1 | precision | recall | critical acc. | char sim. | correct / expected | schema | time | gate |
|---|---|---|---|---|---|---|---|---|---|
| `full-scanned-form` | **0.979** | 0.979 | 0.979 | 0.944 | 0.998 | 46 / 47 | valid | 39.2s | FAIL |
| `small-digital-form` | **1.000** | 1.000 | 1.000 | 1.000 | 1.000 | 19 / 19 | valid | 0.0s | pass (cascade-live) |

| case | time | s / page | model cost | per 1,000 docs | fields not flagged | needs a person | errors flagged | silent errors | flag precision |
|---|---|---|---|---|---|---|---|---|---|
| `full-scanned-form` | 39.2s | 4.9s | $0.0265 | $26.50 | 81% | yes | 1 / 1 | 0 | 11% |
| `small-digital-form` | 0.0s | 0.0s | $0 | $0 | 84% | yes | 0 / 0 | 0 | 0% |

Fields not flagged = extracted fields with no error, warning or low-confidence flag. Needs a person = a blocking issue is left (advisory ones, such as names that look swapped as written, are noted but do not stop the document). Silent errors = wrong, missing or unexpected fields nobody is asked to check. Flag precision = of the flagged fields, the share that were wrong.

### `full-scanned-form` — 8-page scanned, handwritten application (the primary deliverable).

- gate failed: critical_accuracy 0.944 < min_critical_accuracy 0.950
- VLM `vlm_reviewer`: 2 request(s) (0 cached), 8458 in / 4517 out tokens, model `claude-haiku-5-5`
- VLM `vlm_escalation`: 1 request(s) (0 cached), 4845 in / 1375 out tokens, model `claude-sonnet-5-5`

| field | expected | predicted | result |
|---|---|---|---|
| `beneficiary_details.born_in_uk` | true | true | correct |
| `beneficiary_details.country` | United Kingdom | United Kingdom | correct |
| `beneficiary_details.date_of_birth` (critical) | 2015-01-01 | 2015-11-01 | **wrong** |
| `beneficiary_details.email_address` | j.doe@example.com | j.doe@example.com | correct |
| `beneficiary_details.forenames` (critical) | Doe | Doe | correct |
| `beneficiary_details.permanent_residential_address` | 678 Bridge Street | 678 Bridge Street | correct |
| `beneficiary_details.postcode` | M12 4CD | M12 4CD | correct |
| `beneficiary_details.surname` (critical) | Janice | Janice | correct |
| `beneficiary_details.telephone_number` | 01234789234 | 01234789234 | correct |
| `beneficiary_details.title` | Ms | Ms | correct |
| `data_privacy_statement.communication_preference_consent` (critical) | false | false | correct |
| `data_privacy_statement.fraud_prevention_checks_consent` (critical) | true | true | correct |
| `data_privacy_statement.identity_verification_consent` (critical) | true | true | correct |
| `data_privacy_statement.trustee_signatures[0].date` | 2025-02-13 | 2025-02-13 | correct |
| `data_privacy_statement.trustee_signatures[0].name` | Jane Doe | Jane Doe | correct |
| `donor_details.country_of_nationality` | United Kingdom | United Kingdom | correct |
| `donor_details.country_of_residence` | United Kingdom | United Kingdom | correct |
| `donor_details.date_of_birth` (critical) | 1980-01-01 | 1980-01-01 | correct |
| `donor_details.deceased` | false | false | correct |
| `donor_details.forenames` (critical) | John | John | correct |
| `donor_details.national_insurance_number` (critical) | NI324567A | NI324567A | correct |
| `donor_details.permanent_residential_address` | 123 Main Rd | 123 Main Rd | correct |
| `donor_details.postcode` | L12 3AB | L12 3AB | correct |
| `donor_details.surname` (critical) | Doe | Doe | correct |
| `donor_details.title` | Mr | Mr | correct |
| `nominated_bank_account.account_holder_name` (critical) | Jane Doe | Jane Doe | correct |
| `nominated_bank_account.account_number` (critical) | 02088765 | 02088765 | correct |
| `nominated_bank_account.sort_code` (critical) | 01-02-03 | 01-02-03 | correct |
| `security_information.security_questions.first_school_name` | St. Paul Primary School, Liverpool | St. Paul Primary School, Liverpool | correct |
| `security_information.security_questions.mother_maiden_name` | Lucy Doe | Lucy Doe | correct |
| `security_information.username` | Janedoetrustee | Janedoetrustee | correct |
| `trust_registration_details.HMRC_unique_reference_number` (critical) | URN-ABCD-123456 | URN-ABCD-123456 | correct |
| `trust_registration_details.proof_of_registration_attached` | false | false | correct |
| `trustee_details[0].born_in_uk` | true | true | correct |
| `trustee_details[0].country` | United Kingdom | United Kingdom | correct |
| `trustee_details[0].date_of_birth` (critical) | 1990-01-01 | 1990-01-01 | correct |
| `trustee_details[0].email_address` | jane.doe@example.com | jane.doe@example.com | correct |
| `trustee_details[0].existing_account_number` | AJB123456 | AJB123456 | correct |
| `trustee_details[0].existing_aj_bell_account` | true | true | correct |
| `trustee_details[0].forenames` (critical) | Doe | Doe | correct |
| `trustee_details[0].national_insurance_number` (critical) | NI456789B | NI456789B | correct |
| `trustee_details[0].permanent_residential_address` | 456 Main Street | 456 Main Street | correct |
| `trustee_details[0].postcode` | M12 3BC | M12 3BC | correct |
| `trustee_details[0].solely_uk_citizen` | true | true | correct |
| `trustee_details[0].surname` (critical) | Jane | Jane | correct |
| `trustee_details[0].telephone_number` | 01234567891 | 01234567891 | correct |
| `trustee_details[0].title` | Miss | Miss | correct |

### `small-digital-form` — 1-page digital PDF (text layer) covering Sections B and C.


| field | expected | predicted | result |
|---|---|---|---|
| `donor_details.country_of_nationality` | United Kingdom | United Kingdom | correct |
| `donor_details.country_of_residence` | United Kingdom | United Kingdom | correct |
| `donor_details.date_of_birth` (critical) | 1980-01-01 | 1980-01-01 | correct |
| `donor_details.deceased` | false | false | correct |
| `donor_details.forenames` (critical) | John | John | correct |
| `donor_details.national_insurance_number` (critical) | NI234567A | NI234567A | correct |
| `donor_details.permanent_residential_address` | 123 Main Road | 123 Main Road | correct |
| `donor_details.postcode` | L12 3AB | L12 3AB | correct |
| `donor_details.surname` (critical) | Doe | Doe | correct |
| `donor_details.title` | Mr | Mr | correct |
| `trustee_details[0].country` | United Kingdom | United Kingdom | correct |
| `trustee_details[0].date_of_birth` (critical) | 1990-01-01 | 1990-01-01 | correct |
| `trustee_details[0].forenames` (critical) | Doe | Doe | correct |
| `trustee_details[0].national_insurance_number` (critical) | NI456789B | NI456789B | correct |
| `trustee_details[0].permanent_residential_address` | 456 Broad Street | 456 Broad Street | correct |
| `trustee_details[0].postcode` | M12 3BC | M12 3BC | correct |
| `trustee_details[0].surname` (critical) | Jane | Jane | correct |
| `trustee_details[0].telephone_number` | 01234567891 | 01234567891 | correct |
| `trustee_details[0].title` | Ms | Ms | correct |

(critical) = identity, money-movement or consent field.
