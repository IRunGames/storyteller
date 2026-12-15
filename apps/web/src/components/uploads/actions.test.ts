// Integration test against the real database, skipped when DATABASE_URL is
// unset so `just test` stays green offline. Writes rows for a test user of its
// own (and reads one other seeded user, to exercise the ownership checks) and
// removes them again in `after`; the negative-id seed rows are never touched.
//
// Cleanup is by id, never by owner. `node --test` runs the suite's files in
// parallel against this one database, and stories/actions.test.ts creates
// positive-id attachments for the same test user, asserts across several
// awaits, and tidies up after itself. A "DELETE every positive-id row this
// user owns" here would land inside that window and take its fixtures with
// it -- an intermittent failure in a file this one never touches. Everything
// inserted below is collected in `created` and only those ids are deleted;
// the uses go with their attachments (the foreign key cascades).
import { after, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { DRAWING_WOULD_BE_LOST, NOT_THIS_STORYS_AUDIO, SCENE_COMPLETE } from "@/lib/messages";
import { SCENE_LOCKED_STATUS } from "@/lib/status";
import { and, eq, inArray, sql } from "drizzle-orm";
import { elementPictureCount } from "@/db/attachment-url";
import { createRequire } from "node:module";

import type { AttachmentKind } from "@/lib/attachments";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";

// @vercel/blob is a dual CJS/ESM package. `mock.module` only intercepts the
// ESM entry a dynamic import() would resolve to, not the CJS entry
// actions.ts's own require resolves to, so del() is swapped out by
// monkey-patching the same require-cached module object instead.
const requireHere = createRequire(__filename);

const TEST_USER_EMAIL = "components-uploads-actions@example.test";
let testUser = "";
// A different seeded user, owning none of the seeded attachments, so it is
// safe to use as "someone else" in the ownership tests.
const OTHER_USER = "00000000-0000-7000-8000-000000000002";
// The test user's own story, and the scene on it the holder cases attach to,
// both made in `before`: tr_biu_attachment_uses_external_exists raises on a
// holder with no row, so uses need a real scene rather than a made-up id.
let storyId = 0;
let sceneId = 0;
// A story seeded as OTHER_USER's own, for the ownership-of-the-holder tests.
const OTHER_STORY_ID = -16;

// What a change to a scene element's pictures tells the players' table,
// mocked so the tests see it reached for; what it sends is its own test's
// business (lib/realtime/publish-scene.test.ts).
// A scene's cover change is said to every table as the scene having changed.
const publishSceneChanged = mock.fn(async (_idStory: number) => {});
const publishSceneElementPictures = mock.fn(
  async (_idStory: number, _idSceneElement: number) => {},
);
// A deleted file an element's drawing was on: the element is sent again.
const publishElementChanged = mock.fn(async (_idStory: number, _idElement: number) => {});
// An Audio element's file changed or went: what its links played is stopped.
const publishElementAudioGone = mock.fn(async (_idStory: number, _idElement: number) => {});
// A story resource shared, unshared or removed: the tables read theirs again.
const publishResourcesChanged = mock.fn(async (_idStory: number) => {});
// del() really would reach Vercel Blob, so it is mocked rather than left to
// run against a url that is not a real blob.
const del = mock.fn(async () => {});
let originalDel: unknown;

let actions: typeof import("./actions");

// `@/db` opens its pool at import time, so it has to be pulled in from
// inside `before` -- a static import is evaluated before loadEnvConfig()
// above runs, and the pool would be built without a connection string.
let db: Db;
let tables: Tables;

// Every attachment id this file brought into being, both the ones it inserted
// directly and the ones sa_createAttachment made for it, so `after` can take
// away exactly these.
const created: number[] = [];

/** A holder's use of a fixture attachment, as insertAttachment adds it. */
type Use = { kind: AttachmentKind; idExternal: number; tags?: string[]; sortOrder?: number };

/**
 * Inserts a fixture row, with its uses, and records its id for the cleanup
 * in `after`. A use's story is the holder's, which the use trigger copies
 * onto an attachment inserted without one.
 */
async function insertAttachment(
  values: Tables["attachments"]["$inferInsert"],
  uses: Use[] = [],
): Promise<{ id: number }> {
  const [row] = await db
    .insert(tables.attachments)
    .values(values)
    .returning({ id: tables.attachments.idAttachment });
  created.push(row.id);
  for (const use of uses) {
    await db.insert(tables.attachmentUses).values({
      idAttachment: row.id,
      kind: use.kind,
      idExternal: use.idExternal,
      tags: use.tags ?? [],
      ...(use.sortOrder === undefined ? {} : { sortOrder: use.sortOrder }),
      idCreatedByUser: values.idCreatedByUser ?? testUser,
    });
  }
  return row;
}

/** The uses an attachment has, kind and holder, with the cover flag. */
async function usesOf(id: number) {
  return db
    .select({
      kind: tables.attachmentUses.kind,
      idExternal: tables.attachmentUses.idExternal,
      idStory: tables.attachmentUses.idStory,
      tags: tables.attachmentUses.tags,
      sortOrder: tables.attachmentUses.sortOrder,
    })
    .from(tables.attachmentUses)
    .where(eq(tables.attachmentUses.idAttachment, id))
    .orderBy(tables.attachmentUses.idAttachmentUse);
}

describeWithDb("attachment actions", { email: TEST_USER_EMAIL }, (suite) => {
  before(async () => {
    mock.module("@/lib/realtime/publish-scene", {
      namedExports: {
        publishSceneElementPictures,
        publishSceneChanged,
        publishElementChanged,
        publishElementAudioGone,
        publishResourcesChanged,
      },
    });
    const blobModule: { del: unknown } = requireHere("@vercel/blob");
    originalDel = blobModule.del;
    blobModule.del = del;
    ({ db, tables } = suite);
    testUser = suite.testUser;
    actions = await import("./actions");
    [{ id: storyId }] = await db
      .insert(tables.stories)
      .values({ title: "Attachment fixture story", idCreatedByUser: testUser })
      .returning({ id: tables.stories.idStory });
    [{ id: sceneId }] = await db
      .insert(tables.storyScenes)
      .values({
        idStory: storyId,
        sceneTitle: "Attachment fixture scene",
        idCreatedByUser: testUser,
      })
      .returning({ id: tables.storyScenes.idStoryScene });
  });

  after(async () => {
    const blobModule: { del: unknown } = requireHere("@vercel/blob");
    blobModule.del = originalDel;
    if (!db) return;
    if (created.length > 0) {
      await db.delete(tables.attachments).where(inArray(tables.attachments.idAttachment, created));
    }
    // Its uses, if any are left, go with it.
    if (sceneId) {
      await db.delete(tables.storyScenes).where(eq(tables.storyScenes.idStoryScene, sceneId));
    }
    if (storyId) await db.delete(tables.stories).where(eq(tables.stories.idStory, storyId));
  });

  it("inserts a typed link as READY with is_uploaded false, used by its holder", async () => {
    const result = await actions.sa_createAttachment({
      kind: "STORY_SCENE",
      idExternal: sceneId,
      url: "https://example.com/a.jpg",
    });
    created.push(result.idAttachment);
    expect(result.status).toBe("READY");

    const [row] = await db
      .select({
        status: tables.attachments.status,
        isUploaded: tables.attachments.isUploaded,
        url: tables.attachments.url,
        idStory: tables.attachments.idStory,
      })
      .from(tables.attachments)
      .where(eq(tables.attachments.idAttachment, result.idAttachment));
    expect(row).toMatchObject({
      status: "READY",
      isUploaded: false,
      url: "https://example.com/a.jpg",
    });
    // The scene's story owns it, and the scene uses it, in no particular
    // place: the trigger gave the use 1000 plus its id.
    const uses = await usesOf(result.idAttachment);
    expect(uses).toHaveLength(1);
    expect(uses[0]).toMatchObject({ kind: "STORY_SCENE", idExternal: sceneId, tags: [] });
    expect(uses[0].idStory).toBe(row.idStory);
    expect(uses[0].sortOrder).toBeGreaterThan(1000);
  });

  it("inserts a pending upload as UPLOADING with is_uploaded true and no url", async () => {
    const result = await actions.sa_createAttachment({
      kind: "STORY_SCENE",
      idExternal: null,
      fileName: "photo.png",
    });
    created.push(result.idAttachment);
    expect(result.status).toBe("UPLOADING");

    const [row] = await db
      .select({
        status: tables.attachments.status,
        isUploaded: tables.attachments.isUploaded,
        url: tables.attachments.url,
        idStory: tables.attachments.idStory,
      })
      .from(tables.attachments)
      .where(eq(tables.attachments.idAttachment, result.idAttachment));
    // No holder named, so no story and no use yet.
    expect(row).toEqual({ status: "UPLOADING", isUploaded: true, url: null, idStory: null });
    expect(await usesOf(result.idAttachment)).toEqual([]);
  });

  it("stamps id_created_by_user from the session, never the client", async () => {
    const result = await actions.sa_createAttachment({ kind: "STORY_SCENE", idExternal: null });
    created.push(result.idAttachment);

    const [row] = await db
      .select({ idCreatedByUser: tables.attachments.idCreatedByUser })
      .from(tables.attachments)
      .where(eq(tables.attachments.idAttachment, result.idAttachment));
    expect(row.idCreatedByUser).toBe(testUser);
  });

  it("moves an upload from UPLOADING to READY and sets the url", async () => {
    const created = await insertAttachment({ status: "UPLOADING", idCreatedByUser: testUser });

    await actions.sa_markAttachmentReady(created.id, "https://example.com/ready.jpg");

    const [row] = await db
      .select({ status: tables.attachments.status, url: tables.attachments.url })
      .from(tables.attachments)
      .where(eq(tables.attachments.idAttachment, created.id));
    expect(row).toEqual({ status: "READY", url: "https://example.com/ready.jpg" });
  });

  it("moves an upload to ERROR, and a retry moves it back to UPLOADING", async () => {
    const created = await insertAttachment({ status: "UPLOADING", idCreatedByUser: testUser });

    await actions.sa_markAttachmentError(created.id);
    const [afterError] = await db
      .select({ status: tables.attachments.status })
      .from(tables.attachments)
      .where(eq(tables.attachments.idAttachment, created.id));
    expect(afterError.status).toBe("ERROR");

    await actions.sa_retryAttachment(created.id);
    const [afterRetry] = await db
      .select({ status: tables.attachments.status })
      .from(tables.attachments)
      .where(eq(tables.attachments.idAttachment, created.id));
    expect(afterRetry.status).toBe("UPLOADING");
  });

  it("refuses to delete a row created by another user", async () => {
    const created = await insertAttachment({
      status: "READY",
      url: "https://example.com/theirs.jpg",
      idCreatedByUser: OTHER_USER,
    });

    await expect(actions.sa_deleteAttachment(created.id)).rejects.toThrow();

    const rows = await db
      .select({ id: tables.attachments.idAttachment })
      .from(tables.attachments)
      .where(eq(tables.attachments.idAttachment, created.id));
    expect(rows).toHaveLength(1);
  });

  it("deletes an owned upload, its uses with it, and removes it from Blob", async () => {
    del.mock.resetCalls();
    const url = `https://abc123.public.blob.vercel-storage.com/uploads/${testUser}/photo.png`;
    const created = await insertAttachment(
      { status: "READY", url, isUploaded: true, idCreatedByUser: testUser },
      [{ kind: "STORY_SCENE", idExternal: sceneId }],
    );

    await actions.sa_deleteAttachment(created.id);

    expect(del.mock.calls).toHaveLength(1);
    expect(del.mock.calls[0].arguments).toEqual([url]);
    const rows = await db
      .select({ id: tables.attachments.idAttachment })
      .from(tables.attachments)
      .where(eq(tables.attachments.idAttachment, created.id));
    expect(rows).toHaveLength(0);
    expect(await usesOf(created.id)).toEqual([]);
  });

  it("deletes an owned typed link without calling Blob", async () => {
    del.mock.resetCalls();
    const created = await insertAttachment({
      status: "READY",
      url: "https://example.com/a.jpg",
      isUploaded: false,
      idCreatedByUser: testUser,
    });

    await actions.sa_deleteAttachment(created.id);

    expect(del.mock.calls).toHaveLength(0);
    const rows = await db
      .select({ id: tables.attachments.idAttachment })
      .from(tables.attachments)
      .where(eq(tables.attachments.idAttachment, created.id));
    expect(rows).toHaveLength(0);
  });

  // isUploadedBlobUrl alone only proves the host is Blob's; a row that is
  // genuinely the caller's own can still point at someone else's key if
  // sa_markAttachmentReady's own guard were ever bypassed (a row inserted
  // directly, as this fixture does, or a future caller of this action).
  // isOwnUploadedBlobUrl is what must gate the delete.
  it("does not call Blob when the row's url is another user's key", async () => {
    del.mock.resetCalls();
    const url = `https://abc123.public.blob.vercel-storage.com/uploads/${OTHER_USER}/theirs.png`;
    const created = await insertAttachment({
      status: "READY",
      url,
      isUploaded: true,
      idCreatedByUser: testUser,
    });

    await actions.sa_deleteAttachment(created.id);

    expect(del.mock.calls).toHaveLength(0);
    const rows = await db
      .select({ id: tables.attachments.idAttachment })
      .from(tables.attachments)
      .where(eq(tables.attachments.idAttachment, created.id));
    // The row itself is still the caller's to remove; only the Blob call is
    // withheld, since the key was never the caller's to delete.
    expect(rows).toHaveLength(0);
  });

  it("refuses to mark ready with another user's blob url", async () => {
    const created = await insertAttachment({ status: "UPLOADING", idCreatedByUser: testUser });
    const theirUrl = `https://abc123.public.blob.vercel-storage.com/uploads/${OTHER_USER}/theirs.png`;

    await expect(actions.sa_markAttachmentReady(created.id, theirUrl)).rejects.toThrow();

    const [after] = await db
      .select({ status: tables.attachments.status, url: tables.attachments.url })
      .from(tables.attachments)
      .where(eq(tables.attachments.idAttachment, created.id));
    expect(after).toEqual({ status: "UPLOADING", url: null });
  });

  it("lists a holder's pictures in its order, then newest updated first", async () => {
    // a was touched most recently, though b comes first by sort_order; c has
    // no sort_order of its own and so goes last, and d ties b by sort_order
    // and loses on updated_at.
    const a = await insertAttachment({ status: "READY", url: "https://x/a.jpg" }, [
      { kind: "STORY_SCENE", idExternal: sceneId, sortOrder: 2 },
    ]);
    const b = await insertAttachment({ status: "READY", url: "https://x/b.jpg" }, [
      { kind: "STORY_SCENE", idExternal: sceneId, sortOrder: 1 },
    ]);
    const c = await insertAttachment({ status: "READY", url: "https://x/c.jpg" }, [
      { kind: "STORY_SCENE", idExternal: sceneId },
    ]);
    const d = await insertAttachment({ status: "READY", url: "https://x/d.jpg" }, [
      { kind: "STORY_SCENE", idExternal: sceneId, sortOrder: 1 },
    ]);
    await db
      .update(tables.attachmentUses)
      .set({ updatedAt: new Date("2026-09-29T12:00:00Z") })
      .where(eq(tables.attachmentUses.idAttachment, d.id));

    const rows = await actions.sa_listAttachments("STORY_SCENE", sceneId);

    // Narrowed to this case's own rows rather than asserting the whole list,
    // because this scene is shared with the earlier cases here, which attach
    // to it too. Filtering keeps their relative order.
    const mine = new Set([a.id, b.id, c.id, d.id]);
    const ours = rows.map((r) => r.idAttachment).filter((id) => mine.has(id));
    expect(ours).toEqual([b.id, d.id, a.id, c.id]);
    expect(rows.find((r) => r.idAttachment === c.id)).toMatchObject({
      kind: "STORY_SCENE",
      idExternal: sceneId,
      isCover: false,
      tags: [],
    });
  });

  it("claims an unclaimed upload for the story of its first use, and no other", async () => {
    const row = await insertAttachment({ status: "UPLOADING", idCreatedByUser: testUser });
    const [before] = await db
      .select({ idStory: tables.attachments.idStory })
      .from(tables.attachments)
      .where(eq(tables.attachments.idAttachment, row.id));
    expect(before.idStory).toBeNull();

    await db.insert(tables.attachmentUses).values({
      idAttachment: row.id,
      kind: "STORY_SCENE",
      idExternal: sceneId,
      idCreatedByUser: testUser,
    });

    const [after] = await db
      .select({ idStory: tables.attachments.idStory })
      .from(tables.attachments)
      .where(eq(tables.attachments.idAttachment, row.id));
    expect(after.idStory).not.toBeNull();
    expect((await usesOf(row.id))[0].idStory).toBe(after.idStory);

    // Another story's holder may not use it now. Drizzle wraps the database's
    // refusal, so the trigger's message is on the cause.
    await expect(
      db.insert(tables.attachmentUses).values({
        idAttachment: row.id,
        kind: "STORY",
        idExternal: OTHER_STORY_ID,
        idCreatedByUser: testUser,
      }),
    ).rejects.toMatchObject({
      cause: expect.objectContaining({ message: expect.stringMatching(/belongs to story/) }),
    });
  });

  it("returns nothing for an id outside int4 rather than erroring", async () => {
    const rows = await actions.sa_listAttachments("STORY", 3e9);
    expect(rows).toEqual([]);
  });

  // The exists-trigger only proves OTHER_STORY_ID is a real story; it says
  // nothing about whose story it is. The reads prove that themselves.
  it("returns nothing for a holder on a story the caller does not own", async () => {
    const row = await insertAttachment({
      idStory: OTHER_STORY_ID,
      status: "READY",
      url: "https://x/theirs.jpg",
      idCreatedByUser: OTHER_USER,
    });

    try {
      const rows = await actions.sa_listAttachments("STORY", OTHER_STORY_ID);
      expect(rows).toEqual([]);
    } finally {
      // Taken away here rather than in `after`, because the next case counts
      // the positive-id rows on this same story and expects none. In a
      // `finally` so a failed assertion above does not leave one behind and
      // turn one red case into two.
      await db.delete(tables.attachments).where(eq(tables.attachments.idAttachment, row.id));
    }
  });

  it("refuses a file name or size the upload route would never have issued", async () => {
    const before = await db
      .select({ id: tables.attachments.idAttachment })
      .from(tables.attachments)
      .where(eq(tables.attachments.idCreatedByUser, testUser));
    await expect(
      actions.sa_createAttachment({
        kind: "STORY_SCENE",
        idExternal: null,
        fileName: "x".repeat(300),
      }),
    ).rejects.toThrow();
    await expect(
      actions.sa_createAttachment({ kind: "STORY_SCENE", idExternal: null, byteSize: -1 }),
    ).rejects.toThrow();
    const after = await db
      .select({ id: tables.attachments.idAttachment })
      .from(tables.attachments)
      .where(eq(tables.attachments.idCreatedByUser, testUser));
    // Nothing was inserted: the refusal happened before the write.
    expect(after).toHaveLength(before.length);
  });

  it("refuses to create an attachment on a story the caller does not own", async () => {
    await expect(
      actions.sa_createAttachment({
        kind: "STORY",
        idExternal: OTHER_STORY_ID,
        url: "https://x/mine.jpg",
      }),
    ).rejects.toThrow();

    const rows = await db
      .select({ id: tables.attachments.idAttachment })
      .from(tables.attachments)
      .where(eq(tables.attachments.idStory, OTHER_STORY_ID));
    // Nothing was inserted: the refusal happened before the write.
    expect(rows.filter((r) => r.id > 0)).toHaveLength(0);
  });

  describe("the story's pictures, attached to a scene", () => {
    // A story, a scene on it, and a scene on OTHER_USER's story, all the
    // test's own, so nothing seeded is ever touched.
    const title = "Fixture — attachment picker";
    let idStory = 0;
    let idScene = 0;
    let theirScene = 0;

    before(async () => {
      await db.delete(tables.stories).where(eq(tables.stories.title, title));
      [{ idStory }] = await db
        .insert(tables.stories)
        .values({ title, idCreatedByUser: testUser, idUpdatedByUser: testUser })
        .returning({ idStory: tables.stories.idStory });
      [{ id: idScene }] = await db
        .insert(tables.storyScenes)
        .values({ idStory, sceneTitle: "Fixture picker scene", idCreatedByUser: testUser })
        .returning({ id: tables.storyScenes.idStoryScene });
      [{ id: theirScene }] = await db
        .insert(tables.storyScenes)
        .values({
          idStory: OTHER_STORY_ID,
          sceneTitle: "Fixture picker scene of theirs",
          idCreatedByUser: OTHER_USER,
        })
        .returning({ id: tables.storyScenes.idStoryScene });
    });

    after(async () => {
      // The story's attachments go with it (id_story's ON DELETE CASCADE),
      // and their uses with them.
      await db.delete(tables.storyScenes).where(eq(tables.storyScenes.idStoryScene, theirScene));
      await db.delete(tables.stories).where(eq(tables.stories.idStory, idStory));
    });

    const onStory = (url: string, values: { status?: string; tags?: string[] } = {}) =>
      insertAttachment({ idStory, status: "READY", url, idCreatedByUser: testUser, ...values });
    const sceneUse = async (id: number) =>
      (await usesOf(id)).find((use) => use.kind === "STORY_SCENE" && use.idExternal === idScene);

    it("gives the story the file, and the holder a use, as an upload goes through", async () => {
      const { idAttachment: fromScene } = await actions.sa_createAttachment({
        kind: "STORY_SCENE",
        idExternal: idScene,
        url: "https://example.com/picker-created.jpg",
      });
      created.push(fromScene);
      const { idAttachment: fromStory } = await actions.sa_createAttachment({
        kind: "STORY",
        idExternal: idStory,
        url: "https://example.com/picker-story-created.jpg",
      });
      created.push(fromStory);

      const storyOf = async (id: number) =>
        (
          await db
            .select({ idStory: tables.attachments.idStory })
            .from(tables.attachments)
            .where(eq(tables.attachments.idAttachment, id))
        )[0].idStory;
      expect(await storyOf(fromScene)).toBe(idStory);
      expect(await storyOf(fromStory)).toBe(idStory);
      expect(await usesOf(fromScene)).toEqual([
        expect.objectContaining({ kind: "STORY_SCENE", idExternal: idScene, idStory, tags: [] }),
      ]);
      // The story's own list is its pool: no use says the story shows it.
      expect(await usesOf(fromStory)).toEqual([]);
      const pool = (await actions.sa_listAttachments("STORY", idStory)).map(
        (row) => row.idAttachment,
      );
      expect(pool).toEqual(expect.arrayContaining([fromScene, fromStory]));
    });

    it("attaches the story's finished pictures, its cover included, and keeps them the story's", async () => {
      const { id: plain } = await onStory("https://example.com/picker-plain.jpg");
      const { id: cover } = await onStory("https://example.com/picker-cover.jpg");
      await actions.sa_setAttachmentCover("STORY", idStory, cover, true);
      const { id: uploading } = await insertAttachment({
        idStory,
        idCreatedByUser: testUser,
        isUploaded: true,
      });

      const result = await actions.sa_attachToHolder("STORY_SCENE", idScene, [
        plain,
        cover,
        uploading,
      ]);
      expect(result.ok && [...result.attached].sort()).toEqual([plain, cover].sort());

      expect(await sceneUse(plain)).toMatchObject({ tags: [] });
      expect(await sceneUse(cover)).toMatchObject({ tags: [] });
      expect(await sceneUse(uploading)).toBeUndefined();
      // Still the story's cover, and still in the story's list.
      const pool = await actions.sa_listAttachments("STORY", idStory);
      expect(pool.find((row) => row.idAttachment === plain)).toBeDefined();
      expect(pool.find((row) => row.idAttachment === cover)?.isCover).toBe(true);

      // Again changes nothing and attaches nothing.
      expect(await actions.sa_attachToHolder("STORY_SCENE", idScene, [plain])).toEqual({
        ok: true,
        attached: [],
      });
    });

    it("attaches one story picture to the scene as the scene's only cover", async () => {
      const { id: earlier } = await insertAttachment(
        {
          idStory,
          status: "READY",
          url: "https://example.com/picker-old-scene-cover.jpg",
          idCreatedByUser: testUser,
        },
        [{ kind: "STORY_SCENE", idExternal: idScene, tags: ["cover"] }],
      );
      const { id: plain } = await onStory("https://example.com/picker-new-scene-cover.jpg");

      publishSceneChanged.mock.resetCalls();
      expect(await actions.sa_attachAsCover("STORY_SCENE", idScene, plain)).toEqual({
        ok: true,
        url: "https://example.com/picker-new-scene-cover.jpg",
      });
      // The players' table draws the scene behind its cover, so it hears
      // the scene changed.
      expect(publishSceneChanged.mock.calls.map((call) => call.arguments)).toEqual([[idStory]]);
      const covers = await actions.sa_listAttachments("STORY_SCENE", idScene);
      expect(covers.filter((row) => row.isCover).map((row) => row.idAttachment)).toEqual([plain]);
      expect(covers.find((row) => row.idAttachment === earlier)?.isCover).toBe(false);
      // The use the scene had already is the one tagged, not a second.
      expect(await actions.sa_attachAsCover("STORY_SCENE", idScene, earlier)).toMatchObject({
        ok: true,
      });
      expect((await usesOf(earlier)).filter((use) => use.kind === "STORY_SCENE")).toHaveLength(1);
    });

    it("leaves an unfinished row and another's scene alone", async () => {
      const { id: uploading } = await insertAttachment({
        idStory,
        idCreatedByUser: testUser,
        isUploaded: true,
      });
      const { id: plain } = await onStory("https://example.com/picker-refused-cover.jpg");

      expect(await actions.sa_attachAsCover("STORY_SCENE", idScene, uploading)).toEqual({
        ok: false,
        error: "That attachment can no longer be used by the scene.",
      });
      expect(await sceneUse(uploading)).toBeUndefined();
      expect(await actions.sa_attachAsCover("STORY_SCENE", theirScene, plain)).toEqual({
        ok: false,
        error: "You do not have access to that story.",
      });
    });

    it("detaches a picture from the scene, its cover with it, leaving the story's own tags", async () => {
      const { id: cover } = await insertAttachment(
        {
          idStory,
          status: "READY",
          url: "https://example.com/picker-back-cover.jpg",
          tags: ["harbour"],
          idCreatedByUser: testUser,
        },
        [{ kind: "STORY_SCENE", idExternal: idScene }],
      );
      // Whatever an earlier test left as the scene's cover gives way first.
      await actions.sa_attachAsCover("STORY_SCENE", idScene, cover);
      const { id: elsewhere } = await onStory("https://example.com/picker-not-in-scene.jpg");

      expect(await actions.sa_detachFromHolder("STORY_SCENE", idScene, [cover, elsewhere])).toEqual(
        {
          ok: true,
          detached: [cover],
        },
      );
      expect(await sceneUse(cover)).toBeUndefined();
      expect(
        (await actions.sa_listAttachments("STORY_SCENE", idScene)).some((r) => r.isCover),
      ).toBe(false);
      const back = (await actions.sa_listAttachments("STORY", idStory)).find(
        (row) => row.idAttachment === cover,
      );
      expect(back).toMatchObject({ isCover: false, tags: ["harbour"] });
      expect(await actions.sa_detachFromHolder("STORY_SCENE", theirScene, [cover])).toEqual({
        ok: false,
        error: "You do not have access to that story.",
      });
    });

    it("puts no ceiling on how many attachments a scene uses", async () => {
      const already = await db
        .select({ id: tables.attachmentUses.idAttachmentUse })
        .from(tables.attachmentUses)
        .where(
          and(
            eq(tables.attachmentUses.kind, "STORY_SCENE"),
            eq(tables.attachmentUses.idExternal, idScene),
          ),
        );
      // Past twenty, where a cap once stood.
      for (let n = already.length; n < 20; n += 1) {
        await insertAttachment(
          {
            idStory,
            status: "READY",
            url: `https://example.com/picker-fill-${n}.jpg`,
            idCreatedByUser: testUser,
          },
          [{ kind: "STORY_SCENE", idExternal: idScene }],
        );
      }
      const { id: first } = await onStory("https://example.com/picker-first.jpg");
      const { id: second } = await onStory("https://example.com/picker-second.jpg");

      expect(await actions.sa_attachToHolder("STORY_SCENE", idScene, [first])).toEqual({
        ok: true,
        attached: [first],
      });
      expect(await actions.sa_attachAsCover("STORY_SCENE", idScene, second)).toMatchObject({
        ok: true,
      });
      expect(await sceneUse(first)).toBeDefined();
      expect(await sceneUse(second)).toBeDefined();
    });

    it("refuses a scene on a story the caller does not own", async () => {
      const { id } = await onStory("https://example.com/picker-refused.jpg");
      expect(await actions.sa_attachToHolder("STORY_SCENE", theirScene, [id])).toEqual({
        ok: false,
        error: "You do not have access to that story.",
      });
      expect(await usesOf(id)).toEqual([]);
    });
  });

  describe("the story's pictures, attached to a session", () => {
    // A story with a session, and a session on OTHER_USER's story, all the
    // test's own, so nothing seeded is ever touched.
    const title = "Fixture — session cover";
    let idStory = 0;
    let idSession = 0;
    let theirSession = 0;

    before(async () => {
      await db.delete(tables.stories).where(eq(tables.stories.title, title));
      [{ idStory }] = await db
        .insert(tables.stories)
        .values({ title, idCreatedByUser: testUser, idUpdatedByUser: testUser })
        .returning({ idStory: tables.stories.idStory });
      [{ id: idSession }] = await db
        .insert(tables.storySessions)
        .values({ idStory, idCreatedByUser: testUser })
        .returning({ id: tables.storySessions.idStorySession });
      [{ id: theirSession }] = await db
        .insert(tables.storySessions)
        .values({ idStory: OTHER_STORY_ID, idCreatedByUser: OTHER_USER })
        .returning({ id: tables.storySessions.idStorySession });
    });

    after(async () => {
      await db
        .delete(tables.storySessions)
        .where(eq(tables.storySessions.idStorySession, theirSession));
      await db.delete(tables.stories).where(eq(tables.stories.idStory, idStory));
    });

    const onStory = (url: string) =>
      insertAttachment({ idStory, status: "READY", url, idCreatedByUser: testUser });

    it("attaches the story's pictures to the session, and makes one its only cover", async () => {
      const { id: first } = await onStory("https://example.com/session-first.jpg");
      const { id: second } = await onStory("https://example.com/session-second.jpg");

      expect(await actions.sa_attachToHolder("STORY_SESSION", idSession, [first, second])).toEqual({
        ok: true,
        attached: expect.arrayContaining([first, second]),
      });
      await actions.sa_setAttachmentCover("STORY_SESSION", idSession, first, true);
      await actions.sa_setAttachmentCover("STORY_SESSION", idSession, second, true);

      const rows = await actions.sa_listAttachments("STORY_SESSION", idSession);
      expect(rows.filter((row) => row.isCover).map((row) => row.idAttachment)).toEqual([second]);
      // Still the story's, in the story's list.
      const pool = (await actions.sa_listAttachments("STORY", idStory)).map(
        (row) => row.idAttachment,
      );
      expect(pool).toEqual(expect.arrayContaining([first, second]));
    });

    it("refuses a session on a story the caller does not own", async () => {
      const { id } = await onStory("https://example.com/session-refused.jpg");
      expect(await actions.sa_attachToHolder("STORY_SESSION", theirSession, [id])).toEqual({
        ok: false,
        error: "You do not have access to that story.",
      });
      expect(await usesOf(id)).toEqual([]);
    });
  });

  describe("an element's pictures for one scene", () => {
    // A story with a scene and an element linked to it, the test's own.
    const title = "Fixture — scene element pictures";
    let idStory = 0;
    let idScene = 0;
    let idElement = 0;
    let idLink = 0;

    before(async () => {
      await db.delete(tables.stories).where(eq(tables.stories.title, title));
      [{ idStory }] = await db
        .insert(tables.stories)
        .values({ title, idCreatedByUser: testUser, idUpdatedByUser: testUser })
        .returning({ idStory: tables.stories.idStory });
      [{ id: idScene }] = await db
        .insert(tables.storyScenes)
        .values({ idStory, sceneTitle: "Fixture pictures scene", idCreatedByUser: testUser })
        .returning({ id: tables.storyScenes.idStoryScene });
      [{ id: idElement }] = await db
        .insert(tables.elements)
        .values({ idStory, kind: "PERSON", name: "Fixture Pictured", idCreatedByUser: testUser })
        .returning({ id: tables.elements.idElement });
      [{ id: idLink }] = await db
        .insert(tables.sceneElements)
        .values({ idStoryScene: idScene, idElement, idCreatedByUser: testUser })
        .returning({ id: tables.sceneElements.idSceneElement });
      publishSceneElementPictures.mock.resetCalls();
    });

    after(async () => {
      await db.delete(tables.stories).where(eq(tables.stories.idStory, idStory));
    });

    const onStory = (url: string) =>
      insertAttachment({ idStory, status: "READY", url, idCreatedByUser: testUser });
    const linkUses = async (id: number) =>
      (await usesOf(id)).filter((use) => use.kind === "SCENE_ELEMENT" && use.idExternal === idLink);

    it("leaves a link's pictures alone once its scene is complete, and lists them still", async () => {
      // A complete scene is the record of what was played, so what its
      // links show is locked with it (db/story-access.ts); a pending scene's
      // links take pictures as before.
      const { id: face } = await onStory("https://example.com/locked-face.jpg");
      const { id: hood } = await onStory("https://example.com/locked-hood.jpg");
      expect(await actions.sa_attachAsCover("SCENE_ELEMENT", idLink, face)).toMatchObject({
        ok: true,
      });
      await db
        .update(tables.storyScenes)
        .set({ status: SCENE_LOCKED_STATUS })
        .where(eq(tables.storyScenes.idStoryScene, idScene));
      try {
        const locked = { ok: false, error: SCENE_COMPLETE };
        expect(await actions.sa_attachToHolder("SCENE_ELEMENT", idLink, [hood])).toEqual(locked);
        expect(await actions.sa_attachAsCover("SCENE_ELEMENT", idLink, hood)).toEqual(locked);
        expect(await actions.sa_detachFromHolder("SCENE_ELEMENT", idLink, [face])).toEqual(locked);
        await expect(
          actions.sa_setAttachmentCover("SCENE_ELEMENT", idLink, face, false),
        ).rejects.toThrow(SCENE_COMPLETE);
        // Still read: the cover is what the pill shows.
        expect(
          (await actions.sa_listAttachments("SCENE_ELEMENT", idLink)).map((row) => [
            row.idAttachment,
            row.isCover,
          ]),
        ).toEqual([[face, true]]);
      } finally {
        await db
          .update(tables.storyScenes)
          .set({ status: "PENDING" })
          .where(eq(tables.storyScenes.idStoryScene, idScene));
        // The pictures go, their uses with them, so the next test starts clean.
        await db
          .delete(tables.attachments)
          .where(inArray(tables.attachments.idAttachment, [face, hood]));
        // The cover's publish was this test's; the next test counts its own.
        publishSceneElementPictures.mock.resetCalls();
      }
    });

    it("gives the link a cover and other pictures of the story's, held to the scene's story", async () => {
      const { id: face } = await onStory("https://example.com/link-face.jpg");
      const { id: hood } = await onStory("https://example.com/link-hood.jpg");
      const { id: scroll } = await onStory("https://example.com/link-scroll.jpg");

      expect(await actions.sa_attachAsCover("SCENE_ELEMENT", idLink, face)).toEqual({
        ok: true,
        url: "https://example.com/link-face.jpg",
      });
      expect(await actions.sa_attachToHolder("SCENE_ELEMENT", idLink, [scroll])).toEqual({
        ok: true,
        attached: [scroll],
      });
      // The same story, as the trigger copies it onto the use.
      expect(await linkUses(face)).toMatchObject([{ idStory, tags: ["cover"] }]);
      const listed = await actions.sa_listAttachments("SCENE_ELEMENT", idLink);
      expect(listed.map((row) => [row.idAttachment, row.isCover])).toEqual([
        [face, true],
        [scroll, false],
      ]);

      // A second cover takes the tag from the first, which stays among the rest.
      expect(await actions.sa_attachAsCover("SCENE_ELEMENT", idLink, hood)).toMatchObject({
        ok: true,
      });
      expect(
        (await actions.sa_listAttachments("SCENE_ELEMENT", idLink))
          .filter((row) => row.isCover)
          .map((row) => row.idAttachment),
      ).toEqual([hood]);

      // The − takes a picture off the link, cover tag and all.
      expect(await actions.sa_detachFromHolder("SCENE_ELEMENT", idLink, [hood])).toEqual({
        ok: true,
        detached: [hood],
      });
      expect(await linkUses(hood)).toEqual([]);

      // The star on an other image tags it; on the cover, it takes the tag
      // off and leaves the use.
      await actions.sa_setAttachmentCover("SCENE_ELEMENT", idLink, scroll, true);
      await actions.sa_setAttachmentCover("SCENE_ELEMENT", idLink, scroll, false);
      expect(await linkUses(scroll)).toMatchObject([{ tags: [] }]);

      // Each change was told to the players' table, by the link's id.
      expect(publishSceneElementPictures.mock.calls.map((call) => call.arguments)).toEqual(
        Array.from({ length: 6 }, () => [idStory, idLink]),
      );
    });

    it("takes the link's pictures with the link, and refuses another's link", async () => {
      const { id: brief } = await onStory("https://example.com/link-brief.jpg");
      // A second link of the element, in a scene of its own.
      const [{ id: otherScene }] = await db
        .insert(tables.storyScenes)
        .values({ idStory, sceneTitle: "Fixture pictures scene 2", idCreatedByUser: testUser })
        .returning({ id: tables.storyScenes.idStoryScene });
      const [{ id: link2 }] = await db
        .insert(tables.sceneElements)
        .values({ idStoryScene: otherScene, idElement, idCreatedByUser: testUser })
        .returning({ id: tables.sceneElements.idSceneElement });

      await actions.sa_attachAsCover("SCENE_ELEMENT", link2, brief);
      expect(await usesOf(brief)).toHaveLength(1);
      await db.delete(tables.sceneElements).where(eq(tables.sceneElements.idSceneElement, link2));
      expect(await usesOf(brief)).toEqual([]);

      // Another storyteller's story: the link cannot be reached.
      suite.getSession.mock.mockImplementationOnce(async () => ({ user: { id: OTHER_USER } }));
      expect(await actions.sa_attachToHolder("SCENE_ELEMENT", idLink, [brief])).toEqual({
        ok: false,
        error: "You do not have access to that story.",
      });
      expect(await actions.sa_listAttachments("SCENE_ELEMENT", idLink)).not.toContainEqual(
        expect.objectContaining({ idAttachment: brief }),
      );
    });
  });

  describe("covers", () => {
    // A story of the test's own, so moving a cover never takes the tag off a
    // seeded row that other files' fixtures (and the seed's own pictures)
    // rely on.
    let idStory: number;
    const title = "Fixture — attachment covers";

    before(async () => {
      await db.delete(tables.stories).where(eq(tables.stories.title, title));
      [{ idStory }] = await db
        .insert(tables.stories)
        .values({ title, idCreatedByUser: testUser, idUpdatedByUser: testUser })
        .returning({ idStory: tables.stories.idStory });
    });

    after(async () => {
      await db.delete(tables.attachments).where(eq(tables.attachments.idStory, idStory));
      await db.delete(tables.stories).where(eq(tables.stories.idStory, idStory));
    });

    const link = (
      url: string,
      values: { status?: string; tags?: string[]; cover?: boolean } = {},
    ) => {
      const { cover, ...rest } = values;
      return insertAttachment(
        { idStory, status: "READY", url, idCreatedByUser: testUser, ...rest },
        cover ? [{ kind: "STORY", idExternal: idStory, tags: ["cover"] }] : [],
      );
    };
    const tagsOf = async (id: number) =>
      (
        await db
          .select({ tags: tables.attachments.tags })
          .from(tables.attachments)
          .where(eq(tables.attachments.idAttachment, id))
      )[0].tags;
    const storyUses = async (id: number) =>
      (await usesOf(id)).filter((use) => use.kind === "STORY");

    it("moves the cover from one attachment to another, keeping every other tag", async () => {
      const old = await link("https://x/old-cover.jpg", { tags: ["map"], cover: true });
      const next = await link("https://x/new-cover.jpg", { tags: ["handout"] });

      await actions.sa_setAttachmentCover("STORY", idStory, next.id, true);

      // The file's tags are untouched; the story's use moved.
      expect(await tagsOf(old.id)).toEqual(["map"]);
      expect(await tagsOf(next.id)).toEqual(["handout"]);
      expect(await storyUses(old.id)).toEqual([]);
      expect(await storyUses(next.id)).toEqual([expect.objectContaining({ tags: ["cover"] })]);
      const listed = await actions.sa_listAttachments("STORY", idStory);
      expect(listed.filter((row) => row.isCover).map((row) => row.idAttachment)).toEqual([next.id]);
      // The cover leads the pool.
      expect(listed[0].idAttachment).toBe(next.id);

      // Again is a no-op, not a second 'cover' in the array.
      await actions.sa_setAttachmentCover("STORY", idStory, next.id, true);
      expect(await storyUses(next.id)).toEqual([expect.objectContaining({ tags: ["cover"] })]);

      // And off leaves the story with no cover, and no use, at all.
      await actions.sa_setAttachmentCover("STORY", idStory, next.id, false);
      expect(await storyUses(next.id)).toEqual([]);
      expect((await actions.sa_listAttachments("STORY", idStory)).some((r) => r.isCover)).toBe(
        false,
      );
    });

    it("refuses to make an unfinished upload the cover", async () => {
      const row = await link("https://x/failed.jpg", { status: "ERROR" });

      await expect(actions.sa_setAttachmentCover("STORY", idStory, row.id, true)).rejects.toThrow();
      expect(await storyUses(row.id)).toEqual([]);
    });

    it("replaces an attachment's tags, lower-cased and once each, keeping its cover", async () => {
      const row = await link("https://x/tagged.jpg", { tags: ["old"], cover: true });

      await actions.sa_setAttachmentTags(row.id, ["Map", " handout ", "map"]);

      expect(await tagsOf(row.id)).toEqual(["map", "handout"]);
      const listed = (await actions.sa_listAttachments("STORY", idStory)).find(
        (r) => r.idAttachment === row.id,
      );
      // Cover travels as isCover, never among the plain tags.
      expect(listed).toMatchObject({ isCover: true, tags: ["map", "handout"] });

      await actions.sa_setAttachmentTags(row.id, []);
      expect(await tagsOf(row.id)).toEqual([]);
      expect(await storyUses(row.id)).toEqual([expect.objectContaining({ tags: ["cover"] })]);
      // Off again, so the one-cover case below starts from none.
      await actions.sa_setAttachmentCover("STORY", idStory, row.id, false);
    });

    it("refuses cover as a plain tag", async () => {
      const row = await link("https://x/sneaky.jpg");

      await expect(actions.sa_setAttachmentTags(row.id, ["cover"])).rejects.toThrow();
      expect(await tagsOf(row.id)).toEqual([]);
    });

    it("renames an uploaded file, trimmed, leaving its address, and finds it by the new name", async () => {
      const row = await insertAttachment({
        idStory,
        status: "READY",
        url: "https://x/rename-key.png",
        fileName: "IMG_0042.png",
        isUploaded: true,
        idCreatedByUser: testUser,
      });

      await actions.sa_setAttachmentFileName(row.id, "  Goblin warren  ");

      const listed = (await actions.sa_listAttachments("STORY", idStory)).find(
        (r) => r.idAttachment === row.id,
      );
      expect(listed).toMatchObject({ fileName: "Goblin warren", url: "https://x/rename-key.png" });
      expect(await actions.sa_searchAttachments("STORY", idStory, "goblin warren")).toEqual([
        row.id,
      ]);
    });

    it("refuses a blank name, and a name for a typed link", async () => {
      const upload = await insertAttachment({
        idStory,
        status: "READY",
        url: "https://x/blank-key.png",
        fileName: "kept.png",
        isUploaded: true,
        idCreatedByUser: testUser,
      });
      const typed = await link("https://x/typed-link.jpg");

      await expect(actions.sa_setAttachmentFileName(upload.id, "   ")).rejects.toThrow();
      await expect(actions.sa_setAttachmentFileName(typed.id, "Named")).rejects.toThrow(
        "Attachment not found",
      );
      const names = await db
        .select({ id: tables.attachments.idAttachment, fileName: tables.attachments.fileName })
        .from(tables.attachments)
        .where(inArray(tables.attachments.idAttachment, [upload.id, typed.id]));
      expect(new Map(names.map((r) => [r.id, r.fileName]))).toEqual(
        new Map([
          [upload.id, "kept.png"],
          [typed.id, null],
        ]),
      );
    });

    it("finds attachments by a tag, the address or the file name", async () => {
      // Words no other case on this story uses, so each search has one answer.
      const map = await link("https://x/region.jpg", { tags: ["atlas", "parchment"] });
      const named = await insertAttachment({
        idStory,
        status: "READY",
        url: "https://x/blob-key.png",
        fileName: "Dragon Lair.png",
        isUploaded: true,
        idCreatedByUser: testUser,
      });

      expect(await actions.sa_searchAttachments("STORY", idStory, "PARCHMENT")).toEqual([map.id]);
      expect(await actions.sa_searchAttachments("STORY", idStory, "region")).toEqual([map.id]);
      expect(await actions.sa_searchAttachments("STORY", idStory, "dragon lair")).toEqual([
        named.id,
      ]);
      // An empty box matches everything in the pool.
      const all = await actions.sa_searchAttachments("STORY", idStory, " ");
      for (const id of [map.id, named.id]) expect(all).toContain(id);
    });

    it("lets the database hold only one cover per holder", async () => {
      await link("https://x/one.jpg", { cover: true });
      await expect(link("https://x/two.jpg", { cover: true })).rejects.toThrow();
    });
  });

  it("finds nothing on a story the caller does not own", async () => {
    const row = await insertAttachment({
      idStory: OTHER_STORY_ID,
      status: "READY",
      url: "https://x/their-secret-map.jpg",
      idCreatedByUser: OTHER_USER,
    });

    try {
      expect(await actions.sa_searchAttachments("STORY", OTHER_STORY_ID, "secret")).toEqual([]);
    } finally {
      // The next cases count this story's rows.
      await db.delete(tables.attachments).where(eq(tables.attachments.idAttachment, row.id));
    }
  });

  it("refuses to change the cover, tags or file name on a story the caller does not own", async () => {
    const row = await insertAttachment({
      idStory: OTHER_STORY_ID,
      status: "READY",
      url: "https://x/their-cover.jpg",
      idCreatedByUser: OTHER_USER,
    });

    try {
      await expect(
        actions.sa_setAttachmentCover("STORY", OTHER_STORY_ID, row.id, true),
      ).rejects.toThrow("Attachment not found");
      await expect(actions.sa_setAttachmentTags(row.id, ["mine"])).rejects.toThrow(
        "Attachment not found",
      );
      await expect(actions.sa_setAttachmentFileName(row.id, "mine.jpg")).rejects.toThrow(
        "Attachment not found",
      );
    } finally {
      // As in the listing case above: the next cases count this story's rows.
      await db.delete(tables.attachments).where(eq(tables.attachments.idAttachment, row.id));
    }
  });

  describe("a picture with a drawing on it", () => {
    let idElement = 0;
    const store = "https://abc123.public.blob.vercel-storage.com";
    const copyUrl = `${store}/annotations/players-copy-x.webp`;

    before(async () => {
      [{ idElement }] = await db
        .insert(tables.elements)
        .values({ idStory: storyId, kind: "PLACE", name: "Fixture map", idCreatedByUser: testUser })
        .returning({ idElement: tables.elements.idElement });
    });

    after(async () => {
      if (idElement)
        await db.delete(tables.elements).where(eq(tables.elements.idElement, idElement));
    });

    // Each case starts from the element with no picture.
    beforeEach(async () => {
      await db
        .delete(tables.attachmentUses)
        .where(
          and(
            eq(tables.attachmentUses.kind, "ELEMENT"),
            eq(tables.attachmentUses.idExternal, idElement),
          ),
        );
    });

    // The element's cover, with a drawing on it.
    async function drawnOn() {
      const url = `${store}/uploads/${testUser}/map-${Date.now()}.png`;
      const row = await insertAttachment(
        { idStory: storyId, status: "READY", url, isUploaded: true, idCreatedByUser: testUser },
        [{ kind: "ELEMENT", idExternal: idElement, tags: ["cover"] }],
      );
      await db.insert(tables.attachmentAnnotations).values({
        idAttachment: row.id,
        width: 10,
        height: 10,
        playerUrl: copyUrl,
        idCreatedByUser: testUser,
      });
      return { id: row.id, url };
    }

    const drawingOf = (id: number) =>
      db
        .select({ isActive: tables.attachmentAnnotations.isActive })
        .from(tables.attachmentAnnotations)
        .where(eq(tables.attachmentAnnotations.idAttachment, id));

    it("lists each picture's drawing, for its controls and the remove button", async () => {
      const map = await drawnOn();
      const plainUrl = `${store}/uploads/${testUser}/plain-${Date.now()}.png`;
      const plain = await insertAttachment({
        idStory: storyId,
        status: "READY",
        url: plainUrl,
        isUploaded: true,
        idCreatedByUser: testUser,
      });
      try {
        const listed = await actions.sa_listAttachments("STORY", storyId);
        const row = (id: number) => listed.find((each) => each.idAttachment === id);
        expect(row(map.id)?.drawing).toEqual({ isActive: true });
        // Shown to the storyteller as the players see it, its copy, which
        // nothing has been revealed of yet; a picture without a drawing as
        // it is.
        expect(row(map.id)?.shownUrl).toBe(copyUrl);
        expect(row(map.id)?.fogCovered).toBe(true);
        expect(row(map.id)?.fogActive).toBe(true);
        expect(row(plain.id)?.drawing).toBeNull();
        expect(row(plain.id)?.shownUrl).toBe(plainUrl);
        expect(row(plain.id)?.fogCovered).toBe(false);
        expect(row(plain.id)?.fogActive).toBe(false);
        const element = await actions.sa_listAttachments("ELEMENT", idElement);
        expect(
          element.map((each) => [
            each.idAttachment,
            each.drawing,
            each.shownUrl,
            each.fogCovered,
            each.fogActive,
          ]),
        ).toEqual([[map.id, { isActive: true }, copyUrl, true, true]]);
      } finally {
        await db
          .delete(tables.attachments)
          .where(inArray(tables.attachments.idAttachment, [map.id, plain.id]));
      }
    });

    it("deletes a picture with a drawing on it only once confirmed, the players' copy too", async () => {
      del.mock.resetCalls();
      publishElementChanged.mock.resetCalls();
      const map = await drawnOn();

      await expect(actions.sa_deleteAttachment(map.id)).rejects.toThrow(DRAWING_WOULD_BE_LOST);
      expect(await drawingOf(map.id)).toHaveLength(1);
      expect(del.mock.callCount()).toBe(0);

      await actions.sa_deleteAttachment(map.id, { dropDrawing: true });
      expect(await drawingOf(map.id)).toEqual([]);
      // The file's del() mock takes no arguments in its type; the calls still carry them.
      expect(del.mock.calls.map((call) => (call.arguments as unknown[])[0]).sort()).toEqual(
        [map.url, copyUrl].sort(),
      );
      // The element that showed it is sent again, its copy gone with it.
      expect(publishElementChanged.mock.calls.map((call) => call.arguments)).toEqual([
        [storyId, idElement],
      ]);
    });

    it("keeps an element's pictures as a list, one of them its cover", async () => {
      publishElementChanged.mock.resetCalls();
      const map = await insertAttachment({
        idStory: storyId,
        status: "READY",
        url: `${store}/uploads/${testUser}/list-map.png`,
        isUploaded: true,
        idCreatedByUser: testUser,
      });
      const tower = await insertAttachment({
        idStory: storyId,
        status: "READY",
        url: `${store}/uploads/${testUser}/list-tower.png`,
        isUploaded: true,
        idCreatedByUser: testUser,
      });
      try {
        // A link added to the element's own pictures is one of them, and
        // as its first, its cover.
        const added = await actions.sa_createAttachment({
          kind: "ELEMENT",
          idExternal: idElement,
          url: `${store}/uploads/${testUser}/list-added.png`,
        });
        created.push(added.idAttachment);
        expect(added.isCover).toBe(true);
        // The story's pictures picked for it join them too.
        expect(await actions.sa_attachToHolder("ELEMENT", idElement, [map.id, tower.id])).toEqual({
          ok: true,
          attached: [map.id, tower.id],
        });
        const cover = (id: number) => actions.sa_setAttachmentCover("ELEMENT", idElement, id, true);
        await cover(map.id);
        // Another cover leaves the last among the pictures, as a scene's does.
        await cover(tower.id);
        const listed = await actions.sa_listAttachments("ELEMENT", idElement);
        expect(
          listed.map((row) => [row.idAttachment, row.isCover]).sort((a, b) => +a[0] - +b[0]),
        ).toEqual(
          [
            [map.id, false],
            [tower.id, true],
            [added.idAttachment, false],
          ].sort((a, b) => +a[0] - +b[0]),
        );
        // The players' table hears of each change to the pictures.
        expect(publishElementChanged.mock.calls.map((call) => call.arguments)).toContainEqual([
          storyId,
          idElement,
        ]);

        expect(await actions.sa_detachFromHolder("ELEMENT", idElement, [tower.id])).toEqual({
          ok: true,
          detached: [tower.id],
        });
        expect(
          (await actions.sa_listAttachments("ELEMENT", idElement)).map((row) => row.idAttachment),
        ).not.toContain(tower.id);
        // The file stays the story's.
        expect(
          (await actions.sa_listAttachments("STORY", storyId)).map((row) => row.idAttachment),
        ).toContain(tower.id);
      } finally {
        await db
          .delete(tables.attachments)
          .where(inArray(tables.attachments.idAttachment, [map.id, tower.id]));
      }
    });

    /** The element's pictures, by id, each with whether it is the cover. */
    async function elementCovers() {
      return (await actions.sa_listAttachments("ELEMENT", idElement))
        .map((row) => [row.idAttachment, row.isCover] as const)
        .sort((a, b) => a[0] - b[0]);
    }

    it("makes an element's first finished upload its cover, and no later one", async () => {
      publishElementChanged.mock.resetCalls();
      const upload = () =>
        actions.sa_createAttachment({ kind: "ELEMENT", idExternal: idElement, fileName: "a.png" });
      const first = await upload();
      const second = await upload();
      created.push(first.idAttachment, second.idAttachment);
      expect([first.isCover, second.isCover]).toEqual([false, false]);

      // Whichever finishes first is the first picture.
      const ready = (id: number) =>
        actions.sa_markAttachmentReady(id, `${store}/uploads/${testUser}/first-${id}.png`);
      expect(await ready(second.idAttachment)).toEqual({ isCover: true });
      expect(await ready(first.idAttachment)).toEqual({ isCover: false });
      expect(await elementCovers()).toEqual([
        [first.idAttachment, false],
        [second.idAttachment, true],
      ]);
      expect(publishElementChanged.mock.calls.map((call) => call.arguments)).toEqual([
        [storyId, idElement],
      ]);
    });

    it("makes one of two uploads finishing at once the cover", async () => {
      const upload = () =>
        actions.sa_createAttachment({ kind: "ELEMENT", idExternal: idElement, fileName: "b.png" });
      const [one, two] = [await upload(), await upload()];
      created.push(one.idAttachment, two.idAttachment);
      const ready = (id: number) =>
        actions.sa_markAttachmentReady(id, `${store}/uploads/${testUser}/race-${id}.png`);
      const results = await Promise.all([ready(one.idAttachment), ready(two.idAttachment)]);
      expect(results.filter((result) => result.isCover)).toHaveLength(1);
      expect((await elementCovers()).filter(([, isCover]) => isCover)).toHaveLength(1);
    });

    it("makes the first of the story's pictures given to an element its cover", async () => {
      const picture = (name: string) =>
        insertAttachment({
          idStory: storyId,
          status: "READY",
          url: `${store}/uploads/${testUser}/${name}.png`,
          isUploaded: true,
          idCreatedByUser: testUser,
        });
      const [map, tower, gate] = [
        await picture("pick-map"),
        await picture("pick-tower"),
        await picture("pick-gate"),
      ];
      try {
        // As they were picked, not as they are numbered.
        expect(await actions.sa_attachToHolder("ELEMENT", idElement, [tower.id, map.id])).toEqual({
          ok: true,
          attached: [tower.id, map.id],
        });
        expect(await actions.sa_attachToHolder("ELEMENT", idElement, [gate.id])).toMatchObject({
          ok: true,
        });
        expect(await elementCovers()).toEqual([
          [map.id, false],
          [tower.id, true],
          [gate.id, false],
        ]);
      } finally {
        await db
          .delete(tables.attachments)
          .where(inArray(tables.attachments.idAttachment, [map.id, tower.id, gate.id]));
      }
    });

    it("leaves an element with pictures as it is, its cover taken off included", async () => {
      const old = await insertAttachment(
        {
          idStory: storyId,
          status: "READY",
          url: `${store}/uploads/${testUser}/old.png`,
          isUploaded: true,
          idCreatedByUser: testUser,
        },
        [{ kind: "ELEMENT", idExternal: idElement }],
      );
      try {
        const link = await actions.sa_createAttachment({
          kind: "ELEMENT",
          idExternal: idElement,
          url: `${store}/uploads/${testUser}/later.png`,
        });
        created.push(link.idAttachment);
        const upload = await actions.sa_createAttachment({
          kind: "ELEMENT",
          idExternal: idElement,
          fileName: "later.png",
        });
        created.push(upload.idAttachment);
        expect(
          await actions.sa_markAttachmentReady(
            upload.idAttachment,
            `${store}/uploads/${testUser}/later-${upload.idAttachment}.png`,
          ),
        ).toEqual({ isCover: false });
        expect(link.isCover).toBe(false);
        expect((await elementCovers()).some(([, isCover]) => isCover)).toBe(false);
      } finally {
        await db.delete(tables.attachments).where(eq(tables.attachments.idAttachment, old.id));
      }
    });

    it("makes no other holder's first picture its cover", async () => {
      // A scene with no pictures yet, as the element is.
      const [{ id: bare }] = await db
        .insert(tables.storyScenes)
        .values({ idStory: storyId, sceneTitle: "Bare scene", idCreatedByUser: testUser })
        .returning({ id: tables.storyScenes.idStoryScene });
      try {
        const link = await actions.sa_createAttachment({
          kind: "STORY_SCENE",
          idExternal: bare,
          url: "https://example.com/scene-first.jpg",
        });
        created.push(link.idAttachment);
        expect(link.isCover).toBe(false);
        expect((await usesOf(link.idAttachment))[0].tags).toEqual([]);
      } finally {
        await db.delete(tables.storyScenes).where(eq(tables.storyScenes.idStoryScene, bare));
      }
    });

    it("leaves the drawing on its picture when the element's cover changes", async () => {
      const map = await drawnOn();
      const other = await insertAttachment({
        idStory: storyId,
        status: "READY",
        url: `${store}/uploads/${testUser}/other.png`,
        isUploaded: true,
        idCreatedByUser: testUser,
      });
      try {
        await actions.sa_setAttachmentCover("ELEMENT", idElement, other.id, true);
        expect(await drawingOf(map.id)).toEqual([{ isActive: true }]);
        await actions.sa_setAttachmentCover("ELEMENT", idElement, other.id, false);
        expect(await drawingOf(map.id)).toEqual([{ isActive: true }]);
      } finally {
        await db
          .delete(tables.attachments)
          .where(inArray(tables.attachments.idAttachment, [map.id, other.id]));
      }
    });
  });

  describe("a card's pictures", () => {
    // A card of a deck of the test user's story, one of a deck of OTHER_USER's
    // story, and a design's card (a design is the application's, and its cards
    // take face image addresses rather than pictures for now). The story decks
    // go with their stories, but OTHER_STORY_ID is a seed, so they are removed
    // by id here, as the design is.
    let ownCard = 0;
    let otherCard = 0;
    let designCard = 0;
    const deckIds: number[] = [];
    let designId = 0;

    before(async () => {
      const makeCard = async (idStory: number) => {
        const [deck] = await db
          .insert(tables.decks)
          .values({ name: "Attachment fixture deck", idStory, idCreatedByUser: testUser })
          .returning({ id: tables.decks.idDeck });
        deckIds.push(deck.id);
        const [card] = await db
          .insert(tables.deckCards)
          .values({ idDeck: deck.id, title: "Attachment fixture card", idCreatedByUser: testUser })
          .returning({ id: tables.deckCards.idDeckCard });
        return card.id;
      };
      ownCard = await makeCard(storyId);
      otherCard = await makeCard(OTHER_STORY_ID);
      const [design] = await db
        .insert(tables.deckDesigns)
        .values({ name: "Attachment fixture design", idCreatedByUser: testUser })
        .returning({ id: tables.deckDesigns.idDeckDesign });
      designId = design.id;
      const [cardRow] = await db
        .insert(tables.cardDesigns)
        .values({
          idDeckDesign: designId,
          title: "Attachment fixture card",
          idCreatedByUser: testUser,
        })
        .returning({ id: tables.cardDesigns.idCardDesign });
      designCard = cardRow.id;
    });

    after(async () => {
      if (deckIds.length > 0) {
        await db.delete(tables.decks).where(inArray(tables.decks.idDeck, deckIds));
      }
      if (designId) {
        await db.delete(tables.deckDesigns).where(eq(tables.deckDesigns.idDeckDesign, designId));
      }
    });

    it("a story deck's card takes a picture, the story's", async () => {
      const result = await actions.sa_createAttachment({
        kind: "DECK_CARD",
        idExternal: ownCard,
        url: "https://example.com/card.jpg",
      });
      created.push(result.idAttachment);
      const uses = await usesOf(result.idAttachment);
      expect(uses).toHaveLength(1);
      expect(uses[0]).toMatchObject({
        kind: "DECK_CARD",
        idExternal: ownCard,
        idStory: storyId,
      });
    });

    it("a story deck's card takes the story's pictures from the picker, and its cover", async () => {
      const file = await insertAttachment({
        status: "READY",
        url: "https://example.com/picked.jpg",
        idStory: storyId,
        idCreatedByUser: testUser,
      });
      expect(await actions.sa_attachToHolder("DECK_CARD", ownCard, [file.id])).toEqual({
        ok: true,
        attached: [file.id],
      });
      expect(await actions.sa_attachAsCover("DECK_CARD", ownCard, file.id)).toEqual({
        ok: true,
        url: "https://example.com/picked.jpg",
      });
      expect((await usesOf(file.id)).filter((use) => use.kind === "DECK_CARD")).toEqual([
        expect.objectContaining({ idExternal: ownCard, tags: ["cover"] }),
      ]);
      expect(await actions.sa_detachFromHolder("DECK_CARD", ownCard, [file.id])).toEqual({
        ok: true,
        detached: [file.id],
      });
    });

    it("another storyteller's card is refused", async () => {
      await expect(
        actions.sa_createAttachment({
          kind: "DECK_CARD",
          idExternal: otherCard,
          url: "https://example.com/theirs.jpg",
        }),
      ).rejects.toThrow(/not yours|access/i);
      const file = await insertAttachment({
        status: "READY",
        url: "https://example.com/mine.jpg",
        idStory: storyId,
        idCreatedByUser: testUser,
      });
      expect(await actions.sa_attachToHolder("DECK_CARD", otherCard, [file.id])).toEqual({
        ok: false,
        error: "You do not have access to that story.",
      });
      expect(await usesOf(file.id)).toEqual([]);
    });

    it("a deck card that is not there is refused", async () => {
      await expect(
        actions.sa_createAttachment({
          kind: "DECK_CARD",
          idExternal: 2_000_000_000,
          url: "https://example.com/nowhere.jpg",
        }),
      ).rejects.toThrow(/access/i);
    });

    it("a design's card is refused for now", async () => {
      await expect(
        actions.sa_createAttachment({
          kind: "CARD_DESIGN",
          idExternal: designCard,
          url: "https://example.com/design.jpg",
        }),
      ).rejects.toThrow(/access/i);
    });

    it("the database itself refuses a design's card", async () => {
      const [file] = await db
        .insert(tables.attachments)
        .values({
          status: "READY",
          url: "https://example.com/direct.jpg",
          idStory: storyId,
          idCreatedByUser: testUser,
        })
        .returning({ id: tables.attachments.idAttachment });
      created.push(file.id);
      await expect(
        db.insert(tables.attachmentUses).values({
          idAttachment: file.id,
          kind: "CARD_DESIGN",
          idExternal: designCard,
          tags: [],
          idCreatedByUser: testUser,
        }),
      ).rejects.toThrow();
    });

    it("deleting the card takes its uses with it", async () => {
      const file = await insertAttachment(
        { status: "READY", url: "https://example.com/gone.jpg", idCreatedByUser: testUser },
        [{ kind: "DECK_CARD", idExternal: ownCard }],
      );
      expect(await usesOf(file.id)).toHaveLength(1);
      await db.delete(tables.deckCards).where(eq(tables.deckCards.idDeckCard, ownCard));
      expect(await usesOf(file.id)).toEqual([]);
    });
  });

  describe("story resources", () => {
    const store = "https://abc123.public.blob.vercel-storage.com";
    // A story the test user plays in rather than tells, OTHER_USER's own,
    // made here and taken away after, so no seeded story is touched.
    let playedStory = 0;

    before(async () => {
      [{ id: playedStory }] = await db
        .insert(tables.stories)
        .values({ title: "Resources fixture story", idCreatedByUser: OTHER_USER })
        .returning({ id: tables.stories.idStory });
      await db.insert(tables.storyPlayers).values({ idStory: playedStory, idUser: testUser });
    });

    after(async () => {
      if (!playedStory) return;
      await db.delete(tables.attachments).where(eq(tables.attachments.idStory, playedStory));
      await db.delete(tables.storyPlayers).where(eq(tables.storyPlayers.idStory, playedStory));
      await db.delete(tables.stories).where(eq(tables.stories.idStory, playedStory));
    });

    const resourceOf = async (id: number) =>
      (
        await db
          .select({
            storyResource: tables.attachments.storyResource,
            sharedWithPlayers: tables.attachments.sharedWithPlayers,
            previewUrl: tables.attachments.previewUrl,
          })
          .from(tables.attachments)
          .where(eq(tables.attachments.idAttachment, id))
      )[0];

    it("makes an uploaded PDF a resource of the story's own, not shared, and keeps it out of a scene", async () => {
      const pdf = await actions.sa_createAttachment({
        kind: "STORY",
        idExternal: storyId,
        fileName: "Rules.pdf",
        contentType: "application/pdf",
        byteSize: 1000,
      });
      created.push(pdf.idAttachment);
      expect(await resourceOf(pdf.idAttachment)).toEqual({
        storyResource: true,
        sharedWithPlayers: false,
        previewUrl: null,
      });

      await expect(
        actions.sa_createAttachment({
          kind: "STORY_SCENE",
          idExternal: sceneId,
          fileName: "Rules.pdf",
          contentType: "application/pdf",
        }),
      ).rejects.toThrow("Only a picture can be added here.");

      // A picture is not a resource until its storyteller says.
      const picture = await actions.sa_createAttachment({
        kind: "STORY",
        idExternal: storyId,
        fileName: "map.png",
        contentType: "image/png",
      });
      created.push(picture.idAttachment);
      expect((await resourceOf(picture.idAttachment)).storyResource).toBe(false);
    });

    it("stores a PDF's first-page picture as it is marked ready, only from the caller's own uploads", async () => {
      const pdf = await actions.sa_createAttachment({
        kind: "STORY",
        idExternal: storyId,
        fileName: "Module.pdf",
        contentType: "application/pdf",
      });
      created.push(pdf.idAttachment);
      const url = `${store}/uploads/${testUser}/Module-x.pdf`;
      const preview = `${store}/uploads/${testUser}/previews/Module-x.webp`;

      await expect(
        actions.sa_markAttachmentReady(
          pdf.idAttachment,
          url,
          `${store}/uploads/${OTHER_USER}/previews/theirs.webp`,
        ),
      ).rejects.toThrow("That preview does not belong to you.");
      await actions.sa_markAttachmentReady(pdf.idAttachment, url, preview);

      expect((await resourceOf(pdf.idAttachment)).previewUrl).toBe(preview);
      const listed = (await actions.sa_listAttachments("STORY", storyId)).find(
        (row) => row.idAttachment === pdf.idAttachment,
      );
      expect(listed).toMatchObject({
        contentType: "application/pdf",
        storyResource: true,
        sharedWithPlayers: false,
        previewUrl: preview,
      });

      // Deleted, its picture goes with it.
      del.mock.resetCalls();
      await actions.sa_deleteAttachment(pdf.idAttachment);
      expect(del.mock.calls.flatMap((call) => call.arguments)).toEqual([url, preview]);
    });

    it("never makes a PDF a cover or one of a holder's pictures", async () => {
      const pdf = await insertAttachment({
        idStory: storyId,
        status: "READY",
        url: `${store}/uploads/${testUser}/cover-try.pdf`,
        isUploaded: true,
        contentType: "application/pdf",
        storyResource: true,
        idCreatedByUser: testUser,
      });

      await expect(actions.sa_setAttachmentCover("STORY", storyId, pdf.id, true)).rejects.toThrow(
        "A PDF cannot be a cover",
      );
      expect(await actions.sa_attachToHolder("STORY_SCENE", sceneId, [pdf.id])).toEqual({
        ok: true,
        attached: [],
      });
      expect((await actions.sa_attachAsCover("STORY_SCENE", sceneId, pdf.id)).ok).toBe(false);
      expect(await usesOf(pdf.id)).toEqual([]);
    });

    describe("audio files", () => {
      const audioStore = "https://abc123.public.blob.vercel-storage.com";
      let audioElement = 0;
      let personElement = 0;

      before(async () => {
        [{ id: audioElement }] = await db
          .insert(tables.elements)
          .values({
            idStory: storyId,
            kind: "AUDIO",
            audioMode: "EFFECT",
            name: "Fixture Thunder",
            idCreatedByUser: testUser,
          })
          .returning({ id: tables.elements.idElement });
        [{ id: personElement }] = await db
          .insert(tables.elements)
          .values({
            idStory: storyId,
            kind: "PERSON",
            name: "Fixture Not Audio",
            idCreatedByUser: testUser,
          })
          .returning({ id: tables.elements.idElement });
      });

      after(async () => {
        await db
          .delete(tables.elements)
          .where(inArray(tables.elements.idElement, [audioElement, personElement]));
      });

      const audioFile = async (fileName: string, idStory = storyId) => {
        const file = await insertAttachment({
          idStory,
          status: "READY",
          url: `${audioStore}/uploads/${testUser}/${fileName}`,
          isUploaded: true,
          fileName,
          contentType: "audio/mpeg",
          idCreatedByUser: testUser,
        });
        return file.id;
      };
      const audioUsesOf = (idElement: number) =>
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
      const pictureCount = async (idElement: number) => {
        const result = await db.execute(
          sql`select ${elementPictureCount("e")} as n from elements e where e.id_element = ${idElement}`,
        );
        return Number((result.rows[0] as { n: number }).n);
      };

      it("tags an audio file given to an audio element audio once it is up, never cover, and keeps it out of its pictures", async () => {
        const made = await actions.sa_createAttachment({
          kind: "ELEMENT",
          idExternal: audioElement,
          fileName: "thunder.mp3",
          contentType: "audio/mpeg",
          byteSize: 1000,
        });
        created.push(made.idAttachment);
        expect(made.isCover).toBe(false);
        // Going up, the file is the element's, but not yet what it plays.
        expect(await audioUsesOf(audioElement)).toEqual([
          { idAttachment: made.idAttachment, tags: [] },
        ]);

        const url = `${audioStore}/uploads/${testUser}/thunder.mp3`;
        expect(await actions.sa_markAttachmentReady(made.idAttachment, url)).toEqual({
          isCover: false,
        });
        expect(await audioUsesOf(audioElement)).toEqual([
          { idAttachment: made.idAttachment, tags: ["audio"] },
        ]);
        const listed = await actions.sa_listAttachments("ELEMENT", audioElement);
        expect(listed.map((row) => [row.idAttachment, row.isCover, row.contentType])).toEqual([
          [made.idAttachment, false, "audio/mpeg"],
        ]);
        expect(await pictureCount(audioElement)).toBe(0);
        await db
          .delete(tables.attachments)
          .where(eq(tables.attachments.idAttachment, made.idAttachment));
      });

      it("swaps an element's audio only once the new upload is up, so one that fails or is left keeps the old", async () => {
        const old = await audioFile("old-thunder.mp3");
        expect(await actions.sa_setElementAudio(audioElement, old)).toEqual({ ok: true });
        const start = async (fileName: string) => {
          const made = await actions.sa_createAttachment({
            kind: "ELEMENT",
            idExternal: audioElement,
            fileName,
            contentType: "audio/mpeg",
            byteSize: 1000,
          });
          created.push(made.idAttachment);
          return made.idAttachment;
        };
        const playing = async () =>
          (await audioUsesOf(audioElement))
            .filter((use) => use.tags.includes("audio"))
            .map((use) => use.idAttachment);

        // Left going up: the old file is still what the element plays.
        const left = await start("left.mp3");
        expect(await playing()).toEqual([old]);

        // Failed, then taken away as the field does: still the old one.
        const failed = await start("failed.mp3");
        await actions.sa_markAttachmentError(failed);
        expect(await playing()).toEqual([old]);
        await actions.sa_deleteAttachment(failed);
        expect(await playing()).toEqual([old]);

        // Finished: the new file plays, the old one's use goes, and the
        // players' tables are told.
        publishElementChanged.mock.resetCalls();
        const finished = await start("finished.mp3");
        expect(await playing()).toEqual([old]);
        expect(
          await actions.sa_markAttachmentReady(
            finished,
            `${audioStore}/uploads/${testUser}/finished.mp3`,
          ),
        ).toEqual({ isCover: false });
        expect(await playing()).toEqual([finished]);
        expect((await audioUsesOf(audioElement)).map((use) => use.idAttachment)).not.toContain(old);
        expect(publishElementChanged.mock.calls.map((call) => call.arguments)).toContainEqual([
          storyId,
          audioElement,
        ]);

        await db
          .delete(tables.attachments)
          .where(inArray(tables.attachments.idAttachment, [old, left, finished]));
      });

      it("leaves an upload to an element that stopped being audio untagged", async () => {
        const made = await actions.sa_createAttachment({
          kind: "ELEMENT",
          idExternal: audioElement,
          fileName: "orphan.mp3",
          contentType: "audio/mpeg",
          byteSize: 1000,
        });
        created.push(made.idAttachment);
        await db
          .update(tables.elements)
          .set({ kind: "THING", audioMode: null })
          .where(eq(tables.elements.idElement, audioElement));
        try {
          await actions.sa_markAttachmentReady(
            made.idAttachment,
            `${audioStore}/uploads/${testUser}/orphan.mp3`,
          );
          expect(await usesOf(made.idAttachment)).toMatchObject([{ tags: [] }]);
        } finally {
          await db
            .update(tables.elements)
            .set({ kind: "AUDIO", audioMode: "EFFECT" })
            .where(eq(tables.elements.idElement, audioElement));
          await db
            .delete(tables.attachments)
            .where(eq(tables.attachments.idAttachment, made.idAttachment));
        }
      });

      it("tells the storyteller which file an element plays, and nobody else", async () => {
        expect(await actions.sa_setElementAudio(audioElement, null)).toEqual({ ok: true });
        expect(await actions.sa_getElementAudio(audioElement)).toBeNull();
        const id = await audioFile("read-me.mp3");
        await actions.sa_setElementAudio(audioElement, id);
        expect(await actions.sa_getElementAudio(audioElement)).toEqual({
          idAttachment: id,
          fileName: "read-me.mp3",
          url: `${audioStore}/uploads/${testUser}/read-me.mp3`,
        });

        const [theirs] = await db
          .insert(tables.elements)
          .values({
            idStory: OTHER_STORY_ID,
            kind: "AUDIO",
            audioMode: "EFFECT",
            name: "Fixture their sound",
            idCreatedByUser: OTHER_USER,
          })
          .returning({ id: tables.elements.idElement });
        try {
          expect(await actions.sa_getElementAudio(theirs.id)).toBeNull();
          expect(await actions.sa_getElementAudio(-1.5)).toBeNull();
        } finally {
          await db.delete(tables.elements).where(eq(tables.elements.idElement, theirs.id));
          await actions.sa_setElementAudio(audioElement, null);
          await db.delete(tables.attachments).where(eq(tables.attachments.idAttachment, id));
        }
      });

      it("refuses an audio file for any other holder, or an element of another kind", async () => {
        const audio = {
          contentType: "audio/mpeg",
          fileName: "x.mp3",
          byteSize: 1000,
        };
        for (const kind of [
          "STORY_SCENE",
          "STORY_SESSION",
          "SCENE_ELEMENT",
          "DECK_CARD",
        ] as const) {
          await expect(
            actions.sa_createAttachment({ kind, idExternal: sceneId, ...audio }),
          ).rejects.toThrow("Only a picture can be added here.");
        }
        await expect(
          actions.sa_createAttachment({ kind: "ELEMENT", idExternal: personElement, ...audio }),
        ).rejects.toThrow("Only an audio element takes an audio file.");
        const rows = await db
          .select({ id: tables.attachments.idAttachment })
          .from(tables.attachments)
          .where(
            and(eq(tables.attachments.idStory, storyId), eq(tables.attachments.fileName, "x.mp3")),
          );
        expect(rows).toEqual([]);
      });

      it("lets a create form's audio upload wait unclaimed, tagged nowhere", async () => {
        const made = await actions.sa_createAttachment({
          kind: "ELEMENT",
          idExternal: null,
          fileName: "waiting.mp3",
          contentType: "audio/mpeg",
          byteSize: 1000,
        });
        created.push(made.idAttachment);
        expect(made.isCover).toBe(false);
        expect(await usesOf(made.idAttachment)).toEqual([]);
      });

      it("keeps an audio file in the story's pool, listed with its type, and not a resource", async () => {
        const made = await actions.sa_createAttachment({
          kind: "STORY",
          idExternal: storyId,
          fileName: "pool.mp3",
          contentType: "audio/mpeg",
          byteSize: 1000,
        });
        created.push(made.idAttachment);
        const url = `${audioStore}/uploads/${testUser}/pool.mp3`;
        await actions.sa_markAttachmentReady(made.idAttachment, url);

        const [row] = await db
          .select({ storyResource: tables.attachments.storyResource })
          .from(tables.attachments)
          .where(eq(tables.attachments.idAttachment, made.idAttachment));
        expect(row.storyResource).toBe(false);
        expect(
          (await actions.sa_listStoryResources(storyId)).map((r) => r.idAttachment),
        ).not.toContain(made.idAttachment);
        const pool = await actions.sa_listAttachments("STORY", storyId);
        expect(pool.find((r) => r.idAttachment === made.idAttachment)?.contentType).toBe(
          "audio/mpeg",
        );
      });

      it("never makes an audio file a cover or a picture of any holder", async () => {
        const id = await audioFile("never-cover.mp3");
        await expect(actions.sa_setAttachmentCover("STORY", storyId, id, true)).rejects.toThrow(
          "An audio file cannot be a cover",
        );
        await expect(
          actions.sa_setAttachmentCover("ELEMENT", audioElement, id, true),
        ).rejects.toThrow("An audio file cannot be a cover");
        expect(await actions.sa_attachToHolder("ELEMENT", audioElement, [id])).toEqual({
          ok: true,
          attached: [],
        });
        expect((await actions.sa_attachAsCover("ELEMENT", audioElement, id)).ok).toBe(false);
        // What a new element's picture is chosen through (sa_createSceneElement).
        const { storyPictureUrl } = await import("@/db/covers");
        expect(await storyPictureUrl(storyId, id)).toBeNull();
        expect(await usesOf(id)).toEqual([]);
      });

      it("makes an audio file a resource, listed as audio with no picture to preview it by", async () => {
        const id = await audioFile("a-resource.mp3");
        await actions.sa_setAttachmentResource(id, {
          storyResource: true,
          sharedWithPlayers: true,
        });
        const [row] = await db
          .select({
            storyResource: tables.attachments.storyResource,
            sharedWithPlayers: tables.attachments.sharedWithPlayers,
          })
          .from(tables.attachments)
          .where(eq(tables.attachments.idAttachment, id));
        expect(row).toEqual({ storyResource: true, sharedWithPlayers: true });
        const listed = (await actions.sa_listStoryResources(storyId)).find(
          (resource) => resource.idAttachment === id,
        );
        expect(listed).toMatchObject({
          name: "a-resource.mp3",
          url: `${audioStore}/uploads/${testUser}/a-resource.mp3`,
          previewUrl: null,
          isPdf: false,
          isAudio: true,
          sharedWithPlayers: true,
        });
      });

      it("moves, clears and refuses an element's audio", async () => {
        const first = await audioFile("first.mp3");
        const second = await audioFile("second.mp3");
        expect(await actions.sa_setElementAudio(audioElement, first)).toEqual({ ok: true });
        expect(await audioUsesOf(audioElement)).toEqual([{ idAttachment: first, tags: ["audio"] }]);

        expect(await actions.sa_setElementAudio(audioElement, second)).toEqual({ ok: true });
        expect(await audioUsesOf(audioElement)).toEqual([
          { idAttachment: second, tags: ["audio"] },
        ]);
        expect(publishElementChanged.mock.calls.map((call) => call.arguments)).toContainEqual([
          storyId,
          audioElement,
        ]);

        const picture = await insertAttachment({
          idStory: storyId,
          status: "READY",
          url: "https://x/pic.png",
          contentType: "image/png",
          idCreatedByUser: testUser,
        });
        const strangers = await insertAttachment({
          idStory: OTHER_STORY_ID,
          status: "READY",
          url: "https://x/theirs.mp3",
          contentType: "audio/mpeg",
          idCreatedByUser: OTHER_USER,
        });
        for (const refused of [picture.id, strangers.id]) {
          const result = await actions.sa_setElementAudio(audioElement, refused);
          expect(result.ok).toBe(false);
        }
        expect((await actions.sa_setElementAudio(personElement, first)).ok).toBe(false);
        expect(await audioUsesOf(audioElement)).toEqual([
          { idAttachment: second, tags: ["audio"] },
        ]);

        expect(await actions.sa_setElementAudio(audioElement, null)).toEqual({ ok: true });
        expect(await audioUsesOf(audioElement)).toEqual([]);
      });

      // A link's saved playback is of the file it was saved for: a startedAt
      // kept across a new file would start the new one part way through at
      // every players' table, and a position would seek into it.
      it("stops an element's links at the start of a new file, or as its file goes, keeping their settings", async () => {
        const [{ id: drums }] = await db
          .insert(tables.elements)
          .values({
            idStory: storyId,
            kind: "AUDIO",
            audioMode: "BACKGROUND",
            name: "Fixture drums",
            idCreatedByUser: testUser,
          })
          .returning({ id: tables.elements.idElement });
        const settings = { loop: true, volume: 40, forPlayers: false };
        const playing = () => ({
          startedAt: new Date(Date.now() - 10_000).toISOString(),
          position: 5,
          ...settings,
        });
        const paused = { startedAt: null, position: 30, ...settings };
        const [{ id: going }, { id: resting }] = await db
          .insert(tables.sceneElements)
          .values([
            { idStoryScene: sceneId, idElement: drums, playbackInfo: playing() },
            { idStoryScene: sceneId, idElement: drums, playbackInfo: paused },
          ])
          .returning({ id: tables.sceneElements.idSceneElement });
        const playbackOf = async (idSceneElement: number) =>
          (
            await db
              .select({ info: tables.sceneElements.playbackInfo })
              .from(tables.sceneElements)
              .where(eq(tables.sceneElements.idSceneElement, idSceneElement))
          )[0].info;
        const replay = () =>
          db
            .update(tables.sceneElements)
            .set({ playbackInfo: playing() })
            .where(eq(tables.sceneElements.idSceneElement, going));
        const atStart = { startedAt: null, position: 0, ...settings };
        const first = await audioFile("drums-first.mp3");
        const second = await audioFile("drums-second.mp3");
        try {
          publishElementAudioGone.mock.resetCalls();
          expect(await actions.sa_setElementAudio(drums, first)).toEqual({ ok: true });
          expect(await playbackOf(going)).toEqual(atStart);
          expect(await playbackOf(resting)).toEqual(atStart);

          // The file it has already: nothing changes, and it plays on.
          await replay();
          expect(await actions.sa_setElementAudio(drums, first)).toEqual({ ok: true });
          expect(await playbackOf(going)).toMatchObject({ startedAt: expect.any(String) });

          expect(await actions.sa_setElementAudio(drums, second)).toEqual({ ok: true });
          expect(await playbackOf(going)).toEqual(atStart);

          await replay();
          expect(await actions.sa_setElementAudio(drums, null)).toEqual({ ok: true });
          expect(await playbackOf(going)).toEqual(atStart);

          // An upload plays on the old file until it lands, then stops it.
          expect(await actions.sa_setElementAudio(drums, first)).toEqual({ ok: true });
          await replay();
          const made = await actions.sa_createAttachment({
            kind: "ELEMENT",
            idExternal: drums,
            fileName: "drums-third.mp3",
            contentType: "audio/mpeg",
            byteSize: 1000,
          });
          created.push(made.idAttachment);
          expect(await playbackOf(going)).toMatchObject({ startedAt: expect.any(String) });
          await actions.sa_markAttachmentReady(
            made.idAttachment,
            `${audioStore}/uploads/${testUser}/drums-third.mp3`,
          );
          expect(await playbackOf(going)).toEqual(atStart);

          // Deleted from the story's pool while it plays: the file goes too.
          await replay();
          await actions.sa_deleteAttachment(made.idAttachment);
          expect(await playbackOf(going)).toEqual(atStart);

          // Each change of file told the players' tables its sound stopped;
          // the one that changed nothing told them nothing.
          expect(publishElementAudioGone.mock.calls.map((call) => call.arguments)).toEqual(
            Array.from({ length: 6 }, () => [storyId, drums]),
          );
        } finally {
          await db.delete(tables.elements).where(eq(tables.elements.idElement, drums));
          await db
            .delete(tables.attachments)
            .where(inArray(tables.attachments.idAttachment, [first, second]));
        }
      });

      // An audio file is uploaded, never typed: a typed address would be one
      // of the caller's choosing in front of every player.
      it("refuses an audio file that is a typed link, wherever it would come from", async () => {
        for (const kind of ["STORY", "ELEMENT"] as const) {
          await expect(
            actions.sa_createAttachment({
              kind,
              idExternal: kind === "STORY" ? storyId : audioElement,
              url: "https://elsewhere.test/loud.mp3",
              fileName: "loud.mp3",
              contentType: "audio/mpeg",
            }),
          ).rejects.toThrow();
        }
        const rows = await db
          .select({ id: tables.attachments.idAttachment })
          .from(tables.attachments)
          .where(
            and(
              eq(tables.attachments.idStory, storyId),
              eq(tables.attachments.fileName, "loud.mp3"),
            ),
          );
        expect(rows).toEqual([]);

        // A row of the story's that says it is audio but is not an upload of
        // ours is not given to an element.
        const typed = await insertAttachment({
          idStory: storyId,
          status: "READY",
          url: "https://elsewhere.test/typed.mp3",
          isUploaded: false,
          contentType: "audio/mpeg",
          idCreatedByUser: testUser,
        });
        const offStore = await insertAttachment({
          idStory: storyId,
          status: "READY",
          url: "https://elsewhere.test/off-store.mp3",
          isUploaded: true,
          contentType: "audio/mpeg",
          idCreatedByUser: testUser,
        });
        for (const refused of [typed.id, offStore.id]) {
          expect(await actions.sa_setElementAudio(audioElement, refused)).toEqual({
            ok: false,
            error: NOT_THIS_STORYS_AUDIO,
          });
        }

        // Nor is an upload that finishes at an address that is not our store's.
        await actions.sa_setElementAudio(audioElement, null);
        const made = await actions.sa_createAttachment({
          kind: "ELEMENT",
          idExternal: audioElement,
          fileName: "elsewhere.mp3",
          contentType: "audio/mpeg",
          byteSize: 1000,
        });
        created.push(made.idAttachment);
        await expect(
          actions.sa_markAttachmentReady(made.idAttachment, "https://elsewhere.test/elsewhere.mp3"),
        ).rejects.toThrow();
        expect(await audioUsesOf(audioElement)).toEqual([
          { idAttachment: made.idAttachment, tags: [] },
        ]);
        const [row] = await db
          .select({ status: tables.attachments.status })
          .from(tables.attachments)
          .where(eq(tables.attachments.idAttachment, made.idAttachment));
        expect(row.status).toBe("UPLOADING");
      });
    });

    it("lets the storyteller list a file and share it, and shares only a resource", async () => {
      const picture = await insertAttachment({
        idStory: storyId,
        status: "READY",
        url: "https://x/handout.png",
        idCreatedByUser: testUser,
      });
      publishResourcesChanged.mock.resetCalls();

      await actions.sa_setAttachmentResource(picture.id, {
        storyResource: true,
        sharedWithPlayers: true,
      });
      expect(await resourceOf(picture.id)).toMatchObject({
        storyResource: true,
        sharedWithPlayers: true,
      });
      // Off the list is off the players' too, whatever the second box said.
      await actions.sa_setAttachmentResource(picture.id, {
        storyResource: false,
        sharedWithPlayers: true,
      });
      expect(await resourceOf(picture.id)).toMatchObject({
        storyResource: false,
        sharedWithPlayers: false,
      });
      expect(publishResourcesChanged.mock.calls.map((call) => call.arguments)).toEqual([
        [storyId],
        [storyId],
      ]);
    });

    it("refuses the boxes on a story the caller does not tell", async () => {
      const theirs = await insertAttachment({
        idStory: playedStory,
        status: "READY",
        url: "https://x/their-handout.png",
        idCreatedByUser: OTHER_USER,
      });
      await expect(
        actions.sa_setAttachmentResource(theirs.id, {
          storyResource: true,
          sharedWithPlayers: true,
        }),
      ).rejects.toThrow("Attachment not found");
      expect((await resourceOf(theirs.id)).storyResource).toBe(false);
    });

    it("lists every finished resource by name for the storyteller, marking the shared ones", async () => {
      const zine = await insertAttachment({
        idStory: storyId,
        status: "READY",
        url: `${store}/uploads/${testUser}/zine.pdf`,
        fileName: "Zine.pdf",
        isUploaded: true,
        contentType: "application/pdf",
        previewUrl: `${store}/uploads/${testUser}/previews/zine.webp`,
        storyResource: true,
        idCreatedByUser: testUser,
      });
      const atlas = await insertAttachment({
        idStory: storyId,
        status: "READY",
        url: "https://x/atlas.png",
        fileName: "Atlas.png",
        storyResource: true,
        sharedWithPlayers: true,
        idCreatedByUser: testUser,
      });
      await insertAttachment({
        idStory: storyId,
        status: "UPLOADING",
        fileName: "Unfinished.pdf",
        contentType: "application/pdf",
        storyResource: true,
        idCreatedByUser: testUser,
      });

      const listed = (await actions.sa_listStoryResources(storyId)).filter((resource) =>
        [zine.id, atlas.id].includes(resource.idAttachment),
      );
      expect(listed).toEqual([
        {
          idAttachment: atlas.id,
          name: "Atlas.png",
          url: "https://x/atlas.png",
          previewUrl: "https://x/atlas.png",
          isPdf: false,
          isAudio: false,
          sharedWithPlayers: true,
        },
        {
          idAttachment: zine.id,
          name: "Zine.pdf",
          url: `${store}/uploads/${testUser}/zine.pdf`,
          previewUrl: `${store}/uploads/${testUser}/previews/zine.webp`,
          isPdf: true,
          isAudio: false,
          sharedWithPlayers: false,
        },
      ]);
      expect(
        (await actions.sa_listStoryResources(storyId)).some((r) => r.name === "Unfinished.pdf"),
      ).toBe(false);
    });

    it("gives a player only the shared ones, a fogged picture as its players' copy or not at all", async () => {
      const kept = await insertAttachment({
        idStory: playedStory,
        status: "READY",
        url: "https://x/module.pdf",
        fileName: "Module.pdf",
        contentType: "application/pdf",
        storyResource: true,
        idCreatedByUser: OTHER_USER,
      });
      const shared = await insertAttachment({
        idStory: playedStory,
        status: "READY",
        url: "https://x/rules.pdf",
        fileName: "Rules.pdf",
        contentType: "application/pdf",
        storyResource: true,
        sharedWithPlayers: true,
        idCreatedByUser: OTHER_USER,
      });
      const fogged = await insertAttachment({
        idStory: playedStory,
        status: "READY",
        url: "https://x/dungeon.png",
        fileName: "Dungeon.png",
        storyResource: true,
        sharedWithPlayers: true,
        idCreatedByUser: OTHER_USER,
      });
      const drawing = { width: 10, height: 10, idCreatedByUser: OTHER_USER };
      await db.insert(tables.attachmentAnnotations).values({
        ...drawing,
        idAttachment: fogged.id,
        playerUrl: "https://x/dungeon-players.webp",
      });
      const undrawn = await insertAttachment({
        idStory: playedStory,
        status: "READY",
        url: "https://x/secret.png",
        fileName: "Secret.png",
        storyResource: true,
        sharedWithPlayers: true,
        idCreatedByUser: OTHER_USER,
      });
      // Annotated, but its players' copy not drawn yet.
      await db
        .insert(tables.attachmentAnnotations)
        .values({ ...drawing, idAttachment: undrawn.id });

      const listed = await actions.sa_listStoryResources(playedStory);
      expect(listed.map((resource) => [resource.name, resource.url])).toEqual([
        ["Dungeon.png", "https://x/dungeon-players.webp"],
        ["Rules.pdf", "https://x/rules.pdf"],
      ]);
      expect(listed.map((resource) => resource.idAttachment)).not.toContain(kept.id);
      expect(listed.map((resource) => resource.idAttachment)).toContain(shared.id);
    });

    it("gives no one else any", async () => {
      expect(await actions.sa_listStoryResources(OTHER_STORY_ID)).toEqual([]);
      expect(await actions.sa_listStoryResources(-999999)).toEqual([]);
    });
  });
});
