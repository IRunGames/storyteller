import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { clearToasts, settle } from "@/test/act";
import { mockNavigation, mockRouter } from "@/test/mocks";
import { Toaster } from "@/components/ui/toaster";

type AuthResult = {
  data: Record<string, unknown> | null;
  error: { message?: string; code?: string } | null;
};

const router = mockRouter();
const resetPassword = mock.fn<(options: Record<string, unknown>) => Promise<AuthResult>>(
  async () => ({ data: { status: true }, error: null }),
);

let ResetPasswordForm: typeof import("./reset-password-form").ResetPasswordForm;

function render(token: string | null, redirectTo = "/home") {
  renderWithProviders(
    <>
      <ResetPasswordForm token={token} redirectTo={redirectTo} />
      <Toaster />
    </>,
  );
}

describe("ResetPasswordForm", () => {
  before(async () => {
    mockNavigation({ router });
    mock.module("@/lib/auth-client", { namedExports: { resetPassword } });
    ({ ResetPasswordForm } = await import("./reset-password-form"));
  });

  beforeEach(() => {
    resetPassword.mock.resetCalls();
    router.push.mock.resetCalls();
    router.refresh.mock.resetCalls();
  });

  afterEach(() => {
    clearToasts();
    cleanup();
  });

  it("sets the new password with the link's token, then sends the visitor to sign in with it", async () => {
    const user = userEvent.setup();
    render("tok-123", "/stories/7/table");

    await user.type(screen.getByLabelText(/new password/i), "a-new-password");
    await user.click(screen.getByRole("button", { name: "Set password" }));

    await waitFor(() => expect(resetPassword.mock.callCount()).toBe(1));
    expect(resetPassword.mock.calls[0].arguments[0]).toEqual({
      newPassword: "a-new-password",
      token: "tok-123",
    });
    await waitFor(() => expect(router.push.mock.callCount()).toBe(1));
    expect(router.push.mock.calls[0].arguments[0]).toBe("/login?redirectTo=%2Fstories%2F7%2Ftable");
    expect(router.refresh.mock.callCount()).toBe(1);
  });

  it("refuses a password shorter than the minimum, without asking", async () => {
    const user = userEvent.setup();
    render("tok-123");

    await user.type(screen.getByLabelText(/new password/i), "short");
    await user.click(screen.getByRole("button", { name: "Set password" }));

    expect(await screen.findByText(/at least/)).toBeInTheDocument();
    expect(resetPassword.mock.callCount()).toBe(0);
  });

  it("says when the link was spent before the form was sent, and stays", async () => {
    const user = userEvent.setup();
    resetPassword.mock.mockImplementationOnce(async () => ({
      data: null,
      error: { code: "INVALID_TOKEN", message: "Invalid token" },
    }));
    render("tok-123");

    await user.type(screen.getByLabelText(/new password/i), "a-new-password");
    await user.click(screen.getByRole("button", { name: "Set password" }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(router.push.mock.callCount()).toBe(0);
    expect(screen.getByRole("link", { name: "Ask for a new link" })).toBeInTheDocument();
  });

  it("offers a new link instead of a form when the link did not work", async () => {
    render(null, "/stories/7/table");
    await settle();

    expect(screen.queryByLabelText(/new password/i)).toBeNull();
    expect(screen.getByRole("link", { name: "Ask for a new link" })).toHaveAttribute(
      "href",
      "/forgot-password?redirectTo=%2Fstories%2F7%2Ftable",
    );
  });
});
