// Whether an account may use the MCP server (docs/mcp.md), asked in the two
// places that decide it: when the person is asked to let an AI app connect
// (lib/auth.ts and the /connect page) and on every call the app then makes
// (app/api/mcp). One function, so the two can never disagree.
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { DbUser } from "@/lib/authorize";
import { canUseMcp, isBlockedStatus } from "@/lib/user-types";

/**
 * Why an account is refused. `blocked` is an account that may not use the
 * app at all: gone, a guest, or held by a status (requireAccount refuses the
 * same ones). `unpaid` is an account in good standing of a type that is not
 * given the MCP server.
 */
export type McpRefusal = "blocked" | "unpaid";

export type McpAccess = { ok: true; user: DbUser } | { ok: false; reason: McpRefusal };

/**
 * The v_users row of `idUser` when the account may use the MCP server: it
 * exists, is not a guest, holds a status that allows the app, and is a paid
 * storyteller or an administrator (canUseMcp). Read afresh each time and
 * never cached, so a downgrade or a suspension takes effect on the app's
 * next call.
 */
export async function mcpAccess(idUser: string): Promise<McpAccess> {
  const [user] = await db.select().from(schema.vUsers).where(eq(schema.vUsers.id, idUser)).limit(1);
  if (!user || user.isAnonymous || isBlockedStatus(user.status)) {
    return { ok: false, reason: "blocked" };
  }
  if (!canUseMcp(user.idUserType)) return { ok: false, reason: "unpaid" };
  return { ok: true, user };
}

/**
 * Disconnects every AI app from an account: its consents go, and with them
 * every token the apps hold for it, in one transaction, as the profile's
 * Disconnect does for one app (sa_disconnectApp). Called when the account's
 * password is reset, or changed with its other devices signed out: whoever
 * could sign in before may have connected an app, and a refresh token would
 * otherwise outlast the password by thirty days. The MCP endpoint refuses a
 * token whose consent is gone, which cuts off an access token still inside
 * its fifteen minutes.
 */
export async function disconnectAllApps(idUser: string): Promise<void> {
  const { oauthConsent, oauthAccessToken, oauthRefreshToken } = schema;
  await db.transaction(async (tx) => {
    await tx.delete(oauthConsent).where(eq(oauthConsent.userId, idUser));
    // Access tokens first: one made from a refresh token points at it.
    await tx.delete(oauthAccessToken).where(eq(oauthAccessToken.userId, idUser));
    await tx.delete(oauthRefreshToken).where(eq(oauthRefreshToken.userId, idUser));
  });
}
