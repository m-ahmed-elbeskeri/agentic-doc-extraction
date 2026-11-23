## Extraction eval — `held-out` — strategy `rules` — PASSED

| case | F1 | precision | recall | critical acc. | char sim. | correct / expected | schema | time | gate |
|---|---|---|---|---|---|---|---|---|---|
| `heldout-patel` | **0.901** | 0.932 | 0.872 | 0.944 | 0.930 | 41 / 47 | valid | 2.7s | pass (cross-check) |
| `heldout-okafor` | **0.979** | 0.979 | 0.979 | 0.944 | 0.998 | 46 / 47 | valid | 3.1s | pass (cross-check) |
| `heldout-murphy` | **0.901** | 0.932 | 0.872 | 0.889 | 0.913 | 41 / 47 | valid | 0.5s | pass (cross-check) |

| case | repeats | F1 mean (min-max) | critical acc. mean (min-max) | all critical right | silent errors mean (min-max) | fields not flagged mean (min-max) | cost mean | cost total | passed |
|---|---|---|---|---|---|---|---|---|---|
| `heldout-patel` | 10 | 0.901 | 0.944 | 0/10 | 0.0 | 43% | $0 | $0 | 10/10 |
| `heldout-okafor` | 10 | 0.979 | 0.944 | 0/10 | 0.0 | 45% | $0 | $0 | 10/10 |
| `heldout-murphy` | 10 | 0.901 | 0.889 | 0/10 | 1.0 | 33% | $0 | $0 | 10/10 |

Each case ran 10 times, each repeat held to the gate on its own: a case passes only if every repeat did. All critical right = repeats with every critical field right. Cost mean = one run of the case on average; cost total = all its repeats. The tables below show each case's worst repeat by F1.
All repeats of `heldout-patel`, `heldout-okafor`, `heldout-murphy` gave the same output and figures (an offline run, or recorded hand-off answers, reads the same each time).

| case | time | s / page | model cost | per 1,000 docs | fields not flagged | needs a person | errors flagged | silent errors | flag precision |
|---|---|---|---|---|---|---|---|---|---|
| `heldout-patel` | 2.7s | 0.3s | $0 | $0 | 43% | yes | 6 / 6 | 0 | 22% |
| `heldout-okafor` | 3.1s | 0.4s | $0 | $0 | 45% | yes | 1 / 1 | 0 | 4% |
| `heldout-murphy` | 0.5s | 0.1s | $0 | $0 | 33% | yes | 5 / 6 | 1 | 16% |

Fields not flagged = extracted fields with no error, warning or low-confidence flag. Needs a person = a blocking issue is left (advisory ones, such as names that look swapped as written, are noted but do not stop the document). Silent errors = wrong, missing or unexpected fields nobody is asked to check. Flag precision = of the flagged fields, the share that were wrong.

### `heldout-patel` — Re-filled with the Patel family's details (Ink Free).

Shown: repeat 1 of 10, the worst by F1.


