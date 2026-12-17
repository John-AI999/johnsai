import { describe, expect, it } from "vitest";
import { fingerprint, formatMemory, sourceLine, transcript, worthLearning } from "../src/lib/memory/text";

describe("memory text helpers", () => {
  it("fingerprints ignore case, spacing and punctuation", () => {
    expect(fingerprint("Minimum chest ease is 4 inches.")).toBe(fingerprint("minimum  chest ease is 4 inches"));
    expect(fingerprint("Minimum chest ease is 4 inches")).not.toBe(fingerprint("Minimum chest ease is 3.5 inches"));
  });
  it("skips small talk but keeps short rules", () => {
    expect(worthLearning(["thanks"])).toBe(false);
    expect(worthLearning(["ok great"])).toBe(false);
    expect(worthLearning(["Never use loops"])).toBe(true);
    expect(worthLearning(["That's wrong"])).toBe(true);
  });
  it("marks the new part of a conversation", () => {
    const t = transcript(
      [
        { role: "user", text: "old" },
        { role: "assistant", text: "old reply", model: "m" },
        { role: "user", text: "new rule" },
      ],
      2,
    );
    expect(t).toContain("EARLIER");
    expect(t.indexOf("NEW (learn")).toBeLessThan(t.indexOf("John: new rule"));
    expect(t.indexOf("John: old")).toBeLessThan(t.indexOf("NEW (learn"));
  });
  it("explains sources in plain words", () => {
    expect(sourceLine({ source: "conversation", source_ref: "Trouser rules", source_at: "2026-12-14T10:00:00Z", approved_at: "2026-12-15T10:00:00Z" })).toBe(
      "our chat “Trouser rules” on 14 Dec 2026; approved 15 Dec 2026",
    );
    const block = formatMemory([
      { id: "1", category: "rule", title: "Chest ease", content: "At least 4 in", source: "manual", importance: "important", version: 2, supersedes: "0" },
    ]);
    expect(block).toContain("[K1] (Business rule, important, v2) Chest ease: At least 4 in");
    expect(block).toContain("replaced an earlier version");
  });
});
