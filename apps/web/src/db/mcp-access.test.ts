// Who may connect an AI app, checked against real s_users rows: skipped
// when DATABASE_URL is unset. Every account here is a test user of its own.
import { before, it } from "node:test";
import { expect } from "expect";
import { eq } from "drizzle-orm";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";
import { USER_TYPES } from "@/lib/user-types";

let mcpAccess: typeof import("./mcp-access").mcpAccess;
let db: Db;
let tables: Tables;

describeWithDb("mcpAccess", {}, (suite) => {
  /** A test user of the given type, and with whatever else the case sets. */
  async function account(
    name: string,
    idUserType: number,
    more: { status?: string; isAnonymous?: boolean } = {},
  ) {
    const id = await suite.makeUser(`db-mcp-access-${name}@example.test`);
    await db
      .update(tables.user)
      .set({ idUserType, ...more })
      .where(eq(tables.user.id, id));
    return id;
  }

  before(async () => {
    ({ db, tables } = suite);
    ({ mcpAccess } = await import("./mcp-access"));
  });

  it("lets in a paid storyteller and an administrator, with their row", async () => {
    for (const [name, type] of [
      ["paid-storyteller", USER_TYPES.paidStoryteller],
      ["administrator", USER_TYPES.administrator],
    ] as const) {
      const id = await account(name, type);
      const access = await mcpAccess(id);
      expect(access).toMatchObject({ ok: true, user: { id, idUserType: type } });
    }
  });

  it("refuses every other type as not a paid storyteller", async () => {
    for (const [name, type] of [
      ["unpaid-player", USER_TYPES.unpaidPlayer],
      ["paid-player", USER_TYPES.paidPlayer],
      ["unpaid-storyteller", USER_TYPES.unpaidStoryteller],
    ] as const) {
      expect(await mcpAccess(await account(name, type))).toEqual({ ok: false, reason: "unpaid" });
    }
  });

  it("refuses a guest, whatever its type", async () => {
    const id = await account("guest", USER_TYPES.paidStoryteller, { isAnonymous: true });
    expect(await mcpAccess(id)).toEqual({ ok: false, reason: "blocked" });
  });

  it("refuses a blocked account, whatever its type", async () => {
    const id = await account("suspended", USER_TYPES.administrator, { status: "SUSPENDED" });
    expect(await mcpAccess(id)).toEqual({ ok: false, reason: "blocked" });
  });

  it("refuses an account that is not there", async () => {
    expect(await mcpAccess("00000000-0000-7000-8000-000000000000")).toEqual({
      ok: false,
      reason: "blocked",
    });
  });
});
