/**
 * The Swagger page fetches the spec, loads Swagger UI from the hub's own
 * files and hands it a configuration. What a reader depends on: "Try it out"
 * goes to the hub the page is served from, the roles are shown, and a spec
 * that cannot be fetched is said so instead of leaving a spinner (#1074).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

vi.mock("@/components/docs/DocsLastUpdated", () => ({
  DocsLastUpdated: () => null,
}));

import ApiPage from "@/app/docs/developer/api/page";

type Config = {
  url: string;
  showExtensions: boolean;
  tryItOutEnabled: boolean;
  domNode: HTMLElement;
  responseInterceptor: (res: { url?: string; text?: unknown }) => {
    text?: unknown;
  };
};

const SPEC = `openapi: 3.1.0
servers:
  - url: https://ehds.mabu.red
    description: Azure demo
paths: {}
`;

const swagger = vi.fn();

describe("the Swagger page", () => {
  beforeEach(() => {
    swagger.mockReset();
    vi.stubGlobal(
      "SwaggerUIBundle",
      Object.assign(swagger, { presets: { apis: "apis" } }),
    );
    vi.stubGlobal("SwaggerUIStandalonePreset", "standalone");
    // jsdom does not load scripts: report each one as loaded.
    const append = document.body.appendChild.bind(document.body);
    vi.spyOn(document.body, "appendChild").mockImplementation((node) => {
      const added = append(node);
      if (node instanceof HTMLScriptElement) {
        queueMicrotask(() => node.onload?.(new Event("load")));
      }
      return added;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.querySelectorAll("script").forEach((s) => s.remove());
  });

  async function configuration(): Promise<Config> {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(SPEC)),
    );
    render(<ApiPage />);
    await waitFor(() => expect(swagger).toHaveBeenCalledTimes(1));
    return swagger.mock.calls[0][0] as Config;
  }

  it("renders the hub's own spec, with each operation's roles", async () => {
    const config = await configuration();
    expect(config.url).toBe("/openapi.yaml");
    expect(config.showExtensions).toBe(true);
    expect(config.tryItOutEnabled).toBe(true);
    expect(config.domNode).toBe(document.getElementById("swagger-ui"));
    await waitFor(() =>
      expect(screen.queryByText(/Loading Swagger UI/)).toBeNull(),
    );
  });

  it("puts the hub it is served from before the spec's servers", async () => {
    const { responseInterceptor } = await configuration();
    const text = String(
      responseInterceptor({ url: "/openapi.yaml", text: SPEC }).text,
    );
    const here = text.indexOf(window.location.origin);
    expect(here).toBeGreaterThan(-1);
    expect(here).toBeLessThan(text.indexOf("https://ehds.mabu.red"));
  });

  it("leaves the answer of a tried request alone", async () => {
    const { responseInterceptor } = await configuration();
    expect(responseInterceptor({ url: "/api/health", text: SPEC }).text).toBe(
      SPEC,
    );
  });

  it("says so when the spec cannot be fetched", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 503 })),
    );
    render(<ApiPage />);
    expect(
      await screen.findByText("Swagger UI failed to load"),
    ).toBeInTheDocument();
    expect(screen.getByText(/HTTP 503/)).toBeInTheDocument();
    expect(swagger).not.toHaveBeenCalled();
  });
});
