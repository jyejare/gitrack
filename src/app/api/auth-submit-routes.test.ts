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
  submitPrReview: vi.fn(),
  getPullDiff: vi.fn(),
  parseDiffValidLines: vi.fn(),
  snapToValidLine: vi.fn(),
}));

const verifyGitHubTokenMock = vi.fn();
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  verifyGitHubToken: (...args: unknown[]) => verifyGitHubTokenMock(...args),
}));

import { NextRequest } from "next/server";
import { POST as postLogin } from "@/app/api/auth/login/route";
import { POST as postLogout } from "@/app/api/auth/logout/route";
import { GET as getMe } from "@/app/api/auth/me/route";
import { POST as postSubmit } from "@/app/api/review/submit/route";
import { createSession } from "@/lib/auth";
import type { GitHubUser } from "@/lib/auth";
import { getPullDiff, parseDiffValidLines, snapToValidLine, submitPrReview } from "@/lib/github";

const diffMock = vi.mocked(getPullDiff);
const parseLinesMock = vi.mocked(parseDiffValidLines);
const snapMock = vi.mocked(snapToValidLine);
const submitMock = vi.mocked(submitPrReview);

const user: GitHubUser = { login: "octocat", name: "Octo", email: null, avatar_url: "https://a.png" };

function makeRequest(path: string, body?: unknown) {
  return new NextRequest(`http://localhost${path}`, {
    method: "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => {
  cookieStore.clear();
  vi.clearAllMocks();
});

describe("POST /api/auth/login", () => {
  it("returns 400 when the token is missing", async () => {
    const res = await postLogin(makeRequest("/api/auth/login", { token: "  " }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "GitHub token is required" });
  });

  it("verifies the token, creates a session, and returns the user", async () => {
    verifyGitHubTokenMock.mockResolvedValue(user);
    const res = await postLogin(makeRequest("/api/auth/login", { token: " gh-token " }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ user });
    expect(verifyGitHubTokenMock).toHaveBeenCalledWith("gh-token");
    // Session cookie was set
    expect(cookieStore.has("gitrack.session")).toBe(true);
  });

  it("returns 401 when verification fails", async () => {
    verifyGitHubTokenMock.mockRejectedValue(new Error("Bad credentials"));
    const res = await postLogin(makeRequest("/api/auth/login", { token: "bad" }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Bad credentials" });
  });
});

describe("POST /api/auth/logout", () => {
  it("clears the session and returns success", async () => {
    await createSession(user, "tok");
    expect(cookieStore.has("gitrack.session")).toBe(true);
    const res = await postLogout();
    expect(await res.json()).toEqual({ success: true });
    expect(cookieStore.has("gitrack.session")).toBe(false);
  });
});

describe("GET /api/auth/me", () => {
  it("returns null user when there is no session", async () => {
    const res = await getMe();
    expect(await res.json()).toEqual({ user: null });
  });

  it("returns the session user when signed in", async () => {
    await createSession(user, "tok");
    const res = await getMe();
    expect(await res.json()).toEqual({ user });
  });
});

describe("POST /api/review/submit", () => {
  const base = { owner: "o", repo: "r", number: 42 };

  it("returns 400 for missing fields or comments", async () => {
    expect((await postSubmit(makeRequest("/api/review/submit", { repo: "r", number: 1, comments: [] }))).status).toBe(400);
    expect((await postSubmit(makeRequest("/api/review/submit", { ...base, summary: "s" }))).status).toBe(400);
  });

  it("returns 401 when not authenticated", async () => {
    const res = await postSubmit(makeRequest("/api/review/submit", { ...base, comments: [] }));
    expect(res.status).toBe(401);
  });

  it("posts inline comments snapped to valid diff lines", async () => {
    await createSession(user, "tok");
    diffMock.mockResolvedValue("diff");
    parseLinesMock.mockReturnValue(new Map([["a.ts", new Set([10])]]));
    snapMock.mockImplementation((target: number, valid: Set<number>) =>
      valid.has(target) ? target : [...valid][0],
    );
    submitMock.mockResolvedValue({ id: 1, html_url: "https://pr/1" } as never);

    const res = await postSubmit(
      makeRequest("/api/review/submit", {
        ...base,
        summary: "LGTM",
        verdict: "approve",
        comments: [
          { file: "a.ts", line: "10", severity: "critical", title: "T", body: "B", suggested_code: "fix" },
        ],
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, reviewId: 1, url: "https://pr/1" });
    expect(submitMock).toHaveBeenCalledWith("o", "r", 42, {
      event: "APPROVE",
      body: "LGTM",
      comments: [
        expect.objectContaining({
          path: "a.ts",
          line: 10,
          body: expect.stringContaining("**[Critical] T**"),
        }),
      ],
    });
  });

  it("orphans comments whose file has no valid diff lines", async () => {
    await createSession(user, "tok");
    diffMock.mockResolvedValue("diff");
    parseLinesMock.mockReturnValue(new Map());
    submitMock.mockResolvedValue({ id: 2, html_url: "https://pr/2" } as never);

    await postSubmit(
      makeRequest("/api/review/submit", {
        ...base,
        verdict: "request-changes",
        comments: [{ file: "gone.ts", line: "5", severity: "warning", title: "T", body: "B" }],
      }),
    );
    expect(submitMock).toHaveBeenCalledWith("o", "r", 42, {
      event: "REQUEST_CHANGES",
      body: "",
      comments: [
        expect.objectContaining({
          path: "gone.ts",
          body: expect.stringContaining("`gone.ts` (lines 5)"),
        }),
      ],
    });
  });

  it("omits the severity heading when includeCommentHeading is false", async () => {
    await createSession(user, "tok");
    diffMock.mockResolvedValue("diff");
    parseLinesMock.mockReturnValue(new Map());
    submitMock.mockResolvedValue({ id: 3, html_url: "https://pr/3" } as never);

    await postSubmit(
      makeRequest("/api/review/submit", {
        ...base,
        comments: [{ file: "f.ts", severity: "nitpick", title: "T", body: "B" }],
        includeCommentHeading: false,
      }),
    );
    const call = submitMock.mock.calls[0][3] as { comments: { body: string }[] };
    expect(call.comments[0].body).not.toContain("[Nitpick]");
    expect(call.comments[0].body).toContain("B");
  });

  it("returns 500 when the GitHub submit fails", async () => {
    await createSession(user, "tok");
    diffMock.mockRejectedValue(new Error("diff fetch failed"));
    const res = await postSubmit(makeRequest("/api/review/submit", { ...base, comments: [] }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "diff fetch failed" });
  });
});
