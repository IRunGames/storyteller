// The MCP file tools and the upload link, against the real database;
// skipped when DATABASE_URL is unset. Blob is not reached: its put() and the
// client token it issues are swapped for ones that record what they were
// asked. Two test users each tell a story; the app is connected to the
// first, who uploads, and is then asked to reach the second's rows.
import { createRequire } from "node:module";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import { expect } from "expect";
import { and, eq, inArray } from "drizzle-orm";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";
import {
  connectApp,
  mintToken,
  removeMcpClient,
  toolReply,
  toolRequest,
  type ToolReply,
} from "@/test/mcp";
import {
  makeSceneFixture,
  mockPublishing,
  publishMocks,
  type SceneFixture,
} from "@/test/scene-fixtures";
import { USER_TYPES } from "@/lib/user-types";

const TEST_USER_EMAIL = "api-mcp-uploads@example.test";
const CLIENT = "https://claude.ai/storyteller-test-fixtures/mcp-upload-tests/client.json";
const STORE = "https://abc.public.blob.vercel-storage.com";
const PNG_START = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// @vercel/blob is a dual CJS/ESM package; its functions are swapped on the
// require-cached module objects, as components/uploads/actions.test.ts does.
const requireHere = createRequire(__filename);

let stored = 0;
const put = mock.fn(async (pathname: string, _body: Buffer, _options: unknown) => ({
  url: `${STORE}/${pathname.replace(/(\.\w+)$/, `-${++stored}$1`)}`,
}));
const clientToken = mock.fn(async (_options: Record<string, unknown>) => "blob-client-token");

type Started = { idAttachment: number; how: string; command?: string; script?: string };

let POST: typeof import("../route").POST;
let PUT: typeof import("../uploads/[token]/route").PUT;
let signUploadLink: typeof import("@/lib/mcp-state").signUploadLink;
let originalPut: unknown;
let originalClientToken: unknown;
let db: Db;
let tables: Tables;
let fixture: SceneFixture;
let token = "";

