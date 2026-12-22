import { beforeEach, describe, expect, it, vi } from "vitest";

const callLlmMock = vi.fn();
vi.mock("@/lib/llm", () => ({
  callLlm: (...args: unknown[]) => callLlmMock(...args),
}));

import { glancePull } from "@/lib/glance";
import { reviewPull } from "@/lib/review";
import { insightsPull } from "@/lib/insights";
import type { LlmConfig } from "@/lib/llm";

const llmConfig: LlmConfig = { provider: "anthropic", model: "test-model" };

beforeEach(() => {
  callLlmMock.mockReset();
});

describe("glancePull extractJson handling", () => {
  const input = {
    owner: "o",
    repo: "r",
    number: 1,
    title: "Test PR",
    diff: "+a\n+b",
    maxDiffChars: 1000,
    llmConfig,
  };

  it("parses raw JSON output", async () => {
    callLlmMock.mockResolvedValue({
      model: "test-model",
      text: '{"summary":"did a thing","walkthrough":[{"file":"a.ts","change":"Modified","summary":"changed a"}]}',
    });
    const result = await glancePull(input);
    expect(result.summary).toBe("did a thing");
    expect(result.walkthrough).toEqual([{ file: "a.ts", change: "Modified", summary: "changed a" }]);
    expect(result.markdown).toBeUndefined();
  });

  it("parses JSON inside a markdown fence", async () => {
    callLlmMock.mockResolvedValue({
      model: "test-model",
      text: '```json\n{"summary":"s","walkthrough":[]}\n```',
    });
    const result = await glancePull(input);
    expect(result.summary).toBe("s");
    expect(result.walkthrough).toEqual([]);
  });

  it("parses JSON with leading prose before the opening brace", async () => {
    callLlmMock.mockResolvedValue({
      model: "test-model",
      text: 'Here you go:\n{"summary":"s","walkthrough":[]}',
    });
    const result = await glancePull(input);
    expect(result.summary).toBe("s");
  });

  it("repairs truncated JSON by dropping the last partial entry", async () => {
    callLlmMock.mockResolvedValue({
      model: "test-model",
      text: '{"summary":"s","walkthrough":[{"file":"a.ts","change":"Added","summary":"first"},{"file":"b.ts","chan',
    });
    const result = await glancePull(input);
    expect(result.summary).toBe("s");
    expect(result.walkthrough).toEqual([{ file: "a.ts", change: "Added", summary: "first" }]);
  });

  it("falls back to markdown when output is not parseable JSON", async () => {
    callLlmMock.mockResolvedValue({ model: "test-model", text: "just some prose, no JSON" });
    const result = await glancePull(input);
    expect(result.summary).toBe("");
    expect(result.walkthrough).toEqual([]);
    expect(result.markdown).toBe("just some prose, no JSON");
  });

  it("falls back when JSON is missing required fields", async () => {
    callLlmMock.mockResolvedValue({ model: "test-model", text: '{"walkthrough":[]}' });
    const result = await glancePull(input);
    expect(result.summary).toBe("");
    expect(result.markdown).toBe('{"walkthrough":[]}');
  });

  it("truncates the diff at maxDiffChars with a marker", async () => {
    callLlmMock.mockResolvedValue({ model: "test-model", text: '{"summary":"s","walkthrough":[]}' });
    await glancePull({ ...input, diff: "x".repeat(50), maxDiffChars: 10 });
    const prompt = callLlmMock.mock.calls[0][0] as string;
    expect(prompt).toContain("x".repeat(10));
    expect(prompt).toContain("[DIFF TRUNCATED FOR SIZE]");
    expect(prompt).not.toContain("x".repeat(11));
  });

  it("passes the full diff when under the limit", async () => {
    callLlmMock.mockResolvedValue({ model: "test-model", text: '{"summary":"s","walkthrough":[]}' });
    await glancePull({ ...input, diff: "short diff" });
    const prompt = callLlmMock.mock.calls[0][0] as string;
    expect(prompt).toContain("short diff");
    expect(prompt).not.toContain("[DIFF TRUNCATED FOR SIZE]");
  });
});

