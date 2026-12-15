// Integration test against the real database, skipped when DATABASE_URL is
// unset so `just test` stays green offline. An Audio element's sound at the
// table: the run screen's play, pause, seek, loop, volume and Play for
// players (sa_setSceneElementAudio) and what each tells the players' table,
// then the writes that stop a story's sound on their own: the session
// suspended or ended, the table moving to another scene, an element that
// stops being Audio; and what the run screen's library reads to audition an
// Audio element from its row. The fixture is test/scene-fixtures.ts's, with an audio
// file of the story's and three Audio elements of the test user's (a
// background track, an effect and one with no file yet), and a track of
// someone else's story playing in their scene, which nothing here may touch.
import { after, before, beforeEach, describe, it } from "node:test";
import { expect } from "expect";
import { and, eq, inArray } from "drizzle-orm";
import { readPlaybackInfo } from "@/lib/audio";
import {
  CHANGE_FAILED,
  NOT_AN_AUDIO_ELEMENT,
  NOT_A_PULSE,
  NOT_IN_THIS_SCENE,
  NOT_THIS_STORY,
  NOT_THIS_STORYS_AUDIO,
  NO_AUDIO_FILE,
  NO_SUCH_POSITION,
  NO_SUCH_VOLUME,
  SCENE_COMPLETE,
} from "@/lib/messages";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";
import {
  type SceneFixture,
  elementForm,
  makeSceneFixture,
  mockPublishing,
  publishMocks,
} from "@/test/scene-fixtures";

const mocks = publishMocks();
const { published } = mocks;

let actions: typeof import("./actions");
let elementActions: typeof import("@/components/elements/actions");
let prep: typeof import("@/components/prep/actions");
let run: typeof import("@/components/run/actions");
let sessions: typeof import("@/components/sessions/actions");
let status: typeof import("@/components/status/actions");
let db: Db;
let tables: Tables;
let fx: SceneFixture;
let testUser = "";
let mine = 0;
let theirs = 0;
let theirScene = 0;
let zed = 0;
let file = 0;
/** A background track, an effect, and an Audio element with no file yet. */
let tide = 0;
let gull = 0;
let hush = 0;
/** Someone else's track, playing in their scene. */
let theirLink = 0;
/** Audio files a test made for itself, removed with the fixture. */
const extraFiles: number[] = [];

const URL = "https://abc123.public.blob.vercel-storage.com/uploads/fixture/tide.mp3";

/** A track saved as playing for `seconds` now, from `position`. */
const playingFor = (seconds: number, position = 0) => ({
  startedAt: new Date(Date.now() - seconds * 1000).toISOString(),
  position,
  loop: false,
  volume: 100,
  forPlayers: true,
});

/** A startedAt the server stamped as the request was answered, not one left from before. */
const justNow = (startedAt: unknown) =>
  typeof startedAt === "string" && Date.now() - Date.parse(startedAt) < 5_000;

