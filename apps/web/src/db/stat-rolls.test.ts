// Integration test against the real database, skipped when DATABASE_URL is
// unset. Whose roll a holder's die makes (holderRollAs): an element's own
// name, or the words a scene element's pill shows, kept off the chat once the
// link is invisible; and nothing for a holder that is not in the story named.
// A story of mine with an element and a scene linking it, and another
// storyteller's story with an element, all removed in `after`.
import { after, before, it } from "node:test";
import { expect } from "expect";
import { eq, inArray } from "drizzle-orm";
import { SCENE_ELEMENT_HIDDEN } from "@/lib/scene-elements";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";

const OWNER_EMAIL = "stat-rolls-db@example.test";
const OTHER_EMAIL = "stat-rolls-db-other@example.test";

let db: Db;
let tables: Tables;
let rolls: typeof import("./stat-rolls");

let myStory = 0;
let theirStory = 0;
let myElement = 0;
let theirElement = 0;
let idScene = 0;
let idSceneElement = 0;

describeWithDb("holderRollAs", { email: OWNER_EMAIL }, (suite) => {
  before(async () => {
    ({ db, tables } = suite);
    const other = await suite.makeUser(OTHER_EMAIL);
    rolls = await import("./stat-rolls");

    const stories = await db
      .insert(tables.stories)
      .values([
        { title: "Fixture stat rolls — mine", idCreatedByUser: suite.testUser },
        { title: "Fixture stat rolls — theirs", idCreatedByUser: other },
      ])
      .returning({ idStory: tables.stories.idStory, owner: tables.stories.idCreatedByUser });
    myStory = stories.find((row) => row.owner === suite.testUser)!.idStory;
    theirStory = stories.find((row) => row.owner === other)!.idStory;

    const elements = await db
      .insert(tables.elements)
      .values([
        {
          idStory: myStory,
          kind: "PERSON",
          name: "Fixture Roll Words",
          idCreatedByUser: suite.testUser,
        },
        { idStory: theirStory, kind: "PERSON", name: "Fixture Theirs", idCreatedByUser: other },
      ])
      .returning({ idElement: tables.elements.idElement, idStory: tables.elements.idStory });
    myElement = elements.find((row) => row.idStory === myStory)!.idElement;
    theirElement = elements.find((row) => row.idStory === theirStory)!.idElement;

    const [scene] = await db
      .insert(tables.storyScenes)
      .values({
        idStory: myStory,
        sceneTitle: "Fixture stat rolls scene",
        idCreatedByUser: suite.testUser,
      })
      .returning({ idStoryScene: tables.storyScenes.idStoryScene });
    idScene = scene.idStoryScene;
    const [link] = await db
      .insert(tables.sceneElements)
      .values({
        idStoryScene: idScene,
        idElement: myElement,
        label: "Goblin 1",
        elementShowing: "label",
        idCreatedByUser: suite.testUser,
      })
      .returning({ idSceneElement: tables.sceneElements.idSceneElement });
    idSceneElement = link.idSceneElement;
  });

  after(async () => {
    if (!db) return;
    await db.delete(tables.elements).where(inArray(tables.elements.idStory, [myStory, theirStory]));
    await db.delete(tables.stories).where(inArray(tables.stories.idStory, [myStory, theirStory]));
  });

  it("rolls as an element by its name, in the open", async () => {
    expect(await rolls.holderRollAs({ idStory: myStory, idElement: myElement })).toEqual({
      title: "Fixture Roll Words",
      quiet: false,
    });
  });

  it("rolls as a link by what its pill shows, quietly once it is invisible", async () => {
    const holder = { idStory: myStory, idSceneElement };
    expect(await rolls.holderRollAs(holder)).toEqual({ title: "Goblin 1", quiet: false });
    await db
      .update(tables.sceneElements)
      .set({ status: SCENE_ELEMENT_HIDDEN })
      .where(eq(tables.sceneElements.idSceneElement, idSceneElement));
    expect(await rolls.holderRollAs(holder)).toEqual({ title: "Goblin 1", quiet: true });
  });

  it("is nothing for a holder that is not in the story named", async () => {
    expect(await rolls.holderRollAs({ idStory: myStory, idElement: theirElement })).toBeNull();
    expect(await rolls.holderRollAs({ idStory: theirStory, idElement: myElement })).toBeNull();
    expect(await rolls.holderRollAs({ idStory: theirStory, idSceneElement })).toBeNull();
  });

  it("is nothing for a link in the story's scene whose element belongs to another story", async () => {
    // The scene is mine, so the story guard on the scene passes; only
    // elements.idStory refuses.
    const [stray] = await db
      .insert(tables.sceneElements)
      .values({
        idStoryScene: idScene,
        idElement: theirElement,
        label: "Stray",
        elementShowing: "label",
        idCreatedByUser: suite.testUser,
      })
      .returning({ idSceneElement: tables.sceneElements.idSceneElement });
    try {
      expect(
        await rolls.holderRollAs({ idStory: myStory, idSceneElement: stray.idSceneElement }),
      ).toBeNull();
    } finally {
      await db
        .delete(tables.sceneElements)
        .where(eq(tables.sceneElements.idSceneElement, stray.idSceneElement));
    }
  });
});