describe("reviewPull", () => {
  const input = {
    owner: "o",
    repo: "r",
    number: 1,
    title: "Test PR",
    diff: "+a",
    maxDiffChars: 1000,
    llmConfig,
  };

  it("normalizes invalid severities to suggestion and invalid verdicts to comment", async () => {
    callLlmMock.mockResolvedValue({
      model: "test-model",
      text: JSON.stringify({
        summary: "mixed review",
        verdict: "ship-it",
        comments: [
          { file: "a.ts", severity: "critical", title: "t1", body: "b1" },
          { file: "a.ts", severity: "bogus", title: "t2", body: "b2" },
        ],
      }),
    });
    const result = await reviewPull(input);
    expect(result.verdict).toBe("comment");
    expect(result.comments[0].severity).toBe("critical");
    expect(result.comments[1].severity).toBe("suggestion");
  });

  it("keeps valid verdicts and severities", async () => {
    callLlmMock.mockResolvedValue({
      model: "test-model",
      text: JSON.stringify({
        summary: "ok",
        verdict: "request-changes",
        comments: [{ file: "a.ts", severity: "warning", title: "t", body: "b" }],
      }),
    });
    const result = await reviewPull(input);
    expect(result.verdict).toBe("request-changes");
    expect(result.comments[0].severity).toBe("warning");
  });

  it("falls back to markdown when the response has no summary/comments", async () => {
    callLlmMock.mockResolvedValue({ model: "test-model", text: "not json at all" });
    const result = await reviewPull(input);
    expect(result.summary).toBe("");
    expect(result.verdict).toBe("comment");
    expect(result.comments).toEqual([]);
    expect(result.markdown).toBe("not json at all");
  });

  it("includes repo rules and custom prompt in the prompt when provided", async () => {
    callLlmMock.mockResolvedValue({
      model: "test-model",
      text: JSON.stringify({ summary: "s", verdict: "approve", comments: [] }),
    });
    await reviewPull({ ...input, repoRulesContext: "always write tests", customPrompt: "focus on perf" });
    const prompt = callLlmMock.mock.calls[0][0] as string;
    expect(prompt).toContain("<repo-rules>");
    expect(prompt).toContain("always write tests");
    expect(prompt).toContain("focus on perf");
  });

  it("omits repo rules section when not provided", async () => {
    callLlmMock.mockResolvedValue({
      model: "test-model",
      text: JSON.stringify({ summary: "s", verdict: "approve", comments: [] }),
    });
    await reviewPull(input);
    const prompt = callLlmMock.mock.calls[0][0] as string;
    expect(prompt).not.toContain("<repo-rules>");
  });
});

describe("insightsPull", () => {
  const input = {
    owner: "o",
    repo: "r",
    number: 1,
    title: "Test PR",
    diff: "+a",
    maxDiffChars: 1000,
    llmConfig,
  };

  it("returns the model and markdown text", async () => {
    callLlmMock.mockResolvedValue({ model: "test-model", text: "## Reviewer checklist\n- check x" });
    const result = await insightsPull(input);
    expect(result).toEqual({ model: "test-model", markdown: "## Reviewer checklist\n- check x" });
    expect(callLlmMock).toHaveBeenCalledWith(expect.stringContaining("staff engineer"), 1800, llmConfig);
  });

  it("truncates the diff at maxDiffChars", async () => {
    callLlmMock.mockResolvedValue({ model: "test-model", text: "md" });
    await insightsPull({ ...input, diff: "y".repeat(50), maxDiffChars: 10 });
    const prompt = callLlmMock.mock.calls[0][0] as string;
    expect(prompt).toContain("[DIFF TRUNCATED FOR SIZE]");
  });
});
