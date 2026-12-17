import { describe, expect, it } from "vitest";
import { route } from "../src/lib/ai/router";

const auto = (t: string, files = false) => route("auto", t, files).primary;

describe("route", () => {
  it("respects a manual pick", () => {
    expect(route("gpt", "what's the latest news", false).primary).toBe("gpt");
    expect(route("grok", "check order SO-1", false).primary).toBe("grok");
  });
  it("sends live public information to Grok", () => {
    expect(auto("latest news on cotton prices")).toBe("grok");
    expect(auto("what's the weather in Delhi tomorrow")).toBe("grok");
    expect(auto("gold rate today")).toBe("grok");
    expect(auto("what is trending on X about menswear")).toBe("grok");
  });
  it("keeps John's own data with Claude even with time words", () => {
    expect(auto("latest order from Shah")).toBe("claude");
    expect(auto("what meetings do I have today")).toBe("claude");
    expect(auto("current orders at the factory")).toBe("claude");
    expect(auto("any news from the factory about my orders?")).toBe("claude");
    expect(auto("what did Ravi Mehta buy last year")).toBe("claude");
  });
  it("defaults to Claude for everything else, including small talk and voice", () => {
    expect(auto("thanks!")).toBe("claude");
    expect(auto("how was my week")).toBe("claude");
    expect(auto("hi", true)).toBe("claude");
  });
  it("always lists two fallbacks, GPT first after Claude", () => {
    const d = route("auto", "thanks", false);
    expect(d.fallbacks).toEqual(["gpt", "grok"]);
  });
});
