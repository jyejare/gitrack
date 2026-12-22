import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callAnthropicMessages } from "@/lib/anthropic";
import { callGroqChatCompletions } from "@/lib/groq";
import { callOllamaChatCompletions } from "@/lib/ollama";
import { callOpenAiResponses } from "@/lib/openai";
import { callVllmChatCompletions } from "@/lib/vllm";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function okResponse(json: unknown) {
  return { ok: true, json: async () => json, text: async () => JSON.stringify(json) };
}

function errorResponse(status: number, body = "boom") {
  return { ok: false, status, json: async () => ({}), text: async () => body };
}

describe("callAnthropicMessages", () => {
  it("posts to the Anthropic API and joins text blocks", async () => {
    fetchMock.mockResolvedValue(okResponse({ content: [{ type: "text", text: "hello " }, { type: "text", text: "world" }] }));
    const text = await callAnthropicMessages({ model: "claude", prompt: "p", maxTokens: 10, apiKey: "sk" });
    expect(text).toBe("hello world");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(init.headers["x-api-key"]).toBe("sk");
    expect(JSON.parse(init.body).max_tokens).toBe(10);
  });

  it("throws with the status and body on failure", async () => {
    fetchMock.mockResolvedValue(errorResponse(401, "invalid key"));
    await expect(callAnthropicMessages({ model: "m", prompt: "p", maxTokens: 1, apiKey: "bad" })).rejects.toThrow(
      "Failed to call Anthropic (401)",
    );
  });
});

describe("callGroqChatCompletions", () => {
  it("posts to Groq and returns the message content", async () => {
    fetchMock.mockResolvedValue(okResponse({ choices: [{ message: { content: " answer " } }] }));
    const text = await callGroqChatCompletions({ model: "llama3", prompt: "p", maxTokens: 5, apiKey: "gsk" });
    expect(text).toBe("answer");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(init.headers.Authorization).toBe("Bearer gsk");
  });

  it("returns empty string when content is missing", async () => {
    fetchMock.mockResolvedValue(okResponse({ choices: [] }));
    const text = await callGroqChatCompletions({ model: "m", prompt: "p", maxTokens: 1, apiKey: "k" });
    expect(text).toBe("");
  });

  it("throws on failure", async () => {
    fetchMock.mockResolvedValue(errorResponse(429, "rate limited"));
    await expect(callGroqChatCompletions({ model: "m", prompt: "p", maxTokens: 1, apiKey: "k" })).rejects.toThrow(
      "Failed to call Groq (429)",
    );
  });
});

describe("callOllamaChatCompletions", () => {
  it("normalizes trailing slashes on the host", async () => {
    fetchMock.mockResolvedValue(okResponse({ choices: [{ message: { content: "hi" } }] }));
    const text = await callOllamaChatCompletions({
      model: "llama3",
      prompt: "p",
      maxTokens: 5,
      host: "http://localhost:11434///",
    });
    expect(text).toBe("hi");
    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:11434/v1/chat/completions");
  });

  it("throws on failure", async () => {
    fetchMock.mockResolvedValue(errorResponse(500, "oops"));
    await expect(callOllamaChatCompletions({ model: "m", prompt: "p", maxTokens: 1, host: "http://x" })).rejects.toThrow(
      "Failed to call Ollama (500)",
    );
  });
});

describe("callOpenAiResponses", () => {
  it("extracts text from output[].content[]", async () => {
    fetchMock.mockResolvedValue(
      okResponse({ output: [{ content: [{ type: "output_text", text: "part one " }, { type: "output_text", text: "part two" }] }] }),
    );
    const text = await callOpenAiResponses({ model: "gpt", prompt: "p", maxTokens: 5, apiKey: "sk" });
    expect(text).toBe("part one\npart two");
  });

  it("prefers output_text when present", async () => {
    fetchMock.mockResolvedValue(okResponse({ output_text: "  convenient  " }));
    const text = await callOpenAiResponses({ model: "gpt", prompt: "p", maxTokens: 5, apiKey: "sk" });
    expect(text).toBe("convenient");
  });

  it("throws a descriptive error on refusal", async () => {
    fetchMock.mockResolvedValue(
      okResponse({ output: [{ content: [{ type: "refusal", refusal: "policy" }] }] }),
    );
    await expect(callOpenAiResponses({ model: "gpt", prompt: "p", maxTokens: 5, apiKey: "sk" })).rejects.toThrow(
      "OpenAI returned a refusal: policy",
    );
  });

  it("throws with the incomplete reason when no text is produced", async () => {
    fetchMock.mockResolvedValue(okResponse({ output: [], incomplete_details: { reason: "max_output_tokens" } }));
    await expect(callOpenAiResponses({ model: "gpt", prompt: "p", maxTokens: 5, apiKey: "sk" })).rejects.toThrow(
      "incomplete: max_output_tokens",
    );
  });

  it("throws on HTTP failure", async () => {
    fetchMock.mockResolvedValue(errorResponse(401, "bad key"));
    await expect(callOpenAiResponses({ model: "gpt", prompt: "p", maxTokens: 5, apiKey: "bad" })).rejects.toThrow(
      "OpenAI API error (401)",
    );
  });
});

describe("callVllmChatCompletions", () => {
  it("uses the configured model when not auto", async () => {
    fetchMock.mockResolvedValue(okResponse({ choices: [{ message: { content: "v" } }] }));
    const text = await callVllmChatCompletions({ model: "my-model", prompt: "p", maxTokens: 5, host: "http://vllm/" });
    expect(text).toBe("v");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("http://vllm/v1/chat/completions");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe("my-model");
  });

  it("auto-detects the model from /v1/models when set to auto", async () => {
    fetchMock
      .mockResolvedValueOnce(okResponse({ data: [{ id: "detected-model" }] }))
      .mockResolvedValueOnce(okResponse({ choices: [{ message: { content: "auto" } }] }));
    const text = await callVllmChatCompletions({ model: "auto", prompt: "p", maxTokens: 5, host: "http://vllm" });
    expect(text).toBe("auto");
    expect(fetchMock.mock.calls[0][0]).toBe("http://vllm/v1/models");
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).model).toBe("detected-model");
  });

  it("sends the API key when provided", async () => {
    fetchMock.mockResolvedValue(okResponse({ choices: [{ message: { content: "v" } }] }));
    await callVllmChatCompletions({ model: "m", prompt: "p", maxTokens: 5, host: "http://vllm", apiKey: "vk" });
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer vk");
  });

  it("throws when auto-detection fails", async () => {
    fetchMock.mockResolvedValue(okResponse({ data: [] }));
    await expect(
      callVllmChatCompletions({ model: "auto", prompt: "p", maxTokens: 5, host: "http://vllm" }),
    ).rejects.toThrow("Failed to detect vLLM model");
  });

  it("throws on chat completion failure", async () => {
    fetchMock.mockResolvedValue(errorResponse(500, "server error"));
    await expect(
      callVllmChatCompletions({ model: "m", prompt: "p", maxTokens: 5, host: "http://vllm" }),
    ).rejects.toThrow("Failed to call vLLM (500)");
  });
});
