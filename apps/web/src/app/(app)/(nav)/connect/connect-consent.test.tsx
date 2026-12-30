import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import type { ConnectView } from "./actions";

type ConsentResult =
  { data: { url?: string }; error: null } | { data: null; error: { message?: string } };

const consent = mock.fn<(body: { accept: boolean }) => Promise<ConsentResult>>();

// jsdom can follow a link to a place on the page it is already on, and
// nothing else, so the app's address in these cases is one.
const backToApp = (mark: string) => `${window.location.href.split("#")[0]}#${mark}`;

const VIEW: ConnectView = {
  app: { name: "Test App", address: "app.example.test" },
  scopes: [{ scope: "stories:read", text: "Read your own stories." }],
  refusal: null,
};

let ConnectConsent: typeof import("./connect-consent").ConnectConsent;

describe("ConnectConsent", () => {
  before(async () => {
    mock.module("@/lib/auth-client", {
      namedExports: { authClient: { oauth2: { consent } } },
    });
    ({ ConnectConsent } = await import("./connect-consent"));
  });

  beforeEach(() => {
    consent.mock.resetCalls();
    window.location.hash = "";
  });

  it("names the app, where it is served from and what it asks for", () => {
    renderWithProviders(<ConnectConsent view={VIEW} />);

    expect(screen.getByRole("heading", { name: /Test App/ })).toBeInTheDocument();
    expect(screen.getByText("app.example.test")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("sends a yes on Allow and goes where Better Auth says", async () => {
    consent.mock.mockImplementationOnce(async () => ({
      data: { url: backToApp("allowed") },
      error: null,
    }));
    const user = userEvent.setup();
    renderWithProviders(<ConnectConsent view={VIEW} />);

    await user.click(screen.getByRole("button", { name: "Allow" }));

    await waitFor(() => expect(window.location.hash).toBe("#allowed"));
    expect(consent.mock.calls[0].arguments[0]).toEqual({ accept: true });
  });

  it("sends a no on Deny and goes where Better Auth says", async () => {
    consent.mock.mockImplementationOnce(async () => ({
      data: { url: backToApp("denied") },
      error: null,
    }));
    const user = userEvent.setup();
    renderWithProviders(<ConnectConsent view={VIEW} />);

    await user.click(screen.getByRole("button", { name: "Deny" }));

    await waitFor(() => expect(window.location.hash).toBe("#denied"));
    expect(consent.mock.calls[0].arguments[0]).toEqual({ accept: false });
  });

  it("offers an account that may not connect an app only Deny, and says why", () => {
    renderWithProviders(<ConnectConsent view={{ ...VIEW, refusal: "Not for this account." }} />);

    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    expect(screen.getByRole("button", { name: "Deny" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("shows a refused answer and lets the person try again", async () => {
    consent.mock.mockImplementationOnce(async () => ({
      data: null,
      error: { message: "Refused." },
    }));
    const user = userEvent.setup();
    renderWithProviders(<ConnectConsent view={VIEW} />);

    await user.click(screen.getByRole("button", { name: "Allow" }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Allow" })).toBeEnabled();
    expect(window.location.hash).toBe("");
  });
});
