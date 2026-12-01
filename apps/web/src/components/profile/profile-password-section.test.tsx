import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { Toaster, toaster } from "@/components/ui/toaster";

type AuthResult = { data: Record<string, unknown> | null; error: { message?: string } | null };

const changePassword = mock.fn<(options: Record<string, unknown>) => Promise<AuthResult>>(
  async () => ({ data: { token: "t" }, error: null }),
);
const requestPasswordReset = mock.fn<(options: Record<string, unknown>) => Promise<AuthResult>>(
  async () => ({ data: { status: true }, error: null }),
);

let ProfilePasswordSection: typeof import("./profile-password-section").ProfilePasswordSection;

const EMAIL = "ada@example.test";

function render(hasPassword: boolean) {
  renderWithProviders(
    <>
      <ProfilePasswordSection email={EMAIL} hasPassword={hasPassword} />
      <Toaster />
    </>,
  );
}

describe("ProfilePasswordSection", () => {
  before(async () => {
    mock.module("@/lib/auth-client", { namedExports: { changePassword, requestPasswordReset } });
    ({ ProfilePasswordSection } = await import("./profile-password-section"));
  });

  beforeEach(() => {
    changePassword.mock.resetCalls();
    requestPasswordReset.mock.resetCalls();
  });

  afterEach(() => {
    act(() => toaster.remove());
    cleanup();
  });

  it("changes the password, signing out the other devices unless told not to, and empties the form", async () => {
    const user = userEvent.setup();
    render(true);

    await user.type(screen.getByLabelText(/current password/i), "the-old-one");
    await user.type(screen.getByLabelText(/^new password/i), "a-new-password");
    await user.click(screen.getByRole("button", { name: "Change password" }));

    await waitFor(() => expect(changePassword.mock.callCount()).toBe(1));
    expect(changePassword.mock.calls[0].arguments[0]).toEqual({
      currentPassword: "the-old-one",
      newPassword: "a-new-password",
      revokeOtherSessions: true,
    });
    await waitFor(() => expect(screen.getByLabelText(/current password/i)).toHaveValue(""));
    expect(screen.getByLabelText(/^new password/i)).toHaveValue("");

    await user.type(screen.getByLabelText(/current password/i), "a-new-password");
    await user.type(screen.getByLabelText(/^new password/i), "another-password");
    await user.click(screen.getByRole("checkbox", { name: /sign out my other devices/i }));
    await user.click(screen.getByRole("button", { name: "Change password" }));

    await waitFor(() => expect(changePassword.mock.callCount()).toBe(2));
    expect(changePassword.mock.calls[1].arguments[0]).toMatchObject({ revokeOtherSessions: false });
  });

  it("says when Better Auth refuses the current password, and keeps what was typed", async () => {
    const user = userEvent.setup();
    changePassword.mock.mockImplementationOnce(async () => ({
      data: null,
      error: { message: "Invalid password" },
    }));
    render(true);

    await user.type(screen.getByLabelText(/current password/i), "not-it");
    await user.type(screen.getByLabelText(/^new password/i), "a-new-password");
    await user.click(screen.getByRole("button", { name: "Change password" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid password");
    expect(screen.getByLabelText(/^new password/i)).toHaveValue("a-new-password");
  });

  it("refuses a short new password without asking", async () => {
    const user = userEvent.setup();
    render(true);

    await user.type(screen.getByLabelText(/current password/i), "the-old-one");
    await user.type(screen.getByLabelText(/^new password/i), "short");
    await user.click(screen.getByRole("button", { name: "Change password" }));

    expect(await screen.findByText(/at least/)).toBeInTheDocument();
    expect(changePassword.mock.callCount()).toBe(0);
  });

  it("mails a reset link for a password forgotten while signed in", async () => {
    const user = userEvent.setup();
    render(true);

    await user.click(screen.getByRole("button", { name: "Mail me a link to reset it" }));

    await waitFor(() => expect(requestPasswordReset.mock.callCount()).toBe(1));
    expect(requestPasswordReset.mock.calls[0].arguments[0]).toEqual({
      email: EMAIL,
      redirectTo: "/reset-password",
    });
    expect(await screen.findByRole("status")).toBeInTheDocument();
  });

  it("offers an account with no password a link to set one, and no form", async () => {
    const user = userEvent.setup();
    render(false);

    expect(screen.queryByLabelText(/current password/i)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Mail me a link to set one" }));

    await waitFor(() => expect(requestPasswordReset.mock.callCount()).toBe(1));
    expect(await screen.findByRole("status")).toBeInTheDocument();
  });
});
