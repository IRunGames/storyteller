import { describe, it } from "node:test";
import { expect } from "expect";
import { authErrorMessage } from "./auth-errors";
import { profileReturnURL, readProfileReturn } from "./profile-return";

describe("profileReturnURL and readProfileReturn", () => {
  it("reads back what a successful trip did", () => {
    const verified = new URL(profileReturnURL("/home", "verified"), "http://x");
    expect(verified.pathname).toBe("/home");
    expect(readProfileReturn(verified.search)).toEqual({ done: "verified", error: null });

    const connected = new URL(profileReturnURL("/stories/7", "connected"), "http://x");
    expect(connected.pathname).toBe("/stories/7");
    expect(readProfileReturn(connected.search)).toEqual({ done: "connected", error: null });
  });

  it("reads the error Better Auth adds, in words, over any done", () => {
    const failed = `?${new URL(profileReturnURL("/home"), "http://x").searchParams}&error=access_denied`;
    expect(readProfileReturn(failed)).toEqual({
      done: null,
      error: authErrorMessage("access_denied"),
    });

    const expired = `${new URL(profileReturnURL("/home", "verified"), "http://x").search}&error=TOKEN_EXPIRED`;
    expect(readProfileReturn(expired)).toEqual({
      done: null,
      error: authErrorMessage("token_expired"),
    });
  });

  it("is null for a page reached any other way", () => {
    expect(readProfileReturn("")).toBeNull();
    expect(readProfileReturn("?error=access_denied")).toBeNull();
    expect(readProfileReturn("?profile=systems")).toBeNull();
  });

  it("opens the tab with nothing to report for a done it does not know", () => {
    expect(readProfileReturn("?profile=sign-in&done=elsewhere")).toEqual({
      done: null,
      error: null,
    });
  });
});
