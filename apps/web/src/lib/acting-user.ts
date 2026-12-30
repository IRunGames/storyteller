// Who a server action is acting for when it was not reached by a browser:
// the user an AI app's access token was issued for (docs/mcp.md). The MCP
// endpoint verifies the token, then runs its tools inside runAsUser(), and
// requireUser() (lib/authorize.ts) reads the user from here in place of the
// session cookie. Every action a tool calls then makes the checks it makes
// for that user in the browser.
//
// Nothing in a request can set this: it is not read from a header, a cookie
// or a body, only handed to runAsUser() by code. test/architecture.test.ts
// holds that the only such code is under app/api/mcp/.
import { AsyncLocalStorage } from "node:async_hooks";

export type ActingUser = {
  /** The token's subject: the id of the user the app acts for. */
  idUser: string;
  /** The app, as its token names it. */
  clientId: string;
  /** What the person allowed the app (lib/mcp-config.ts). */
  scopes: readonly string[];
};

const acting = new AsyncLocalStorage<ActingUser>();

/**
 * Runs `work`, and everything it awaits, as `user`. Two calls under way at
 * once, for two users, each see their own: the store follows the call, not
 * the process.
 */
export function runAsUser<T>(user: ActingUser, work: () => T): T {
  return acting.run(user, work);
}

/** The user the running code acts for, or undefined when a browser's session decides. */
export function actingUser(): ActingUser | undefined {
  return acting.getStore();
}
