import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runWithContext } from "@/lib/request-context";
import {
  getLatestCommentDate,
  getPullDetail,
  getPullDiff,
  githubFetch,
  listCheckRunsForRef,
  listCommitStatuses,
  listPullRequests,
  listPullReviews,
  searchPullsGlobally,
} from "@/lib/github";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function jsonResponse(json: unknown, headers: Record<string, string> = {}) {
  return {
    ok: true,
    status: 200,
    json: async () => json,
    text: async () => JSON.stringify(json),
    headers: new Headers(headers),
  };
}

const CTX = { githubToken: "gh-token", llmConfig: { provider: "anthropic" as const, model: "m" } };

describe("githubFetch", () => {
  it("sends the auth token and GitHub API version headers", async () => {
    fetchMock.mockResolvedValue(jsonResponse([]));
    await runWithContext(CTX, () => githubFetch("/repos/o/r/pulls"));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.github.com/repos/o/r/pulls");
    expect(init.headers.Authorization).toBe("Bearer gh-token");
    expect(init.headers["X-GitHub-Api-Version"]).toBe("2022-11-28");
    expect(init.headers.Accept).toBe("application/vnd.github+json");
    expect(init.cache).toBe("no-store");
  });

  it("throws with the path, status, and truncated body on failure", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 404, text: async () => "Not Found".repeat(200) });
    await expect(
      runWithContext(CTX, () => githubFetch("/repos/o/r/missing")),
    ).rejects.toThrow(/Failed to fetch GitHub \/repos\/o\/r\/missing \(404\)/);
  });

  it("throws outside a request context", async () => {
    await expect(githubFetch("/repos/o/r/pulls")).rejects.toThrow(
      "Failed to access request context — not inside a request handler",
    );
  });
});

describe("listPullRequests", () => {
  it("builds the query string and returns pulls with the link header", async () => {
    fetchMock.mockResolvedValue(jsonResponse([{ number: 1 }], { link: '<https://x?page=2>; rel="next"' }));
    const result = await runWithContext(CTX, () =>
      listPullRequests("o", "r", { state: "open", page: 2, perPage: 30 }),
    );
    expect(result.pulls).toEqual([{ number: 1 }]);
    expect(result.link).toBe('<https://x?page=2>; rel="next"');
    const url = fetchMock.mock.calls[0][0] as string;
    expect(url).toContain("state=open");
    expect(url).toContain("page=2");
    expect(url).toContain("per_page=30");
    expect(url).toContain("sort=updated");
  });
});

describe("searchPullsGlobally", () => {
  it("encodes the query and filters to PRs", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        items: [
          { number: 1, pull_request: {} },
          { number: 2 }, // an issue, filtered out
        ],
        incomplete_results: true,
      }),
    );
    const result = await runWithContext(CTX, () => searchPullsGlobally("review-requested:alice", 2, 5));
    expect(result.items.map((i) => i.number)).toEqual([1]);
    expect(result.incompleteResults).toBe(true);
    const url = fetchMock.mock.calls[0][0] as string;
    expect(url).toContain("q=review-requested%3Aalice");
    expect(url).toContain("page=2");
    expect(url).toContain("per_page=5");
  });
});

describe("getPullDetail / getPullDiff / listPullReviews", () => {
  it("fetches the pull detail", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ number: 42, title: "T" }));
    const detail = await runWithContext(CTX, () => getPullDetail("o", "r", 42));
    expect(detail.number).toBe(42);
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.github.com/repos/o/r/pulls/42");
  });

  it("fetches the diff with the diff media type", async () => {
    fetchMock.mockResolvedValue({ ok: true, text: async () => "+diff", json: async () => ({}) });
    const diff = await runWithContext(CTX, () => getPullDiff("o", "r", 42));
    expect(diff).toBe("+diff");
    expect(fetchMock.mock.calls[0][1].headers.Accept).toBe("application/vnd.github.diff");
  });

  it("lists reviews", async () => {
    fetchMock.mockResolvedValue(jsonResponse([{ state: "APPROVED" }]));
    const reviews = await runWithContext(CTX, () => listPullReviews("o", "r", 42));
    expect(reviews).toEqual([{ state: "APPROVED" }]);
  });
});

