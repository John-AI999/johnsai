import { describe, expect, it, vi } from "vitest";
import { runSheetQuery } from "../src/lib/files/sheet-query";

const rows = [
  { Month: "Oct", Store: "Kochi", Suits: 12, Revenue: "₹1,20,000" },
  { Month: "Oct", Store: "Trivandrum", Suits: 8, Revenue: 80000 },
  { Month: "Nov", Store: "Kochi", Suits: 15, Revenue: 150000 },
  { Month: "Nov", Store: "Trivandrum", Suits: null, Revenue: "" },
];

describe("runSheetQuery", () => {
  it("sums with Indian number formatting and blanks", () => {
    const r = runSheetQuery(rows, { aggregations: [{ column: "revenue", fn: "sum", as: "total" }] });
    expect(r.rows[0].total).toBe(350000);
  });

  it("groups and sorts", () => {
    const r = runSheetQuery(rows, {
      groupBy: ["Store"],
      aggregations: [{ column: "Suits", fn: "sum", as: "suits" }],
      sortBy: { column: "suits", direction: "desc" },
    });
    expect(r.rows).toEqual([
      { Store: "Kochi", suits: 27 },
      { Store: "Trivandrum", suits: 8 },
    ]);
  });

  it("filters", () => {
    const r = runSheetQuery(rows, { filters: [{ column: "Suits", op: "gte", value: 12 }], columns: ["Month", "Store"] });
    expect(r.matchedRows).toBe(2);
    expect(r.rows[1]).toEqual({ Month: "Nov", Store: "Kochi" });
  });

  it("counts with no matches", () => {
    const r = runSheetQuery(rows, { filters: [{ column: "Store", op: "eq", value: "Delhi" }], aggregations: [{ column: "Suits", fn: "count" }] });
    expect(r.rows[0].count_Suits).toBe(0);
  });
});

vi.mock("server-only", () => ({}));
vi.mock("@/lib/ai/models", () => ({ fastModel: () => null, MODEL_IDS: {} }));
vi.mock("@/lib/ai/usage", () => ({ logUsage: async () => {} }));
describe("kindOf", async () => {
  const { kindOf } = await import("../src/lib/files/extract");
  it("recognises files by extension even when the browser sends a generic type", () => {
    expect(kindOf("application/octet-stream", "Notes.DOCX")).toBe("docx");
    expect(kindOf("", "sales.xlsx")).toBe("sheet");
    expect(kindOf("application/octet-stream", "photo.JPG")).toBe("image");
    expect(kindOf("application/msword", "old.doc")).toBeNull();
  });
});
