import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/anthropic", () => ({ callAnthropicMessages: vi.fn().mockResolvedValue("anthropic-text") }));
vi.mock("@/lib/groq", () => ({ callGroqChatCompletions: vi.fn().mockResolvedValue("groq-text") }));
vi.mock("@/lib/ollama", () => ({ callOllamaChatCompletions: vi.fn().mockResolvedValue("ollama-text") }));
vi.mock("@/lib/openai", () => ({ callOpenAiResponses: vi.fn().mockResolvedValue("openai-text") }));
vi.mock("@/lib/vertex", () => ({ callVertexAnthropicMessages: vi.fn().mockResolvedValue("vertex-text") }));
vi.mock("@/lib/vllm", () => ({ callVllmChatCompletions: vi.fn().mockResolvedValue("vllm-text") }));

import { callAnthropicMessages } from "@/lib/anthropic";
import { callGroqChatCompletions } from "@/lib/groq";
import { callOllamaChatCompletions } from "@/lib/ollama";
import { callOpenAiResponses } from "@/lib/openai";
import { callVertexAnthropicMessages } from "@/lib/vertex";
import { callVllmChatCompletions } from "@/lib/vllm";
import { callLlm, LlmNotConfiguredError, resolveLlmConfig } from "@/lib/llm";
import type { UserSettings } from "@/lib/settings-store";

const anthropicMock = vi.mocked(callAnthropicMessages);
const groqMock = vi.mocked(callGroqChatCompletions);
const ollamaMock = vi.mocked(callOllamaChatCompletions);
const openaiMock = vi.mocked(callOpenAiResponses);
const vertexMock = vi.mocked(callVertexAnthropicMessages);
const vllmMock = vi.mocked(callVllmChatCompletions);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("resolveLlmConfig", () => {
  it("throws LlmNotConfiguredError for null settings", () => {
    expect(() => resolveLlmConfig(null)).toThrow(LlmNotConfiguredError);
  });

  it("throws LlmNotConfiguredError when no provider is forced and no credentials exist", () => {
    expect(() => resolveLlmConfig({})).toThrow(LlmNotConfiguredError);
  });

  it("respects the forced provider over credential auto-detection", () => {
    const settings: UserSettings = {
      llm_provider: "groq",
      anthropic_api_key: "sk-ant",
      groq_api_key: "gsk_x",
    };
    const config = resolveLlmConfig(settings);
    expect(config.provider).toBe("groq");
    expect(config.model).toBe("llama3-70b-8192");
    expect(config.groq_api_key).toBe("gsk_x");
  });

  it("normalizes the forced provider (case/whitespace)", () => {
    const config = resolveLlmConfig({ llm_provider: "  OLLAMA ", ollama_host: "http://localhost:11434" });
    expect(config.provider).toBe("ollama");
  });

  it("auto-detects providers in precedence order", () => {
    expect(resolveLlmConfig({ vllm_host: "h", anthropic_api_key: "k" }).provider).toBe("vllm");
    expect(resolveLlmConfig({ ollama_host: "h", anthropic_api_key: "k" }).provider).toBe("ollama");
    expect(resolveLlmConfig({ vertex_project_id: "p", anthropic_api_key: "k" }).provider).toBe("vertex");
    expect(resolveLlmConfig({ groq_api_key: "k", anthropic_api_key: "k2" }).provider).toBe("groq");
    expect(resolveLlmConfig({ openai_api_key: "k", anthropic_api_key: "k2" }).provider).toBe("openai");
    expect(resolveLlmConfig({ anthropic_api_key: "k" }).provider).toBe("anthropic");
  });

  it("uses the user's model when set, otherwise the provider default", () => {
    expect(resolveLlmConfig({ anthropic_api_key: "k", anthropic_model: "custom-model" }).model).toBe("custom-model");
    expect(resolveLlmConfig({ anthropic_api_key: "k", anthropic_model: "   " }).model).toBe("claude-3-5-sonnet-20241022");
    expect(resolveLlmConfig({ openai_api_key: "k" }).model).toBe("gpt-5.6-luna");
    expect(resolveLlmConfig({ vertex_project_id: "p", vertex_sa_key: "{}" }).model).toBe("claude-sonnet-4@20250514");
  });

  it("carries all credential fields onto the config", () => {
    const config = resolveLlmConfig({
      llm_provider: "vertex",
      vertex_project_id: "proj",
      vertex_region: "us-east5",
      vertex_sa_key: "{}",
      vertex_model: "claude-sonnet-5",
    });
    expect(config).toMatchObject({
      provider: "vertex",
      model: "claude-sonnet-5",
      vertex_project_id: "proj",
      vertex_region: "us-east5",
      vertex_sa_key: "{}",
    });
  });
});

describe("callLlm", () => {
  it("dispatches to the configured provider with the right credentials", async () => {
    const config = resolveLlmConfig({ anthropic_api_key: "sk-ant-key" });
    const result = await callLlm("prompt", 100, config);
    expect(result).toEqual({ model: config.model, text: "anthropic-text" });
    expect(anthropicMock).toHaveBeenCalledWith({
      model: config.model,
      prompt: "prompt",
      maxTokens: 100,
      apiKey: "sk-ant-key",
    });
  });

  it("dispatches to groq", async () => {
    const config = resolveLlmConfig({ groq_api_key: "gsk" });
    await callLlm("p", 10, config);
    expect(groqMock).toHaveBeenCalledWith({ model: config.model, prompt: "p", maxTokens: 10, apiKey: "gsk" });
  });

  it("dispatches to ollama with host", async () => {
    const config = resolveLlmConfig({ ollama_host: "http://localhost:11434" });
    await callLlm("p", 10, config);
    expect(ollamaMock).toHaveBeenCalledWith({
      model: config.model,
      prompt: "p",
      maxTokens: 10,
      host: "http://localhost:11434",
    });
  });

  it("dispatches to openai", async () => {
    const config = resolveLlmConfig({ openai_api_key: "sk-oai" });
    await callLlm("p", 10, config);
    expect(openaiMock).toHaveBeenCalledWith({ model: config.model, prompt: "p", maxTokens: 10, apiKey: "sk-oai" });
  });

  it("dispatches to vertex with project, region, and SA key", async () => {
    const config = resolveLlmConfig({
      vertex_project_id: "proj",
      vertex_region: "us-east5",
      vertex_sa_key: "{}",
    });
    await callLlm("p", 10, config);
    expect(vertexMock).toHaveBeenCalledWith({
      model: config.model,
      prompt: "p",
      maxTokens: 10,
      projectId: "proj",
      region: "us-east5",
      saKeyJson: "{}",
    });
  });

  it("dispatches to vllm with host and optional key", async () => {
    const config = resolveLlmConfig({ vllm_host: "http://vllm", vllm_api_key: "vk" });
    await callLlm("p", 10, config);
    expect(vllmMock).toHaveBeenCalledWith({
      model: config.model,
      prompt: "p",
      maxTokens: 10,
      host: "http://vllm",
      apiKey: "vk",
    });
  });

  it("throws LlmNotConfiguredError when credentials are missing for the provider", async () => {
    // anthropic provider selected but key stripped
    const config = { provider: "anthropic" as const, model: "claude-3-5-sonnet-20241022" };
    await expect(callLlm("p", 10, config)).rejects.toThrow(LlmNotConfiguredError);
  });

  it("throws LlmNotConfiguredError for vertex without an SA key", async () => {
    const config = { provider: "vertex" as const, model: "m", vertex_project_id: "p" };
    await expect(callLlm("p", 10, config)).rejects.toThrow(LlmNotConfiguredError);
  });
});
