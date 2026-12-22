import { describe, expect, it } from "vitest";
import {
  calculateTokenBudget,
  estimateTokens,
  getModelContextWindow,
  getModelInfo,
  getModelMaxOutputTokens,
  sanitizeForPrompt,
  sanitizePromptSections,
  truncateToTokens,
  truncateToTokensTail,
} from "@/lib/model-registry";

describe("getModelInfo", () => {
  it("matches a known model exactly (case-insensitive)", () => {
    const info = getModelInfo("claude-3-5-sonnet-20241022", "anthropic");
    expect(info.contextWindow).toBe(200_000);
    expect(info.maxOutputTokens).toBe(8192);
    expect(info.supportsVision).toBe(true);
  });

  it("matches a versioned model id by prefix within the same provider", () => {
    const info = getModelInfo("claude-sonnet-4@20250514", "anthropic");
    expect(info.id).toBe("claude-sonnet-4@20250514");
    expect(info.contextWindow).toBe(200_000);
  });

  it("does not cross-match models from other providers", () => {
    const info = getModelInfo("llama3-70b-8192", "anthropic");
    expect(info.id).toBe("llama3-70b-8192");
    expect(info.contextWindow).toBe(200_000); // anthropic provider default
  });

  it("falls back to the provider default for unknown models", () => {
    const groq = getModelInfo("brand-new-model", "groq");
    expect(groq.contextWindow).toBe(8_192);

    const unknown = getModelInfo("mystery", "some-new-provider");
    expect(unknown.contextWindow).toBe(4_096);
    expect(unknown.maxOutputTokens).toBe(2048);
  });

  it("exposes context window and max output tokens helpers", () => {
    expect(getModelContextWindow("gpt-5.6-luna", "openai")).toBe(128_000);
    expect(getModelMaxOutputTokens("llama3", "ollama")).toBe(2048);
  });
});

describe("estimateTokens", () => {
  it("estimates 1 token per 4 characters, rounded up", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("abcde")).toBe(2);
    expect(estimateTokens("abcdefgh")).toBe(2);
  });
});

describe("truncateToTokens", () => {
  it("returns text unchanged when within budget", () => {
    expect(truncateToTokens("short", 100)).toBe("short");
  });

  it("truncates from the head and appends a marker", () => {
    const text = "a".repeat(400);
    const result = truncateToTokens(text, 10);
    expect(result.startsWith("a".repeat(40))).toBe(true);
    expect(result.endsWith("\n\n[TRUNCATED]")).toBe(true);
  });
});

describe("truncateToTokensTail", () => {
  it("returns text unchanged when within budget", () => {
    expect(truncateToTokensTail("short", 100)).toBe("short");
  });

  it("keeps the tail and prepends a marker", () => {
    const text = "a".repeat(400);
    const result = truncateToTokensTail(text, 10);
    expect(result.startsWith("[TRUNCATED - OLDER CONTENT REMOVED]\n\n")).toBe(true);
    expect(result.endsWith("a".repeat(40))).toBe(true);
  });
});

describe("sanitizeForPrompt", () => {
  it("neutralizes closing tags for known prompt delimiters", () => {
    expect(sanitizeForPrompt("</diff>")).toBe("[diff-end]");
    expect(sanitizeForPrompt("</repo-rules>")).toBe("[repo-rules-end]");
    expect(sanitizeForPrompt("</conversation-history>")).toBe("[conversation-history-end]");
  });

  it("is case-insensitive", () => {
    expect(sanitizeForPrompt("</DIFF>")).toBe("[DIFF-end]");
  });

  it("preserves ordinary angle brackets in code", () => {
    expect(sanitizeForPrompt("<div>hello</div>")).toBe("<div>hello</div>");
    expect(sanitizeForPrompt("a < b && c > d")).toBe("a < b && c > d");
  });

  it("trims surrounding whitespace", () => {
    expect(sanitizeForPrompt("  text  ")).toBe("text");
  });

  it("sanitizes every section via sanitizePromptSections", () => {
    const out = sanitizePromptSections({
      diff: "</diff>",
      comments: "normal",
      repoRules: "</repo-rules>",
    });
    expect(out.diff).toBe("[diff-end]");
    expect(out.comments).toBe("normal");
    expect(out.repoRules).toBe("[repo-rules-end]");
  });
});

describe("calculateTokenBudget", () => {
  it("reserves the minimum of requested, model max, and 15% of the context window", () => {
    // gpt-5.6-luna: window 128k, maxOutput 16384. 15% of window = 19200.
    const budget = calculateTokenBudget("gpt-5.6-luna", "openai", 8192);
    expect(budget.reservedForOutput).toBe(8192);
    expect(budget.availableForContext).toBe(128_000 - 8192 - 1_000);
    expect(budget.total).toBe(128_000);
  });

  it("caps the reservation at the model max output tokens", () => {
    // llama3 (ollama): window 8192, maxOutput 2048. 15% of window = 1228.8 -> 1228.
    const budget = calculateTokenBudget("llama3", "ollama", 8192);
    expect(budget.reservedForOutput).toBe(1228);
    expect(budget.availableForContext).toBe(8192 - 1228 - 1_000);
  });

  it("caps the reservation at 15% of the context window", () => {
    // claude-3-5-sonnet: window 200k, maxOutput 8192. 15% = 30000.
    const budget = calculateTokenBudget("claude-3-5-sonnet-20241022", "anthropic", 100_000);
    expect(budget.reservedForOutput).toBe(8192);
  });
});
