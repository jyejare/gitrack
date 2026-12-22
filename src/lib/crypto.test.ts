import { describe, expect, it } from "vitest";
import { decrypt, encrypt } from "@/lib/crypto";

describe("crypto", () => {
  it("round-trips plaintext with the same secret", () => {
    const secret = "test-secret";
    const plaintext = "hello, giTrack!";
    const encrypted = encrypt(plaintext, secret);
    expect(encrypted).not.toBe(plaintext);
    expect(decrypt(encrypted, secret)).toBe(plaintext);
  });

  it("round-trips unicode payloads", () => {
    const plaintext = "token-🔐-日本語-éè";
    expect(decrypt(encrypt(plaintext, "s"), "s")).toBe(plaintext);
  });

  it("throws when decrypting with the wrong secret", () => {
    const encrypted = encrypt("payload", "secret-one");
    expect(() => decrypt(encrypted, "secret-two")).toThrow();
  });

  it("throws when the ciphertext is tampered with", () => {
    const encrypted = encrypt("payload", "secret");
    const buf = Buffer.from(encrypted, "base64");
    buf[buf.length - 1] ^= 0xff;
    expect(() => decrypt(buf.toString("base64"), "secret")).toThrow();
  });

  it("throws for malformed input", () => {
    expect(() => decrypt("not-base64-encrypted-data", "secret")).toThrow();
  });

  it("produces different ciphertexts for the same plaintext (random IV)", () => {
    const a = encrypt("same", "secret");
    const b = encrypt("same", "secret");
    expect(a).not.toBe(b);
    expect(decrypt(a, "secret")).toBe("same");
    expect(decrypt(b, "secret")).toBe("same");
  });
});
