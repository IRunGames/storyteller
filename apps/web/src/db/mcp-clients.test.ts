// The Gemini CLI's own client row, against the real database: skipped when
// DATABASE_URL is unset. The row is the app's, not a fixture, so it is left
// in place: it is what a sign-in by that client would make anyway.
import { before, it } from "node:test";
import { expect } from "expect";
import { and, eq } from "drizzle-orm";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";
import { GEMINI_CLI_CLIENT_ID, isAllowedClient, mcpResource } from "@/lib/mcp-config";

let ensureGeminiClient: typeof import("./mcp-clients").ensureGeminiClient;
let db: Db;
let tables: Tables;

describeWithDb("the Gemini CLI's client", {}, (suite) => {
  before(async () => {
    ({ db, tables } = suite);
    ({ ensureGeminiClient } = await import("./mcp-clients"));
    // The link is to this deployment's endpoint, a row Better Auth makes as
    // it starts; a test database that has never served a sign-in lacks it.
    await db
      .insert(tables.oauthResource)
      .values({ identifier: mcpResource(), name: mcpResource() })
      .onConflictDoNothing();
  });

  it("is one of the apps let in", () => {
    expect(isAllowedClient(GEMINI_CLI_CLIENT_ID)).toBe(true);
    expect(isAllowedClient(`${GEMINI_CLI_CLIENT_ID}-2`)).toBe(false);
  });

  it("is made once, linked once to this deployment's endpoint, however often it is asked for", async () => {
    await ensureGeminiClient();
    await ensureGeminiClient();

    const clients = await db
      .select()
      .from(tables.oauthClient)
      .where(eq(tables.oauthClient.clientId, GEMINI_CLI_CLIENT_ID));
    const links = await db
      .select()
      .from(tables.oauthClientResource)
      .where(
        and(
          eq(tables.oauthClientResource.clientId, GEMINI_CLI_CLIENT_ID),
          eq(tables.oauthClientResource.resourceId, mcpResource()),
        ),
      );
    expect(clients).toHaveLength(1);
    expect(links).toHaveLength(1);
    // A public client that takes the code on the person's own machine only.
    expect(clients[0].clientSecret).toBeNull();
    expect(clients[0].tokenEndpointAuthMethod).toBe("none");
    for (const uri of clients[0].redirectUris) {
      expect(["localhost", "127.0.0.1"]).toContain(new URL(uri).hostname);
    }
  });
});
