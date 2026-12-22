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
}));

const reviewPullMock = vi.fn();
vi.mock("@/lib/review", () => ({
  reviewPull: (...args: unknown[]) => reviewPullMock(...args),
}));

import { NextRequest } from "next/server";
import { POST } from "@/app/api/review/route";
import { createSession } from "@/lib/auth";
import type { GitHubUser } from "@/lib/auth";
import { getPullDetail, getPullDiff } from "@/lib/github";

const detailMock = vi.mocked(getPullDetail);
const diffMock = vi.mocked(getPullDiff);
const user: GitHubUser = { login: "octocat", name: null, email: null, avatar_url: "https://a.png" };

function makeRequest(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest("http://localhost/api/review", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", ...headers },
  });
}

function llmHeader(settings: Record<string, string>): string {
  return Buffer.from(JSON.stringify(settings), "utf-8").toString("base64");
}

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
  reviewPullMock.mockResolvedValue({
    model: "test-model",
    summary: "looks good",
    verdict: "approve",
    comments: [],
  });
});

describe("POST /api/review", () => {
  it("returns 400 when required fields are missing or invalid", async () => {
    expect((await POST(makeRequest({ repo: "r", number: 1 }))).status).toBe(400);
    expect((await POST(makeRequest({ owner: "o", number: 1 }))).status).toBe(400);
    expect((await POST(makeRequest({ owner: "o", repo: "r" }))).status).toBe(400);
    expect((await POST(makeRequest({ owner: "o", repo: "r", number: "42" }))).status).toBe(400);
    expect((await POST(makeRequest({ owner: "o", repo: "r", number: NaN }))).status).toBe(400);
  });

  it("returns 401 when not authenticated", async () => {
    cookieStore.clear();
    const res = await POST(makeRequest({ owner: "o", repo: "r", number: 1 }));
    expect(res.status).toBe(401);
  });

  it("returns 422 when no LLM provider is configured", async () => {
    const res = await POST(makeRequest({ owner: "o", repo: "r", number: 42 }));
    expect(res.status).toBe(422);
    const json = (await res.json()) as { error: string };
    expect(json.error).toContain("No LLM provider configured");
  });

  it("runs a review and returns the result", async () => {
    const res = await POST(
      makeRequest(
        { owner: "o", repo: "r", number: 42 },
        { "x-llm-settings": llmHeader({ llm_provider: "anthropic", anthropic_api_key: "sk-ant" }) },
      ),
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { number: number; title: string; model: string; summary: string; verdict: string };
    expect(json).toMatchObject({ number: 42, title: "Test PR", model: "test-model", summary: "looks good", verdict: "approve" });
    expect(reviewPullMock).toHaveBeenCalledWith(
      expect.objectContaining({ owner: "o", repo: "r", number: 42, title: "Test PR", diff: "+a" }),
    );
  });

  it("clamps maxDiffChars to 250000 and applies the default", async () => {
    const header = llmHeader({ llm_provider: "anthropic", anthropic_api_key: "sk-ant" });
    await POST(makeRequest({ owner: "o", repo: "r", number: 42, maxDiffChars: 1_000_000 }, { "x-llm-settings": header }));
    expect(reviewPullMock).toHaveBeenCalledWith(expect.objectContaining({ maxDiffChars: 250_000 }));

    await POST(makeRequest({ owner: "o", repo: "r", number: 42 }, { "x-llm-settings": header }));
    expect(reviewPullMock).toHaveBeenLastCalledWith(expect.objectContaining({ maxDiffChars: 140_000 }));
  });

  it("returns 500 when the GitHub fetch fails", async () => {
    detailMock.mockRejectedValue(new Error("GitHub exploded"));
    const res = await POST(
      makeRequest(
        { owner: "o", repo: "r", number: 42 },
        { "x-llm-settings": llmHeader({ llm_provider: "anthropic", anthropic_api_key: "sk-ant" }) },
      ),
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "GitHub exploded" });
  });
});
