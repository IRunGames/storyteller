// Integration test against the real database, skipped when DATABASE_URL is
// unset so `just test` stays green offline. Creates its own fixtures with
// positive ids and cleans them up in both before and after; the seeded
// negative-id attachments are only ever read (their url can land in the
// referenced set), never written to.
//
// The fixtures belong to FIXTURE_USER, a seeded user nothing else writes as,
// and `after` deletes by the ids this file collected. Both matter, because
// `node --test` runs the suite's files in parallel against this one
// database: the sweep under test is global by nature, so the rows it must
// not disturb have to be someone else's, and a cleanup phrased as "every
// positive-id row this user owns" would reach into the fixtures
// stories/actions.test.ts is asserting against at the same moment.
import { after, before, it, mock } from "node:test";
import { expect } from "expect";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { createRequire } from "node:module";

import { GRACE_MS } from "@/lib/blob-sweep";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";

// @vercel/blob is a dual CJS/ESM package. `mock.module` only intercepts the
// ESM entry a dynamic import() would resolve to, not the CJS entry route.ts's
// own require resolves to, so list()/del() are swapped out by monkey-patching
// the same require-cached module object instead. See
// components/uploads/actions.test.ts for the same trap.
const requireHere = createRequire(__filename);

// A seeded fixture user (Seamus Finnigan, db/seeds/seed_users.sql) no other
// test writes attachments as. The route itself never looks at who owns a
// row, so which user this is does not matter to what is under test -- what
// matters is that "every positive-id row this user owns" names this file's
// own leftovers and nothing else, which is what makes the sweep in `before`
// safe to run while other files are mid-assertion.
const FIXTURE_USER = "00000000-0000-7000-8000-000000000017";
// A story and scene of FIXTURE_USER's that `before` makes for the "claimed"
// fixture to hang off: tr_biu_attachment_uses_external_exists raises on a
// holder with no row, so the use needs a real scene rather than a made-up
// id. The story is this file's own rather than a seeded or existing one,
// because the seeds hold no story with a scene and every other story in the
// development database is somebody's real work, which a test never writes to.
let storyId = 0;
let sceneId = 0;

type ListedBlob = { url: string; uploadedAt: Date };
const list = mock.fn<(options?: unknown) => Promise<{ blobs: ListedBlob[]; cursor?: string }>>(
  async () => ({ blobs: [], cursor: undefined }),
);
const del = mock.fn<(urls: string | string[]) => Promise<void>>(async () => {});
let originalList: unknown;
let originalDel: unknown;

let GET: typeof import("./route").GET;

let db: Db;
let tables: Tables;

function request(authorization?: string): Request {
  return new Request("http://localhost/api/cron/blob-sweep", {
    headers: authorization ? { authorization } : {},
  });
}

// Every attachment id this file created, so `after` takes away exactly these.
const created: number[] = [];

/**
 * Inserts a fixture row and records its id for the cleanup in `after`. With
 * a scene, the scene uses it, which is what claims it for the scene's story.
 */
async function insertAttachment(
  values: Tables["attachments"]["$inferInsert"],
  idStoryScene: number | null = null,
): Promise<{ id: number }> {
  const [row] = await db
    .insert(tables.attachments)
    .values(values)
    .returning({ id: tables.attachments.idAttachment });
  created.push(row.id);
  if (idStoryScene !== null) {
    await db.insert(tables.attachmentUses).values({
      idAttachment: row.id,
      kind: "STORY_SCENE",
      idExternal: idStoryScene,
      idCreatedByUser: values.idCreatedByUser,
    });
  }
  return row;
}

