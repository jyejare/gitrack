import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const realCwd = process.cwd();
let tempDir: string;

// The store modules compute their file paths from process.cwd() at module
// load time, so the mock must be in place before the first import and the
// same temp dir must be reused for every test in this file.
beforeAll(async () => {
  tempDir = await mkdtemp(path.join(tmpdir(), "gitrack-test-"));
  vi.spyOn(process, "cwd").mockReturnValue(tempDir);
});

afterAll(async () => {
  vi.restoreAllMocks();
  await rm(tempDir, { recursive: true, force: true });
  process.chdir(realCwd);
});

beforeEach(async () => {
  // Reset store contents between tests without changing the directory.
  await rm(path.join(tempDir, ".data"), { recursive: true, force: true });
});

describe("assignment-store", () => {
  it("returns [] when no rules are saved", async () => {
    const { getRules } = await import("@/lib/assignment-store");
    expect(await getRules("user", "owner", "repo")).toEqual([]);
  });

  it("round-trips rules per user and repo", async () => {
    const { getRules, saveRules } = await import("@/lib/assignment-store");
    const rules = [
      { id: "r1", name: "big-prs", enabled: true, sizes: ["L", "XL"] as ("L" | "XL")[], keywords: ["feat"], reviewers: ["alice"] },
    ];
    await saveRules("user1", "owner", "repo", rules);
    expect(await getRules("user1", "owner", "repo")).toEqual(rules);
    // isolated per user
    expect(await getRules("user2", "owner", "repo")).toEqual([]);
    // isolated per repo
    expect(await getRules("user1", "owner", "other")).toEqual([]);
  });

  it("encrypts rules at rest", async () => {
    const { saveRules } = await import("@/lib/assignment-store");
    await saveRules("user1", "owner", "repo", [
      { id: "r1", name: "secret-rule-name", enabled: true, sizes: [], keywords: [], reviewers: ["bob"] },
    ]);
    const raw = await readFile(path.join(tempDir, ".data", "assignment-rules.json"), "utf-8");
    expect(raw).not.toContain("secret-rule-name");
    expect(raw).not.toContain("bob");
  });

  it("deleteRules returns false for a missing key and true after saving", async () => {
    const { deleteRules, getRules, saveRules } = await import("@/lib/assignment-store");
    expect(await deleteRules("user", "owner", "repo")).toBe(false);
    await saveRules("user", "owner", "repo", []);
    expect(await deleteRules("user", "owner", "repo")).toBe(true);
    expect(await getRules("user", "owner", "repo")).toEqual([]);
  });

  it("returns [] when the stored entry cannot be decrypted", async () => {
    const { getRules, saveRules } = await import("@/lib/assignment-store");
    await saveRules("user", "owner", "repo", []);
    // Corrupt the store file with undecryptable content
    const storePath = path.join(tempDir, ".data", "assignment-rules.json");
    const store = JSON.parse(await readFile(storePath, "utf-8")) as Record<string, string>;
    store["user:owner/repo"] = "not-valid-ciphertext";
    await writeFile(storePath, JSON.stringify(store), "utf-8");
    expect(await getRules("user", "owner", "repo")).toEqual([]);
  });
});

describe("rules-store", () => {
  it("starts empty and round-trips rules", async () => {
    const { listRules, saveRule } = await import("@/lib/rules-store");
    expect(await listRules("owner", "repo")).toEqual([]);
    const saved = await saveRule("owner", "repo", "rule-one", "always test");
    expect(saved).toMatchObject({ name: "rule-one", prompt: "always test" });
    expect(await listRules("owner", "repo")).toHaveLength(1);
  });

  it("updates an existing rule by name, preserving createdAt", async () => {
    const { listRules, saveRule } = await import("@/lib/rules-store");
    const first = await saveRule("owner", "repo", "rule", "v1");
    await new Promise((r) => setTimeout(r, 5));
    const second = await saveRule("owner", "repo", "rule", "v2");
    const all = await listRules("owner", "repo");
    expect(all).toHaveLength(1);
    expect(all[0].prompt).toBe("v2");
    expect(all[0].createdAt).toBe(first.createdAt);
    expect(second.updatedAt >= first.updatedAt).toBe(true);
  });

  it("deleteRule returns false for missing rules and true otherwise", async () => {
    const { deleteRule, saveRule } = await import("@/lib/rules-store");
    expect(await deleteRule("owner", "repo", "nope")).toBe(false);
    await saveRule("owner", "repo", "rule", "p");
    expect(await deleteRule("owner", "repo", "rule")).toBe(true);
    expect(await deleteRule("owner", "repo", "rule")).toBe(false);
  });

  it("keeps rules isolated per repo", async () => {
    const { listRules, saveRule } = await import("@/lib/rules-store");
    await saveRule("owner", "repo-a", "rule", "p");
    await saveRule("owner", "repo-b", "other", "p2");
    const a = await listRules("owner", "repo-a");
    const b = await listRules("owner", "repo-b");
    expect(a.map((r) => r.name)).toEqual(["rule"]);
    expect(b.map((r) => r.name)).toEqual(["other"]);
  });
});
