import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { renderWithProviders } from "@/test/render";
import { pause } from "@/test/act";
import { mockNavigation, mockRouter } from "@/test/mocks";

type Credentials = { email: string; password: string };

type SignInResult =
  { data: Record<string, unknown>; error: null } | { data: null; error: { message?: string } };

const router = mockRouter();

const signIn = {
  email: mock.fn<(credentials: Credentials) => Promise<SignInResult>>(async () => ({
    data: {},
    error: null,
  })),
  social: mock.fn<(options: Record<string, unknown>) => Promise<SignInResult>>(async () => ({
    data: {},
    error: null,
  })),
};

// Static imports are hoisted, so the module under test can only be loaded
// after the mocks are registered — hence the dynamic import in `before`.
let LoginForm: typeof import("./login-form").LoginForm;

describe("LoginForm", () => {
  before(async () => {
    mockNavigation({ router });
    mock.module("@/lib/auth-client", { namedExports: { signIn } });

    ({ LoginForm } = await import("./login-form"));
  });

  beforeEach(() => {
    router.push.mock.resetCalls();
    router.refresh.mock.resetCalls();
    signIn.email.mock.resetCalls();
    signIn.social.mock.resetCalls();
  });

  it("asks for an email and a password", () => {
    renderWithProviders(<LoginForm redirectTo="/home" />);

    expect(screen.getByLabelText(/email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/password/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign in/i })).toBeInTheDocument();
  });

  it("shows About Storyteller, not yet in action", () => {
    renderWithProviders(<LoginForm redirectTo="/home" />);

    expect(screen.getByRole("button", { name: "About Storyteller" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("sends the typed credentials to better-auth", async () => {
    const user = userEvent.setup();
    renderWithProviders(<LoginForm redirectTo="/home" />);

    await user.type(screen.getByLabelText(/email/i), "gandalf@irun.games");
    await user.type(screen.getByLabelText(/password/i), "speak-friend");
    await user.click(screen.getByRole("button", { name: /sign in/i }));

    await waitFor(() => expect(signIn.email.mock.callCount()).toBe(1));
    expect(signIn.email.mock.calls[0].arguments[0]).toEqual({
      email: "gandalf@irun.games",
      password: "speak-friend",
    });
  });

  it("refuses a blank email without calling better-auth", async () => {
    const user = userEvent.setup();
    renderWithProviders(<LoginForm redirectTo="/home" />);

    await user.type(screen.getByLabelText(/password/i), "speak-friend");
    await user.click(screen.getByRole("button", { name: /sign in/i }));

    expect(await screen.findByText(/enter your email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/email/i)).toHaveAttribute("aria-invalid", "true");
    expect(signIn.email.mock.callCount()).toBe(0);
  });

  it("refuses a blank password without calling better-auth", async () => {
    const user = userEvent.setup();
    renderWithProviders(<LoginForm redirectTo="/home" />);

    await user.type(screen.getByLabelText(/email/i), "gandalf@irun.games");
    await user.click(screen.getByRole("button", { name: /sign in/i }));

    expect(await screen.findByText(/enter your password/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/password/i)).toHaveAttribute("aria-invalid", "true");
    expect(signIn.email.mock.callCount()).toBe(0);
  });

  it("clears a field's error once the user fills it in", async () => {
    const user = userEvent.setup();
    renderWithProviders(<LoginForm redirectTo="/home" />);

    await user.click(screen.getByRole("button", { name: /sign in/i }));
    await screen.findByText(/enter your email/i);

    await user.type(screen.getByLabelText(/email/i), "gandalf@irun.games");

    await waitFor(() => expect(screen.queryByText(/enter your email/i)).not.toBeInTheDocument());
    expect(screen.getByLabelText(/email/i)).not.toHaveAttribute("aria-invalid", "true");
  });

  it("shows the message better-auth returned when sign-in is refused", async () => {
    signIn.email.mock.mockImplementationOnce(async () => ({
      data: null,
      error: { message: "Invalid email or password" },
    }));

    const user = userEvent.setup();
    renderWithProviders(<LoginForm redirectTo="/home" />);

    await user.type(screen.getByLabelText(/email/i), "gandalf@irun.games");
    await user.type(screen.getByLabelText(/password/i), "wrong");
    await user.click(screen.getByRole("button", { name: /sign in/i }));

    expect(await screen.findByText("Invalid email or password")).toBeInTheDocument();
    expect(router.push.mock.callCount()).toBe(0);
  });

  it("lets the user try again after a refused attempt", async () => {
    signIn.email.mock.mockImplementationOnce(async () => ({
      data: null,
      error: { message: "Invalid email or password" },
    }));

    const user = userEvent.setup();
    renderWithProviders(<LoginForm redirectTo="/home" />);

    await user.type(screen.getByLabelText(/email/i), "gandalf@irun.games");
    await user.type(screen.getByLabelText(/password/i), "wrong");
    await user.click(screen.getByRole("button", { name: /sign in/i }));

    await screen.findByText("Invalid email or password");
    expect(screen.getByRole("button", { name: /sign in/i })).toBeEnabled();
  });

  it("falls back to its own wording when the error carries no message", async () => {
    signIn.email.mock.mockImplementationOnce(async () => ({
      data: null,
      error: {},
    }));

    const user = userEvent.setup();
    renderWithProviders(<LoginForm redirectTo="/home" />);

    await user.type(screen.getByLabelText(/email/i), "gandalf@irun.games");
    await user.type(screen.getByLabelText(/password/i), "wrong");
    await user.click(screen.getByRole("button", { name: /sign in/i }));

    expect(await screen.findByText(/could not sign you in/i)).toBeInTheDocument();
  });

  it("sends the user to the redirect target once signed in", async () => {
    const user = userEvent.setup();
    renderWithProviders(<LoginForm redirectTo="/play" />);

    await user.type(screen.getByLabelText(/email/i), "gandalf@irun.games");
    await user.type(screen.getByLabelText(/password/i), "speak-friend");
    await user.click(screen.getByRole("button", { name: /sign in/i }));

    await waitFor(() => expect(router.push.mock.callCount()).toBe(1));
    expect(router.push.mock.calls[0].arguments[0]).toBe("/play");
    // Layouts cached the signed-out session, so a refresh has to follow.
    expect(router.refresh.mock.callCount()).toBe(1);
  });

  it("leaves an AI app's sign-in to Better Auth, which is already taking the browser on", async () => {
    // Signing in from an app's authorization request: Better Auth answers
    // with where the request goes next and its client navigates there.
    signIn.email.mock.mockImplementationOnce(async () => ({
      data: { redirect: true, url: "/connect?client_id=app&sig=abc" },
      error: null,
    }));
    const user = userEvent.setup();
    renderWithProviders(<LoginForm redirectTo="/home" />);

    await user.type(screen.getByLabelText(/email/i), "gandalf@irun.games");
    await user.type(screen.getByLabelText(/password/i), "speak-friend");
    await user.click(screen.getByRole("button", { name: /sign in/i }));

    await waitFor(() => expect(signIn.email.mock.callCount()).toBe(1));
    // Long enough for a push to have been made, had the form made one.
    await pause(50);
    expect(router.push.mock.callCount()).toBe(0);
  });

  it("sends a Google sign-in that fails back here, still headed where it was", async () => {
    const user = userEvent.setup();
    renderWithProviders(<LoginForm redirectTo="/stories/7/table" />);

    await user.click(screen.getByRole("button", { name: "Continue with Google" }));

    await waitFor(() => expect(signIn.social.mock.callCount()).toBe(1));
    expect(signIn.social.mock.calls[0].arguments[0]).toEqual({
      provider: "google",
      callbackURL: "/stories/7/table",
      errorCallbackURL: "/login?redirectTo=%2Fstories%2F7%2Ftable",
    });
  });

  it("says why the visitor was sent back, until the form has something of its own to say", async () => {
    const user = userEvent.setup();
    signIn.email.mock.mockImplementationOnce(async () => ({
      data: null,
      error: { message: "Invalid email or password" },
    }));
    renderWithProviders(<LoginForm redirectTo="/home" authError="Google sign-in was cancelled." />);

    expect(screen.getByRole("alert")).toHaveTextContent("Google sign-in was cancelled.");

    await user.type(screen.getByLabelText(/email/i), "someone@example.test");
    await user.type(screen.getByLabelText(/password/i), "speak-friend");
    await user.click(screen.getByRole("button", { name: /sign in/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email or password");
  });

  it("links to Forgot password, still headed where it was", () => {
    renderWithProviders(<LoginForm redirectTo="/stories/7/table" />);
    expect(screen.getByRole("link", { name: "Forgot password?" })).toHaveAttribute(
      "href",
      "/forgot-password?redirectTo=%2Fstories%2F7%2Ftable",
    );
  });

  it("says nothing when the visitor arrived with no error", () => {
    renderWithProviders(<LoginForm redirectTo="/home" />);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
