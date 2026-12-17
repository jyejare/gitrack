import { NextRequest, NextResponse } from "next/server";
import {
  listPullRequests,
  parseLinkHeader,
  type PullListItem,
} from "@/lib/github";
import { enrichPull } from "@/lib/pr-enrichment";
import { withSessionOverrides, UnauthenticatedError } from "@/lib/session";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const owner = searchParams.get("owner")?.trim();
    const repo = searchParams.get("repo")?.trim();
    const search = searchParams.get("search")?.trim();
    const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
    const perPage = Math.min(30, Math.max(1, Number(searchParams.get("perPage") ?? "10") || 10));
    const stateParam = (searchParams.get("state") ?? "open").toLowerCase();
    const state =
      stateParam === "closed" || stateParam === "all" ? (stateParam as "closed" | "all") : "open";

    if (!owner || !repo) {
      return NextResponse.json({ error: "owner and repo are required" }, { status: 400 });
    }

    return await withSessionOverrides(req, async (_llm) => {
      if (search) {
        const prNum = Number(search);
        if (Number.isFinite(prNum) && prNum > 0 && String(prNum) === search) {
          const enriched = await enrichPull(owner, repo, prNum).catch(() => null);
          return NextResponse.json({
            pulls: enriched ? [enriched] : [],
            pagination: { page: 1, perPage: 1, nextPage: null, lastPage: 1, hasMore: false },
          });
        }

        const searchLower = search.toLowerCase();
        const allPulls: PullListItem[] = [];
        let pg = 1;
        while (allPulls.length < 100) {
          const { pulls: batch } = await listPullRequests(owner, repo, { state, page: pg, perPage: 30 });
          if (batch.length === 0) break;
          allPulls.push(...batch);
          if (batch.length < 30) break;
          pg++;
        }

        const matched = allPulls.filter((p) =>
          p.title.toLowerCase().includes(searchLower) ||
          p.user?.login.toLowerCase().includes(searchLower) ||
          p.head.ref.toLowerCase().includes(searchLower)
        );

        const enriched = await Promise.all(
          matched.slice(0, 20).map((p) => enrichPull(owner, repo, p.number).catch(() => null)),
        );
        return NextResponse.json({
          pulls: enriched.filter(Boolean),
          pagination: { page: 1, perPage: matched.length, nextPage: null, lastPage: 1, hasMore: false },
        });
      }

      const { pulls, link } = await listPullRequests(owner, repo, { state, page, perPage });
      const pages = parseLinkHeader(link);
      const enriched = await Promise.all(
        pulls.map((p) => enrichPull(owner, repo, p.number)),
      );

      return NextResponse.json({
        pulls: enriched,
        pagination: {
          page,
          perPage,
          nextPage: pages.next ?? null,
          lastPage: pages.last ?? null,
          hasMore: pages.next !== undefined,
        },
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