describeWithDb("the MCP file tools", { email: TEST_USER_EMAIL }, (suite) => {
  async function call(tool: string, args: Record<string, unknown> = {}): Promise<ToolReply> {
    return toolReply(await POST(toolRequest(token, tool, args)));
  }

  async function done<T = Record<string, unknown>>(
    tool: string,
    args: Record<string, unknown>,
  ): Promise<T> {
    const reply = await call(tool, args);
    expect([tool, reply.refusal]).toEqual([tool, undefined]);
    return reply.data as T;
  }

  async function refused(tool: string, args: Record<string, unknown>): Promise<string> {
    const reply = await call(tool, args);
    expect([tool, reply.data]).toEqual([tool, undefined]);
    expect(reply.refusal).toEqual(expect.any(String));
    return reply.refusal!;
  }

  const picture = (more: Record<string, unknown> = {}) => ({
    idStory: fixture.mine,
    fileName: "fixture-map.png",
    contentType: "image/png",
    byteSize: 12,
    ...more,
  });

  /** A file of that many bytes that begins as a PNG does, or as nothing does. */
  const file = (bytes: number, png = true) => {
    const body = new Uint8Array(bytes).fill(7);
    if (png) body.set(PNG_START.subarray(0, bytes));
    return body;
  };

  /** Sends bytes to an upload link, as the command start_upload answers with does. */
  async function send(linkToken: string, bytes: number, png = true): Promise<Response> {
    const request = new Request(`http://localhost:3000/api/mcp/uploads/${linkToken}`, {
      method: "PUT",
      body: file(bytes, png),
    });
    return PUT(request, { params: Promise.resolve({ token: linkToken }) });
  }

  const linkOf = (started: Started) => started.command!.match(/\/uploads\/([^']+)'/)![1];

  async function row(idAttachment: number) {
    const [found] = await db
      .select()
      .from(tables.attachments)
      .where(eq(tables.attachments.idAttachment, idAttachment));
    return found;
  }

  const usesOf = (idAttachment: number) =>
    db
      .select({
        kind: tables.attachmentUses.kind,
        idExternal: tables.attachmentUses.idExternal,
        tags: tables.attachmentUses.tags,
      })
      .from(tables.attachmentUses)
      .where(eq(tables.attachmentUses.idAttachment, idAttachment));

  /** A finished file of the first user's story, made without an upload. */
  async function readyFile(fileName: string, contentType = "image/png"): Promise<number> {
    const [made] = await db
      .insert(tables.attachments)
      .values({
        status: "READY",
        url: `${STORE}/uploads/${suite.testUser}/${fileName}`,
        isUploaded: true,
        fileName,
        contentType,
        idStory: fixture.mine,
        idCreatedByUser: suite.testUser,
      })
      .returning({ id: tables.attachments.idAttachment });
    return made.id;
  }

  before(async () => {
    ({ db, tables } = suite);
    mockPublishing(publishMocks());
    const blobModule: { put: unknown } = requireHere("@vercel/blob");
    originalPut = blobModule.put;
    blobModule.put = put;
    const clientModule: { generateClientTokenFromReadWriteToken: unknown } =
      requireHere("@vercel/blob/client");
    originalClientToken = clientModule.generateClientTokenFromReadWriteToken;
    clientModule.generateClientTokenFromReadWriteToken = clientToken;
    await removeMcpClient(db, tables, CLIENT);
    ({ POST } = await import("../route"));
    ({ PUT } = await import("../uploads/[token]/route"));
    ({ signUploadLink } = await import("@/lib/mcp-state"));
    fixture = await makeSceneFixture(suite, "MCP uploads fixture");
    await db
      .update(tables.user)
      // The fixtures here are PNGs, so the user is one whose PNGs are kept.
      .set({ idUserType: USER_TYPES.paidStoryteller, isPngAllowed: true })
      .where(eq(tables.user.id, suite.testUser));
    await connectApp(db, tables, suite.testUser, CLIENT);
    token = await mintToken({ idUser: suite.testUser, clientId: CLIENT });
  });

  beforeEach(() => {
    // No browser session: the tools act for the token's user or for nobody.
    suite.caller = "";
    put.mock.resetCalls();
    clientToken.mock.resetCalls();
  });

  after(async () => {
    const blobModule: { put: unknown } = requireHere("@vercel/blob");
    blobModule.put = originalPut;
    const clientModule: { generateClientTokenFromReadWriteToken: unknown } =
      requireHere("@vercel/blob/client");
    clientModule.generateClientTokenFromReadWriteToken = originalClientToken;
    if (!db) return;
    if (fixture) {
      await db
        .delete(tables.attachments)
        .where(inArray(tables.attachments.idStory, [fixture.mine, fixture.theirs]));
    }
    await fixture?.remove();
    await removeMcpClient(db, tables, CLIENT);
  });

  it("refuses a PNG from a user whose PNGs are not kept, and takes the same picture as a WebP", async () => {
    const pngAllowed = (isPngAllowed: boolean) =>
      db.update(tables.user).set({ isPngAllowed }).where(eq(tables.user.id, suite.testUser));
    const files = () =>
      db
        .select({ id: tables.attachments.idAttachment })
        .from(tables.attachments)
        .where(eq(tables.attachments.idStory, fixture.mine));
    await pngAllowed(false);
    try {
      const before = await files();
      await refused("start_upload", picture());
      expect(await files()).toEqual(before);

      const started = await done<Started>(
        "start_upload",
        picture({ fileName: "fixture-map.webp", contentType: "image/webp" }),
      );
      expect(await row(started.idAttachment)).toMatchObject({ contentType: "image/webp" });
    } finally {
      await pngAllowed(true);
    }
  });

  describe("a small file, by link", () => {
    it("starts a row that waits, and the link's upload makes it ready", async () => {
      const started = await done<Started>("start_upload", picture());
      const waiting = await row(started.idAttachment);
      expect(started.how).toBe("link");
      expect(waiting).toMatchObject({
        status: "UPLOADING",
        idStory: fixture.mine,
        fileName: "fixture-map.png",
        contentType: "image/png",
        byteSize: 12,
        idCreatedByUser: suite.testUser,
      });

      const response = await send(linkOf(started), 12);

      expect(response.status).toBe(200);
      const [pathname, body, options] = put.mock.calls[0].arguments;
      expect(pathname).toBe(`uploads/${suite.testUser}/fixture-map.png`);
      expect(body).toHaveLength(12);
      expect(options).toMatchObject({ access: "public", contentType: "image/png" });
      const ready = await row(started.idAttachment);
      expect(ready.status).toBe("READY");
      expect(ready.url).toBe(((await response.json()) as { url: string }).url);
    });

    it("takes one file: the link is spent once the upload is ready", async () => {
      const started = await done<Started>("start_upload", picture());
      await send(linkOf(started), 12);
      const { url } = await row(started.idAttachment);

      const again = await send(linkOf(started), 12);

      expect(again.status).toBe(404);
      expect(put.mock.callCount()).toBe(1);
      expect((await row(started.idAttachment)).url).toBe(url);
    });

    it("refuses a body that is not the size the upload was started with", async () => {
      const started = await done<Started>("start_upload", picture());

      const short = await send(linkOf(started), 11);
      const long = await send(linkOf(started), 13);

      expect([short.status, long.status]).toEqual([400, 400]);
      expect(put.mock.callCount()).toBe(0);
      expect((await row(started.idAttachment)).status).toBe("UPLOADING");
    });

    it("stores no file that is not the type it was started as", async () => {
      const started = await done<Started>("start_upload", picture());

      const reply = await send(linkOf(started), 12, false);

      expect(reply.status).toBe(415);
      expect(put.mock.callCount()).toBe(0);
      expect((await row(started.idAttachment)).status).toBe("UPLOADING");
      // The link is still good for the real file.
      expect((await send(linkOf(started), 12)).status).toBe(200);
    });

    it("refuses a link that was changed, has run out, or is for an app not connected", async () => {
      const started = await done<Started>("start_upload", picture());
      const link = linkOf(started);
      const [body, mac] = link.split(".");
      const said = JSON.parse(Buffer.from(body, "base64url").toString()) as { pathname: string };
      const moved = Buffer.from(
        JSON.stringify({ ...said, pathname: `uploads/${fixture.otherUser}/fixture-map.png` }),
      ).toString("base64url");
      const signed = {
        idAttachment: started.idAttachment,
        idUser: suite.testUser,
        clientId: CLIENT,
        pathname: said.pathname,
        contentType: "image/png",
        byteSize: 12,
      };
      mock.timers.enable({ apis: ["Date"], now: Date.now() - 11 * 60 * 1000 });
      const old = signUploadLink(signed);
      mock.timers.reset();
      const stranger = signUploadLink({
        ...signed,
        clientId:
          "https://claude.ai/storyteller-test-fixtures/mcp-upload-tests/never-connected.json",
      });

      const replies = [
        await send(`${moved}.${mac}`, 12),
        await send("not-a-link", 12),
        await send(old, 12),
        await send(stranger, 12),
      ];

      expect(replies.map((reply) => reply.status)).toEqual([404, 404, 404, 401]);
      expect(put.mock.callCount()).toBe(0);
      expect((await row(started.idAttachment)).status).toBe("UPLOADING");
    });

    it("marks the upload as failed when the file cannot be stored", async () => {
      const started = await done<Started>("start_upload", picture());
      // The route logs the failure it was given; the log is not this test's to read.
      const logged = mock.method(console, "error", () => {});
      put.mock.mockImplementationOnce(async () => {
        throw new Error("the store is away");
      });

      const response = await send(linkOf(started), 12);
      logged.mock.restore();

      expect(response.status).toBe(502);
      expect((await row(started.idAttachment)).status).toBe("ERROR");
    });

    it("gives the picture to the holder named, and not to the scene at the table", async () => {
      const scene = await fixture.sceneIn("PENDING", "Scene taking an upload");
      const started = await done<Started>(
        "start_upload",
        picture({ attachTo: { kind: "STORY_SCENE", id: scene } }),
      );
      expect(await usesOf(started.idAttachment)).toMatchObject([
        { kind: "STORY_SCENE", idExternal: scene },
      ]);

      await fixture.openSession(fixture.mine, fixture.scene);
      const atTable = await call(
        "start_upload",
        picture({ attachTo: { kind: "STORY_SCENE", id: fixture.scene } }),
      );
      await fixture.clearSessions();

      expect(atTable.refusal).toEqual(expect.any(String));
    });
  });

  describe("a larger file, by script", () => {
    const large = () => picture({ fileName: "fixture-big.png", byteSize: 6 * 1024 * 1024 });

    it("answers with a Blob token for that one path, type and size", async () => {
      const started = await done<Started>("start_upload", large());

      expect(started.how).toBe("script");
      expect(started.script).toContain("blob-client-token");
      expect(clientToken.mock.calls[0].arguments[0]).toMatchObject({
        pathname: `uploads/${suite.testUser}/fixture-big.png`,
        allowedContentTypes: ["image/png"],
        maximumSizeInBytes: 6 * 1024 * 1024,
        addRandomSuffix: true,
      });
      expect((await row(started.idAttachment)).status).toBe("UPLOADING");
    });

    it("finishes with the address of a file in the caller's own folder, once", async () => {
      const { idAttachment } = await done<Started>("start_upload", large());
      const finish = { idStory: fixture.mine, idAttachment };
      const mine = `${STORE}/uploads/${suite.testUser}/fixture-big-x1.png`;

      await refused("finish_upload", {
        ...finish,
        url: `${STORE}/uploads/${fixture.otherUser}/fixture-big-x1.png`,
      });
      await refused("finish_upload", { ...finish, url: "https://example.com/elsewhere.png" });
      await refused("finish_upload", finish);
      expect((await row(idAttachment)).status).toBe("UPLOADING");

      // The store is asked for the file's first bytes, and only at that address.
      const fetched = mock.method(globalThis, "fetch", async () => new Response(file(12)));
      await done("finish_upload", { ...finish, url: mine });
      expect(fetched.mock.calls.map((one) => one.arguments[0])).toEqual([mine]);
      fetched.mock.restore();
      expect(await row(idAttachment)).toMatchObject({ status: "READY", url: mine });

      await refused("finish_upload", { ...finish, url: mine.replace("x1", "x2") });
      expect((await row(idAttachment)).url).toBe(mine);
    });

    it("marks as failed a file the script sent that is not the type it was started as", async () => {
      const { idAttachment } = await done<Started>("start_upload", large());
      const url = `${STORE}/uploads/${suite.testUser}/fixture-big-x3.png`;
      const fetched = mock.method(globalThis, "fetch", async () => new Response(file(12, false)));

      await refused("finish_upload", { idStory: fixture.mine, idAttachment, url });
      fetched.mock.restore();

      expect(await row(idAttachment)).toMatchObject({ status: "ERROR", url: null });
    });

    it("marks an upload that could not be sent as failed", async () => {
      const { idAttachment } = await done<Started>("start_upload", large());

      await done("finish_upload", { idStory: fixture.mine, idAttachment, failed: true });

      expect((await row(idAttachment)).status).toBe("ERROR");
    });
  });

  describe("what start_upload refuses", () => {
    it("makes no row for a file the browser's upload would not take", async () => {
      const before = await db
        .select({ id: tables.attachments.idAttachment })
        .from(tables.attachments)
        .where(eq(tables.attachments.idStory, fixture.mine));

      await refused("start_upload", picture({ contentType: "application/pdf" }));
      await refused("start_upload", picture({ fileName: "fixture.pdf" }));
      await refused("start_upload", picture({ contentType: "text/html" }));
      await refused("start_upload", picture({ byteSize: 11 * 1024 * 1024 }));
      await refused("start_upload", picture({ fileName: "avatar/fixture-map.png" }));
      await refused("start_upload", picture({ fileName: "..\\fixture-map.png" }));
      await refused(
        "start_upload",
        picture({
          fileName: "fixture.pdf",
          contentType: "application/pdf",
          attachTo: { kind: "ELEMENT", id: fixture.abbey },
        }),
      );
      await refused(
        "start_upload",
        picture({
          fileName: "fixture.mp3",
          contentType: "audio/mpeg",
          attachTo: { kind: "ELEMENT", id: fixture.abbey },
        }),
      );

      const now = await db
        .select({ id: tables.attachments.idAttachment })
        .from(tables.attachments)
        .where(eq(tables.attachments.idStory, fixture.mine));
      expect(now).toEqual(before);
    });

    it("makes no row in, or for a holder of, another storyteller's story", async () => {
      await refused("start_upload", picture({ idStory: fixture.theirs }));
      await refused(
        "start_upload",
        picture({ attachTo: { kind: "STORY_SCENE", id: fixture.theirScene } }),
      );

      const theirs = await db
        .select({ id: tables.attachments.idAttachment })
        .from(tables.attachments)
        .where(eq(tables.attachments.idStory, fixture.theirs));
      expect(theirs).toEqual([]);
      expect(
        await db
          .select()
          .from(tables.attachmentUses)
          .where(
            and(
              eq(tables.attachmentUses.kind, "STORY_SCENE"),
              eq(tables.attachmentUses.idExternal, fixture.theirScene),
            ),
          ),
      ).toEqual([]);
    });
  });

  describe("update_file", () => {
    it("renames a file, replaces its tags and makes it a resource the players see", async () => {
      const file = await readyFile("fixture-handout.png");

      await done("update_file", {
        idStory: fixture.mine,
        idAttachment: file,
        fileName: "  The handout.png ",
        tags: ["Map", "map", "handout"],
        resource: { storyResource: true, sharedWithPlayers: true },
      });

      expect(await row(file)).toMatchObject({
        fileName: "The handout.png",
        tags: ["map", "handout"],
        storyResource: true,
        sharedWithPlayers: true,
      });
    });

    it("gives a picture to a scene, makes it the scene's cover, and stops it being one", async () => {
      const file = await readyFile("fixture-scene-picture.png");
      const scene = await fixture.sceneIn("PENDING", "Scene given a picture");
      const holder = { kind: "STORY_SCENE", id: scene };
      const update = { idStory: fixture.mine, idAttachment: file, holder };
      const covers = async () =>
        (await usesOf(file)).map((use) => [use.kind, use.tags.includes("cover")]);

      await done("update_file", { ...update, attach: true });
      expect(await covers()).toEqual([["STORY_SCENE", false]]);

      await done("update_file", { ...update, cover: true });
      expect(await covers()).toEqual([["STORY_SCENE", true]]);

      await done("update_file", { ...update, cover: false });
      expect(await covers()).toEqual([["STORY_SCENE", false]]);
    });

    it("writes nothing when one part of the change is refused", async () => {
      const file = await readyFile("fixture-untouched.png");
      const pdf = await readyFile("fixture-book.pdf", "application/pdf");
      const update = { idStory: fixture.mine, idAttachment: file };
      const scene = { kind: "STORY_SCENE", id: fixture.scene };

      await refused("update_file", update);
      await refused("update_file", { ...update, fileName: "New name.png", tags: ["cover"] });
      await refused("update_file", { ...update, fileName: "New name.png", attach: true });
      await refused("update_file", {
        ...update,
        fileName: "New name.png",
        holder: { kind: "STORY_SCENE", id: fixture.theirScene },
        attach: true,
      });
      await refused("update_file", { ...update, fileName: "New name.png", soundOf: fixture.zed });
      await refused("update_file", { ...update, idAttachment: pdf, holder: scene, cover: true });

      expect(await row(file)).toMatchObject({ fileName: "fixture-untouched.png", tags: [] });
      expect(await usesOf(pdf)).toEqual([]);
    });

    it("refuses a file of another storyteller's story", async () => {
      const [theirs] = await db
        .insert(tables.attachments)
        .values({
          status: "READY",
          url: "https://example.com/theirs.png",
          fileName: "theirs.png",
          idStory: fixture.theirs,
          idCreatedByUser: fixture.otherUser,
        })
        .returning({ id: tables.attachments.idAttachment });

      await refused("update_file", {
        idStory: fixture.mine,
        idAttachment: theirs.id,
        tags: ["mine-now"],
      });
      await refused("update_file", {
        idStory: fixture.theirs,
        idAttachment: theirs.id,
        tags: ["mine-now"],
      });

      expect((await row(theirs.id)).tags).toEqual([]);
    });
  });
});
