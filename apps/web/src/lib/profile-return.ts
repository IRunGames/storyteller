import { authErrorMessage } from "@/lib/auth-errors";

/**
 * The query that brings someone back from a round trip through Better Auth
 * (connecting Google, opening an email verification link) with their profile
 * open on its Sign-in tab, where what happened shows. The trip leaves the
 * page, so nothing in the browser remembers it was under way; the address
 * is all that comes back.
 */
const PARAM = "profile";
const VALUE = "sign-in";
const DONE = "done";

/** What the trip did when it worked: verified the email, or connected Google. */
export type ProfileReturnDone = "verified" | "connected";

/**
 * Where Better Auth sends someone back to: `path` with the profile open on
 * its Sign-in tab, and, as a success address, what was done. Better Auth
 * adds `&error=<code>` when it fails, to the error address or, for a
 * verification link, to this one.
 */
export function profileReturnURL(path: string, done?: ProfileReturnDone): string {
  const query = new URLSearchParams({ [PARAM]: VALUE });
  if (done) query.set(DONE, done);
  return `${path}?${query.toString()}`;
}

export type ProfileReturn = {
  /** What was done, when the trip worked. */
  done: ProfileReturnDone | null;
  /** What went wrong, in words (authErrorMessage), when it did not. */
  error: string | null;
};

/**
 * The trip that brought the page here, read off its query string, or null
 * when the page was reached any other way. An error outweighs a done: a
 * verification link that fails comes back to its success address with the
 * error added.
 */
export function readProfileReturn(search: string): ProfileReturn | null {
  const query = new URLSearchParams(search);
  if (query.get(PARAM) !== VALUE) return null;
  const error = authErrorMessage(query.get("error"));
  if (error) return { done: null, error };
  const done = query.get(DONE);
  return { done: done === "verified" || done === "connected" ? done : null, error: null };
}