describeWithDb("GET /api/cron/blob-sweep", {}, (suite) => {
  before(async () => {
    process.env.CRON_SECRET = "s3cret";
    const blobModule: { list: unknown; del: unknown } = requireHere("@vercel/blob");
    originalList = blobModule.list;
    originalDel = blobModule.del;
    blobModule.list = list;
    blobModule.del = del;

    ({ db, tables } = suite);
    ({ GET } = await import("./route"));
    [{ id: storyId }] = await db
      .insert(tables.stories)
      .values({ title: "Blob sweep fixture story", idCreatedByUser: FIXTURE_USER })
      .returning({ id: tables.stories.idStory });
    [{ id: sceneId }] = await db
      .insert(tables.storyScenes)
      .values({
        idStory: storyId,
        sceneTitle: "Blob sweep fixture scene",
        idCreatedByUser: FIXTURE_USER,
      })
      .returning({ id: tables.storyScenes.idStoryScene });

    // A run that died before `after` leaves rows behind, and a stale one
    // past the grace period would be swept by the case below and land in
    // its del() assertion. Scoped to FIXTURE_USER's positive-id rows, which
    // can only ever be this file's own leftovers: every seeded row has a
    // negative id, and nothing else in the suite writes as this user.
    await db
      .delete(tables.attachments)
      .where(
        and(
          eq(tables.attachments.idCreatedByUser, FIXTURE_USER),
          gt(tables.attachments.idAttachment, 0),
        ),
      );
  });

  after(async () => {
    const blobModule: { list: unknown; del: unknown } = requireHere("@vercel/blob");
    blobModule.list = originalList;
    blobModule.del = originalDel;
    if (!db) return;
    if (created.length > 0) {
      await db.delete(tables.attachments).where(inArray(tables.attachments.idAttachment, created));
    }
    // Only the key the profile case set; anything else on the row is left.
    await db
      .update(tables.userPreferences)
      .set({ preferences: sql`${tables.userPreferences.preferences} - 'profile.avatarUrl'` })
      .where(eq(tables.userPreferences.idUser, FIXTURE_USER));
    // The story takes its scene with it.
    if (storyId) {
      await db.delete(tables.stories).where(eq(tables.stories.idStory, storyId));
    }
  });

  it("refuses a request with no bearer token and lists or deletes nothing", async () => {
    list.mock.resetCalls();
    del.mock.resetCalls();

    const response = await GET(request());

    expect(response.status).toBe(401);
    expect(list.mock.callCount()).toBe(0);
    expect(del.mock.callCount()).toBe(0);
  });

  it("refuses a request with the wrong bearer token and lists or deletes nothing", async () => {
    list.mock.resetCalls();
    del.mock.resetCalls();

    const response = await GET(request("Bearer wrong"));

    expect(response.status).toBe(401);
    expect(list.mock.callCount()).toBe(0);
    expect(del.mock.callCount()).toBe(0);
  });

  // Review Focus 4, exercised end to end: an unreferenced but recent blob and
  // a recently uploaded but still-unclaimed attachment both survive one
  // sweep, because both are inside forms nobody has abandoned yet.
  it("sweeps unreferenced blobs and unclaimed attachments past the grace period, keeping the rest", async () => {
    list.mock.resetCalls();
    del.mock.resetCalls();

    const store = "https://abc123.public.blob.vercel-storage.com";
    const referencedUrl = `${store}/uploads/u1/kept.jpg`;
    const orphanUrl = `${store}/uploads/u1/orphan.jpg`;
    const freshOrphanUrl = `${store}/uploads/u1/fresh.jpg`;
    const oldUnclaimedUrl = `${store}/uploads/u1/unclaimed.jpg`;
    const old = new Date(Date.now() - GRACE_MS - 60 * 60 * 1000);

    // Claimed and referenced: must survive both passes.
    const claimed = await insertAttachment(
      { status: "READY", url: referencedUrl, isUploaded: true, idCreatedByUser: FIXTURE_USER },
      sceneId,
    );

    // Unclaimed, past the grace period, still holding an uploaded blob: the
    // row and its blob are both deleted.
    const oldUnclaimed = await insertAttachment({
      status: "UPLOADING",
      url: oldUnclaimedUrl,
      isUploaded: true,
      idCreatedByUser: FIXTURE_USER,
    });
    await db
      .update(tables.attachments)
      .set({ createdAt: old })
      .where(eq(tables.attachments.idAttachment, oldUnclaimed.id));

    // Unclaimed, past the grace period, no blob ever attached: the row is
    // deleted, but del() is never asked to remove a url that does not exist.
    const oldUnclaimedNoBlob = await insertAttachment({
      status: "UPLOADING",
      idCreatedByUser: FIXTURE_USER,
    });
    await db
      .update(tables.attachments)
      .set({ createdAt: old })
      .where(eq(tables.attachments.idAttachment, oldUnclaimedNoBlob.id));

    // Unclaimed, but uploaded minutes ago: the grace period keeps it.
    const recentUnclaimed = await insertAttachment({
      status: "UPLOADING",
      idCreatedByUser: FIXTURE_USER,
    });

    list.mock.mockImplementation(async () => ({
      blobs: [
        { url: referencedUrl, uploadedAt: old },
        { url: orphanUrl, uploadedAt: old },
        { url: freshOrphanUrl, uploadedAt: new Date() },
      ],
      cursor: undefined,
    }));

    const response = await GET(request("Bearer s3cret"));

    expect(response.status).toBe(200);

    const deletedUrls = del.mock.calls.flatMap((call) => call.arguments[0]);
    expect(deletedUrls.sort()).toEqual([oldUnclaimedUrl, orphanUrl].sort());

    const survivors = await db
      .select({ id: tables.attachments.idAttachment })
      .from(tables.attachments)
      .where(
        inArray(tables.attachments.idAttachment, [
          claimed.id,
          oldUnclaimed.id,
          oldUnclaimedNoBlob.id,
          recentUnclaimed.id,
        ]),
      );
    expect(survivors.map((row) => row.id).sort()).toEqual([claimed.id, recentUnclaimed.id].sort());
  });

  // The row goes before Blob is asked: a blob left behind is an orphan the
  // next sweep collects, while a row left pointing at a deleted blob would be
  // a 404 the app shows. Same order, and reason, as sa_deleteAttachment's.
  it("deletes a stale row even when Blob refuses to take its blob", async () => {
    list.mock.resetCalls();
    del.mock.resetCalls();
    const store = "https://abc123.public.blob.vercel-storage.com";
    const url = `${store}/uploads/u1/refused.jpg`;
    const old = new Date(Date.now() - GRACE_MS - 60 * 60 * 1000);
    const stale = await insertAttachment({
      status: "UPLOADING",
      url,
      isUploaded: true,
      idCreatedByUser: FIXTURE_USER,
    });
    await db
      .update(tables.attachments)
      .set({ createdAt: old })
      .where(eq(tables.attachments.idAttachment, stale.id));
    // No blobs to list, so the one refusal lands on the unclaimed-rows pass.
    list.mock.mockImplementation(async () => ({ blobs: [], cursor: undefined }));
    del.mock.mockImplementationOnce(async () => {
      throw new Error("Blob is down");
    });

    await expect(GET(request("Bearer s3cret"))).rejects.toThrow("Blob is down");

    expect(del.mock.calls.flatMap((call) => call.arguments[0])).toEqual([url]);
    const left = await db
      .select({ id: tables.attachments.idAttachment })
      .from(tables.attachments)
      .where(eq(tables.attachments.idAttachment, stale.id));
    expect(left).toEqual([]);
  });

  // A profile picture is not an attachment, so only its preference keeps it
  // from looking like an orphan.
  it("keeps a blob a profile picture preference points at", async () => {
    list.mock.resetCalls();
    del.mock.resetCalls();

    const avatarUrl = "https://abc123.public.blob.vercel-storage.com/uploads/u1/avatar/me.png";
    const old = new Date(Date.now() - GRACE_MS - 60 * 60 * 1000);
    await db
      .insert(tables.userPreferences)
      .values({
        idUser: FIXTURE_USER,
        preferences: { "profile.avatarUrl": avatarUrl },
        idCreatedByUser: FIXTURE_USER,
      })
      .onConflictDoUpdate({
        target: tables.userPreferences.idUser,
        set: { preferences: sql`${tables.userPreferences.preferences} || excluded.preferences` },
      });
    list.mock.mockImplementation(async () => ({
      blobs: [{ url: avatarUrl, uploadedAt: old }],
      cursor: undefined,
    }));

    const response = await GET(request("Bearer s3cret"));

    expect(response.status).toBe(200);
    expect(del.mock.calls.flatMap((call) => call.arguments[0])).not.toContain(avatarUrl);
  });

  // A PDF's first page is not an attachment either: the uploader's browser
  // draws it, and only attachments.preview_url points at it.
  it("keeps a blob a PDF's first-page picture points at", async () => {
    list.mock.resetCalls();
    del.mock.resetCalls();

    const store = "https://abc123.public.blob.vercel-storage.com";
    const pdfUrl = `${store}/uploads/u1/rules.pdf`;
    const pageUrl = `${store}/uploads/u1/previews/rules.webp`;
    const old = new Date(Date.now() - GRACE_MS - 60 * 60 * 1000);
    // The story's own, as a PDF always is.
    await insertAttachment({
      idStory: storyId,
      status: "READY",
      url: pdfUrl,
      isUploaded: true,
      contentType: "application/pdf",
      storyResource: true,
      previewUrl: pageUrl,
      idCreatedByUser: FIXTURE_USER,
    });
    list.mock.mockImplementation(async () => ({
      blobs: [
        { url: pdfUrl, uploadedAt: old },
        { url: pageUrl, uploadedAt: old },
      ],
      cursor: undefined,
    }));

    const response = await GET(request("Bearer s3cret"));

    expect(response.status).toBe(200);
    expect(del.mock.calls.flatMap((call) => call.arguments[0])).not.toContain(pageUrl);
  });

  // A players' copy is not an attachment either: the server renders it from
  // an annotated picture's drawing, and only attachment_annotations.player_url
  // points at it.
  it("keeps a blob an annotated picture's players' copy points at", async () => {
    list.mock.resetCalls();
    del.mock.resetCalls();

    const store = "https://abc123.public.blob.vercel-storage.com";
    const coverUrl = `${store}/uploads/u1/map.png`;
    const copyUrl = `${store}/annotations/1/players-copy-abc.webp`;
    const old = new Date(Date.now() - GRACE_MS - 60 * 60 * 1000);
    const cover = await insertAttachment(
      { status: "READY", url: coverUrl, isUploaded: true, idCreatedByUser: FIXTURE_USER },
      sceneId,
    );
    // The picture's deletion in `after` takes the drawing with it.
    await db.insert(tables.attachmentAnnotations).values({
      idAttachment: cover.id,
      width: 100,
      height: 50,
      playerUrl: copyUrl,
      idCreatedByUser: FIXTURE_USER,
    });
    list.mock.mockImplementation(async () => ({
      blobs: [
        { url: coverUrl, uploadedAt: old },
        { url: copyUrl, uploadedAt: old },
      ],
      cursor: undefined,
    }));

    const response = await GET(request("Bearer s3cret"));

    expect(response.status).toBe(200);
    expect(del.mock.calls.flatMap((call) => call.arguments[0])).not.toContain(copyUrl);
  });
});
