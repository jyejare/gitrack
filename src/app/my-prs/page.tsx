"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/AuthContext";
import { buildLlmHeaders } from "@/lib/client-settings";

type ReviewItem = {
  id: number;
  user: { login: string } | null;
  state: string;
  submitted_at: string | null;
};

type PullStats = {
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
  readiness: {
    score: number;
    breakdown: {
      draftPenalty: number;
      mergePenalty: number;
      reviewPenalty: number;
      checkPenalty: number;
      approvalBonus: number;
      pendingChecks: number;
      failingChecks: number;
      approvals: number;
      changesRequested: number;
    };
  };
  checks: { total: number; failing: number; pending: number };
  reviews: ReviewItem[];
};

type MyPrItem = {
  repo: string;
  number: number;
  title: string;
  author: string;
  state: string;
  draft: boolean;
  html_url: string;
  updated_at: string;
  created_at: string;
  merged: boolean;
  requested_reviewers: string[];
  stats: PullStats | null;
};

type MyPrsResponse = {
  view: "requested" | "authored";
  login: string;
  items: MyPrItem[];
  page: number;
  perPage: number;
  hasMore: boolean;
  incompleteResults: boolean;
};

function timeAgo(iso: string): string {
  const diff = Date.now() - Date.parse(iso);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

function scoreTone(score: number) {
  if (score >= 80) return "text-emerald-700 dark:text-emerald-300";
  if (score >= 55) return "text-amber-700 dark:text-amber-300";
  return "text-rose-700 dark:text-rose-300";
}

function prSize(additions: number, deletions: number) {
  const total = additions + deletions;
  if (total > 10000) return { label: "XXL", cls: "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-700 dark:bg-rose-950/50 dark:text-rose-200" };
  if (total > 5000) return { label: "XL", cls: "border-orange-300 bg-orange-50 text-orange-800 dark:border-orange-700 dark:bg-orange-950/50 dark:text-orange-200" };
  if (total > 1000) return { label: "L", cls: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200" };
  if (total > 500) return { label: "M", cls: "border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-700 dark:bg-sky-950/50 dark:text-sky-200" };
  if (total > 100) return { label: "S", cls: "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200" };
  return { label: "XS", cls: "border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-600 dark:bg-slate-900/50 dark:text-slate-300" };
}

function statusBadge(stats: PullStats): { label: string; cls: string } {
  if (stats.draft)
    return { label: "Draft", cls: "border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-600 dark:bg-slate-900/50 dark:text-slate-300" };
  if (stats.mergeable === false || stats.mergeable_state === "dirty")
    return { label: "Conflict", cls: "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-700 dark:bg-rose-950/40 dark:text-rose-200" };
  if (stats.checks.failing > 0)
    return { label: "CI Failing", cls: "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-700 dark:bg-rose-950/40 dark:text-rose-200" };
  if (stats.readiness.breakdown.changesRequested > 0)
    return { label: "Changes Requested", cls: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200" };
  if (stats.checks.pending > 0)
    return { label: "CI Pending", cls: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200" };
  if (stats.readiness.score >= 80)
    return { label: "Ready", cls: "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200" };
  return { label: "Not Ready", cls: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200" };
}

export default function MyPrsPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();

  const [view, setView] = useState<"requested" | "authored">("requested");
  const [data, setData] = useState<MyPrsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const load = useCallback(async (v: "requested" | "authored", p: number) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/my-prs?view=${v}&page=${p}`,
        { headers: buildLlmHeaders() },
      );
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error ?? `Request failed (${res.status})`);
      }
      setData(json as MyPrsResponse);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load pull requests");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authLoading && !user) {
      router.replace("/login");
    }
  }, [authLoading, user, router]);

  useEffect(() => {
    if (user) void load(view, page);
  }, [user, view, page, load]);

  const switchView = (v: "requested" | "authored") => {
    if (v === view) return;
    setView(v);
    setPage(1);
  };

  return (
    <main className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-6 dark:border-slate-800">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            My PR Portal
          </h1>
          <p className="text-xs text-slate-500">
            {user ? (
              <>
                Open pull requests for{" "}
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  @{user.login}
                </span>{" "}
                across all repositories
              </>
            ) : (
              "Open pull requests across all repositories"
            )}
          </p>
        </div>
        <Link
          href="/"
          className="rounded-full border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-600 hover:border-emerald-400 hover:text-emerald-700 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-400 dark:hover:border-emerald-600 dark:hover:text-emerald-300"
        >
          ← Repo dashboard
        </Link>
      </header>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => switchView("requested")}
          className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
            view === "requested"
              ? "bg-gradient-to-r from-emerald-600 to-cyan-600 text-white shadow"
              : "border border-slate-300 bg-white text-slate-600 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-400 dark:hover:border-slate-600"
          }`}
        >
          Requested reviews
        </button>
        <button
          type="button"
          onClick={() => switchView("authored")}
          className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
            view === "authored"
              ? "bg-gradient-to-r from-emerald-600 to-cyan-600 text-white shadow"
              : "border border-slate-300 bg-white text-slate-600 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-400 dark:hover:border-slate-600"
          }`}
        >
          My PRs
        </button>
        <button
          type="button"
          onClick={() => void load(view, page)}
          disabled={loading}
          className="ml-auto rounded-full border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-600 hover:border-slate-400 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-400 dark:hover:border-slate-600"
        >
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {error ? (
        <p className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-100">
          {error}
        </p>
      ) : null}

      {data?.incompleteResults ? (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100">
          GitHub returned partial results for this search. Some pull requests may be missing.
        </p>
      ) : null}

      {loading && !data ? (
        <div className="flex flex-col gap-3">
          {[0, 1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-20 animate-pulse rounded-xl border border-slate-200 bg-slate-100/60 dark:border-slate-800 dark:bg-slate-900/40"
            />
          ))}
        </div>
      ) : null}

      {data && !loading && data.items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/50 px-6 py-12 text-center dark:border-slate-700 dark:bg-slate-900/30">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
            {view === "requested"
              ? "No open pull requests are requesting your review 🎉"
              : "You have no open pull requests"}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {view === "requested"
              ? "When someone requests your review on a PR, it will appear here."
              : "Pull requests you author will appear here."}
          </p>
        </div>
      ) : null}

      {data && data.items.length > 0 ? (
        <div className="flex flex-col gap-3">
          {data.items.map((p) => (
            <div
              key={`${p.repo}#${p.number}`}
              className="rounded-xl border border-slate-200 bg-white p-4 transition-colors hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/40 dark:hover:border-slate-700"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                      {p.repo}
                    </span>
                    <span className="text-xs text-slate-400">#{p.number}</span>
                    {p.draft ? (
                      <span className="rounded-full border border-slate-300 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:border-slate-600 dark:bg-slate-900/50 dark:text-slate-300">
                        Draft
                      </span>
                    ) : null}
                    {view === "authored" && p.requested_reviewers.length > 0 ? (
                      <span className="rounded-full border border-cyan-300 bg-cyan-50 px-2 py-0.5 text-[10px] font-medium text-cyan-800 dark:border-cyan-700 dark:bg-cyan-950/40 dark:text-cyan-200">
                        {p.requested_reviewers.length} reviewer
                        {p.requested_reviewers.length > 1 ? "s" : ""} requested
                      </span>
                    ) : null}
                  </div>
                  <a
                    href={p.html_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 block truncate text-sm font-medium text-slate-900 hover:text-emerald-700 hover:underline dark:text-slate-100 dark:hover:text-emerald-400"
                    title={p.title}
                  >
                    {p.title}
                  </a>
                  <p className="mt-1 text-xs text-slate-500">
                    by @{p.author} · updated {timeAgo(p.updated_at)}
                  </p>

                  {p.stats ? (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span
                        className={`text-lg font-bold leading-none ${scoreTone(p.stats.readiness.score)}`}
                        title={`Readiness score: ${p.stats.readiness.score}/100`}
                      >
                        {p.stats.readiness.score}
                      </span>
                      {(() => {
                        const badge = statusBadge(p.stats);
                        return (
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                            {badge.label}
                          </span>
                        );
                      })()}
                      {(() => {
                        const sz = prSize(p.stats.additions, p.stats.deletions);
                        return (
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${sz.cls}`} title={`${p.stats.additions}+ / ${p.stats.deletions}−`}>
                            {sz.label}
                          </span>
                        );
                      })()}
                      {p.stats.readiness.breakdown.approvals > 0 ? (
                        <span className="text-[10px] text-emerald-700 dark:text-emerald-300">
                          {p.stats.readiness.breakdown.approvals} approved
                        </span>
                      ) : null}
                      {p.stats.checks.total > 0 ? (
                        <span className="text-[10px] text-slate-500">
                          {p.stats.checks.failing > 0
                            ? `${p.stats.checks.failing}/${p.stats.checks.total} checks failing`
                            : p.stats.checks.pending > 0
                              ? `${p.stats.checks.pending}/${p.stats.checks.total} checks pending`
                              : `${p.stats.checks.total} checks passing`}
                        </span>
                      ) : (
                        <span className="text-[10px] text-slate-400">no checks</span>
                      )}
                      <span className="text-[10px] text-slate-400">
                        {p.stats.changed_files} files · {p.stats.commits} commits
                      </span>
                    </div>
                  ) : (
                    <p className="mt-2 text-[10px] text-slate-400">
                      Stats unavailable (PR may be in a repo your token can&apos;t access)
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Link
                    href={`/?repo=${encodeURIComponent(p.repo)}&pr=${p.number}`}
                    className="rounded-lg bg-gradient-to-r from-emerald-600 to-cyan-600 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition-all hover:from-emerald-500 hover:to-cyan-500"
                  >
                    Review in giTrack
                  </Link>
                  <a
                    href={p.html_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-slate-400 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-400 dark:hover:border-slate-600 dark:hover:bg-slate-900"
                  >
                    GitHub ↗
                  </a>
                </div>
              </div>
            </div>
          ))}

          <div className="mt-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setPage((v) => Math.max(1, v - 1))}
              disabled={page <= 1 || loading}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 disabled:opacity-40 dark:border-slate-700 dark:text-slate-400"
            >
              ← Previous
            </button>
            <span className="text-xs text-slate-500">Page {page}</span>
            <button
              type="button"
              onClick={() => setPage((v) => v + 1)}
              disabled={!data.hasMore || loading}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 disabled:opacity-40 dark:border-slate-700 dark:text-slate-400"
            >
              Next →
            </button>
          </div>
        </div>
      ) : null}
    </main>
  );
}
