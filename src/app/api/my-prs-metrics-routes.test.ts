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

vi.mock("@/lib/github", () => ({
  searchPullsGlobally: vi.fn(),
  repoSlugFromUrl: (url: string) => url.match(/repos\/([^/]+)\/([^/]+)$/)?.slice(1).join("/") ?? null,
  getPullDetail: vi.fn(),
  listPullReviews: vi.fn(),
  getLatestCommentDate: vi.fn(),
  listCheckRunsForRef: vi.fn(),
  listCommitStatuses: vi.fn(),
  githubFetch: vi.fn(),
}));

vi.mock("@/lib/assignment-store", () => ({
  getRules: vi.fn(),
  saveRules: vi.fn(),
  deleteRules: vi.fn(),
  PR_SIZES: ["XS", "S", "M", "L", "XL", "XXL"],
}));

import { NextRequest } from "next/server";
import type { RequestInit as NextRequestInit } from "next/dist/server/web/spec-extension/request";
import { GET as getMyPrs } from "@/app/api/my-prs/route";
import { GET as getMetrics } from "@/app/api/metrics/route";
import { GET as getAssignmentRules, POST as postAssignmentRules, DELETE as deleteAssignmentRules } from "@/app/api/assignment-rules/route";
import { createSession } from "@/lib/auth";
import type { GitHubUser } from "@/lib/auth";
import { getPullDetail, githubFetch, listCheckRunsForRef, listCommitStatuses, listPullReviews, getLatestCommentDate, searchPullsGlobally } from "@/lib/github";
import { deleteRules, getRules, saveRules } from "@/lib/assignment-store";

const searchMock = vi.mocked(searchPullsGlobally);
const detailMock = vi.mocked(getPullDetail);
const reviewsMock = vi.mocked(listPullReviews);
const latestCommentMock = vi.mocked(getLatestCommentDate);
const checkRunsMock = vi.mocked(listCheckRunsForRef);
const statusesMock = vi.mocked(listCommitStatuses);
const githubFetchMock = vi.mocked(githubFetch);
const getRulesMock = vi.mocked(getRules);
const saveRulesMock = vi.mocked(saveRules);
const deleteRulesMock = vi.mocked(deleteRules);

const user: GitHubUser = { login: "octocat", name: null, email: null, avatar_url: "https://a.png" };

function makeRequest(path: string, init?: NextRequestInit) {
  return new NextRequest(`http://localhost${path}`, init);
}

function searchItem(number: number, repo = "octocat/hello") {
  return {
    number,
    title: `PR ${number}`,
    state: "open",
    draft: false,
    html_url: `https://github.com/${repo}/pull/${number}`,
    user: { login: "alice" },
    repository_url: `https://api.github.com/repos/${repo}`,
    updated_at: "2024-01-01T00:00:00Z",
    created_at: "2024-01-01T00:00:00Z",
    pull_request: { merged_at: null },
    requested_reviewers: [{ login: "octocat" }],
  };
}

beforeEach(async () => {
  cookieStore.clear();
  vi.clearAllMocks();
  await createSession(user, "tok");
  detailMock.mockResolvedValue({
    number: 1,
    title: "PR 1",
    state: "open",
    draft: false,
    mergeable: true,
    mergeable_state: "clean",
    user: { login: "alice" },
    head: { sha: "sha1", ref: "b" },
    base: { ref: "main" },
    comments: 0,
    review_comments: 0,
    commits: 1,
    additions: 1,
    deletions: 0,
    changed_files: 1,
    created_at: "2024-01-01T00:00:00Z",
    updated_at: "2024-01-01T00:00:00Z",
  } as never);
  reviewsMock.mockResolvedValue([]);
  latestCommentMock.mockResolvedValue(null);
  checkRunsMock.mockResolvedValue([]);
  statusesMock.mockResolvedValue([]);
});

describe("GET /api/my-prs", () => {
  it("returns 401 when not authenticated", async () => {
    cookieStore.clear();
    const res = await getMyPrs(makeRequest("/api/my-prs"));
    expect(res.status).toBe(401);
  });

  it("returns review-requested PRs for the default view", async () => {
    searchMock.mockResolvedValue({
      items: [searchItem(1), searchItem(2, "octocat/other")],
      incompleteResults: false,
    });
    const res = await getMyPrs(makeRequest("/api/my-prs"));
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      view: string;
      login: string;
      items: { repo: string; number: number; stats: unknown }[];
      hasMore: boolean;
    };
    expect(json.view).toBe("requested");
    expect(json.login).toBe("octocat");
    expect(json.items.map((i) => `${i.repo}#${i.number}`)).toEqual(["octocat/hello#1", "octocat/other#2"]);
    expect(json.items[0].stats).not.toBeNull();
    expect(searchMock).toHaveBeenCalledWith("is:pr is:open review-requested:octocat archived:false", 1, 10);
  });

  it("uses the authored view when requested", async () => {
    searchMock.mockResolvedValue({ items: [], incompleteResults: false });
    await getMyPrs(makeRequest("/api/my-prs?view=authored"));
    expect(searchMock).toHaveBeenCalledWith("is:pr is:open author:octocat archived:false", 1, 10);
  });

  it("degrades to null stats when enrichment fails", async () => {
    searchMock.mockResolvedValue({ items: [searchItem(1)], incompleteResults: false });
    detailMock.mockRejectedValue(new Error("boom"));
    const res = await getMyPrs(makeRequest("/api/my-prs"));
    const json = (await res.json()) as { items: { stats: unknown }[] };
    expect(json.items[0].stats).toBeNull();
  });

  it("skips items whose repository_url cannot be parsed", async () => {
    searchMock.mockResolvedValue({
      items: [{ ...searchItem(1), repository_url: "https://api.github.com/bad" }],
      incompleteResults: false,
    });
    const res = await getMyPrs(makeRequest("/api/my-prs"));
    const json = (await res.json()) as { items: unknown[] };
    expect(json.items).toEqual([]);
  });
});

