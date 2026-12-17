import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { searchPullsGlobally, repoSlugFromUrl, type SearchPullItem } from "@/lib/github";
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
};

function toMyPrItem(item: SearchPullItem): MyPrItem | null {
  const repo = repoSlugFromUrl(item.repository_url);
  if (!repo) return null;
  return {
    repo,
    number: item.number,
    title: item.title,
    author: item.user?.login ?? "",
    state: item.state,
    draft: item.draft,
    html_url: item.html_url,
    updated_at: item.updated_at,
    created_at: item.created_at,
    merged: item.pull_request?.merged_at != null,
    requested_reviewers: (item.requested_reviewers ?? []).map((r) => r.login),
  };
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const view = searchParams.get("view") === "authored" ? "authored" : "requested";
    const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
    const perPage = Math.min(50, Math.max(1, Number(searchParams.get("perPage") ?? "25") || 25));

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
      const items = result.items
        .map(toMyPrItem)
        .filter((i): i is MyPrItem => i !== null);

      return NextResponse.json({
        view,
        login,
        items,
        page,
        perPage,
        hasMore: items.length === perPage,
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
