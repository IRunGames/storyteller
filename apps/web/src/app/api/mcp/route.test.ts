// The MCP endpoint whole, against the real database and the app's own
// signing key; skipped when DATABASE_URL is unset. Every account is a test
// user of this file, and the app is one no real app is served from.
import { after, before, beforeEach, it } from "node:test";
import { expect } from "expect";
import { and, eq } from "drizzle-orm";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";
import {
  connectApp,
  mintToken,
  removeMcpClient,
  TEST_MCP_CLIENT,
  toolReply,
  toolRequest,
} from "@/test/mcp";
import { USER_TYPES } from "@/lib/user-types";

/** An app's client id published somewhere the list of apps does not name. */
const UNLISTED_CLIENT = "https://mcp-tests-unlisted.example.test/client.json";

let POST: typeof import("./route").POST;
let db: Db;
let tables: Tables;
let storyteller = "";
let story = 0;

describeWithDb("the MCP endpoint", {}, (suite) => {
  /** A test user of the given type, connected to the test app. */
  async function account(
    name: string,
    idUserType: number,
    more: { status?: string; isAnonymous?: boolean } = {},
  ) {
    const id = await suite.makeUser(`api-mcp-route-${name}@example.test`);
    await db
      .update(tables.user)
      .set({ idUserType, ...more })
      .where(eq(tables.user.id, id));
    await connectApp(db, tables, id);
    return id;
  }

  const calls = (idUser: string) =>
    db
      .select({
        tool: tables.mcpToolCalls.tool,
        outcome: tables.mcpToolCalls.outcome,
        idStory: tables.mcpToolCalls.idStory,
        clientId: tables.mcpToolCalls.clientId,
      })
      .from(tables.mcpToolCalls)
      .where(eq(tables.mcpToolCalls.idCreatedByUser, idUser))
      .orderBy(tables.mcpToolCalls.idMcpToolCall);

  before(async () => {
    ({ db, tables } = suite);
    await removeMcpClient(db, tables);
    ({ POST } = await import("./route"));
    storyteller = await account("storyteller", USER_TYPES.paidStoryteller);
    const [made] = await db
      .insert(tables.stories)
      .values({ title: "MCP route fixture", idCreatedByUser: storyteller })
      .returning({ id: tables.stories.idStory });
    story = made.id;
  });

  beforeEach(async () => {
    // No browser session anywhere here: whoever a tool acts for, it is the token's user.
    suite.caller = "";
    await db.delete(tables.mcpToolCalls).where(eq(tables.mcpToolCalls.clientId, TEST_MCP_CLIENT));
  });

  after(async () => {
    if (!db) return;
    if (story) await db.delete(tables.stories).where(eq(tables.stories.idStory, story));
    await removeMcpClient(db, tables);
  });

  it("sends a call with no token to sign in, naming where to find out how", async () => {
    const response = await POST(toolRequest(null, "list_stories"));

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain(
      "/.well-known/oauth-protected-resource/api/mcp",
    );
  });

  it("refuses a token issued for another endpoint", async () => {
    const token = await mintToken({
      idUser: storyteller,
      audience: "https://elsewhere.example.test/api/mcp",
    });

    expect((await POST(toolRequest(token, "list_stories"))).status).toBe(401);
  });

  it("refuses a request a page on another site makes, whatever token it carries", async () => {
    const token = await mintToken({ idUser: storyteller });
    const request = toolRequest(token, "list_stories", {}, { origin: "https://evil.example.test" });

    expect((await POST(request)).status).toBe(403);
    expect(await calls(storyteller)).toEqual([]);
  });

  it("answers a paid storyteller with their own stories, and writes the call down", async () => {
    const token = await mintToken({ idUser: storyteller });

    const reply = await toolReply(await POST(toolRequest(token, "list_stories")));

    expect(reply.status).toBe(200);
    expect(reply.data).toMatchObject([{ idStory: story, title: "MCP route fixture" }]);
    expect(await calls(storyteller)).toEqual([
      { tool: "list_stories", outcome: "ok", idStory: null, clientId: TEST_MCP_CLIENT },
    ]);
  });

  it("answers an administrator too, with only their own stories", async () => {
    const admin = await account("administrator", USER_TYPES.administrator);
    const token = await mintToken({ idUser: admin });

    const reply = await toolReply(await POST(toolRequest(token, "list_stories")));
    expect(reply).toEqual({ status: 200, data: [] });

    const theirs = await toolReply(await POST(toolRequest(token, "get_story", { idStory: story })));
    expect(theirs.data).toBeUndefined();
    expect(theirs.refusal).toEqual(expect.any(String));
    expect(await calls(admin)).toMatchObject([{ outcome: "ok" }, { outcome: "refused" }]);
  });

  for (const [name, idUserType, more] of [
    ["unpaid-player", USER_TYPES.unpaidPlayer, {}],
    ["paid-player", USER_TYPES.paidPlayer, {}],
    ["unpaid-storyteller", USER_TYPES.unpaidStoryteller, {}],
    ["guest", USER_TYPES.paidStoryteller, { isAnonymous: true }],
    ["suspended", USER_TYPES.paidStoryteller, { status: "SUSPENDED" }],
  ] as const) {
    it(`refuses a ${name} account, though its token is good`, async () => {
      const id = await account(name, idUserType, more);
      const token = await mintToken({ idUser: id });

      const response = await POST(toolRequest(token, "list_stories"));

      expect(response.status).toBe(403);
      expect(await calls(id)).toEqual([]);
    });
  }

  it("stops a storyteller who is downgraded on their next call", async () => {
    const id = await account("downgraded", USER_TYPES.paidStoryteller);
    const token = await mintToken({ idUser: id });
    expect((await POST(toolRequest(token, "list_stories"))).status).toBe(200);

    await db
      .update(tables.user)
      .set({ idUserType: USER_TYPES.unpaidStoryteller })
      .where(eq(tables.user.id, id));

    expect((await POST(toolRequest(token, "list_stories"))).status).toBe(403);
  });

  it("stops an app at once when it is disconnected, though its token has not run out", async () => {
    const id = await account("disconnected", USER_TYPES.paidStoryteller);
    const token = await mintToken({ idUser: id });
    expect((await POST(toolRequest(token, "list_stories"))).status).toBe(200);

    await db
      .delete(tables.oauthConsent)
      .where(
        and(eq(tables.oauthConsent.userId, id), eq(tables.oauthConsent.clientId, TEST_MCP_CLIENT)),
      );

    const response = await POST(toolRequest(token, "list_stories"));
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("resource_metadata");
  });

  it("disconnects every app when the account's password is reset", async () => {
    const id = await account("reset", USER_TYPES.paidStoryteller);
    const token = await mintToken({ idUser: id });
    expect((await POST(toolRequest(token, "list_stories"))).status).toBe(200);

    const { disconnectAllApps } = await import("@/db/mcp-access");
    await disconnectAllApps(id);

    expect((await POST(toolRequest(token, "list_stories"))).status).toBe(401);
    expect(
      await db.select().from(tables.oauthConsent).where(eq(tables.oauthConsent.userId, id)),
    ).toEqual([]);
    // Nobody else's connection goes with it.
    const mine = await mintToken({ idUser: storyteller });
    expect((await POST(toolRequest(mine, "list_stories"))).status).toBe(200);
  });

  it("acts for no app that is not on the list, whatever consent and token it holds", async () => {
    const id = await suite.makeUser("api-mcp-route-unlisted@example.test");
    await db
      .update(tables.user)
      .set({ idUserType: USER_TYPES.paidStoryteller })
      .where(eq(tables.user.id, id));
    await removeMcpClient(db, tables, UNLISTED_CLIENT);
    await connectApp(db, tables, id, UNLISTED_CLIENT);
    const token = await mintToken({ idUser: id, clientId: UNLISTED_CLIENT });

    const response = await POST(toolRequest(token, "list_stories"));
    await removeMcpClient(db, tables, UNLISTED_CLIENT);

    expect(response.status).toBe(401);
  });

  it("lets no signed-in account make or change an OAuth client of its own", async () => {
    const { auth } = await import("@/lib/auth");
    const paths = [
      "register",
      "create-client",
      "update-client",
      "delete-client",
      "client/rotate-secret",
      "client/rotate-keys",
    ];

    for (const path of paths) {
      const response = await auth.handler(
        new Request(`http://localhost:3000/api/auth/oauth2/${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: "http://localhost:3000" },
          body: JSON.stringify({ redirect_uris: ["https://stranger.example.test/callback"] }),
        }),
      );
      expect([path, response.status]).toEqual([path, 404]);
    }
  });

  it("refuses a read to a token that was not allowed to read", async () => {
    const token = await mintToken({ idUser: storyteller, scope: "offline_access" });

    const response = await POST(toolRequest(token, "list_stories"));

    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toContain("insufficient_scope");
    expect(await calls(storyteller)).toEqual([]);
  });

  it("answers an app still on the 2025 protocol, one request at a time", async () => {
    const token = await mintToken({ idUser: storyteller });
    const request = new Request("http://localhost:3000/api/mcp", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-06-18",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "list_stories", arguments: {} },
      }),
    });

    const response = await POST(request);

    expect(response.status).toBe(200);
    expect(await response.text()).toContain("MCP route fixture");
    expect(await calls(storyteller)).toMatchObject([{ tool: "list_stories", outcome: "ok" }]);
  });
});
