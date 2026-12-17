// Integration test against the real database, skipped when DATABASE_URL is
// unset so `just test` stays green offline. The sound the storyteller's read
// of a scene (spaceFor, and linkedRow for one link) gives each pill: an Audio
// element's playback with its Play for players switch, whatever the players
// are told. Makes a story with a scene and its elements for a test user of
// its own, and takes them away again in `after`.
import { after, before, it } from "node:test";
import { expect } from "expect";
import { eq, inArray } from "drizzle-orm";

import { describeWithDb, type Db, type Tables } from "@/test/db-suite";
import type { SceneItem } from "@/lib/scene-elements";

const STORE = "https://abc.public.blob.vercel-storage.com";
const RAIN_URL = `${STORE}/uploads/u/space-fixture-rain.mp3`;
const BELL_URL = `${STORE}/uploads/u/space-fixture-bell.mp3`;

let scenes: typeof import("./scene-space");
let db: Db;
let tables: Tables;
let storyId = 0;
let sceneId = 0;
let files: number[] = [];
/** The rain's two links (stored playback, and none), the bell's, the silence's, the crate's. */
let rainKept = 0;
let rainNew = 0;
let bellLink = 0;
let silentLink = 0;
let crateLink = 0;

/** Played some way in, and kept from the players. */
const KEPT_BACK = {
  startedAt: "2026-12-14T10:00:00.000Z",
  position: 3,
  loop: true,
  volume: 60,
  forPlayers: false,
};

describeWithDb(
  "the sound on the storyteller's pills",
  { email: "db-scene-space@example.test" },
  (suite) => {
    before(async () => {
      ({ db, tables } = suite);
      scenes = await import("./scene-space");
      const user = suite.testUser;
      [{ id: storyId }] = await db
        .insert(tables.stories)
        .values({ title: "Storyteller's sound fixture story", idCreatedByUser: user })
        .returning({ id: tables.stories.idStory });
      [{ id: sceneId }] = await db
        .insert(tables.storyScenes)
        .values({ idStory: storyId, sceneTitle: "Fixture scene", idCreatedByUser: user })
        .returning({ id: tables.storyScenes.idStoryScene });
      // A background track and an effect with their files, an Audio element
      // with none yet, and a thing that was audio once and kept its file.
      const [{ id: rain }, { id: bell }, { id: silent }, { id: crate }] = await db
        .insert(tables.elements)
        .values(
          [
            { kind: "AUDIO", audioMode: "BACKGROUND" as const, name: "Fixture rain" },
            { kind: "AUDIO", audioMode: "EFFECT" as const, name: "Fixture bell" },
            { kind: "AUDIO", audioMode: "BACKGROUND" as const, name: "Fixture silence" },
            { kind: "THING", name: "Fixture crate" },
          ].map((values) => ({ idStory: storyId, idCreatedByUser: user, ...values })),
        )
        .returning({ id: tables.elements.idElement });
      files = (
        await db
          .insert(tables.attachments)
          .values(
            [RAIN_URL, BELL_URL].map((url) => ({
              idStory: storyId,
              status: "READY",
              url,
              isUploaded: true,
              contentType: "audio/mpeg",
              idCreatedByUser: user,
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
          idCreatedByUser: user,
        })),
      );
      [{ id: rainKept }, { id: rainNew }, { id: bellLink }, { id: silentLink }, { id: crateLink }] =
        await db
          .insert(tables.sceneElements)
          .values(
            [
              { idElement: rain, playbackInfo: KEPT_BACK },
              // Never played: playback_info is null.
              { idElement: rain, label: "Fixture rain 1" },
              { idElement: bell, playbackInfo: { ...KEPT_BACK, forPlayers: true } },
              { idElement: silent },
              { idElement: crate, playbackInfo: { ...KEPT_BACK, forPlayers: true } },
            ].map((values) => ({ idStoryScene: sceneId, idCreatedByUser: user, ...values })),
          )
          .returning({ id: tables.sceneElements.idSceneElement });
    });

    after(async () => {
      if (!db) return;
      if (files.length) {
        await db.delete(tables.attachments).where(inArray(tables.attachments.idAttachment, files));
      }
      // The story takes its scene, elements and links with it.
      if (storyId) await db.delete(tables.stories).where(eq(tables.stories.idStory, storyId));
    });

    async function pills(): Promise<Map<number, SceneItem>> {
      const { inPlay } = await scenes.spaceFor(storyId, sceneId);
      return new Map(inPlay.map((item) => [item.idSceneElement!, item]));
    }

    it("answers an intro scene with its kind", async () => {
      const { createScene } = await import("./scenes");
      const intro = await createScene({
        idStory: storyId,
        title: "Fixture intro scene",
        kind: "INTRO",
        userId: suite.testUser,
      });
      expect((await scenes.spaceFor(storyId, intro)).scene?.kind).toBe("INTRO");
      expect((await scenes.spaceFor(storyId, sceneId)).scene?.kind).toBe("STANDARD");
    });

    it("gives a track's saved playback and whether the players hear it, as stored", async () => {
      const kept = (await pills()).get(rainKept)!;
      expect(kept.audio).toEqual({
        url: RAIN_URL,
        mode: "BACKGROUND",
        startedAt: "2026-12-14T10:00:00.000Z",
        position: 3,
        loop: true,
        volume: 60,
        forPlayers: false,
      });
      // One link read back after a write is the same as the whole scene's read.
      const row = await scenes.linkedRow(storyId, sceneId, rainKept);
      expect(scenes.linkedItem(row!).audio).toEqual(kept.audio);
    });

    it("reads a link never played as the defaults", async () => {
      expect((await pills()).get(rainNew)!.audio).toEqual({
        url: RAIN_URL,
        mode: "BACKGROUND",
        startedAt: null,
        position: 0,
        loop: false,
        volume: 100,
        forPlayers: true,
      });
    });

    it("gives an effect as not playing, with its settings", async () => {
      expect((await pills()).get(bellLink)!.audio).toEqual({
        url: BELL_URL,
        mode: "EFFECT",
        startedAt: null,
        position: 0,
        loop: true,
        volume: 60,
        forPlayers: true,
      });
    });

    it("gives an Audio element with no file none, and any other kind no sound at all", async () => {
      const read = await pills();
      expect(read.get(silentLink)!.audio).toBeNull();
      expect(read.get(crateLink)).not.toHaveProperty("audio");
    });
  },
);
