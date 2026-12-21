// Integration test against the real database, skipped when DATABASE_URL is
// unset so `just test` stays green offline. `before` makes a story the seed
// user owns, with a scene and two sessions, and a story belonging to someone
// else with a scene and a session of its own. Fixture ids are positive and
// left to the database, so they never collide with the seed's negative ids,
// and `after` deletes only the two stories it made, which takes their
// scenes and sessions with them.
import { after, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { NOT_THIS_STORY, SESSION_HAS_INTRO } from "@/lib/messages";
import { and, eq, inArray, or } from "drizzle-orm";
import {
  describeWithDb,
  makeStoryPair,
  removeStoryPair,
  type Db,
  type StoryPair,
  type Tables,
} from "@/test/db-suite";

const TEST_USER_EMAIL = "scenes-id-live-actions@example.test";
let testUser = "";

const publishSceneChanged = mock.fn(async (..._args: unknown[]) => {});

let actions: typeof import("./actions");

let db: Db;
let tables: Tables;

let pair: StoryPair;
let otherUserId = "";
let mine = 0;
let theirs = 0;
let scene = 0;
let theirScene = 0;
let first = 0;
let second = 0;
let theirSession = 0;

describeWithDb("live scene actions", { email: TEST_USER_EMAIL }, (suite) => {
  before(async () => {
    mock.module("@/lib/realtime/publish-scene", { namedExports: { publishSceneChanged } });
    ({ db, tables } = suite);
    testUser = suite.testUser;
    actions = await import("./actions");

    pair = await makeStoryPair(suite, {
      label: "Live scene fixture",
      otherEmail: "live-scene-fixture@example.test",
      other: { name: "Live Scene Fixture" },
    });
    ({ otherUser: otherUserId, mine, theirs, myScene: scene, theirScene } = pair);

    [{ id: first }, { id: second }, { id: theirSession }] = await db
      .insert(tables.storySessions)
      .values([
        { idStory: mine, status: "DONE", idCreatedByUser: testUser },
        { idStory: mine, status: "DONE", idCreatedByUser: testUser },
        { idStory: theirs, status: "DONE", idCreatedByUser: otherUserId },
      ])
      .returning({ id: tables.storySessions.idStorySession });
  });

  beforeEach(async () => {
    publishSceneChanged.mock.resetCalls();
    await db
      .update(tables.storyScenes)
      .set({
        sceneTitle: "Fixture scene at the docks",
        sceneDescription: null,
        notes: null,
        status: "PENDING",
        idStorySession: null,
        kind: "STANDARD",
      })
      .where(eq(tables.storyScenes.idStoryScene, scene));
  });

  after(async () => {
    if (!db) return;
    await removeStoryPair(suite, pair);
  });

  async function sceneRow() {
    const [row] = await db
      .select({
        title: tables.storyScenes.sceneTitle,
        description: tables.storyScenes.sceneDescription,
        notes: tables.storyScenes.notes,
        idStorySession: tables.storyScenes.idStorySession,
      })
      .from(tables.storyScenes)
      .where(eq(tables.storyScenes.idStoryScene, scene));
    return row;
  }

  async function complete() {
    await db
      .update(tables.storyScenes)
      .set({ status: "COMPLETE", idStorySession: first })
      .where(eq(tables.storyScenes.idStoryScene, scene));
  }

  it("renames the scene and writes its text, and tells the players' table", async () => {
    const result = await actions.sa_setLiveSceneText(mine, scene, {
      title: "  Fixture scene at noon ",
      description: "Fog on the water.",
      notes: "",
    });

    expect(result).toEqual({
      ok: true,
      title: "Fixture scene at noon",
      text: { description: "Fog on the water.", notes: null },
    });
    expect(await sceneRow()).toMatchObject({
      title: "Fixture scene at noon",
      description: "Fog on the water.",
      notes: null,
    });
    expect(publishSceneChanged.mock.callCount()).toBe(1);
  });

  it("refuses a scene with no title, on its field", async () => {
    const result = await actions.sa_setLiveSceneText(mine, scene, {
      title: " ",
      description: "",
      notes: "",
    });

    expect(result).toEqual({ ok: false, errors: { title: "Please give the scene a title." } });
    expect((await sceneRow()).title).toBe("Fixture scene at the docks");
  });

  it("writes nothing over a complete scene, another story's or anyone else's", async () => {
    const values = { title: "Taken", description: "", notes: "" };
    expect(await actions.sa_setLiveSceneText(mine, theirScene, values)).toEqual({
      ok: false,
      errors: { root: "That scene is not part of this story." },
    });
    expect(await actions.sa_setLiveSceneText(theirs, theirScene, values)).toEqual({
      ok: false,
      errors: { root: "That scene is not part of this story." },
    });

    await complete();
    expect(await actions.sa_setLiveSceneText(mine, scene, values)).toEqual({
      ok: false,
      errors: { root: "That scene is complete, so nothing in it can change." },
    });
    expect((await sceneRow()).title).toBe("Fixture scene at the docks");
  });

  it("sets the sitting the scene was played in, and takes it off again", async () => {
    expect(await actions.sa_setLiveSceneSession(mine, scene, second)).toEqual({
      ok: true,
      idStorySession: second,
    });
    expect((await sceneRow()).idStorySession).toBe(second);

    expect(await actions.sa_setLiveSceneSession(mine, scene, null)).toEqual({
      ok: true,
      idStorySession: null,
    });
    expect((await sceneRow()).idStorySession).toBeNull();
  });

  it("reads the sitting a scene is part of with the story's sittings, and nothing for a scene that is not the story's", async () => {
    await actions.sa_setLiveSceneSession(mine, scene, second);
    try {
      const read = await actions.sa_getLiveSceneSession(mine, scene);
      expect(read?.idStorySession).toBe(second);
      expect(read?.sessions.map((session) => session.idStorySession)).toEqual(
        expect.arrayContaining([first, second]),
      );
      expect(await actions.sa_getLiveSceneSession(mine + 1_000_000, scene)).toBeNull();
    } finally {
      await actions.sa_setLiveSceneSession(mine, scene, null);
    }
  });

  it("refuses an introduction a sitting that already has one", async () => {
    const [other] = await db
      .insert(tables.storyScenes)
      .values({
        idStory: mine,
        sceneTitle: "Fixture introduction of the second sitting",
        kind: "INTRO",
        idStorySession: second,
        idCreatedByUser: testUser,
      })
      .returning({ id: tables.storyScenes.idStoryScene });
    try {
      await db
        .update(tables.storyScenes)
        .set({ kind: "INTRO" })
        .where(eq(tables.storyScenes.idStoryScene, scene));

      expect(await actions.sa_setLiveSceneSession(mine, scene, second)).toEqual({
        ok: false,
        error: SESSION_HAS_INTRO,
      });
      expect((await sceneRow()).idStorySession).toBeNull();
      expect(await actions.sa_setLiveSceneSession(mine, scene, first)).toEqual({
        ok: true,
        idStorySession: first,
      });
    } finally {
      await db.delete(tables.storyScenes).where(eq(tables.storyScenes.idStoryScene, other.id));
    }
  });

  it("moves a complete scene to another sitting, but not to none", async () => {
    await complete();

    expect(await actions.sa_setLiveSceneSession(mine, scene, second)).toEqual({
      ok: true,
      idStorySession: second,
    });
    expect(await actions.sa_setLiveSceneSession(mine, scene, null)).toEqual({
      ok: false,
      error: "A complete scene was played in a session, so it keeps one.",
    });
    expect((await sceneRow()).idStorySession).toBe(second);
  });

  it("refuses another story's session, and another story's scene", async () => {
    expect(await actions.sa_setLiveSceneSession(mine, scene, theirSession)).toEqual({
      ok: false,
      error: "That session is not part of this story.",
    });
    expect(await actions.sa_setLiveSceneSession(theirs, theirScene, theirSession)).toEqual({
      ok: false,
      error: "That scene is not part of this story.",
    });
    expect((await sceneRow()).idStorySession).toBeNull();
  });

  it("searches the story's scenes in no session, and in the sessions chosen, by status and words", async () => {
    const all = ["PENDING", "ACTIVE", "COMPLETE"];

    // In no session, as the page starts: the docks scene is there.
    const unplayed = await actions.sa_searchLiveScenes(mine, {
      query: "",
      statuses: all,
      sessions: [],
    });
    expect(unplayed.map((row) => row.idStoryScene)).toContain(scene);
    expect(unplayed.map((row) => row.idStoryScene)).not.toContain(theirScene);
    expect(unplayed.find((row) => row.idStoryScene === scene)?.sessionHeading).toBeNull();

    // Choosing a session still lists the scenes in none.
    expect(
      (
        await actions.sa_searchLiveScenes(mine, { query: "", statuses: all, sessions: [first] })
      ).map((row) => row.idStoryScene),
    ).toContain(scene);

    // Put in the second session, it moves to that session's list, headed by it.
    await actions.sa_setLiveSceneSession(mine, scene, second);
    const none = await actions.sa_searchLiveScenes(mine, {
      query: "",
      statuses: all,
      sessions: [],
    });
    expect(none.map((row) => row.idStoryScene)).not.toContain(scene);
    expect(
      (
        await actions.sa_searchLiveScenes(mine, { query: "", statuses: all, sessions: [first] })
      ).map((row) => row.idStoryScene),
    ).not.toContain(scene);
    const inSecond = await actions.sa_searchLiveScenes(mine, {
      query: "docks",
      statuses: all,
      sessions: [second],
    });
    expect(inSecond).toEqual([
      {
        idStoryScene: scene,
        title: "Fixture scene at the docks",
        status: "PENDING",
        kind: "STANDARD",
        sessionHeading: "Session 2",
      },
    ]);

    // A status switched off, or words it does not hold, leave it out.
    expect(
      await actions.sa_searchLiveScenes(mine, {
        query: "",
        statuses: ["ACTIVE"],
        sessions: [second],
      }),
    ).toEqual([]);
    expect(
      await actions.sa_searchLiveScenes(mine, {
        query: "abbey",
        statuses: all,
        sessions: [second],
      }),
    ).toEqual([]);
  });

  it("searches nothing on someone else's story", async () => {
    expect(
      await actions.sa_searchLiveScenes(theirs, {
        query: "",
        statuses: ["PENDING"],
        sessions: [],
      }),
    ).toEqual([]);
  });

  it("lists the scenes in no session first, then the latest session's, each most recently touched first", async () => {
    // Two more scenes of the story: one in the first session, one in the second.
    const [{ id: inFirst }, { id: inSecond }] = await db
      .insert(tables.storyScenes)
      .values([
        {
          idStory: mine,
          sceneTitle: "Fixture scene of the first sitting",
          idStorySession: first,
          idCreatedByUser: testUser,
        },
        {
          idStory: mine,
          sceneTitle: "Fixture scene of the second sitting",
          idStorySession: second,
          idCreatedByUser: testUser,
        },
      ])
      .returning({ id: tables.storyScenes.idStoryScene });

    const listed = await actions.sa_searchLiveScenes(mine, {
      query: "",
      statuses: ["PENDING", "ACTIVE", "COMPLETE"],
      sessions: [first, second],
    });
    expect(listed.map((row) => row.idStoryScene)).toEqual([scene, inSecond, inFirst]);

    await db
      .delete(tables.storyScenes)
      .where(inArray(tables.storyScenes.idStoryScene, [inFirst, inSecond]));
  });

  describe("sa_duplicateLiveScene", () => {
    const madeScenes: number[] = [];
    let zed = 0;
    let lantern = 0;
    let picture = 0;

    before(async () => {
      [{ id: zed }, { id: lantern }] = await db
        .insert(tables.elements)
        .values([
          { idStory: mine, kind: "PERSON", name: "Zed", idCreatedByUser: testUser },
          { idStory: mine, kind: "THING", name: "Lantern", idCreatedByUser: testUser },
        ])
        .returning({ id: tables.elements.idElement });
      [{ id: picture }] = await db
        .insert(tables.attachments)
        .values({ idStory: mine, url: "https://x.test/docks.png", idCreatedByUser: testUser })
        .returning({ id: tables.attachments.idAttachment });
    });

    // The fixture scene is reset by beforeEach; its links and pictures are
    // this block's own, so each test starts from the same scene.
    beforeEach(async () => {
      if (madeScenes.length > 0) {
        await db
          .delete(tables.storyScenes)
          .where(inArray(tables.storyScenes.idStoryScene, madeScenes.splice(0)));
      }
      await db.delete(tables.sceneElements).where(eq(tables.sceneElements.idStoryScene, scene));
      await db
        .delete(tables.attachmentUses)
        .where(
          and(
            eq(tables.attachmentUses.kind, "STORY_SCENE"),
            eq(tables.attachmentUses.idExternal, scene),
          ),
        );
      await db
        .update(tables.storyScenes)
        .set({
          sceneDescription: "Fog on the water.",
          notes: "Bring the lantern.",
          tags: ["scene", "crowd"],
          idStorySession: second,
        })
        .where(eq(tables.storyScenes.idStoryScene, scene));
      const [zedLink] = await db
        .insert(tables.sceneElements)
        .values([
          {
            idStoryScene: scene,
            idElement: zed,
            status: "INVISIBLE",
            tags: ["crowd"],
            elementShowing: "name",
            showInfo: true,
            showImage: true,
            url: "https://x.test/zed",
            urlText: "Zed's page",
            privateNotes: "Knows who lit the fire.",
            idCreatedByUser: testUser,
          },
          { idStoryScene: scene, idElement: lantern, tags: ["scene"], idCreatedByUser: testUser },
        ])
        .returning({ id: tables.sceneElements.idSceneElement });
      await db.insert(tables.attachmentUses).values([
        {
          idAttachment: picture,
          kind: "STORY_SCENE",
          idExternal: scene,
          tags: ["cover"],
          idCreatedByUser: testUser,
        },
        {
          idAttachment: picture,
          kind: "SCENE_ELEMENT",
          idExternal: zedLink.id,
          sortOrder: 3,
          tags: ["cover"],
          idCreatedByUser: testUser,
        },
      ]);
    });

    after(async () => {
      if (madeScenes.length > 0) {
        await db
          .delete(tables.storyScenes)
          .where(inArray(tables.storyScenes.idStoryScene, madeScenes));
      }
    });

    async function copyOf(idStoryScene: number) {
      madeScenes.push(idStoryScene);
      const [row] = await db
        .select({
          idStory: tables.storyScenes.idStory,
          title: tables.storyScenes.sceneTitle,
          description: tables.storyScenes.sceneDescription,
          notes: tables.storyScenes.notes,
          tags: tables.storyScenes.tags,
          status: tables.storyScenes.status,
          idStorySession: tables.storyScenes.idStorySession,
        })
        .from(tables.storyScenes)
        .where(eq(tables.storyScenes.idStoryScene, idStoryScene));
      const links = await db
        .select({
          idSceneElement: tables.sceneElements.idSceneElement,
          idElement: tables.sceneElements.idElement,
          status: tables.sceneElements.status,
          tags: tables.sceneElements.tags,
          elementShowing: tables.sceneElements.elementShowing,
          showInfo: tables.sceneElements.showInfo,
          showImage: tables.sceneElements.showImage,
          url: tables.sceneElements.url,
          urlText: tables.sceneElements.urlText,
          privateNotes: tables.sceneElements.privateNotes,
        })
        .from(tables.sceneElements)
        .where(eq(tables.sceneElements.idStoryScene, idStoryScene))
        .orderBy(tables.sceneElements.idElement);
      const uses = await db
        .select({
          kind: tables.attachmentUses.kind,
          idExternal: tables.attachmentUses.idExternal,
          sortOrder: tables.attachmentUses.sortOrder,
          tags: tables.attachmentUses.tags,
          idStory: tables.attachmentUses.idStory,
        })
        .from(tables.attachmentUses)
        .where(
          and(
            eq(tables.attachmentUses.idAttachment, picture),
            or(
              and(
                eq(tables.attachmentUses.kind, "STORY_SCENE"),
                eq(tables.attachmentUses.idExternal, idStoryScene),
              ),
              and(
                eq(tables.attachmentUses.kind, "SCENE_ELEMENT"),
                inArray(tables.attachmentUses.idExternal, [
                  ...links.map((link) => link.idSceneElement),
                  -1,
                ]),
              ),
            ),
          ),
        )
        .orderBy(tables.attachmentUses.idAttachmentUse);
      // By kind as a word: the column is an enum, which Postgres orders by
      // declaration rather than by name.
      uses.sort((a, b) => a.kind.localeCompare(b.kind));
      return { row, links, uses };
    }

    it("makes a pending copy in the same sitting with the scene's words, stacks, elements and pictures, as they stand", async () => {
      const result = await actions.sa_duplicateLiveScene(mine, scene);
      expect(result).toMatchObject({ ok: true });
      if (!result.ok) return;
      expect(result.idStoryScene).not.toBe(scene);

      const { row, links, uses } = await copyOf(result.idStoryScene);
      expect(row).toEqual({
        idStory: mine,
        title: "Fixture scene at the docks (copy)",
        description: "Fog on the water.",
        notes: "Bring the lantern.",
        tags: ["scene", "crowd"],
        status: "PENDING",
        idStorySession: second,
      });
      expect(links.map(({ idSceneElement: _, ...link }) => link)).toEqual(
        [
          {
            idElement: zed,
            status: "INVISIBLE",
            tags: ["crowd"],
            elementShowing: "name",
            showInfo: true,
            showImage: true,
            url: "https://x.test/zed",
            urlText: "Zed's page",
            privateNotes: "Knows who lit the fire.",
          },
          {
            idElement: lantern,
            status: "READY",
            tags: ["scene"],
            elementShowing: "initial_name",
            showInfo: true,
            showImage: false,
            url: null,
            urlText: null,
            privateNotes: null,
          },
        ].sort((a, b) => a.idElement - b.idElement),
      );
      const zedCopy = links.find((link) => link.idElement === zed)!;
      expect(uses).toEqual([
        {
          kind: "SCENE_ELEMENT",
          idExternal: zedCopy.idSceneElement,
          sortOrder: 3,
          tags: ["cover"],
          idStory: mine,
        },
        {
          kind: "STORY_SCENE",
          idExternal: result.idStoryScene,
          sortOrder: expect.any(Number),
          tags: ["cover"],
          idStory: mine,
        },
      ]);
      // The original is as it was, its own links and pictures included.
      expect(await sceneRow()).toMatchObject({
        title: "Fixture scene at the docks",
        idStorySession: second,
      });
      expect(
        await db
          .select({ id: tables.sceneElements.idSceneElement })
          .from(tables.sceneElements)
          .where(eq(tables.sceneElements.idStoryScene, scene)),
      ).toHaveLength(2);
      expect(publishSceneChanged.mock.callCount()).toBe(0);
    });

    it("a duplicate of an intro is a standard scene", async () => {
      await db
        .update(tables.storyScenes)
        .set({ kind: "INTRO", idStorySession: second })
        .where(eq(tables.storyScenes.idStoryScene, scene));

      const result = await actions.sa_duplicateLiveScene(mine, scene);
      expect(result).toMatchObject({ ok: true });
      if (!result.ok) return;

      const [copy] = await db
        .select({ kind: tables.storyScenes.kind })
        .from(tables.storyScenes)
        .where(eq(tables.storyScenes.idStoryScene, result.idStoryScene));
      expect(copy.kind).toBe("STANDARD");
    });

    it("gives each copied link the old link's stat blocks, not the element's", async () => {
      const [link] = await db
        .select({
          idSceneElement: tables.sceneElements.idSceneElement,
          idElement: tables.sceneElements.idElement,
        })
        .from(tables.sceneElements)
        .where(eq(tables.sceneElements.idStoryScene, scene))
        .limit(1);
      const played = { "-1": { stats: { str: { value: 9 } } } };
      await db
        .update(tables.sceneElements)
        .set({ statBlocks: played })
        .where(eq(tables.sceneElements.idSceneElement, link.idSceneElement));
      await db
        .update(tables.elements)
        .set({ statBlocks: { "-1": { stats: { str: { value: 14 } } } } })
        .where(eq(tables.elements.idElement, link.idElement));

      const result = await actions.sa_duplicateLiveScene(mine, scene);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const [copied] = await db
        .select({ statBlocks: tables.sceneElements.statBlocks })
        .from(tables.sceneElements)
        .where(
          and(
            eq(tables.sceneElements.idStoryScene, result.idStoryScene),
            eq(tables.sceneElements.idElement, link.idElement),
          ),
        );
      expect(copied.statBlocks).toEqual(played);
    });

    it("copies whether the scene's elements are drawn as pills or cards, and the cards' size", async () => {
      await db
        .update(tables.storyScenes)
        .set({ elementView: "CARD", cardSize: "LARGE" })
        .where(eq(tables.storyScenes.idStoryScene, scene));
      const result = await actions.sa_duplicateLiveScene(mine, scene);
      if (!result.ok) throw new Error(`refused: ${result.error}`);

      const [copy] = await db
        .select({ view: tables.storyScenes.elementView, size: tables.storyScenes.cardSize })
        .from(tables.storyScenes)
        .where(eq(tables.storyScenes.idStoryScene, result.idStoryScene));
      expect(copy).toEqual({ view: "CARD", size: "LARGE" });
      await db
        .update(tables.storyScenes)
        .set({ elementView: "PILL", cardSize: "MEDIUM" })
        .where(eq(tables.storyScenes.idStoryScene, scene));
    });

    it("copies a complete scene into no sitting, since its own is history", async () => {
      await complete();
      const result = await actions.sa_duplicateLiveScene(mine, scene);
      expect(result).toMatchObject({ ok: true });
      if (!result.ok) return;

      const { row } = await copyOf(result.idStoryScene);
      expect(row).toMatchObject({
        title: "Fixture scene at the docks (copy)",
        status: "PENDING",
        idStorySession: null,
      });
    });

    it("refuses another story's scene, anyone else's, and an unusable id", async () => {
      const refused = { ok: false, error: "That scene is not part of this story." };
      expect(await actions.sa_duplicateLiveScene(theirs, theirScene)).toEqual(refused);
      expect(await actions.sa_duplicateLiveScene(mine, theirScene)).toEqual(refused);
      expect(await actions.sa_duplicateLiveScene(mine, 2 ** 40)).toEqual(refused);
    });
  });

  describe("sa_clearLiveSceneCover", () => {
    let picture = 0;

    before(async () => {
      [{ id: picture }] = await db
        .insert(tables.attachments)
        .values({ idStory: mine, url: "https://x.test/cover.png", idCreatedByUser: testUser })
        .returning({ id: tables.attachments.idAttachment });
    });

    beforeEach(async () => {
      await db
        .delete(tables.attachmentUses)
        .where(
          and(
            eq(tables.attachmentUses.kind, "STORY_SCENE"),
            eq(tables.attachmentUses.idExternal, scene),
          ),
        );
      await db.insert(tables.attachmentUses).values({
        idAttachment: picture,
        kind: "STORY_SCENE",
        idExternal: scene,
        tags: ["cover", "night"],
        idCreatedByUser: testUser,
      });
    });

    async function sceneUses() {
      return db
        .select({
          idAttachment: tables.attachmentUses.idAttachment,
          tags: tables.attachmentUses.tags,
        })
        .from(tables.attachmentUses)
        .where(
          and(
            eq(tables.attachmentUses.kind, "STORY_SCENE"),
            eq(tables.attachmentUses.idExternal, scene),
          ),
        );
    }

    it("takes the cover tag off the scene's cover and keeps the picture, and does nothing twice", async () => {
      expect(await actions.sa_clearLiveSceneCover(mine, scene)).toEqual({ ok: true });
      expect(await sceneUses()).toEqual([{ idAttachment: picture, tags: ["night"] }]);
      expect(await actions.sa_clearLiveSceneCover(mine, scene)).toEqual({ ok: true });
      expect(await sceneUses()).toEqual([{ idAttachment: picture, tags: ["night"] }]);
    });

    it("refuses another story's scene and anyone else's, leaving the cover", async () => {
      const refused = { ok: false, error: "That scene is not part of this story." };
      expect(await actions.sa_clearLiveSceneCover(theirs, theirScene)).toEqual(refused);
      expect(await actions.sa_clearLiveSceneCover(mine, theirScene)).toEqual(refused);
      expect(await sceneUses()).toEqual([{ idAttachment: picture, tags: ["cover", "night"] }]);
    });
  });
  it("creates a scene to prepare without moving the session, playing or not", async () => {
    const [{ id: session }] = await db
      .insert(tables.storySessions)
      .values({ idStory: mine, idStoryScene: scene, idCreatedByUser: testUser })
      .returning({ id: tables.storySessions.idStorySession });
    await db
      .update(tables.stories)
      .set({ idStorySession: session })
      .where(eq(tables.stories.idStory, mine));
    try {
      const result = await actions.sa_createLiveScene(mine, {
        title: "  Fixture scene made to prepare ",
        description: "Two guards.",
      });
      if (!result.ok) throw new Error(`refused: ${JSON.stringify(result)}`);
      const created = result.space.scene!;
      expect(created).toMatchObject({ title: "Fixture scene made to prepare", status: "PENDING" });
      const [made] = await db
        .select({ idStorySession: tables.storyScenes.idStorySession })
        .from(tables.storyScenes)
        .where(eq(tables.storyScenes.idStoryScene, created.idStoryScene));
      expect(made.idStorySession).toBeNull();
      // Still on the scene it was on.
      const [current] = await db
        .select({ idStoryScene: tables.storySessions.idStoryScene })
        .from(tables.storySessions)
        .where(eq(tables.storySessions.idStorySession, session));
      expect(current.idStoryScene).toBe(scene);

      const intro = await actions.sa_createLiveScene(mine, {
        title: "Fixture introduction made to prepare",
        description: "",
        intro: true,
      });
      if (!intro.ok) throw new Error(`refused: ${JSON.stringify(intro)}`);
      expect(intro.space.scene).toMatchObject({ kind: "INTRO", status: "PENDING" });
      const [madeIntro] = await db
        .select({ idStorySession: tables.storyScenes.idStorySession })
        .from(tables.storyScenes)
        .where(eq(tables.storyScenes.idStoryScene, intro.space.scene!.idStoryScene));
      expect(madeIntro.idStorySession).toBeNull();

      expect(await actions.sa_createLiveScene(mine, { title: "", description: "" })).toEqual({
        ok: false,
        errors: { title: "Please give the scene a title." },
      });
      expect(
        await actions.sa_createLiveScene(theirs, { title: "Theirs", description: "" }),
      ).toEqual({
        ok: false,
        errors: { root: NOT_THIS_STORY },
      });
    } finally {
      await db.delete(tables.storySessions).where(eq(tables.storySessions.idStorySession, session));
    }
  });
});
