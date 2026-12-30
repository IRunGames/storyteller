// The storyteller's read of a scene's or a session's table chat after the
// table has closed, against the real database; skipped when DATABASE_URL is
// unset. The stories, the session and every chat line are fixtures of two
// test users, made here and removed with their stories.
import { after, before, it, mock } from "node:test";
import { expect } from "expect";
import { eq } from "drizzle-orm";
import {
  describeWithDb,
  makeStoryPair,
  removeStoryPair,
  type Db,
  type StoryPair,
  type Tables,
} from "@/test/db-suite";

const TEST_USER_EMAIL = "play-scene-chat@example.test";

let actions: typeof import("./actions");
let db: Db;
let tables: Tables;
let pair: StoryPair;
let session = 0;
let sessionScene = 0;
let theirSession = 0;

const OPENED = new Date("2026-03-01T18:00:00Z");
const DONE = new Date("2026-03-01T22:00:00Z");
const at = (minutes: number) => new Date(OPENED.getTime() + minutes * 60_000);

describeWithDb("reading a scene's or a session's chat", { email: TEST_USER_EMAIL }, (suite) => {
  async function say(idStory: number, idStoryScene: number | null, text: string, when: Date) {
    await db.insert(tables.chats).values({
      idStory,
      idStoryScene,
      chatText: text,
      createdAt: when,
      idCreatedByUser: suite.testUser,
    });
  }

  const texts = (page: { chats: { text: string }[] }) => page.chats.map((chat) => chat.text);

  before(async () => {
    // Nothing here publishes, but the module reaches for these as it loads.
    mock.module("@/lib/auth", { namedExports: { auth: { api: {} } } });
    mock.module("next/headers", { namedExports: { headers: async () => new Headers() } });
    ({ db, tables } = suite);
    actions = await import("./actions");
    pair = await makeStoryPair(suite, {
      label: "Scene chat fixture",
      otherEmail: "play-scene-chat-other@example.test",
    });

    // A finished session of mine with one scene in it, and one of theirs.
    const made = await db
      .insert(tables.storySessions)
      .values([
        { idStory: pair.mine, status: "DONE", idCreatedByUser: suite.testUser },
        { idStory: pair.theirs, status: "DONE", idCreatedByUser: pair.otherUser },
      ])
      .returning({ id: tables.storySessions.idStorySession });
    [session, theirSession] = made.map((row) => row.id);
    for (const id of [session, theirSession]) {
      await db
        .update(tables.storySessions)
        .set({ openAt: OPENED, doneAt: DONE })
        .where(eq(tables.storySessions.idStorySession, id));
    }
    const [scene] = await db
      .insert(tables.storyScenes)
      .values({
        idStory: pair.mine,
        sceneTitle: "Fixture scene played in the session",
        idStorySession: session,
        idCreatedByUser: suite.testUser,
      })
      .returning({ id: tables.storyScenes.idStoryScene });
    sessionScene = scene.id;

    await say(pair.mine, null, "before the session opened", at(-30));
    await say(pair.mine, null, "on no scene, as it opened", at(1));
    await say(pair.mine, sessionScene, "first on the session's scene", at(10));
    await say(pair.mine, sessionScene, "second on the session's scene", at(20));
    await say(pair.mine, pair.myScene, "on a scene of no session", at(30));
    await say(pair.mine, null, "on no scene, near the end", at(200));
    await say(pair.mine, null, "after the session was done", at(300));
    await say(pair.theirs, pair.theirScene, "said at their table", at(10));
  });

  after(async () => {
    if (!db) return;
    await removeStoryPair(suite, pair);
  });

  it("reads a scene's lines, oldest first, though nothing is being played", async () => {
    const page = await actions.sa_listSceneChat(sessionScene);

    expect(texts(page)).toEqual(["first on the session's scene", "second on the session's scene"]);
    expect(page.hasPrevious).toBe(false);
  });

  it("reads nothing of a scene another storyteller tells", async () => {
    expect(await actions.sa_listSceneChat(pair.theirScene)).toEqual({
      chats: [],
      hasPrevious: false,
    });
  });

  it("reads a session's scenes' lines with those said on no scene while it ran", async () => {
    const page = await actions.sa_listSessionChat(session);

    expect(texts(page)).toEqual([
      "on no scene, as it opened",
      "first on the session's scene",
      "second on the session's scene",
      "on no scene, near the end",
    ]);
  });

  it("reads nothing of a session another storyteller ran", async () => {
    expect(await actions.sa_listSessionChat(theirSession)).toEqual({
      chats: [],
      hasPrevious: false,
    });
  });

  it("pages back from a line, a page at a time", async () => {
    const [scene] = await db
      .insert(tables.storyScenes)
      .values({
        idStory: pair.mine,
        sceneTitle: "Fixture long scene",
        idCreatedByUser: suite.testUser,
      })
      .returning({ id: tables.storyScenes.idStoryScene });
    await db.insert(tables.chats).values(
      Array.from({ length: 103 }, (_, index) => ({
        idStory: pair.mine,
        idStoryScene: scene.id,
        chatText: `line ${index + 1}`,
        createdAt: at(index),
        idCreatedByUser: suite.testUser,
      })),
    );

    const newest = await actions.sa_listSceneChat(scene.id);
    expect(newest.hasPrevious).toBe(true);
    expect(texts(newest).at(0)).toBe("line 4");
    expect(texts(newest).at(-1)).toBe("line 103");

    const older = await actions.sa_listSceneChat(scene.id, newest.chats[0].idChat);
    expect(texts(older)).toEqual(["line 1", "line 2", "line 3"]);
    expect(older.hasPrevious).toBe(false);
  });

  it("reads nothing for a guest", async () => {
    await db
      .update(tables.user)
      .set({ isAnonymous: true })
      .where(eq(tables.user.id, suite.testUser));
    try {
      await expect(actions.sa_listSceneChat(sessionScene)).rejects.toThrow();
    } finally {
      await db
        .update(tables.user)
        .set({ isAnonymous: false })
        .where(eq(tables.user.id, suite.testUser));
    }
  });
});
