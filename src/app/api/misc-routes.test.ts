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
  fetchRepoRules: vi.fn(),
  listCollaborators: vi.fn(),
}));

vi.mock("@/lib/rules-store", () => ({
  listRules: vi.fn(),
  saveRule: vi.fn(),
  deleteRule: vi.fn(),
}));

import { NextRequest } from "next/server";
import type { RequestInit as NextRequestInit } from "next/dist/server/web/spec-extension/request";
import { GET as getRepoRules } from "@/app/api/repo-rules/route";
import { GET as getTeam } from "@/app/api/team/route";
import { GET as getSettings, POST as postSettings, DELETE as deleteSettings } from "@/app/api/settings/route";
import { GET as listRules, POST as saveRule, DELETE as deleteRule } from "@/app/api/rules/route";
import { createSession } from "@/lib/auth";
import type { GitHubUser } from "@/lib/auth";
import { fetchRepoRules, listCollaborators } from "@/lib/github";
import { deleteRule as deleteRuleStore, listRules as listRulesStore, saveRule as saveRuleStore } from "@/lib/rules-store";

const fetchRepoRulesMock = vi.mocked(fetchRepoRules);
const listCollaboratorsMock = vi.mocked(listCollaborators);
const listRulesStoreMock = vi.mocked(listRulesStore);
const saveRuleStoreMock = vi.mocked(saveRuleStore);
const deleteRuleStoreMock = vi.mocked(deleteRuleStore);

const user: GitHubUser = { login: "octocat", name: null, email: null, avatar_url: "https://a.png" };

function makeRequest(path: string, init?: NextRequestInit) {
  return new NextRequest(`http://localhost${path}`, init);
}

function jsonInit(body: unknown, method = "POST"): NextRequestInit {
  return { method, body: JSON.stringify(body), headers: { "content-type": "application/json" } };
}

beforeEach(async () => {
  cookieStore.clear();
  vi.clearAllMocks();
  await createSession(user, "tok");
});

describe("GET /api/repo-rules", () => {
  it("returns 400 when owner or repo is missing", async () => {
    expect((await getRepoRules(makeRequest("/api/repo-rules?repo=r"))).status).toBe(400);
    expect((await getRepoRules(makeRequest("/api/repo-rules?owner=o"))).status).toBe(400);
  });

  it("returns 401 when not authenticated", async () => {
    cookieStore.clear();
    const res = await getRepoRules(makeRequest("/api/repo-rules?owner=o&repo=r"));
    expect(res.status).toBe(401);
  });

  it("returns the fetched rules", async () => {
    fetchRepoRulesMock.mockResolvedValue({ files: [{ path: ".cursorrules", content: "be nice" }] } as never);
    const res = await getRepoRules(makeRequest("/api/repo-rules?owner=o&repo=r"));
    expect(res.status).toBe(200);
    const json = (await res.json()) as { rules: { files: unknown[] } };
    expect(json.rules.files).toHaveLength(1);
    expect(fetchRepoRulesMock).toHaveBeenCalledWith("o", "r");
  });

  it("returns 500 when the fetch fails", async () => {
    fetchRepoRulesMock.mockRejectedValue(new Error("boom"));
    const res = await getRepoRules(makeRequest("/api/repo-rules?owner=o&repo=r"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "boom" });
  });
});

describe("GET /api/team", () => {
  it("returns 400 when owner or repo is missing", async () => {
    expect((await getTeam(makeRequest("/api/team"))).status).toBe(400);
  });

  it("returns 401 when not authenticated", async () => {
    cookieStore.clear();
    const res = await getTeam(makeRequest("/api/team?owner=o&repo=r"));
    expect(res.status).toBe(401);
  });

  it("maps collaborators to login + avatar", async () => {
    listCollaboratorsMock.mockResolvedValue([
      { login: "alice", avatar_url: "https://a.png", permissions: { admin: false, push: true, pull: true } },
      { login: "bob", avatar_url: "https://b.png" },
    ] as never);
    const res = await getTeam(makeRequest("/api/team?owner=o&repo=r"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      team: [
        { login: "alice", avatar_url: "https://a.png" },
        { login: "bob", avatar_url: "https://b.png" },
      ],
    });
  });
});

describe("/api/settings (backward-compat no-ops)", () => {
  it("returns 401 for GET/POST/DELETE when not authenticated", async () => {
    cookieStore.clear();
    expect((await getSettings()).status).toBe(401);
    expect((await postSettings()).status).toBe(401);
    expect((await deleteSettings()).status).toBe(401);
  });

  it("returns no-op payloads when authenticated", async () => {
    expect(await (await getSettings()).json()).toEqual({ settings: null });
    expect(await (await postSettings()).json()).toEqual({ success: true });
    expect(await (await deleteSettings()).json()).toEqual({ deleted: true });
  });
});

describe("/api/rules", () => {
  it("GET returns 400 without owner/repo and the rules otherwise", async () => {
    expect((await listRules(makeRequest("/api/rules?owner=o"))).status).toBe(400);
    listRulesStoreMock.mockResolvedValue([{ name: "r", prompt: "p", createdAt: "t", updatedAt: "t" }]);
    const res = await listRules(makeRequest("/api/rules?owner=o&repo=r"));
    expect(await res.json()).toEqual({ rules: [{ name: "r", prompt: "p", createdAt: "t", updatedAt: "t" }] });
  });

  it("POST validates required fields and saves", async () => {
    expect((await saveRule(makeRequest("/api/rules", jsonInit({ owner: "o", repo: "r", name: "n" })))).status).toBe(400);
    saveRuleStoreMock.mockResolvedValue({ name: "n", prompt: "p", createdAt: "t", updatedAt: "t" });
    const res = await saveRule(makeRequest("/api/rules", jsonInit({ owner: "o", repo: "r", name: "n", prompt: "p" })));
    expect(res.status).toBe(200);
    expect(saveRuleStoreMock).toHaveBeenCalledWith("o", "r", "n", "p");
  });

  it("DELETE reports whether the rule existed", async () => {
    deleteRuleStoreMock.mockResolvedValue(false);
    const missing = await deleteRule(makeRequest("/api/rules", jsonInit({ owner: "o", repo: "r", name: "n" }, "DELETE")));
    expect(missing.status).toBe(200);
    expect(await missing.json()).toEqual({ deleted: false });

    deleteRuleStoreMock.mockResolvedValue(true);
    const ok = await deleteRule(makeRequest("/api/rules", jsonInit({ owner: "o", repo: "r", name: "n" }, "DELETE")));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ deleted: true });
  });
});
