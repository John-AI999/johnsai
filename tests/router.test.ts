import { describe, expect, it } from "vitest";
import { route } from "../src/lib/ai/router";

describe("route", () => {
  it("respects a manual pick", () => {
    expect(route("gpt", "what's the latest news", false).primary).toBe("gpt");
  });
  it("sends current events to Grok", () => {
    expect(route("auto", "latest news on cotton prices", false).primary).toBe("grok");
  });
  it("sends tailoring and files to Claude", () => {
    expect(route("auto", "is a 2 inch drop right for this jacket?", false).primary).toBe("claude");
    expect(route("auto", "hi", true).primary).toBe("claude");
  });
  it("sends small talk to Grok and always lists two fallbacks", () => {
    const d = route("auto", "thanks!", false);
    expect(d.primary).toBe("grok");
    expect(d.fallbacks).toHaveLength(2);
  });
});
