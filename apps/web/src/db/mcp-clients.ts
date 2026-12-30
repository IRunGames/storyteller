// The one AI app whose client row we make ourselves: the Gemini CLI
// (lib/mcp-config.ts). Every other app's row is made by Better Auth from the
// metadata document the app publishes.
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { GEMINI_CLI_CLIENT_ID, MCP_SCOPES, mcpResource } from "@/lib/mcp-config";

/**
 * Where the Gemini CLI takes the code: a listener on the person's own
 * machine, on a port it picks afresh each time. The row names no port, and
 * Better Auth matches a loopback address of a native app whatever its port
 * (RFC 8252), so the CLI needs no fixed one.
 */
const REDIRECT_URIS = ["http://localhost/oauth/callback", "http://127.0.0.1/oauth/callback"];

/**
 * Makes sure the Gemini CLI's client row exists and is linked to this
 * deployment's MCP endpoint, which the authorization server asks of every
 * client before it starts a sign-in. Called as a sign-in by that client
 * begins (lib/auth.ts), and does nothing once both are there.
 *
 * Not a migration, because the link names the endpoint's own address
 * (<BETTER_AUTH_URL>/api/mcp), which differs for every deployment and is a
 * row Better Auth makes when it starts.
 *
 * A public client: no secret, PKCE required of it as of every client, and
 * its redirect addresses are loopback only, so the code can go nowhere but
 * the machine of the person signing in.
 */
export async function ensureGeminiClient(): Promise<void> {
  const { oauthClient, oauthClientResource } = schema;
  const resource = mcpResource();
  await db.transaction(async (tx) => {
    const now = new Date();
    await tx
      .insert(oauthClient)
      .values({
        clientId: GEMINI_CLI_CLIENT_ID,
        name: "Gemini CLI",
        redirectUris: REDIRECT_URIS,
        tokenEndpointAuthMethod: "none",
        applicationType: "native",
        grantTypes: ["authorization_code", "refresh_token"],
        responseTypes: ["code"],
        scopes: [...MCP_SCOPES],
        disabled: false,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
    const [linked] = await tx
      .select({ id: oauthClientResource.id })
      .from(oauthClientResource)
      .where(
        and(
          eq(oauthClientResource.clientId, GEMINI_CLI_CLIENT_ID),
          eq(oauthClientResource.resourceId, resource),
        ),
      )
      .limit(1);
    if (!linked) {
      await tx
        .insert(oauthClientResource)
        .values({ clientId: GEMINI_CLI_CLIENT_ID, resourceId: resource, createdAt: now });
    }
  });
}
