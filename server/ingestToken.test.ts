import { describe, it, expect, vi } from "vitest";
import { signIngestToken, verifyIngestToken, INGEST_TOKEN_TTL_MS } from "./ingestToken.js";

describe("signIngestToken / verifyIngestToken", () => {
  it("round-trips a freshly signed token", () => {
    const secret = "s3cret";
    const expiresAt = Date.now() + INGEST_TOKEN_TTL_MS;
    const token = signIngestToken(secret, expiresAt);
    expect(verifyIngestToken(secret, token)).toBe(true);
  });

  it("rejects a token signed with a different secret", () => {
    const expiresAt = Date.now() + INGEST_TOKEN_TTL_MS;
    const token = signIngestToken("secret-a", expiresAt);
    expect(verifyIngestToken("secret-b", token)).toBe(false);
  });

  it("rejects a tampered expiry (mac no longer matches)", () => {
    const secret = "s3cret";
    const expiresAt = Date.now() + INGEST_TOKEN_TTL_MS;
    const token = signIngestToken(secret, expiresAt);
    const [, mac] = token.split(".");
    const tampered = `${expiresAt + 10_000}.${mac}`;
    expect(verifyIngestToken(secret, tampered)).toBe(false);
  });

  it("rejects an expired token even with a valid signature", () => {
    const secret = "s3cret";
    const expiresAt = Date.now() - 1000;
    const token = signIngestToken(secret, expiresAt);
    expect(verifyIngestToken(secret, token)).toBe(false);
  });

  it("rejects a malformed token", () => {
    expect(verifyIngestToken("s3cret", "not-a-token")).toBe(false);
    expect(verifyIngestToken("s3cret", "")).toBe(false);
    expect(verifyIngestToken("s3cret", undefined)).toBe(false);
  });

  it("fails closed when no secret is configured", () => {
    const token = signIngestToken("s3cret", Date.now() + 1000);
    expect(verifyIngestToken(undefined, token)).toBe(false);
  });

  it("rejects a mac of the wrong length without throwing", () => {
    const secret = "s3cret";
    const expiresAt = Date.now() + INGEST_TOKEN_TTL_MS;
    expect(verifyIngestToken(secret, `${expiresAt}.ab`)).toBe(false);
  });

  it("expires exactly at INGEST_TOKEN_TTL_MS out", () => {
    vi.useFakeTimers();
    try {
      const secret = "s3cret";
      const now = Date.now();
      const token = signIngestToken(secret, now + INGEST_TOKEN_TTL_MS);
      expect(verifyIngestToken(secret, token)).toBe(true);
      vi.setSystemTime(now + INGEST_TOKEN_TTL_MS + 1);
      expect(verifyIngestToken(secret, token)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
