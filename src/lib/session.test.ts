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

import { NextRequest } from "next/server";
import { createSession, clearSession, getSession, verifyGitHubToken } from "@/lib/auth";
import { UnauthenticatedError, withSessionOverrides } from "@/lib/session";
import { getGithubToken, runWithContext } from "@/lib/request-context";
import { encrypt } from "@/lib/crypto";
import type { GitHubUser } from "@/lib/auth";

const user: GitHubUser = { login: "octocat", name: "Octo Cat", email: null, avatar_url: "https://x/y.png" };

beforeEach(() => {
  cookieStore.clear();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("auth", () => {
  describe("verifyGitHubToken", () => {
    it("returns the GitHub user on success", async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ login: "octocat", name: "Octo", email: "e@x.com", avatar_url: "https://a.png" }),
      });
      vi.stubGlobal("fetch", fetchMock);
      const result = await verifyGitHubToken("tok");
      expect(result).toEqual({ login: "octocat", name: "Octo", email: "e@x.com", avatar_url: "https://a.png" });
      expect(fetchMock).toHaveBeenCalledWith(
        "https://api.github.com/user",
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: "Bearer tok" }),
        }),
      );
    });

    it("throws the GitHub error message on failure", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ message: "Bad credentials" }) }),
      );
      await expect(verifyGitHubToken("bad")).rejects.toThrow("Bad credentials");
    });

    it("falls back to a status message when the body is not JSON", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => { throw new Error("no json"); } }),
      );
      await expect(verifyGitHubToken("t")).rejects.toThrow("GitHub returned 500");
    });
  });

  describe("session cookie roundtrip", () => {
    it("createSession then getSession round-trips user and token", async () => {
      await createSession(user, "gh-token");
      const session = await getSession();
      expect(session).not.toBeNull();
      expect(session!.user.login).toBe("octocat");
      expect(session!.token).toBe("gh-token");
    });

    it("getSession returns null when no cookie is set", async () => {
      expect(await getSession()).toBeNull();
    });

    it("getSession returns null for a corrupt cookie value", async () => {
      cookieStore.set("gitrack.session", { name: "gitrack.session", value: "garbage-not-encrypted" });
      expect(await getSession()).toBeNull();
    });

    it("clearSession removes the cookie", async () => {
      await createSession(user, "gh-token");
      await clearSession();
      expect(await getSession()).toBeNull();
    });
  });
});

describe("withSessionOverrides", () => {
  function makeRequest(headers: Record<string, string> = {}) {
    return new NextRequest("http://localhost/api/test", { headers });
  }

  function llmSettingsHeader(settings: Record<string, string>): string {
    // Mirror session.ts: base64(utf8(json))
    return Buffer.from(JSON.stringify(settings), "utf-8").toString("base64");
  }

  it("throws UnauthenticatedError when there is no session", async () => {
    await expect(withSessionOverrides(makeRequest(), async () => "ok")).rejects.toThrow(UnauthenticatedError);
  });

  it("passes a null llmConfig when requireLlm is false and no header is present", async () => {
    await createSession(user, "gh-token");
    const result = await withSessionOverrides(
      makeRequest(),
      async (llmConfig) => ({ llmConfig, token: getGithubToken() }),
      { requireLlm: false },
    );
    expect(result.llmConfig).toBeNull();
    expect(result.token).toBe("gh-token");
  });

  it("resolves the llmConfig from the X-LLM-Settings header", async () => {
    await createSession(user, "gh-token");
    const header = llmSettingsHeader({ llm_provider: "anthropic", anthropic_api_key: "sk-ant" });
    const result = await withSessionOverrides(makeRequest({ "x-llm-settings": header }), async (llmConfig) => llmConfig, {
      requireLlm: false,
    });
    expect(result).toMatchObject({ provider: "anthropic", model: "claude-3-5-sonnet-20241022" });
  });

  it("throws LlmNotConfiguredError when requireLlm is true and no settings are given", async () => {
    await createSession(user, "gh-token");
    await expect(withSessionOverrides(makeRequest(), async () => "ok")).rejects.toThrow(
      "No LLM provider configured",
    );
  });

  it("does not throw for missing LLM settings when requireLlm is false", async () => {
    await createSession(user, "gh-token");
    const result = await withSessionOverrides(makeRequest(), async (llmConfig) => llmConfig, { requireLlm: false });
    expect(result).toBeNull();
  });

  it("ignores a malformed X-LLM-Settings header", async () => {
    await createSession(user, "gh-token");
    const result = await withSessionOverrides(
      makeRequest({ "x-llm-settings": "%%%not-base64%%%" }),
      async (llmConfig) => llmConfig,
      { requireLlm: false },
    );
    expect(result).toBeNull();
  });

  it("provides a dummy llmConfig inside the request context even when null", async () => {
    await createSession(user, "gh-token");
    await withSessionOverrides(
      makeRequest(),
      async () => {
        // getLlmConfig() must not throw even when the real config is null
        const { getLlmConfig } = await import("@/lib/request-context");
        expect(getLlmConfig().provider).toBe("anthropic");
      },
      { requireLlm: false },
    );
  });
});

describe("request-context", () => {
  it("getContext throws outside a runWithContext scope", () => {
    expect(() => getGithubToken()).toThrow("not inside a request handler");
  });

  it("runWithContext exposes the github token to nested async code", async () => {
    const token = await runWithContext({ githubToken: "tok-123", llmConfig: { provider: "anthropic", model: "m" } }, async () => {
      await Promise.resolve();
      return getGithubToken();
    });
    expect(token).toBe("tok-123");
  });
});
