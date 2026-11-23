## Extraction eval — `aj-bell-bare-trust` — strategy `vlm` — FAILED

| case | F1 | precision | recall | critical acc. | char sim. | correct / expected | schema | time | gate |
|---|---|---|---|---|---|---|---|---|---|
| `full-scanned-form` | **1.000** | 1.000 | 1.000 | 1.000 | 1.000 | 47 / 47 | valid | 29.1s | FAIL |
| `small-digital-form` | **1.000** | 1.000 | 1.000 | 1.000 | 1.000 | 19 / 19 | valid | 6.5s | FAIL |

| case | repeats | F1 mean (min-max) | critical acc. mean (min-max) | all critical right | silent errors mean (min-max) | fields not flagged mean (min-max) | cost mean | cost total | passed |
|---|---|---|---|---|---|---|---|---|---|
| `full-scanned-form` | 10 | 1.000 | 1.000 | 10/10 | 0.0 | 41% (6%-55%) | $0.2485 | $2.4847 | 0/10 |
| `small-digital-form` | 10 | 1.000 | 1.000 | 10/10 | 0.0 | 55% (47%-84%) | $0.0540 | $0.5397 | 2/10 |

Each case ran 10 times, each repeat held to the gate on its own: a case passes only if every repeat did. All critical right = repeats with every critical field right. Cost mean = one run of the case on average; cost total = all its repeats. The tables below show each case's worst repeat by F1.
All repeats of `full-scanned-form`, `small-digital-form` gave the same output and figures (an offline run, or recorded hand-off answers, reads the same each time).

| case | time | s / page | model cost | per 1,000 docs | fields not flagged | needs a person | errors flagged | silent errors | flag precision |
|---|---|---|---|---|---|---|---|---|---|
| `full-scanned-form` | 29.1s | 3.6s | $0.2486 | $248.60 | 55% | yes | 0 / 0 | 0 | 0% |
| `small-digital-form` | 6.5s | 6.5s | $0.0533 | $53.30 | 47% | yes | 0 / 0 | 0 | 0% |

Fields not flagged = extracted fields with no error, warning or low-confidence flag. Needs a person = a blocking issue is left (advisory ones, such as names that look swapped as written, are noted but do not stop the document). Silent errors = wrong, missing or unexpected fields nobody is asked to check. Flag precision = of the flagged fields, the share that were wrong.

### `full-scanned-form` — 8-page scanned, handwritten application (the primary deliverable).

Shown: repeat 1 of 10, the worst by F1.

- gate failed: repeat 1: fields not flagged 0.553 < min_not_flagged 0.80
- gate failed: repeat 2: fields not flagged 0.362 < min_not_flagged 0.80
- gate failed: repeat 3: fields not flagged 0.553 < min_not_flagged 0.80
- gate failed: repeat 4: fields not flagged 0.064 < min_not_flagged 0.80
- gate failed: repeat 5: fields not flagged 0.362 < min_not_flagged 0.80
- gate failed: repeat 6: fields not flagged 0.362 < min_not_flagged 0.80
- gate failed: repeat 7: fields not flagged 0.362 < min_not_flagged 0.80
- gate failed: repeat 8: fields not flagged 0.553 < min_not_flagged 0.80
- gate failed: repeat 9: fields not flagged 0.553 < min_not_flagged 0.80
- gate failed: repeat 10: fields not flagged 0.362 < min_not_flagged 0.80
- VLM `vlm_extractor`: 7 request(s) (0 cached), 52039 in / 2020 out tokens, model `claude-opus-5-5`

| field | expected | predicted | result |
|---|---|---|---|
| `beneficiary_details.born_in_uk` | true | true | correct |
| `beneficiary_details.country` | United Kingdom | United Kingdom | correct |
| `beneficiary_details.date_of_birth` (critical) | 2015-01-01 | 2015-01-01 | correct |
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

Shown: repeat 1 of 10, the worst by F1.

- gate failed: repeat 1: fields not flagged 0.474 < min_not_flagged 0.70
- gate failed: repeat 3: fields not flagged 0.474 < min_not_flagged 0.70
- gate failed: repeat 4: fields not flagged 0.474 < min_not_flagged 0.70
- gate failed: repeat 5: fields not flagged 0.474 < min_not_flagged 0.70
- gate failed: repeat 7: fields not flagged 0.474 < min_not_flagged 0.70
- gate failed: repeat 8: fields not flagged 0.474 < min_not_flagged 0.70
- gate failed: repeat 9: fields not flagged 0.474 < min_not_flagged 0.70
- gate failed: repeat 10: fields not flagged 0.474 < min_not_flagged 0.70
- VLM `vlm_extractor`: 2 request(s) (0 cached), 9884 in / 689 out tokens, model `claude-opus-5-5`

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
