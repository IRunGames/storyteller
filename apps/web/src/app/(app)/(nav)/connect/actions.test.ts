// The consent page's read, against the real database: skipped when
// DATABASE_URL is unset. The signature check is Better Auth's and is
// replaced here, so a case says whether the request counts as signed.
import { after, before, beforeEach, it, mock } from "node:test";
import { expect } from "expect";
import { eq } from "drizzle-orm";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";
import { MCP_UNPAID } from "@/lib/messages";
import { USER_TYPES } from "@/lib/user-types";

const TEST_USER_EMAIL = "app-connect-actions@example.test";
const CLIENT_ID = "https://app-connect-actions.example.test/client.json";
const REQUEST = `client_id=${encodeURIComponent(CLIENT_ID)}&scope=stories%3Aread+offline_access&sig=x`;

const verifyOAuthQueryParams = mock.fn(async (_query: string, _secret: string) => true);

let actions: typeof import("./actions");
let db: Db;
let tables: Tables;

describeWithDb("connect actions", { email: TEST_USER_EMAIL }, (suite) => {
  async function setType(idUserType: number) {
    await db.update(tables.user).set({ idUserType }).where(eq(tables.user.id, suite.testUser));
  }

  before(async () => {
    mock.module("@better-auth/oauth-provider", { namedExports: { verifyOAuthQueryParams } });
    mock.module("@/lib/auth", {
      namedExports: { auth: { $context: Promise.resolve({ secret: "test-secret" }) } },
    });
    ({ db, tables } = suite);
    actions = await import("./actions");

    await db.delete(tables.oauthClient).where(eq(tables.oauthClient.clientId, CLIENT_ID));
    await db
      .insert(tables.oauthClient)
      .values({ clientId: CLIENT_ID, name: "Test App", redirectUris: ["http://localhost/cb"] });
  });

  after(async () => {
    if (!db) return;
    await db.delete(tables.oauthClient).where(eq(tables.oauthClient.clientId, CLIENT_ID));
  });

  beforeEach(async () => {
    verifyOAuthQueryParams.mock.resetCalls();
    verifyOAuthQueryParams.mock.mockImplementation(async () => true);
    await setType(USER_TYPES.paidStoryteller);
  });

  it("tells a paid storyteller which app is asking, from where, and for what", async () => {
    const view = await actions.sa_getConnectRequest(REQUEST);
    expect(view).toMatchObject({
      app: { name: "Test App", address: "app-connect-actions.example.test" },
      refusal: null,
    });
    expect(view?.scopes.map((line) => line.scope)).toEqual(["stories:read", "offline_access"]);
    expect(verifyOAuthQueryParams.mock.calls[0].arguments).toEqual([REQUEST, "test-secret"]);
  });

  it("lets an administrator through as well", async () => {
    await setType(USER_TYPES.administrator);
    expect(await actions.sa_getConnectRequest(REQUEST)).toMatchObject({ refusal: null });
  });

  it("tells any other type why it cannot allow the app", async () => {
    for (const type of [
      USER_TYPES.unpaidPlayer,
      USER_TYPES.paidPlayer,
      USER_TYPES.unpaidStoryteller,
    ]) {
      await setType(type);
      expect(await actions.sa_getConnectRequest(REQUEST)).toMatchObject({ refusal: MCP_UNPAID });
    }
  });

  it("shows nothing of a request Better Auth did not sign", async () => {
    verifyOAuthQueryParams.mock.mockImplementation(async () => false);
    expect(await actions.sa_getConnectRequest(REQUEST)).toBeNull();
  });

  it("shows nothing of a request for an app that is not there, or is disabled", async () => {
    expect(await actions.sa_getConnectRequest("client_id=nobody&sig=x")).toBeNull();
    await db
      .update(tables.oauthClient)
      .set({ disabled: true })
      .where(eq(tables.oauthClient.clientId, CLIENT_ID));
    expect(await actions.sa_getConnectRequest(REQUEST)).toBeNull();
    await db
      .update(tables.oauthClient)
      .set({ disabled: false })
      .where(eq(tables.oauthClient.clientId, CLIENT_ID));
  });

  it("answers null for anything that is not a query string", async () => {
    expect(await actions.sa_getConnectRequest(undefined)).toBeNull();
    expect(await actions.sa_getConnectRequest("x".repeat(9000))).toBeNull();
  });

  it("refuses a visitor who is not signed in", async () => {
    suite.caller = "";
    await expect(actions.sa_getConnectRequest(REQUEST)).rejects.toThrow();
    suite.caller = suite.testUser;
  });
});
