// Integration test against the real database, skipped when DATABASE_URL is
// unset so `just test` stays green offline. `before` inserts a second user and
// the stories each branch needs: one the second user tells and the test user
// plays in, one the test user owns but switched off, one they own but
// archived, and a stranger's. Fixture ids are positive and left to the
// database default, so they never collide with the seed's negative ids.
import { after, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { and, eq, inArray, sql } from "drizzle-orm";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";
import { makeTestUser, removeTestUser } from "@/test/test-user";

const TEST_USER_EMAIL = "play-id-actions@example.test";
let testUser = "";

// Who the actions think is asking; each test that changes it sets it back.
// Writing a scene up tells every table it changed, and notes on an element
// send the element again; mocked so the tests see them reached for, and so
// nothing publishes after the pool has closed.
const publishSceneChanged = mock.fn(async (_idStory: number) => {});
const publishElementChanged = mock.fn(async (_idStory: number, _idElement: number) => {});
const publishSceneElement = mock.fn(
  async (_idStory: number, _idStoryScene: number, _idElement: number) => {},
);

// The chat's lines go out over the broker after the action answers; run
// at once here, and caught, so the tests see what was sent.
const publishChat = mock.fn(async (_idStory: number, _chat: unknown, _type?: string) => {});
const publishChatDeleted = mock.fn(async (_idStory: number, _idChat: number) => {});
const publishTableCount = mock.fn(async (_idStory: number, _atTable: number) => {});
const publishLater = (work: () => Promise<void>) => void work();

// A guest leaving is signed out through Better Auth; mocked, since there is
// no request here for it to clear a cookie on.
const signOut = mock.fn(async (_options: { headers: Headers }) => ({ success: true }));
const GUEST_EMAIL = "play-id-actions-guest@example.test";

// publishLater runs its work at once but does not wait on it, and the head
// count reads the database before publishing, so a test waits for the call.
async function waitForCall(fn: { mock: { callCount(): number } }, count = 1) {
  for (let i = 0; i < 50 && fn.mock.callCount() < count; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

let actions: typeof import("./actions");

let db: Db;
let tables: Tables;

let otherUserId = "";
let secondPlayerId = "";
let playsIn = 0;
let ownsInactive = 0;
let ownsArchived = 0;
let stranger = 0;
let fixtureStoryIds: number[] = [];

describeWithDb("play table actions", { email: TEST_USER_EMAIL }, (suite) => {
  before(async () => {
    mock.module("@/lib/realtime/publish-scene", {
      namedExports: { publishSceneChanged, publishElementChanged, publishSceneElement },
    });
    mock.module("@/lib/realtime/publish", {
      namedExports: { publishChat, publishChatDeleted, publishLater, publishTableCount },
    });
    mock.module("@/lib/auth", { namedExports: { auth: { api: { signOut } } } });
    mock.module("next/headers", { namedExports: { headers: async () => new Headers() } });
    ({ db, tables } = suite);
    testUser = suite.testUser;
    suite.caller = testUser;
    actions = await import("./actions");

    otherUserId = await suite.makeUser("play-table-fixture@example.test", {
      name: "Play Table Fixture",
    });

    secondPlayerId = await suite.makeUser("play-table-fixture-2@example.test", {
      name: "Play Table Fixture Two",
    });

    const inserted = await db
      .insert(tables.stories)
      .values([
        { title: "Play table fixture — plays in", idCreatedByUser: otherUserId },
        { title: "Play table fixture — inactive", idCreatedByUser: testUser, isActive: false },
        { title: "Play table fixture — archived", idCreatedByUser: testUser, isArchived: true },
        { title: "Play table fixture — stranger", idCreatedByUser: otherUserId },
      ])
      .returning({ idStory: tables.stories.idStory });
    [playsIn, ownsInactive, ownsArchived, stranger] = inserted.map((row) => row.idStory);
    fixtureStoryIds = inserted.map((row) => row.idStory);

    await db.insert(tables.storyPlayers).values([
      { idStory: playsIn, idUser: testUser },
      { idStory: playsIn, idUser: secondPlayerId },
    ]);
  });

  beforeEach(async () => {
    suite.caller = testUser;
    // Deleting the sessions clears the story's pointer (ON DELETE SET NULL)
    // and their session_players rows (CASCADE); waiting rows have no
    // session, so they go by story.
    await db
      .delete(tables.sessionPlayers)
      .where(inArray(tables.sessionPlayers.idStory, fixtureStoryIds));
    await db.delete(tables.storySessions).where(eq(tables.storySessions.idStory, playsIn));
  });

  after(async () => {
    if (!db) return;
    if (fixtureStoryIds.length) {
      // session_players and story_sessions cascade with their story;
      // story_players does not.
      await db
        .delete(tables.storyPlayers)
        .where(inArray(tables.storyPlayers.idStory, fixtureStoryIds));
      await db.delete(tables.stories).where(inArray(tables.stories.idStory, fixtureStoryIds));
    }
    await removeTestUser(db, tables, GUEST_EMAIL);
  });

  async function openSession(idStory: number, status: string): Promise<number> {
    const [session] = await db
      .insert(tables.storySessions)
      .values({ idStory, idCreatedByUser: otherUserId, status })
      .returning({ id: tables.storySessions.idStorySession });
    await db
      .update(tables.stories)
      .set({ idStorySession: session.id })
      .where(eq(tables.stories.idStory, idStory));
    return session.id;
  }

  // The test user's rows at the played-in story, oldest first.
  async function myRows() {
    return db
      .select({
        idStorySession: tables.sessionPlayers.idStorySession,
        status: tables.sessionPlayers.status,
        waitingAt: tables.sessionPlayers.waitingAt,
      })
      .from(tables.sessionPlayers)
      .where(
        and(
          eq(tables.sessionPlayers.idStory, playsIn),
          eq(tables.sessionPlayers.idCreatedByUser, testUser),
        ),
      )
      .orderBy(tables.sessionPlayers.idSessionPlayer);
  }

  describe("sa_getPlayStory", () => {
    it("gives a player the story, not as its owner", async () => {
      const story = await actions.sa_getPlayStory(playsIn);
      expect(story).toMatchObject({
        idStory: playsIn,
        isOwner: false,
        isActive: true,
        isArchived: false,
        hasOpenSession: false,
      });
    });

    it("gives the storyteller their own story with its flags", async () => {
      expect(await actions.sa_getPlayStory(ownsInactive)).toMatchObject({
        isOwner: true,
        isActive: false,
      });
      expect(await actions.sa_getPlayStory(ownsArchived)).toMatchObject({
        isOwner: true,
        isArchived: true,
      });
    });

    it("gives a stranger and a bad id the same nothing", async () => {
      expect(await actions.sa_getPlayStory(stranger)).toBeNull();
      expect(await actions.sa_getPlayStory(2 ** 40)).toBeNull();
    });

    it("counts an OPEN or RESUMED current session as under way, and a SUSPENDED one not", async () => {
      await openSession(playsIn, "OPEN");
      expect((await actions.sa_getPlayStory(playsIn))?.hasOpenSession).toBe(true);

      await db
        .update(tables.storySessions)
        .set({ status: "SUSPENDED" })
        .where(eq(tables.storySessions.idStory, playsIn));
      expect((await actions.sa_getPlayStory(playsIn))?.hasOpenSession).toBe(false);
    });
  });

  describe("sa_activateStory", () => {
    it("switches the caller's own story back on", async () => {
      expect(await actions.sa_activateStory(ownsInactive)).toEqual({ ok: true });
      const [row] = await db
        .select({ isActive: tables.stories.isActive })
        .from(tables.stories)
        .where(eq(tables.stories.idStory, ownsInactive));
      expect(row.isActive).toBe(true);
      await db
        .update(tables.stories)
        .set({ isActive: false })
        .where(eq(tables.stories.idStory, ownsInactive));
    });

    it("refuses a story the caller only plays in", async () => {
      await db
        .update(tables.stories)
        .set({ isActive: false })
        .where(eq(tables.stories.idStory, playsIn));
      const result = await actions.sa_activateStory(playsIn);
      await db
        .update(tables.stories)
        .set({ isActive: true })
        .where(eq(tables.stories.idStory, playsIn));
      expect(result.ok).toBe(false);
    });
  });

  describe("sa_waitForSession", () => {
    it("puts a player in the room as WAITING and counts them", async () => {
      const state = await actions.sa_waitForSession(playsIn);
      expect(state).toMatchObject({
        waitingCount: 1,
        hasOpenSession: false,
        isUnplayable: false,
      });
      expect(Date.now() - state!.waitingSince.getTime()).toBeLessThan(60_000);
      expect(await myRows()).toEqual([
        { idStorySession: null, status: "WAITING", waitingAt: expect.any(Date) },
      ]);
    });

    it("keeps the clock running across heartbeats", async () => {
      const first = await actions.sa_waitForSession(playsIn);
      const second = await actions.sa_waitForSession(playsIn);
      expect(second!.waitingSince.getTime()).toBe(first!.waitingSince.getTime());
      expect(await myRows()).toHaveLength(1);
    });

    it("leaves a quiet row WAITING but uncounted, and restarts its clock when it comes back", async () => {
      await actions.sa_waitForSession(playsIn);
      // An explicit updated_at survives set_updated_at, which only stamps
      // one when the update leaves it alone.
      await db
        .update(tables.sessionPlayers)
        .set({
          waitingAt: sql`now() - interval '2 hours'`,
          updatedAt: sql`now() - interval '1 hour'`,
        })
        .where(eq(tables.sessionPlayers.idStory, playsIn));

      // A second player's beat counts only themselves, and moves nobody.
      suite.caller = secondPlayerId;
      expect((await actions.sa_waitForSession(playsIn))?.waitingCount).toBe(1);
      expect((await myRows())[0].status).toBe("WAITING");

      suite.caller = testUser;
      const back = await actions.sa_waitForSession(playsIn);
      expect(Date.now() - back!.waitingSince.getTime()).toBeLessThan(60_000);
      expect(back!.waitingCount).toBe(2);
    });

    it("hears when a session opens, without making a row", async () => {
      await openSession(playsIn, "RESUMED");
      expect((await actions.sa_waitForSession(playsIn))?.hasOpenSession).toBe(true);
      expect(await myRows()).toHaveLength(0);
    });

    it("turns away a stranger without a row", async () => {
      expect(await actions.sa_waitForSession(stranger)).toBeNull();
      const rows = await db
        .select()
        .from(tables.sessionPlayers)
        .where(eq(tables.sessionPlayers.idStory, stranger));
      expect(rows).toHaveLength(0);
    });
  });

  describe("sa_leaveWaitingRoom", () => {
    it("deletes the caller's waiting row, and a return starts a new one", async () => {
      await actions.sa_waitForSession(playsIn);
      await actions.sa_leaveWaitingRoom(playsIn);
      expect(await myRows()).toEqual([]);

      await actions.sa_waitForSession(playsIn);
      expect(await myRows()).toEqual([
        expect.objectContaining({ idStorySession: null, status: "WAITING" }),
      ]);
    });

    it("leaves a row already attached to a session alone", async () => {
      await openSession(playsIn, "OPEN");
      await actions.sa_joinSession(playsIn);
      await actions.sa_leaveWaitingRoom(playsIn);
      expect(await myRows()).toEqual([expect.objectContaining({ status: "PRESENT" })]);
    });
  });

  describe("sa_joinSession", () => {
    it("tells every table how many are now at it: the players seated and the storyteller", async () => {
      publishTableCount.mock.resetCalls();
      await openSession(playsIn, "OPEN");

      await actions.sa_joinSession(playsIn);
      await waitForCall(publishTableCount);
      expect(publishTableCount.mock.calls[0].arguments).toEqual([playsIn, 2]);
      expect((await actions.sa_listChats(playsIn)).atTable).toBe(2);

      suite.caller = secondPlayerId;
      await actions.sa_joinSession(playsIn);
      await waitForCall(publishTableCount, 2);
      expect(publishTableCount.mock.calls[1].arguments).toEqual([playsIn, 3]);
    });

    it("attaches the waiting row to the open session as PRESENT", async () => {
      await actions.sa_waitForSession(playsIn);
      const idSession = await openSession(playsIn, "OPEN");

      await actions.sa_joinSession(playsIn);

      expect(await myRows()).toEqual([
        { idStorySession: idSession, status: "PRESENT", waitingAt: expect.any(Date) },
      ]);
    });

    it("seats a player who came straight to the table", async () => {
      const idSession = await openSession(playsIn, "OPEN");
      await actions.sa_joinSession(playsIn);
      await actions.sa_joinSession(playsIn);

      expect(await myRows()).toEqual([
        { idStorySession: idSession, status: "PRESENT", waitingAt: null },
      ]);
    });

    it("brings a returning player back on their session row and closes the waiting one", async () => {
      const idSession = await openSession(playsIn, "OPEN");
      await actions.sa_joinSession(playsIn);
      await db
        .update(tables.sessionPlayers)
        .set({ status: "AWAY" })
        .where(eq(tables.sessionPlayers.idStorySession, idSession));
      // They waited again while the session was paused.
      await db
        .update(tables.storySessions)
        .set({ status: "SUSPENDED" })
        .where(eq(tables.storySessions.idStorySession, idSession));
      await actions.sa_waitForSession(playsIn);
      await db
        .update(tables.storySessions)
        .set({ status: "RESUMED" })
        .where(eq(tables.storySessions.idStorySession, idSession));

      await actions.sa_joinSession(playsIn);

      expect(await myRows()).toEqual([
        expect.objectContaining({ idStorySession: idSession, status: "PRESENT" }),
        expect.objectContaining({ idStorySession: null, status: "LEFT" }),
      ]);
    });

    it("does nothing while no session is being played, or for the storyteller", async () => {
      await actions.sa_joinSession(playsIn);
      suite.caller = otherUserId;
      await openSession(playsIn, "OPEN");
      await actions.sa_joinSession(playsIn);

      const rows = await db
        .select()
        .from(tables.sessionPlayers)
        .where(eq(tables.sessionPlayers.idStory, playsIn));
      expect(rows).toHaveLength(0);
    });
  });

  describe("sa_getPlayScene and sa_getStoryChannel", () => {
    let docks = 0;
    let zed = 0;
    let ghost = 0;
    const env = { ...process.env };

    before(async () => {
      [{ id: docks }] = await db
        .insert(tables.storyScenes)
        .values({
          idStory: playsIn,
          sceneTitle: "Play fixture docks",
          tags: ["scene", "elements"],
          idCreatedByUser: otherUserId,
        })
        .returning({ id: tables.storyScenes.idStoryScene });
      [{ id: zed }, { id: ghost }] = await db
        .insert(tables.elements)
        .values([
          {
            idStory: playsIn,
            kind: "PERSON",
            name: "Play fixture Zed",
            notes: "The villain",
            privateNotes: "Play fixture secret of Zed's",
            idCreatedByUser: otherUserId,
          },
          {
            idStory: playsIn,
            kind: "PERSON",
            name: "Play fixture ghost",
            idCreatedByUser: otherUserId,
          },
        ])
        .returning({ id: tables.elements.idElement });
      await db.insert(tables.sceneElements).values([
        {
          idStoryScene: docks,
          idElement: zed,
          tags: ["scene"],
          privateNotes: "Play fixture secret of the docks",
          idCreatedByUser: otherUserId,
        },
        {
          idStoryScene: docks,
          idElement: ghost,
          status: "INVISIBLE",
          idCreatedByUser: otherUserId,
        },
      ]);
    });

    beforeEach(() => {
      process.env.MQTT_ADDRESS = "broker.example.test";
      process.env.MQTT_PLAYER_USERNAME = "player";
      process.env.MQTT_PLAYER_PASSWORD = "pw";
      delete process.env.MQTT_WS_TLS_PORT;
    });

    after(() => {
      process.env = { ...env };
    });

    async function onScene(idStoryScene: number | null) {
      const id = await openSession(playsIn, "OPEN");
      await db
        .update(tables.storySessions)
        .set({ idStoryScene })
        .where(eq(tables.storySessions.idStorySession, id));
      return id;
    }

    it("answers an intro scene with its kind", async () => {
      const { createScene } = await import("@/db/scenes");
      const intro = await createScene({
        idStory: playsIn,
        title: "Play fixture intro",
        kind: "INTRO",
        userId: otherUserId,
      });
      try {
        await onScene(intro);
        expect((await actions.sa_getPlayScene(playsIn))?.scene?.kind).toBe("INTRO");
        await onScene(docks);
        expect((await actions.sa_getPlayScene(playsIn))?.scene?.kind).toBe("STANDARD");
      } finally {
        await db
          .update(tables.storySessions)
          .set({ idStoryScene: null })
          .where(eq(tables.storySessions.idStoryScene, intro));
        await db.delete(tables.storyScenes).where(eq(tables.storyScenes.idStoryScene, intro));
      }
    });

    it("lets a player write up the scene being played, and no one else, and the storyteller any scene", async () => {
      const textOf = async () =>
        (
          await db
            .select({
              description: tables.storyScenes.sceneDescription,
              notes: tables.storyScenes.notes,
              status: tables.storyScenes.status,
            })
            .from(tables.storyScenes)
            .where(eq(tables.storyScenes.idStoryScene, docks))
        )[0];
      const { status: was } = await textOf();
      const line = { description: " Fog on the water. ", notes: "The ferryman was already dead." };

      try {
        // The test user plays in the story, but nothing is being played: the
        // scene is prep, which is the storyteller's alone.
        await db
          .update(tables.stories)
          .set({ idStorySession: null })
          .where(eq(tables.stories.idStory, playsIn));
        expect(await actions.sa_setPlaySceneText(playsIn, docks, line)).toEqual({
          ok: false,
          errors: { root: "That scene is not being played." },
        });
        expect(await textOf()).toMatchObject({ description: null, notes: null });

        // On the table, it is theirs to write up.
        await onScene(docks);
        publishSceneChanged.mock.resetCalls();
        expect(await actions.sa_setPlaySceneText(playsIn, docks, line)).toEqual({
          ok: true,
          text: { description: "Fog on the water.", notes: "The ferryman was already dead." },
        });
        expect(await textOf()).toMatchObject({
          description: "Fog on the water.",
          notes: "The ferryman was already dead.",
        });
        expect(publishSceneChanged.mock.calls.map((call) => call.arguments)).toEqual([[playsIn]]);

        expect(
          await actions.sa_setPlaySceneText(playsIn, docks, {
            description: "x".repeat(8001),
            notes: "",
          }),
        ).toEqual({
          ok: false,
          errors: { description: "Keep the description under 8000 characters." },
        });
        // A scene of a story the caller is not seated at, under either story's id.
        expect(
          await actions.sa_setPlaySceneText(stranger, docks, { description: "Mine", notes: "" }),
        ).toEqual({ ok: false, errors: { root: "You are not at this story's table." } });
        expect(await textOf()).toMatchObject({ description: "Fog on the water." });

        // Finished, the scene is closed to the players even while the table
        // is still on it.
        await db
          .update(tables.storyScenes)
          .set({ status: "COMPLETE" })
          .where(eq(tables.storyScenes.idStoryScene, docks));
        expect(
          await actions.sa_setPlaySceneText(playsIn, docks, { description: "Late", notes: "" }),
        ).toEqual({
          ok: false,
          errors: { root: "That scene is complete, so nothing in it can change." },
        });
        expect(await textOf()).toMatchObject({ description: "Fog on the water." });

        // The storyteller writes any scene of the story, played or not, as
        // from the storyboard.
        await db
          .update(tables.stories)
          .set({ idStorySession: null })
          .where(eq(tables.stories.idStory, playsIn));
        suite.caller = otherUserId;
        expect(
          await actions.sa_setPlaySceneText(playsIn, docks, { description: "Prep.", notes: "" }),
        ).toEqual({ ok: true, text: { description: "Prep.", notes: null } });
      } finally {
        suite.caller = testUser;
        await db
          .update(tables.storyScenes)
          .set({ sceneDescription: null, notes: null, status: was })
          .where(eq(tables.storyScenes.idStoryScene, docks));
      }
    });

    it("lets a player untap a tapped card whose info is showing, logging who did it", async () => {
      publishSceneElement.mock.resetCalls();
      const zedLink = and(
        eq(tables.sceneElements.idStoryScene, docks),
        eq(tables.sceneElements.idElement, zed),
      );
      // The untap names the link, not the element: an element may be in the
      // scene more than once.
      const linkIdOf = async (idElement: number) =>
        (
          await db
            .select({ id: tables.sceneElements.idSceneElement })
            .from(tables.sceneElements)
            .where(
              and(
                eq(tables.sceneElements.idStoryScene, docks),
                eq(tables.sceneElements.idElement, idElement),
              ),
            )
        )[0].id;
      const zedLinkId = await linkIdOf(zed);
      const ghostLinkId = await linkIdOf(ghost);
      const linkOf = async () =>
        (
          await db
            .select({ status: tables.sceneElements.status, log: tables.sceneElements.activityLog })
            .from(tables.sceneElements)
            .where(zedLink)
        )[0];
      type Entry = {
        activityCategory: string;
        userId: string | null;
        activityData: { previousStatus: string; status: string; userName?: string };
      };
      const notPlayed = { ok: false, error: "That scene is not being played." };

      try {
        // Nothing to untap until the scene is on, the card is tapped and its
        // info is showing.
        expect(await actions.sa_untapPlaySceneElement(playsIn, docks, zedLinkId)).toEqual(
          notPlayed,
        );
        await onScene(docks);
        expect(await actions.sa_untapPlaySceneElement(playsIn, docks, zedLinkId)).toEqual({
          ok: false,
          error: "That element is not tapped.",
        });
        await db
          .update(tables.sceneElements)
          .set({ status: "TAPPED", showInfo: false })
          .where(zedLink);
        expect(await actions.sa_untapPlaySceneElement(playsIn, docks, zedLinkId)).toEqual({
          ok: false,
          error: "That element's info is not showing.",
        });
        await db.update(tables.sceneElements).set({ showInfo: true }).where(zedLink);
        const before = ((await linkOf()).log as Entry[]).length;

        expect(await actions.sa_untapPlaySceneElement(playsIn, docks, zedLinkId)).toEqual({
          ok: true,
          status: "READY",
        });
        const link = await linkOf();
        expect(link.status).toBe("READY");
        // The database logs the move itself; the player's untap adds who did it.
        const log = link.log as Entry[];
        expect(log.length).toBeGreaterThan(before);
        expect(log[log.length - 1]).toMatchObject({
          activityCategory: "untap_log",
          userId: testUser,
          activityData: { previousStatus: "TAPPED", status: "READY" },
        });
        expect(typeof log[log.length - 1].activityData.userName).toBe("string");
        expect(publishSceneElement.mock.calls.map((call) => call.arguments)).toEqual([
          [playsIn, docks, zedLinkId],
        ]);
        // The table says so in the chat, as a line of its own.
        const [said] = await db
          .select()
          .from(tables.chats)
          .where(eq(tables.chats.idStory, playsIn))
          .orderBy(sql`id_chat desc`)
          .limit(1);
        expect(said).toMatchObject({
          idStoryScene: docks,
          isSystem: true,
          idCreatedByUser: testUser,
        });
        expect(said.chatText).toMatch(/ untapped Play fixture Zed$/);

        // The hidden ghost cannot be seen, let alone untapped; a stranger
        // is turned away; a complete scene takes no change.
        await db
          .update(tables.sceneElements)
          .set({ status: "TAPPED", showInfo: true })
          .where(zedLink);
        expect(await actions.sa_untapPlaySceneElement(playsIn, docks, ghostLinkId)).toEqual({
          ok: false,
          error: "That element is not in this scene.",
        });
        expect(await actions.sa_untapPlaySceneElement(stranger, docks, zedLinkId)).toEqual({
          ok: false,
          error: "You are not at this story's table.",
        });
        await db
          .update(tables.storyScenes)
          .set({ status: "COMPLETE" })
          .where(eq(tables.storyScenes.idStoryScene, docks));
        expect(await actions.sa_untapPlaySceneElement(playsIn, docks, zedLinkId)).toEqual({
          ok: false,
          error: "That scene is complete, so nothing in it can change.",
        });
        expect((await linkOf()).status).toBe("TAPPED");
        expect(publishSceneElement.mock.callCount()).toBe(1);
      } finally {
        await db
          .update(tables.storyScenes)
          .set({ status: "ACTIVE" })
          .where(eq(tables.storyScenes.idStoryScene, docks));
        await db
          .update(tables.sceneElements)
          .set({ status: "READY", showInfo: true })
          .where(zedLink);
      }
    });

    it("gives a player the scene with the elements they may see, whole, their notes included", async () => {
      const session = await onScene(docks);
      const scene = await actions.sa_getPlayScene(playsIn);
      expect(scene).toMatchObject({
        idStorySession: session,
        scene: { idStoryScene: docks, title: "Play fixture docks" },
        tags: ["scene", "elements"],
        wideTags: [],
      });
      // The stacks the storyteller widened come with the scene, so every
      // table draws them wide, a late comer's too.
      await db
        .update(tables.storyScenes)
        .set({ wideTags: ["elements"] })
        .where(eq(tables.storyScenes.idStoryScene, docks));
      expect((await actions.sa_getPlayScene(playsIn))?.wideTags).toEqual(["elements"]);
      await db
        .update(tables.storyScenes)
        .set({ wideTags: [] })
        .where(eq(tables.storyScenes.idStoryScene, docks));
      // And how the storyteller has its elements drawn, pills until they
      // choose cards, which a player is shown unless they chose for themselves.
      expect(scene?.elementView).toEqual({ view: "PILL", size: "MEDIUM" });
      await db
        .update(tables.storyScenes)
        .set({ elementView: "CARD", cardSize: "SMALL" })
        .where(eq(tables.storyScenes.idStoryScene, docks));
      expect((await actions.sa_getPlayScene(playsIn))?.elementView).toEqual({
        view: "CARD",
        size: "SMALL",
      });
      await db
        .update(tables.storyScenes)
        .set({ elementView: "PILL", cardSize: "MEDIUM" })
        .where(eq(tables.storyScenes.idStoryScene, docks));
      expect(scene!.items.map((item) => item.element.name)).toEqual(["Play fixture Zed"]);
      expect(scene!.items[0].element.notes).toBe("The villain");
      expect(scene!.items[0].sceneElement).toMatchObject({ idStoryScene: docks, tags: ["scene"] });
      // The storyteller's private notes, the element's and the link's, are
      // nowhere in what a player is sent.
      expect(JSON.stringify(scene)).not.toContain("Play fixture secret");
    });

    it("lets a player keep notes on an element, logged with who wrote them, and no one else", async () => {
      publishElementChanged.mock.resetCalls();
      const stored = async () =>
        (
          await db
            .select({ notes: tables.elements.notes, log: tables.elements.activityLog })
            .from(tables.elements)
            .where(eq(tables.elements.idElement, zed))
        )[0];
      type Entry = {
        activityCategory: string;
        userId: string | null;
        activityData: { previousNotes: string | null; notes: string | null; userName?: string };
      };
      const before = ((await stored()).log as Entry[]).length;

      try {
        // A player writes only on an element they can see: with no scene
        // on, none; on the docks, Zed but not the hidden ghost.
        const unseen = { ok: false, error: "That element is not in this scene." };
        expect(await actions.sa_setPlayElementNotes(playsIn, zed, "Too soon")).toEqual(unseen);
        await onScene(docks);
        expect(await actions.sa_setPlayElementNotes(playsIn, ghost, "A ghost?")).toEqual(unseen);
        expect(((await stored()).log as Entry[]).length).toBe(before);

        // Trimmed, stored, logged against the element with the player's id
        // and name and the notes before and after, and sent to every table.
        expect(
          await actions.sa_setPlayElementNotes(playsIn, zed, "  Owes the harbourmaster. "),
        ).toEqual({ ok: true, notes: "Owes the harbourmaster." });
        let row = await stored();
        expect(row.notes).toBe("Owes the harbourmaster.");
        let log = row.log as Entry[];
        expect(log).toHaveLength(before + 1);
        expect(log[before]).toMatchObject({
          activityCategory: "notes_change_log",
          userId: testUser,
          activityData: { previousNotes: "The villain", notes: "Owes the harbourmaster." },
        });
        expect(typeof log[before].activityData.userName).toBe("string");
        expect(publishElementChanged.mock.calls.map((call) => call.arguments)).toEqual([
          [playsIn, zed],
        ]);

        // The same notes again write nothing, log nothing and send nothing.
        expect(
          await actions.sa_setPlayElementNotes(playsIn, zed, "Owes the harbourmaster."),
        ).toEqual({ ok: true, notes: "Owes the harbourmaster." });
        expect(((await stored()).log as Entry[]).length).toBe(before + 1);
        expect(publishElementChanged.mock.callCount()).toBe(1);

        // Empty is null, as the column holds it, and that is a change too.
        expect(await actions.sa_setPlayElementNotes(playsIn, zed, " ")).toEqual({
          ok: true,
          notes: null,
        });
        row = await stored();
        expect(row.notes).toBeNull();
        log = row.log as Entry[];
        expect(log).toHaveLength(before + 2);
        expect(log[before + 1].activityData).toMatchObject({
          previousNotes: "Owes the harbourmaster.",
          notes: null,
        });

        expect(await actions.sa_setPlayElementNotes(playsIn, zed, "x".repeat(8001))).toEqual({
          ok: false,
          error: "Keep the notes under 8000 characters.",
        });
        // Not at the table, or an element of another story under this one's id.
        expect(await actions.sa_setPlayElementNotes(stranger, zed, "Mine now")).toEqual({
          ok: false,
          error: "You are not at this story's table.",
        });
        expect(await actions.sa_setPlayElementNotes(playsIn, 2 ** 20, "Nobody's")).toEqual({
          ok: false,
          error: "That element is not part of this story.",
        });
        expect(((await stored()).log as Entry[]).length).toBe(before + 2);

        // The storyteller sees every element, the hidden ghost included.
        suite.caller = otherUserId;
        expect(await actions.sa_setPlayElementNotes(playsIn, ghost, "Drowned, 1842")).toEqual({
          ok: true,
          notes: "Drowned, 1842",
        });
      } finally {
        suite.caller = testUser;
        await db
          .update(tables.elements)
          .set({ notes: "The villain" })
          .where(eq(tables.elements.idElement, zed));
        await db
          .update(tables.elements)
          .set({ notes: null })
          .where(eq(tables.elements.idElement, ghost));
      }
    });

    it("keeps an element's description back while its link does not show its info", async () => {
      await onScene(docks);
      const zed = (await actions.sa_getPlayScene(playsIn))!.items[0].element.idElement;
      await db
        .update(tables.elements)
        .set({ description: "Keeps the docks." })
        .where(eq(tables.elements.idElement, zed));
      await db
        .update(tables.sceneElements)
        .set({ showInfo: false })
        .where(eq(tables.sceneElements.idElement, zed));
      try {
        const [item] = (await actions.sa_getPlayScene(playsIn))!.items;
        expect(item.element.description).toBeNull();
        expect(item.sceneElement.showInfo).toBe(false);
      } finally {
        await db
          .update(tables.sceneElements)
          .set({ showInfo: true })
          .where(eq(tables.sceneElements.idElement, zed));
      }
      expect((await actions.sa_getPlayScene(playsIn))!.items[0].element.description).toBe(
        "Keeps the docks.",
      );
    });

    // The storyteller's full-size preview marks a picture with fog on it; the
    // players are told whether it is covered whole, and never that.
    it("gives a picture's copy as covered in fog or not, and never says it has fog active", async () => {
      await onScene(docks);
      const [item] = (await actions.sa_getPlayScene(playsIn))!.items;
      const [{ id: idAttachment }] = await db
        .insert(tables.attachments)
        .values({
          idStory: playsIn,
          status: "READY",
          url: "https://abc.public.blob.vercel-storage.com/uploads/u/fog-fixture.png",
          isUploaded: true,
          idCreatedByUser: testUser,
        })
        .returning({ id: tables.attachments.idAttachment });
      try {
        await db.insert(tables.attachmentUses).values({
          idAttachment,
          kind: "ELEMENT",
          idExternal: item.element.idElement,
          tags: ["cover"],
          idCreatedByUser: testUser,
        });
        await db.insert(tables.attachmentAnnotations).values({
          idAttachment,
          width: 100,
          height: 50,
          playerUrl: "https://abc.public.blob.vercel-storage.com/annotations/fog-copy.webp",
          idCreatedByUser: testUser,
        });
        const [shown] = (await actions.sa_getPlayScene(playsIn))!.items;
        expect(shown.element.imageFogCovered).toBe(true);
        expect(shown.element).not.toHaveProperty("imageFogActive");
      } finally {
        await db
          .delete(tables.attachments)
          .where(eq(tables.attachments.idAttachment, idAttachment));
      }
    });

    // The pictures a players' pill moves between in its full-size preview.
    it("gives a pill's pictures while its info is shown, the link's and the element's, the pill's group first, as the players see them", async () => {
      await onScene(docks);
      const links = await db
        .select({
          idSceneElement: tables.sceneElements.idSceneElement,
          idElement: tables.sceneElements.idElement,
        })
        .from(tables.sceneElements)
        .where(eq(tables.sceneElements.idStoryScene, docks));
      const zedLink = links.find((link) => link.idElement === zed)!.idSceneElement;
      const ghostLink = links.find((link) => link.idElement === ghost)!.idSceneElement;
      const blob = "https://abc.public.blob.vercel-storage.com";
      const files = await db
        .insert(tables.attachments)
        .values(
          ["cover", "fogged", "rendering", "link"].map((name) => ({
            idStory: playsIn,
            status: "READY",
            url: `${blob}/uploads/u/pill-${name}.png`,
            isUploaded: true,
            idCreatedByUser: testUser,
          })),
        )
        .returning({ id: tables.attachments.idAttachment });
      const [cover, fogged, rendering, link] = files.map((file) => file.id);
      try {
        await db.insert(tables.attachmentUses).values(
          [
            { idAttachment: cover, kind: "ELEMENT", idExternal: zed, tags: ["cover"] },
            { idAttachment: fogged, kind: "ELEMENT", idExternal: zed, tags: [] },
            { idAttachment: rendering, kind: "ELEMENT", idExternal: zed, tags: [] },
            { idAttachment: link, kind: "SCENE_ELEMENT", idExternal: zedLink, tags: [] },
            { idAttachment: cover, kind: "SCENE_ELEMENT", idExternal: ghostLink, tags: ["cover"] },
          ].map((use) => ({ ...use, idCreatedByUser: testUser })),
        );
        await db.insert(tables.attachmentAnnotations).values([
          {
            idAttachment: fogged,
            width: 100,
            height: 50,
            playerUrl: `${blob}/annotations/pill-fogged-copy.webp`,
            idCreatedByUser: testUser,
          },
          // Its players' copy not rendered yet: it is not shown at all.
          { idAttachment: rendering, width: 100, height: 50, idCreatedByUser: testUser },
        ]);

        const brief = (pictures: { idAttachment: number; isCover: boolean; source: string }[]) =>
          pictures.map(({ idAttachment, isCover, source }) => ({ idAttachment, isCover, source }));

        // The link has no cover of its own, so the pill shows the element's:
        // the element's first, its cover leading, then the link's. The
        // fogged one is its players' copy; the one still rendering is left out.
        const pictures = await actions.sa_getPlayPillPictures(playsIn, zedLink);
        expect(brief(pictures)).toEqual([
          { idAttachment: cover, isCover: true, source: "ELEMENT" },
          { idAttachment: fogged, isCover: false, source: "ELEMENT" },
          { idAttachment: link, isCover: false, source: "SCENE" },
        ]);
        expect(pictures.map((one) => one.url)).toEqual([
          `${blob}/uploads/u/pill-cover.png`,
          `${blob}/annotations/pill-fogged-copy.webp`,
          `${blob}/uploads/u/pill-link.png`,
        ]);

        // Once the link has a cover, the pill shows it, and the link's lead.
        await db
          .update(tables.attachmentUses)
          .set({ tags: ["cover"] })
          .where(
            and(
              eq(tables.attachmentUses.idAttachment, link),
              eq(tables.attachmentUses.kind, "SCENE_ELEMENT"),
            ),
          );
        expect(brief(await actions.sa_getPlayPillPictures(playsIn, zedLink))).toEqual([
          { idAttachment: link, isCover: true, source: "SCENE" },
          { idAttachment: cover, isCover: true, source: "ELEMENT" },
          { idAttachment: fogged, isCover: false, source: "ELEMENT" },
        ]);

        // With the info kept back, none; and none for a link the table does
        // not show, or one of another story.
        await db
          .update(tables.sceneElements)
          .set({ showInfo: false })
          .where(eq(tables.sceneElements.idSceneElement, zedLink));
        expect(await actions.sa_getPlayPillPictures(playsIn, zedLink)).toEqual([]);
        expect(await actions.sa_getPlayPillPictures(playsIn, ghostLink)).toEqual([]);
        expect(await actions.sa_getPlayPillPictures(stranger, zedLink)).toEqual([]);
      } finally {
        await db
          .update(tables.sceneElements)
          .set({ showInfo: true })
          .where(eq(tables.sceneElements.idSceneElement, zedLink));
        await db.delete(tables.attachments).where(
          inArray(
            tables.attachments.idAttachment,
            files.map((file) => file.id),
          ),
        );
      }
    });

    it("gives each element how full its link's health indicator is, and none of its stats", async () => {
      await onScene(docks);
      const pool = {
        label: "",
        description: "",
        rack: [],
        computedAs: "",
        visible: true,
        format: "number" as const,
        sticky: false,
        static: false,
        roll: "",
        global: false,
        upDown: false,
        leftRight: false,
        initialRoll: "",
        initialFrom: "",
      };
      const [system] = await db
        .insert(tables.systems)
        .values({
          systemName: "Fixture play health",
          statBlockDefinition: {
            healthIndicator: "life.hp",
            groups: [
              {
                name: "life",
                label: "",
                keyedBy: "",
                rollAll: false,
                canHaveMultiples: false,
                stats: [{ ...pool, name: "hp", type: "pool" }],
              },
            ],
          },
        })
        .returning({ idSystem: tables.systems.idSystem });
      await db
        .update(tables.stories)
        .set({ idSystem: system.idSystem })
        .where(eq(tables.stories.idStory, playsIn));
      try {
        const zed = (await actions.sa_getPlayScene(playsIn))!.items[0].element.idElement;
        await db
          .update(tables.sceneElements)
          .set({
            statBlocks: { [system.idSystem]: { life: { hp: { value: 1, min: 0, max: 4 } } } },
          })
          .where(eq(tables.sceneElements.idElement, zed));
        const [item] = (await actions.sa_getPlayScene(playsIn))!.items;
        expect(item.sceneElement.health).toBe(25);
        expect(item.sceneElement).not.toHaveProperty("statBlocks");
      } finally {
        await db
          .update(tables.sceneElements)
          .set({ statBlocks: {} })
          .where(eq(tables.sceneElements.idStoryScene, docks));
        await db
          .update(tables.stories)
          .set({ idSystem: null })
          .where(eq(tables.stories.idStory, playsIn));
        await db.delete(tables.systems).where(eq(tables.systems.idSystem, system.idSystem));
      }
    });

    it("is empty with no scene chosen, or nothing being played", async () => {
      const session = await onScene(null);
      expect(await actions.sa_getPlayScene(playsIn)).toEqual({
        idStorySession: session,
        scene: null,
        tags: [],
        coverUrl: null,
        items: [],
        hiddenAudio: [],
      });
      await db.delete(tables.storySessions).where(eq(tables.storySessions.idStory, playsIn));
      expect((await actions.sa_getPlayScene(playsIn))?.idStorySession).toBeNull();
    });

    // What a player's table plays, and the little it may know of an element
    // it cannot see: a hidden track's link and its sound, never its name.
    describe("an Audio element's sound", () => {
      const STORE = "https://abc.public.blob.vercel-storage.com";
      const RAIN_URL = `${STORE}/uploads/u/play-fixture-rain.mp3`;
      const BELL_URL = `${STORE}/uploads/u/play-fixture-bell.mp3`;
      // Stored on every link here: a track under way, for the players.
      const PLAYING = {
        startedAt: "2026-12-14T10:00:00.000Z",
        position: 3,
        loop: true,
        volume: 60,
        forPlayers: true,
      };
      const AUDIO_KEYS = ["loop", "mode", "position", "startedAt", "url", "volume"];
      let rain = 0;
      let bell = 0;
      let crate = 0;
      let rainLink = 0;
      let bellLink = 0;
      let crateLink = 0;
      let files: number[] = [];

      before(async () => {
        // A background track, an effect, and a thing that was an Audio
        // element once and kept its file (an element changed to another kind
        // keeps its audio-tagged use).
        [{ id: rain }, { id: bell }, { id: crate }] = await db
          .insert(tables.elements)
          .values([
            {
              idStory: playsIn,
              kind: "AUDIO",
              audioMode: "BACKGROUND",
              name: "Play fixture rain",
              idCreatedByUser: otherUserId,
            },
            {
              idStory: playsIn,
              kind: "AUDIO",
              audioMode: "EFFECT",
              name: "Play fixture bell",
              idCreatedByUser: otherUserId,
            },
            {
              idStory: playsIn,
              kind: "THING",
              name: "Play fixture crate",
              idCreatedByUser: otherUserId,
            },
          ])
          .returning({ id: tables.elements.idElement });
        files = (
          await db
            .insert(tables.attachments)
            .values(
              [RAIN_URL, BELL_URL].map((url) => ({
                idStory: playsIn,
                status: "READY",
                url,
                isUploaded: true,
                fileName: url.split("/").pop(),
                contentType: "audio/mpeg",
                idCreatedByUser: otherUserId,
              })),
            )
            .returning({ id: tables.attachments.idAttachment })
        ).map((row) => row.id);
        await db.insert(tables.attachmentUses).values(
          [
            [files[0], rain],
            [files[1], bell],
            [files[0], crate],
          ].map(([idAttachment, idExternal]) => ({
            idAttachment,
            kind: "ELEMENT",
            idExternal,
            tags: ["audio"],
            idCreatedByUser: otherUserId,
          })),
        );
        [{ id: rainLink }, { id: bellLink }, { id: crateLink }] = await db
          .insert(tables.sceneElements)
          .values(
            [rain, bell, crate].map((idElement) => ({
              idStoryScene: docks,
              idElement,
              playbackInfo: PLAYING,
              idCreatedByUser: otherUserId,
            })),
          )
          .returning({ id: tables.sceneElements.idSceneElement });
      });

      // The rain starts each case hidden and playing for the players, the
      // others shown.
      beforeEach(async () => {
        await db
          .update(tables.sceneElements)
          .set({ status: "READY", playbackInfo: PLAYING })
          .where(inArray(tables.sceneElements.idSceneElement, [rainLink, bellLink, crateLink]));
        await linkSet(rainLink, { status: "INVISIBLE" });
      });

      after(async () => {
        if (files.length) {
          await db
            .delete(tables.attachments)
            .where(inArray(tables.attachments.idAttachment, files));
        }
        await db
          .delete(tables.elements)
          .where(inArray(tables.elements.idElement, [rain, bell, crate]));
      });

      async function linkSet(
        idSceneElement: number,
        values: Partial<Tables["sceneElements"]["$inferInsert"]>,
      ) {
        await db
          .update(tables.sceneElements)
          .set(values)
          .where(eq(tables.sceneElements.idSceneElement, idSceneElement));
      }

      const linkIn = (scene: Awaited<ReturnType<typeof actions.sa_getPlayScene>>, id: number) =>
        scene!.items.find((item) => item.sceneElement.idSceneElement === id);

      it("gives a hidden background track that is playing as hidden audio, its link and its sound alone", async () => {
        await onScene(docks);
        const scene = await actions.sa_getPlayScene(playsIn);
        expect(linkIn(scene, rainLink)).toBeUndefined();
        expect(scene!.hiddenAudio).toEqual([
          {
            idSceneElement: rainLink,
            audio: {
              url: RAIN_URL,
              mode: "BACKGROUND",
              startedAt: "2026-12-14T10:00:00.000Z",
              position: 3,
              loop: true,
              volume: 60,
            },
          },
        ]);
        const [entry] = scene!.hiddenAudio;
        expect(Object.keys(entry).sort()).toEqual(["audio", "idSceneElement"]);
        expect(Object.keys(entry.audio).sort()).toEqual(AUDIO_KEYS);
        expect(JSON.stringify(scene!.hiddenAudio)).not.toContain("Play fixture rain");

        // Paused, it is not playing for anyone to keep in step with.
        await linkSet(rainLink, { playbackInfo: { ...PLAYING, startedAt: null } });
        expect((await actions.sa_getPlayScene(playsIn))!.hiddenAudio).toEqual([]);
      });

      it("gives no sound the storyteller keeps from the players, hidden or shown", async () => {
        await onScene(docks);
        await linkSet(rainLink, { playbackInfo: { ...PLAYING, forPlayers: false } });
        const hidden = await actions.sa_getPlayScene(playsIn);
        expect(hidden!.hiddenAudio).toEqual([]);
        expect(linkIn(hidden, rainLink)).toBeUndefined();

        await linkSet(rainLink, { status: "READY" });
        const shown = await actions.sa_getPlayScene(playsIn);
        expect(shown!.hiddenAudio).toEqual([]);
        expect(linkIn(shown, rainLink)!.sceneElement).not.toHaveProperty("audio");

        // For the players again, a shown track's sound is on its link.
        await linkSet(rainLink, { playbackInfo: PLAYING });
        const heard = await actions.sa_getPlayScene(playsIn);
        expect(heard!.hiddenAudio).toEqual([]);
        expect(linkIn(heard, rainLink)!.sceneElement.audio).toEqual({
          url: RAIN_URL,
          mode: "BACKGROUND",
          startedAt: "2026-12-14T10:00:00.000Z",
          position: 3,
          loop: true,
          volume: 60,
        });
        expect(Object.keys(linkIn(heard, rainLink)!.sceneElement.audio!).sort()).toEqual(
          AUDIO_KEYS,
        );
      });

      it("gives an effect as not playing, and no sound for an element that is no longer audio", async () => {
        await onScene(docks);
        const scene = await actions.sa_getPlayScene(playsIn);
        expect(linkIn(scene, bellLink)!.sceneElement.audio).toEqual({
          url: BELL_URL,
          mode: "EFFECT",
          startedAt: null,
          position: 0,
          loop: true,
          volume: 60,
        });
        expect(linkIn(scene, crateLink)!.sceneElement).not.toHaveProperty("audio");

        // Neither is hidden audio when hidden: an effect's playing is never
        // saved, and the crate has no sound.
        await linkSet(bellLink, { status: "INVISIBLE" });
        await linkSet(crateLink, { status: "INVISIBLE" });
        expect(
          (await actions.sa_getPlayScene(playsIn))!.hiddenAudio.map(
            (entry) => entry.idSceneElement,
          ),
        ).toEqual([rainLink]);
      });
    });

    describe("the table chat", () => {
      let cellar = 0;

      before(async () => {
        [{ id: cellar }] = await db
          .insert(tables.storyScenes)
          .values({
            idStory: playsIn,
            sceneTitle: "Play fixture cellar",
            idCreatedByUser: otherUserId,
          })
          .returning({ id: tables.storyScenes.idStoryScene });
      });

      beforeEach(async () => {
        publishChat.mock.resetCalls();
        await db.delete(tables.chats).where(eq(tables.chats.idStory, playsIn));
      });

      it("takes a line only from someone at the table while a session is played", async () => {
        expect(await actions.sa_postChat(playsIn, "Anyone?")).toEqual({
          ok: false,
          error: "The story is not being played, so there is no table to talk at.",
        });
        await onScene(docks);
        expect(await actions.sa_postChat(stranger, "Hello")).toEqual({
          ok: false,
          error: "You are not at this story's table.",
        });
        expect(await actions.sa_postChat(playsIn, "   ")).toEqual({
          ok: false,
          error: "Say something first.",
        });
        expect(
          await db.select().from(tables.chats).where(eq(tables.chats.idStory, playsIn)),
        ).toEqual([]);
        expect(publishChat.mock.callCount()).toBe(0);
      });

      it("saves a line against the scene being played, as said by the caller, and sends it", async () => {
        await onScene(docks);
        const result = await actions.sa_postChat(playsIn, "  Fog again. ");
        expect(result).toMatchObject({
          ok: true,
          chat: {
            idStoryScene: docks,
            idUser: testUser,
            text: "Fog again.",
            isSystem: false,
            isEdited: false,
          },
        });
        if (!result.ok) return;
        // A player is named as themselves; the storyteller as Storyteller.
        expect(result.chat.from).not.toBe("Storyteller");
        expect(publishChat.mock.calls[0].arguments).toEqual([playsIn, result.chat]);

        suite.caller = otherUserId;
        const told = await actions.sa_postChat(playsIn, "The ferry is late.");
        expect(told).toMatchObject({
          ok: true,
          chat: { from: "Storyteller", idUser: otherUserId },
        });
      });

      it("draws a line in the sender's profile colour and picture, where they chose them", async () => {
        await db.insert(tables.userPreferences).values({
          idUser: secondPlayerId,
          preferences: {
            "profile.color": "#46A758",
            "profile.avatarUrl": "https://example.test/second.png",
          },
          idCreatedByUser: secondPlayerId,
          idUpdatedByUser: secondPlayerId,
        });
        try {
          await onScene(docks);
          suite.caller = secondPlayerId;
          expect(await actions.sa_postChat(playsIn, "Over here.")).toMatchObject({
            ok: true,
            chat: { color: "#46A758", picture: "https://example.test/second.png" },
          });
          // No preferences and no provider picture: the chat's own fallbacks.
          suite.caller = otherUserId;
          expect(await actions.sa_postChat(playsIn, "Noted.")).toMatchObject({
            ok: true,
            chat: { color: null, picture: null },
          });
        } finally {
          await db
            .delete(tables.userPreferences)
            .where(eq(tables.userPreferences.idUser, secondPlayerId));
        }
      });

      it("opens on the scene being played, or on no scene since the session opened", async () => {
        const session = await onScene(docks);
        await actions.sa_postChat(playsIn, "At the docks");
        await db
          .update(tables.storySessions)
          .set({ idStoryScene: cellar })
          .where(eq(tables.storySessions.idStorySession, session));
        await actions.sa_postChat(playsIn, "In the cellar");
        // An old no-scene line from before this session opened stays out.
        await db.insert(tables.chats).values({
          idStory: playsIn,
          chatText: "Long ago",
          idCreatedByUser: testUser,
          createdAt: new Date("2020-01-01T00:00:00Z"),
        });

        const texts = async () =>
          (await actions.sa_listChats(playsIn)).chats.map((chat) => chat.text);
        expect(await texts()).toEqual(["In the cellar"]);

        await db
          .update(tables.storySessions)
          .set({ idStoryScene: null })
          .where(eq(tables.storySessions.idStorySession, session));
        await actions.sa_postChat(playsIn, "Between scenes");
        expect(await texts()).toEqual(["Between scenes"]);

        expect(await actions.sa_listChats(stranger)).toEqual({
          chats: [],
          hasPrevious: false,
          atTable: 0,
        });
      });

      it("opens on the last hundred lines and pages back through the rest", async () => {
        await onScene(docks);
        // 205 lines a second apart, so their order is plain.
        const start = Date.UTC(2026, 0, 1);
        await db.insert(tables.chats).values(
          Array.from({ length: 205 }, (_, i) => ({
            idStory: playsIn,
            idStoryScene: docks,
            chatText: `Line ${i}`,
            idCreatedByUser: testUser,
            createdAt: new Date(start + i * 1000),
          })),
        );

        const first = await actions.sa_listChats(playsIn);
        expect(first.chats).toHaveLength(100);
        expect(first.chats[0].text).toBe("Line 105");
        expect(first.chats[99].text).toBe("Line 204");
        expect(first.hasPrevious).toBe(true);

        const second = await actions.sa_listChats(playsIn, first.chats[0].idChat);
        expect(second.chats[0].text).toBe("Line 5");
        expect(second.chats[99].text).toBe("Line 104");
        expect(second.hasPrevious).toBe(true);

        const third = await actions.sa_listChats(playsIn, second.chats[0].idChat);
        expect(third.chats.map((chat) => chat.text)).toEqual([
          "Line 0",
          "Line 1",
          "Line 2",
          "Line 3",
          "Line 4",
        ]);
        expect(third.hasPrevious).toBe(false);
      });

      it("rolls on the server, saying the total and what it was for, with the dice", async () => {
        await onScene(docks);
        const result = await actions.sa_postChat(playsIn, "/roll 2d4+2 for initiative");
        if (!result.ok) throw new Error(result.error);
        const { roll } = result.chat;
        expect(roll).toMatchObject({ notation: "2d4+2", label: "for initiative" });
        expect(roll!.dice).toHaveLength(2);
        const sum = roll!.dice.reduce((total, die) => total + die.value, 0);
        expect(roll!.total).toBe(sum + 2);
        expect(result.chat.text).toBe(`${roll!.total} for initiative`);
        expect(publishChat.mock.calls[0].arguments).toEqual([playsIn, result.chat]);

        // Read back from the row, as the chat opens on it.
        const [held] = (await actions.sa_listChats(playsIn)).chats;
        expect(held).toEqual(result.chat);

        // A roll is what was rolled: not even its sender rewrites it.
        expect(await actions.sa_editChat(playsIn, result.chat.idChat, "20 for initiative")).toEqual(
          { ok: false, error: "That is not a line of yours." },
        );
      });

      it("refuses a command there is not, or a roll that cannot be made, saving nothing", async () => {
        await onScene(docks);
        expect(await actions.sa_postChat(playsIn, "/shout Hello")).toEqual({
          ok: false,
          error: "There is no /shout. Try /roll 2d6+1 for initiative.",
        });
        expect(await actions.sa_postChat(playsIn, "/roll banana")).toEqual({
          ok: false,
          error: "Start with the dice: /roll 2d6+1 for initiative.",
        });
        expect(await actions.sa_postChat(playsIn, "/roll 2d6kq ")).toEqual({
          ok: false,
          error: "That is not a roll I can read. Try /roll 2d6+1.",
        });
        expect(await actions.sa_postChat(playsIn, "/roll 500d6")).toEqual({
          ok: false,
          error: "Keep a roll to 100 dice of up to 1000 sides each.",
        });
        expect(
          await db.select().from(tables.chats).where(eq(tables.chats.idStory, playsIn)),
        ).toEqual([]);
        expect(publishChat.mock.callCount()).toBe(0);
      });

      it("lets the sender alone take back a line of theirs, and tells every table", async () => {
        await onScene(docks);
        const said = await actions.sa_postChat(playsIn, "Oops");
        const rolled = await actions.sa_postChat(playsIn, "/roll 1d6 damage");
        if (!said.ok || !rolled.ok) throw new Error("not said");
        publishChatDeleted.mock.resetCalls();
        const notYours = { ok: false, error: "That is not a line of yours." };

        suite.caller = secondPlayerId;
        expect(await actions.sa_deleteChat(playsIn, said.chat.idChat)).toEqual(notYours);
        suite.caller = testUser;
        // A roll stands: its dice are what was rolled.
        expect(await actions.sa_deleteChat(playsIn, rolled.chat.idChat)).toEqual(notYours);
        expect(await actions.sa_deleteChat(stranger, said.chat.idChat)).toEqual({
          ok: false,
          error: "You are not at this story's table.",
        });
        expect(publishChatDeleted.mock.callCount()).toBe(0);

        expect(await actions.sa_deleteChat(playsIn, said.chat.idChat)).toEqual({
          ok: true,
          idChat: said.chat.idChat,
        });
        expect(publishChatDeleted.mock.calls[0].arguments).toEqual([playsIn, said.chat.idChat]);
        const texts = (await actions.sa_listChats(playsIn)).chats.map((chat) => chat.text);
        expect(texts).toEqual([rolled.chat.text]);
        // Gone is gone: a second try finds nothing of theirs.
        expect(await actions.sa_deleteChat(playsIn, said.chat.idChat)).toEqual(notYours);
      });

      it("lets the sender alone rewrite a line of theirs, marking it edited", async () => {
        await onScene(docks);
        const said = await actions.sa_postChat(playsIn, "Fog");
        if (!said.ok) throw new Error(said.error);
        const id = said.chat.idChat;
        publishChat.mock.resetCalls();

        // The same text again is no edit.
        expect(await actions.sa_editChat(playsIn, id, " Fog ")).toMatchObject({
          ok: true,
          chat: { text: "Fog", isEdited: false },
        });
        expect(publishChat.mock.callCount()).toBe(0);

        const edited = await actions.sa_editChat(playsIn, id, "Thick fog");
        expect(edited).toMatchObject({ ok: true, chat: { text: "Thick fog", isEdited: true } });
        expect(publishChat.mock.calls[0].arguments.slice(2)).toEqual(["chat.edited"]);

        const notYours = { ok: false, error: "That is not a line of yours." };
        suite.caller = secondPlayerId;
        expect(await actions.sa_editChat(playsIn, id, "Mine now")).toEqual(notYours);
        suite.caller = testUser;
        const [system] = await db
          .insert(tables.chats)
          .values({
            idStory: playsIn,
            chatText: "Entering Play fixture docks",
            isSystem: true,
            idCreatedByUser: testUser,
          })
          .returning({ id: tables.chats.idChat });
        expect(await actions.sa_editChat(playsIn, system.id, "Leaving")).toEqual(notYours);
        expect(await actions.sa_editChat(stranger, id, "Elsewhere")).toEqual({
          ok: false,
          error: "You are not at this story's table.",
        });
        expect(publishChat.mock.callCount()).toBe(1);
      });
    });

    it("gives a stranger nothing", async () => {
      await onScene(docks);
      expect(await actions.sa_getPlayScene(stranger)).toBeNull();
      expect(await actions.sa_getStoryChannel(stranger)).toBeNull();
    });

    it("hands a player the broker's address and the player login", async () => {
      expect(await actions.sa_getStoryChannel(playsIn)).toEqual({
        url: "wss://broker.example.test:8084/mqtt",
        username: "player",
        password: "pw",
        topic: `story/${playsIn}/state`,
        chatTopic: `story/${playsIn}/chat`,
      });
    });

    it("says there is no channel when the broker is not configured", async () => {
      delete process.env.MQTT_PLAYER_PASSWORD;
      expect(await actions.sa_getStoryChannel(playsIn)).toBeNull();
    });
  });

  describe("guests", () => {
    // A guest of this file's, seated at the played-in story and present at
    // its session, as the join link and the display table leave them.
    async function seatedGuest(): Promise<string> {
      const id = await makeTestUser(db, tables, GUEST_EMAIL);
      await db.update(tables.user).set({ isAnonymous: true }).where(eq(tables.user.id, id));
      await db
        .insert(tables.storyPlayers)
        .values({ idStory: playsIn, idUser: id, isFromLink: true });
      suite.caller = id;
      await actions.sa_joinSession(playsIn);
      return id;
    }

    it("lets a guest read the table but not write to it", async () => {
      await openSession(playsIn, "OPEN");
      await seatedGuest();

      expect(await actions.sa_getPlayStory(playsIn)).not.toBeNull();
      await expect(actions.sa_postChat(playsIn, "Hello")).rejects.toThrow(
        "You need an account to do that.",
      );
      await expect(actions.sa_setPlayElementNotes(playsIn, 1, "x")).rejects.toThrow(
        "You need an account to do that.",
      );
      await removeTestUser(db, tables, GUEST_EMAIL);
    });

    it("deletes a guest who leaves, signs them out, and recounts the table", async () => {
      await openSession(playsIn, "OPEN");
      const guest = await seatedGuest();
      signOut.mock.resetCalls();
      publishTableCount.mock.resetCalls();

      await actions.sa_leaveAsGuest(playsIn);

      expect(signOut.mock.callCount()).toBe(1);
      const left = await db
        .select({ id: tables.user.id })
        .from(tables.user)
        .where(eq(tables.user.id, guest));
      expect(left).toEqual([]);
      await waitForCall(publishTableCount);
      expect(publishTableCount.mock.calls[0].arguments[0]).toBe(playsIn);
    });

    it("leaves someone with an account alone", async () => {
      signOut.mock.resetCalls();
      await actions.sa_leaveAsGuest(playsIn);

      expect(signOut.mock.callCount()).toBe(0);
      const still = await db
        .select({ id: tables.user.id })
        .from(tables.user)
        .where(eq(tables.user.id, testUser));
      expect(still).toHaveLength(1);
    });
  });
});
