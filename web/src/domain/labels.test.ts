// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  agentName,
  makeLabels,
  severityLabel,
  STRATEGY_ORDER,
  strategyGroup,
  strategyLabel,
  strategyRank,
} from "./labels";

describe("field paths", () => {
  it("names the section a field belongs to, from the template", () => {
    const { groupOf } = makeLabels({ groups: { "trustee_details[0]": "Trustee 1", security_information: "Security" } });
    expect(groupOf("trustee_details[0].date_of_birth")).toBe("Trustee 1");
    expect(groupOf("security_information.username")).toBe("Security");
  });

  it("falls back to the section's key and the record's number", () => {
    expect(makeLabels().groupOf("trustee_details[0].date_of_birth")).toBe("Trustee details 1");
    expect(makeLabels({ groups: { trustee_details: "Trustee" } }).groupOf("trustee_details[2].surname")).toBe(
      "Trustee 3",
    );
  });

  it("keeps each template's names to its own labels", () => {
    const named = makeLabels({ groups: { donor_details: "Donor" } });
    expect(named.groupOf("donor_details.surname")).toBe("Donor");
    expect(makeLabels().groupOf("donor_details.surname")).toBe("Donor details");
  });

  it("names the field inside its section in the form's words", () => {
    const { labelOf } = makeLabels({
      labels: { not_born_in_uk: "Non-UK", security_questions: "", trustee_signatures: "Signature" },
      acronyms: ["uk", "hmrc"],
    });
    expect(labelOf("trustee_details[0].not_born_in_uk.nationality")).toBe("Non-UK / Nationality");
    expect(labelOf("security_information.security_questions.first_school_name")).toBe("First school name");
    expect(labelOf("data_privacy_statement.trustee_signatures[1].date")).toBe("Signature 2 / Date");
    expect(labelOf("trustee_details[0].born_in_uk")).toBe("Born in UK");
    expect(labelOf("trust.HMRC_unique_reference_number")).toBe("HMRC unique reference number");
  });

  it("puts every part of a path into words without a vocabulary", () => {
    const { labelOf, groupOf } = makeLabels();
    expect(labelOf("trustee_details[0].not_born_in_uk.nationality")).toBe("Not born in uk / Nationality");
    expect(labelOf("data_privacy_statement.trustee_signatures[0].name")).toBe("Trustee signatures 1 / Name");
    expect(groupOf("uk_details.x")).toBe("Uk details");
    expect(makeLabels({ acronyms: ["uk"] }).groupOf("uk_details.x")).toBe("UK details");
  });

  it("titles a field by its section and its name, once for every page", () => {
    const { fieldTitle } = makeLabels({ groups: { donor_details: "Donor" } });
    expect(fieldTitle("donor_details.surname")).toBe("Donor: Surname");
    expect(fieldTitle("trustee_details[1].date_of_birth")).toBe("Trustee details 2: Date of birth");
    expect(fieldTitle("signed")).toBe("Signed: signed"); // no field inside: its path names it
  });

  it("calls a low-confidence check that, and any other by its severity", () => {
    expect(severityLabel({ code: "LOW_CONFIDENCE", severity: "warning" })).toBe("low confidence");
    expect(severityLabel({ code: "QUARANTINED", severity: "error" })).toBe("error");
    expect(severityLabel({ code: "GLYPH_AMBIGUOUS", severity: "warning" })).toBe("look-alike characters");
    expect(severityLabel({ code: "CONFIDENCE_MISSING", severity: "warning" })).toBe("no confidence given");
  });
});

describe("strategies and agents", () => {
  it("names strategies, passing unknown ones through", () => {
    expect(strategyLabel("rules")).toBe("Offline");
    expect(strategyLabel("custom")).toBe("custom");
    expect(strategyLabel("constructor")).toBe("constructor");
    expect(strategyLabel(null)).toBe("—");
    expect(strategyGroup("vlm")).toBe("Vision model reads everything");
  });

  it("lists strategies offline first, unknown ones last", () => {
    expect(STRATEGY_ORDER).toEqual(["rules", "hybrid", "vlm", "auto"]);
    expect(strategyRank("hybrid")).toBe(1);
    expect(strategyRank("custom")).toBe(4);
  });

  it("names agents, with the model they called", () => {
    expect(agentName("vlm_extractor:claude-x")).toBe("VLM extractor (claude-x)");
    expect(agentName("some_agent")).toBe("Some agent");
  });
});
