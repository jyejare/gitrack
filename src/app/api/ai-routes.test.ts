import { beforeEach, describe, expect, it, vi } from "vitest";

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

vi.mock("@/lib/github", () => ({
  getPullDetail: vi.fn(),
  getPullDiff: vi.fn(),
  listPullReviews: vi.fn(),
  listIssueComments: vi.fn(),
  listReviewComments: vi.fn(),
  getLatestCommentDate: vi.fn(),
  listCheckRunsForRef: vi.fn(),
  listCommitStatuses: vi.fn(),
  searchPullsGlobally: vi.fn(),
  repoSlugFromUrl: (url: string) => url.match(/repos\/([^/]+)\/([^/]+)$/)?.slice(1).join("/") ?? null,
}));

const glancePullMock = vi.fn();
vi.mock("@/lib/glance", () => ({
  glancePull: (...args: unknown[]) => glancePullMock(...args),
}));

const insightsPullMock = vi.fn();
vi.mock("@/lib/insights", () => ({
  insightsPull: (...args: unknown[]) => insightsPullMock(...args),
}));

const askAboutPullMock = vi.fn();
vi.mock("@/lib/qa", () => ({
  askAboutPull: (...args: unknown[]) => askAboutPullMock(...args),
}));

import { NextRequest } from "next/server";
import { POST as postGlance } from "@/app/api/glance/route";
import { POST as postInsights } from "@/app/api/insights/route";
import { POST as postQa } from "@/app/api/qa/route";
import { createSession } from "@/lib/auth";
import type { GitHubUser } from "@/lib/auth";
import { getPullDetail, getPullDiff, listCheckRunsForRef, listCommitStatuses, listIssueComments, listReviewComments } from "@/lib/github";

const detailMock = vi.mocked(getPullDetail);
const diffMock = vi.mocked(getPullDiff);
const user: GitHubUser = { login: "octocat", name: null, email: null, avatar_url: "https://a.png" };

function makeRequest(path: string, body?: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost${path}`, {
    method: "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "content-type": "application/json", ...headers },
  });
}

function llmHeader(settings: Record<string, string>): string {
  return Buffer.from(JSON.stringify(settings), "utf-8").toString("base64");
}

const LLM = { "x-llm-settings": llmHeader({ llm_provider: "anthropic", anthropic_api_key: "sk-ant" }) };

beforeEach(async () => {
  cookieStore.clear();
  vi.clearAllMocks();
  await createSession(user, "tok");
  detailMock.mockResolvedValue({
    number: 42,
    title: "Test PR",
    state: "open",
    draft: false,
    mergeable: true,
    user: { login: "octocat" },
    head: { sha: "abc", ref: "b" },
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
  diffMock.mockResolvedValue("+a");
  vi.mocked(listIssueComments).mockResolvedValue([]);
  vi.mocked(listReviewComments).mockResolvedValue([]);
  vi.mocked(listCheckRunsForRef).mockResolvedValue([]);
  vi.mocked(listCommitStatuses).mockResolvedValue([]);
});

describe("POST /api/glance", () => {
  it("returns 400 for missing fields", async () => {
    expect((await postGlance(makeRequest("/api/glance", { repo: "r", number: 1 }))).status).toBe(400);
    expect((await postGlance(makeRequest("/api/glance", { owner: "o", repo: "r", number: "42" }))).status).toBe(400);
  });

  it("returns 401 when not authenticated", async () => {
    cookieStore.clear();
    expect((await postGlance(makeRequest("/api/glance", { owner: "o", repo: "r", number: 1 }))).status).toBe(401);
  });

  it("returns 422 when no LLM is configured", async () => {
    const res = await postGlance(makeRequest("/api/glance", { owner: "o", repo: "r", number: 42 }));
    expect(res.status).toBe(422);
  });

  it("returns the glance result", async () => {
    glancePullMock.mockResolvedValue({
      model: "m",
      summary: "s",
      walkthrough: [{ file: "a.ts", change: "Modified", summary: "x" }],
    });
    const res = await postGlance(makeRequest("/api/glance", { owner: "o", repo: "r", number: 42 }, LLM));
    expect(res.status).toBe(200);
    const json = (await res.json()) as { number: number; title: string; summary: string; walkthrough: unknown[] };
    expect(json).toMatchObject({ number: 42, title: "Test PR", summary: "s" });
    expect(json.walkthrough).toHaveLength(1);
    expect(glancePullMock).toHaveBeenCalledWith(expect.objectContaining({ owner: "o", repo: "r", number: 42, maxDiffChars: 120_000 }));
  });

  it("clamps maxDiffChars to 250000", async () => {
    glancePullMock.mockResolvedValue({ model: "m", summary: "s", walkthrough: [] });
    await postGlance(makeRequest("/api/glance", { owner: "o", repo: "r", number: 42, maxDiffChars: 999_999 }, LLM));
    expect(glancePullMock).toHaveBeenCalledWith(expect.objectContaining({ maxDiffChars: 250_000 }));
  });
});

describe("POST /api/insights", () => {
  it("returns 400 for missing fields", async () => {
    expect((await postInsights(makeRequest("/api/insights", { owner: "o", repo: "r" }))).status).toBe(400);
  });

  it("returns 422 when no LLM is configured", async () => {
    const res = await postInsights(makeRequest("/api/insights", { owner: "o", repo: "r", number: 42 }));
    expect(res.status).toBe(422);
  });

  it("returns the insights result", async () => {
    insightsPullMock.mockResolvedValue({ model: "m", markdown: "## checklist" });
    const res = await postInsights(makeRequest("/api/insights", { owner: "o", repo: "r", number: 42 }, LLM));
    expect(res.status).toBe(200);
    const json = (await res.json()) as { markdown: string; model: string };
    expect(json).toMatchObject({ model: "m", markdown: "## checklist" });
  });
});

describe("POST /api/qa", () => {
  it("returns 400 when the question is missing", async () => {
    expect(
      (await postQa(makeRequest("/api/qa", { owner: "o", repo: "r", number: 42 }, LLM))).status,
    ).toBe(400);
  });

  it("returns 422 when no LLM is configured", async () => {
    const res = await postQa(
      makeRequest("/api/qa", { owner: "o", repo: "r", number: 42, question: "what changed?" }),
    );
    expect(res.status).toBe(422);
  });

  it("answers a question with the LLM", async () => {
    askAboutPullMock.mockResolvedValue({ model: "m", answer: "it changed a.ts" });
    const res = await postQa(
      makeRequest("/api/qa", { owner: "o", repo: "r", number: 42, question: "what changed?" }, LLM),
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { answer: string; model: string };
    expect(json).toMatchObject({ model: "m", answer: "it changed a.ts" });
    expect(askAboutPullMock).toHaveBeenCalledWith(
      expect.objectContaining({ owner: "o", repo: "r", number: 42, question: "what changed?" }),
    );
  });
});
