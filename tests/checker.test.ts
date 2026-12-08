import { describe, expect, it } from "vitest";
import { checkOrder, parseRule, type NormalizedOrder, type RuleRef } from "../src/lib/orders/checker";

const order = (m: Record<string, number | null>, extra: Partial<NormalizedOrder> = {}): NormalizedOrder => ({
  orderRef: "SO-1",
  customerRef: "C-1",
  garment: "Jacket",
  orderDate: "2026-11-01",
  measurements: m,
  ...extra,
});

const rules: RuleRef[] = [
  { id: "r1", title: "Chest range", rule: { type: "range", field: "chest", min: 32, max: 60, garment: "jacket" } },
  { id: "r2", title: "Chest over waist", rule: { type: "diff", a: "chest", b: "waist", minDiff: 2, severity: "escalate" } },
  { id: "r3", title: "Must have sleeve", rule: { type: "required", fields: ["sleeve"] } },
  { id: "r4", title: "Waist stable", rule: { type: "history", field: "waist", maxChange: 2 } },
  { id: "r5", title: "Trouser only", rule: { type: "range", field: "inseam", min: 26, garment: "trouser" } },
];

describe("checkOrder", () => {
  it("passes a good order", () => {
    const r = checkOrder(order({ chest: 40, waist: 34, sleeve: 25 }), rules);
    expect(r.result).toBe("pass");
    expect(r.rulesApplied).toBe(4); // trouser rule skipped
  });

  it("flags out-of-range and missing values", () => {
    const r = checkOrder(order({ chest: 64, waist: 34, sleeve: null }), rules);
    expect(r.result).toBe("flag");
    expect(r.flags.map((f) => f.ruleId).sort()).toEqual(["r1", "r3"]);
  });

  it("escalates when an escalate rule fails", () => {
    const r = checkOrder(order({ chest: 40, waist: 39.5, sleeve: 25 }), rules);
    expect(r.result).toBe("escalate");
    expect(r.flags[0].message).toContain("0.5");
  });

  it("compares with the previous order", () => {
    const prev = order({ chest: 40, waist: 34, sleeve: 25 }, { orderRef: "SO-0" });
    const r = checkOrder(order({ chest: 40, waist: 37, sleeve: 25 }), rules, prev);
    expect(r.flags.find((f) => f.ruleId === "r4")?.message).toContain("SO-0");
  });

  it("matches field names loosely", () => {
    const r = checkOrder(order({ Chest: 70, Waist_size: 30, Sleeve: 25 }), rules);
    expect(r.flags.some((f) => f.ruleId === "r1")).toBe(true);
  });
});

describe("labels", () => {
  it("uses measurement names in messages", () => {
    const r = checkOrder(order({ CH: 40, WA: 39 , sleeve: 25}), [{ id: "x", title: "drop", rule: { type: "diff", a: "CH", b: "WA", minDiff: 2 } }], null, { CH: "Chest", WA: "Waist" });
    expect(r.flags[0].message).toBe("Chest − Waist is 1, below 2");
  });
});

describe("parseRule", () => {
  it("rejects incomplete rules", () => {
    expect(parseRule({ type: "range", field: "chest" })).toBeNull();
    expect(parseRule({ type: "nope" })).toBeNull();
    expect(parseRule({ type: "required", fields: [] })).toBeNull();
  });
  it("accepts valid rules", () => {
    expect(parseRule({ type: "history", field: "waist", maxChange: 1.5 })).toEqual({
      type: "history",
      field: "waist",
      maxChange: 1.5,
      garment: undefined,
      severity: undefined,
    });
  });
});
