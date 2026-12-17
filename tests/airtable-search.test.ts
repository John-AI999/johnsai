import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { CONTACT_FIELD, nameSearchFormula } from "../src/lib/integrations/airtable";

describe("Airtable customer search", () => {
  it("matches every word in any name field, case-insensitively, with quotes escaped", () => {
    expect(nameSearchFormula('Ravi "RK" Mehta', ["Name", "Customer No"])).toBe(
      'AND(SEARCH("ravi", LOWER({Name}&""&" "&{Customer No}&"")), SEARCH("\\"rk\\"", LOWER({Name}&""&" "&{Customer No}&"")), SEARCH("mehta", LOWER({Name}&""&" "&{Customer No}&"")))',
    );
  });
  it("hides contact fields", () => {
    for (const f of ["Email", "Phone", "Mobile No", "WhatsApp", "Address Line 1", "PIN code"]) expect(CONTACT_FIELD.test(f)).toBe(true);
    for (const f of ["Name", "Customer No", "City", "Last order"]) expect(CONTACT_FIELD.test(f)).toBe(false);
  });
});
