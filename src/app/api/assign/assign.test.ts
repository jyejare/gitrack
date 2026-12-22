import { beforeEach, describe, expect, it, vi } from "vitest";

const cookieStore = new Map<string, { name: string; value: string }>();

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => cookieStore.get(name),
    set: (name: string, value: string) => {
      cookieStore.set(name, { name, value });
    },
    delete: (name: string) => {
      cookieStore.delete(name);
    },
  })),
}));

vi.mock("@/lib/assignment-store", () => ({
  getRules: vi.fn(),
  PR_SIZES: ["XS", "S", "M", "L", "XL", "XXL"],
}));

import { NextRequest } from "next/server";
import { POST } from "@/app/api/assign/route";
import { getRules } from "@/lib/assignment-store";
import { createSession } from "@/lib/auth";
import type { GitHubUser } from "@/lib/auth";

const getRulesMock = vi.mocked(getRules);
const user: GitHubUser = { login: "octocat", name: null, email: null, avatar_url: "https://a.png" };

function makeRequest(body: unknown) {
  return new NextRequest("http://localhost/api/assign", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

beforeEach(async () => {
  cookieStore.clear();
  vi.clearAllMocks();
  getRulesMock.mockResolvedValue([]);
});

describe("POST /api/assign", () => {
  it("returns 401 when not authenticated", async () => {
    const res = await POST(makeRequest({ owner: "o", repo: "r", pulls: [] }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Authentication required" });
  });

  it("returns 400 when owner, repo, or pulls are missing", async () => {
    await createSession(user, "tok");
    expect((await POST(makeRequest({ repo: "r", pulls: [] }))).status).toBe(400);
    expect((await POST(makeRequest({ owner: "o", pulls: [] }))).status).toBe(400);
    expect((await POST(makeRequest({ owner: "o", repo: "r" }))).status).toBe(400);
    expect((await POST(makeRequest({ owner: "  ", repo: "r", pulls: [] }))).status).toBe(400);
  });

  it("returns empty assignments when no rules exist", async () => {
    await createSession(user, "tok");
    const res = await POST(makeRequest({ owner: "o", repo: "r", pulls: [{ number: 1, title: "x", author: "a", additions: 10, deletions: 0 }] }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ assignments: {} });
  });

  describe("size label boundaries", () => {
    const rule = { id: "1", name: "all", enabled: true, sizes: [], keywords: [], reviewers: ["reviewer1"] };

    function pullWith(total: number) {
      return { number: total, title: "t", author: "someone", additions: total, deletions: 0 };
    }

    it.each([
      [100, 1], // XS boundary (<=100)
      [101, 1],
      [500, 1], // S boundary
      [501, 1],
      [1000, 1], // M boundary
      [1001, 1],
      [5000, 1], // L boundary
      [5001, 1],
      [10000, 1], // XL boundary
      [10001, 1], // XXL
    ])("assigns for a PR with %d changed lines", async (total, expectedCount) => {
      await createSession(user, "tok");
      getRulesMock.mockResolvedValue([rule]);
      const res = await POST(makeRequest({ owner: "o", repo: "r", pulls: [pullWith(total)] }));
      const json = (await res.json()) as { assignments: Record<number, string[]> };
      expect(json.assignments[total]).toHaveLength(expectedCount);
    });

    it("matches rules scoped to the PR's size", async () => {
      await createSession(user, "tok");
      getRulesMock.mockResolvedValue([
        { ...rule, id: "xs", sizes: ["XS"], reviewers: ["xs-reviewer"] },
        { ...rule, id: "xl", sizes: ["XL"], reviewers: ["xl-reviewer"] },
      ]);
      const res = await POST(
        makeRequest({ owner: "o", repo: "r", pulls: [{ number: 7, title: "t", author: "a", additions: 6000, deletions: 0 }] }),
      );
      const json = (await res.json()) as { assignments: Record<number, string[]> };
      expect(json.assignments[7]).toEqual(["xl-reviewer"]);
    });
  });

  it("matches keywords case-insensitively", async () => {
    await createSession(user, "tok");
    getRulesMock.mockResolvedValue([
      { id: "1", name: "kw", enabled: true, sizes: [], keywords: ["MIGRATION"], reviewers: ["db-person"] },
    ]);
    const res = await POST(
      makeRequest({ owner: "o", repo: "r", pulls: [{ number: 1, title: "Add db migration script", author: "a", additions: 10, deletions: 0 }] }),
    );
    const json = (await res.json()) as { assignments: Record<number, string[]> };
    expect(json.assignments[1]).toEqual(["db-person"]);
  });

  it("skips disabled rules", async () => {
    await createSession(user, "tok");
    getRulesMock.mockResolvedValue([
      { id: "1", name: "off", enabled: false, sizes: [], keywords: [], reviewers: ["r1"] },
    ]);
    const res = await POST(
      makeRequest({ owner: "o", repo: "r", pulls: [{ number: 1, title: "t", author: "a", additions: 10, deletions: 0 }] }),
    );
    expect(await res.json()).toEqual({ assignments: {} });
  });

  it("excludes the PR author from reviewers", async () => {
    await createSession(user, "tok");
    getRulesMock.mockResolvedValue([
      { id: "1", name: "n", enabled: true, sizes: [], keywords: [], reviewers: ["author", "other"] },
    ]);
    const res = await POST(
      makeRequest({ owner: "o", repo: "r", pulls: [{ number: 1, title: "t", author: "author", additions: 10, deletions: 0 }] }),
    );
    const json = (await res.json()) as { assignments: Record<number, string[]> };
    expect(json.assignments[1]).toEqual(["other"]);
  });

  it("unions reviewers across matching rules without duplicates", async () => {
    await createSession(user, "tok");
    getRulesMock.mockResolvedValue([
      { id: "1", name: "a", enabled: true, sizes: [], keywords: [], reviewers: ["r1", "r2"] },
      { id: "2", name: "b", enabled: true, sizes: [], keywords: [], reviewers: ["r2", "r3"] },
    ]);
    const res = await POST(
      makeRequest({ owner: "o", repo: "r", pulls: [{ number: 1, title: "t", author: "x", additions: 10, deletions: 0 }] }),
    );
    const json = (await res.json()) as { assignments: Record<number, string[]> };
    expect(json.assignments[1]).toEqual(["r1", "r2", "r3"]);
  });

  it("omits PRs with no matched reviewers", async () => {
    await createSession(user, "tok");
    getRulesMock.mockResolvedValue([
      { id: "1", name: "kw-only", enabled: true, sizes: [], keywords: ["nomatch"], reviewers: ["r1"] },
    ]);
    const res = await POST(
      makeRequest({ owner: "o", repo: "r", pulls: [{ number: 1, title: "unrelated", author: "a", additions: 10, deletions: 0 }] }),
    );
    expect(await res.json()).toEqual({ assignments: {} });
  });
});
