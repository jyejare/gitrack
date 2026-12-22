import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

vi.mock("@/lib/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/github")>()),
  listPullRequests: vi.fn(),
  getPullDetail: vi.fn(),
  getPullDiff: vi.fn(),
  listPullReviews: vi.fn(),
  getLatestCommentDate: vi.fn(),
  listCheckRunsForRef: vi.fn(),
  listCommitStatuses: vi.fn(),
}));

import { NextRequest } from "next/server";
import { GET } from "@/app/api/prs/route";
import { createSession } from "@/lib/auth";
import type { GitHubUser } from "@/lib/auth";
import {
  getLatestCommentDate,
  getPullDetail,
  listCheckRunsForRef,
  listCommitStatuses,
  listPullRequests,
  listPullReviews,
} from "@/lib/github";
import { enrichPull } from "@/lib/pr-enrichment";

const listPullRequestsMock = vi.mocked(listPullRequests);
const detailMock = vi.mocked(getPullDetail);
const reviewsMock = vi.mocked(listPullReviews);
const latestCommentMock = vi.mocked(getLatestCommentDate);
const checkRunsMock = vi.mocked(listCheckRunsForRef);
const statusesMock = vi.mocked(listCommitStatuses);
const user: GitHubUser = { login: "octocat", name: null, email: null, avatar_url: "https://a.png" };

function makeRequest(query = "") {
  return new NextRequest(`http://localhost/api/prs${query}`);
}

function pullItem(number: number, title = `PR ${number}`, login = "octocat", ref = "branch") {
  return {
    number,
    title,
    state: "open",
    draft: false,
    user: { login },
    head: { sha: `sha${number}`, ref, repo: null },
    base: { ref: "main" },
    updated_at: "2024-01-01T00:00:00Z",
  };
}

beforeEach(async () => {
  cookieStore.clear();
  vi.clearAllMocks();
  await createSession(user, "tok");
  // Default: enrichment succeeds with a minimal shape
  detailMock.mockResolvedValue({
    number: 1,
    title: "PR 1",
    state: "open",
    draft: false,
    mergeable: true,
    mergeable_state: "clean",
    user: { login: "octocat" },
    head: { sha: "sha1", ref: "branch" },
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

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/prs", () => {
  it("returns 401 when not authenticated", async () => {
    cookieStore.clear();
    const res = await GET(makeRequest("?owner=o&repo=r"));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Authentication required" });
  });

  it("returns 400 when owner or repo is missing", async () => {
    expect((await GET(makeRequest("?repo=r"))).status).toBe(400);
    expect((await GET(makeRequest("?owner=o"))).status).toBe(400);
    expect((await GET(makeRequest("?owner=  &repo=r"))).status).toBe(400);
  });

  it("lists and enriches PRs with pagination metadata", async () => {
    listPullRequestsMock.mockResolvedValue({
      pulls: [pullItem(1), pullItem(2)],
      link: '<https://api.github.com/repos/o/r/pulls?page=2>; rel="next", <https://api.github.com/repos/o/r/pulls?page=5>; rel="last"',
    });
    const res = await GET(makeRequest("?owner=o&repo=r&page=1&perPage=10"));
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      pulls: ReturnType<typeof enrichPull>[];
      pagination: { page: number; perPage: number; nextPage: number | null; lastPage: number | null; hasMore: boolean };
    };
    expect(json.pulls).toHaveLength(2);
    expect(json.pagination).toEqual({ page: 1, perPage: 10, nextPage: 2, lastPage: 5, hasMore: true });
    expect(listPullRequestsMock).toHaveBeenCalledWith("o", "r", { state: "open", page: 1, perPage: 10 });
  });

  it("clamps perPage between 1 and 30 and defaults the page to 1", async () => {
    listPullRequestsMock.mockResolvedValue({ pulls: [], link: "" });
    await GET(makeRequest("?owner=o&repo=r&perPage=100"));
    expect(listPullRequestsMock).toHaveBeenLastCalledWith("o", "r", { state: "open", page: 1, perPage: 30 });

    await GET(makeRequest("?owner=o&repo=r&perPage=0"));
    // Number('0') || 10 -> 10; invalid values fall back to the default
    expect(listPullRequestsMock).toHaveBeenLastCalledWith("o", "r", { state: "open", page: 1, perPage: 10 });

    await GET(makeRequest("?owner=o&repo=r&page=-5"));
    expect(listPullRequestsMock).toHaveBeenLastCalledWith("o", "r", { state: "open", page: 1, perPage: 10 });
  });

  it("accepts closed and all states, defaulting to open", async () => {
    listPullRequestsMock.mockResolvedValue({ pulls: [], link: "" });
    await GET(makeRequest("?owner=o&repo=r&state=closed"));
    expect(listPullRequestsMock).toHaveBeenLastCalledWith("o", "r", { state: "closed", page: 1, perPage: 10 });
    await GET(makeRequest("?owner=o&repo=r&state=all"));
    expect(listPullRequestsMock).toHaveBeenLastCalledWith("o", "r", { state: "all", page: 1, perPage: 10 });
    await GET(makeRequest("?owner=o&repo=r&state=bogus"));
    expect(listPullRequestsMock).toHaveBeenLastCalledWith("o", "r", { state: "open", page: 1, perPage: 10 });
  });

  it("short-circuits numeric search to a single enriched PR", async () => {
    const res = await GET(makeRequest("?owner=o&repo=r&search=42"));
    expect(res.status).toBe(200);
    const json = (await res.json()) as { pulls: unknown[]; pagination: { page: number; perPage: number } };
    expect(json.pulls).toHaveLength(1);
    expect(json.pagination).toEqual({ page: 1, perPage: 1, nextPage: null, lastPage: 1, hasMore: false });
    expect(listPullRequestsMock).not.toHaveBeenCalled();
  });

  it("returns an empty list for numeric search when the PR cannot be enriched", async () => {
    detailMock.mockRejectedValue(new Error("not found"));
    const res = await GET(makeRequest("?owner=o&repo=r&search=999"));
    const json = (await res.json()) as { pulls: unknown[] };
    expect(json.pulls).toEqual([]);
  });

  it("searches titles across pages and enriches matches", async () => {
    listPullRequestsMock.mockResolvedValueOnce({
      pulls: [pullItem(1, "Fix login bug"), pullItem(2, "Add feature X")],
      link: "",
    });
    const res = await GET(makeRequest("?owner=o&repo=r&search=login"));
    expect(res.status).toBe(200);
    const json = (await res.json()) as { pulls: { number: number }[] };
    expect(json.pulls.map((p) => p.number)).toEqual([1]);
    expect(listPullRequestsMock).toHaveBeenCalledWith("o", "r", { state: "open", page: 1, perPage: 30 });
  });

  it("matches search against author login and head ref too", async () => {
    listPullRequestsMock.mockResolvedValueOnce({
      pulls: [pullItem(1, "Some title", "alice", "feature/login")],
      link: "",
    });
    const res = await GET(makeRequest("?owner=o&repo=r&search=alice"));
    const json = (await res.json()) as { pulls: { number: number }[] };
    expect(json.pulls.map((p) => p.number)).toEqual([1]);
  });

  it("returns 500 with an error message when the GitHub call fails", async () => {
    listPullRequestsMock.mockRejectedValue(new Error("GitHub is down"));
    const res = await GET(makeRequest("?owner=o&repo=r"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "GitHub is down" });
  });
});
