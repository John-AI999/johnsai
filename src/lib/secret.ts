import "server-only";
import crypto from "node:crypto";

/** AES-256-GCM with a key derived from ENCRYPTION_KEY. Used for OAuth tokens at rest. */
function key(): Buffer {
  const k = process.env.ENCRYPTION_KEY;
  if (!k || k.length < 16) throw new Error("Set ENCRYPTION_KEY in .env.local (openssl rand -hex 32)");
  return crypto.createHash("sha256").update(k).digest();
}

export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64url")).join(".");
}

export function decrypt(blob: string): string {
  const [iv, tag, enc] = blob.split(".").map((p) => Buffer.from(p, "base64url"));
  const d = crypto.createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}
