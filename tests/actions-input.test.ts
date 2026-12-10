import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/supabase", () => ({ db: () => ({}) }));

const { ACTIONS } = await import("../src/lib/actions");

describe("action payload validation", () => {
  it("requires a recipient and body for email", () => {
    expect(ACTIONS.gmail_send.schema.safeParse({ to: "", subject: "x", body: "y" }).success).toBe(false);
    expect(ACTIONS.gmail_send.schema.safeParse({ to: "a@b.com", subject: "Hi", body: "Hello" }).success).toBe(true);
  });
  it("requires title and times for events", () => {
    expect(ACTIONS.calendar_create.schema.safeParse({ title: "Fitting", start: "2026-12-12T11:00:00+05:30" }).success).toBe(false);
    expect(
      ACTIONS.calendar_create.schema.safeParse({ title: "Fitting", start: "2026-12-12T11:00:00+05:30", end: "2026-12-12T11:30:00+05:30" }).success,
    ).toBe(true);
  });
  it("needs a record id to update Airtable", () => {
    expect(ACTIONS.airtable_update.schema.safeParse({ base_id: "app1", table: "Leads", fields: { Status: "Won" } }).success).toBe(false);
  });
});
