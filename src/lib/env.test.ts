import { afterEach, describe, expect, it, vi } from "vitest";
import { requireEnv } from "@/lib/env";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("requireEnv", () => {
  it("returns the value when the variable is set", () => {
    vi.stubEnv("GITRACK_TEST_VAR", "value");
    expect(requireEnv("GITRACK_TEST_VAR")).toBe("value");
  });

  it("throws a descriptive error when the variable is missing", () => {
    vi.stubEnv("GITRACK_TEST_VAR", undefined as unknown as string);
    expect(() => requireEnv("GITRACK_TEST_VAR")).toThrow("Failed to read env var GITRACK_TEST_VAR: not set");
  });
});
