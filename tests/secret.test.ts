import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
process.env.ENCRYPTION_KEY = "test-key-test-key-test-key-1234";
const { encrypt, decrypt } = await import("../src/lib/secret");

describe("token encryption", () => {
  it("round-trips and does not store plain text", () => {
    const blob = encrypt('{"refresh_token":"abc"}');
    expect(blob).not.toContain("abc");
    expect(decrypt(blob)).toBe('{"refresh_token":"abc"}');
  });
  it("rejects tampered data", () => {
    const blob = encrypt("hello");
    const [iv, tag, enc] = blob.split(".");
    expect(() => decrypt([iv, tag, enc.slice(0, -2) + "AA"].join("."))).toThrow();
  });
});
