import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { searchPullsGlobally, repoSlugFromUrl, type SearchPullItem } from "@/lib/github";
import { enrichPull, type EnrichedPull } from "@/lib/pr-enrichment";
import { withSessionOverrides, UnauthenticatedError } from "@/lib/session";

export const runtime = "nodejs";

export type MyPrItem = {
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
  /** Full readiness stats; null when enrichment failed for this PR. */
  stats: EnrichedPull | null;
};

function toMyPrItem(item: SearchPullItem): { repo: string; number: number; base: Omit<MyPrItem, "repo" | "number" | "stats"> } | null {
  const repo = repoSlugFromUrl(item.repository_url);
  if (!repo) return null;
  return {
    repo,
    number: item.number,
    base: {
      title: item.title,
      author: item.user?.login ?? "",
      state: item.state,
      draft: item.draft,
      html_url: item.html_url,
      updated_at: item.updated_at,
      created_at: item.created_at,
      merged: item.pull_request?.merged_at != null,
      requested_reviewers: (item.requested_reviewers ?? []).map((r) => r.login),
    },
  };
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const view = searchParams.get("view") === "authored" ? "authored" : "requested";
    const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
    // Enrichment costs ~6 GitHub API calls per PR; keep pages small to
    // stay well within secondary rate limits.
    const perPage = Math.min(10, Math.max(1, Number(searchParams.get("perPage") ?? "10") || 10));

    const session = await getSession();
    if (!session) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const login = session.user.login;

    const query =
      view === "requested"
        ? `is:pr is:open review-requested:${login} archived:false`
        : `is:pr is:open author:${login} archived:false`;

    return await withSessionOverrides(req, async () => {
      const result = await searchPullsGlobally(query, page, perPage);
      const mapped = result.items
        .map(toMyPrItem)
        .filter((i): i is NonNullable<ReturnType<typeof toMyPrItem>> => i !== null);

      // Enrich in small concurrent batches; a failed PR degrades to
      // basic info instead of failing the whole page.
      const items: MyPrItem[] = [];
      const batchSize = 5;
      for (let i = 0; i < mapped.length; i += batchSize) {
        const batch = mapped.slice(i, i + batchSize);
        const enriched = await Promise.all(
          batch.map(async (m) => {
            const [owner, repo] = m.repo.split("/");
            let stats: EnrichedPull | null = null;
            try {
              stats = await enrichPull(owner, repo, m.number);
            } catch {
              stats = null;
            }
            return { ...m.base, repo: m.repo, number: m.number, stats };
          }),
        );
        items.push(...enriched);
      }

      return NextResponse.json({
        view,
        login,
        items,
        page,
        perPage,
        hasMore: result.items.length === perPage,
        incompleteResults: result.incompleteResults,
      });
    }, { requireLlm: false });
  } catch (e) {
    if (e instanceof UnauthenticatedError) {
      return NextResponse.json({ error: e.message }, { status: 401 });
    }
    const message = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
