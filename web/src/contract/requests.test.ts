// @vitest-environment node
/**
 * The request bodies the app sends against the server's JSON Schema for each (contract/
 * requests.json, recorded by tests/integration/test_api_contract.py). A sample of each request
 * type, with every key the type allows (test/fixtures REQUEST_SAMPLES), is turned into what goes
 * on the wire (the app's "dataset" is the server's "suite") and must name only properties the
 * schema knows and every one it requires. The app sends no ValidateRequest, so it is not checked.
 */
import { describe, expect, it } from "vitest";

import { REQUEST_SAMPLES } from "../test/fixtures";
import requests from "./requests.json";

interface Schema {
  properties?: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}
const SCHEMAS = requests as Record<string, Schema>;

/** What the schema says is wrong with a body: keys it does not know, keys it requires. */
function problems(body: Record<string, unknown>, schema: Schema): string[] {
  const known = Object.keys(schema.properties ?? {});
  const sent = Object.keys(body).filter((k) => body[k] !== undefined);
  return [
    ...sent.filter((k) => !known.includes(k)).map((k) => `unknown property ${k}`),
    ...(schema.required ?? []).filter((k) => !sent.includes(k)).map((k) => `missing required ${k}`),
  ];
}

/** Each request type the app sends, as it goes on the wire. */
const WIRE: Record<keyof typeof REQUEST_SAMPLES, Record<string, unknown>> = {
  EvalRequest: REQUEST_SAMPLES.EvalRequest,
  NewCase: REQUEST_SAMPLES.NewCase,
  DatasetEdit: REQUEST_SAMPLES.DatasetEdit,
  EnvEdit: REQUEST_SAMPLES.EnvEdit,
};

describe("request contract", () => {
  it.each(Object.entries(WIRE))("sends %s as the server's schema has it", (name, body) => {
    const schema = SCHEMAS[name];
    expect(schema, `no schema recorded for ${name}`).toBeDefined();
    expect(problems(body, schema ?? {})).toEqual([]);
  });

  it("knows a wrong body when it sees one", () => {
    expect(problems({ dataset: "x" }, SCHEMAS.EvalRequest ?? {})).toEqual(["unknown property dataset"]);
    expect(problems({}, SCHEMAS.NewCase ?? {})).toEqual(["missing required document"]);
  });

  it("has a schema for every request the recording lists, sent or knowingly not", () => {
    expect(Object.keys(SCHEMAS).sort()).toEqual([...Object.keys(WIRE), "ValidateRequest"].sort());
  });
});
