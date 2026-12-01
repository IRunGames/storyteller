/**
 * The codes Better Auth puts in `?error=` when it sends someone back, which a
 * person can do something about, and what to tell them. Lower case, as the
 * OAuth callback sends them; the email verification link sends its codes in
 * upper case (TOKEN_EXPIRED), so a code is lowered before it is looked up.
 */
const MESSAGES: Record<string, string> = {
  // A Google sign-in for an email that already has an account with a
  // password, refused because that email has not been verified: Better Auth
  // will not join a Google account to an account whose email nobody has
  // proved they own (requireLocalEmailVerified). docs/auth.md has the why.
  account_not_linked:
    "This email already has an account with a password. Sign in with your password. To use Google as well, verify your email or connect Google from the Sign-in tab of your profile.",
  // Google's own code for Cancel on its consent screen.
  access_denied: "Google sign-in was cancelled.",
  email_does_not_match:
    "That Google account is under a different email. Connect one under this account's email.",
  account_already_linked_to_different_user:
    "That Google account is already connected to another Storyteller account.",
  token_expired:
    "That verification link has expired. Send a new one from the Sign-in tab of your profile.",
  invalid_token:
    "That verification link does not work. Send a new one from the Sign-in tab of your profile.",
};

const FALLBACK = "That did not go through. Try again.";

/**
 * What to say to someone a Better Auth redirect brought back with
 * `?error=<code>`: a Google sign-in or sign-up that did not finish, a Google
 * account that could not be connected, or a verification link that did not
 * work. Better Auth's own error page would show the bare code, so each code
 * here is said in words, and any other gets a general line. The code arrives
 * in a query string, so it is only ever looked up, never shown. Null when
 * there is no code.
 */
export function authErrorMessage(code: string | string[] | undefined | null): string | null {
  const value = Array.isArray(code) ? code[0] : code;
  if (!value) return null;
  return MESSAGES[value.toLowerCase()] ?? FALLBACK;
}
