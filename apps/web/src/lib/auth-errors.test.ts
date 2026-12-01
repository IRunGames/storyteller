import { describe, it } from "node:test";
import { expect } from "expect";
import { authErrorMessage } from "./auth-errors";

describe("authErrorMessage", () => {
  it("says nothing when there is no code", () => {
    expect(authErrorMessage(undefined)).toBeNull();
    expect(authErrorMessage(null)).toBeNull();
    expect(authErrorMessage("")).toBeNull();
    expect(authErrorMessage([])).toBeNull();
  });

  it("has words of its own for each code a person can act on", () => {
    const codes = [
      "account_not_linked",
      "access_denied",
      "email_does_not_match",
      "account_already_linked_to_different_user",
      "token_expired",
      "invalid_token",
    ];
    const messages = codes.map((code) => authErrorMessage(code));
    const fallback = authErrorMessage("something_else");
    expect(new Set(messages).size).toBe(codes.length);
    expect(messages).not.toContain(fallback);
  });

  it("reads the verification link's upper-case codes as the callback's lower-case ones", () => {
    expect(authErrorMessage("TOKEN_EXPIRED")).toBe(authErrorMessage("token_expired"));
    expect(authErrorMessage("INVALID_TOKEN")).toBe(authErrorMessage("invalid_token"));
  });

  it("gives any other code one general line, and never the code itself", () => {
    expect(authErrorMessage("state_not_found")).toBe(authErrorMessage("no_code"));
    expect(authErrorMessage("<script>")).not.toContain("<script>");
  });

  it("takes the first of a repeated parameter", () => {
    expect(authErrorMessage(["access_denied", "token_expired"])).toBe(
      authErrorMessage("access_denied"),
    );
  });
});
