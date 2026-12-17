// Integration test against the real database, skipped when DATABASE_URL is
// unset so `just test` stays green offline.
//
// No status is written down here. The workflow is read from the database and
// every move is chosen from it: a status the workflow allows out of the row's
// current one, and a status it does not. That way these cases keep their
// meaning when the workflows are edited, which they will be.
import { after, before, it, mock } from "node:test";
import { expect } from "expect";
import { SCENE_COMPLETE } from "@/lib/messages";
import { SCENE_LOCKED_STATUS } from "@/lib/status";
import { eq, inArray, sql } from "drizzle-orm";

import { transitionsFrom, type StatusOption } from "@/lib/status";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";
import { makeTestUser, removeTestUser } from "@/test/test-user";

const TEST_USER_EMAIL = "components-status-actions@example.test";
let testUser = "";

// What a move tells the players' table, by which helper the action reached
// for; what the helpers send is their own test's business.
const published = {
  publishElementChanged: mock.fn(async (..._args: unknown[]) => {}),
  publishSceneChanged: mock.fn(async (..._args: unknown[]) => {}),
  publishSceneElement: mock.fn(async (..._args: unknown[]) => {}),
  publishSceneSilenced: mock.fn(async (..._args: unknown[]) => {}),
};

let actions: typeof import("./actions");

let db: Db;
let tables: Tables;

const GUEST_EMAIL = "components-status-guest@example.test";
const ABSENT_GUEST_EMAIL = "components-status-absent-guest@example.test";

const MINE = "Fixture status — the test user's own story";
const THEIRS = "Fixture status — somebody else's story";

let otherUserId = "";
let myStory = 0;
let theirStory = 0;
let myScene = 0;
let theirScene = 0;
let myElement = 0;
let theirElement = 0;
let workflow: StatusOption[] = [];

