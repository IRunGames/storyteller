// The MCP delete tool through the endpoint, against the real database;
// skipped when DATABASE_URL is unset. Two test users each tell a story and
// each has the app connected. A delete is asked for, then confirmed,
// declined, or sent back with a state that was changed or was someone
// else's, and the rows are read to see what is left.
import { after, before, beforeEach, describe, it } from "node:test";
import { expect } from "expect";
import { and, eq, inArray } from "drizzle-orm";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";
import {
  connectApp,
  legacyToolRequest,
  mintToken,
  removeMcpClient,
  toolReply,
  toolRequest,
  type ToolReply,
  type ToolRequestExtras,
} from "@/test/mcp";
import {
  makeSceneFixture,
  mockPublishing,
  publishMocks,
  type SceneFixture,
} from "@/test/scene-fixtures";
import { USER_TYPES } from "@/lib/user-types";

const TEST_USER_EMAIL = "api-mcp-deletes@example.test";
const CLIENT = "https://claude.ai/storyteller-test-fixtures/mcp-delete-tests/client.json";
const OTHER_CLIENT = "https://claude.ai/storyteller-test-fixtures/mcp-delete-tests/other.json";

/** An app that can put a question to the person. */
const ASKS = { capabilities: { elicitation: {} } };
const YES = { action: "accept", content: { confirm: true } } as const;

let POST: typeof import("../route").POST;
let db: Db;
let tables: Tables;
let fixture: SceneFixture;
let token = "";
let theirToken = "";

