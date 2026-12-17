import {
  getLatestCommentDate,
  getPullDetail,
  listCheckRunsForRef,
  listCommitStatuses,
  listPullReviews,
  type ReviewItem,
} from "@/lib/github";
import { computeReadiness, summarizeChecks } from "@/lib/readiness";

export type EnrichedPull = {
  number: number;
  title: string;
  author: string;
  state: string;
  draft: boolean;
  mergeable: boolean | null;
  mergeable_state?: string;
  head: string;
  base: string;
  created_at: string;
  updated_at: string;
  last_activity_at: string | null;
  comments: number;
  review_comments: number;
  commits: number;
  additions: number;
  deletions: number;
  changed_files: number;
  readiness: ReturnType<typeof computeReadiness>;
  checks: { total: number; failing: number; pending: number };
  reviews: ReviewItem[];
};

/**
 * Fetch a pull request's detail, reviews, comments, and CI checks and
 * compute the same readiness score used by the repo dashboard.
 */
export async function enrichPull(
  owner: string,
  repo: string,
  prNumber: number,
): Promise<EnrichedPull> {
  const [detail, reviews, latestComment] = await Promise.all([
    getPullDetail(owner, repo, prNumber),
    listPullReviews(owner, repo, prNumber),
    getLatestCommentDate(owner, repo, prNumber).catch(() => null),
  ]);
  const [checkRuns, commitStatuses] = await Promise.all([
    listCheckRunsForRef(owner, repo, detail.head.sha).catch(() => []),
    listCommitStatuses(owner, repo, detail.head.sha).catch(() => []),
  ]);
  const allChecks = [...checkRuns, ...commitStatuses];
  const checks = summarizeChecks(allChecks);
  const readiness = computeReadiness({
    draft: detail.draft,
    mergeable: detail.mergeable,
    mergeable_state: detail.mergeable_state,
    reviews,
    checkRuns: allChecks,
  });

  const activityDates: number[] = [];
  for (const r of reviews) {
    if (r.submitted_at) activityDates.push(Date.parse(r.submitted_at));
  }
  if (latestComment) activityDates.push(Date.parse(latestComment));
  const last_activity_at =
    activityDates.length > 0
      ? new Date(Math.max(...activityDates)).toISOString()
      : null;

  return {
    number: detail.number,
    title: detail.title,
    author: detail.user?.login ?? "",
    state: detail.state,
    draft: detail.draft,
    mergeable: detail.mergeable,
    mergeable_state: detail.mergeable_state,
    head: detail.head.ref,
    base: detail.base.ref,
    created_at: detail.created_at,
    updated_at: detail.updated_at,
    last_activity_at,
    comments: detail.comments,
    review_comments: detail.review_comments,
    commits: detail.commits,
    additions: detail.additions,
    deletions: detail.deletions,
    changed_files: detail.changed_files,
    readiness,
    checks: { total: checks.total, failing: checks.failing, pending: checks.pending },
    reviews,
  };
}