| field | expected | predicted | result |
|---|---|---|---|
| `beneficiary_details.born_in_uk` | true | true | correct |
| `beneficiary_details.country` | United Kingdom | United Kingdom | correct |
| `beneficiary_details.date_of_birth` (critical) | 2016-05-22 | 2016-05-22 | correct |
| `beneficiary_details.email_address` | arjun.p@outlook.com | — | **missing** |
| `beneficiary_details.forenames` (critical) | Arjun | Arjun | correct |
| `beneficiary_details.permanent_residential_address` | 9 Station Road | Q Station Road | **wrong** |
| `beneficiary_details.postcode` | B16 8QG | B16 8QG | correct |
| `beneficiary_details.surname` (critical) | Patel | Patel | correct |
| `beneficiary_details.telephone_number` | 07700900456 | 07700900456 | correct |
| `beneficiary_details.title` | Ms | Ms | correct |
| `data_privacy_statement.communication_preference_consent` (critical) | false | false | correct |
| `data_privacy_statement.fraud_prevention_checks_consent` (critical) | true | true | correct |
| `data_privacy_statement.identity_verification_consent` (critical) | true | true | correct |
| `data_privacy_statement.trustee_signatures[0].date` | 2025-03-21 | 2025-03-21 | correct |
| `data_privacy_statement.trustee_signatures[0].name` | Priya Patel | Priya Patel | correct |
| `donor_details.country_of_nationality` | United Kingdom | United Kingdom | correct |
| `donor_details.country_of_residence` | United Kingdom | United Kingdom | correct |
| `donor_details.date_of_birth` (critical) | 1962-07-14 | 1962-07-14 | correct |
| `donor_details.deceased` | false | false | correct |
| `donor_details.forenames` (critical) | John | John | correct |
| `donor_details.national_insurance_number` (critical) | JK654321D | — | **missing** |
| `donor_details.permanent_residential_address` | 42 Elm Grove | 42 Elm Grove | correct |
| `donor_details.postcode` | B15 2TT | B15 2TT | correct |
| `donor_details.surname` (critical) | Patel | Patel | correct |
| `donor_details.title` | Mr | Mr | correct |
| `nominated_bank_account.account_holder_name` (critical) | Priya Patel | Priya Patel | correct |
| `nominated_bank_account.account_number` (critical) | 02088765 | 02088765 | correct |
| `nominated_bank_account.sort_code` (critical) | 01-02-03 | 01-02-03 | correct |
| `security_information.security_questions.first_school_name` | Oakfield Primary School | Oakfield Primary School | correct |
| `security_information.security_questions.mother_maiden_name` | Meera Shah | Meera Shah | correct |
| `security_information.username` | PriyaPatel88 | PriyaPatelBg | **wrong** |
| `trust_registration_details.HMRC_unique_reference_number` (critical) | URN-QRST-482915 | URN-QRST-482915 | correct |
| `trust_registration_details.proof_of_registration_attached` | false | false | correct |
| `trustee_details[0].born_in_uk` | true | true | correct |
| `trustee_details[0].country` | United Kingdom | United Kingdom | correct |
| `trustee_details[0].date_of_birth` (critical) | 1988-11-03 | 1988-11-03 | correct |
| `trustee_details[0].email_address` | priya.patel@gmail.com | — | **missing** |
| `trustee_details[0].existing_account_number` | AJB123456 | AJB123456 | correct |
| `trustee_details[0].existing_aj_bell_account` | true | true | correct |
| `trustee_details[0].forenames` (critical) | Priya | Priya | correct |
| `trustee_details[0].national_insurance_number` (critical) | AB123456C | AB123456C | correct |
| `trustee_details[0].permanent_residential_address` | 9 Station Road | Q Station Road | **wrong** |
| `trustee_details[0].postcode` | B16 8QG | B16 8QG | correct |
| `trustee_details[0].solely_uk_citizen` | true | true | correct |
| `trustee_details[0].surname` (critical) | Patel | Patel | correct |
| `trustee_details[0].telephone_number` | 07700900123 | 07700900123 | correct |
| `trustee_details[0].title` | Miss | Miss | correct |

### `heldout-okafor` — Re-filled with the Okafor family's details (Segoe Print).

Shown: repeat 1 of 10, the worst by F1.


