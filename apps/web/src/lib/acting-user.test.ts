import { before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";

const getSession = mock.fn<() => Promise<{ user: { id: string } } | null>>();
// The v_users rows requireUser() can find, by id; the mock stands in for the
// select().from().where().limit() chain; where() is handed drizzle's
// `id_user = <id>`, whose last piece is the id asked for.
const rows = new Map<string, { id: string; status: string; isAnonymous?: boolean }>();
const asked: string[] = [];
const db = {
  select: () => ({
    from: () => ({
      where: (condition: { queryChunks: unknown[] }) => ({
        limit: async () => {
          const id = condition.queryChunks
            .filter((chunk): chunk is string => typeof chunk === "string")
            .at(-1)!;
          asked.push(id);
          const row = rows.get(id);
          return row ? [row] : [];
        },
      }),
    }),
  }),
};

const COOKIE_USER = "01a0b60c-8938-7a0d-ab2b-000000000001";
const TOKEN_USER = "01a0b60c-8938-7a0d-ab2b-000000000002";
const OTHER_TOKEN_USER = "01a0b60c-8938-7a0d-ab2b-000000000003";

const acting = (idUser: string) => ({ idUser, clientId: "https://app.example.test", scopes: [] });

let requireUser: typeof import("./authorize").requireUser;
let requireAccount: typeof import("./authorize").requireAccount;
let UnauthorizedError: typeof import("./authorize").UnauthorizedError;
let runAsUser: typeof import("./acting-user").runAsUser;
let actingUser: typeof import("./acting-user").actingUser;

describe("acting as a token's user", () => {
  before(async () => {
    mock.module("@/lib/require-session", { namedExports: { getSession } });
    mock.module("@/db", { namedExports: { db, schema: { vUsers: { id: "id_user" } } } });
    ({ requireUser, requireAccount, UnauthorizedError } = await import("./authorize"));
    ({ runAsUser, actingUser } = await import("./acting-user"));
  });

  beforeEach(() => {
    getSession.mock.resetCalls();
    getSession.mock.mockImplementation(async () => ({ user: { id: COOKIE_USER } }));
    asked.length = 0;
    rows.clear();
    for (const id of [COOKIE_USER, TOKEN_USER, OTHER_TOKEN_USER]) {
      rows.set(id, { id, status: "active" });
    }
  });

  it("is nobody outside runAsUser, where requireUser() takes the cookie's user", async () => {
    expect(actingUser()).toBeUndefined();

    expect((await requireUser()).id).toBe(COOKIE_USER);
  });

  it("is the token's user inside runAsUser, whatever cookie the request carries", async () => {
    const user = await runAsUser(acting(TOKEN_USER), () => requireUser());

    expect(user.id).toBe(TOKEN_USER);
    expect(getSession.mock.callCount()).toBe(0);
  });

  it("is still the token's user after the work inside has awaited something", async () => {
    const user = await runAsUser(acting(TOKEN_USER), async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return requireAccount();
    });

    expect(user.id).toBe(TOKEN_USER);
  });

  it("never hands one token's user the answer made for another's", async () => {
    const [first, second, cookie] = await Promise.all([
      runAsUser(acting(TOKEN_USER), () => requireUser()),
      runAsUser(acting(OTHER_TOKEN_USER), () => requireUser()),
      requireUser(),
    ]);

    expect([first.id, second.id, cookie.id]).toEqual([TOKEN_USER, OTHER_TOKEN_USER, COOKIE_USER]);
    expect(asked.sort()).toEqual([COOKIE_USER, TOKEN_USER, OTHER_TOKEN_USER].sort());
  });

  it("refuses a token's user whose account is blocked or gone, as it does a cookie's", async () => {
    rows.set(TOKEN_USER, { id: TOKEN_USER, status: "suspended" });
    rows.delete(OTHER_TOKEN_USER);

    await expect(runAsUser(acting(TOKEN_USER), () => requireUser())).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
    await expect(runAsUser(acting(OTHER_TOKEN_USER), () => requireUser())).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it("refuses a guest acting through a token where an account is needed", async () => {
    rows.set(TOKEN_USER, { id: TOKEN_USER, status: "guest", isAnonymous: true });

    await expect(runAsUser(acting(TOKEN_USER), () => requireAccount())).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });
});
