import { describe, expect, it } from "vitest";
import { computeReadiness, summarizeChecks } from "@/lib/readiness";
import type { CheckRun, ReviewItem } from "@/lib/github";

function check(name: string, status: string, conclusion: string | null): CheckRun {
  return { name, status, conclusion } as unknown as CheckRun;
}

function review(login: string, state: string, submitted_at: string): ReviewItem {
  return { user: { login }, state, submitted_at } as ReviewItem;
}

describe("summarizeChecks", () => {
  it("returns all zeros for empty input", () => {
    expect(summarizeChecks([])).toEqual({ total: 0, failing: 0, pending: 0, passing: 0 });
  });

  it("counts completed passing/failing checks", () => {
    const result = summarizeChecks([
      check("build", "completed", "success"),
      check("lint", "completed", "failure"),
    ]);
    expect(result).toEqual({ total: 2, failing: 1, pending: 0, passing: 1 });
  });

  it("treats timed_out and action_required as failing", () => {
    const result = summarizeChecks([
      check("a", "completed", "timed_out"),
      check("b", "completed", "action_required"),
    ]);
    expect(result.failing).toBe(2);
    expect(result.passing).toBe(0);
  });

  it("excludes skipped, neutral, and cancelled conclusions from totals", () => {
    const result = summarizeChecks([
      check("a", "completed", "skipped"),
      check("b", "completed", "neutral"),
      check("c", "completed", "cancelled"),
      check("d", "completed", "success"),
    ]);
    expect(result.total).toBe(1);
    expect(result.passing).toBe(1);
  });

  it("counts in-progress checks as pending", () => {
    const result = summarizeChecks([
      check("a", "in_progress", null),
      check("b", "queued", null),
    ]);
    expect(result).toEqual({ total: 2, failing: 0, pending: 2, passing: 0 });
  });

  it("deduplicates by name keeping the first (newest) entry", () => {
    const result = summarizeChecks([
      check("build", "completed", "failure"),
      check("build", "completed", "success"),
      check("lint", "completed", "success"),
    ]);
    expect(result).toEqual({ total: 2, failing: 1, pending: 0, passing: 1 });
  });
});