| field | expected | predicted | result |
|---|---|---|---|
| `beneficiary_details.born_in_uk` | true | true | correct |
| `beneficiary_details.country` | United Kingdom | United Kingdom | correct |
| `beneficiary_details.date_of_birth` (critical) | 2019-12-08 | 2019-12-08 | correct |
| `beneficiary_details.email_address` | d.okafor@yahoo.com | d.okafor@yahoo.com | correct |
| `beneficiary_details.forenames` (critical) | Daniel | Daniel | correct |
| `beneficiary_details.permanent_residential_address` | 5 Park Avenue | 5 Park Avenue | correct |
| `beneficiary_details.postcode` | LS8 1DX | LS8 1DX | correct |
| `beneficiary_details.surname` (critical) | Okafor | Okafor | correct |
| `beneficiary_details.telephone_number` | 01132496032 | 01132496032 | correct |
| `beneficiary_details.title` | Ms | Ms | correct |
| `data_privacy_statement.communication_preference_consent` (critical) | false | false | correct |
| `data_privacy_statement.fraud_prevention_checks_consent` (critical) | true | true | correct |
| `data_privacy_statement.identity_verification_consent` (critical) | true | true | correct |
| `data_privacy_statement.trustee_signatures[0].date` | 2025-06-02 | 2025-06-02 | correct |
| `data_privacy_statement.trustee_signatures[0].name` | Grace Okafor | Grace Okafor | correct |
| `donor_details.country_of_nationality` | United Kingdom | United Kingdom | correct |
| `donor_details.country_of_residence` | United Kingdom | United Kingdom | correct |
| `donor_details.date_of_birth` (critical) | 1958-09-30 | 1958-09-30 | correct |
| `donor_details.deceased` | false | false | correct |
| `donor_details.forenames` (critical) | John | John | correct |
| `donor_details.national_insurance_number` (critical) | SP901234A | SP901234A | correct |
| `donor_details.permanent_residential_address` | 17 Mill Lane | 17 Mill Lane | correct |
| `donor_details.postcode` | LS6 2AB | LS6 2AB | correct |
| `donor_details.surname` (critical) | Okafor | Okafor | correct |
| `donor_details.title` | Mr | Mr | correct |
| `nominated_bank_account.account_holder_name` (critical) | Grace Okafor | Grace Okafor | correct |
| `nominated_bank_account.account_number` (critical) | 02088765 | 02088765 | correct |
| `nominated_bank_account.sort_code` (critical) | 01-02-03 | 01-02-03 | correct |
| `security_information.security_questions.first_school_name` | Hillside Primary School | Hillside Primary School | correct |
| `security_information.security_questions.mother_maiden_name` | Ada Nwosu | Ada Nwosu | correct |
| `security_information.username` | GraceOkafor | GraceOkafor | correct |
| `trust_registration_details.HMRC_unique_reference_number` (critical) | URN-KLMN-907132 | URN-KLMN-9O7132 | **wrong** |
| `trust_registration_details.proof_of_registration_attached` | false | false | correct |
| `trustee_details[0].born_in_uk` | true | true | correct |
| `trustee_details[0].country` | United Kingdom | United Kingdom | correct |
| `trustee_details[0].date_of_birth` (critical) | 1985-02-12 | 1985-02-12 | correct |
| `trustee_details[0].email_address` | grace.okafor@hotmail.com | grace.okafor@hotmail.com | correct |
| `trustee_details[0].existing_account_number` | AJB123456 | AJB123456 | correct |
| `trustee_details[0].existing_aj_bell_account` | true | true | correct |
| `trustee_details[0].forenames` (critical) | Grace | Grace | correct |
| `trustee_details[0].national_insurance_number` (critical) | CE345678B | CE345678B | correct |
| `trustee_details[0].permanent_residential_address` | 5 Park Avenue | 5 Park Avenue | correct |
| `trustee_details[0].postcode` | LS8 1DX | LS8 1DX | correct |
| `trustee_details[0].solely_uk_citizen` | true | true | correct |
| `trustee_details[0].surname` (critical) | Okafor | Okafor | correct |
| `trustee_details[0].telephone_number` | 01132496031 | 01132496031 | correct |
| `trustee_details[0].title` | Miss | Miss | correct |

### `heldout-murphy` — Re-filled with the Murphy family's details (Ink Free).

Shown: repeat 1 of 10, the worst by F1.