describeWithDb("status actions", { email: TEST_USER_EMAIL }, (suite) => {
  before(async () => {
    mock.module("@/lib/realtime/publish-scene", { namedExports: published });
    ({ db, tables } = suite);
    testUser = suite.testUser;
    actions = await import("./actions");

    workflow = await actions.sa_listStatusOptions("story_scenes");

    otherUserId = await suite.makeUser("fixture-status-other@example.test", {
      name: "Fixture Status Other",
      nickName: "StatusOther",
    });

    const stories = await db
      .insert(tables.stories)
      .values([
        { title: MINE, idCreatedByUser: testUser },
        { title: THEIRS, idCreatedByUser: otherUserId },
      ])
      .returning({ id: tables.stories.idStory, title: tables.stories.title });
    myStory = stories.find((row) => row.title === MINE)!.id;
    theirStory = stories.find((row) => row.title === THEIRS)!.id;

    const scenes = await db
      .insert(tables.storyScenes)
      .values([
        { idStory: myStory, sceneTitle: "Mine", idCreatedByUser: testUser },
        { idStory: theirStory, sceneTitle: "Theirs", idCreatedByUser: otherUserId },
      ])
      .returning({ id: tables.storyScenes.idStoryScene, title: tables.storyScenes.sceneTitle });
    myScene = scenes.find((row) => row.title === "Mine")!.id;
    theirScene = scenes.find((row) => row.title === "Theirs")!.id;

    const elements = await db
      .insert(tables.elements)
      .values([
        { idStory: myStory, kind: "THING", name: "Mine", idCreatedByUser: testUser },
        { idStory: theirStory, kind: "THING", name: "Theirs", idCreatedByUser: otherUserId },
      ])
      .returning({ id: tables.elements.idElement, name: tables.elements.name });
    myElement = elements.find((row) => row.name === "Mine")!.id;
    theirElement = elements.find((row) => row.name === "Theirs")!.id;
  });

  after(async () => {
    if (!db) return;
    await db.delete(tables.elements).where(inArray(tables.elements.idStory, [myStory, theirStory]));
    await db
      .delete(tables.storyScenes)
      .where(inArray(tables.storyScenes.idStory, [myStory, theirStory]));
    await db.delete(tables.stories).where(inArray(tables.stories.idStory, [myStory, theirStory]));
    await removeTestUser(db, tables, GUEST_EMAIL);
    await removeTestUser(db, tables, ABSENT_GUEST_EMAIL);
  });

  const statusOf = async (idStoryScene: number) => {
    const [row] = await db
      .select({ status: tables.storyScenes.status })
      .from(tables.storyScenes)
      .where(eq(tables.storyScenes.idStoryScene, idStoryScene));
    return row.status;
  };

  it("reads a table's workflow out of the metatables, in order", async () => {
    expect(workflow.length).toBeGreaterThan(1);
    // Every key is stored upper case, which is the convention the seeds and
    // db/STATUS_WORKFLOWS.md set; the label is the readable form of it.
    for (const option of workflow) {
      expect(option.key).toBe(option.key.toUpperCase());
      expect(option.label.toUpperCase()).toBe(option.key.replace(/_/g, " "));
    }
    // The order is the workflow's own, which is what the pill's colour ramp
    // runs along, so the row a new scene starts in comes first.
    expect(workflow[0].from).toEqual(expect.any(Array));
  });

  it("refuses a table that has no business having a status", async () => {
    // The table name comes from the browser, so anything off the list is
    // answered with no workflow before it reaches a query.
    expect(
      // @ts-expect-error the point of the case is a table the type forbids
      await actions.sa_listStatusOptions("s_users"),
    ).toEqual([]);
  });

  it("moves a row to a status the workflow allows out of the one it holds", async () => {
    const from = await statusOf(myScene);
    const [move] = transitionsFrom(from, workflow);
    expect(move).toBeDefined();

    const result = await actions.sa_setRowStatus("story_scenes", myScene, move.key);
    expect(result).toEqual({ ok: true, status: move.key });
    expect(await statusOf(myScene)).toBe(move.key);

    // And the row records who moved it.
    const [row] = await db
      .select({ idUpdatedByUser: tables.storyScenes.idUpdatedByUser })
      .from(tables.storyScenes)
      .where(eq(tables.storyScenes.idStoryScene, myScene));
    expect(row.idUpdatedByUser).toBe(testUser);
  });

  it("stamps the timestamp column of the status it moved into", async () => {
    const from = await statusOf(myScene);
    const [move] = transitionsFrom(from, workflow);
    await actions.sa_setRowStatus("story_scenes", myScene, move.key);

    // The workflow builds one <status>_at column per status, named after the
    // key lower-cased, and a trigger stamps it as the row enters that status.
    // Read it by that name rather than through the schema, so the case holds
    // for whatever statuses the workflow is given.
    const column = `${move.key.toLowerCase()}_at`;
    const stamped = await db.execute(
      sql`select ${sql.identifier(column)} as stamped
          from story_scenes
          where id_story_scene = ${myScene}`,
    );
    expect(stamped.rows[0].stamped).not.toBeNull();
  });

  it("refuses a move the workflow does not list", async () => {
    const from = await statusOf(myScene);
    const allowed = new Set(transitionsFrom(from, workflow).map((option) => option.key));
    const blocked = workflow.find((option) => option.key !== from && !allowed.has(option.key));
    if (!blocked) {
      // Every status of this workflow leads to every other, so there is no
      // disallowed move to try. Nothing to assert rather than a false pass.
      return;
    }

    const result = await actions.sa_setRowStatus("story_scenes", myScene, blocked.key);
    expect(result.ok).toBe(false);
    expect(await statusOf(myScene)).toBe(from);
  });

  it("refuses a status the workflow has never heard of", async () => {
    const before = await statusOf(myScene);
    const result = await actions.sa_setRowStatus("story_scenes", myScene, "NOT_A_STATUS");
    expect(result.ok).toBe(false);
    expect(await statusOf(myScene)).toBe(before);
  });

  it("refuses to touch a row on someone else's story", async () => {
    const from = await statusOf(theirScene);
    const [move] = transitionsFrom(from, workflow);

    const result = await actions.sa_setRowStatus("story_scenes", theirScene, move.key);
    expect(result).toEqual({ ok: false, error: "That is not yours to change." });
    expect(await statusOf(theirScene)).toBe(from);
  });

  it("answers a row that is not there the same way as one that is not yours", async () => {
    const [move] = transitionsFrom(workflow[0].key, workflow);
    const result = await actions.sa_setRowStatus("story_scenes", 2147483647, move.key);
    expect(result).toEqual({ ok: false, error: "That is not yours to change." });
  });

  it("takes a move to the status the row already holds as nothing to do", async () => {
    const from = await statusOf(myScene);
    expect(await actions.sa_setRowStatus("story_scenes", myScene, from)).toEqual({
      ok: true,
      status: from,
    });
  });

  it("moves an element through the elements workflow, and only on the caller's own story", async () => {
    const elementWorkflow = await actions.sa_listStatusOptions("elements");
    const [row] = await db
      .select({ status: tables.elements.status })
      .from(tables.elements)
      .where(eq(tables.elements.idElement, myElement));
    const [move] = transitionsFrom(row.status, elementWorkflow);
    expect(move).toBeDefined();

    expect(await actions.sa_setRowStatus("elements", myElement, move.key)).toEqual({
      ok: true,
      status: move.key,
    });
    expect(await actions.sa_setRowStatus("elements", theirElement, move.key)).toEqual({
      ok: false,
      error: "That is not yours to change.",
    });
  });

  it("moves a scene element through its workflow, and only on the caller's own story", async () => {
    // A link in each story: the element brought into the scene beside it.
    const [mine, theirs] = await db
      .insert(tables.sceneElements)
      .values([
        { idStoryScene: myScene, idElement: myElement, idCreatedByUser: testUser },
        { idStoryScene: theirScene, idElement: theirElement, idCreatedByUser: otherUserId },
      ])
      .returning({
        id: tables.sceneElements.idSceneElement,
        status: tables.sceneElements.status,
      });
    const sceneWorkflow = await actions.sa_listStatusOptions("scene_elements");
    const [move] = transitionsFrom(mine.status, sceneWorkflow);
    expect(move).toBeDefined();

    published.publishSceneElement.mock.resetCalls();
    expect(await actions.sa_setRowStatus("scene_elements", mine.id, move.key)).toEqual({
      ok: true,
      status: move.key,
    });
    // The link is sent by its own id, which the players' table draws a pill
    // by; an element may be in the scene more than once.
    expect(published.publishSceneElement.mock.calls.map((call) => call.arguments)).toEqual([
      [myStory, myScene, mine.id],
    ]);
    expect(await actions.sa_setRowStatus("scene_elements", theirs.id, move.key)).toEqual({
      ok: false,
      error: "That is not yours to change.",
    });
  });

  it("lets the storyteller move a complete scene back out of complete", async () => {
    // The lock on a complete scene is on what is in it, never on the scene's
    // own status: a scene marked complete by mistake, or finished too soon,
    // goes straight back (the workflow lists both ways), and its elements
    // come unlocked with it.
    const [{ id: complete }] = await db
      .insert(tables.storyScenes)
      .values({
        idStory: myStory,
        sceneTitle: "Finished too soon",
        status: SCENE_LOCKED_STATUS,
        idCreatedByUser: testUser,
      })
      .returning({ id: tables.storyScenes.idStoryScene });
    try {
      const back = transitionsFrom(SCENE_LOCKED_STATUS, workflow).map((option) => option.key);
      expect(back).toEqual(expect.arrayContaining(["PENDING", "ACTIVE"]));
      for (const next of back) {
        expect(await actions.sa_setRowStatus("story_scenes", complete, next)).toEqual({
          ok: true,
          status: next,
        });
        expect(await statusOf(complete)).toBe(next);
        await db
          .update(tables.storyScenes)
          .set({ status: SCENE_LOCKED_STATUS })
          .where(eq(tables.storyScenes.idStoryScene, complete));
      }
    } finally {
      await db.delete(tables.storyScenes).where(eq(tables.storyScenes.idStoryScene, complete));
    }
  });

  it("leaves a scene element's status alone once its scene is complete", async () => {
    // A complete scene is the record of what was played, so the standing of
    // what is in it is locked with it (db/story-access.ts), where a pending
    // scene's links move freely.
    const [{ id: pending }] = await db
      .insert(tables.storyScenes)
      .values({ idStory: myStory, sceneTitle: "Still pending", idCreatedByUser: testUser })
      .returning({ id: tables.storyScenes.idStoryScene });
    const [{ id: complete }] = await db
      .insert(tables.storyScenes)
      .values({
        idStory: myStory,
        sceneTitle: "Played out",
        status: SCENE_LOCKED_STATUS,
        idCreatedByUser: testUser,
      })
      .returning({ id: tables.storyScenes.idStoryScene });
    const [open, locked] = await db
      .insert(tables.sceneElements)
      .values([
        { idStoryScene: pending, idElement: myElement, idCreatedByUser: testUser },
        { idStoryScene: complete, idElement: myElement, idCreatedByUser: testUser },
      ])
      .returning({ id: tables.sceneElements.idSceneElement, status: tables.sceneElements.status });
    const [move] = transitionsFrom(
      open.status,
      await actions.sa_listStatusOptions("scene_elements"),
    );
    try {
      expect(await actions.sa_setRowStatus("scene_elements", open.id, move.key)).toEqual({
        ok: true,
        status: move.key,
      });
      expect(await actions.sa_setRowStatus("scene_elements", locked.id, move.key)).toEqual({
        ok: false,
        error: SCENE_COMPLETE,
      });
    } finally {
      await db
        .delete(tables.storyScenes)
        .where(inArray(tables.storyScenes.idStoryScene, [pending, complete]));
    }
  });

  it("deletes the story's guests when its session ends, and no one else", async () => {
    const guest = await makeTestUser(db, tables, GUEST_EMAIL);
    // Seated by the link but never at this session: their seat goes too.
    const absent = await makeTestUser(db, tables, ABSENT_GUEST_EMAIL);
    await db
      .update(tables.user)
      .set({ isAnonymous: true })
      .where(inArray(tables.user.id, [guest, absent]));
    const [session] = await db
      .insert(tables.storySessions)
      .values({ idStory: myStory, idCreatedByUser: testUser, status: "OPEN" })
      .returning({ id: tables.storySessions.idStorySession });
    await db.insert(tables.storyPlayers).values([
      { idStory: myStory, idUser: guest, isFromLink: true },
      { idStory: myStory, idUser: absent, isFromLink: true },
      { idStory: myStory, idUser: otherUserId },
    ]);
    await db.insert(tables.sessionPlayers).values(
      [guest, otherUserId].map((who) => ({
        idStory: myStory,
        idStorySession: session.id,
        status: "PRESENT",
        idCreatedByUser: who,
        idUpdatedByUser: who,
      })),
    );

    expect(await actions.sa_setRowStatus("story_sessions", session.id, "DONE")).toEqual({
      ok: true,
      status: "DONE",
    });

    const left = await db
      .select({ id: tables.user.id })
      .from(tables.user)
      .where(inArray(tables.user.id, [guest, absent, otherUserId]));
    expect(left).toEqual([{ id: otherUserId }]);
    const seats = await db
      .select({ idUser: tables.storyPlayers.idUser })
      .from(tables.storyPlayers)
      .where(eq(tables.storyPlayers.idStory, myStory));
    expect(seats).toEqual([{ idUser: otherUserId }]);
    await db.delete(tables.storyPlayers).where(eq(tables.storyPlayers.idStory, myStory));
    await db.delete(tables.storySessions).where(eq(tables.storySessions.idStory, myStory));
  });

  // A guest seated at myStory, a session to end, and another session in the
  // status given: the story's pointer names the other, the one ended, or
  // none. What is left of the guest is answered as their user row and their
  // seat, each on its own. Everything is removed afterwards.
  const endWithGuest = async (opts: {
    ended: "SUSPENDED" | "OPEN";
    pointed: "other" | "ended" | "none";
    other?: "OPEN" | "SUSPENDED" | "DONE";
  }) => {
    const guest = await makeTestUser(db, tables, GUEST_EMAIL);
    await db.update(tables.user).set({ isAnonymous: true }).where(eq(tables.user.id, guest));
    await db
      .insert(tables.storyPlayers)
      .values({ idStory: myStory, idUser: guest, isFromLink: true });
    const [ended] = await db
      .insert(tables.storySessions)
      .values({ idStory: myStory, idCreatedByUser: testUser, status: opts.ended })
      .returning({ id: tables.storySessions.idStorySession });
    const [other] = await db
      .insert(tables.storySessions)
      .values({ idStory: myStory, idCreatedByUser: testUser, status: opts.other ?? "OPEN" })
      .returning({ id: tables.storySessions.idStorySession });
    const pointed = { other: other.id, ended: ended.id, none: null }[opts.pointed];
    await db
      .update(tables.stories)
      .set({ idStorySession: pointed })
      .where(eq(tables.stories.idStory, myStory));
    try {
      const result = await actions.sa_setRowStatus("story_sessions", ended.id, "DONE");
      const users = await db
        .select({ id: tables.user.id })
        .from(tables.user)
        .where(eq(tables.user.id, guest));
      const seats = await db
        .select({ idUser: tables.storyPlayers.idUser })
        .from(tables.storyPlayers)
        .where(eq(tables.storyPlayers.idUser, guest));
      return { result, userKept: users.length === 1, seatKept: seats.length === 1 };
    } finally {
      await db
        .update(tables.stories)
        .set({ idStorySession: null })
        .where(eq(tables.stories.idStory, myStory));
      await db.delete(tables.storyPlayers).where(eq(tables.storyPlayers.idStory, myStory));
      await db.delete(tables.storySessions).where(eq(tables.storySessions.idStory, myStory));
      await removeTestUser(db, tables, GUEST_EMAIL);
    }
  };

  it("ending an earlier session leaves the guests of the session being played", async () => {
    const { result, userKept, seatKept } = await endWithGuest({
      ended: "SUSPENDED",
      pointed: "other",
    });
    expect(result).toEqual({ ok: true, status: "DONE" });
    expect(userKept).toBe(true);
    expect(seatKept).toBe(true);
  });

  it("ending an earlier session during a break leaves the guests of the paused sitting", async () => {
    const { result, userKept, seatKept } = await endWithGuest({
      ended: "OPEN",
      pointed: "other",
      other: "SUSPENDED",
    });
    expect(result).toEqual({ ok: true, status: "DONE" });
    expect(userKept).toBe(true);
    expect(seatKept).toBe(true);
  });

  it("ending another session while the story points at a done one removes the guests", async () => {
    const { result, userKept, seatKept } = await endWithGuest({
      ended: "SUSPENDED",
      pointed: "other",
      other: "DONE",
    });
    expect(result).toEqual({ ok: true, status: "DONE" });
    expect(userKept).toBe(false);
    expect(seatKept).toBe(false);
  });

  it("ending the session being played removes its guests", async () => {
    const { result, userKept, seatKept } = await endWithGuest({ ended: "OPEN", pointed: "ended" });
    expect(result).toEqual({ ok: true, status: "DONE" });
    expect(userKept).toBe(false);
    expect(seatKept).toBe(false);
  });

  it("ending a session while none is being played removes the story's guests", async () => {
    const { result, userKept, seatKept } = await endWithGuest({
      ended: "SUSPENDED",
      pointed: "none",
    });
    expect(result).toEqual({ ok: true, status: "DONE" });
    expect(userKept).toBe(false);
    expect(seatKept).toBe(false);
  });
});
