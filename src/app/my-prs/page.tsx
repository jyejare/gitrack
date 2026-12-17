"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/AuthContext";
import { buildLlmHeaders } from "@/lib/client-settings";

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