| field | expected | predicted | result |
|---|---|---|---|
| `beneficiary_details.born_in_uk` | true | true | correct |
| `beneficiary_details.country` | United Kingdom | United Kingdom | correct |
| `beneficiary_details.date_of_birth` (critical) | 2012-02-14 | 2012-02-14 | correct |
| `beneficiary_details.email_address` | niamh.murphy@icloud.com | — | **missing** |
| `beneficiary_details.forenames` (critical) | Niamh | Niamh | correct |
| `beneficiary_details.permanent_residential_address` | 88 Queen Street | Bb Queen Street | **wrong** |
| `beneficiary_details.postcode` | CF10 2GP | CF10 2GP | correct |
| `beneficiary_details.surname` (critical) | Murphy | Murphy | correct |
| `beneficiary_details.telephone_number` | 02920018766 | 02920018766 | correct |
| `beneficiary_details.title` | Ms | Ms | correct |
| `data_privacy_statement.communication_preference_consent` (critical) | false | false | correct |
| `data_privacy_statement.fraud_prevention_checks_consent` (critical) | true | true | correct |
| `data_privacy_statement.identity_verification_consent` (critical) | true | true | correct |
| `data_privacy_statement.trustee_signatures[0].date` | 2025-09-11 | 2025-09-11 | correct |
| `data_privacy_statement.trustee_signatures[0].name` | Sean Murphy | Sean Murphy | correct |
| `donor_details.country_of_nationality` | United Kingdom | United Kingdom | correct |
| `donor_details.country_of_residence` | United Kingdom | United Kingdom | correct |
| `donor_details.date_of_birth` (critical) | 1971-04-05 | 1971-04-05 | correct |
| `donor_details.deceased` | false | false | correct |
| `donor_details.forenames` (critical) | John | — | **missing** |
| `donor_details.national_insurance_number` (critical) | HT223344C | HT223344C | correct |
| `donor_details.permanent_residential_address` | 3 Church Street | 3 Church Street | correct |
| `donor_details.postcode` | CF10 1BH | CF10 1BH | correct |
| `donor_details.surname` (critical) | Murphy | Hudnm | **wrong** |
| `donor_details.title` | Mr | Mr | correct |
| `nominated_bank_account.account_holder_name` (critical) | Sean Murphy | Sean Murphy | correct |
| `nominated_bank_account.account_number` (critical) | 02088765 | 02088765 | correct |
| `nominated_bank_account.sort_code` (critical) | 01-02-03 | 01-02-03 | correct |
| `security_information.security_questions.first_school_name` | St. Mary's School, Cardiff | St. Mary'S School, Cardiff | correct |
| `security_information.security_questions.mother_maiden_name` | Brid Kelly | Brid Kelly | correct |
| `security_information.username` | SeanMurphy79 | SeanMurphy79 | correct |
| `trust_registration_details.HMRC_unique_reference_number` (critical) | URN-EFGH-310577 | URN-EFGH-310577 | correct |
| `trust_registration_details.proof_of_registration_attached` | false | false | correct |
| `trustee_details[0].born_in_uk` | true | true | correct |
| `trustee_details[0].country` | United Kingdom | United Kingdom | correct |
| `trustee_details[0].date_of_birth` (critical) | 1979-08-19 | 1979-08-19 | correct |
| `trustee_details[0].email_address` | sean.murphy@btinternet.com | — | **missing** |
| `trustee_details[0].existing_account_number` | AJB123456 | AJB123456 | correct |
| `trustee_details[0].existing_aj_bell_account` | true | true | correct |
| `trustee_details[0].forenames` (critical) | Sean | Sean | correct |
| `trustee_details[0].national_insurance_number` (critical) | WL778899A | WL778899A | correct |
| `trustee_details[0].permanent_residential_address` | 88 Queen Street | Bb Queen Street | **wrong** |
| `trustee_details[0].postcode` | CF10 2GP | CF10 2GP | correct |
| `trustee_details[0].solely_uk_citizen` | true | true | correct |
| `trustee_details[0].surname` (critical) | Murphy | Murphy | correct |
| `trustee_details[0].telephone_number` | 02920018765 | 02920018765 | correct |
| `trustee_details[0].title` | Miss | Miss | correct |

(critical) = identity, money-movement or consent field.
