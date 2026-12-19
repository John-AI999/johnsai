import { describe, expect, it } from "vitest";
import { chunksOf, nextChunk, speakable } from "../src/lib/voice/speech-text";
import { cleanVoiceSettings } from "../src/lib/voice/settings";

describe("speakable", () => {
  it("strips markdown but keeps the words", () => {
    const s = speakable("## Order 1042\n\n- **Chest** is *within* range\n- See [the rule](https://x.y/z)\n\n`code` here");
    expect(s).toBe("Order 1042.\nChest is within range\nSee the rule\ncode here");
  });
  it("replaces code blocks and tables with a short note", () => {
    const s = speakable("Here:\n```js\nconst a = 1\n```\n| a | b |\n|---|---|\n| 1 | 2 |\nDone.");
    expect(s).toBe("Here:\n(code shown on screen)\n(table shown on screen)\nDone.");
  });
  it("holds back an unfinished code block while streaming", () => {
    expect(speakable("Look at this.\n```py\nprint(", false)).toBe("Look at this.");
  });
});

describe("nextChunk", () => {
  it("waits for a complete sentence while streaming", () => {
    expect(nextChunk("Hello John, the order for Mr Shah is", 0, false, true)).toBeNull();
  });
  it("starts speaking at a comma after a few words", () => {
    const n = nextChunk("Yes John, the jacket for Mr Shah has enough ease, about four inches over his chest", 0, false, true)!;
    expect(n.chunk).toBe("Yes John, the jacket for Mr Shah has enough ease,");
  });
  it("releases a short first sentence quickly", () => {
    const t = "Hello John, the order for Mr Shah is ready. The trousers need";
    const n = nextChunk(t, 0, false, true)!;
    expect(n.chunk).toBe("Hello John, the order for Mr Shah is ready.");
    expect(nextChunk(t, n.end, false, false)).toBeNull();
  });
  it("flushes everything when done", () => {
    const t = "One. Two three four";
    const n = nextChunk(t, 4, true, false)!;
    expect(n.chunk).toBe("Two three four");
    expect(n.end).toBe(t.length);
  });
  it("never loses or repeats text", () => {
    const t = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} has a few words in it.`).join(" ");
    expect(chunksOf(t).join(" ")).toBe(t);
    expect(chunksOf(t).every((c) => c.length <= 900)).toBe(true);
  });
});

describe("voice settings", () => {
  it("falls back to safe defaults", () => {
    expect(cleanVoiceSettings({ voice: "nope", speed: 9, readAloud: "x", language: "jp" })).toEqual({ readAloud: "talk", voice: "ash", speed: 1.5, pauseSeconds: 0.9, language: "en", v: 2 });
  });
  it("moves the old default pause to the faster one, but keeps a pause John chose", () => {
    expect(cleanVoiceSettings({ pauseSeconds: 1.2 }).pauseSeconds).toBe(0.9);
    expect(cleanVoiceSettings({ pauseSeconds: 1.5 }).pauseSeconds).toBe(1.5);
    expect(cleanVoiceSettings({ pauseSeconds: 1.2, v: 2 }).pauseSeconds).toBe(1.2);
  });
});
