"use server";

import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { auth } from "@/lib/auth";
import { requireAccount } from "@/lib/authorize";
import { appAddress, connectRequestFrom, scopeLines, type ScopeLine } from "@/lib/mcp-consent";
import { MCP_UNPAID } from "@/lib/messages";
import { canUseMcp } from "@/lib/user-types";

/** What the consent page shows about one request to connect. */
export type ConnectView = {
  /** The app as it names itself, and the host its client id is served from. */
  app: { name: string; address: string | null };
  /** What it asks for, in words. */
  scopes: ScopeLine[];
  /** Why this account cannot allow it, or null when it can. */
  refusal: string | null;
};

// An authorization request is a few hundred characters; the bound only
// keeps a made-up one from being hashed and parsed at any length.
const querySchema = z.string().min(1).max(8000);

/**
 * The request to connect that the consent page was opened with: which AI
 * app is asking, and for what. `query` is the page's own query string,
 * which Better Auth wrote and signed when it sent the person here.
 *
 * Null for a request that is not Better Auth's (the signature is checked
 * with its secret before anything is read from it, so the page never shows
 * an app or scopes someone typed into the address), one that has expired,
 * or one for an app that is unknown or disabled. The account is told, not
 * turned away, when it may not allow the app (canUseMcp): the page then
 * offers only Deny, and the yes is refused where it is posted (lib/auth.ts).
 */
export async function sa_getConnectRequest(query: unknown): Promise<ConnectView | null> {
  const user = await requireAccount();
  const parsed = querySchema.safeParse(query);
  if (!parsed.success) return null;

  const { secret } = await auth.$context;
  if (!(await verifyOAuthQueryParams(parsed.data, secret))) return null;
  const asked = connectRequestFrom(parsed.data);
  if (!asked) return null;

  const [client] = await db
    .select({ name: schema.oauthClient.name, disabled: schema.oauthClient.disabled })
    .from(schema.oauthClient)
    .where(eq(schema.oauthClient.clientId, asked.clientId))
    .limit(1);
  if (!client || client.disabled) return null;

  const address = appAddress(asked.clientId);
  return {
    // An app that gave no name is called by where it is served from.
    app: { name: client.name?.trim() || address || "An app", address },
    scopes: scopeLines(asked.scopes),
    refusal: canUseMcp(user.idUserType) ? null : MCP_UNPAID,
  };
}
