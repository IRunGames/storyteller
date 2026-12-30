// Integration test against the real database, skipped when DATABASE_URL is
// unset so `just test` stays green offline. The links between a story's
// scenes: listing them from either end, the scenes still on offer, and
// making and removing one. The fixture is test/scene-fixtures.ts's: a story
// of the test user's with a scene, and a story belonging to someone else.
import { after, before, beforeEach, it } from "node:test";
import { expect } from "expect";
import { eq, inArray, or } from "drizzle-orm";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";
import {
  type SceneFixture,
  makeSceneFixture,
  mockPublishing,
  publishMocks,
} from "@/test/scene-fixtures";

const mocks = publishMocks();

let actions: typeof import("./actions");
let db: Db;
let tables: Tables;
let fx: SceneFixture;
let mine = 0;
let theirs = 0;
let scene = 0;
let theirScene = 0;

describeWithDb("scene link actions", { email: "scene-links@example.test" }, (suite) => {
  before(async () => {
    mockPublishing(mocks);
    ({ db, tables } = suite);
    actions = await import("./actions");
    fx = await makeSceneFixture(suite, "Scene links fixture");
    ({ mine, theirs, scene, theirScene } = fx);
  });

  // Each test starts with nothing linked to the fixture's scene.
  beforeEach(async () => {
    const { storySceneLinks } = tables;
    await db
      .delete(storySceneLinks)
      .where(
        or(eq(storySceneLinks.idStorySceneA, scene), eq(storySceneLinks.idStorySceneB, scene)),
      );
  });

  after(async () => {
    if (!db) return;
    await fx.remove();
  });

  const ids = (rows: { idStoryScene: number }[]) => rows.map((row) => row.idStoryScene);

  /** How many rows link any of these scenes. */
  async function rowsFor(...scenes: number[]) {
    const { storySceneLinks } = tables;
    const rows = await db
      .select({ id: storySceneLinks.idStorySceneLink })
      .from(storySceneLinks)
      .where(
        or(
          inArray(storySceneLinks.idStorySceneA, scenes),
          inArray(storySceneLinks.idStorySceneB, scenes),
        ),
      );
    return rows.length;
  }

  it("lists a link from both of its scenes", async () => {
    const other = await fx.sceneIn("PENDING", "Fixture linked scene");

    const result = await actions.sa_linkScenes(mine, scene, other);

    expect(result.ok && ids(result.linked)).toEqual([other]);
    expect(ids(await actions.sa_listLinkedScenes(mine, scene))).toEqual([other]);
    expect(ids(await actions.sa_listLinkedScenes(mine, other))).toEqual([scene]);
  });

  it("stores a pair once, whichever scene it is linked from", async () => {
    const other = await fx.sceneIn("PENDING");

    await actions.sa_linkScenes(mine, scene, other);
    const again = await actions.sa_linkScenes(mine, other, scene);

    expect(again.ok && ids(again.linked)).toEqual([scene]);
    expect(await rowsFor(other)).toBe(1);
  });

  it("offers the story's scenes that are not complete, not this one and not linked", async () => {
    const open = await fx.sceneIn("PENDING", "Fixture offered scene");
    const done = await fx.sceneIn("COMPLETE", "Fixture finished scene");
    const linked = await fx.sceneIn("ACTIVE", "Fixture already linked scene");
    await actions.sa_linkScenes(mine, scene, linked);

    const offered = ids(await actions.sa_searchLinkableScenes(mine, scene, "Fixture"));

    expect(offered).toContain(open);
    expect(offered).not.toContain(done);
    expect(offered).not.toContain(linked);
    expect(offered).not.toContain(scene);
    expect(offered).not.toContain(theirScene);
  });

  it("narrows the offer to what is typed", async () => {
    const wanted = await fx.sceneIn("PENDING", "Fixture lighthouse stairs");
    const unwanted = await fx.sceneIn("PENDING", "Fixture cellar door");

    const offered = ids(await actions.sa_searchLinkableScenes(mine, scene, "lighthouse"));

    expect(offered).toContain(wanted);
    expect(offered).not.toContain(unwanted);
  });

  it("refuses to link a complete scene", async () => {
    const done = await fx.sceneIn("COMPLETE");

    const result = await actions.sa_linkScenes(mine, scene, done);

    expect(result.ok).toBe(false);
    expect(await rowsFor(done)).toBe(0);
  });

  it("links from a complete scene to one that is not", async () => {
    const done = await fx.sceneIn("COMPLETE");

    const result = await actions.sa_linkScenes(mine, done, scene);

    expect(result.ok && ids(result.linked)).toEqual([scene]);
  });

  it("refuses to link a scene to itself", async () => {
    const result = await actions.sa_linkScenes(mine, scene, scene);

    expect(result.ok).toBe(false);
    expect(await rowsFor(scene)).toBe(0);
  });

  it("refuses a scene of someone else's story, either way round", async () => {
    expect((await actions.sa_linkScenes(mine, scene, theirScene)).ok).toBe(false);
    expect((await actions.sa_linkScenes(theirs, theirScene, scene)).ok).toBe(false);
    expect(await rowsFor(scene, theirScene)).toBe(0);
    expect(await actions.sa_listLinkedScenes(theirs, theirScene)).toEqual([]);
    expect(await actions.sa_searchLinkableScenes(theirs, theirScene, "")).toEqual([]);
  });

  it("removes a link from either scene and leaves the scenes", async () => {
    const other = await fx.sceneIn("PENDING");
    await actions.sa_linkScenes(mine, scene, other);

    const result = await actions.sa_unlinkScenes(mine, other, scene);

    expect(result).toEqual({ ok: true, linked: [] });
    expect(await actions.sa_listLinkedScenes(mine, scene)).toEqual([]);
    expect((await fx.sceneRow(other)).status).toBe("PENDING");
  });

  it("does not remove a link for a scene of someone else's story", async () => {
    const other = await fx.sceneIn("PENDING");
    await actions.sa_linkScenes(mine, scene, other);

    const result = await actions.sa_unlinkScenes(theirs, scene, other);

    expect(result.ok).toBe(false);
    expect(await rowsFor(other)).toBe(1);
  });

  it("drops a scene's links when the scene is deleted", async () => {
    const other = await fx.sceneIn("PENDING");
    await actions.sa_linkScenes(mine, scene, other);

    await db.delete(tables.storyScenes).where(eq(tables.storyScenes.idStoryScene, other));

    expect(await actions.sa_listLinkedScenes(mine, scene)).toEqual([]);
    expect(await rowsFor(other)).toBe(0);
  });
});