describe("computeReadiness", () => {
  const base = {
    draft: false,
    mergeable: true,
    reviews: [] as ReviewItem[],
    checkRuns: [] as CheckRun[],
  };

  it("scores a clean PR with an approval at 100 plus bonus", () => {
    const { score, breakdown } = computeReadiness({
      ...base,
      reviews: [review("alice", "APPROVED", "2024-01-01T00:00:00Z")],
    });
    expect(score).toBe(100);
    expect(breakdown.approvalBonus).toBe(2);
    expect(breakdown.approvals).toBe(1);
  });

  it("caps the approval bonus at 5", () => {
    const { score, breakdown } = computeReadiness({
      ...base,
      reviews: [1, 2, 3, 4].map((i) => review(`u${i}`, "APPROVED", `2024-01-0${i}T00:00:00Z`)),
    });
    expect(breakdown.approvalBonus).toBe(5);
    expect(score).toBe(100);
  });

  it("applies a 35 point draft penalty", () => {
    const { score, breakdown } = computeReadiness({ ...base, draft: true });
    expect(breakdown.draftPenalty).toBe(35);
    expect(score).toBe(65);
  });

  it("applies a 45 point penalty when mergeable is false", () => {
    const { score, breakdown } = computeReadiness({ ...base, mergeable: false });
    expect(breakdown.mergePenalty).toBe(45);
    expect(score).toBe(55);
  });

  it("applies a 45 point penalty when mergeable_state is dirty", () => {
    const { score, breakdown } = computeReadiness({
      ...base,
      mergeable: true,
      mergeable_state: "dirty",
    });
    expect(breakdown.mergePenalty).toBe(45);
    expect(score).toBe(55);
  });

  it("applies a 5 point penalty when mergeable is unknown", () => {
    const { score, breakdown } = computeReadiness({ ...base, mergeable: null });
    expect(breakdown.mergePenalty).toBe(5);
    expect(score).toBe(95);
  });

  it("applies a 30 point penalty for changes requested", () => {
    const { score, breakdown } = computeReadiness({
      ...base,
      reviews: [review("alice", "CHANGES_REQUESTED", "2024-01-01T00:00:00Z")],
    });
    expect(breakdown.reviewPenalty).toBe(30);
    expect(score).toBe(70);
  });

  it("scales the failing-check penalty and caps it at 40", () => {
    const one = computeReadiness({ ...base, checkRuns: [check("ci", "completed", "failure")] });
    expect(one.breakdown.checkPenalty).toBe(20); // 12 + 8*1
    expect(one.score).toBe(80);

    const many = computeReadiness({
      ...base,
      checkRuns: [1, 2, 3, 4, 5].map((i) => check(`ci${i}`, "completed", "failure")),
    });
    expect(many.breakdown.checkPenalty).toBe(40); // min(40, 12 + 8*5)
    expect(many.score).toBe(60);
  });

  it("scales the pending-check penalty and caps it at 15", () => {
    const one = computeReadiness({ ...base, checkRuns: [check("ci", "in_progress", null)] });
    expect(one.breakdown.checkPenalty).toBe(7); // 5 + 2*1
    expect(one.score).toBe(93);

    const many = computeReadiness({
      ...base,
      checkRuns: [1, 2, 3, 4, 5, 6].map((i) => check(`ci${i}`, "queued", null)),
    });
    expect(many.breakdown.checkPenalty).toBe(15); // min(15, 5 + 2*6)
    expect(many.score).toBe(85);
  });

  it("does not grant the approval bonus when checks are failing or pending", () => {
    const failing = computeReadiness({
      ...base,
      reviews: [review("alice", "APPROVED", "2024-01-01T00:00:00Z")],
      checkRuns: [check("ci", "completed", "failure")],
    });
    expect(failing.breakdown.approvalBonus).toBe(0);

    const pending = computeReadiness({
      ...base,
      reviews: [review("alice", "APPROVED", "2024-01-01T00:00:00Z")],
      checkRuns: [check("ci", "in_progress", null)],
    });
    expect(pending.breakdown.approvalBonus).toBe(0);
  });

  it("does not grant the approval bonus when changes are requested", () => {
    const { breakdown } = computeReadiness({
      ...base,
      reviews: [
        review("alice", "APPROVED", "2024-01-01T00:00:00Z"),
        review("bob", "CHANGES_REQUESTED", "2024-01-02T00:00:00Z"),
      ],
    });
    expect(breakdown.approvalBonus).toBe(0);
    expect(breakdown.changesRequested).toBe(1);
  });

  it("uses only the latest review per user", () => {
    const { breakdown } = computeReadiness({
      ...base,
      reviews: [
        review("alice", "CHANGES_REQUESTED", "2024-01-01T00:00:00Z"),
        review("alice", "APPROVED", "2024-01-02T00:00:00Z"),
        review("bob", "APPROVED", "2024-01-01T00:00:00Z"),
        review("bob", "CHANGES_REQUESTED", "2024-01-03T00:00:00Z"),
      ],
    });
    expect(breakdown.approvals).toBe(1); // alice
    expect(breakdown.changesRequested).toBe(1); // bob
  });

  it("ignores reviews without a user login", () => {
    const { breakdown } = computeReadiness({
      ...base,
      reviews: [{ state: "APPROVED", submitted_at: "2024-01-01T00:00:00Z" } as ReviewItem],
    });
    expect(breakdown.approvals).toBe(0);
  });

  it("clamps the score to 0 when all penalties stack", () => {
    const { score } = computeReadiness({
      draft: true,
      mergeable: false,
      reviews: [review("alice", "CHANGES_REQUESTED", "2024-01-01T00:00:00Z")],
      checkRuns: [1, 2, 3, 4, 5].map((i) => check(`ci${i}`, "completed", "failure")),
    });
    expect(score).toBe(0);
  });
});
