// Integration test against the real database, skipped when DATABASE_URL is
// unset so `just test` stays green offline. `before` makes a story with two
// scenes and two elements, one of them linked to each scene; each test opens
// the session it needs on one of the scenes. The helpers name a link by its
// own id, since an element may be in a scene more than once. The publish
// itself is mocked: what is checked is which events the helpers choose to
// send.
import { after, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { and, eq, inArray } from "drizzle-orm";

import type { StoryEvent } from "./events";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";

const TEST_USER_EMAIL = "lib-realtime-publish-scene@example.test";
let testUser = "";

const publishStoryEvent = mock.fn(async (_idStory: number, _event: StoryEvent) => {});

let helpers: typeof import("./publish-scene");

let db: Db;
let tables: Tables;

let story = 0;
let docks = 0;
let abbey = 0;
let zed = 0;
let lantern = 0;
/** Zed's link to the docks, and the lantern's to the abbey. */
let zedLink = 0;
let lanternLink = 0;
/** A background track in the docks, its file, and its link there. */
let rain = 0;
let rainFile = 0;
let rainLink = 0;
const RAIN_URL = "https://abc.public.blob.vercel-storage.com/uploads/u/publish-rain.mp3";
/** The rain's saved playback: under way, for the players. */
const PLAYING = {
  startedAt: "2026-12-14T10:00:00.000Z",
  position: 3,
  loop: true,
  volume: 60,
  forPlayers: true,
};
/** The rain as every table is told it while PLAYING. */
const RAIN_AUDIO = {
  url: RAIN_URL,
  mode: "BACKGROUND",
  startedAt: "2026-12-14T10:00:00.000Z",
  position: 3,
  loop: true,
  volume: 60,
};
/** Every key a scene_audio.changed may have, and an audio's: nothing of the element. */
const AUDIO_EVENT_KEYS = ["at", "audio", "idSceneElement", "idStory", "idStoryScene", "type", "v"];
const AUDIO_KEYS = ["loop", "mode", "position", "startedAt", "url", "volume"];

/**
 * The stopped audio.state pulse a link's sound going for good sends: the
 * keys every audio.state carries, naming no file, so a players' table stops
 * whatever effect it held for the link and is told nothing of the element.
 */
const stopPulse = (idStoryScene: number, idElement: number, idSceneElement: number) => ({
  v: 1,
  at: expect.any(String),
  idStory: story,
  type: "scene_element.custom",
  idStoryScene,
  idElement,
  idSceneElement,
  custom: {
    action: "audio.state",
    audio: { url: "", mode: "EFFECT", startedAt: null, position: 0, loop: false, volume: 100 },
  },
});

// Recorded in the order published, so a test sees which went first.
const sent = () => publishStoryEvent.mock.calls.map((call) => call.arguments[1]);
/** The links the upserts sent carried, in order. */
const upsertedLinks = () =>
  sent().flatMap((event) => (event.type === "scene_element.upserted" ? [event.sceneElement] : []));

describeWithDb("publish-scene", { email: TEST_USER_EMAIL }, (suite) => {
  before(async () => {
    mock.module("./publish", { namedExports: { publishStoryEvent, publishLater: () => {} } });
    ({ db, tables } = suite);
    testUser = suite.testUser;
    helpers = await import("./publish-scene");

    [{ id: story }] = await db
      .insert(tables.stories)
      .values({ title: "Publish scene fixture", idCreatedByUser: testUser })
      .returning({ id: tables.stories.idStory });

    [{ id: docks }, { id: abbey }] = await db
      .insert(tables.storyScenes)
      .values([
        { idStory: story, sceneTitle: "Fixture docks", idCreatedByUser: testUser },
        { idStory: story, sceneTitle: "Fixture abbey", idCreatedByUser: testUser },
      ])
      .returning({ id: tables.storyScenes.idStoryScene });

    [{ id: zed }, { id: lantern }] = await db
      .insert(tables.elements)
      .values([
        {
          idStory: story,
          kind: "PERSON",
          name: "Fixture Zed",
          notes: "The villain",
          idCreatedByUser: testUser,
        },
        { idStory: story, kind: "THING", name: "Fixture Lantern", idCreatedByUser: testUser },
      ])
      .returning({ id: tables.elements.idElement });

    const links = await db
      .insert(tables.sceneElements)
      .values([
        { idStoryScene: docks, idElement: zed, tags: ["scene"], idCreatedByUser: testUser },
        { idStoryScene: abbey, idElement: lantern, idCreatedByUser: testUser },
      ])
      .returning({
        id: tables.sceneElements.idSceneElement,
        idElement: tables.sceneElements.idElement,
      });
    zedLink = links.find((link) => link.idElement === zed)!.id;
    lanternLink = links.find((link) => link.idElement === lantern)!.id;

    [{ id: rain }] = await db
      .insert(tables.elements)
      .values({
        idStory: story,
        kind: "AUDIO",
        audioMode: "BACKGROUND",
        name: "Fixture rain",
        idCreatedByUser: testUser,
      })
      .returning({ id: tables.elements.idElement });
    [{ id: rainFile }] = await db
      .insert(tables.attachments)
      .values({
        idStory: story,
        status: "READY",
        url: RAIN_URL,
        isUploaded: true,
        fileName: "publish-rain.mp3",
        contentType: "audio/mpeg",
        idCreatedByUser: testUser,
      })
      .returning({ id: tables.attachments.idAttachment });
    await db.insert(tables.attachmentUses).values({
      idAttachment: rainFile,
      kind: "ELEMENT",
      idExternal: rain,
      tags: ["audio"],
      idCreatedByUser: testUser,
    });
    [{ id: rainLink }] = await db
      .insert(tables.sceneElements)
      .values({ idStoryScene: docks, idElement: rain, idCreatedByUser: testUser })
      .returning({ id: tables.sceneElements.idSceneElement });
  });

  beforeEach(async () => {
    publishStoryEvent.mock.resetCalls();
    await db.delete(tables.storySessions).where(eq(tables.storySessions.idStory, story));
    await db
      .update(tables.sceneElements)
      .set({ status: "READY" })
      .where(inArray(tables.sceneElements.idStoryScene, [docks, abbey]));
    await db
      .update(tables.sceneElements)
      .set({ playbackInfo: PLAYING })
      .where(eq(tables.sceneElements.idSceneElement, rainLink));
  });

  after(async () => {
    if (!db) return;
    if (rainFile) {
      await db.delete(tables.attachments).where(eq(tables.attachments.idAttachment, rainFile));
    }
    if (story) await db.delete(tables.stories).where(eq(tables.stories.idStory, story));
  });

  async function hide(idSceneElement: number) {
    await db
      .update(tables.sceneElements)
      .set({ status: "INVISIBLE" })
      .where(eq(tables.sceneElements.idSceneElement, idSceneElement));
  }

  async function playback(info: Record<string, unknown>) {
    await db
      .update(tables.sceneElements)
      .set({ playbackInfo: info })
      .where(eq(tables.sceneElements.idSceneElement, rainLink));
  }

  async function play(idStoryScene: number | null, status = "OPEN") {
    const [session] = await db
      .insert(tables.storySessions)
      .values({ idStory: story, status, idStoryScene, idCreatedByUser: testUser })
      .returning({ id: tables.storySessions.idStorySession });
    await db
      .update(tables.stories)
      .set({ idStorySession: session.id })
      .where(eq(tables.stories.idStory, story));
    return session.id;
  }

  describe("publishSceneElement", () => {
    it("sends the element and its link whole, the players' notes included", async () => {
      await play(docks);
      await helpers.publishSceneElement(story, docks, zedLink);

      const [event] = sent();
      expect(event).toMatchObject({
        v: 1,
        idStory: story,
        type: "scene_element.upserted",
        element: { idElement: zed, name: "Fixture Zed", notes: "The villain" },
        sceneElement: { idStoryScene: docks, idElement: zed, tags: ["scene"], status: "READY" },
      });
      expect(publishStoryEvent.mock.calls[0].arguments[0]).toBe(story);
    });

    it("sends whether the picture is covered in fog, and never that it has fog active", async () => {
      await play(docks);
      const [{ id: idAttachment }] = await db
        .insert(tables.attachments)
        .values({
          idStory: story,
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
          idExternal: zed,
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
        await helpers.publishSceneElement(story, docks, zedLink);
        const [event] = sent();
        if (event.type !== "scene_element.upserted") throw new Error("not an element event");
        expect(event.element.imageFogCovered).toBe(true);
        expect(event.element).not.toHaveProperty("imageFogActive");
      } finally {
        await db
          .delete(tables.attachments)
          .where(eq(tables.attachments.idAttachment, idAttachment));
      }
    });

    it("sends how full the link's health indicator is, and none of its stats", async () => {
      await play(docks);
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
          systemName: "Fixture publish health",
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
        .where(eq(tables.stories.idStory, story));
      await db
        .update(tables.sceneElements)
        .set({
          statBlocks: { [system.idSystem]: { life: { hp: { value: 3, min: 0, max: 6 } } } },
        })
        .where(eq(tables.sceneElements.idSceneElement, zedLink));
      try {
        await helpers.publishSceneElement(story, docks, zedLink);
        const [event] = sent();
        expect(event).toMatchObject({ sceneElement: { idSceneElement: zedLink, health: 50 } });
        expect(JSON.stringify(event)).not.toMatch(/"max"/);
      } finally {
        await db
          .update(tables.sceneElements)
          .set({ statBlocks: {} })
          .where(eq(tables.sceneElements.idSceneElement, zedLink));
        await db
          .update(tables.stories)
          .set({ idSystem: null })
          .where(eq(tables.stories.idStory, story));
        await db.delete(tables.systems).where(eq(tables.systems.idSystem, system.idSystem));
      }
    });

    it("keeps the description back while the link does not show its info", async () => {
      await play(docks);
      await db
        .update(tables.elements)
        .set({ description: "Keeps the docks." })
        .where(eq(tables.elements.idElement, zed));
      await db
        .update(tables.sceneElements)
        .set({ showInfo: false })
        .where(eq(tables.sceneElements.idElement, zed));

      await helpers.publishSceneElement(story, docks, zedLink);
      expect(sent()[0]).toMatchObject({
        element: { description: null },
        sceneElement: { showInfo: false },
      });

      await db
        .update(tables.sceneElements)
        .set({ showInfo: true })
        .where(eq(tables.sceneElements.idElement, zed));
      await helpers.publishSceneElement(story, docks, zedLink);
      expect(sent()[1]).toMatchObject({
        element: { description: "Keeps the docks." },
        sceneElement: { showInfo: true },
      });
    });

    it("sends only ids for a hidden link", async () => {
      await play(docks);
      await hide(zedLink);

      await helpers.publishSceneElement(story, docks, zedLink);

      expect(sent()).toEqual([
        expect.objectContaining({
          type: "scene_element.removed",
          idStoryScene: docks,
          idElement: zed,
          idSceneElement: zedLink,
        }),
      ]);
    });

    // The topic carries no more for an element that is not audio than it did
    // before there was audio: one message per change, none of them of sound.
    it("says nothing of sound for a link of any other kind, shown, hidden or removed", async () => {
      await play(docks);
      await helpers.publishSceneElement(story, docks, zedLink);
      await hide(zedLink);
      await helpers.publishSceneElement(story, docks, zedLink);
      await helpers.publishSceneElementRemoved(story, docks, zed, zedLink);

      expect(sent().map((event) => event.type)).toEqual([
        "scene_element.upserted",
        "scene_element.removed",
        "scene_element.removed",
      ]);
      expect(upsertedLinks()[0]).not.toHaveProperty("audio");
    });

    // Hiding a playing track must not stop it, nor name it: its sound goes
    // to its own message, carrying the link's ids and nothing of the element,
    // before the link's removal, so the players' table never holds a moment
    // with the link named nowhere.
    it("moves a hidden background track's sound to its own message before the link goes", async () => {
      await play(docks);
      await hide(rainLink);

      await helpers.publishSceneElement(story, docks, rainLink);

      const [changed, removed] = sent();
      expect(sent()).toHaveLength(2);
      expect(changed).toEqual({
        v: 1,
        at: expect.any(String),
        idStory: story,
        type: "scene_audio.changed",
        idStoryScene: docks,
        idSceneElement: rainLink,
        audio: RAIN_AUDIO,
      });
      expect(Object.keys(changed).sort()).toEqual(AUDIO_EVENT_KEYS);
      if (changed.type !== "scene_audio.changed") throw new Error("not an audio event");
      expect(Object.keys(changed.audio!).sort()).toEqual(AUDIO_KEYS);
      expect(JSON.stringify(changed)).not.toContain("Fixture rain");
      expect(removed).toMatchObject({
        type: "scene_element.removed",
        idElement: rain,
        idSceneElement: rainLink,
      });
    });

    // A hidden effect plays on at the players' table from the pulse it holds:
    // hiding sends no stop, only the link's going (and an effect has no
    // saved sound to move).
    it("sends no stop as an effect's link is hidden", async () => {
      await play(docks);
      await hide(rainLink);
      await db
        .update(tables.elements)
        .set({ audioMode: "EFFECT" })
        .where(eq(tables.elements.idElement, rain));
      try {
        await helpers.publishSceneElement(story, docks, rainLink);
        expect(
          sent().map((event) => [event.type, "audio" in event ? event.audio : undefined]),
        ).toEqual([
          ["scene_audio.changed", null],
          ["scene_element.removed", undefined],
        ]);
      } finally {
        await db
          .update(tables.elements)
          .set({ audioMode: "BACKGROUND" })
          .where(eq(tables.elements.idElement, rain));
      }
    });

    it("says a hidden track plays nothing for the players while it is paused or not for them", async () => {
      await play(docks);
      await hide(rainLink);

      await playback({ ...PLAYING, startedAt: null });
      await helpers.publishSceneElement(story, docks, rainLink);
      await playback({ ...PLAYING, forPlayers: false });
      await helpers.publishSceneElement(story, docks, rainLink);

      expect(
        sent().map((event) => [event.type, "audio" in event ? event.audio : undefined]),
      ).toEqual([
        ["scene_audio.changed", null],
        ["scene_element.removed", undefined],
        ["scene_audio.changed", null],
        ["scene_element.removed", undefined],
      ]);
    });

    it("sends a shown track's sound on its link, then says the hidden list no longer has it", async () => {
      await play(docks);

      await helpers.publishSceneElement(story, docks, rainLink);
      expect(sent()).toEqual([
        expect.objectContaining({
          type: "scene_element.upserted",
          sceneElement: expect.objectContaining({ idSceneElement: rainLink, audio: RAIN_AUDIO }),
        }),
        expect.objectContaining({
          type: "scene_audio.changed",
          idSceneElement: rainLink,
          audio: null,
        }),
      ]);
      const [upserted] = upsertedLinks();
      expect(Object.keys(upserted.audio!).sort()).toEqual(AUDIO_KEYS);

      // Not for the players: the link goes with no sound at all.
      publishStoryEvent.mock.resetCalls();
      await playback({ ...PLAYING, forPlayers: false });
      await helpers.publishSceneElement(story, docks, rainLink);
      expect(upsertedLinks()).toHaveLength(1);
      expect(upsertedLinks()[0]).not.toHaveProperty("audio");
      expect(JSON.stringify(sent())).not.toContain("forPlayers");
    });

    it("says nothing for a link that is gone, or not the scene's", async () => {
      await play(docks);
      await helpers.publishSceneElement(story, docks, 999);
      await helpers.publishSceneElement(story, docks, lanternLink);
      expect(sent()).toEqual([]);
    });

    it("says nothing about a scene the session is not on, or with no session", async () => {
      await helpers.publishSceneElement(story, docks, zedLink);
      await play(abbey);
      await helpers.publishSceneElement(story, docks, zedLink);
      expect(sent()).toEqual([]);
    });

    it("says nothing while the session is paused", async () => {
      await play(docks, "SUSPENDED");
      await helpers.publishSceneElement(story, docks, zedLink);
      expect(sent()).toEqual([]);
    });
  });

  describe("publishElementChanged", () => {
    it("sends the element through its link to the current scene", async () => {
      await play(docks);
      await helpers.publishElementChanged(story, zed);
      expect(sent()).toEqual([expect.objectContaining({ type: "scene_element.upserted" })]);
    });

    it("sends the element once per link when it is in the scene twice, and nothing when it is not", async () => {
      await play(docks);
      const [copy] = await db
        .insert(tables.sceneElements)
        .values({
          idStoryScene: docks,
          idElement: zed,
          label: "Fixture Zed 1",
          idCreatedByUser: testUser,
        })
        .returning({ id: tables.sceneElements.idSceneElement });
      try {
        await helpers.publishElementChanged(story, zed);
        expect(
          sent().map((event) => event.type === "scene_element.upserted" && event.sceneElement),
        ).toEqual([
          expect.objectContaining({ idSceneElement: zedLink, label: null }),
          expect.objectContaining({ idSceneElement: copy.id, label: "Fixture Zed 1" }),
        ]);
        publishStoryEvent.mock.resetCalls();
        await helpers.publishElementChanged(story, lantern);
        expect(sent()).toEqual([]);
      } finally {
        await db
          .delete(tables.sceneElements)
          .where(eq(tables.sceneElements.idSceneElement, copy.id));
      }
    });

    it("says nothing with no scene at the table", async () => {
      await play(null);
      await helpers.publishElementChanged(story, zed);
      expect(sent()).toEqual([]);
    });
  });

  describe("publishPictureChanged", () => {
    it("sends every link of the current scene whose pill may show the picture", async () => {
      await play(docks);
      const [{ id: map }, { id: other }] = await db
        .insert(tables.attachments)
        .values([
          { idStory: story, status: "READY", url: "https://x.test/map.png" },
          { idStory: story, status: "READY", url: "https://x.test/other.png" },
        ])
        .returning({ id: tables.attachments.idAttachment });
      const [{ id: second }] = await db
        .insert(tables.sceneElements)
        .values({ idStoryScene: docks, idElement: lantern, idCreatedByUser: testUser })
        .returning({ id: tables.sceneElements.idSceneElement });
      try {
        // Zed's own picture is the map; the lantern's link here shows it as its own.
        await db.insert(tables.attachmentUses).values([
          { idAttachment: map, kind: "ELEMENT", idExternal: zed, tags: ["cover"] },
          { idAttachment: map, kind: "SCENE_ELEMENT", idExternal: second, tags: ["cover"] },
          { idAttachment: other, kind: "ELEMENT", idExternal: lantern, tags: ["cover"] },
        ]);
        await helpers.publishPictureChanged(story, map);
        expect(
          sent().map((event) => event.type === "scene_element.upserted" && event.sceneElement),
        ).toEqual([
          expect.objectContaining({ idSceneElement: zedLink }),
          expect.objectContaining({ idSceneElement: second }),
        ]);

        // A picture only among an element's others is shown by no pill.
        publishStoryEvent.mock.resetCalls();
        await db.insert(tables.attachmentUses).values({
          idAttachment: other,
          kind: "ELEMENT",
          idExternal: zed,
        });
        await db
          .delete(tables.attachmentUses)
          .where(
            and(
              eq(tables.attachmentUses.idAttachment, other),
              eq(tables.attachmentUses.idExternal, lantern),
            ),
          );
        await helpers.publishPictureChanged(story, other);
        expect(sent()).toEqual([]);
      } finally {
        await db
          .delete(tables.sceneElements)
          .where(eq(tables.sceneElements.idSceneElement, second));
        await db
          .delete(tables.attachments)
          .where(inArray(tables.attachments.idAttachment, [map, other]));
      }
    });

    it("says nothing with no scene at the table", async () => {
      await play(null);
      await helpers.publishPictureChanged(story, 1);
      expect(sent()).toEqual([]);
    });
  });

  describe("publishSceneChanged", () => {
    it("names the scene the table is on, or none", async () => {
      await helpers.publishSceneChanged(story);
      await play(abbey);
      await helpers.publishSceneChanged(story);
      expect(sent()).toEqual([
        expect.objectContaining({ type: "scene.changed", idStoryScene: null }),
        expect.objectContaining({ type: "scene.changed", idStoryScene: abbey }),
      ]);
    });
  });

  describe("publishSceneElementRemoved", () => {
    it("sends the ids given, for the current scene only", async () => {
      await helpers.publishSceneElementRemoved(story, docks, zed, 99);
      await play(docks);
      await helpers.publishSceneElementRemoved(story, docks, zed, 99);
      expect(sent()).toEqual([
        expect.objectContaining({
          type: "scene_element.removed",
          idStoryScene: docks,
          idElement: zed,
          idSceneElement: 99,
        }),
      ]);
    });

    // A hidden track that is taken out of the scene must stop at the players'
    // table, which plays it from its hidden audio, not from the link; and an
    // effect it holds by pulse for a link it cannot see stops on a stopped
    // pulse, which is all that would otherwise end a looping one.
    it("says an Audio element's link plays nothing once it is gone, and stops an effect it held", async () => {
      await play(docks);
      await helpers.publishSceneElementRemoved(story, docks, rain, rainLink);
      expect(sent()).toEqual([
        expect.objectContaining({
          type: "scene_element.removed",
          idElement: rain,
          idSceneElement: rainLink,
        }),
        {
          v: 1,
          at: expect.any(String),
          idStory: story,
          type: "scene_audio.changed",
          idStoryScene: docks,
          idSceneElement: rainLink,
          audio: null,
        },
        stopPulse(docks, rain, rainLink),
      ]);
      expect(JSON.stringify(sent())).not.toContain(RAIN_URL);
      expect(JSON.stringify(sent())).not.toContain("Fixture rain");
    });

    it("says the link plays nothing when its element went with it, and its kind with it", async () => {
      await play(docks);
      const [{ id: gone }] = await db
        .insert(tables.elements)
        .values({ idStory: story, kind: "THING", name: "Fixture gone", idCreatedByUser: testUser })
        .returning({ id: tables.elements.idElement });
      await db.delete(tables.elements).where(eq(tables.elements.idElement, gone));

      await helpers.publishSceneElementRemoved(story, docks, gone, 98);
      expect(sent().map((event) => event.type)).toEqual([
        "scene_element.removed",
        "scene_audio.changed",
        "scene_element.custom",
      ]);
      expect(sent()[1]).toMatchObject({ idSceneElement: 98, audio: null });
      expect(sent()[2]).toEqual(stopPulse(docks, gone, 98));
    });
  });

  describe("publishSceneSilenced", () => {
    // A scene completed while it plays: what was paused goes as it now
    // stands, and each effect the players may hold by pulse is stopped,
    // since a same-scene scene.changed keeps what they heard.
    it("sends each link the completion paused, and stops each effect that plays for the players", async () => {
      await play(docks);
      await playback({ ...PLAYING, startedAt: null });
      const [{ id: bell }] = await db
        .insert(tables.elements)
        .values({
          idStory: story,
          kind: "AUDIO",
          audioMode: "EFFECT",
          name: "Fixture bell",
          idCreatedByUser: testUser,
        })
        .returning({ id: tables.elements.idElement });
      const [{ id: ringing }, { id: kept }] = await db
        .insert(tables.sceneElements)
        .values([
          { idStoryScene: docks, idElement: bell, idCreatedByUser: testUser },
          {
            idStoryScene: docks,
            idElement: bell,
            playbackInfo: { ...PLAYING, startedAt: null, forPlayers: false },
            idCreatedByUser: testUser,
          },
        ])
        .returning({ id: tables.sceneElements.idSceneElement });
      try {
        await helpers.publishSceneSilenced(story, docks, [rainLink]);
        expect(sent()).toEqual([
          expect.objectContaining({
            type: "scene_element.upserted",
            sceneElement: expect.objectContaining({
              idSceneElement: rainLink,
              audio: { ...RAIN_AUDIO, startedAt: null },
            }),
          }),
          expect.objectContaining({ type: "scene_audio.changed", idSceneElement: rainLink }),
          stopPulse(docks, bell, ringing),
        ]);
        // Not one kept back from the players, and nothing of the element.
        expect(
          sent().some((event) => "idSceneElement" in event && event.idSceneElement === kept),
        ).toBe(false);
        expect(JSON.stringify(sent())).not.toContain("Fixture bell");

        // Another scene than the table's: nothing to tell.
        publishStoryEvent.mock.resetCalls();
        await helpers.publishSceneSilenced(story, abbey, [lanternLink]);
        expect(sent()).toEqual([]);
      } finally {
        await db.delete(tables.elements).where(eq(tables.elements.idElement, bell));
      }
    });
  });

  describe("publishElementAudioGone", () => {
    // An element changed from Audio sends its links as any other kind's,
    // saying nothing of sound, so a hidden track would play on without this,
    // and so would an effect the players hold by pulse for a link they
    // cannot see.
    it("says each of the element's links in the current scene plays nothing, and stops its effect", async () => {
      await play(docks);
      const [copy] = await db
        .insert(tables.sceneElements)
        .values({ idStoryScene: docks, idElement: rain, idCreatedByUser: testUser })
        .returning({ id: tables.sceneElements.idSceneElement });
      try {
        await helpers.publishElementAudioGone(story, rain);
        const nothing = (idSceneElement: number) => ({
          v: 1,
          at: expect.any(String),
          idStory: story,
          type: "scene_audio.changed",
          idStoryScene: docks,
          idSceneElement,
          audio: null,
        });
        expect(sent()).toEqual([
          nothing(rainLink),
          stopPulse(docks, rain, rainLink),
          nothing(copy.id),
          stopPulse(docks, rain, copy.id),
        ]);
        expect(JSON.stringify(sent())).not.toContain(RAIN_URL);
      } finally {
        await db
          .delete(tables.sceneElements)
          .where(eq(tables.sceneElements.idSceneElement, copy.id));
      }
    });

    it("says nothing for an element not in the scene, or with no scene at the table", async () => {
      await helpers.publishElementAudioGone(story, rain);
      await play(abbey);
      await helpers.publishElementAudioGone(story, rain);
      expect(sent()).toEqual([]);
    });
  });

  describe("publishSceneElementPulse", () => {
    it("sends the pulse as given, naming the link's element, for the current scene's links only", async () => {
      await helpers.publishSceneElementPulse(story, docks, zedLink, { action: "preview.open" });
      await play(docks);
      await helpers.publishSceneElementPulse(story, docks, zedLink, { action: "preview.open" });
      // Whatever the pulse carries goes as it is; the helper does not look at
      // it, only at whether the link is the scene's.
      await helpers.publishSceneElementPulse(story, docks, zedLink, {
        action: "dice.roll",
        sides: 20,
      });
      await helpers.publishSceneElementPulse(story, docks, 999, { action: "preview.open" });
      expect(sent()).toEqual([
        expect.objectContaining({
          type: "scene_element.custom",
          idStoryScene: docks,
          idElement: zed,
          idSceneElement: zedLink,
          custom: { action: "preview.open" },
        }),
        expect.objectContaining({
          type: "scene_element.custom",
          idSceneElement: zedLink,
          custom: { action: "dice.roll", sides: 20 },
        }),
      ]);
    });
  });

  describe("publishResourcesChanged", () => {
    it("says the story's resources changed, and nothing more", async () => {
      await helpers.publishResourcesChanged(story);
      expect(sent()).toEqual([
        expect.objectContaining({ type: "resources.changed", idStory: story }),
      ]);
    });
  });

  describe("publishSessionUpdated", () => {
    it("sends the session's new title", async () => {
      await helpers.publishSessionUpdated(story, 4, "Kildealg");
      expect(sent()).toEqual([
        expect.objectContaining({ type: "session.updated", idStorySession: 4, title: "Kildealg" }),
      ]);
    });
  });
});
