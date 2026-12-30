// What the MCP endpoint does with a call once its access token has been
// verified (docs/mcp.md): the checks a token cannot carry, then the tools,
// run as the token's user.
import { createMcpHandler } from "@modelcontextprotocol/server";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { mcpAccess } from "@/db/mcp-access";
import { runAsUser } from "@/lib/acting-user";
import { appOrigin } from "@/lib/email";
import { isAllowedClient, mcpResource } from "@/lib/mcp-config";
import { APP_DISCONNECTED, MCP_BLOCKED, MCP_UNPAID } from "@/lib/messages";
import { buildServer } from "./server";

/**
 * The claims of a verified access token this endpoint reads: who it was
 * issued for, which app holds it, and what the person allowed.
 */
export type TokenClaims = { sub?: string; azp?: unknown; scope?: unknown; exp?: number };

// The SDK's handler: the 2026-07-28 protocol, and each 2025-era request
// answered by itself with no session kept ("stateless"), since Claude and
// ChatGPT still arrive on the older handshake at times. The response mode
// is left to the SDK: a tool's answer comes as one JSON body, and asking
// for that by name only makes the SDK print a warning as it starts.
const handler = createMcpHandler(() => buildServer(), { legacy: "stateless" });

/** Where an app reads which authorization server to send the person to. */
function resourceMetadataUrl(): string {
  return `${appOrigin()}/.well-known/oauth-protected-resource/api/mcp`;
}

/** A refusal in the shape an MCP client reads, as Better Auth's own are. */
function refusal(status: number, message: string, headers: Record<string, string> = {}): Response {
  return Response.json(
    { jsonrpc: "2.0", error: { code: -32000, message }, id: null },
    { status, headers },
  );
}

/**
 * Whether the person's yes to this app still stands. Disconnecting the app
 * (the profile's Connected apps tab) deletes it, and an access token already
 * issued is good for up to fifteen minutes more, so the token alone cannot
 * say; this is what makes Disconnect take effect on the app's next call.
 */
async function isConnected(idUser: string, clientId: string): Promise<boolean> {
  const [consent] = await db
    .select({ id: schema.oauthConsent.id })
    .from(schema.oauthConsent)
    .where(and(eq(schema.oauthConsent.userId, idUser), eq(schema.oauthConsent.clientId, clientId)))
    .limit(1);
  return consent !== undefined;
}

/**
 * Whether `idUser` may be acted for through this app now, which neither a
 * token nor an upload link can say for itself: the person's consent to the
 * app still exists, and the account may use the MCP server (db/mcp-access.ts:
 * active, not a guest, a paid storyteller or an administrator). Read on
 * every call, so a disconnect or a downgrade takes effect on the next.
 */
export async function mayActFor(
  idUser: string,
  clientId: string,
): Promise<{ ok: true } | { ok: false; status: 401 | 403; message: string }> {
  // An app off the list is acted for by nobody, whatever consent or token
  // it holds: the list is the gate, and this is its last check.
  if (!isAllowedClient(clientId) || !(await isConnected(idUser, clientId))) {
    return { ok: false, status: 401, message: APP_DISCONNECTED };
  }
  const access = await mcpAccess(idUser);
  if (access.ok) return { ok: true };
  return { ok: false, status: 403, message: access.reason === "unpaid" ? MCP_UNPAID : MCP_BLOCKED };
}

/**
 * Answers one MCP request whose token has been verified (signature, issuer,
 * audience, expiry: app/api/mcp/route.ts). In order:
 *
 * 1. The token names a user and an app, and that user's consent to that app
 *    still exists; otherwise 401, which sends the app to ask again.
 * 2. The account may use the MCP server now; otherwise 403 with the reason
 *    (both mayActFor's).
 * 3. The tools run as that user (lib/acting-user.ts), each checking its own
 *    scope and writing its call down (./tool.ts).
 */
export async function serveMcp(request: Request, claims: TokenClaims): Promise<Response> {
  const idUser = claims.sub;
  const clientId = typeof claims.azp === "string" ? claims.azp : undefined;
  const reconnect = {
    "WWW-Authenticate": `Bearer error="invalid_token", error_description="${APP_DISCONNECTED}", resource_metadata="${resourceMetadataUrl()}"`,
  };
  if (!idUser || !clientId) return refusal(401, APP_DISCONNECTED, reconnect);
  const may = await mayActFor(idUser, clientId);
  if (!may.ok) return refusal(may.status, may.message, may.status === 401 ? reconnect : {});

  const scopes = typeof claims.scope === "string" ? claims.scope.split(" ").filter(Boolean) : [];
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  return runAsUser({ idUser, clientId, scopes }, () =>
    handler.fetch(request, {
      authInfo: {
        token,
        clientId,
        scopes,
        expiresAt: claims.exp,
        resource: new URL(mcpResource()),
        resourceMetadataUrl: resourceMetadataUrl(),
      },
    }),
  );
}