describeWithDb(
  "scene element audio actions",
  { email: "scene-element-audio-actions@example.test" },
  (suite) => {
    before(async () => {
      mockPublishing(mocks);
      ({ db, tables } = suite);
      testUser = suite.testUser;
      actions = await import("./actions");
      elementActions = await import("@/components/elements/actions");
      prep = await import("@/components/prep/actions");
      run = await import("@/components/run/actions");
      sessions = await import("@/components/sessions/actions");
      status = await import("@/components/status/actions");
      fx = await makeSceneFixture(suite, "Scene audio fixture");
      ({ mine, theirs, theirScene, zed } = fx);

      [{ id: file }] = await db
        .insert(tables.attachments)
        .values({
          idStory: mine,
          status: "READY",
          url: URL,
          isUploaded: true,
          fileName: "tide.mp3",
          contentType: "audio/mpeg",
          idCreatedByUser: testUser,
        })
        .returning({ id: tables.attachments.idAttachment });
      [{ id: tide }, { id: gull }, { id: hush }] = await db
        .insert(tables.elements)
        .values(
          (
            [
              ["Fixture tide", "BACKGROUND"],
              ["Fixture gull", "EFFECT"],
              ["Fixture hush", "BACKGROUND"],
            ] as const
          ).map(([name, audioMode]) => ({
            idStory: mine,
            kind: "AUDIO" as const,
            audioMode,
            name,
            idCreatedByUser: testUser,
          })),
        )
        .returning({ id: tables.elements.idElement });
      // The tide and the gull play the one file; the hush has none.
      await db.insert(tables.attachmentUses).values(
        [tide, gull].map((idExternal) => ({
          idAttachment: file,
          kind: "ELEMENT",
          idExternal,
          tags: ["audio"],
          idCreatedByUser: testUser,
        })),
      );

      const [theirTrack] = await db
        .insert(tables.elements)
        .values({
          idStory: theirs,
          kind: "AUDIO",
          audioMode: "BACKGROUND",
          name: "Fixture their rain",
          idCreatedByUser: fx.otherUser,
        })
        .returning({ id: tables.elements.idElement });
      [{ id: theirLink }] = await db
        .insert(tables.sceneElements)
        .values({
          idStoryScene: theirScene,
          idElement: theirTrack.id,
          playbackInfo: playingFor(5),
          idCreatedByUser: fx.otherUser,
        })
        .returning({ id: tables.sceneElements.idSceneElement });
    });

    beforeEach(async () => {
      await fx.clearSessions();
      for (const fn of Object.values(published)) fn.mock.resetCalls();
    });

    after(async () => {
      if (!db) return;
      await fx.remove();
      if (file)
        await db.delete(tables.attachments).where(eq(tables.attachments.idAttachment, file));
      if (extraFiles.length > 0) {
        await db
          .delete(tables.attachments)
          .where(inArray(tables.attachments.idAttachment, extraFiles));
      }
    });

    const sceneIn = (...args: Parameters<SceneFixture["sceneIn"]>) => fx.sceneIn(...args);
    const openSession = (...args: Parameters<SceneFixture["openSession"]>) =>
      fx.openSession(...args);
    const calls = (name: keyof typeof published) =>
      published[name].mock.calls.map((call) => call.arguments);
    /** Everything sent about a link or its sound, as opposed to the scene or session as a whole. */
    const playbackPublishes = () =>
      (
        [
          "publishSceneElement",
          "publishSceneElementPulse",
          "publishSceneElementRemoved",
          "publishElementAudioGone",
        ] as const
      ).flatMap((name) => calls(name).map((args) => [name, ...args]));

    /** Links an element to a scene straight in the database, with the playback and status given. */
    async function linkTo(
      idStoryScene: number,
      idElement: number,
      playbackInfo: Record<string, unknown> | null = null,
      linkStatus = "READY",
    ): Promise<number> {
      const [row] = await db
        .insert(tables.sceneElements)
        .values({
          idStoryScene,
          idElement,
          playbackInfo,
          status: linkStatus,
          idCreatedByUser: testUser,
        })
        .returning({ id: tables.sceneElements.idSceneElement });
      return row.id;
    }

    /** A link's playback_info as stored. */
    async function playbackOf(idSceneElement: number): Promise<Record<string, unknown> | null> {
      const [row] = await db
        .select({ info: tables.sceneElements.playbackInfo })
        .from(tables.sceneElements)
        .where(eq(tables.sceneElements.idSceneElement, idSceneElement));
      return row.info as Record<string, unknown> | null;
    }

    /** Whether a link is stored as playing; its position, in whole seconds, when it is not. */
    async function standing(idSceneElement: number) {
      const info = readPlaybackInfo(await playbackOf(idSceneElement));
      return { playing: info.startedAt !== null, position: Math.floor(info.position) };
    }

    describe("sa_setSceneElementAudio", () => {
      const set = (idStoryScene: number, idSceneElement: number, change: unknown) =>
        actions.sa_setSceneElementAudio(
          mine,
          idStoryScene,
          idSceneElement,
          change as Parameters<typeof actions.sa_setSceneElementAudio>[3],
        );

      it("plays a background track from the position sent and pauses it there, sending the link each time", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene for a background track");
        const link = await linkTo(target, tide);

        const played = await set(target, link, { playing: true, position: 12 });
        expect(played).toEqual({
          ok: true,
          audio: {
            url: URL,
            mode: "BACKGROUND",
            startedAt: expect.any(String),
            position: 12,
            loop: false,
            volume: 100,
            forPlayers: true,
          },
        });
        expect(justNow(played.ok && played.audio.startedAt)).toBe(true);
        expect(await playbackOf(link)).toEqual({
          startedAt: played.ok && played.audio.startedAt,
          position: 12,
          loop: false,
          volume: 100,
          forPlayers: true,
        });

        const paused = await set(target, link, { playing: false, position: 12 });
        expect(paused.ok && paused.audio).toMatchObject({ startedAt: null, position: 12 });
        expect(await playbackOf(link)).toEqual({
          startedAt: null,
          position: 12,
          loop: false,
          volume: 100,
          forPlayers: true,
        });
        // Its state is saved and goes with its link, so no pulse is sent for it.
        expect(calls("publishSceneElement")).toEqual([
          [mine, target, link],
          [mine, target, link],
        ]);
        expect(calls("publishSceneElementPulse")).toEqual([]);
      });

      it("plays on from the saved position, and pauses where the track stood when no position is sent", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene for a track played on");
        const link = await linkTo(target, tide, { ...playingFor(0), startedAt: null, position: 7 });

        const played = await set(target, link, { playing: true });
        expect(played.ok && played.audio).toMatchObject({ position: 7 });
        expect(justNow((await playbackOf(link))?.startedAt)).toBe(true);

        // Ten seconds in, it is paused seventeen seconds into the track.
        await db
          .update(tables.sceneElements)
          .set({ playbackInfo: playingFor(10, 7) })
          .where(eq(tables.sceneElements.idSceneElement, link));
        await set(target, link, { playing: false });
        expect(await standing(link)).toEqual({ playing: false, position: 17 });
      });

      it("seeks a playing track and keeps it playing, and a paused one and keeps it paused", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene for seeking");
        const link = await linkTo(target, tide, playingFor(10, 4));

        await set(target, link, { position: 30 });
        const playing = await playbackOf(link);
        expect(playing).toMatchObject({ position: 30 });
        expect(justNow(playing?.startedAt)).toBe(true);

        await set(target, link, { playing: false, position: 31 });
        await set(target, link, { position: 5 });
        expect(await playbackOf(link)).toMatchObject({ startedAt: null, position: 5 });
      });

      it("writes loop, volume and Play for players over one another, and keeps playing for the storyteller with it off", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene for settings");
        const link = await linkTo(target, tide, playingFor(0, 3));
        const before = await playbackOf(link);

        // Two quick changes at once each keep what the other wrote.
        await Promise.all([set(target, link, { loop: true }), set(target, link, { volume: 40 })]);
        const off = await set(target, link, { forPlayers: false });
        // Off for the players, the track plays on at the storyteller's table:
        // the players stop because their read of the link leaves it out.
        expect(await playbackOf(link)).toEqual({
          ...before,
          loop: true,
          volume: 40,
          forPlayers: false,
        });
        expect(off.ok && off.audio).toEqual({
          url: URL,
          mode: "BACKGROUND",
          startedAt: before?.startedAt,
          position: 3,
          loop: true,
          volume: 40,
          forPlayers: false,
        });
        expect(calls("publishSceneElement")).toHaveLength(3);
      });

      it("plays an effect to the players as a pulse, saving its settings and nothing of its playing", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene for an effect");
        const link = await linkTo(target, gull);
        const pulse = {
          url: URL,
          mode: "EFFECT",
          startedAt: expect.any(String),
          position: 0,
          loop: false,
          volume: 100,
        };

        const played = await set(target, link, { playing: true });
        expect(played).toEqual({ ok: true, audio: { ...pulse, forPlayers: true } });
        expect(justNow(played.ok && played.audio.startedAt)).toBe(true);
        expect(calls("publishSceneElementPulse")).toEqual([
          [mine, target, link, { action: "audio.state", audio: pulse }],
        ]);
        expect(readPlaybackInfo(await playbackOf(link)).startedAt).toBeNull();
        expect(calls("publishSceneElement")).toEqual([]);

        // Stopped where it was; then, made louder and looping while it plays,
        // sent playing again from where it is, as the run screen sends any
        // change to an effect under way, with the settings as they now stand.
        await set(target, link, { playing: false, position: 2 });
        await set(target, link, { volume: 50 });
        await set(target, link, { playing: true, position: 1, loop: true });
        expect(calls("publishSceneElementPulse").map((call) => call[3])).toEqual([
          { action: "audio.state", audio: pulse },
          { action: "audio.state", audio: { ...pulse, startedAt: null, position: 2 } },
          {
            action: "audio.state",
            audio: { ...pulse, position: 1, loop: true, volume: 50 },
          },
        ]);
        expect(await playbackOf(link)).toEqual({
          startedAt: null,
          position: 0,
          loop: true,
          volume: 50,
          forPlayers: true,
        });
        expect(calls("publishSceneElement")).toEqual([]);
      });

      // Without `playing` the server cannot know whether an effect is under
      // way, so such a change is never sent: it could only read as a stop.
      it("saves an effect's settings alone without a pulse, so a settings change never stops it for the players", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene for an effect's settings");
        const link = await linkTo(target, gull);

        const looped = await set(target, link, { loop: true });
        expect(looped).toEqual({
          ok: true,
          audio: {
            url: URL,
            mode: "EFFECT",
            startedAt: null,
            position: 0,
            loop: true,
            volume: 100,
            forPlayers: true,
          },
        });
        expect(await set(target, link, { volume: 30, position: 4 })).toMatchObject({ ok: true });
        expect(await playbackOf(link)).toEqual({
          startedAt: null,
          position: 0,
          loop: true,
          volume: 30,
          forPlayers: true,
        });
        for (const fn of Object.values(published)) expect(fn.mock.calls).toHaveLength(0);
      });

      it("keeps an effect to the storyteller with Play for players off, telling the players it stopped as it goes off", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene for an effect kept back");
        const link = await linkTo(target, gull);

        await set(target, link, { forPlayers: false });
        expect(calls("publishSceneElementPulse")).toEqual([
          [
            mine,
            target,
            link,
            {
              action: "audio.state",
              audio: {
                url: URL,
                mode: "EFFECT",
                startedAt: null,
                position: 0,
                loop: false,
                volume: 100,
              },
            },
          ],
        ]);
        for (const fn of Object.values(published)) fn.mock.resetCalls();

        const played = await set(target, link, { playing: true });
        expect(played).toEqual({
          ok: true,
          audio: {
            url: URL,
            mode: "EFFECT",
            startedAt: expect.any(String),
            position: 0,
            loop: false,
            volume: 100,
            forPlayers: false,
          },
        });
        for (const fn of Object.values(published)) expect(fn.mock.calls).toHaveLength(0);
      });

      // A players' table drops a pulse for a shown link that carries no
      // sound, so the link must reach it with its sound before the first
      // play once the switch is on, and without it once it is off, after the
      // stop, so its pill loses its controls.
      it("sends an effect's link to the players as Play for players changes: after the stop going off, before the play coming on", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene for an effect's switch");
        const link = await linkTo(target, gull);
        const told: string[] = [];
        published.publishSceneElement.mock.mockImplementation(async (...args: unknown[]) => {
          told.push(`link ${args.join(" ")}`);
        });
        published.publishSceneElementPulse.mock.mockImplementation(async (...args: unknown[]) => {
          const { audio } = args[3] as { audio: { startedAt: string | null } };
          told.push(audio.startedAt === null ? "stop" : "play");
        });
        // The sends are chained after the answer, as after() runs them.
        const sent = async () => {
          await new Promise((resolve) => setImmediate(resolve));
          return told.splice(0);
        };
        try {
          await set(target, link, { forPlayers: false });
          expect(await sent()).toEqual(["stop", `link ${mine} ${target} ${link}`]);

          await set(target, link, { forPlayers: true, playing: true });
          expect(await sent()).toEqual([`link ${mine} ${target} ${link}`, "play"]);

          // With the switch as it was, the link is not sent again.
          await set(target, link, { playing: false, position: 1 });
          await set(target, link, { forPlayers: true, loop: true });
          expect(await sent()).toEqual(["stop"]);
        } finally {
          published.publishSceneElement.mock.restore();
          published.publishSceneElementPulse.mock.restore();
        }
      });

      it("refuses a complete scene, another's, a link elsewhere, an element with no sound and a change out of range, telling no one", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene for refused sound");
        const tideLink = await linkTo(target, tide);
        const zedLink = await linkTo(target, zed);
        const hushLink = await linkTo(target, hush);
        const complete = await sceneIn("ACTIVE", "Fixture complete scene with sound");
        const completeLink = await linkTo(complete, tide);
        await db
          .update(tables.storyScenes)
          .set({ status: "COMPLETE" })
          .where(eq(tables.storyScenes.idStoryScene, complete));
        const play = { playing: true };

        expect(await set(complete, completeLink, play)).toEqual({
          ok: false,
          error: SCENE_COMPLETE,
        });
        expect(await actions.sa_setSceneElementAudio(theirs, theirScene, theirLink, play)).toEqual({
          ok: false,
          error: NOT_THIS_STORY,
        });
        expect(await set(target, completeLink, play)).toEqual({
          ok: false,
          error: NOT_IN_THIS_SCENE,
        });
        expect(await set(target, zedLink, play)).toEqual({
          ok: false,
          error: NOT_AN_AUDIO_ELEMENT,
        });
        expect(await set(target, hushLink, play)).toEqual({ ok: false, error: NO_AUDIO_FILE });
        expect(await set(target, tideLink, { volume: 101 })).toEqual({
          ok: false,
          error: NO_SUCH_VOLUME,
        });
        expect(await set(target, tideLink, { volume: 40.5 })).toEqual({
          ok: false,
          error: NO_SUCH_VOLUME,
        });
        expect(await set(target, tideLink, { position: -1 })).toEqual({
          ok: false,
          error: NO_SUCH_POSITION,
        });
        expect(await set(target, tideLink, { loop: "yes" })).toEqual({
          ok: false,
          error: CHANGE_FAILED,
        });
        expect(await set(target, tideLink, null)).toEqual({ ok: false, error: CHANGE_FAILED });

        for (const link of [tideLink, zedLink, hushLink, completeLink]) {
          expect(await playbackOf(link)).toBeNull();
        }
        expect(await playbackOf(theirLink)).toMatchObject({ startedAt: expect.any(String) });
        for (const fn of Object.values(published)) expect(fn.mock.calls).toHaveLength(0);
      });

      // A pulse of sound carries a file's address to every player, so only
      // the server builds one, from the element's own file.
      it("refuses the tack a pulse of sound", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene for a forged pulse");
        const link = await linkTo(target, gull);
        expect(
          await actions.sa_pulseSceneElement(mine, target, link, {
            action: "audio.state",
            audio: { url: "https://elsewhere.test/loud.mp3", startedAt: new Date().toISOString() },
          } as { action: string }),
        ).toEqual({ ok: false, error: NOT_A_PULSE });
        expect(calls("publishSceneElementPulse")).toEqual([]);
      });
    });

    describe("sa_addResourceAudio", () => {
      /** An audio file of a story, a resource or not, shared with the players or not. */
      async function resourceFile(
        fileName: string,
        { idStory = mine, storyResource = true, sharedWithPlayers = false } = {},
      ): Promise<number> {
        const [row] = await db
          .insert(tables.attachments)
          .values({
            idStory,
            status: "READY",
            url: `https://abc123.public.blob.vercel-storage.com/uploads/fixture/${fileName}`,
            isUploaded: true,
            fileName,
            contentType: "audio/mpeg",
            storyResource,
            sharedWithPlayers,
            idCreatedByUser: testUser,
          })
          .returning({ id: tables.attachments.idAttachment });
        extraFiles.push(row.id);
        return row.id;
      }

      /** The story's Audio elements that play a file, as stored. */
      const elementsPlaying = (idAttachment: number) =>
        db
          .select({
            idElement: tables.elements.idElement,
            name: tables.elements.name,
            kind: tables.elements.kind,
            audioMode: tables.elements.audioMode,
          })
          .from(tables.attachmentUses)
          .innerJoin(
            tables.elements,
            eq(tables.elements.idElement, tables.attachmentUses.idExternal),
          )
          .where(
            and(
              eq(tables.attachmentUses.idAttachment, idAttachment),
              eq(tables.attachmentUses.kind, "ELEMENT"),
            ),
          );

      const linksIn = (idStoryScene: number) =>
        db
          .select({
            idSceneElement: tables.sceneElements.idSceneElement,
            idElement: tables.sceneElements.idElement,
            status: tables.sceneElements.status,
            playbackInfo: tables.sceneElements.playbackInfo,
          })
          .from(tables.sceneElements)
          .where(eq(tables.sceneElements.idStoryScene, idStoryScene));

      it("makes a background Audio element named after the file and links it hidden, once, starting nothing", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene for a resource's sound");
        const storm = await resourceFile("storm.mp3");

        const first = await actions.sa_addResourceAudio(mine, target, storm);
        if (!first.ok) throw new Error(first.error);
        expect(first.added).toBe(true);
        const made = await elementsPlaying(storm);
        expect(made).toEqual([
          {
            idElement: made[0].idElement,
            name: "storm.mp3",
            kind: "AUDIO",
            audioMode: "BACKGROUND",
          },
        ]);
        const links = await linksIn(target);
        expect(links).toEqual([
          {
            idSceneElement: first.item.idSceneElement,
            idElement: made[0].idElement,
            status: "INVISIBLE",
            playbackInfo: null,
          },
        ]);
        expect(first.item.audio).toMatchObject({
          url: "https://abc123.public.blob.vercel-storage.com/uploads/fixture/storm.mp3",
          mode: "BACKGROUND",
          startedAt: null,
          forPlayers: true,
        });
        expect(calls("publishSceneElement")).toEqual([[mine, target, first.item.idSceneElement]]);

        // A second press finds the element and the link the first one made.
        for (const fn of Object.values(published)) fn.mock.resetCalls();
        const second = await actions.sa_addResourceAudio(mine, target, storm);
        if (!second.ok) throw new Error(second.error);
        expect(second.added).toBe(false);
        expect(second.item.idSceneElement).toBe(first.item.idSceneElement);
        expect(await elementsPlaying(storm)).toHaveLength(1);
        expect(await linksIn(target)).toHaveLength(1);
        expect(playbackPublishes()).toEqual([]);
      });

      it("links a file the players see as shown, and uses the element that plays the file already", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene for a shared resource's sound");
        const other = await sceneIn("ACTIVE", "Fixture scene with the tide in it");
        await db
          .update(tables.attachments)
          .set({ storyResource: true, sharedWithPlayers: true })
          .where(eq(tables.attachments.idAttachment, file));
        try {
          // The tide is the first of the two elements that play the file.
          const linked = await actions.sa_addResourceAudio(mine, target, file);
          if (!linked.ok) throw new Error(linked.error);
          expect(linked.added).toBe(true);
          expect(await linksIn(target)).toEqual([
            {
              idSceneElement: linked.item.idSceneElement,
              idElement: tide,
              status: "READY",
              playbackInfo: null,
            },
          ]);
          expect((await elementsPlaying(file)).map((row) => row.idElement).sort()).toEqual(
            [tide, gull].sort(),
          );

          // In a scene the tide is in already, its link as it stands.
          const tideLink = await linkTo(other, tide, playingFor(3));
          const found = await actions.sa_addResourceAudio(mine, other, file);
          if (!found.ok) throw new Error(found.error);
          expect(found.added).toBe(false);
          expect(found.item.idSceneElement).toBe(tideLink);
          expect(await standing(tideLink)).toEqual({ playing: true, position: 0 });
        } finally {
          await db
            .update(tables.attachments)
            .set({ storyResource: false, sharedWithPlayers: false })
            .where(eq(tables.attachments.idAttachment, file));
        }
      });

      it("refuses a file that is not a resource, another story's, and a complete scene, writing nothing", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene for refused resources");
        const plain = await resourceFile("plain.mp3", { storyResource: false });
        const foreign = await resourceFile("foreign.mp3", { idStory: theirs });
        const fine = await resourceFile("fine.mp3");
        const complete = await sceneIn("ACTIVE", "Fixture complete scene for a resource");
        await db
          .update(tables.storyScenes)
          .set({ status: "COMPLETE" })
          .where(eq(tables.storyScenes.idStoryScene, complete));

        const refused = { ok: false, error: NOT_THIS_STORYS_AUDIO };
        expect(await actions.sa_addResourceAudio(mine, target, plain)).toEqual(refused);
        expect(await actions.sa_addResourceAudio(mine, target, foreign)).toEqual(refused);
        expect(await actions.sa_addResourceAudio(mine, complete, fine)).toEqual({
          ok: false,
          error: SCENE_COMPLETE,
        });
        expect(await actions.sa_addResourceAudio(theirs, theirScene, fine)).toEqual({
          ok: false,
          error: NOT_THIS_STORY,
        });
        expect(await linksIn(target)).toEqual([]);
        expect(await linksIn(complete)).toEqual([]);
        for (const id of [plain, foreign, fine]) expect(await elementsPlaying(id)).toEqual([]);
        expect(playbackPublishes()).toEqual([]);
      });
    });

    describe("pausing the story's sound", () => {
      it("pauses every playing track of the story where it stood as the inactivity check suspends the session", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene left playing");
        const earlier = await sceneIn("ACTIVE", "Fixture scene played earlier");
        const session = await openSession(mine, target);
        const playing = await linkTo(target, tide, playingFor(10, 5));
        const left = await linkTo(earlier, tide, playingFor(60));
        const resting = { startedAt: null, position: 3, loop: true, volume: 20, forPlayers: true };
        const paused = await linkTo(target, hush, resting);
        const theirsBefore = await playbackOf(theirLink);

        expect(await sessions.sa_suspendInactiveSession(mine, session, false)).toEqual({
          ok: true,
          status: "SUSPENDED",
        });
        expect(await standing(playing)).toEqual({ playing: false, position: 15 });
        expect(await standing(left)).toEqual({ playing: false, position: 60 });
        expect(await playbackOf(paused)).toEqual(resting);
        expect(await playbackOf(theirLink)).toEqual(theirsBefore);
        // The players' tables hear the session changed and read it as not
        // being played; no scene is left to send a link of.
        expect(calls("publishSceneChanged")).toEqual([[mine]]);
        expect(playbackPublishes()).toEqual([]);
      });

      // A track stored as playing while no session is being played (left so
      // by anything) must not start by itself at the players' tables once
      // one is: the table starts from silence.
      it("pauses them as the session is suspended, resumed or ended from its status pill", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene for the session pill");
        const session = await openSession(mine, target);
        const link = await linkTo(target, tide, playingFor(2));
        const replay = () =>
          db
            .update(tables.sceneElements)
            .set({ playbackInfo: playingFor(2) })
            .where(eq(tables.sceneElements.idSceneElement, link));

        expect(await status.sa_setRowStatus("story_sessions", session, "SUSPENDED")).toEqual({
          ok: true,
          status: "SUSPENDED",
        });
        expect((await standing(link)).playing).toBe(false);
        await replay();
        expect(await status.sa_setRowStatus("story_sessions", session, "RESUMED")).toEqual({
          ok: true,
          status: "RESUMED",
        });
        expect((await standing(link)).playing).toBe(false);
        await replay();
        expect(await status.sa_setRowStatus("story_sessions", session, "DONE")).toEqual({
          ok: true,
          status: "DONE",
        });
        expect((await standing(link)).playing).toBe(false);
        expect(playbackPublishes()).toEqual([]);
      });

      it("pauses them as a session starts or is resumed from the session picker, and not as the sitting being played is opened again", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene for starting play");
        const link = await linkTo(target, tide, playingFor(2));
        const replay = () =>
          db
            .update(tables.sceneElements)
            .set({ playbackInfo: playingFor(2) })
            .where(eq(tables.sceneElements.idSceneElement, link));
        // sa_startPlaying sends the storyteller to the table with redirect(),
        // which throws; its digest names where it was going.
        const startPlaying = (idStorySession: number | null) =>
          expect(sessions.sa_startPlaying(mine, idStorySession)).rejects.toMatchObject({
            digest: expect.stringContaining(`;/stories/${mine}/run;`),
          });

        // Stored as playing with no session being played: a new one starts silent.
        await startPlaying(null);
        expect((await standing(link)).playing).toBe(false);

        // The sitting being played, opened again, plays on.
        const [{ current }] = await db
          .select({ current: tables.stories.idStorySession })
          .from(tables.stories)
          .where(eq(tables.stories.idStory, mine));
        await replay();
        await startPlaying(current);
        expect((await standing(link)).playing).toBe(true);

        // A suspended one resumed from the picker starts silent too.
        const suspended = await openSession(mine, target, "SUSPENDED");
        await replay();
        await startPlaying(suspended);
        expect((await standing(link)).playing).toBe(false);
        expect(await playbackOf(theirLink)).toMatchObject({ startedAt: expect.any(String) });
        expect(playbackPublishes()).toEqual([]);
      });

      it("touches no playback when a session the story is not playing is suspended or ended", async () => {
        const earlier = await sceneIn("ACTIVE", "Fixture scene of an earlier sitting");
        const target = await sceneIn("ACTIVE", "Fixture scene being played");
        // Two sittings left open on the earlier scene; the story then plays a third.
        const stale = await openSession(mine, earlier);
        const forgotten = await openSession(mine, earlier);
        await openSession(mine, target);
        const playing = await linkTo(target, tide, playingFor(5, 1));
        const lingering = await linkTo(earlier, tide, playingFor(60));
        const before = {
          playing: await playbackOf(playing),
          lingering: await playbackOf(lingering),
        };

        expect(await status.sa_setRowStatus("story_sessions", stale, "SUSPENDED")).toEqual({
          ok: true,
          status: "SUSPENDED",
        });
        expect(await status.sa_setRowStatus("story_sessions", forgotten, "DONE")).toEqual({
          ok: true,
          status: "DONE",
        });
        expect({
          playing: await playbackOf(playing),
          lingering: await playbackOf(lingering),
        }).toEqual(before);
        expect(playbackPublishes()).toEqual([]);
      });

      // A complete scene is the record of what was played and has no sound:
      // its tracks are paused with the move, and the players' tables are told
      // (publishSceneSilenced), which also stops the effects only they hold.
      it("pauses a scene's sound as it is completed and tells the players, touching no other scene", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene completed while playing");
        const aside = await sceneIn("ACTIVE", "Fixture scene completed off the table");
        await openSession(mine, target);
        const playing = await linkTo(target, tide, playingFor(10, 2));
        await linkTo(target, gull);
        const elsewhere = await linkTo(aside, tide, playingFor(5));

        // Another scene completed: its own sound stops, the table's plays on.
        expect(await status.sa_setRowStatus("story_scenes", aside, "COMPLETE")).toEqual({
          ok: true,
          status: "COMPLETE",
        });
        expect((await standing(playing)).playing).toBe(true);
        expect((await standing(elsewhere)).playing).toBe(false);

        expect(await status.sa_setRowStatus("story_scenes", target, "COMPLETE")).toEqual({
          ok: true,
          status: "COMPLETE",
        });
        expect(await standing(playing)).toEqual({ playing: false, position: 12 });
        expect(await playbackOf(theirLink)).toMatchObject({ startedAt: expect.any(String) });
        expect(calls("publishSceneSilenced")).toEqual([
          [mine, aside, [elsewhere]],
          [mine, target, [playing]],
        ]);
      });

      it("pauses the scene the table leaves when it moves to another, and nothing else", async () => {
        const left = await sceneIn("ACTIVE", "Fixture scene the table leaves");
        const next = await sceneIn("PENDING", "Fixture scene the table moves to");
        const aside = await sceneIn("ACTIVE", "Fixture scene off the table");
        await openSession(mine, left);
        const leaving = await linkTo(left, tide, playingFor(10, 2));
        const arriving = await linkTo(next, tide, playingFor(5));
        const elsewhere = await linkTo(aside, tide, playingFor(5));
        const untouched = async () => ({
          arriving: await playbackOf(arriving),
          elsewhere: await playbackOf(elsewhere),
          theirs: await playbackOf(theirLink),
        });
        const before = await untouched();

        expect((await run.sa_loadRunScene(mine, next)).ok).toBe(true);
        expect(await standing(leaving)).toEqual({ playing: false, position: 12 });
        expect(await untouched()).toEqual(before);

        // Choosing the scene the table is already on is no move.
        expect((await run.sa_loadRunScene(mine, next)).ok).toBe(true);
        expect(await untouched()).toEqual(before);
      });
    });

    describe("an element that stops being Audio", () => {
      it("pauses its tracks and tells the players its sound is gone, from the pill's edit and the library's", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene for a change of kind");
        await openSession(mine, target);
        // Made for this test, since each is changed for good.
        const [{ id: bell }, { id: horn }] = await db
          .insert(tables.elements)
          .values(
            ["Fixture bell", "Fixture horn"].map((name) => ({
              idStory: mine,
              kind: "AUDIO" as const,
              audioMode: "BACKGROUND" as const,
              name,
              idCreatedByUser: testUser,
            })),
          )
          .returning({ id: tables.elements.idElement });
        // Hidden, so the players hold their sound apart from any pill.
        const bellLink = await linkTo(target, bell, playingFor(10, 1), "INVISIBLE");
        const hornLink = await linkTo(target, horn, playingFor(10, 1), "INVISIBLE");
        const hidden = { sceneStatus: "INVISIBLE" };

        // Still Audio after the edit, it plays on and nothing is said of it.
        const kept = await actions.sa_updateSceneElement(
          mine,
          target,
          bellLink,
          elementForm({ kind: "AUDIO", name: "Fixture bell", audioMode: "BACKGROUND", ...hidden }),
        );
        expect(kept.ok).toBe(true);
        expect((await standing(bellLink)).playing).toBe(true);
        expect(calls("publishElementAudioGone")).toEqual([]);

        const bellEdited = await actions.sa_updateSceneElement(
          mine,
          target,
          bellLink,
          elementForm({ kind: "THING", name: "Fixture bell", ...hidden }),
        );
        expect(bellEdited.ok).toBe(true);
        const hornEdited = await elementActions.sa_updateStoryElement(
          mine,
          horn,
          elementForm({ kind: "THING", name: "Fixture horn" }),
        );
        expect(hornEdited.ok).toBe(true);
        expect(await standing(bellLink)).toEqual({ playing: false, position: 11 });
        expect(await standing(hornLink)).toEqual({ playing: false, position: 11 });
        expect(calls("publishElementAudioGone")).toEqual([
          [mine, bell],
          [mine, horn],
        ]);
      });
    });

    describe("an element that changes between Background and Effect", () => {
      it("stops its tracks at the start and tells the players, from the pill's edit and the library's", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene for a change of mode");
        await openSession(mine, target);
        // Made for this test, since each is changed for good.
        const [{ id: drum }, { id: bugle }] = await db
          .insert(tables.elements)
          .values(
            (
              [
                ["Fixture drum", "BACKGROUND"],
                ["Fixture bugle", "EFFECT"],
              ] as const
            ).map(([name, audioMode]) => ({
              idStory: mine,
              kind: "AUDIO" as const,
              audioMode,
              name,
              idCreatedByUser: testUser,
            })),
          )
          .returning({ id: tables.elements.idElement });
        const settings = { loop: true, volume: 30, forPlayers: true };
        const drumLink = await linkTo(target, drum, { ...playingFor(10, 1), ...settings });
        const bugleLink = await linkTo(target, bugle, { ...playingFor(10, 1), ...settings });

        const drumEdited = await actions.sa_updateSceneElement(
          mine,
          target,
          drumLink,
          elementForm({ kind: "AUDIO", name: "Fixture drum", audioMode: "EFFECT" }),
        );
        expect(drumEdited.ok).toBe(true);
        const bugleEdited = await elementActions.sa_updateStoryElement(
          mine,
          bugle,
          elementForm({ kind: "AUDIO", name: "Fixture bugle", audioMode: "BACKGROUND" }),
        );
        expect(bugleEdited.ok).toBe(true);

        const atStart = { startedAt: null, position: 0, ...settings };
        expect(await playbackOf(drumLink)).toEqual(atStart);
        expect(await playbackOf(bugleLink)).toEqual(atStart);
        expect(calls("publishElementAudioGone")).toEqual([
          [mine, drum],
          [mine, bugle],
        ]);
      });
    });

    describe("the run screen's library", () => {
      it("gives an Audio element's file and mode, to audition it, and none for another kind", async () => {
        const target = await sceneIn("ACTIVE", "Fixture scene for the library's audio");
        await linkTo(target, tide);
        await linkTo(target, hush);
        await linkTo(target, zed);

        const inScene = await elementActions.sa_listSceneLibraryElements(mine, target, "AUDIO");
        expect(inScene.find((element) => element.idElement === tide)).toMatchObject({
          audioUrl: URL,
          audioMode: "BACKGROUND",
        });
        // An Audio element with no file yet has its mode and no address.
        expect(inScene.find((element) => element.idElement === hush)).toMatchObject({
          audioUrl: null,
          audioMode: "BACKGROUND",
        });
        const [person] = await elementActions.sa_listSceneLibraryElements(mine, target, "PERSON");
        expect(person).toMatchObject({ idElement: zed, audioUrl: null, audioMode: null });

        const inStory = await prep.sa_listStoryElements(mine, "AUDIO", 0);
        expect(inStory.find((element) => element.idElement === gull)).toMatchObject({
          audioUrl: URL,
          audioMode: "EFFECT",
        });
        const people = await prep.sa_listStoryElements(mine, "PERSON", 0);
        expect(people.find((element) => element.idElement === zed)).toMatchObject({
          audioUrl: null,
          audioMode: null,
        });
      });

      // What the run table's pills follow after an edit, without a reload.
      it("gives an Audio element's file with its detail, and none once it is another kind", async () => {
        const detailUrl = async (idElement: number) =>
          (await elementActions.sa_getElementDetail(mine, idElement))?.element.audioUrl;
        expect(await detailUrl(tide)).toBe(URL);
        expect(await detailUrl(hush)).toBeNull();
        expect(await detailUrl(zed)).toBeNull();

        const [{ id: chime }] = await db
          .insert(tables.elements)
          .values({
            idStory: mine,
            kind: "AUDIO",
            audioMode: "EFFECT",
            name: "Fixture chime",
            idCreatedByUser: testUser,
          })
          .returning({ id: tables.elements.idElement });
        await db.insert(tables.attachmentUses).values({
          idAttachment: file,
          kind: "ELEMENT",
          idExternal: chime,
          tags: ["audio"],
          idCreatedByUser: testUser,
        });
        try {
          // Another kind keeps its file's use, and has nothing to play.
          const thing = await elementActions.sa_updateStoryElement(
            mine,
            chime,
            elementForm({ kind: "THING", name: "Fixture chime" }),
          );
          expect(thing.ok && thing.element.audioUrl).toBeNull();
          const again = await elementActions.sa_updateStoryElement(
            mine,
            chime,
            elementForm({ kind: "AUDIO", name: "Fixture chime", audioMode: "EFFECT" }),
          );
          expect(again.ok && again.element.audioUrl).toBe(URL);
        } finally {
          await db
            .delete(tables.attachmentUses)
            .where(
              and(
                eq(tables.attachmentUses.kind, "ELEMENT"),
                eq(tables.attachmentUses.idExternal, chime),
              ),
            );
          await db.delete(tables.elements).where(eq(tables.elements.idElement, chime));
        }
      });
    });
  },
);
