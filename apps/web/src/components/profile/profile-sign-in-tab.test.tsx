import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { mockNavigation, mockRouter } from "@/test/mocks";
import { profileReturnURL } from "@/lib/profile-return";

type AuthResult = { data: Record<string, unknown> | null; error: { message?: string } | null };

const sendVerificationEmail = mock.fn<(options: Record<string, unknown>) => Promise<AuthResult>>(
  async () => ({ data: { status: true }, error: null }),
);
// On success the real one sends the browser to Google, so the promise is
// left waiting, as the page would be while it goes.
const linkSocial = mock.fn<(options: Record<string, unknown>) => Promise<AuthResult>>(
  () => new Promise(() => {}),
);

let ProfileSignInTab: typeof import("./profile-sign-in-tab").ProfileSignInTab;

const EMAIL = "ada@example.test";

function render(props: { emailVerified?: boolean; hasGoogle?: boolean; notice?: string | null }) {
  renderWithProviders(
    <ProfileSignInTab
      email={EMAIL}
      emailVerified={props.emailVerified ?? false}
      hasGoogle={props.hasGoogle ?? false}
      hasPassword
      notice={props.notice ?? null}
    />,
  );
}

describe("ProfileSignInTab", () => {
  before(async () => {
    mockNavigation({ router: mockRouter(), pathname: "/stories/7" });
    mock.module("@/lib/auth-client", {
      namedExports: {
        sendVerificationEmail,
        linkSocial,
        // The Password section's; its own test file covers them.
        changePassword: mock.fn(),
        requestPasswordReset: mock.fn(),
      },
    });
    ({ ProfileSignInTab } = await import("./profile-sign-in-tab"));
  });

  beforeEach(() => {
    sendVerificationEmail.mock.resetCalls();
    linkSocial.mock.resetCalls();
  });

  afterEach(cleanup);

  it("mails an unverified email its link, which comes back to this page's Sign-in tab", async () => {
    const user = userEvent.setup();
    render({});

    await user.click(screen.getByRole("button", { name: "Send verification email" }));

    await waitFor(() => expect(sendVerificationEmail.mock.callCount()).toBe(1));
    expect(sendVerificationEmail.mock.calls[0].arguments[0]).toEqual({
      email: EMAIL,
      callbackURL: profileReturnURL("/stories/7", "verified"),
    });
    expect(await screen.findByRole("status")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send verification email" })).toBeNull();
  });

  it("says when the link could not be sent, and offers it again", async () => {
    const user = userEvent.setup();
    sendVerificationEmail.mock.mockImplementationOnce(async () => ({
      data: null,
      error: { message: "Too many requests. Please try again later." },
    }));
    render({});

    await user.click(screen.getByRole("button", { name: "Send verification email" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests");
    expect(screen.getByRole("button", { name: "Send verification email" })).toBeInTheDocument();
  });

  it("offers no link for an email already verified", () => {
    render({ emailVerified: true });
    expect(screen.queryByRole("button", { name: "Send verification email" })).toBeNull();
  });

  it("goes to Google to connect it, coming back to this page's Sign-in tab either way", async () => {
    const user = userEvent.setup();
    render({});
    const connect = screen.getByRole("button", { name: "Connect Google" });

    await user.click(connect);

    await waitFor(() => expect(linkSocial.mock.callCount()).toBe(1));
    expect(linkSocial.mock.calls[0].arguments[0]).toEqual({
      provider: "google",
      callbackURL: profileReturnURL("/stories/7", "connected"),
      errorCallbackURL: profileReturnURL("/stories/7"),
    });
    // The browser is on its way to Google; the button waits with it.
    expect(connect).toBeDisabled();
  });

  it("says when Google could not be reached, and offers it again", async () => {
    const user = userEvent.setup();
    linkSocial.mock.mockImplementationOnce(async () => ({
      data: null,
      error: { message: "Provider not found" },
    }));
    render({});

    await user.click(screen.getByRole("button", { name: "Connect Google" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Provider not found");
    expect(screen.getByRole("button", { name: "Connect Google" })).toBeEnabled();
  });

  it("offers no Connect Google once Google is connected", () => {
    render({ hasGoogle: true });
    expect(screen.queryByRole("button", { name: "Connect Google" })).toBeNull();
  });

  it("shows why the trip that opened it failed", () => {
    render({ notice: "Google sign-in was cancelled." });
    expect(screen.getByRole("alert")).toHaveTextContent("Google sign-in was cancelled.");
  });
});