describe("listCheckRunsForRef", () => {
  it("returns the check_runs array", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ check_runs: [{ name: "build" }] }));
    const runs = await runWithContext(CTX, () => listCheckRunsForRef("o", "r", "sha"));
    expect(runs).toEqual([{ name: "build" }]);
  });

  it("returns [] when check_runs is missing", async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));
    const runs = await runWithContext(CTX, () => listCheckRunsForRef("o", "r", "sha"));
    expect(runs).toEqual([]);
  });
});

describe("listCommitStatuses", () => {
  it("maps commit states to check-run shapes and dedupes by context", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        statuses: [
          { state: "success", context: "jenkins" },
          { state: "failure", context: "jenkins" }, // older duplicate
          { state: "pending", context: "gitbook" },
          { state: "error", context: "travis" },
        ],
      }),
    );
    const statuses = await runWithContext(CTX, () => listCommitStatuses("o", "r", "sha"));
    expect(statuses).toEqual([
      { name: "jenkins", status: "completed", conclusion: "success" },
      { name: "gitbook", status: "in_progress", conclusion: null },
      { name: "travis", status: "completed", conclusion: "failure" },
    ]);
  });
});

describe("getLatestCommentDate", () => {
  it("returns the max of issue and review comment dates", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse([{ created_at: "2024-01-02T00:00:00Z" }]))
      .mockResolvedValueOnce(jsonResponse([{ created_at: "2024-01-05T00:00:00Z" }]));
    const date = await runWithContext(CTX, () => getLatestCommentDate("o", "r", 42));
    expect(date).toBe("2024-01-05T00:00:00.000Z");
  });

  it("returns null when there are no comments", async () => {
    fetchMock.mockResolvedValue(jsonResponse([]));
    const date = await runWithContext(CTX, () => getLatestCommentDate("o", "r", 42));
    expect(date).toBeNull();
  });
});

describe("listCollaborators", () => {
  it("paginates until a short batch is returned", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(Array.from({ length: 100 }, (_, i) => ({ login: `u${i}` }))))
      .mockResolvedValueOnce(jsonResponse([{ login: "last" }]));
    const { listCollaborators } = await import("@/lib/github");
    const collaborators = await runWithContext(CTX, () => listCollaborators("o", "r"));
    expect(collaborators).toHaveLength(101);
    expect(collaborators[100].login).toBe("last");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("submitPrReview", () => {
  it("merges orphaned comments into the body and posts inline comments", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ id: 7, html_url: "https://pr/7" }));
    const { submitPrReview } = await import("@/lib/github");
    const result = await runWithContext(CTX, () =>
      submitPrReview("o", "r", 42, {
        event: "REQUEST_CHANGES",
        body: "summary",
        comments: [
          { path: "a.ts", body: "inline", line: 10, start_line: 8 },
          { path: "b.ts", body: "orphan" },
        ],
      }),
    );
    expect(result).toEqual({ id: 7, html_url: "https://pr/7" });
    const [, init] = fetchMock.mock.calls[0];
    const payload = JSON.parse(init.body);
    expect(payload.event).toBe("REQUEST_CHANGES");
    expect(payload.body).toContain("summary");
    expect(payload.body).toContain("orphan");
    expect(payload.comments).toEqual([
      { path: "a.ts", body: "inline", line: 10, side: "RIGHT", start_line: 8, start_side: "RIGHT" },
    ]);
  });

  it("omits the comments array when there are no inline comments", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ id: 8 }));
    const { submitPrReview } = await import("@/lib/github");
    await runWithContext(CTX, () =>
      submitPrReview("o", "r", 42, { event: "COMMENT", body: "b", comments: [{ path: "x", body: "y" }] }),
    );
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(payload.comments).toBeUndefined();
    expect(payload.body).toContain("y");
  });
});

describe("requestReviewers", () => {
  it("posts the reviewer logins", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ requested_reviewers: [{ login: "alice" }] }));
    const { requestReviewers } = await import("@/lib/github");
    const result = await runWithContext(CTX, () => requestReviewers("o", "r", 42, ["alice"]));
    expect(result).toEqual({ requested_reviewers: [{ login: "alice" }] });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.github.com/repos/o/r/pulls/42/requested_reviewers");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ reviewers: ["alice"] });
  });
});
