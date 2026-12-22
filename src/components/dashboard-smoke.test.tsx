import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import React from "react";
import { Dashboard } from "@/components/Dashboard";
import { AiModeProvider } from "@/components/AiModeContext";
import { MetricsProvider } from "@/components/MetricsContext";
import { ThemeProvider } from "@/components/ThemeContext";
import { AdvancedUiProvider } from "@/components/AdvancedUiContext";

function withProviders(ui: React.ReactElement) {
  return (
    <ThemeProvider>
      <AiModeProvider>
        <MetricsProvider>
          <AdvancedUiProvider>{ui}</AdvancedUiProvider>
        </MetricsProvider>
      </AiModeProvider>
    </ThemeProvider>
  );
}

describe("Dashboard", () => {
  it("renders the repo input and Load PRs button without crashing", () => {
    const { getByRole, getByText } = render(withProviders(<Dashboard initialRepo="octocat/hello" />));
    expect(getByRole("button", { name: /load prs/i })).toBeInTheDocument();
    expect(getByText(/repository/i)).toBeInTheDocument();
  });
});
