// Integration test against the real database, skipped when DATABASE_URL is
// unset so `just test` stays green offline. A scene's kind (STANDARD or
// INTRO): the intro is scene 0 of its session and the finished standard
// scenes count from 1 without it, a session takes one intro, and a kind
// outside the list is refused. Makes a story and its session for a test user
// of its own, and takes them away again in `after`.
import { after, before, it } from "node:test";
import { expect } from "expect";
import { eq } from "drizzle-orm";

import { describeWithDb, type Db, type Tables } from "@/test/db-suite";
import type { SceneKind } from "@/lib/scenes";

let db: Db;
let tables: Tables;
let user = "";
let storyId = 0;
let sessionId = 0;

// Drizzle wraps a refused query in "Failed query: <sql>"; the database's own
// error, with its code, is the cause.
function refused(query: PromiseLike<unknown>): Promise<unknown> {
  return Promise.resolve(query).catch((error: Error) => {
    throw error.cause ?? error;
  });
}

async function sceneNumber(id: number) {
  const [row] = await db
    .select({ sceneNumber: tables.vStoryScenes.sceneNumber })
    .from(tables.vStoryScenes)
    .where(eq(tables.vStoryScenes.idStoryScene, id));
  return row.sceneNumber;
}

describeWithDb("a scene's kind", { email: "db-scene-kind@example.test" }, (suite) => {
  before(async () => {
    ({ db, tables } = suite);
    user = suite.testUser;
    [{ id: storyId }] = await db
      .insert(tables.stories)
      .values({ title: "Scene kind fixture story", idCreatedByUser: user })
      .returning({ id: tables.stories.idStory });
    [{ id: sessionId }] = await db
      .insert(tables.storySessions)
      .values({ idStory: storyId, idCreatedByUser: user })
      .returning({ id: tables.storySessions.idStorySession });
  });

  after(async () => {
    if (!db) return;
    if (storyId) {
      await db.delete(tables.storyScenes).where(eq(tables.storyScenes.idStory, storyId));
      await db.delete(tables.storySessions).where(eq(tables.storySessions.idStory, storyId));
      await db.delete(tables.stories).where(eq(tables.stories.idStory, storyId));
    }
  });

  function makeScene(values: Partial<typeof tables.storyScenes.$inferInsert>) {
    return db
      .insert(tables.storyScenes)
      .values({ idStory: storyId, sceneTitle: "Fixture scene", idCreatedByUser: user, ...values })
      .returning({ id: tables.storyScenes.idStoryScene });
  }

  it("an intro scene is scene 0 of its session from the moment it is made", async () => {
    const [{ id }] = await makeScene({ kind: "INTRO", idStorySession: sessionId });
    expect(await sceneNumber(id)).toBe(0);
  });

  it("standard scenes are numbered from 1 without the intro", async () => {
    const [{ id: first }] = await makeScene({ idStorySession: sessionId });
    const [{ id: second }] = await makeScene({ idStorySession: sessionId });
    const [{ id: waiting }] = await makeScene({ idStorySession: sessionId });
    for (const id of [first, second]) {
      await db
        .update(tables.storyScenes)
        .set({ status: "COMPLETE" })
        .where(eq(tables.storyScenes.idStoryScene, id));
    }
    expect(await sceneNumber(first)).toBe(1);
    expect(await sceneNumber(second)).toBe(2);
    expect(await sceneNumber(waiting)).toBeNull();
  });

  it("an intro with no session has no number", async () => {
    const [{ id }] = await makeScene({ kind: "INTRO" });
    expect(await sceneNumber(id)).toBeNull();
  });

  it("a session takes one intro", async () => {
    await expect(
      refused(makeScene({ kind: "INTRO", idStorySession: sessionId })),
    ).rejects.toMatchObject({
      code: "23505",
    });
    await makeScene({ kind: "INTRO" });
    await makeScene({ kind: "INTRO" });
  });

  it("a kind outside the list is refused", async () => {
    await expect(refused(makeScene({ kind: "OTHER" as SceneKind }))).rejects.toMatchObject({
      code: "22P02",
    });
  });
});
