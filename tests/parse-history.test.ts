import { describe, expect, it } from "vitest";
import { isWorkRelated, parseChatGPT, parseClaude, parseGeneric, toBatches } from "../scripts/lib/parse-history";

describe("parseChatGPT", () => {
  it("keeps only user messages, in order", () => {
    const convs = parseChatGPT([
      {
        title: "Jacket fit",
        create_time: 1735689600,
        mapping: {
          a: { message: { author: { role: "user" }, content: { parts: ["Second"] }, create_time: 1735689700 } },
          b: { message: { author: { role: "assistant" }, content: { parts: ["AI reply"] }, create_time: 1735689650 } },
          c: { message: { author: { role: "user" }, content: { parts: ["First"] }, create_time: 1735689600 } },
          d: { message: null },
        },
      },
    ]);
    expect(convs).toHaveLength(1);
    expect(convs[0].turns.map((t) => t.text)).toEqual(["First", "Second"]);
    expect(convs[0].date).toBe("2025-01-01");
  });
});

describe("parseClaude", () => {
  it("reads human turns from content blocks or text", () => {
    const convs = parseClaude([
      {
        name: "Sesanova pricing",
        created_at: "2025-03-02T10:00:00Z",
        chat_messages: [
          { sender: "human", content: [{ type: "text", text: "Our suits start at X" }], created_at: "2025-03-02T10:00:00Z" },
          { sender: "assistant", text: "AI says" },
          { sender: "human", text: "Fallback text field" },
        ],
      },
    ]);
    expect(convs[0].turns.map((t) => t.text)).toEqual(["Our suits start at X", "Fallback text field"]);
  });
});

describe("parseGeneric", () => {
  it("finds user messages in an unknown structure", () => {
    const convs = parseGeneric({
      conversations: [
        { title: "Factory issue", responses: [{ sender: "USER", message: "Sleeves came out short" }, { sender: "ASSISTANT", message: "x" }] },
      ],
    });
    expect(convs[0].turns[0].text).toBe("Sleeves came out short");
  });
});

describe("filters and batches", () => {
  it("detects work-related conversations", () => {
    expect(isWorkRelated({ source: "claude", title: "Holiday plans", date: null, turns: [{ text: "beach", date: null }] })).toBe(false);
    expect(isWorkRelated({ source: "claude", title: "x", date: null, turns: [{ text: "trouser inseam for order 41", date: null }] })).toBe(true);
  });
  it("splits long conversations", () => {
    const turns = Array.from({ length: 30 }, (_, i) => ({ text: "a".repeat(1000) + i, date: null }));
    const batches = toBatches({ source: "claude", title: "t", date: null, turns }, 5000);
    expect(batches.length).toBeGreaterThan(5);
    expect(batches.every((b) => b.length <= 5100)).toBe(true);
  });
});
