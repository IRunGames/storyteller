// Integration test against the real database, skipped when DATABASE_URL is
// unset so `just test` stays green offline. The Prep Work board's reads: a
// story's scenes, the search over story_scenes.search_text, and the count
// beside the column's heading.
//
// `before` makes its own story and scenes for the test user, plus a story
// belonging to someone else, and `after` deletes them. Fixture ids are
// positive and left to the database, so they cannot collide with the seed's
// negative ones. No status is written here by name: the scenes take the
// column default and any move is found in the workflow (src/test/workflow.ts).
import { after, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import {
  AUDIO_ONLY_ON_AUDIO_ELEMENTS,
  ELEMENT_NOT_YOURS,
  NOT_THIS_STORYS_AUDIO,
  SCENE_NOT_YOURS,
  STORY_NOT_YOURS,
} from "@/lib/messages";
import { and, eq, inArray, sql } from "drizzle-orm";

import { SCENES_PAGE_SIZE } from "@/lib/scenes";
import { SCENE_LOCKED_STATUS } from "@/lib/status";
import { transitionsFrom } from "@/lib/status";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";

const TEST_USER_EMAIL = "libraries-actions@example.test";
let testUser = "";

let actions: typeof import("./actions");

let db: Db;
let tables: Tables;

const MINE = "Fixture library — the test user's own story";
const THEIRS = "Fixture library — somebody else's story";

let otherUserId = "";
let myStory = 0;
let theirStory = 0;
let sceneIds: number[] = [];

// One more than a page, so paging has a short second page to end on.
const SCENE_COUNT = SCENES_PAGE_SIZE + 1;

// Next implements redirect() by throwing; the target rides in the digest.
async function redirectOf(promise: Promise<unknown>): Promise<string | null> {
  const thrown = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  const digest = (thrown as { digest?: string } | null)?.digest ?? "";
  return digest.startsWith("NEXT_REDIRECT") ? digest.split(";")[2] : null;
}

// What each write tells the players' table, mocked so the tests see which
// helper an action reached for; what the helpers send is their own test's
// business (lib/realtime/publish-scene.test.ts).
const published = {
  publishElementChanged: mock.fn(async (..._args: unknown[]) => {}),
  publishSceneChanged: mock.fn(async (..._args: unknown[]) => {}),
  publishSceneElementRemoved: mock.fn(async (..._args: unknown[]) => {}),
  publishElementAudioGone: mock.fn(async (..._args: unknown[]) => {}),
};

describeWithDb("libraries actions", { email: TEST_USER_EMAIL }, (suite) => {
  before(async () => {
    ({ db, tables } = suite);
    testUser = suite.testUser;
    mock.module("@/lib/realtime/publish-scene", { namedExports: published });
    actions = await import("./actions");

    otherUserId = await suite.makeUser("fixture-library-other@example.test", {
      name: "Fixture Library Other",
      nickName: "LibOther",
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

    // Numbered so the newest-first order is checkable, with one carrying a
    // word that appears nowhere else and one carrying it in its description
    // only, which is what shows the search reaching past the title.
    const scenes = await db
      .insert(tables.storyScenes)
      .values(
        Array.from({ length: SCENE_COUNT }, (_, index) => ({
          idStory: myStory,
          sceneTitle: `Fixture scene ${index + 1}`,
          sceneDescription:
            index === 0 ? "A brass orrery on the table." : `Nothing of note, ${index + 1}.`,
          idCreatedByUser: testUser,
        })),
      )
      .returning({ id: tables.storyScenes.idStoryScene });
    sceneIds = scenes.map((row) => row.id);

    // One on the other user's story, which must never come back.
    await db.insert(tables.storyScenes).values({
      idStory: theirStory,
      sceneTitle: "Fixture scene of theirs",
      idCreatedByUser: otherUserId,
    });

    // Elements: two people out of name order, a place, and one person on the
    // other user's story. Only the place carries the word "lantern", and only
    // in its notes, which the card never shows.
    await db.insert(tables.elements).values([
      { idStory: myStory, kind: "PERSON", name: "Fixture Zara", idCreatedByUser: testUser },
      {
        idStory: myStory,
        kind: "PERSON",
        name: "Fixture Aldric",
        title: "Magistrate",
        idCreatedByUser: testUser,
      },
      {
        idStory: myStory,
        kind: "PLACE",
        name: "Fixture vault",
        notes: "A lantern hangs by the door.",
        idCreatedByUser: testUser,
      },
      { idStory: theirStory, kind: "PERSON", name: "Fixture theirs", idCreatedByUser: otherUserId },
    ]);
  });

  after(async () => {
    if (!db) return;
    await db.delete(tables.elements).where(inArray(tables.elements.idStory, [myStory, theirStory]));
    await db
      .delete(tables.storyScenes)
      .where(inArray(tables.storyScenes.idStory, [myStory, theirStory]));
    await db.delete(tables.stories).where(inArray(tables.stories.idStory, [myStory, theirStory]));
  });

  it("lists a story's scenes newest first, ten at a time", async () => {
    const first = await actions.sa_listStoryScenes(myStory, 0);
    expect(first).toHaveLength(SCENES_PAGE_SIZE);
    // Inserted in one statement, so they share a created_at and the id breaks
    // the tie: the highest id, which is the last one inserted, comes first.
    expect(first[0].title).toBe(`Fixture scene ${SCENE_COUNT}`);
    expect(first.map((scene) => scene.idStoryScene)).toEqual(
      [...sceneIds].sort((a, b) => b - a).slice(0, SCENES_PAGE_SIZE),
    );

    const second = await actions.sa_listStoryScenes(myStory, SCENES_PAGE_SIZE);
    expect(second).toHaveLength(SCENE_COUNT - SCENES_PAGE_SIZE);
    expect(second[0].title).toBe("Fixture scene 1");
  });

  it("carries what the card shows, with the status the database gave the row", async () => {
    const [scene] = await actions.sa_listStoryScenes(myStory, 0);
    expect(Object.keys(scene).sort()).toEqual([
      "description",
      "idStoryScene",
      "idStorySession",
      "kind",
      "length",
      "sceneNumber",
      "sessionHeading",
      "sessionNumber",
      "status",
      "statusAt",
      "title",
    ]);
    // Not compared with a status by name: what matters is that the column
    // default is what a new scene holds, and that it is one of the workflow's.
    const workflow = await (
      await import("@/components/status/actions")
    ).sa_listStatusOptions("story_scenes");
    expect(workflow.map((option) => option.key)).toContain(scene.status);
    expect(scene.idStorySession).toBeNull();
    expect(scene.sessionHeading).toBeNull();
    expect(scene.sessionNumber).toBeNull();
    // A scene that has only just been made is not finished, so it has no
    // number among the finished scenes of its sitting.
    expect(scene.sceneNumber).toBeNull();
    // The workflow's trigger stamps the <status>_at column as a row is
    // created in that status, so a scene made a moment ago has a date.
    expect(scene.statusAt).toBeInstanceOf(Date);
  });

  it("searches the generated search_text, not the rows already loaded", async () => {
    // The word is in one description and no title, and that scene is the
    // oldest of the eleven, so a filter over the first page could not find it.
    const found = await actions.sa_listStoryScenes(myStory, 0, "orrery");
    expect(found).toHaveLength(1);
    expect(found[0].title).toBe("Fixture scene 1");

    // Case blind, and a partial word matches.
    expect(await actions.sa_listStoryScenes(myStory, 0, "ORRE")).toHaveLength(1);
    // A blank query is every scene again.
    expect(await actions.sa_listStoryScenes(myStory, 0, "   ")).toHaveLength(SCENES_PAGE_SIZE);
    // And nothing matches nothing.
    expect(await actions.sa_listStoryScenes(myStory, 0, "kraken")).toEqual([]);
  });

  it("finds a scene by the status in its search text", async () => {
    const [scene] = await actions.sa_listStoryScenes(myStory, 0);
    // search_text is status, title and description joined by the database, so
    // the status the row holds is a search term like any other word in it.
    const found = await actions.sa_listStoryScenes(myStory, 0, scene.status);
    expect(found).toHaveLength(SCENES_PAGE_SIZE);
  });

  it("looks for what was typed when it looks like a pattern", async () => {
    // % and _ are ILIKE wildcards. Typed into the box they are characters,
    // and no scene holds either, so both find nothing rather than everything.
    expect(await actions.sa_listStoryScenes(myStory, 0, "%")).toEqual([]);
    expect(await actions.sa_listStoryScenes(myStory, 0, "_")).toEqual([]);
  });

  it("counts every scene the story has, whatever the search box holds", async () => {
    expect(await actions.sa_countStoryScenes(myStory)).toBe(SCENE_COUNT);
  });

  it("tells a visitor nothing about a story they do not own", async () => {
    expect(await actions.sa_listStoryScenes(theirStory, 0)).toEqual([]);
    expect(await actions.sa_countStoryScenes(theirStory)).toBe(0);
  });

  // The board's element rows carry a cover pill and a count of the rest.
  it("lists each element's cover as the storyteller is shown it, and how many other pictures", async () => {
    const [vault] = await actions.sa_listStoryElements(myStory, "PLACE", 0);
    expect(vault).toMatchObject({ coverUrl: null, otherPictures: 0 });

    const store = "https://abc.public.blob.vercel-storage.com";
    const pictures = await db
      .insert(tables.attachments)
      .values([
        {
          idStory: myStory,
          status: "READY",
          url: `${store}/uploads/u/vault.png`,
          isUploaded: true,
        },
        { idStory: myStory, status: "READY", url: `${store}/uploads/u/door.png`, isUploaded: true },
        { idStory: myStory, status: "READY", url: `${store}/uploads/u/key.png`, isUploaded: true },
        { idStory: myStory, status: "UPLOADING", isUploaded: true },
      ])
      .returning({ id: tables.attachments.idAttachment });
    const [cover, door, key, uploading] = pictures.map((row) => row.id);
    try {
      await db.insert(tables.attachmentUses).values([
        { idAttachment: cover, kind: "ELEMENT", idExternal: vault.idElement, tags: ["cover"] },
        { idAttachment: door, kind: "ELEMENT", idExternal: vault.idElement },
        { idAttachment: key, kind: "ELEMENT", idExternal: vault.idElement },
        // Still on its way, so not yet a picture to count.
        { idAttachment: uploading, kind: "ELEMENT", idExternal: vault.idElement },
      ]);
      const [listed] = await actions.sa_listStoryElements(myStory, "PLACE", 0);
      expect(listed).toMatchObject({
        coverUrl: `${store}/uploads/u/vault.png`,
        coverFogCovered: false,
        coverFogActive: false,
        otherPictures: 2,
      });

      // An annotated cover with its copy rendered is shown as the players
      // see it, which is covered in fog until something is revealed.
      await db.insert(tables.attachmentAnnotations).values({
        idAttachment: cover,
        width: 10,
        height: 10,
        playerUrl: `${store}/annotations/vault-copy.webp`,
      });
      const [annotated] = await actions.sa_listStoryElements(myStory, "PLACE", 0);
      expect(annotated.coverUrl).toBe(`${store}/annotations/vault-copy.webp`);
      expect(annotated.coverFogCovered).toBe(true);
      expect(annotated.coverFogActive).toBe(true);
    } finally {
      await db
        .delete(tables.attachments)
        .where(inArray(tables.attachments.idAttachment, [cover, door, key, uploading]));
    }
  });

  it("lists one kind of element at a time, by name", async () => {
    const people = await actions.sa_listStoryElements(myStory, "PERSON", 0);
    expect(people.map((element) => element.name)).toEqual(["Fixture Aldric", "Fixture Zara"]);
    expect(people[0].title).toBe("Magistrate");

    const places = await actions.sa_listStoryElements(myStory, "PLACE", 0);
    expect(places.map((element) => element.name)).toEqual(["Fixture vault"]);
    expect(await actions.sa_listStoryElements(myStory, "EPHEMERA", 0)).toEqual([]);

    // A new element takes the workflow's starting status, whatever it is called.
    const workflow = await (
      await import("@/components/status/actions")
    ).sa_listStatusOptions("elements");
    expect(people[0].status).toBe(workflow[0].key);
  });

  it("lists elements in whichever sort the run page's library asks for", async () => {
    const names = async (sort: Parameters<typeof actions.sa_listStoryElements>[5]) =>
      (await actions.sa_listStoryElements(myStory, "PERSON", 0, "", undefined, sort)).map(
        (element) => element.name,
      );
    const [zara] = await db
      .select({ id: tables.elements.idElement })
      .from(tables.elements)
      .where(and(eq(tables.elements.idStory, myStory), eq(tables.elements.name, "Fixture Zara")));
    // Zara gets a title before Aldric's and an initial name he has none of,
    // and is the one changed last.
    await db
      .update(tables.elements)
      .set({ title: "Baker", initialName: "Fixture veiled woman", updatedAt: new Date() })
      .where(eq(tables.elements.idElement, zara.id));
    try {
      expect(await names("name")).toEqual(["Fixture Aldric", "Fixture Zara"]);
      expect(await names("title")).toEqual(["Fixture Zara", "Fixture Aldric"]);
      // An element with no initial name goes last.
      expect(await names("initial_name")).toEqual(["Fixture Zara", "Fixture Aldric"]);
      expect(await names("updated")).toEqual(["Fixture Zara", "Fixture Aldric"]);
      // Both were made in one statement, so the later id counts as newer.
      expect(await names("created")).toEqual(["Fixture Aldric", "Fixture Zara"]);
      // A sort it does not know is a bad request, answered with nothing.
      expect(
        await actions.sa_listStoryElements(myStory, "PERSON", 0, "", undefined, "colour" as never),
      ).toEqual([]);
    } finally {
      await db
        .update(tables.elements)
        .set({ title: null, initialName: null })
        .where(eq(tables.elements.idElement, zara.id));
    }
  });

  it("searches an element's search_text, including what the card does not show", async () => {
    const found = await actions.sa_listStoryElements(myStory, "PLACE", 0, "LANTERN");
    expect(found.map((element) => element.name)).toEqual(["Fixture vault"]);
    // The search stays inside the kind it was asked about.
    expect(await actions.sa_listStoryElements(myStory, "PERSON", 0, "lantern")).toEqual([]);
    // And the statuses still switched on narrow it; none switched on is nothing.
    expect(await actions.sa_listStoryElements(myStory, "PLACE", 0, "", [])).toEqual([]);
  });

  it("counts a story's elements by kind, zero for a kind it has none of", async () => {
    expect(await actions.sa_countStoryElements(myStory)).toEqual({
      PERSON: 2,
      PLACE: 1,
      THING: 0,
      OTHER: 0,
      EPHEMERA: 0,
      AUDIO: 0,
    });
  });

  it("tells a visitor nothing about another storyteller's elements", async () => {
    expect(await actions.sa_listStoryElements(theirStory, "PERSON", 0)).toEqual([]);
    expect(await actions.sa_countStoryElements(theirStory)).toEqual({
      PERSON: 0,
      PLACE: 0,
      THING: 0,
      OTHER: 0,
      EPHEMERA: 0,
      AUDIO: 0,
    });
  });

  it("treats an id Postgres cannot compare as no story at all", async () => {
    expect(await actions.sa_listStoryScenes(2147483648, 0)).toEqual([]);
    expect(await actions.sa_countStoryScenes(2147483648)).toBe(0);
  });

  // What /stories/<id>/scenes opens. Stories of their own, so a scene made
  // here never lands on the board the tests above count.
  describe("sa_getOrCreateSceneToBuild", () => {
    let withScenes = 0;
    let tied = 0;
    let empty = 0;
    let raced = 0;
    let visited = 0;
    let touched = 0;
    let newestOfTied = 0;

    async function scenesOf(idStory: number) {
      return db
        .select({
          id: tables.storyScenes.idStoryScene,
          title: tables.storyScenes.sceneTitle,
          description: tables.storyScenes.sceneDescription,
          idStorySession: tables.storyScenes.idStorySession,
          idCreatedByUser: tables.storyScenes.idCreatedByUser,
          idUpdatedByUser: tables.storyScenes.idUpdatedByUser,
        })
        .from(tables.storyScenes)
        .where(eq(tables.storyScenes.idStory, idStory));
    }

    before(async () => {
      const rows = await db
        .insert(tables.stories)
        .values(
          ["with scenes", "tied", "empty", "raced", "visited"].map((name) => ({
            title: `Fixture build story, ${name}`,
            idCreatedByUser: testUser,
          })),
        )
        .returning({ id: tables.stories.idStory, title: tables.stories.title });
      const byName = (name: string) =>
        rows.find((row) => row.title === `Fixture build story, ${name}`)!.id;
      withScenes = byName("with scenes");
      tied = byName("tied");
      empty = byName("empty");
      raced = byName("raced");
      visited = byName("visited");

      // Two scenes written in one statement, so they share an updated_at,
      // and then the older one touched, which makes it the one to go on with
      // although the newer one has the higher id.
      const scenes = await db
        .insert(tables.storyScenes)
        .values([
          { idStory: withScenes, sceneTitle: "Fixture older scene", idCreatedByUser: testUser },
          { idStory: withScenes, sceneTitle: "Fixture newer scene", idCreatedByUser: testUser },
        ])
        .returning({ id: tables.storyScenes.idStoryScene });
      touched = Math.min(...scenes.map((row) => row.id));
      await db
        .update(tables.storyScenes)
        .set({ sceneDescription: "Touched.", updatedAt: sql`now()` })
        .where(eq(tables.storyScenes.idStoryScene, touched));

      // Two scenes written in one statement and left alone: they share an
      // updated_at, so the higher id is the one to open.
      const pair = await db
        .insert(tables.storyScenes)
        .values([
          { idStory: tied, sceneTitle: "Fixture tied first", idCreatedByUser: testUser },
          { idStory: tied, sceneTitle: "Fixture tied second", idCreatedByUser: testUser },
        ])
        .returning({ id: tables.storyScenes.idStoryScene });
      newestOfTied = Math.max(...pair.map((row) => row.id));
    });

    after(async () => {
      const ids = [withScenes, tied, empty, raced, visited];
      await db.delete(tables.storyScenes).where(inArray(tables.storyScenes.idStory, ids));
      await db.delete(tables.stories).where(inArray(tables.stories.idStory, ids));
    });

    it("opens the scene the storyteller touched last, and makes none", async () => {
      expect(await actions.sa_getOrCreateSceneToBuild(withScenes)).toBe(touched);
      expect(await scenesOf(withScenes)).toHaveLength(2);
    });

    it("breaks a tie in updated_at by the higher id", async () => {
      expect(await actions.sa_getOrCreateSceneToBuild(tied)).toBe(newestOfTied);
      expect(await scenesOf(tied)).toHaveLength(2);
    });

    it("makes a story with no scenes a New scene, and opens that one again", async () => {
      const made = await actions.sa_getOrCreateSceneToBuild(empty);
      expect(made).toEqual(expect.any(Number));
      expect(await scenesOf(empty)).toEqual([
        {
          id: made,
          title: "New scene",
          description: null,
          idStorySession: null,
          idCreatedByUser: testUser,
          idUpdatedByUser: testUser,
        },
      ]);

      expect(await actions.sa_getOrCreateSceneToBuild(empty)).toBe(made);
      expect(await scenesOf(empty)).toHaveLength(1);
    });

    it("makes one scene between two loads at once", async () => {
      // Connections opened beforehand, so neither load waits on one being
      // made and the two transactions overlap rather than run one after the
      // other.
      await Promise.all([1, 2, 3, 4].map(() => db.execute(sql`select 1`)));
      const [first, second] = await Promise.all([
        actions.sa_getOrCreateSceneToBuild(raced),
        actions.sa_getOrCreateSceneToBuild(raced),
      ]);
      expect(first).toEqual(expect.any(Number));
      expect(second).toBe(first);
      expect(await scenesOf(raced)).toHaveLength(1);
    });

    it("makes nothing for anyone but the storyteller", async () => {
      suite.getSession.mock.mockImplementation(async () => ({ user: { id: otherUserId } }));
      try {
        expect(await actions.sa_getOrCreateSceneToBuild(visited)).toBeNull();
        // A story that has scenes does not give one up to a stranger either.
        expect(await actions.sa_getOrCreateSceneToBuild(withScenes)).toBeNull();
      } finally {
        suite.getSession.mock.restore();
      }
      expect(await scenesOf(visited)).toEqual([]);
    });

    it("answers nothing for an id Postgres cannot compare", async () => {
      expect(await actions.sa_getOrCreateSceneToBuild(2147483648)).toBeNull();
    });
  });

  it("gives one scene in full, with the sitting it was played in", async () => {
    const [newest] = await actions.sa_listStoryScenes(myStory, 0);
    const detail = await actions.sa_getStoryScene(newest.idStoryScene);

    expect(detail).toMatchObject({
      idStoryScene: newest.idStoryScene,
      title: newest.title,
      description: newest.description,
      imageLink: null,
      // Never played, so there is no sitting to name.
      idStorySession: null,
      sessionHeading: null,
    });
  });

  it("names the sitting the way the Timeline does once a scene has been played", async () => {
    const [session] = await db
      .insert(tables.storySessions)
      .values({ idStory: myStory, title: "Fixture sitting" })
      .returning({ id: tables.storySessions.idStorySession });
    const [scene] = await actions.sa_listStoryScenes(myStory, 0);
    await db
      .update(tables.storyScenes)
      .set({ idStorySession: session.id })
      .where(eq(tables.storyScenes.idStoryScene, scene.idStoryScene));

    const detail = await actions.sa_getStoryScene(scene.idStoryScene);
    // The story's only session, so it is the first: "1. Fixture sitting".
    expect(detail?.sessionHeading).toBe("1. Fixture sitting");

    await db
      .update(tables.storyScenes)
      .set({ idStorySession: null })
      .where(eq(tables.storyScenes.idStoryScene, scene.idStoryScene));
    await db
      .delete(tables.storySessions)
      .where(eq(tables.storySessions.idStorySession, session.id));
  });

  it("marks a scene the storyteller's own", async () => {
    const [scene] = await actions.sa_listStoryScenes(myStory, 0);
    expect((await actions.sa_getStoryScene(scene.idStoryScene))?.isStoryteller).toBe(true);
  });

  it("gives nobody outside the story a scene, and nothing for an unusable id", async () => {
    const [theirs] = await db
      .select({ id: tables.storyScenes.idStoryScene })
      .from(tables.storyScenes)
      .where(eq(tables.storyScenes.idStory, theirStory));

    expect(await actions.sa_getStoryScene(theirs.id)).toBeNull();
    expect(await actions.sa_getStoryScene(2147483648)).toBeNull();
    expect(await actions.sa_getStoryScene(2147483647)).toBeNull();
  });

  it("gives a player of the story a completed scene, and nothing before it is complete", async () => {
    const [theirs] = await db
      .select({ id: tables.storyScenes.idStoryScene, status: tables.storyScenes.status })
      .from(tables.storyScenes)
      .where(eq(tables.storyScenes.idStory, theirStory));
    const byId = eq(tables.storyScenes.idStoryScene, theirs.id);
    await db.insert(tables.storyPlayers).values({ idStory: theirStory, idUser: testUser });

    try {
      // The fixture scene is still waiting on the board: prep, so a player
      // gets the same answer as for a scene that is not there.
      expect(theirs.status).not.toBe("COMPLETE");
      expect(await actions.sa_getStoryScene(theirs.id)).toBeNull();

      await db.update(tables.storyScenes).set({ status: "COMPLETE" }).where(byId);
      expect(await actions.sa_getStoryScene(theirs.id)).toMatchObject({
        idStoryScene: theirs.id,
        title: "Fixture scene of theirs",
        isStoryteller: false,
      });
    } finally {
      await db.update(tables.storyScenes).set({ status: theirs.status }).where(byId);
      await db.delete(tables.storyPlayers).where(eq(tables.storyPlayers.idStory, theirStory));
    }
  });

  it("gives anyone a completed scene of a public story", async () => {
    const [theirs] = await db
      .select({ id: tables.storyScenes.idStoryScene, status: tables.storyScenes.status })
      .from(tables.storyScenes)
      .where(eq(tables.storyScenes.idStory, theirStory));
    const byId = eq(tables.storyScenes.idStoryScene, theirs.id);
    const byStory = eq(tables.stories.idStory, theirStory);
    await db.update(tables.storyScenes).set({ status: "COMPLETE" }).where(byId);

    try {
      // No seat, and the story is private: not there.
      expect(await actions.sa_getStoryScene(theirs.id)).toBeNull();

      await db.update(tables.stories).set({ isPublic: true }).where(byStory);
      expect(await actions.sa_getStoryScene(theirs.id)).toMatchObject({
        idStoryScene: theirs.id,
        isStoryteller: false,
      });
    } finally {
      await db.update(tables.stories).set({ isPublic: false }).where(byStory);
      await db.update(tables.storyScenes).set({ status: theirs.status }).where(byId);
    }
  });

  describe("a scene's elements", () => {
    // Three elements linked to a scene: one hidden from the players, one
    // whose description is held back, and one showing its first-meeting
    // name. Made on each story, so the storyteller's view and a player's can
    // both be read.
    async function linkThree(idStory: number, owner: string) {
      const [scene] = await db
        .insert(tables.storyScenes)
        .values({ idStory, sceneTitle: "Fixture scene with elements", idCreatedByUser: owner })
        .returning({ id: tables.storyScenes.idStoryScene });
      const [hidden, heldBack, stranger] = await db
        .insert(tables.elements)
        .values([
          {
            idStory,
            kind: "PERSON",
            name: "Fixture Assassin",
            description: "Waiting in the rafters.",
            idCreatedByUser: owner,
          },
          {
            idStory,
            kind: "THING",
            name: "Fixture Ledger",
            title: "The guild's accounts",
            description: "Two sets of books.",
            idCreatedByUser: owner,
          },
          {
            idStory,
            kind: "PERSON",
            initialName: "A hooded woman",
            name: "Fixture Morwen",
            title: "Queen in exile",
            description: "Grey cloak, silver ring.",
            idCreatedByUser: owner,
          },
        ])
        .returning({ id: tables.elements.idElement });
      await db.insert(tables.sceneElements).values([
        {
          idStoryScene: scene.id,
          idElement: hidden.id,
          status: "INVISIBLE",
          elementShowing: "name",
          idCreatedByUser: owner,
        },
        {
          idStoryScene: scene.id,
          idElement: heldBack.id,
          elementShowing: "name",
          showInfo: false,
          idCreatedByUser: owner,
        },
        {
          idStoryScene: scene.id,
          idElement: stranger.id,
          elementShowing: "initial_name",
          idCreatedByUser: owner,
        },
      ]);
      return { idScene: scene.id, idElements: [hidden.id, heldBack.id, stranger.id] };
    }

    // Everything linkThree made, so the element lists and counts the other
    // tests read are left as they were.
    async function unlink({ idScene, idElements }: Awaited<ReturnType<typeof linkThree>>) {
      await db.delete(tables.sceneElements).where(eq(tables.sceneElements.idStoryScene, idScene));
      await db.delete(tables.storyScenes).where(eq(tables.storyScenes.idStoryScene, idScene));
      await db.delete(tables.elements).where(inArray(tables.elements.idElement, idElements));
    }

    it("gives the storyteller every element in the scene, by kind, as written", async () => {
      const made = await linkThree(myStory, testUser);
      try {
        const detail = await actions.sa_getStoryScene(made.idScene);
        expect(detail?.elements).toEqual([
          expect.objectContaining({
            kind: "PERSON",
            label: "Fixture Assassin",
            detail: null,
            description: "Waiting in the rafters.",
            status: "INVISIBLE",
          }),
          expect.objectContaining({
            kind: "PERSON",
            label: "Fixture Morwen",
            detail: "Queen in exile",
            description: "Grey cloak, silver ring.",
            status: "READY",
          }),
          expect.objectContaining({
            kind: "THING",
            label: "Fixture Ledger",
            detail: "The guild's accounts",
            description: "Two sets of books.",
            status: "READY",
          }),
        ]);
      } finally {
        await unlink(made);
      }
    });

    it("gives a player only what the table shows them", async () => {
      const made = await linkThree(theirStory, otherUserId);
      // Played out, since a player reads no scene before it is.
      await db
        .update(tables.storyScenes)
        .set({ status: "COMPLETE" })
        .where(eq(tables.storyScenes.idStoryScene, made.idScene));
      await db.insert(tables.storyPlayers).values({ idStory: theirStory, idUser: testUser });
      try {
        const detail = await actions.sa_getStoryScene(made.idScene);
        // No hidden element, the name the table shows rather than the true
        // one, and no description the storyteller is keeping back.
        expect(detail?.elements).toEqual([
          expect.objectContaining({
            label: "A hooded woman",
            detail: "Queen in exile",
            description: "Grey cloak, silver ring.",
          }),
          expect.objectContaining({
            label: "Fixture Ledger",
            detail: "The guild's accounts",
            description: null,
          }),
        ]);
      } finally {
        await db.delete(tables.storyPlayers).where(eq(tables.storyPlayers.idStory, theirStory));
        await unlink(made);
      }
    });
  });

  it("orders by the sitting, then through the workflow, with unplayed scenes first", async () => {
    // Two sittings, the second touched more recently than the first.
    const sessions = await db
      .insert(tables.storySessions)
      .values([
        { idStory: myStory, title: "Older sitting" },
        { idStory: myStory, title: "Newer sitting" },
      ])
      .returning({ id: tables.storySessions.idStorySession, title: tables.storySessions.title });
    const older = sessions.find((row) => row.title === "Older sitting")!.id;
    const newer = sessions.find((row) => row.title === "Newer sitting")!.id;
    await db
      .update(tables.storySessions)
      .set({ updatedAt: sql`now() - interval '2 days'` })
      .where(eq(tables.storySessions.idStorySession, older));
    await db
      .update(tables.storySessions)
      .set({ updatedAt: sql`now() - interval '1 hour'` })
      .where(eq(tables.storySessions.idStorySession, newer));

    const workflow = await (
      await import("@/components/status/actions")
    ).sa_listStatusOptions("story_scenes");

    const rows = await db
      .insert(tables.storyScenes)
      .values([
        { idStory: myStory, idStorySession: older, sceneTitle: "Older sitting, later status" },
        { idStory: myStory, idStorySession: newer, sceneTitle: "Newer sitting, later status" },
        { idStory: myStory, idStorySession: newer, sceneTitle: "Newer sitting, first status" },
        { idStory: myStory, sceneTitle: "No sitting at all" },
      ])
      .returning({
        id: tables.storyScenes.idStoryScene,
        title: tables.storyScenes.sceneTitle,
        status: tables.storyScenes.status,
      });
    const idOf = (title: string) => rows.find((row) => row.title === title)!.id;

    // Where a new row starts is the column default, whatever the workflow
    // calls it, and "later" is a status the workflow allows out of it that
    // sits further along. Every story_scenes status leads to every other, so
    // there is no status with nothing leading in or out to ask for instead.
    const first = rows[0].status;
    const startIndex = workflow.findIndex((option) => option.key === first);
    const later = transitionsFrom(first, workflow).find(
      (option) => workflow.findIndex((other) => other.key === option.key) > startIndex,
    )!;

    for (const title of ["Older sitting, later status", "Newer sitting, later status"]) {
      await db
        .update(tables.storyScenes)
        .set({ status: later.key })
        .where(eq(tables.storyScenes.idStoryScene, idOf(title)));
    }

    const listed = (await actions.sa_listStoryScenes(myStory, 0, "sitting")).map(
      (scene) => scene.title,
    );
    expect(listed).toEqual([
      // No sitting, so nothing to sort it under: it is the prep still to do.
      "No sitting at all",
      // Then the sitting touched most recently, its scenes in the workflow's
      // own order: the status a scene starts in before the one it ends in.
      "Newer sitting, first status",
      "Newer sitting, later status",
      // Then the older sitting.
      "Older sitting, later status",
    ]);
    // The card carries the sitting it belongs to, named as the Timeline does.
    const played = await actions.sa_listStoryScenes(myStory, 0, "Newer sitting, first");
    expect(played[0].sessionHeading).toBe("2. Newer sitting");
    // The card shows the number alone, with the heading behind it.
    expect(played[0].sessionNumber).toBe(2);
    expect(played[0].status).toBe(first);

    await db.delete(tables.storyScenes).where(
      inArray(
        tables.storyScenes.idStoryScene,
        rows.map((row) => row.id),
      ),
    );
    await db
      .delete(tables.storySessions)
      .where(inArray(tables.storySessions.idStorySession, [older, newer]));
  });

  it("dates a scene by the column belonging to the status it holds", async () => {
    const workflow = await (
      await import("@/components/status/actions")
    ).sa_listStatusOptions("story_scenes");
    const [row] = await db
      .insert(tables.storyScenes)
      .values({ idStory: myStory, sceneTitle: "Fixture dated scene" })
      .returning({ id: tables.storyScenes.idStoryScene, status: tables.storyScenes.status });

    const before = await actions.sa_getStoryScene(row.id);
    expect(before?.statusAt).toBeInstanceOf(Date);

    // Moved on, and the date follows: it is read from whichever <status>_at
    // column belongs to the status the row now holds, not from a fixed one.
    const move = transitionsFrom(row.status, workflow)[0];
    await db
      .update(tables.storyScenes)
      .set({ status: move.key })
      .where(eq(tables.storyScenes.idStoryScene, row.id));

    const after = await actions.sa_getStoryScene(row.id);
    expect(after?.status).toBe(move.key);
    expect(after!.statusAt!.getTime()).toBeGreaterThanOrEqual(before!.statusAt!.getTime());

    await db.delete(tables.storyScenes).where(eq(tables.storyScenes.idStoryScene, row.id));
  });

  it("numbers the finished scenes of a sitting in the order they were finished", async () => {
    const [session] = await db
      .insert(tables.storySessions)
      .values({ idStory: myStory, title: "Numbering" })
      .returning({ id: tables.storySessions.idStorySession });

    const workflow = await (
      await import("@/components/status/actions")
    ).sa_listStatusOptions("story_scenes");
    // The end of the workflow, whatever it is called: the last status the
    // seed lists, which is the one a finished scene holds.
    const finished = workflow[workflow.length - 1].key;

    const rows = await db
      .insert(tables.storyScenes)
      .values([
        { idStory: myStory, idStorySession: session.id, sceneTitle: "Finished second" },
        { idStory: myStory, idStorySession: session.id, sceneTitle: "Finished first" },
        { idStory: myStory, idStorySession: session.id, sceneTitle: "Not finished" },
      ])
      .returning({ id: tables.storyScenes.idStoryScene, title: tables.storyScenes.sceneTitle });
    const idOf = (title: string) => rows.find((row) => row.title === title)!.id;

    // Finished out of the order they were written, and out of id order, so
    // the numbers can only come from when each one was finished. The column
    // is named after the status, lower-cased, as the workflow builds it.
    const column = `${finished.toLowerCase()}_at`;
    for (const [title, minutes] of [
      ["Finished first", 20],
      ["Finished second", 10],
    ] as const) {
      await db
        .update(tables.storyScenes)
        .set({ status: finished })
        .where(eq(tables.storyScenes.idStoryScene, idOf(title)));
      await db.execute(
        sql`update story_scenes
            set ${sql.identifier(column)} = now() - (${minutes} * interval '1 minute')
            where id_story_scene = ${idOf(title)}`,
      );
    }

    const listed = await actions.sa_listStoryScenes(myStory, 0, "Finish");
    const numbered = Object.fromEntries(listed.map((scene) => [scene.title, scene.sceneNumber]));
    // Numbered by when each was finished, and the one still to play carries
    // no number at all.
    expect(numbered).toEqual({
      "Finished first": 1,
      "Finished second": 2,
      "Not finished": null,
    });

    await db.delete(tables.storyScenes).where(
      inArray(
        tables.storyScenes.idStoryScene,
        rows.map((row) => row.id),
      ),
    );
    await db
      .delete(tables.storySessions)
      .where(eq(tables.storySessions.idStorySession, session.id));
  });

  it("times a scene by its stretches in play, and gives it a length once finished", async () => {
    const [scene] = await db
      .insert(tables.storyScenes)
      .values({ idStory: myStory, sceneTitle: "Fixture timed scene", idCreatedByUser: testUser })
      .returning({ id: tables.storyScenes.idStoryScene });
    const byId = eq(tables.storyScenes.idStoryScene, scene.id);
    // Each stretch is backdated after the move into ACTIVE, because the
    // workflow trigger stamps active_at with now() as the row arrives.
    async function playFor(minutes: number) {
      await db.update(tables.storyScenes).set({ status: "ACTIVE" }).where(byId);
      await db
        .update(tables.storyScenes)
        .set({ activeAt: sql`now() - make_interval(mins => ${minutes})` })
        .where(byId);
    }

    try {
      await playFor(10);
      await db.update(tables.storyScenes).set({ status: "PENDING" }).where(byId);
      // Set down part way: timed so far, but not finished, so no length yet.
      expect((await actions.sa_getStoryScene(scene.id))?.length).toBeNull();

      await playFor(5);
      await db.update(tables.storyScenes).set({ status: SCENE_LOCKED_STATUS }).where(byId);
      // Both stretches, and not the time it sat in between.
      expect((await actions.sa_getStoryScene(scene.id))?.length).toBe(15);
    } finally {
      await db.delete(tables.storyScenes).where(byId);
    }
  });

  describe("writing scenes", () => {
    const TITLE = "Fixture written scene";
    let mySession = 0;
    let theirSession = 0;

    async function written() {
      return db
        .select({
          id: tables.storyScenes.idStoryScene,
          title: tables.storyScenes.sceneTitle,
          description: tables.storyScenes.sceneDescription,
          idStorySession: tables.storyScenes.idStorySession,
          idCreatedByUser: tables.storyScenes.idCreatedByUser,
        })
        .from(tables.storyScenes)
        .where(eq(tables.storyScenes.sceneTitle, TITLE));
    }

    before(async () => {
      const rows = await db
        .insert(tables.storySessions)
        .values([
          { idStory: myStory, title: "Fixture sitting", idCreatedByUser: testUser },
          { idStory: theirStory, idCreatedByUser: otherUserId },
        ])
        .returning({
          id: tables.storySessions.idStorySession,
          idStory: tables.storySessions.idStory,
        });
      mySession = rows.find((row) => row.idStory === myStory)!.id;
      theirSession = rows.find((row) => row.idStory === theirStory)!.id;
    });

    after(async () => {
      await db.delete(tables.storyScenes).where(eq(tables.storyScenes.sceneTitle, TITLE));
      await db
        .delete(tables.storySessions)
        .where(inArray(tables.storySessions.idStorySession, [mySession, theirSession]));
    });

    it("offers the story's sittings to its storyteller, named as the Timeline names them", async () => {
      expect(await actions.sa_listSceneSessionOptions(myStory)).toEqual([
        { idStorySession: mySession, label: "1. Fixture sitting" },
      ]);
      expect(await actions.sa_listSceneSessionOptions(theirStory)).toEqual([]);
    });

    it("creates a scene on the caller's story, for the board's dialog to close on", async () => {
      expect(
        await actions.sa_createStoryScene(myStory, {
          title: `  ${TITLE}  `,
          description: "",
          idStorySession: String(mySession),
        }),
      ).toEqual({ ok: true });

      const [row] = await written();
      expect(row).toMatchObject({
        title: TITLE,
        description: null,
        idStorySession: mySession,
        idCreatedByUser: testUser,
      });
    });

    it("refuses a sitting from another story, and a story that is not the caller's", async () => {
      expect(
        await actions.sa_createStoryScene(myStory, {
          title: "Fixture never written",
          description: "",
          idStorySession: String(theirSession),
        }),
      ).toEqual({
        ok: false,
        errors: { idStorySession: "That session is not part of this story." },
      });
      expect(
        await actions.sa_createStoryScene(theirStory, {
          title: "Fixture never written",
          description: "",
          idStorySession: "",
        }),
      ).toEqual({ ok: false, errors: { root: STORY_NOT_YOURS } });
    });

    it("loads a scene for editing, and saves it back to the board", async () => {
      const [{ id }] = await written();

      const loaded = await actions.sa_getStorySceneForEdit(id);
      expect(loaded).toMatchObject({
        idStory: myStory,
        // A new scene takes the workflow's default, whatever it is called.
        status: expect.any(String),
        locked: false,
        values: { title: TITLE, description: "", idStorySession: mySession },
      });

      const target = await redirectOf(
        actions.sa_updateStoryScene(id, {
          title: TITLE,
          description: "Two guards at the door.",
          idStorySession: "",
        }),
      );
      expect(target).toBe(`/stories/${myStory}/library`);
      const [row] = await written();
      expect(row.description).toBe("Two guards at the door.");
      expect(row.idStorySession).toBeNull();
    });

    it("refuses to move an intro scene to another session", async () => {
      const [{ id }] = await written();
      const [other] = await db
        .insert(tables.storySessions)
        .values({ idStory: myStory, status: "DONE", idCreatedByUser: testUser })
        .returning({ id: tables.storySessions.idStorySession });
      await db
        .update(tables.storyScenes)
        .set({ kind: "INTRO", idStorySession: mySession })
        .where(eq(tables.storyScenes.idStoryScene, id));
      const sessionOf = async () =>
        (
          await db
            .select({ idStorySession: tables.storyScenes.idStorySession })
            .from(tables.storyScenes)
            .where(eq(tables.storyScenes.idStoryScene, id))
        )[0].idStorySession;

      try {
        const refused = await actions.sa_updateStoryScene(id, {
          title: TITLE,
          description: "",
          idStorySession: String(other.id),
        });
        expect(refused).toEqual({
          ok: false,
          errors: { idStorySession: expect.any(String) },
        });
        expect(await sessionOf()).toBe(mySession);

        await redirectOf(
          actions.sa_updateStoryScene(id, {
            title: "Fixture renamed intro",
            description: "",
            idStorySession: String(mySession),
          }),
        );
        expect(await sessionOf()).toBe(mySession);
        expect((await actions.sa_getStorySceneForEdit(id))?.kind).toBe("INTRO");
      } finally {
        await db
          .update(tables.storyScenes)
          .set({ kind: "STANDARD", sceneTitle: TITLE, idStorySession: null })
          .where(eq(tables.storyScenes.idStoryScene, id));
        await db
          .delete(tables.storySessions)
          .where(eq(tables.storySessions.idStorySession, other.id));
      }
    });

    it("goes back where the form was opened from when told, and only to a path of this site", async () => {
      const [{ id }] = await written();
      const values = { title: TITLE, description: "Two guards at the door.", idStorySession: "" };
      expect(
        await redirectOf(actions.sa_updateStoryScene(id, values, `/preview/scene/${id}`)),
      ).toBe(`/preview/scene/${id}`);
      // Anywhere else is the board, as with nothing said.
      expect(
        await redirectOf(actions.sa_updateStoryScene(id, values, "https://evil.example")),
      ).toBe(`/stories/${myStory}/library`);
      expect(await redirectOf(actions.sa_updateStoryScene(id, values, "//evil.example"))).toBe(
        `/stories/${myStory}/library`,
      );
    });

    it("will not edit a completed scene", async () => {
      const [{ id }] = await written();
      await db
        .update(tables.storyScenes)
        .set({ status: SCENE_LOCKED_STATUS })
        .where(eq(tables.storyScenes.idStoryScene, id));

      expect((await actions.sa_getStorySceneForEdit(id))?.locked).toBe(true);
      expect(
        await actions.sa_updateStoryScene(id, {
          title: "Fixture rewritten",
          description: "",
          idStorySession: "",
        }),
      ).toEqual({ ok: false, errors: { root: "A completed scene can no longer be edited." } });
      expect((await written())[0].description).toBe("Two guards at the door.");
    });

    it("gives nobody but the storyteller a scene to edit", async () => {
      const [theirs] = await db
        .select({ id: tables.storyScenes.idStoryScene })
        .from(tables.storyScenes)
        .where(eq(tables.storyScenes.idStory, theirStory));
      expect(await actions.sa_getStorySceneForEdit(theirs.id)).toBeNull();
      expect(
        await actions.sa_updateStoryScene(theirs.id, {
          title: "Fixture never written",
          description: "",
          idStorySession: "",
        }),
      ).toEqual({ ok: false, errors: { root: SCENE_NOT_YOURS } });
    });
  });

  describe("writing elements", () => {
    const NAME = "Fixture written element";
    const blank = {
      initialName: "",
      title: "",
      description: "",
      notes: "",
      privateNotes: "",
      url: "",
      urlText: "",
    };

    async function written() {
      return db
        .select({
          id: tables.elements.idElement,
          kind: tables.elements.kind,
          name: tables.elements.name,
          initialName: tables.elements.initialName,
          title: tables.elements.title,
          privateNotes: tables.elements.privateNotes,
          idCreatedByUser: tables.elements.idCreatedByUser,
        })
        .from(tables.elements)
        .where(eq(tables.elements.name, NAME));
    }

    after(async () => {
      await db.delete(tables.elements).where(eq(tables.elements.name, NAME));
    });

    it("creates an element of the kind chosen on the caller's story, and answers its id", async () => {
      const made = await actions.sa_createElement(myStory, {
        ...blank,
        kind: "PLACE",
        name: `  ${NAME}  `,
        title: "Under the dun",
        privateNotes: "The vault is under it.",
      });

      const [row] = await written();
      expect(made).toEqual({ ok: true, idElement: row.id });
      expect(row).toMatchObject({
        kind: "PLACE",
        name: NAME,
        initialName: null,
        title: "Under the dun",
        privateNotes: "The vault is under it.",
        idCreatedByUser: testUser,
      });
    });

    it("refuses an element with no name, and a story that is not the caller's", async () => {
      expect(
        await actions.sa_createElement(myStory, { ...blank, kind: "PERSON", name: " " }),
      ).toEqual({ ok: false, errors: { name: "Please give the element a name." } });
      expect(
        await actions.sa_createElement(theirStory, { ...blank, kind: "PERSON", name: "Nobody" }),
      ).toEqual({ ok: false, errors: { root: STORY_NOT_YOURS } });
    });

    it("loads an element for editing, and saves it back to the board, kind and all", async () => {
      const [{ id }] = await written();
      expect(await actions.sa_getElementForEdit(id)).toEqual({
        idStory: myStory,
        values: {
          ...blank,
          kind: "PLACE",
          name: NAME,
          title: "Under the dun",
          privateNotes: "The vault is under it.",
          audioMode: null,
          // Read against the systems' definitions by the form; none yet.
          statBlocks: {},
        },
      });

      const target = await redirectOf(
        actions.sa_updateElement(id, {
          ...blank,
          kind: "THING",
          name: NAME,
          initialName: "The box",
        }),
      );
      expect(target).toBe(`/stories/${myStory}/library`);
      const [row] = await written();
      // The private notes the form sent back empty are gone with the title.
      expect(row).toMatchObject({
        kind: "THING",
        initialName: "The box",
        title: null,
        privateNotes: null,
      });
    });

    it("gives nobody but the storyteller an element to edit", async () => {
      const [theirs] = await db
        .insert(tables.elements)
        .values({ idStory: theirStory, kind: "PERSON", name: NAME, idCreatedByUser: otherUserId })
        .returning({ id: tables.elements.idElement });

      expect(await actions.sa_getElementForEdit(theirs.id)).toBeNull();
      expect(
        await actions.sa_updateElement(theirs.id, { ...blank, kind: "PERSON", name: NAME }),
      ).toEqual({ ok: false, errors: { root: ELEMENT_NOT_YOURS } });
    });

    describe("audio elements", () => {
      const AUDIO = "Fixture written audio";
      const REFUSED = "Fixture refused audio";
      const store = "https://abc123.public.blob.vercel-storage.com";
      const files: number[] = [];

      const audioRows = (name = AUDIO) =>
        db
          .select({
            id: tables.elements.idElement,
            kind: tables.elements.kind,
            audioMode: tables.elements.audioMode,
          })
          .from(tables.elements)
          .where(eq(tables.elements.name, name));
      const audioUses = (idElement: number) =>
        db
          .select({
            idAttachment: tables.attachmentUses.idAttachment,
            tags: tables.attachmentUses.tags,
          })
          .from(tables.attachmentUses)
          .where(
            and(
              eq(tables.attachmentUses.kind, "ELEMENT"),
              eq(tables.attachmentUses.idExternal, idElement),
            ),
          );
      async function fileOf(values: Partial<Tables["attachments"]["$inferInsert"]>) {
        const fileName = values.fileName ?? "rain.mp3";
        const [row] = await db
          .insert(tables.attachments)
          .values({
            idStory: myStory,
            status: "READY",
            url: `${store}/uploads/${testUser}/${fileName}`,
            isUploaded: true,
            fileName,
            contentType: "audio/mpeg",
            idCreatedByUser: testUser,
            ...values,
          })
          .returning({ id: tables.attachments.idAttachment });
        files.push(row.id);
        return row.id;
      }

      after(async () => {
        await db.delete(tables.elements).where(inArray(tables.elements.name, [AUDIO, REFUSED]));
        await db.delete(tables.attachments).where(inArray(tables.attachments.idAttachment, files));
      });

      it("makes an audio element from an uploaded file, named for it and playing it", async () => {
        const idAttachment = await fileOf({ fileName: "Fixture uploaded thunder.mp3" });
        try {
          const result = await actions.sa_createAudioElementFromFile(myStory, idAttachment);
          if (!result.ok) throw new Error(`refused: ${JSON.stringify(result)}`);
          const [row] = await audioRows("Fixture uploaded thunder");
          expect(row).toMatchObject({ id: result.idElement, kind: "AUDIO", audioMode: "EFFECT" });
          expect(await audioUses(result.idElement)).toEqual([{ idAttachment, tags: ["audio"] }]);

          // Not a picture, not another story's file, not another's story.
          const picture = await fileOf({ fileName: "map.png", contentType: "image/png" });
          expect(await actions.sa_createAudioElementFromFile(myStory, picture)).toMatchObject({
            ok: false,
          });
          expect(
            await actions.sa_createAudioElementFromFile(theirStory, idAttachment),
          ).toMatchObject({
            ok: false,
          });
          expect(await audioRows("map")).toHaveLength(0);
        } finally {
          await db
            .delete(tables.elements)
            .where(eq(tables.elements.name, "Fixture uploaded thunder"));
        }
      });

      it("creates an audio element as background, and loads it for editing so", async () => {
        expect(
          await actions.sa_createElement(myStory, {
            ...blank,
            kind: "AUDIO",
            name: AUDIO,
            audioMode: "BACKGROUND",
          }),
        ).toMatchObject({ ok: true });
        const [row] = await audioRows();
        expect(row).toMatchObject({ kind: "AUDIO", audioMode: "BACKGROUND" });
        expect((await actions.sa_getElementForEdit(row.id))?.values.audioMode).toBe("BACKGROUND");
      });

      it("takes the mode away when the element stops being audio", async () => {
        const [{ id }] = await audioRows();
        await redirectOf(
          actions.sa_updateElement(id, {
            ...blank,
            kind: "THING",
            name: AUDIO,
            audioMode: "BACKGROUND",
          }),
        );
        expect((await audioRows())[0]).toMatchObject({ kind: "THING", audioMode: null });
        await db.delete(tables.elements).where(eq(tables.elements.idElement, id));
      });

      it("gives a new audio element the story's audio file its form uploaded", async () => {
        const sound = await fileOf({ fileName: "storm.mp3" });
        expect(
          await actions.sa_createElement(myStory, {
            ...blank,
            kind: "AUDIO",
            name: AUDIO,
            audioMode: "EFFECT",
            idAudioAttachment: sound,
          }),
        ).toMatchObject({ ok: true });
        const [row] = await audioRows();
        expect(row.audioMode).toBe("EFFECT");
        expect(await audioUses(row.id)).toEqual([{ idAttachment: sound, tags: ["audio"] }]);
        // Its card on the board counts no picture for its sound.
        const listed = await actions.sa_listStoryElements(myStory, "AUDIO", 0);
        expect(listed.find((element) => element.idElement === row.id)).toMatchObject({
          coverUrl: null,
          otherPictures: 0,
        });
      });

      it("refuses a file that is not the story's finished audio, or audio for another kind, and makes nothing", async () => {
        const picture = await fileOf({ fileName: "map.png", contentType: "image/png" });
        const unfinished = await fileOf({ fileName: "half.mp3", status: "UPLOADING", url: null });
        const theirs = await fileOf({
          idStory: theirStory,
          fileName: "theirs.mp3",
          idCreatedByUser: otherUserId,
        });
        const sound = await fileOf({ fileName: "fine.mp3" });
        const audio = { ...blank, kind: "AUDIO", name: REFUSED, audioMode: "EFFECT" };
        for (const refused of [picture, unfinished, theirs]) {
          expect(
            await actions.sa_createElement(myStory, { ...audio, idAudioAttachment: refused }),
          ).toEqual({ ok: false, errors: { root: NOT_THIS_STORYS_AUDIO } });
        }
        expect(
          await actions.sa_createElement(myStory, {
            ...audio,
            kind: "PERSON",
            idAudioAttachment: sound,
          }),
        ).toEqual({ ok: false, errors: { root: AUDIO_ONLY_ON_AUDIO_ELEMENTS } });
        expect(await audioRows(REFUSED)).toEqual([]);
      });

      describe("in the scene being played", () => {
        let scene = 0;
        let track = 0;
        let link = 0;

        // A hidden background track playing in the scene the session is on:
        // the players' table holds its sound apart from any pill, so only a
        // word about the sound itself stops it there.
        before(async () => {
          [{ id: scene }] = await db
            .insert(tables.storyScenes)
            .values({ idStory: myStory, sceneTitle: "Fixture scene with a track playing" })
            .returning({ id: tables.storyScenes.idStoryScene });
          const [session] = await db
            .insert(tables.storySessions)
            .values({ idStory: myStory, idStoryScene: scene, idCreatedByUser: testUser })
            .returning({ id: tables.storySessions.idStorySession });
          await db
            .update(tables.stories)
            .set({ idStorySession: session.id })
            .where(eq(tables.stories.idStory, myStory));
        });

        beforeEach(async () => {
          [{ id: track }] = await db
            .insert(tables.elements)
            .values({
              idStory: myStory,
              kind: "AUDIO",
              audioMode: "BACKGROUND",
              name: AUDIO,
              idCreatedByUser: testUser,
            })
            .returning({ id: tables.elements.idElement });
          [{ id: link }] = await db
            .insert(tables.sceneElements)
            .values({
              idStoryScene: scene,
              idElement: track,
              status: "INVISIBLE",
              playbackInfo: {
                startedAt: new Date(Date.now() - 10_000).toISOString(),
                position: 4,
                loop: false,
                volume: 100,
                forPlayers: true,
              },
              idCreatedByUser: testUser,
            })
            .returning({ id: tables.sceneElements.idSceneElement });
          for (const fn of Object.values(published)) fn.mock.resetCalls();
        });

        after(async () => {
          // The session goes with the story's pointer to it; the links with the scene.
          await db.delete(tables.storySessions).where(eq(tables.storySessions.idStory, myStory));
          await db.delete(tables.storyScenes).where(eq(tables.storyScenes.idStoryScene, scene));
          await db.delete(tables.elements).where(eq(tables.elements.name, AUDIO));
        });

        it("stops a deleted Audio element's sound, and takes its pill, at the players' table", async () => {
          expect(await actions.sa_deleteElement(track)).toEqual({ ok: true, idStory: myStory });
          expect(published.publishSceneElementRemoved.mock.calls.map((c) => c.arguments)).toEqual([
            [myStory, scene, track, link],
          ]);
        });

        it("pauses an element's track where it stood when it stops being Audio, and stops it for the players", async () => {
          await redirectOf(
            actions.sa_updateElement(track, { ...blank, kind: "THING", name: AUDIO }),
          );
          const [row] = await db
            .select({ info: tables.sceneElements.playbackInfo })
            .from(tables.sceneElements)
            .where(eq(tables.sceneElements.idSceneElement, link));
          expect(row.info).toMatchObject({ startedAt: null });
          expect(Math.floor((row.info as { position: number }).position)).toBe(14);
          expect(published.publishElementAudioGone.mock.calls.map((c) => c.arguments)).toEqual([
            [myStory, track],
          ]);
        });

        // An effect's playing is never saved and background's is, so a track
        // changed from one to the other mid-play would go on at the players'
        // tables under the other rules: it stops, back at the start.
        it("stops an element's track at the start as it changes between Background and Effect, and stops it for the players", async () => {
          await redirectOf(
            actions.sa_updateElement(track, {
              ...blank,
              kind: "AUDIO",
              name: AUDIO,
              audioMode: "EFFECT",
            }),
          );
          const [row] = await db
            .select({ info: tables.sceneElements.playbackInfo })
            .from(tables.sceneElements)
            .where(eq(tables.sceneElements.idSceneElement, link));
          expect(row.info).toEqual({
            startedAt: null,
            position: 0,
            loop: false,
            volume: 100,
            forPlayers: true,
          });
          expect(published.publishElementAudioGone.mock.calls.map((c) => c.arguments)).toEqual([
            [myStory, track],
          ]);
        });
      });
    });

    it("deletes an element, taking its scene links and leaving its picture", async () => {
      const [picture] = await db
        .insert(tables.attachments)
        .values({ idStory: myStory, status: "READY", url: "https://x.test/p.png" })
        .returning({ id: tables.attachments.idAttachment });
      const [doomed] = await db
        .insert(tables.elements)
        .values({ idStory: myStory, kind: "THING", name: NAME, idCreatedByUser: testUser })
        .returning({ id: tables.elements.idElement });
      // Its picture: the element's use of the attachment, tagged cover.
      await db.insert(tables.attachmentUses).values({
        idAttachment: picture.id,
        kind: "ELEMENT",
        idExternal: doomed.id,
        tags: ["cover"],
        idCreatedByUser: testUser,
      });
      const [scene] = await db
        .insert(tables.storyScenes)
        .values({ idStory: myStory, sceneTitle: "Fixture scene to delete from" })
        .returning({ id: tables.storyScenes.idStoryScene });
      await db
        .insert(tables.sceneElements)
        .values({ idStoryScene: scene.id, idElement: doomed.id, idCreatedByUser: testUser });

      try {
        expect(await actions.sa_deleteElement(doomed.id)).toEqual({ ok: true, idStory: myStory });
        const links = await db
          .select({ id: tables.sceneElements.idSceneElement })
          .from(tables.sceneElements)
          .where(eq(tables.sceneElements.idElement, doomed.id));
        expect(links).toEqual([]);
        const pictures = await db
          .select({ id: tables.attachments.idAttachment })
          .from(tables.attachments)
          .where(eq(tables.attachments.idAttachment, picture.id));
        expect(pictures).toEqual([{ id: picture.id }]);
        // The file stays the story's; only the element's use of it went.
        const uses = await db
          .select({ id: tables.attachmentUses.idAttachmentUse })
          .from(tables.attachmentUses)
          .where(
            and(
              eq(tables.attachmentUses.kind, "ELEMENT"),
              eq(tables.attachmentUses.idExternal, doomed.id),
            ),
          );
        expect(uses).toEqual([]);
        expect(await actions.sa_getElementForEdit(doomed.id)).toBeNull();
        // Gone already.
        expect(await actions.sa_deleteElement(doomed.id)).toEqual({
          ok: false,
          error: "That element is not one of your story's.",
        });
      } finally {
        await db.delete(tables.storyScenes).where(eq(tables.storyScenes.idStoryScene, scene.id));
        await db.delete(tables.attachments).where(eq(tables.attachments.idAttachment, picture.id));
      }
    });

    it("deletes nobody else's element", async () => {
      const [theirs] = await db
        .insert(tables.elements)
        .values({ idStory: theirStory, kind: "PERSON", name: NAME, idCreatedByUser: otherUserId })
        .returning({ id: tables.elements.idElement });

      expect(await actions.sa_deleteElement(theirs.id)).toEqual({
        ok: false,
        error: "That element is not one of your story's.",
      });
      expect(await written()).toContainEqual(expect.objectContaining({ id: theirs.id }));
    });

    // What deleting leans on: an element's scene links go with it, and an
    // attachment's uses go with the attachment (an element's uses go by
    // trigger, not by key). A picture's drawing goes with the file it is
    // drawn on (sa_deleteAttachment asks first). An element's hands go with
    // it, and their cards with them. Nothing else points at
    // either table; a new key that does should say here what it does.
    it("cascades an element's scene links, and an attachment's uses and drawing", async () => {
      const keys = await db.execute<{ from_table: string; col: string; on_delete: string }>(sql`
        select c.conrelid::regclass::text as from_table, a.attname as col,
               c.confdeltype as on_delete
        from pg_constraint c
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
        where c.contype = 'f'
          and c.confrelid in ('elements'::regclass, 'attachments'::regclass)
        order by 1, 2`);
      expect(keys.rows).toEqual([
        { from_table: "attachment_annotations", col: "id_attachment", on_delete: "c" },
        { from_table: "attachment_uses", col: "id_attachment", on_delete: "c" },
        { from_table: "hands", col: "id_element", on_delete: "c" },
        { from_table: "scene_elements", col: "id_element", on_delete: "c" },
      ]);
    });
  });

  describe("deleting scenes", () => {
    const TITLE = "Fixture scene to delete";

    async function stillThere(id: number) {
      return db
        .select({ id: tables.storyScenes.idStoryScene })
        .from(tables.storyScenes)
        .where(eq(tables.storyScenes.idStoryScene, id));
    }

    after(async () => {
      await db.delete(tables.storyScenes).where(eq(tables.storyScenes.sceneTitle, TITLE));
    });

    it("deletes a completed scene, blanking the session that was on it and taking its links and picture uses", async () => {
      const [scene] = await db
        .insert(tables.storyScenes)
        .values({ idStory: myStory, sceneTitle: TITLE, idCreatedByUser: testUser })
        .returning({ id: tables.storyScenes.idStoryScene });
      await db
        .update(tables.storyScenes)
        .set({ status: SCENE_LOCKED_STATUS })
        .where(eq(tables.storyScenes.idStoryScene, scene.id));
      const [session] = await db
        .insert(tables.storySessions)
        .values({ idStory: myStory, idStoryScene: scene.id, idCreatedByUser: testUser })
        .returning({ id: tables.storySessions.idStorySession });
      const [element] = await db
        .insert(tables.elements)
        .values({ idStory: myStory, kind: "THING", name: TITLE, idCreatedByUser: testUser })
        .returning({ id: tables.elements.idElement });
      await db
        .insert(tables.sceneElements)
        .values({ idStoryScene: scene.id, idElement: element.id, idCreatedByUser: testUser });
      const [picture] = await db
        .insert(tables.attachments)
        .values({ idStory: myStory, status: "READY", url: "https://x.test/s.png" })
        .returning({ id: tables.attachments.idAttachment });
      await db.insert(tables.attachmentUses).values({
        idAttachment: picture.id,
        kind: "STORY_SCENE",
        idExternal: scene.id,
        idCreatedByUser: testUser,
      });

      try {
        expect(await actions.sa_deleteStoryScene(scene.id)).toEqual({ ok: true });
        expect(await stillThere(scene.id)).toEqual([]);

        // The session stays, with no scene.
        const [after] = await db
          .select({ idStoryScene: tables.storySessions.idStoryScene })
          .from(tables.storySessions)
          .where(eq(tables.storySessions.idStorySession, session.id));
        expect(after).toEqual({ idStoryScene: null });

        // The element stays the story's; only its link to the scene went.
        const links = await db
          .select({ id: tables.sceneElements.idSceneElement })
          .from(tables.sceneElements)
          .where(eq(tables.sceneElements.idElement, element.id));
        expect(links).toEqual([]);
        const elementsLeft = await db
          .select({ id: tables.elements.idElement })
          .from(tables.elements)
          .where(eq(tables.elements.idElement, element.id));
        expect(elementsLeft).toEqual([{ id: element.id }]);

        // The file stays the story's; only the scene's use of it went.
        const uses = await db
          .select({ id: tables.attachmentUses.idAttachmentUse })
          .from(tables.attachmentUses)
          .where(
            and(
              eq(tables.attachmentUses.kind, "STORY_SCENE"),
              eq(tables.attachmentUses.idExternal, scene.id),
            ),
          );
        expect(uses).toEqual([]);

        // Gone already.
        expect(await actions.sa_deleteStoryScene(scene.id)).toEqual({
          ok: false,
          error: "That scene is not one of your story's.",
        });
      } finally {
        await db
          .delete(tables.storySessions)
          .where(eq(tables.storySessions.idStorySession, session.id));
        await db.delete(tables.elements).where(eq(tables.elements.idElement, element.id));
        await db.delete(tables.attachments).where(eq(tables.attachments.idAttachment, picture.id));
      }
    });

    it("deletes nobody else's scene", async () => {
      const [theirs] = await db
        .insert(tables.storyScenes)
        .values({ idStory: theirStory, sceneTitle: TITLE, idCreatedByUser: otherUserId })
        .returning({ id: tables.storyScenes.idStoryScene });

      expect(await actions.sa_deleteStoryScene(theirs.id)).toEqual({
        ok: false,
        error: "That scene is not one of your story's.",
      });
      expect(await stillThere(theirs.id)).toEqual([{ id: theirs.id }]);
    });

    // What deleting leans on: a session's current scene goes blank, a
    // scene's element links go with it (its picture uses go by trigger, not
    // by key), so do its links to other scenes, from either end, and the
    // table chat's lines said in it stay, with no scene.
    // Nothing else points at story_scenes; a new key that does should say
    // here what it does.
    it("blanks a session's scene and the chat's, and cascades a scene's element and scene links", async () => {
      const keys = await db.execute<{ from_table: string; col: string; on_delete: string }>(sql`
        select c.conrelid::regclass::text as from_table, a.attname as col,
               c.confdeltype as on_delete
        from pg_constraint c
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
        where c.contype = 'f'
          and c.confrelid = 'story_scenes'::regclass
        order by 1, 2`);
      expect(keys.rows).toEqual([
        { from_table: "chats", col: "id_story_scene", on_delete: "n" },
        { from_table: "scene_elements", col: "id_story_scene", on_delete: "c" },
        { from_table: "story_scene_links", col: "id_story_scene_a", on_delete: "c" },
        { from_table: "story_scene_links", col: "id_story_scene_b", on_delete: "c" },
        { from_table: "story_sessions", col: "id_story_scene", on_delete: "n" },
      ]);
    });
  });

  it("tells the tables when a scene or an element is edited from the board", async () => {
    const [{ id: scene }] = await db
      .insert(tables.storyScenes)
      .values({ idStory: myStory, sceneTitle: "Fixture told scene", idCreatedByUser: testUser })
      .returning({ id: tables.storyScenes.idStoryScene });
    const [{ id: element }] = await db
      .insert(tables.elements)
      .values({
        idStory: myStory,
        kind: "THING",
        name: "Fixture told thing",
        idCreatedByUser: testUser,
      })
      .returning({ id: tables.elements.idElement });
    published.publishSceneChanged.mock.resetCalls();
    published.publishElementChanged.mock.resetCalls();
    try {
      // Each save redirects, which Next implements by throwing; the publish
      // has gone before it does.
      await redirectOf(
        actions.sa_updateStoryScene(scene, {
          title: "Fixture told scene, renamed",
          description: "",
          idStorySession: "",
        }),
      );
      expect(published.publishSceneChanged.mock.calls.map((call) => call.arguments)).toEqual([
        [myStory],
      ]);
      await redirectOf(
        actions.sa_updateElement(element, {
          kind: "THING",
          name: "Fixture told thing, renamed",
          initialName: "",
          title: "",
          description: "",
          notes: "",
          privateNotes: "",
          url: "",
          urlText: "",
        }),
      );
      expect(published.publishElementChanged.mock.calls.map((call) => call.arguments)).toEqual([
        [myStory, element],
      ]);
    } finally {
      await db.delete(tables.elements).where(eq(tables.elements.idElement, element));
      await db.delete(tables.storyScenes).where(eq(tables.storyScenes.idStoryScene, scene));
    }
  });
});
