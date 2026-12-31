/*
 * Copyright (c) 2026 Sopra Steria SE and others
 *
 * This program and the accompanying materials are made available under the
 * terms of the Apache License, Version 2.0 which is available at
 * https://www.apache.org/licenses/LICENSE-2.0.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Picking a user must lead to that user's sign-in.
 *
 * Keycloak ignores login_hint while its own session is alive: it signs the
 * session's user in again without a word. A hub session can end before the
 * Keycloak one, so whoever then picked "researcher" was edcadmin again. With
 * prompt=login Keycloak always shows who is signing in.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

const mockSignIn = vi.fn();
const mockSignOut = vi.fn();
const mockUseSession = vi.fn();

vi.mock("next-auth/react", () => ({
  useSession: () => mockUseSession(),
  signIn: (...args: unknown[]) => mockSignIn(...args),
  signOut: (...args: unknown[]) => mockSignOut(...args),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/",
}));

import SignInPage from "@/app/auth/signin/page";
import SwitchPage from "@/app/auth/switch/page";
import { DemoPersonaCards } from "@/components/DemoPersonaCards";
import { PersonaJourneyCards } from "@/components/PersonaJourneyCards";
import UserMenu from "@/components/UserMenu";

const asked = (username: string) => ({ login_hint: username, prompt: "login" });

describe("signing in as a picked user", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    mockUseSession.mockReturnValue({ data: null, status: "unauthenticated" });
  });

  it("asks Keycloak for that user from the menu", () => {
    render(<UserMenu />);
    fireEvent.click(screen.getByText("Sign in"));
    fireEvent.click(screen.getByText("researcher"));
    expect(mockSignIn).toHaveBeenCalledWith(
      "keycloak",
      { callbackUrl: expect.any(String) },
      asked("researcher"),
    );
  });

  it("asks Keycloak for that user from the sign-in page's cards", () => {
    render(<SignInPage />);
    fireEvent.click(
      screen.getByRole("button", { name: /^researcher PharmaCo/ }),
    );
    expect(mockSignIn).toHaveBeenCalledWith(
      "keycloak",
      { callbackUrl: expect.any(String) },
      asked("researcher"),
    );
  });

  it("asks Keycloak for that user from the start page's user cards", () => {
    render(<DemoPersonaCards />);
    fireEvent.click(
      screen.getByRole("listitem", { name: /^Sign in as researcher,/ }),
    );
    expect(mockSignIn).toHaveBeenCalledWith(
      "keycloak",
      { callbackUrl: expect.any(String) },
      asked("researcher"),
    );
  });

  it("asks Keycloak for that user from each journey card", () => {
    render(<PersonaJourneyCards />);
    for (const button of screen.getAllByRole("button", {
      name: /sign in & start/i,
    })) {
      fireEvent.click(button);
    }
    expect(mockSignIn.mock.calls.map((call) => call[2])).toEqual(
      ["patient1", "researcher", "clinicuser", "regulator", "edcadmin"].map(
        asked,
      ),
    );
  });

  it("asks Keycloak for the user the switch page was given", () => {
    sessionStorage.setItem("switch_to_user", "researcher");
    render(<SwitchPage />);
    expect(mockSignIn).toHaveBeenCalledWith(
      "keycloak",
      { callbackUrl: "/" },
      asked("researcher"),
    );
    expect(sessionStorage.getItem("switch_to_user")).toBeNull();
  });

  it("keeps the picked user when the Keycloak address is not known yet", () => {
    mockUseSession.mockReturnValue({
      data: {
        user: { name: "edcadmin", email: "edcadmin@edc.demo" },
        roles: ["EDC_ADMIN"],
      },
      status: "authenticated",
    });
    render(<UserMenu />);
    fireEvent.click(screen.getByRole("button", { name: /edcadmin/ }));
    const row = screen
      .getAllByRole("button")
      .find((button) => within(button).queryByText("researcher"));
    fireEvent.click(row!);
    // Only the hub's own session ends here; Keycloak's lives on, so the switch
    // page has to know whom to ask for.
    expect(mockSignOut).toHaveBeenCalledWith({ callbackUrl: "/auth/switch" });
    expect(sessionStorage.getItem("switch_to_user")).toBe("researcher");
  });

  it("leaves the plain sign-in button to Keycloak's session", () => {
    render(<SignInPage />);
    fireEvent.click(
      screen.getByRole("button", { name: "Sign in with Keycloak" }),
    );
    expect(mockSignIn.mock.calls[0]).toHaveLength(2);
  });
});
