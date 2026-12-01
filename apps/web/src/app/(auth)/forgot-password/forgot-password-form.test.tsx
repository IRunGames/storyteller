import { afterEach, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";

type AuthResult = { data: Record<string, unknown> | null; error: { message?: string } | null };

const requestPasswordReset = mock.fn<(options: Record<string, unknown>) => Promise<AuthResult>>(
  async () => ({ data: { status: true }, error: null }),
);

let ForgotPasswordForm: typeof import("./forgot-password-form").ForgotPasswordForm;

describe("ForgotPasswordForm", () => {
  before(async () => {
    mock.module("@/lib/auth-client", { namedExports: { requestPasswordReset } });
    ({ ForgotPasswordForm } = await import("./forgot-password-form"));
  });

  beforeEach(() => requestPasswordReset.mock.resetCalls());
  afterEach(cleanup);

  it("asks Better Auth to mail a link that opens the reset page, still headed where it was", async () => {
    const user = userEvent.setup();
    renderWithProviders(<ForgotPasswordForm redirectTo="/stories/7/table" />);

    await user.type(screen.getByLabelText(/email/i), " ada@example.test ");
    await user.click(screen.getByRole("button", { name: "Mail me a link" }));

    await waitFor(() => expect(requestPasswordReset.mock.callCount()).toBe(1));
    expect(requestPasswordReset.mock.calls[0].arguments[0]).toEqual({
      email: "ada@example.test",
      redirectTo: "/reset-password?redirectTo=%2Fstories%2F7%2Ftable",
    });
    // The same answer whether or not the address has an account.
    expect(await screen.findByRole("status")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mail me a link" })).toBeNull();
  });

  it("refuses an address that is not one, without asking", async () => {
    const user = userEvent.setup();
    renderWithProviders(<ForgotPasswordForm redirectTo="/home" />);

    await user.type(screen.getByLabelText(/email/i), "not-an-address");
    await user.click(screen.getByRole("button", { name: "Mail me a link" }));

    expect(await screen.findByText("Please enter a valid email.")).toBeInTheDocument();
    expect(requestPasswordReset.mock.callCount()).toBe(0);
  });

  it("says when Better Auth refuses, and keeps the form", async () => {
    const user = userEvent.setup();
    requestPasswordReset.mock.mockImplementationOnce(async () => ({
      data: null,
      error: { message: "Too many requests. Please try again later." },
    }));
    renderWithProviders(<ForgotPasswordForm redirectTo="/home" />);

    await user.type(screen.getByLabelText(/email/i), "ada@example.test");
    await user.click(screen.getByRole("button", { name: "Mail me a link" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests");
    expect(screen.getByRole("button", { name: "Mail me a link" })).toBeInTheDocument();
  });

  it("links back to sign in, still headed where it was", () => {
    renderWithProviders(<ForgotPasswordForm redirectTo="/stories/7/table" />);
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/login?redirectTo=%2Fstories%2F7%2Ftable",
    );
  });
});
