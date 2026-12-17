// Integration test against the real database, skipped when DATABASE_URL is
// unset so `just test` stays green offline. Copying a scene's links into
// another scene of the story from inside a caller's transaction. Makes a
// story of its own for a test user of its own, and takes it away in `after`.
import { after, before, it } from "node:test";
import { expect } from "expect";
import { eq, inArray } from "drizzle-orm";

import { describeWithDb, type Db, type Tables } from "@/test/db-suite";

let db: Db;
let tables: Tables;
let user = "";
let storyId = 0;
let source = 0;
let target = 0;
let empty = 0;
const stacks = ["", "NPCs"];

describeWithDb(
  "copying a scene's links",
  { email: "db-copy-scene-links@example.test" },
  (suite) => {
    before(async () => {
      ({ db, tables } = suite);
      user = suite.testUser;
      [{ id: storyId }] = await db
        .insert(tables.stories)
        .values({ title: "Copy scene links fixture story", idCreatedByUser: user })
        .returning({ id: tables.stories.idStory });
      const scenes = await db
        .insert(tables.storyScenes)
        .values(
          ["Source", "Target", "Empty"].map((sceneTitle) => ({
            idStory: storyId,
            sceneTitle,
            tags: stacks,
            idCreatedByUser: user,
          })),
        )
        .returning({ id: tables.storyScenes.idStoryScene });
      [source, target, empty] = scenes.map((row) => row.id);
      const made = await db
        .insert(tables.elements)
        .values(
          ["Fixture Abbey", "Fixture Zed"].map((name) => ({
            idStory: storyId,
            kind: "PLACE",
            name,
            idCreatedByUser: user,
          })),
        )
        .returning({ id: tables.elements.idElement });
      await db.insert(tables.sceneElements).values(
        made.map((row, index) => ({
          idStoryScene: source,
          idElement: row.id,
          tags: [stacks[index]],
          idCreatedByUser: user,
        })),
      );
    });

    after(async () => {
      if (!db || !storyId) return;
      const scenes = await db
        .select({ id: tables.storyScenes.idStoryScene })
        .from(tables.storyScenes)
        .where(eq(tables.storyScenes.idStory, storyId));
      const ids = scenes.map((row) => row.id);
      if (ids.length > 0) {
        await db
          .delete(tables.sceneElements)
          .where(inArray(tables.sceneElements.idStoryScene, ids));
      }
      await db.delete(tables.elements).where(eq(tables.elements.idStory, storyId));
      await db.delete(tables.storyScenes).where(eq(tables.storyScenes.idStory, storyId));
      await db.delete(tables.stories).where(eq(tables.stories.idStory, storyId));
    });

    const linksOf = (idStoryScene: number) =>
      db
        .select({ id: tables.sceneElements.idSceneElement, tags: tables.sceneElements.tags })
        .from(tables.sceneElements)
        .where(eq(tables.sceneElements.idStoryScene, idStoryScene))
        .orderBy(tables.sceneElements.idSceneElement);

    it("copies every link of a scene into the stack of the same name", async () => {
      const { copySceneLinks } = await import("./copy-scene-links");
      const made = await db.transaction((tx) =>
        copySceneLinks(tx, {
          idStory: storyId,
          idTargetScene: target,
          idSourceScene: source,
          idSceneElements: null,
          userId: user,
        }),
      );
      expect(made).toHaveLength(2);
      const copies = await linksOf(target);
      expect(copies.map((row) => row.id)).toEqual(made);
      expect(copies.map((row) => row.tags)).toEqual((await linksOf(source)).map((row) => row.tags));
    });

    it("copies nothing from a scene with no links", async () => {
      const { copySceneLinks } = await import("./copy-scene-links");
      const made = await db.transaction((tx) =>
        copySceneLinks(tx, {
          idStory: storyId,
          idTargetScene: target,
          idSourceScene: empty,
          idSceneElements: null,
          userId: user,
        }),
      );
      expect(made).toEqual([]);
    });
  },
);
