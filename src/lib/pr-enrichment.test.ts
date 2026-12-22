import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/github", () => ({
  getPullDetail: vi.fn(),
  listPullReviews: vi.fn(),
  getLatestCommentDate: vi.fn(),
  listCheckRunsForRef: vi.fn(),
  listCommitStatuses: vi.fn(),
}));

import {
  getLatestCommentDate,
  getPullDetail,
  listCheckRunsForRef,
  listCommitStatuses,
  listPullReviews,
} from "@/lib/github";
import { enrichPull } from "@/lib/pr-enrichment";

const detailMock = vi.mocked(getPullDetail);
const reviewsMock = vi.mocked(listPullReviews);
const latestCommentMock = vi.mocked(getLatestCommentDate);
const checkRunsMock = vi.mocked(listCheckRunsForRef);
const statusesMock = vi.mocked(listCommitStatuses);

function makeDetail(overrides: Record<string, unknown> = {}) {
  return {
    number: 42,
    title: "Add feature",
    state: "open",
    draft: false,
    mergeable: true,
    mergeable_state: "clean",
    user: { login: "octocat" },
    head: { sha: "abc123", ref: "feature-branch" },
    base: { ref: "main" },
    comments: 3,
    review_comments: 2,
    commits: 5,
    additions: 120,
    deletions: 30,
    changed_files: 4,
    created_at: "2024-01-01T00:00:00Z",
    updated_at: "2024-01-05T00:00:00Z",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  detailMock.mockResolvedValue(makeDetail());
  reviewsMock.mockResolvedValue([]);
  latestCommentMock.mockResolvedValue(null);
  checkRunsMock.mockResolvedValue([]);
  statusesMock.mockResolvedValue([]);
});

describe("enrichPull", () => {
  it("aggregates detail, reviews, checks, and readiness", async () => {
    reviewsMock.mockResolvedValue([
      { user: { login: "alice" }, state: "APPROVED", submitted_at: "2024-01-03T00:00:00Z" },
    ] as never);
    checkRunsMock.mockResolvedValue([
      { name: "build", status: "completed", conclusion: "success" },
    ] as never);
    statusesMock.mockResolvedValue([
      { name: "jenkins", status: "completed", conclusion: "failure" },
    ] as never);

    const result = await enrichPull("owner", "repo", 42);

    expect(result.number).toBe(42);
    expect(result.author).toBe("octocat");
    expect(result.additions).toBe(120);
    expect(result.checks).toEqual({ total: 2, failing: 1, pending: 0 });
    expect(result.readiness.breakdown.approvals).toBe(1);
    expect(result.readiness.score).toBeLessThan(100); // failing check penalty
    expect(detailMock).toHaveBeenCalledWith("owner", "repo", 42);
    expect(checkRunsMock).toHaveBeenCalledWith("owner", "repo", "abc123");
    expect(statusesMock).toHaveBeenCalledWith("owner", "repo", "abc123");
  });

  it("computes last_activity_at as the max of review and comment dates", async () => {
    reviewsMock.mockResolvedValue([
      { user: { login: "alice" }, state: "COMMENTED", submitted_at: "2024-01-02T00:00:00Z" },
      { user: { login: "bob" }, state: "COMMENTED", submitted_at: "2024-01-04T00:00:00Z" },
    ] as never);
    latestCommentMock.mockResolvedValue("2024-01-03T00:00:00Z");

    const result = await enrichPull("owner", "repo", 42);
    expect(result.last_activity_at).toBe("2024-01-04T00:00:00.000Z");
  });

  it("returns null last_activity_at when there are no reviews or comments", async () => {
    const result = await enrichPull("owner", "repo", 42);
    expect(result.last_activity_at).toBeNull();
  });

  it("tolerates check API failures by treating them as empty", async () => {
    checkRunsMock.mockRejectedValue(new Error("boom"));
    statusesMock.mockRejectedValue(new Error("boom"));
    const result = await enrichPull("owner", "repo", 42);
    expect(result.checks).toEqual({ total: 0, failing: 0, pending: 0 });
    expect(result.readiness.score).toBe(100);
  });

  it("tolerates comment API failures", async () => {
    latestCommentMock.mockRejectedValue(new Error("boom"));
    const result = await enrichPull("owner", "repo", 42);
    expect(result.last_activity_at).toBeNull();
  });

  it("falls back to an empty author when the user is missing", async () => {
    detailMock.mockResolvedValue(makeDetail({ user: null }));
    const result = await enrichPull("owner", "repo", 42);
    expect(result.author).toBe("");
  });
});
