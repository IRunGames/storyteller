import { cache } from "react";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { actingUser } from "@/lib/acting-user";
import { getSession } from "@/lib/require-session";
import { isBlockedStatus, USER_TYPES } from "@/lib/user-types";

/**
 * The signed-in user as v_users has them: the s_users row with the name of
 * the account's type and its status beside it, so nothing downstream looks
 * the type up again.
 */
export type DbUser = typeof schema.vUsers.$inferSelect;

/** Thrown when an action is reached without a live session and active user. */
export class UnauthorizedError extends Error {
  constructor(message = "You need to be signed in to do that.") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

/**
 * The gate every server action passes through. A session cookie alone is not
 * enough: the user must still exist in `users` and hold a status that allows
 * the app (lib/user-types.ts), so a deleted, deactivated, suspended or
 * locked account cannot keep acting on a cookie that has not expired. The
 * session itself is not deleted when a status changes; the change takes
 * effect here, on the account's next request.
 *
 * Returns the database row, so callers use `user.id` from here and never an id
 * sent by the client.
 *
 * The session's lookup is wrapped in React's cache() like getSession(): the
 * Stories page runs three list actions in parallel and each one calls this,
 * which would otherwise be three identical `users` lookups per render.
 * Outside a React render cache() is a pass-through, so a server action
 * invoked on its own still re-checks.
 *
 * An AI app's call has no session: the MCP endpoint has verified its token
 * and runs the action inside runAsUser() (lib/acting-user.ts), and the user
 * is then the token's. That lookup is never cached, so nothing made for one
 * token's user can be handed to another's.
 */
export async function requireUser(): Promise<DbUser> {
  const acting = actingUser();
  return acting ? activeUser(acting.idUser) : sessionUser();
}

const sessionUser = cache(async function sessionUser(): Promise<DbUser> {
  const session = await getSession();
  if (!session) throw new UnauthorizedError();
  return activeUser(session.user.id);
});

/** The v_users row of `idUser`, refused when it is gone or its status blocks the app. */
async function activeUser(idUser: string): Promise<DbUser> {
  const [user] = await db.select().from(schema.vUsers).where(eq(schema.vUsers.id, idUser)).limit(1);
  if (!user || isBlockedStatus(user.status)) throw new UnauthorizedError();

  return user;
}

/**
 * The gate for every server action a guest must not reach: requireUser()
 * and then a refusal for an anonymous user, the guest who came in by a
 * story's join link (lib/auth.ts). A guest's pages only read the table they
 * joined, so a guest calling anything else has gone around those pages;
 * the few actions that serve them stay on requireUser(), and
 * test/guest-gate.test.ts names them.
 */
export async function requireAccount(): Promise<DbUser> {
  const user = await requireUser();
  if (user.isAnonymous) throw new UnauthorizedError("You need an account to do that.");
  return user;
}

/**
 * The gate for the administrators' tools behind the menu bar's wrench:
 * requireAccount() and then a refusal for any type short of Administrator.
 * Hiding the wrench only decides what is drawn; this is what refuses.
 */
export async function requireAdmin(): Promise<DbUser> {
  const user = await requireAccount();
  if (user.idUserType > USER_TYPES.administrator) {
    throw new UnauthorizedError("Only an administrator can do that.");
  }
  return user;
}
