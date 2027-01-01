// Integration test against the real database, skipped when DATABASE_URL is
// unset so `just test` stays green offline. `before` makes four people under
// @example.test, one of each status and type the page filters on; every
// query here searches for this file's own addresses, so whoever else is in
// the database never changes an answer. Everything is removed in `after`.
import { before, it } from "node:test";
import { expect } from "expect";
import { eq, sql } from "drizzle-orm";
import { defaultUserListQuery, type UserListQuery } from "@/lib/user-list-schemas";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";

const ADMIN_EMAIL = "users-actions-admin@example.test";
const PLAYER_EMAIL = "users-actions-player@example.test";
const GUEST_EMAIL = "users-actions-guest@example.test";
const RETIRED_EMAIL = "users-actions-retired@example.test";
// What search_text of every fixture, and nothing else, contains.
const OURS = "users-actions-";

let db: Db;
let tables: Tables;
let actions: typeof import("./actions");

let admin = "";
let player = "";

const ALL_TYPES = [-10, -15, -20, -25, -100];

function ours(over: Partial<UserListQuery> = {}): UserListQuery {
  return { ...defaultUserListQuery(ALL_TYPES), search: OURS, ...over };
}

describeWithDb("admin users actions", {}, (suite) => {
  before(async () => {
    ({ db, tables } = suite);
    actions = await import("./actions");

    admin = await suite.makeUser(ADMIN_EMAIL);
    player = await suite.makeUser(PLAYER_EMAIL);
    const guest = await suite.makeUser(GUEST_EMAIL);
    const retired = await suite.makeUser(RETIRED_EMAIL);
    await db.update(tables.user).set({ idUserType: -100 }).where(eq(tables.user.id, admin));
    await db
      .update(tables.user)
      .set({ idUserType: -25, nickName: "Zebra" })
      .where(eq(tables.user.id, player));
    await db.update(tables.user).set({ isAnonymous: true }).where(eq(tables.user.id, guest));
    await db.update(tables.user).set({ status: "INACTIVE" }).where(eq(tables.user.id, retired));
    suite.caller = admin;
  });

  // The suite removes its users last made first, so the admin goes last: the
  // rows it changed the status of name it in id_updated_by_user, whose
  // foreign key holds it back until they are gone.

  it("is refused to anyone short of an administrator", async () => {
    suite.caller = player;
    try {
      await expect(actions.sa_listUsers(ours())).rejects.toThrow();
      await expect(actions.sa_listUserTypes()).rejects.toThrow();
    } finally {
      suite.caller = admin;
    }
  });

  it("lists every type, least powerful first", async () => {
    expect((await actions.sa_listUserTypes()).map((type) => type.idUserType)).toEqual(ALL_TYPES);
  });

  it("finds the fixtures by search, with their type names and statuses", async () => {
    const page = await actions.sa_listUsers(ours({ sortBy: "email", sortDesc: false }));
    expect(page.total).toBe(4);
    expect(page.rows.map((row) => [row.email, row.userTypeName, row.status])).toEqual([
      [ADMIN_EMAIL, "Administrator", "active"],
      [GUEST_EMAIL, "Unpaid Player", "guest"],
      [PLAYER_EMAIL, "Paid Storyteller", "active"],
      [RETIRED_EMAIL, "Unpaid Player", "inactive"],
    ]);
  });

  it("searches the nickname too, and reads % as a character", async () => {
    expect(
      (await actions.sa_listUsers(ours({ search: "zebra" }))).rows.map((r) => r.email),
    ).toEqual([PLAYER_EMAIL]);
    expect((await actions.sa_listUsers(ours({ search: "zeb%ra" }))).total).toBe(0);
  });

  it("hides the statuses and types left unpressed", async () => {
    const guests = await actions.sa_listUsers(ours({ statuses: ["guest"] }));
    expect(guests.rows.map((r) => r.email)).toEqual([GUEST_EMAIL]);

    const storytellers = await actions.sa_listUsers(ours({ idUserTypes: [-25] }));
    expect(storytellers.rows.map((r) => r.email)).toEqual([PLAYER_EMAIL]);

    expect(await actions.sa_listUsers(ours({ statuses: [] }))).toEqual({ rows: [], total: 0 });
  });

  it("pages, counting the whole query", async () => {
    const second = await actions.sa_listUsers(ours({ page: 1 }));
    expect(second).toEqual({ rows: [], total: 4 });
  });

  it("refuses a query it does not understand", async () => {
    expect(await actions.sa_listUsers(ours({ pageSize: 7 as never }))).toEqual({
      rows: [],
      total: 0,
    });
  });

  // The status tests come after the listing ones, since they move the player
  // fixture about and put it back only at the end.
  it("lists the four statuses of the users workflow in its order", async () => {
    const options = await actions.sa_listUserStatusOptions();
    expect(options.map((option) => option.key)).toEqual([
      "ACTIVE",
      "INACTIVE",
      "SUSPENDED",
      "LOCKED",
    ]);
    suite.caller = player;
    try {
      await expect(actions.sa_listUserStatusOptions()).rejects.toThrow();
      await expect(actions.sa_setUserStatus(admin, "LOCKED")).rejects.toThrow();
    } finally {
      suite.caller = admin;
    }
  });

  it("refuses the administrator's own row, a guest and a status the workflow lacks", async () => {
    expect(await actions.sa_setUserStatus(admin, "LOCKED")).toEqual({
      ok: false,
      error: "You cannot change your own status.",
    });
    const [guest] = await db
      .select({ id: tables.user.id })
      .from(tables.user)
      .where(eq(tables.user.email, GUEST_EMAIL));
    expect(await actions.sa_setUserStatus(guest.id, "LOCKED")).toEqual({
      ok: false,
      error: "That account's status cannot be changed.",
    });
    expect(await actions.sa_setUserStatus(player, "BANNED")).toEqual({
      ok: false,
      error: "Banned is not a status of this workflow.",
    });
    expect(await actions.sa_setUserStatus("not-a-uuid", "LOCKED")).toEqual({
      ok: false,
      error: "That is not an account.",
    });
  });

  it("moves an account along the workflow, recording who did it, and refuses a move it lacks", async () => {
    expect(await actions.sa_setUserStatus(player, "SUSPENDED")).toEqual({
      ok: true,
      status: "suspended",
    });
    const [row] = await db
      .select({
        status: tables.user.status,
        idUpdatedByUser: tables.user.idUpdatedByUser,
        // The log the transition trigger appends to; not a column the app
        // declares, since nothing but this test reads it.
        log: sql<{ userId: string | null; activityData: Record<string, string> }[]>`activity_log`,
      })
      .from(tables.user)
      .where(eq(tables.user.id, player));
    expect(row.status).toBe("SUSPENDED");
    expect(row.idUpdatedByUser).toBe(admin);
    const entry = row.log.at(-1);
    expect(entry?.userId).toBe(admin);
    expect(entry?.activityData).toMatchObject({
      previous_status: "ACTIVE",
      new_status: "SUSPENDED",
    });

    // Nothing but active leads to inactive.
    expect(await actions.sa_setUserStatus(player, "INACTIVE")).toEqual({
      ok: false,
      error: "Suspended cannot move to inactive.",
    });
    // The same status again is not a move, and not an error either.
    expect(await actions.sa_setUserStatus(player, "SUSPENDED")).toEqual({
      ok: true,
      status: "suspended",
    });
    expect(
      (await actions.sa_listUsers(ours({ statuses: ["suspended"] }))).rows.map((r) => r.email),
    ).toEqual([PLAYER_EMAIL]);

    expect(await actions.sa_setUserStatus(player, "ACTIVE")).toEqual({
      ok: true,
      status: "active",
    });
  });
  it("gives an account another type, recording who did it, and refuses its own row, a guest and a type that is not one", async () => {
    expect(await actions.sa_setUserType(admin, -10)).toEqual({
      ok: false,
      error: "You cannot change your own type.",
    });
    const [guest] = await db
      .select({ id: tables.user.id })
      .from(tables.user)
      .where(eq(tables.user.email, GUEST_EMAIL));
    expect(await actions.sa_setUserType(guest.id, -20)).toEqual({
      ok: false,
      error: "That account's type cannot be changed.",
    });
    expect(await actions.sa_setUserType(player, -999)).toEqual({
      ok: false,
      error: "That is not an account type.",
    });
    expect(await actions.sa_setUserType("not-a-uuid", -20)).toEqual({
      ok: false,
      error: "That is not an account.",
    });
    suite.caller = player;
    try {
      await expect(actions.sa_setUserType(player, -20)).rejects.toThrow();
    } finally {
      suite.caller = admin;
    }

    expect(await actions.sa_setUserType(player, -20)).toEqual({
      ok: true,
      idUserType: -20,
      userTypeName: "Unpaid Storyteller",
    });
    const [row] = await db
      .select({ idUserType: tables.user.idUserType, idUpdatedByUser: tables.user.idUpdatedByUser })
      .from(tables.user)
      .where(eq(tables.user.id, player));
    expect(row).toEqual({ idUserType: -20, idUpdatedByUser: admin });
    expect(
      (await actions.sa_listUsers(ours({ idUserTypes: [-20] }))).rows.map((r) => r.email),
    ).toEqual([PLAYER_EMAIL]);

    // The same type again is not a change, and not an error either.
    expect(await actions.sa_setUserType(player, -20)).toMatchObject({ ok: true, idUserType: -20 });
    expect(await actions.sa_setUserType(player, -25)).toMatchObject({ ok: true, idUserType: -25 });
  });

  it("sets whether an account's PNG uploads are kept, the administrator's own too, and refuses a guest", async () => {
    const kept = async (id: string) =>
      (
        await db
          .select({ isPngAllowed: tables.user.isPngAllowed, by: tables.user.idUpdatedByUser })
          .from(tables.user)
          .where(eq(tables.user.id, id))
      )[0];
    expect((await kept(player)).isPngAllowed).toBe(false);

    const [guest] = await db
      .select({ id: tables.user.id })
      .from(tables.user)
      .where(eq(tables.user.email, GUEST_EMAIL));
    expect((await actions.sa_setUserPngAllowed(guest.id, true)).ok).toBe(false);
    expect((await actions.sa_setUserPngAllowed("not-a-uuid", true)).ok).toBe(false);
    expect((await kept(guest.id)).isPngAllowed).toBe(false);
    suite.caller = player;
    try {
      await expect(actions.sa_setUserPngAllowed(player, true)).rejects.toThrow();
    } finally {
      suite.caller = admin;
    }

    expect(await actions.sa_setUserPngAllowed(player, true)).toEqual({
      ok: true,
      isPngAllowed: true,
    });
    expect(await kept(player)).toEqual({ isPngAllowed: true, by: admin });
    expect(
      (await actions.sa_listUsers(ours())).rows.find((row) => row.email === PLAYER_EMAIL),
    ).toMatchObject({ isPngAllowed: true });

    expect(await actions.sa_setUserPngAllowed(admin, true)).toEqual({
      ok: true,
      isPngAllowed: true,
    });
    expect(await actions.sa_setUserPngAllowed(player, false)).toEqual({
      ok: true,
      isPngAllowed: false,
    });
  });
});
