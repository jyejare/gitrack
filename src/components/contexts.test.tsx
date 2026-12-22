import { act, render, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import React from "react";
import { ThemeProvider, useTheme } from "@/components/ThemeContext";
import { AiModeProvider, useAiMode } from "@/components/AiModeContext";
import { AdvancedUiProvider, useAdvancedUi } from "@/components/AdvancedUiContext";
import { MetricsProvider, useMetrics } from "@/components/MetricsContext";

beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = "";
  document.body.className = "";
});

describe("ThemeProvider", () => {
  it("defaults to dark and toggles to light, persisting the choice", async () => {
    const { result } = renderHook(() => useTheme(), { wrapper: ThemeProvider });
    expect(result.current.theme).toBe("dark");

    await act(async () => result.current.toggleTheme());
    expect(result.current.theme).toBe("light");
    expect(localStorage.getItem("gitrack.theme")).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    await act(async () => result.current.toggleTheme());
    expect(result.current.theme).toBe("dark");
    expect(localStorage.getItem("gitrack.theme")).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("restores the stored theme on mount", async () => {
    localStorage.setItem("gitrack.theme", "light");
    const { result } = renderHook(() => useTheme(), { wrapper: ThemeProvider });
    // The restore happens in an effect
    await act(async () => {});
    expect(result.current.theme).toBe("light");
  });

  it("throws when useTheme is used outside the provider", () => {
    expect(() => renderHook(() => useTheme())).toThrow("useTheme must be used within a ThemeProvider");
  });

  it("renders children", () => {
    const { getByText } = render(
      <ThemeProvider>
        <div>child content</div>
      </ThemeProvider>,
    );
    expect(getByText("child content")).toBeInTheDocument();
  });
});

describe("AiModeProvider", () => {
  it("defaults to off and toggles on, persisting the choice", async () => {
    const { result } = renderHook(() => useAiMode(), { wrapper: AiModeProvider });
    expect(result.current.aiMode).toBe(false);

    await act(async () => result.current.toggleAiMode());
    expect(result.current.aiMode).toBe(true);
    expect(localStorage.getItem("gitrack.aiMode")).toBe("true");
    expect(document.body.classList.contains("ai-mode")).toBe(true);

    await act(async () => result.current.setAiMode(false));
    expect(result.current.aiMode).toBe(false);
    expect(localStorage.getItem("gitrack.aiMode")).toBe("false");
  });

  it("restores the stored value on mount", async () => {
    localStorage.setItem("gitrack.aiMode", "true");
    const { result } = renderHook(() => useAiMode(), { wrapper: AiModeProvider });
    await act(async () => {});
    expect(result.current.aiMode).toBe(true);
  });
});

describe("AdvancedUiProvider", () => {
  it("toggles and persists", async () => {
    const { result } = renderHook(() => useAdvancedUi(), { wrapper: AdvancedUiProvider });
    expect(result.current.advancedUi).toBe(false);

    await act(async () => result.current.toggleAdvancedUi());
    expect(result.current.advancedUi).toBe(true);
    expect(localStorage.getItem("gitrack.advancedUi")).toBe("true");
  });

  it("restores the stored value on mount", async () => {
    localStorage.setItem("gitrack.advancedUi", "true");
    const { result } = renderHook(() => useAdvancedUi(), { wrapper: AdvancedUiProvider });
    await act(async () => {});
    expect(result.current.advancedUi).toBe(true);
  });
});

describe("MetricsProvider", () => {
  it("toggles and persists", async () => {
    const { result } = renderHook(() => useMetrics(), { wrapper: MetricsProvider });
    expect(result.current.metrics).toBe(false);

    await act(async () => result.current.toggleMetrics());
    expect(result.current.metrics).toBe(true);
    expect(localStorage.getItem("gitrack.metrics")).toBe("true");
  });

  it("restores the stored value on mount", async () => {
    localStorage.setItem("gitrack.metrics", "true");
    const { result } = renderHook(() => useMetrics(), { wrapper: MetricsProvider });
    await act(async () => {});
    expect(result.current.metrics).toBe(true);
  });
});
