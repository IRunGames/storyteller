// Integration test against the real database, skipped when DATABASE_URL is
// unset so `just test` stays green offline. `before` makes a private story a
// second user tells, at which the test user has a seat as a player and a
// guest has one from the join link, and a public story the same storyteller
// tells, which a signed-in stranger reads. The private story's sessions were
// opened in this order: the first (two scenes and its intro), the second
// (its intro and a standard scene), a quiet one with no scenes, and one after
// it with an intro of its own. The public story has a done session and an
// intro in the session after it. Everything is removed again in `after`.
import { after, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { and, eq, inArray, ne } from "drizzle-orm";
import { SCENE_LOCKED_STATUS, SESSION_DONE_STATUS } from "@/lib/status";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";

const PLAYER_EMAIL = "storyboard-recap-player@example.test";

// The recap's finish buttons are the workflow's own action, sa_setRowStatus,
// which tells the tables through lib/realtime/publish-scene and, when a
// session ends, unseats the story's guests through lib/guests. Both are
// caught here: .env.local names a real broker, and the fixture guest keeps
// their seat for the tests after the session ends. What they send and whom
// they unseat is components/status/actions.test.ts's business. The recap's
// own reads publish nothing.
const published = {
  publishElementChanged: mock.fn(async (..._args: unknown[]) => {}),
  publishSceneChanged: mock.fn(async (..._args: unknown[]) => {}),
  publishSceneElement: mock.fn(async (..._args: unknown[]) => {}),
  publishSceneSilenced: mock.fn(async (..._args: unknown[]) => {}),
};
const recountTable = mock.fn((_idStory: number) => {});

let actions: typeof import("./actions");
let statusActions: typeof import("@/components/status/actions");

let db: Db;
let tables: Tables;

let player = "";
let teller = "";
let stranger = "";
let guest = "";

let table = 0;
let openBook = 0;

let first = 0;
let second = 0;
let quiet = 0;
let later = 0;
let publicFirst = 0;
let publicSecond = 0;

let sceneA = 0;
let sceneB = 0;
let firstIntro = 0;
let secondIntro = 0;
let sceneC = 0;
let laterIntro = 0;
let loneIntro = 0;
let chapel = 0;
let publicIntro = 0;

describeWithDb("storyboard recap actions", { email: PLAYER_EMAIL }, (suite) => {
  before(async () => {
    ({ db, tables } = suite);
    player = suite.testUser;
    mock.module("@/lib/realtime/publish-scene", { namedExports: published });
    mock.module("@/lib/guests", {
      namedExports: {
        recountTable,
        removeGuests: async () => {},
        removeGuestsFrom: async () => [],
      },
    });
    actions = await import("./actions");
    statusActions = await import("@/components/status/actions");

    teller = await suite.makeUser("storyboard-recap-teller@example.test", {
      name: "Recap Teller",
    });
    stranger = await suite.makeUser("storyboard-recap-stranger@example.test");
    guest = await suite.makeUser("storyboard-recap-guest@example.test");
    await db.update(tables.user).set({ isAnonymous: true }).where(eq(tables.user.id, guest));

    [{ id: table }, { id: openBook }] = await db
      .insert(tables.stories)
      .values([
        { title: "Recap fixture — the table", idCreatedByUser: teller },
        { title: "Recap fixture — open book", isPublic: true, idCreatedByUser: teller },
      ])
      .returning({ id: tables.stories.idStory });
    await db.insert(tables.storyPlayers).values([
      { idStory: table, idUser: player },
      { idStory: table, idUser: guest, isFromLink: true },
    ]);

    // Listed out of their opening order, so the ids the database hands out
    // disagree with when each was opened: the previous session is the one
    // opened just before, and the id only breaks a tie. RETURNING order for
    // a multi-row insert is not promised, so each is found by its title.
    const sessions = await db
      .insert(tables.storySessions)
      .values([
        {
          idStory: table,
          status: "OPEN",
          title: "Recap fixture second",
          createdAt: new Date("2026-09-08T18:00:00Z"),
          idCreatedByUser: teller,
        },
        {
          idStory: table,
          status: "OPEN",
          title: "Recap fixture first",
          summary: "The company reached the abbey.",
          notes: "Zed owes us a favor.",
          lingeringQuestions: "Who lit the beacon?",
          link: "https://x.test/first-session",
          createdAt: new Date("2026-09-01T18:00:00Z"),
          idCreatedByUser: teller,
        },
        {
          idStory: table,
          status: "OPEN",
          title: "Recap fixture later",
          createdAt: new Date("2026-09-22T18:00:00Z"),
          idCreatedByUser: teller,
        },
        {
          idStory: table,
          status: "OPEN",
          title: "Recap fixture quiet",
          createdAt: new Date("2026-09-15T18:00:00Z"),
          idCreatedByUser: teller,
        },
        {
          idStory: openBook,
          status: SESSION_DONE_STATUS,
          title: "Recap fixture public first",
          summary: "A chapel in the hills.",
          notes: "The table's own.",
          lingeringQuestions: "Whose chapel?",
          link: "https://x.test/public-session",
          createdAt: new Date("2026-09-01T18:00:00Z"),
          idCreatedByUser: teller,
        },
        {
          idStory: openBook,
          status: "OPEN",
          title: "Recap fixture public second",
          createdAt: new Date("2026-09-08T18:00:00Z"),
          idCreatedByUser: teller,
        },
      ])
      .returning({ id: tables.storySessions.idStorySession, title: tables.storySessions.title });
    const sessionId = (title: string) => sessions.find((row) => row.title === title)!.id;
    first = sessionId("Recap fixture first");
    second = sessionId("Recap fixture second");
    quiet = sessionId("Recap fixture quiet");
    later = sessionId("Recap fixture later");
    publicFirst = sessionId("Recap fixture public first");
    publicSecond = sessionId("Recap fixture public second");

    // The first session's intro is complete, so only leaving intros out of
    // the cards keeps it from a player's recap.
    const scenes = await db
      .insert(tables.storyScenes)
      .values([
        {
          idStory: table,
          sceneTitle: "Recap fixture A",
          notes: "Bring the lantern.",
          status: SCENE_LOCKED_STATUS,
          idStorySession: first,
          activeAt: new Date("2026-09-01T19:00:00Z"),
          idCreatedByUser: teller,
        },
        {
          idStory: table,
          sceneTitle: "Recap fixture B",
          status: "ACTIVE",
          idStorySession: first,
          activeAt: new Date("2026-09-01T20:00:00Z"),
          idCreatedByUser: teller,
        },
        {
          idStory: table,
          sceneTitle: "Recap fixture first intro",
          kind: "INTRO",
          status: SCENE_LOCKED_STATUS,
          idStorySession: first,
          idCreatedByUser: teller,
        },
        {
          idStory: table,
          sceneTitle: "Recap fixture second intro",
          kind: "INTRO",
          status: "ACTIVE",
          idStorySession: second,
          idCreatedByUser: teller,
        },
        {
          idStory: table,
          sceneTitle: "Recap fixture C",
          idStorySession: second,
          idCreatedByUser: teller,
        },
        {
          idStory: table,
          sceneTitle: "Recap fixture later intro",
          kind: "INTRO",
          idStorySession: later,
          idCreatedByUser: teller,
        },
        {
          idStory: table,
          sceneTitle: "Recap fixture lone intro",
          kind: "INTRO",
          idCreatedByUser: teller,
        },
        {
          idStory: openBook,
          sceneTitle: "Recap fixture chapel",
          sceneDescription: "A chapel in the hills.",
          notes: "The table's own.",
          status: SCENE_LOCKED_STATUS,
          idStorySession: publicFirst,
          idCreatedByUser: teller,
        },
        {
          idStory: openBook,
          sceneTitle: "Recap fixture public intro",
          kind: "INTRO",
          status: "ACTIVE",
          idStorySession: publicSecond,
          idCreatedByUser: teller,
        },
      ])
      .returning({ id: tables.storyScenes.idStoryScene, title: tables.storyScenes.sceneTitle });
    const sceneId = (title: string) => scenes.find((row) => row.title === title)!.id;
    sceneA = sceneId("Recap fixture A");
    sceneB = sceneId("Recap fixture B");
    firstIntro = sceneId("Recap fixture first intro");
    secondIntro = sceneId("Recap fixture second intro");
    sceneC = sceneId("Recap fixture C");
    laterIntro = sceneId("Recap fixture later intro");
    loneIntro = sceneId("Recap fixture lone intro");
    chapel = sceneId("Recap fixture chapel");
    publicIntro = sceneId("Recap fixture public intro");
  });

  beforeEach(() => {
    suite.caller = player;
  });

  after(async () => {
    if (!db) return;
    const storyIds = [table, openBook].filter(Boolean);
    if (storyIds.length === 0) return;
    await db.delete(tables.storyPlayers).where(inArray(tables.storyPlayers.idStory, storyIds));
    await db.delete(tables.stories).where(inArray(tables.stories.idStory, storyIds));
  });

  const cardIds = (recap: Awaited<ReturnType<typeof actions.sa_getIntroRecap>>) =>
    recap?.session?.scenes.map((scene) => scene.idStoryScene);

  describe("sa_getIntroRecap", () => {
    describe("while the previous session is still open", () => {
      it("the storyteller gets the previous session with every scene but its intro", async () => {
        suite.caller = teller;
        const recap = await actions.sa_getIntroRecap(table, secondIntro);
        expect(recap?.isStoryteller).toBe(true);
        expect(recap?.session).toMatchObject({
          idStorySession: first,
          number: 1,
          title: "Recap fixture first",
          status: "OPEN",
          summary: "The company reached the abbey.",
          notes: "Zed owes us a favor.",
          lingeringQuestions: "Who lit the beacon?",
          link: "https://x.test/first-session",
        });
        expect(cardIds(recap)).toEqual([sceneA, sceneB]);
      });

      it("a player gets nothing while the previous session is not done", async () => {
        expect(await actions.sa_getIntroRecap(table, secondIntro)).toEqual({
          isStoryteller: false,
          session: null,
          sceneStatusOptions: [],
        });
        suite.caller = guest;
        expect(await actions.sa_getIntroRecap(table, secondIntro)).toEqual({
          isStoryteller: false,
          session: null,
          sceneStatusOptions: [],
        });
      });
    });

    it("the storyteller asking as players gets nothing while the previous session is not done", async () => {
      // What the storyteller's own display table asks, a screen the players
      // look at.
      suite.caller = teller;
      expect(await actions.sa_getIntroRecap(table, secondIntro, { asPlayers: true })).toEqual({
        isStoryteller: false,
        session: null,
        sceneStatusOptions: [],
      });
    });

    it("finishing the session lets the players see the recap", async () => {
      expect((await actions.sa_getIntroRecap(table, secondIntro))?.session).toBeNull();

      suite.caller = teller;
      published.publishSceneChanged.mock.resetCalls();
      expect(
        await statusActions.sa_setRowStatus("story_sessions", first, SESSION_DONE_STATUS),
      ).toEqual({ ok: true, status: SESSION_DONE_STATUS });
      // Every table hears the scene changed and reloads it, which is when an
      // open recap reads itself again.
      expect(published.publishSceneChanged.mock.calls.map((call) => call.arguments[0])).toContain(
        table,
      );

      suite.caller = player;
      const recap = await actions.sa_getIntroRecap(table, secondIntro);
      expect(recap?.session?.idStorySession).toBe(first);
      expect(cardIds(recap)).toEqual([sceneA]);
    });

    describe("once the previous session is done", () => {
      // The test above has ended it; this ends it for a test below run on
      // its own, and moves nothing already done.
      before(async () => {
        await db
          .update(tables.storySessions)
          .set({ status: SESSION_DONE_STATUS })
          .where(
            and(
              eq(tables.storySessions.idStorySession, first),
              ne(tables.storySessions.status, SESSION_DONE_STATUS),
            ),
          );
      });

      it("a player gets only the completed scenes of a done session", async () => {
        for (const caller of [player, guest]) {
          suite.caller = caller;
          const recap = await actions.sa_getIntroRecap(table, secondIntro);
          expect(recap?.isStoryteller).toBe(false);
          expect(recap?.session).toMatchObject({
            idStorySession: first,
            status: SESSION_DONE_STATUS,
            summary: "The company reached the abbey.",
            notes: "Zed owes us a favor.",
            lingeringQuestions: "Who lit the beacon?",
            link: "https://x.test/first-session",
          });
          expect(cardIds(recap)).toEqual([sceneA]);
          expect(recap?.session?.scenes[0].notes).toBe("Bring the lantern.");
        }
      });

      it("a player is not given an earlier done session for a previous one still open", async () => {
        expect(await actions.sa_getIntroRecap(table, laterIntro)).toEqual({
          isStoryteller: false,
          session: null,
          sceneStatusOptions: [],
        });
      });

      it("the storyteller asking as players gets only a done session's completed scenes", async () => {
        suite.caller = teller;
        const recap = await actions.sa_getIntroRecap(table, secondIntro, { asPlayers: true });
        expect(recap?.isStoryteller).toBe(false);
        // At the table, so the table's notes, questions and link stay.
        expect(recap?.session).toMatchObject({
          idStorySession: first,
          status: SESSION_DONE_STATUS,
          notes: "Zed owes us a favor.",
          lingeringQuestions: "Who lit the beacon?",
          link: "https://x.test/first-session",
        });
        expect(cardIds(recap)).toEqual([sceneA]);
        expect(recap?.session?.scenes[0].notes).toBe("Bring the lantern.");
      });

      it("a seated guest gets the cards with the scene workflow's status options", async () => {
        // The display table cannot ask sa_listStatusOptions for a guest, an
        // account's action, so the recap brings the words for its cards.
        const { listStatusOptions } = await import("@/db/status-options");
        suite.caller = guest;
        const recap = await actions.sa_getIntroRecap(table, secondIntro);
        expect(cardIds(recap)).toContain(sceneA);
        expect(recap?.sceneStatusOptions.length).toBeGreaterThan(0);
        expect(recap?.sceneStatusOptions).toEqual(await listStatusOptions("story_scenes"));
      });

      it("a guest seated at the story opens a recap card's Elements", async () => {
        suite.caller = guest;
        const scene = await actions.sa_getStoryboardScene(sceneA);
        expect(scene?.scene).toMatchObject({
          idStoryScene: sceneA,
          text: { description: null, notes: "Bring the lantern." },
        });
      });

      it("finishing a scene from the recap completes it", async () => {
        suite.caller = teller;
        published.publishSceneChanged.mock.resetCalls();
        expect(
          await statusActions.sa_setRowStatus("story_scenes", sceneB, SCENE_LOCKED_STATUS),
        ).toEqual({ ok: true, status: SCENE_LOCKED_STATUS });
        expect(published.publishSceneChanged.mock.calls.map((call) => call.arguments[0])).toContain(
          table,
        );

        suite.caller = player;
        expect(cardIds(await actions.sa_getIntroRecap(table, secondIntro))).toEqual([
          sceneA,
          sceneB,
        ]);
      });
    });

    it("a public reader gets the summary without the table's notes, questions and link", async () => {
      suite.caller = stranger;
      const recap = await actions.sa_getIntroRecap(openBook, publicIntro);
      expect(recap?.isStoryteller).toBe(false);
      expect(recap?.session).toMatchObject({
        idStorySession: publicFirst,
        summary: "A chapel in the hills.",
        notes: null,
        lingeringQuestions: null,
        link: null,
      });
      expect(cardIds(recap)).toEqual([chapel]);
      expect(recap?.session?.scenes[0].notes).toBeNull();
    });

    it("asking as players changes nothing for anyone but the storyteller", async () => {
      for (const [caller, idStory, idStoryScene] of [
        [stranger, openBook, publicIntro],
        [stranger, table, secondIntro],
        [player, table, secondIntro],
        [guest, openBook, publicIntro],
      ] as const) {
        suite.caller = caller;
        expect(await actions.sa_getIntroRecap(idStory, idStoryScene, { asPlayers: true })).toEqual(
          await actions.sa_getIntroRecap(idStory, idStoryScene),
        );
      }
    });

    it("a guest gets nothing of a public story they are not seated at", async () => {
      suite.caller = guest;
      expect(await actions.sa_getIntroRecap(openBook, publicIntro)).toBeNull();
      expect(await actions.sa_getStoryboardScene(chapel)).toBeNull();
      // An account reading the same public story is answered, so the refusal
      // above is the guest's alone.
      suite.caller = stranger;
      expect(await actions.sa_getStoryboardScene(chapel)).not.toBeNull();
    });

    it("a stranger to a private story gets null", async () => {
      suite.caller = stranger;
      expect(await actions.sa_getIntroRecap(table, secondIntro)).toBeNull();
    });

    it("no recap for the first session's intro", async () => {
      suite.caller = teller;
      expect(await actions.sa_getIntroRecap(table, firstIntro)).toEqual({
        isStoryteller: true,
        session: null,
        sceneStatusOptions: [],
      });
    });

    it("no recap for an intro with no session", async () => {
      suite.caller = teller;
      expect(await actions.sa_getIntroRecap(table, loneIntro)).toEqual({
        isStoryteller: true,
        session: null,
        sceneStatusOptions: [],
      });
    });

    it("null for a standard scene", async () => {
      suite.caller = teller;
      expect(await actions.sa_getIntroRecap(table, sceneC)).toBeNull();
    });

    it("null for another story's scene", async () => {
      suite.caller = teller;
      expect(await actions.sa_getIntroRecap(table, publicIntro)).toBeNull();
    });

    it("null for an id that is not one", async () => {
      suite.caller = teller;
      expect(await actions.sa_getIntroRecap(table, 2 ** 40)).toBeNull();
      expect(await actions.sa_getIntroRecap(2 ** 40, secondIntro)).toBeNull();
    });

    it("a previous session with no scenes has no cards", async () => {
      suite.caller = teller;
      const recap = await actions.sa_getIntroRecap(table, laterIntro);
      expect(recap?.session?.idStorySession).toBe(quiet);
      expect(recap?.session?.scenes).toEqual([]);
    });
  });
});