describeWithDb("the MCP delete tool", { email: TEST_USER_EMAIL }, (suite) => {
  async function call(
    args: Record<string, unknown>,
    extras: ToolRequestExtras = ASKS,
    as = token,
  ): Promise<ToolReply> {
    return toolReply(await POST(toolRequest(as, "delete", args, {}, extras)));
  }

  /** Asks for a delete and answers the question: the reply to the second call. */
  async function answered(
    args: Record<string, unknown>,
    confirm: ToolRequestExtras["confirm"] = YES,
  ): Promise<ToolReply> {
    const first = await call(args);
    expect([first.refusal, first.data]).toEqual([undefined, undefined]);
    return call(args, { ...ASKS, confirm, requestState: first.ask!.requestState });
  }

  const exists = async (table: "storyScenes" | "elements" | "storySessions", id: number) => {
    const column = {
      storyScenes: tables.storyScenes.idStoryScene,
      elements: tables.elements.idElement,
      storySessions: tables.storySessions.idStorySession,
    }[table];
    return (await db.select({ id: column }).from(tables[table]).where(eq(column, id))).length === 1;
  };

  async function sceneWith(title: string, ...idElements: number[]): Promise<number> {
    const scene = await fixture.sceneIn("PENDING", title);
    if (idElements.length > 0) {
      await db.insert(tables.sceneElements).values(
        idElements.map((idElement) => ({
          idStoryScene: scene,
          idElement,
          idCreatedByUser: suite.testUser,
        })),
      );
    }
    return scene;
  }

  async function elementNamed(name: string): Promise<number> {
    const [row] = await db
      .insert(tables.elements)
      .values({ idStory: fixture.mine, kind: "THING", name, idCreatedByUser: suite.testUser })
      .returning({ id: tables.elements.idElement });
    return row.id;
  }

  async function fileNamed(fileName: string): Promise<number> {
    const [row] = await db
      .insert(tables.attachments)
      .values({
        status: "READY",
        url: `https://example.com/${fileName}`,
        fileName,
        idStory: fixture.mine,
        idCreatedByUser: suite.testUser,
      })
      .returning({ id: tables.attachments.idAttachment });
    return row.id;
  }

  before(async () => {
    ({ db, tables } = suite);
    // What a delete tells the tables goes nowhere in a test.
    mockPublishing(publishMocks());
    await removeMcpClient(db, tables, CLIENT);
    await removeMcpClient(db, tables, OTHER_CLIENT);
    ({ POST } = await import("../route"));
    fixture = await makeSceneFixture(suite, "MCP deletes fixture");
    await db
      .update(tables.user)
      .set({ idUserType: USER_TYPES.paidStoryteller })
      .where(inArray(tables.user.id, [suite.testUser, fixture.otherUser]));
    await connectApp(db, tables, suite.testUser, CLIENT);
    await connectApp(db, tables, suite.testUser, OTHER_CLIENT);
    await connectApp(db, tables, fixture.otherUser, CLIENT);
    token = await mintToken({ idUser: suite.testUser, clientId: CLIENT });
    theirToken = await mintToken({ idUser: fixture.otherUser, clientId: CLIENT });
  });

  beforeEach(() => {
    // No browser session: the tool acts for the token's user or for nobody.
    suite.caller = "";
  });

  after(async () => {
    if (!db) return;
    if (fixture) {
      const stories = [fixture.mine, fixture.theirs];
      await db.delete(tables.hands).where(inArray(tables.hands.idStory, stories));
      await db.delete(tables.attachments).where(inArray(tables.attachments.idStory, stories));
    }
    await fixture?.remove();
    await removeMcpClient(db, tables, CLIENT);
    await removeMcpClient(db, tables, OTHER_CLIENT);
  });

  describe("asking first", () => {
    it("asks the person, naming what goes with the row, and deletes nothing", async () => {
      const scene = await sceneWith("Scene to ask about", fixture.abbey, fixture.zed);

      const reply = await call({ idStory: fixture.mine, what: "scene", id: scene });

      expect(reply.ask?.message).toContain("Scene to ask about");
      expect(reply.ask?.message).toContain("2 elements");
      expect(reply.ask?.requestState).toEqual(expect.any(String));
      expect(await exists("storyScenes", scene)).toBe(true);
    });

    it("deletes on the person's yes, and what goes with the row goes", async () => {
      const scene = await sceneWith("Scene to delete", fixture.abbey);

      const reply = await answered({ idStory: fixture.mine, what: "scene", id: scene });

      expect(reply.data).toEqual({ deleted: true });
      expect(await exists("storyScenes", scene)).toBe(false);
      expect(await fixture.linksOf(scene)).toEqual([]);
      expect(await exists("elements", fixture.abbey)).toBe(true);
    });

    it("deletes nothing when the person says no, declines or closes the question", async () => {
      const scene = await sceneWith("Scene to keep");
      const args = { idStory: fixture.mine, what: "scene", id: scene };

      const no = await answered(args, { action: "accept", content: { confirm: false } });
      const declined = await answered(args, { action: "decline" });
      const cancelled = await answered(args, { action: "cancel" });

      expect([no.data, declined.data, cancelled.data]).toEqual([
        expect.objectContaining({ deleted: false }),
        expect.objectContaining({ deleted: false }),
        expect.objectContaining({ deleted: false }),
      ]);
      expect(await exists("storyScenes", scene)).toBe(true);
    });

    it("asks again when a yes arrives with no state, and deletes nothing", async () => {
      const scene = await sceneWith("Scene with a bare yes");

      const reply = await call(
        { idStory: fixture.mine, what: "scene", id: scene },
        { ...ASKS, confirm: YES },
      );

      expect(reply.ask?.requestState).toEqual(expect.any(String));
      expect(await exists("storyScenes", scene)).toBe(true);
    });

    it("says the row is gone when a confirmed delete is sent again", async () => {
      const scene = await sceneWith("Scene deleted once");
      const args = { idStory: fixture.mine, what: "scene", id: scene };
      const first = await call(args);
      const extras = { ...ASKS, confirm: YES, requestState: first.ask!.requestState };

      const once = await call(args, extras);
      const twice = await call(args, extras);

      expect(once.data).toEqual({ deleted: true });
      expect(twice.refusal).toEqual(expect.any(String));
    });
  });

  describe("an app that cannot ask", () => {
    it("is refused, whether it says so or arrives on the older protocol", async () => {
      const scene = await sceneWith("Scene of an app that cannot ask");
      const args = { idStory: fixture.mine, what: "scene", id: scene };

      const silent = await call(args, { capabilities: {} });
      const linkOnly = await call(args, { capabilities: { elicitation: { url: {} } } });
      const legacy = await toolReply(await POST(legacyToolRequest(token, "delete", args)));

      expect(silent.refusal).toEqual(expect.any(String));
      expect(linkOnly.refusal).toBe(silent.refusal);
      expect(legacy.refusal).toBe(silent.refusal);
      expect(await exists("storyScenes", scene)).toBe(true);
    });
  });

  describe("a state that is not the one handed out", () => {
    it("refuses a state that was changed", async () => {
      const scene = await sceneWith("Scene with a changed state");
      const args = { idStory: fixture.mine, what: "scene", id: scene };
      const { requestState } = (await call(args)).ask!;
      const changed = requestState.slice(0, -2) + (requestState.endsWith("AA") ? "BB" : "AA");

      const reply = await call(args, { ...ASKS, confirm: YES, requestState: changed });

      expect(reply.data).toBeUndefined();
      expect(reply.refusal).toEqual(expect.any(String));
      expect(await exists("storyScenes", scene)).toBe(true);
    });

    it("refuses a yes given for one row when it is sent for another", async () => {
      const asked = await sceneWith("Scene that was asked about");
      const other = await sceneWith("Scene that was not");
      const { requestState } = (await call({ idStory: fixture.mine, what: "scene", id: asked }))
        .ask!;

      const reply = await call(
        { idStory: fixture.mine, what: "scene", id: other },
        { ...ASKS, confirm: YES, requestState },
      );

      expect(reply.refusal).toEqual(expect.any(String));
      expect(await exists("storyScenes", asked)).toBe(true);
      expect(await exists("storyScenes", other)).toBe(true);
    });

    it("refuses a state handed to another person, or to the same person's other app", async () => {
      const scene = await sceneWith("Scene with a borrowed state");
      const args = { idStory: fixture.mine, what: "scene", id: scene };
      const theirs = await call(
        { idStory: fixture.theirs, what: "scene", id: fixture.theirScene },
        ASKS,
        theirToken,
      );
      const otherApp = await mintToken({ idUser: suite.testUser, clientId: OTHER_CLIENT });
      const mine = await call(args, ASKS, otherApp);

      const borrowed = await call(args, {
        ...ASKS,
        confirm: YES,
        requestState: theirs.ask!.requestState,
      });
      const crossed = await call(args, {
        ...ASKS,
        confirm: YES,
        requestState: mine.ask!.requestState,
      });

      expect([borrowed.data, crossed.data]).toEqual([undefined, undefined]);
      expect(borrowed.refusal).toEqual(expect.any(String));
      expect(crossed.refusal).toEqual(expect.any(String));
      expect(await exists("storyScenes", scene)).toBe(true);
    });
  });

  describe("what may be deleted", () => {
    it("deletes a session and leaves its scenes in the story", async () => {
      const [session] = await db
        .insert(tables.storySessions)
        .values({ idStory: fixture.mine, status: "DONE", idCreatedByUser: suite.testUser })
        .returning({ id: tables.storySessions.idStorySession });
      const scene = await sceneWith("Scene of a deleted session");
      await db
        .update(tables.storyScenes)
        .set({ idStorySession: session.id })
        .where(eq(tables.storyScenes.idStoryScene, scene));

      const reply = await answered({ idStory: fixture.mine, what: "session", id: session.id });

      expect(reply.data).toEqual({ deleted: true });
      expect(await exists("storySessions", session.id)).toBe(false);
      expect((await fixture.sceneRow(scene)).idStorySession).toBeNull();
    });

    it("deletes an element, and it comes out of its scenes", async () => {
      const element = await elementNamed("Element to delete");
      const scene = await sceneWith("Scene losing an element", element, fixture.abbey);

      const reply = await answered({ idStory: fixture.mine, what: "element", id: element });

      expect(reply.data).toEqual({ deleted: true });
      expect(await exists("elements", element)).toBe(false);
      expect((await fixture.linksOf(scene)).map((link) => link.idElement)).toEqual([fixture.abbey]);
    });

    it("takes a placement out of its scene and leaves the element", async () => {
      const scene = await sceneWith("Scene losing a placement", fixture.lantern);
      const placement = await fixture.linkOf(scene, fixture.lantern);

      const reply = await answered({
        idStory: fixture.mine,
        what: "placement",
        placement: { idStoryScene: scene, idSceneElement: placement },
      });

      expect(reply.data).toEqual({ deleted: true });
      expect(await fixture.linksOf(scene)).toEqual([]);
      expect(await exists("elements", fixture.lantern)).toBe(true);
    });

    it("deletes a hand of an element", async () => {
      const [hand] = await db
        .insert(tables.hands)
        .values({ idStory: fixture.mine, name: "Hand to delete", idElement: fixture.zed })
        .returning({ id: tables.hands.idHand });

      const reply = await answered({
        idStory: fixture.mine,
        what: "hand",
        id: hand.id,
        holder: { kind: "ELEMENT", id: fixture.zed },
      });

      expect(reply.data).toEqual({ deleted: true });
      expect(await db.select().from(tables.hands).where(eq(tables.hands.idHand, hand.id))).toEqual(
        [],
      );
    });

    it("takes a file off a scene and leaves the file, then deletes the file", async () => {
      const file = await fileNamed("fixture-delete-map.jpg");
      const scene = await sceneWith("Scene with a file");
      await db
        .insert(tables.attachmentUses)
        .values({ idAttachment: file, kind: "STORY_SCENE", idExternal: scene, tags: [] });
      const uses = () =>
        db
          .select({ kind: tables.attachmentUses.kind })
          .from(tables.attachmentUses)
          .where(
            and(
              eq(tables.attachmentUses.idAttachment, file),
              eq(tables.attachmentUses.kind, "STORY_SCENE"),
            ),
          );
      const rows = () =>
        db.select().from(tables.attachments).where(eq(tables.attachments.idAttachment, file));

      const off = await answered({
        idStory: fixture.mine,
        what: "file-on-holder",
        id: file,
        holder: { kind: "STORY_SCENE", id: scene },
      });
      expect(off.data).toEqual({ deleted: true });
      expect(await uses()).toEqual([]);
      expect(await rows()).toHaveLength(1);

      const deleted = await answered({ idStory: fixture.mine, what: "file", id: file });
      expect(deleted.data).toEqual({ deleted: true });
      expect(await rows()).toEqual([]);
    });
  });

  describe("what may not", () => {
    it("refuses another storyteller's rows before asking anything", async () => {
      const theirs = await call({
        idStory: fixture.theirs,
        what: "scene",
        id: fixture.theirScene,
      });
      const crossed = await call({ idStory: fixture.mine, what: "scene", id: fixture.theirScene });

      expect([theirs.ask, crossed.ask]).toEqual([undefined, undefined]);
      expect(theirs.refusal).toEqual(expect.any(String));
      expect(crossed.refusal).toEqual(expect.any(String));
      expect(await exists("storyScenes", fixture.theirScene)).toBe(true);
    });

    it("refuses the scene at the table and what is placed in it", async () => {
      const placement = await fixture.linkOf(fixture.scene, fixture.abbey);
      const [hand] = await db
        .insert(tables.hands)
        .values({ idStory: fixture.mine, name: "Hand at the table", idElement: fixture.abbey })
        .returning({ id: tables.hands.idHand });
      await fixture.openSession(fixture.mine, fixture.scene);
      const mine = { idStory: fixture.mine };

      const replies = [
        await call({ ...mine, what: "scene", id: fixture.scene }),
        await call({ ...mine, what: "element", id: fixture.abbey }),
        await call({
          ...mine,
          what: "placement",
          placement: { idStoryScene: fixture.scene, idSceneElement: placement },
        }),
        // A hand of an element placed there is on the players' screens too.
        await call({
          ...mine,
          what: "hand",
          id: hand.id,
          holder: { kind: "ELEMENT", id: fixture.abbey },
        }),
      ];
      await fixture.clearSessions();

      expect(replies.map((reply) => reply.ask)).toEqual(replies.map(() => undefined));
      expect(new Set(replies.map((reply) => reply.refusal)).size).toBe(1);
      expect(await exists("storyScenes", fixture.scene)).toBe(true);
      expect(await exists("elements", fixture.abbey)).toBe(true);
      expect(
        await db.select().from(tables.hands).where(eq(tables.hands.idHand, hand.id)),
      ).toHaveLength(1);
    });
  });
});