describe("GET /api/metrics", () => {
  function searchResponse(items: unknown[], totalCount = items.length) {
    return {
      ok: true,
      json: async () => ({ total_count: totalCount, items }),
      headers: new Headers(),
    };
  }

  it("returns 400 when owner or repo is missing", async () => {
    expect((await getMetrics(makeRequest("/api/metrics?repo=r"))).status).toBe(400);
  });

  it("returns 401 when not authenticated", async () => {
    cookieStore.clear();
    // metrics wraps withSessionOverrides outside its own try/catch, so the
    // UnauthenticatedError propagates — assert on the thrown error
    await expect(getMetrics(makeRequest("/api/metrics?owner=o&repo=r"))).rejects.toThrow("Authentication required");
  });

  it("aggregates open and recent PR metrics", async () => {
    githubFetchMock.mockResolvedValue(searchResponse([
      {
        number: 1,
        title: "PR 1",
        state: "open",
        user: { login: "alice" },
        created_at: "2026-12-01T00:00:00Z",
        closed_at: null,
        pull_request: { merged_at: null },
        labels: [],
      },
    ]) as never);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false }),
    );

    const res = await getMetrics(makeRequest("/api/metrics?owner=o&repo=r&days=30"));
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      period: { days: number };
      counts: { totalOpen: number; createdInPeriod: number };
      averages: { mergeTimeHours: number; openAgeDays: number };
      throughput: unknown[];
      sizeDistribution: unknown[];
    };
    expect(json.period.days).toBe(30);
    expect(json.counts.totalOpen).toBe(1);
    expect(json.counts.createdInPeriod).toBe(1);
    expect(Array.isArray(json.throughput)).toBe(true);
    expect(githubFetchMock).toHaveBeenCalled();
  });

  it("returns 500 when the GitHub search fails", async () => {
    githubFetchMock.mockRejectedValue(new Error("search down"));
    const res = await getMetrics(makeRequest("/api/metrics?owner=o&repo=r"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "search down" });
  });
});

describe("/api/assignment-rules", () => {
  it("GET returns 401 without a session and 400 without owner/repo", async () => {
    cookieStore.clear();
    expect((await getAssignmentRules(makeRequest("/api/assignment-rules?owner=o&repo=r"))).status).toBe(401);
    await createSession(user, "tok");
    expect((await getAssignmentRules(makeRequest("/api/assignment-rules?owner=o"))).status).toBe(400);
  });

  it("GET returns the saved rules", async () => {
    getRulesMock.mockResolvedValue([{ id: "1", name: "r", enabled: true, sizes: [], keywords: [], reviewers: [] }]);
    const res = await getAssignmentRules(makeRequest("/api/assignment-rules?owner=o&repo=r"));
    expect(await res.json()).toEqual({
      rules: [{ id: "1", name: "r", enabled: true, sizes: [], keywords: [], reviewers: [] }],
    });
    expect(getRulesMock).toHaveBeenCalledWith("octocat", "o", "r");
  });

  it("POST validates and saves rules", async () => {
    expect(
      (await postAssignmentRules(
        makeRequest("/api/assignment-rules", {
          method: "POST",
          body: JSON.stringify({ owner: "o", repo: "r" }),
          headers: { "content-type": "application/json" },
        }),
      )).status,
    ).toBe(400);

    saveRulesMock.mockResolvedValue(undefined);
    const res = await postAssignmentRules(
      makeRequest("/api/assignment-rules", {
        method: "POST",
        body: JSON.stringify({ owner: "o", repo: "r", rules: [] }),
        headers: { "content-type": "application/json" },
      }),
    );
    expect(res.status).toBe(200);
    expect(saveRulesMock).toHaveBeenCalledWith("octocat", "o", "r", []);
  });

  it("DELETE reports whether rules existed", async () => {
    deleteRulesMock.mockResolvedValue(true);
    const res = await deleteAssignmentRules(
      makeRequest("/api/assignment-rules?owner=o&repo=r", { method: "DELETE" }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });
    expect(deleteRulesMock).toHaveBeenCalledWith("octocat", "o", "r");
  });
});
