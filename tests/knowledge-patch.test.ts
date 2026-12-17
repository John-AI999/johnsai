import { describe, expect, it } from "vitest";
import { z } from "zod";

// Mirrors the PATCH route: defaults from the item schema must not leak into a partial update.
describe("partial knowledge update", () => {
  const Item = z.object({ title: z.string(), source: z.string().default("manual"), status: z.string().default("draft") });
  it("keeps only the fields that were sent", () => {
    const raw = { status: "approved" };
    const parsed = Item.partial().parse(raw);
    expect(parsed.source).toBe("manual"); // zod fills defaults even in partial()
    const patch = Object.fromEntries(Object.entries(parsed).filter(([k]) => k in raw));
    expect(patch).toEqual({ status: "approved" });
  });
});
