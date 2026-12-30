import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { Toaster } from "@/components/ui/toaster";
import { clearToasts } from "@/test/act";
import { renderWithProviders } from "@/test/render";
import type { ConnectedApp, DisconnectAppResult } from "./actions";

const APPS: ConnectedApp[] = [
  {
    idConsent: "01a2c268-87f4-7d99-bb70-000000000001",
    name: "First App",
    address: "first.example.test",
    scopes: [{ scope: "stories:read", text: "Read your own stories." }],
    connectedAt: new Date("2026-12-01T12:00:00Z"),
    lastUsedAt: new Date("2026-12-02T12:00:00Z"),
  },
  {
    idConsent: "01a2c268-87f4-7d99-bb70-000000000002",
    name: "Second App",
    address: null,
    scopes: [],
    connectedAt: null,
    lastUsedAt: null,
  },
];

const sa_listConnectedApps = mock.fn(async (): Promise<ConnectedApp[]> => APPS);
const sa_disconnectApp = mock.fn(async (_id: unknown): Promise<DisconnectAppResult> => ({
  ok: true,
}));

let ProfileConnectedAppsTab: typeof import("./profile-connected-apps-tab").ProfileConnectedAppsTab;

describe("ProfileConnectedAppsTab", () => {
  before(async () => {
    mock.module("./actions", { namedExports: { sa_listConnectedApps, sa_disconnectApp } });
    ({ ProfileConnectedAppsTab } = await import("./profile-connected-apps-tab"));
  });

  beforeEach(() => {
    sa_listConnectedApps.mock.resetCalls();
    sa_listConnectedApps.mock.mockImplementation(async () => APPS);
    sa_disconnectApp.mock.resetCalls();
    sa_disconnectApp.mock.mockImplementation(async () => ({ ok: true }));
  });

  afterEach(clearToasts);

  it("lists each connected app", async () => {
    renderWithProviders(<ProfileConnectedAppsTab />);

    const items = await screen.findAllByRole("listitem");
    expect(within(items[0]).getByText("First App")).toBeInTheDocument();
    expect(screen.getByText("Second App")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Disconnect app" })).toHaveLength(2);
  });

  it("asks before disconnecting, then disconnects that app and drops it from the list", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <>
        <ProfileConnectedAppsTab />
        <Toaster />
      </>,
    );
    await screen.findByText("First App");

    await user.click(screen.getAllByRole("button", { name: "Disconnect app" })[0]);
    // Nothing is sent until the question is answered.
    const confirm = await screen.findByRole("button", { name: "Disconnect" });
    expect(sa_disconnectApp.mock.callCount()).toBe(0);
    await user.click(confirm);

    await waitFor(() => expect(screen.queryByText("First App")).toBeNull());
    expect(sa_disconnectApp.mock.calls[0].arguments[0]).toBe(APPS[0].idConsent);
    expect(screen.getByText("Second App")).toBeInTheDocument();
    expect(await screen.findByRole("status")).toBeInTheDocument();
  });

  it("keeps the app listed and shows the refusal when disconnecting is refused", async () => {
    sa_disconnectApp.mock.mockImplementation(async () => ({ ok: false, error: "Refused." }));
    const user = userEvent.setup();
    renderWithProviders(<ProfileConnectedAppsTab />);
    await screen.findByText("First App");

    await user.click(screen.getAllByRole("button", { name: "Disconnect app" })[0]);
    await user.click(await screen.findByRole("button", { name: "Disconnect" }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("First App")).toBeInTheDocument();
  });

  it("says so when no app is connected", async () => {
    sa_listConnectedApps.mock.mockImplementation(async () => []);
    renderWithProviders(<ProfileConnectedAppsTab />);

    await waitFor(() => expect(sa_listConnectedApps.mock.callCount()).toBe(1));
    await waitFor(() =>
      expect(screen.queryAllByRole("button", { name: "Disconnect app" })).toHaveLength(0),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says so when the list cannot be loaded", async () => {
    sa_listConnectedApps.mock.mockImplementation(async () => {
      throw new Error("down");
    });
    renderWithProviders(<ProfileConnectedAppsTab />);

    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});
