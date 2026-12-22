import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import App from "./App";
import { useAuthStore } from "./store/authStore";
import { useRuntimeStore } from "./store/runtimeStore";
import * as runtimeApi from "./api/runtime";
import * as authApi from "./api/auth";
import * as logApi from "./api/log";
import * as searchHistoryApi from "./api/searchHistory";

// Keep workspace heavy children light for routing/bootstrap tests.
vi.mock("./workspace/panels/DocumentArea", () => ({
  default: () => <div data-testid="document-area" />,
}));
vi.mock("./workspace/panels/StatusBar", () => ({
  default: () => <div data-testid="status-bar" />,
}));
vi.mock("./workspace/tour/SpotlightTour", () => ({
  default: () => null,
}));

beforeEach(() => {
  localStorage.clear();
  useRuntimeStore.setState({ desktopMode: false, resolved: false });
  useAuthStore.setState({
    status: "unknown",
    user: null,
    questionnaireResolved: false,
  });
  vi.spyOn(logApi, "logSessionStarted").mockImplementation(() => {});
  vi.spyOn(searchHistoryApi, "fetchSearchHistory").mockResolvedValue([]);
});

afterEach(() => {
  window.history.pushState({}, "", "/");
  useRuntimeStore.setState({ desktopMode: false, resolved: false });
  useAuthStore.setState({
    status: "unknown",
    user: null,
    questionnaireResolved: false,
  });
  vi.restoreAllMocks();
});

describe("App runtime bootstrap & desktop mode routing (#230)", () => {
  it("lands directly in /workspace with no login gate, EntryNotice, or Feedback when desktop_mode is true", async () => {
    window.history.pushState({}, "", "/");
    vi.spyOn(runtimeApi, "fetchRuntimeConfig").mockResolvedValue({
      desktopMode: true,
    });
    vi.spyOn(authApi, "getSession").mockResolvedValue({
      id: 1,
      email: "local_researcher@uceltic.local",
    });

    render(<App />);

    expect(await screen.findByTestId("document-area")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/workspace");
    expect(screen.queryByRole("button", { name: /feedback/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/we record your activity/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /sign in/i })).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /search history/i }),
    ).toHaveAttribute("href", "/history");
  });

  it.each([
    "/account/login",
    "/account/signup",
    "/account/verify-email/sent",
    "/account/verify-email/test-key",
    "/account/password/reset",
    "/account/password/reset/key/test-key",
  ])(
    "redirects auth route %s to /workspace in desktop mode",
    async (path) => {
      window.history.pushState({}, "", path);
      vi.spyOn(runtimeApi, "fetchRuntimeConfig").mockResolvedValue({
        desktopMode: true,
      });
      vi.spyOn(authApi, "getSession").mockResolvedValue({
        id: 1,
        email: "local_researcher@uceltic.local",
      });

      render(<App />);

      expect(await screen.findByTestId("document-area")).toBeInTheDocument();
      await waitFor(() => expect(window.location.pathname).toBe("/workspace"));
    },
  );

  it("redirects /account/profile to /history in desktop mode and shows Search History cleanly", async () => {
    window.history.pushState({}, "", "/account/profile");
    vi.spyOn(runtimeApi, "fetchRuntimeConfig").mockResolvedValue({
      desktopMode: true,
    });
    vi.spyOn(authApi, "getSession").mockResolvedValue({
      id: 1,
      email: "local_researcher@uceltic.local",
    });

    render(<App />);

    expect(
      await screen.findByRole("heading", { name: /search history/i }),
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe("/history");
    expect(screen.queryByLabelText(/current password/i)).not.toBeInTheDocument();
  });

  it("preserves web LandingPage and EntryNotice when desktop_mode is false", async () => {
    window.history.pushState({}, "", "/");
    vi.spyOn(runtimeApi, "fetchRuntimeConfig").mockResolvedValue({
      desktopMode: false,
    });
    vi.spyOn(authApi, "getSession").mockResolvedValue(null);

    render(<App />);

    expect(
      await screen.findByRole("link", { name: /continue as a visitor/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/we record your activity while using it/i),
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe("/");
  });

  it("renders FeedbackButton on /workspace in web mode only after runtime resolves", async () => {
    window.history.pushState({}, "", "/workspace");
    let resolveRuntime!: (value: { desktopMode: boolean }) => void;
    vi.spyOn(runtimeApi, "fetchRuntimeConfig").mockReturnValue(
      new Promise((resolve) => {
        resolveRuntime = resolve;
      }),
    );
    vi.spyOn(authApi, "getSession").mockResolvedValue(null);

    render(<App />);

    expect(screen.queryByRole("button", { name: /feedback/i })).not.toBeInTheDocument();

    resolveRuntime({ desktopMode: false });

    expect(await screen.findByRole("button", { name: /feedback/i })).toBeInTheDocument();
  });
});
