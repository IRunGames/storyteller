// The Connected apps tab's actions against the real database, skipped when
// DATABASE_URL is unset. The apps, consents and tokens are fixtures made
// here for two test users and removed again.
import { after, before, beforeEach, it } from "node:test";
import { expect } from "expect";
import { and, eq, inArray } from "drizzle-orm";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";

const ME_EMAIL = "profile-connected-apps-me@example.test";
const OTHER_EMAIL = "profile-connected-apps-other@example.test";
const APP = "https://profile-connected-apps.example.test/one.json";
const SECOND_APP = "https://profile-connected-apps.example.test/two.json";

let me = "";
let other = "";
let actions: typeof import("./actions");
let db: Db;
let tables: Tables;

describeWithDb("connected apps actions", {}, (suite) => {
  async function removeApps() {
    // Consents and tokens go with their client (on delete cascade).
    await db
      .delete(tables.mcpToolCalls)
      .where(inArray(tables.mcpToolCalls.clientId, [APP, SECOND_APP]));
    await db
      .delete(tables.oauthClient)
      .where(inArray(tables.oauthClient.clientId, [APP, SECOND_APP]));
  }

  /** One user's yes to one app, with a refresh token and an access token under it. */
  async function connect(idUser: string, clientId: string, scopes: string[]) {
    const [consent] = await db
      .insert(tables.oauthConsent)
      .values({ clientId, userId: idUser, scopes, createdAt: new Date(), updatedAt: new Date() })
      .returning({ id: tables.oauthConsent.id });
    const [refresh] = await db
      .insert(tables.oauthRefreshToken)
      .values({ token: `r-${clientId}-${idUser}`, clientId, userId: idUser, scopes })
      .returning({ id: tables.oauthRefreshToken.id });
    await db.insert(tables.oauthAccessToken).values({
      token: `a-${clientId}-${idUser}`,
      clientId,
      userId: idUser,
      scopes,
      refreshId: refresh.id,
    });
    return consent.id;
  }

  async function tokensOf(idUser: string, clientId: string) {
    const refresh = await db
      .select({ id: tables.oauthRefreshToken.id })
      .from(tables.oauthRefreshToken)
      .where(
        and(
          eq(tables.oauthRefreshToken.userId, idUser),
          eq(tables.oauthRefreshToken.clientId, clientId),
        ),
      );
    const access = await db
      .select({ id: tables.oauthAccessToken.id })
      .from(tables.oauthAccessToken)
      .where(
        and(
          eq(tables.oauthAccessToken.userId, idUser),
          eq(tables.oauthAccessToken.clientId, clientId),
        ),
      );
    return refresh.length + access.length;
  }

  before(async () => {
    ({ db, tables } = suite);
    actions = await import("./actions");
    me = await suite.makeUser(ME_EMAIL);
    other = await suite.makeUser(OTHER_EMAIL);
    suite.caller = me;
  });

  beforeEach(async () => {
    suite.caller = me;
    await removeApps();
    await db.insert(tables.oauthClient).values([
      { clientId: APP, name: "First App", redirectUris: ["http://localhost/cb"] },
      { clientId: SECOND_APP, name: "Second App", redirectUris: ["http://localhost/cb"] },
    ]);
  });

  after(async () => {
    if (!db) return;
    await removeApps();
  });

  it("lists the caller's own connected apps, with where each is served from and what it may do", async () => {
    const idConsent = await connect(me, APP, ["stories:read", "offline_access"]);
    await connect(other, SECOND_APP, ["stories:read"]);

    const apps = await actions.sa_listConnectedApps();

    expect(apps).toHaveLength(1);
    expect(apps[0]).toMatchObject({
      idConsent,
      name: "First App",
      address: "profile-connected-apps.example.test",
    });
    expect(apps[0].scopes.map((line) => line.scope)).toEqual(["stories:read", "offline_access"]);
    expect(apps[0].connectedAt).toBeInstanceOf(Date);
  });

  it("says when each app last acted for the caller, and nothing for one that never has", async () => {
    await connect(me, APP, ["stories:read"]);
    await connect(me, SECOND_APP, ["stories:read"]);
    await connect(other, SECOND_APP, ["stories:read"]);
    const call = (idUser: string, clientId: string, createdAt: Date) => ({
      clientId,
      tool: "list_stories",
      outcome: "ok" as const,
      durationMs: 1,
      createdAt,
      idCreatedByUser: idUser,
    });
    const latest = new Date("2026-06-02T10:00:00Z");
    await db.insert(tables.mcpToolCalls).values([
      call(me, APP, new Date("2026-06-01T10:00:00Z")),
      call(me, APP, latest),
      // Another account's use of the caller's second app is not the caller's.
      call(other, SECOND_APP, new Date("2026-06-03T10:00:00Z")),
    ]);

    const apps = await actions.sa_listConnectedApps();

    const lastUsed = Object.fromEntries(apps.map((app) => [app.name, app.lastUsedAt]));
    expect(lastUsed).toEqual({ "First App": latest, "Second App": null });
  });

  it("disconnects an app: the consent goes, and so do that app's tokens for the caller", async () => {
    const idConsent = await connect(me, APP, ["stories:read"]);
    await connect(me, SECOND_APP, ["stories:read"]);
    await connect(other, APP, ["stories:read"]);

    expect(await actions.sa_disconnectApp(idConsent)).toEqual({ ok: true });

    expect((await actions.sa_listConnectedApps()).map((app) => app.name)).toEqual(["Second App"]);
    expect(await tokensOf(me, APP)).toBe(0);
    // Neither the caller's other app nor the other user's use of this one.
    expect(await tokensOf(me, SECOND_APP)).toBe(2);
    expect(await tokensOf(other, APP)).toBe(2);
  });

  it("refuses to disconnect another account's app", async () => {
    const theirs = await connect(other, APP, ["stories:read"]);

    expect(await actions.sa_disconnectApp(theirs)).toMatchObject({ ok: false });
    expect(await tokensOf(other, APP)).toBe(2);
  });

  it("refuses an id that is not a consent's", async () => {
    expect(await actions.sa_disconnectApp("not-an-id")).toMatchObject({ ok: false });
    expect(await actions.sa_disconnectApp(undefined)).toMatchObject({ ok: false });
  });
});
