// One typed function per form section (the per-section extraction agents) plus the
// reviewer. The system rules and task text come from the app's prompt files, so prompts
// live in one place; BAML contributes the typed output format and schema-aligned parsing.

template_string Conversation(system: string, pages: image[], context: string) #"
  {{ _.role("system") }}
  {{ system }}
  {{ _.role("user") }}
  {% for page in pages %}
  {{ page }}
  {% endfor %}
  {{ context }}

  {{ ctx.output_format }}
"#

function ExtractTrustRegistrationDetails(system: string, pages: image[], context: string) -> TrustRegistrationDetailsReading {
  client Claude
  prompt #"{{ Conversation(system, pages, context) }}"#
}

function ExtractDonorDetails(system: string, pages: image[], context: string) -> DonorDetailsReading {
  client Claude
  prompt #"{{ Conversation(system, pages, context) }}"#
}

function ExtractTrusteeDetails(system: string, pages: image[], context: string) -> TrusteeDetailsReading {
  client Claude
  prompt #"{{ Conversation(system, pages, context) }}"#
}

function ExtractBeneficiaryDetails(system: string, pages: image[], context: string) -> BeneficiaryDetailsReading {
  client Claude
  prompt #"{{ Conversation(system, pages, context) }}"#
}

function ExtractNominatedBankAccount(system: string, pages: image[], context: string) -> NominatedBankAccountReading {
  client Claude
  prompt #"{{ Conversation(system, pages, context) }}"#
}

function ExtractSecurityInformation(system: string, pages: image[], context: string) -> SecurityInformationReading {
  client Claude
  prompt #"{{ Conversation(system, pages, context) }}"#
}

function ExtractDataPrivacyStatement(system: string, pages: image[], context: string) -> DataPrivacyStatementReading {
  client Claude
  prompt #"{{ Conversation(system, pages, context) }}"#
}

function ReviewFields(system: string, pages: image[], context: string) -> FieldReview[] {
  client Claude
  prompt #"{{ Conversation(system, pages, context) }}"#
}

test DonorFromText {
  functions [ExtractDonorDetails]
  args {
    system "Transcribe exactly what is written."
    pages []
    context "Donor: Title Mr, Surname DOE, Forenames John, DOB 1/1/1980, NI NI324567A"
  }
}
