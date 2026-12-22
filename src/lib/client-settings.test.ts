import { beforeEach, describe, expect, it } from "vitest";
import {
  buildLlmHeaders,
  clearLlmSettings,
  deleteReviewRule,
  loadBookmarks,
  loadLlmSettings,
  loadReviewCommentHeading,
  loadReviewRules,
  parseRepoInput,
  removeBookmark,
  saveBookmark,
  saveLlmSettings,
  saveReviewCommentHeading,
  saveReviewRule,
} from "@/lib/client-settings";

beforeEach(() => {
  localStorage.clear();
});

describe("LLM settings (localStorage)", () => {
  it("starts empty and round-trips settings", () => {
    expect(loadLlmSettings()).toEqual({});
    saveLlmSettings({ anthropic_api_key: "sk-ant", anthropic_model: "m" });
    expect(loadLlmSettings()).toEqual({ anthropic_api_key: "sk-ant", anthropic_model: "m" });
  });

  it("clear removes stored settings", () => {
    saveLlmSettings({ groq_api_key: "gsk" });
    clearLlmSettings();
    expect(loadLlmSettings()).toEqual({});
  });

  it("returns {} when localStorage holds invalid JSON", () => {
    localStorage.setItem("gitrack:llm-settings", "{not json");
    expect(loadLlmSettings()).toEqual({});
  });
});

describe("buildLlmHeaders", () => {
  it("returns {} when no settings are filled", () => {
    expect(buildLlmHeaders()).toEqual({});
  });

  it("filters out empty values and base64-encodes the rest", () => {
    saveLlmSettings({ anthropic_api_key: "sk-ant", anthropic_model: "  ", groq_api_key: "" });
    const headers = buildLlmHeaders();
    expect(Object.keys(headers)).toEqual(["X-LLM-Settings"]);
    const decoded = JSON.parse(atob(headers["X-LLM-Settings"]));
    expect(decoded).toEqual({ anthropic_api_key: "sk-ant" });
  });
});

describe("review comment heading preference", () => {
  it("defaults to true", () => {
    expect(loadReviewCommentHeading()).toBe(true);
  });

  it("persists false", () => {
    saveReviewCommentHeading(false);
    expect(loadReviewCommentHeading()).toBe(false);
    saveReviewCommentHeading(true);
    expect(loadReviewCommentHeading()).toBe(true);
  });
});

describe("repo bookmarks", () => {
  it("saves bookmarks and avoids duplicates case-insensitively", () => {
    saveBookmark("octocat", "hello");
    saveBookmark("Octocat", "Hello");
    saveBookmark("alice", "widget");
    expect(loadBookmarks()).toEqual([
      { owner: "octocat", repo: "hello" },
      { owner: "alice", repo: "widget" },
    ]);
  });

  it("removes bookmarks case-insensitively", () => {
    saveBookmark("octocat", "hello");
    const remaining = removeBookmark("OCTOCAT", "HELLO");
    expect(remaining).toEqual([]);
    expect(loadBookmarks()).toEqual([]);
  });

  it("returns [] when localStorage holds invalid JSON", () => {
    localStorage.setItem("gitrack:repo-bookmarks", "nope");
    expect(loadBookmarks()).toEqual([]);
  });
});

describe("review rules (localStorage)", () => {
  it("round-trips rules per repo", () => {
    expect(loadReviewRules("o", "r")).toEqual([]);
    saveReviewRule("o", "r", "rule", "prompt");
    saveReviewRule("o", "r", "rule2", "prompt2");
    saveReviewRule("o", "other", "rule", "prompt3");
    expect(loadReviewRules("o", "r").map((x) => x.name)).toEqual(["rule", "rule2"]);
    expect(loadReviewRules("o", "other").map((x) => x.name)).toEqual(["rule"]);
  });

  it("updates an existing rule by name", () => {
    saveReviewRule("o", "r", "rule", "v1");
    saveReviewRule("o", "r", "rule", "v2");
    const rules = loadReviewRules("o", "r");
    expect(rules).toHaveLength(1);
    expect(rules[0].prompt).toBe("v2");
  });

  it("deletes rules by name", () => {
    saveReviewRule("o", "r", "rule", "p");
    const remaining = deleteReviewRule("o", "r", "rule");
    expect(remaining).toEqual([]);
    expect(loadReviewRules("o", "r")).toEqual([]);
  });
});

describe("parseRepoInput", () => {
  it("parses full GitHub URLs", () => {
    expect(parseRepoInput("https://github.com/owner/repo")).toEqual({ owner: "owner", repo: "repo" });
    expect(parseRepoInput("github.com/owner/repo")).toEqual({ owner: "owner", repo: "repo" });
  });

  it("parses owner/repo shorthand and strips .git", () => {
    expect(parseRepoInput("owner/repo")).toEqual({ owner: "owner", repo: "repo" });
    expect(parseRepoInput("owner/repo.git")).toEqual({ owner: "owner", repo: "repo" });
    expect(parseRepoInput("https://github.com/owner/repo.git")).toEqual({ owner: "owner", repo: "repo" });
  });

  it("trims whitespace and trailing slashes", () => {
    expect(parseRepoInput("  owner/repo/  ")).toEqual({ owner: "owner", repo: "repo" });
  });

  it("returns null for invalid input", () => {
    expect(parseRepoInput("")).toBeNull();
    expect(parseRepoInput("   ")).toBeNull();
    expect(parseRepoInput("justoneword")).toBeNull();
    expect(parseRepoInput("https://gitlab.com/owner/repo")).toBeNull();
    expect(parseRepoInput("owner/repo/extra/path")).toBeNull();
  });
});
