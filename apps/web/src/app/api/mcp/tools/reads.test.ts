// The MCP read tools through the endpoint, against the real database;
// skipped when DATABASE_URL is unset. Two test users each tell a story; the
// app is connected to the first, and every tool is asked for the first's
// own rows and then for the second's.
import { after, before, beforeEach, it } from "node:test";
import { expect } from "expect";
import { eq, inArray } from "drizzle-orm";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";
import {
  connectApp,
  mintToken,
  removeMcpClient,
  toolReply,
  toolRequest,
  type ToolReply,
} from "@/test/mcp";
import { makeSceneFixture, type SceneFixture } from "@/test/scene-fixtures";
import { USER_TYPES } from "@/lib/user-types";

const TEST_USER_EMAIL = "api-mcp-reads@example.test";
const CLIENT = "https://claude.ai/storyteller-test-fixtures/mcp-read-tests/client.json";

let POST: typeof import("../route").POST;
let db: Db;
let tables: Tables;
let fixture: SceneFixture;
let token = "";
let session = 0;
let theirSession = 0;
let theirElement = 0;
let file = 0;

describeWithDb("the MCP read tools", { email: TEST_USER_EMAIL }, (suite) => {
  async function call(tool: string, args: Record<string, unknown> = {}): Promise<ToolReply> {
    return toolReply(await POST(toolRequest(token, tool, args)));
  }

  /** The reply's data, having checked the tool answered rather than refused. */
  async function read<T = Record<string, unknown>>(
    tool: string,
    args: Record<string, unknown> = {},
  ): Promise<T> {
    const reply = await call(tool, args);
    expect([tool, reply.refusal]).toEqual([tool, undefined]);
    return reply.data as T;
  }

  /** That the tool turned the call down in words, and read nothing. */
  async function expectRefused(tool: string, args: Record<string, unknown>) {
    const reply = await call(tool, args);
    expect([tool, reply.data]).toEqual([tool, undefined]);
    expect(reply.refusal).toEqual(expect.any(String));
  }

  before(async () => {
    ({ db, tables } = suite);
    await removeMcpClient(db, tables, CLIENT);
    ({ POST } = await import("../route"));
    await db
      .update(tables.user)
      .set({ idUserType: USER_TYPES.paidStoryteller })
      .where(eq(tables.user.id, suite.testUser));
    await connectApp(db, tables, suite.testUser, CLIENT);
    token = await mintToken({ idUser: suite.testUser, clientId: CLIENT, scope: "stories:read" });

    fixture = await makeSceneFixture(suite, "MCP reads fixture");
    const sessions = await db
      .insert(tables.storySessions)
      .values([
        {
          idStory: fixture.mine,
          status: "DONE",
          title: "Fixture sitting",
          summary: "What the fixture sitting was about.",
          idCreatedByUser: suite.testUser,
        },
        { idStory: fixture.theirs, status: "DONE", idCreatedByUser: fixture.otherUser },
      ])
      .returning({ id: tables.storySessions.idStorySession });
    [session, theirSession] = sessions.map((row) => row.id);
    await db
      .update(tables.storyScenes)
      .set({ idStorySession: session, sceneDescription: "Fog on the fixture docks." })
      .where(eq(tables.storyScenes.idStoryScene, fixture.scene));
    const [element] = await db
      .insert(tables.elements)
      .values({
        idStory: fixture.theirs,
        kind: "PERSON",
        name: "Fixture stranger",
        idCreatedByUser: fixture.otherUser,
      })
      .returning({ id: tables.elements.idElement });
    theirElement = element.id;
    const [attachment] = await db
      .insert(tables.attachments)
      .values({
        status: "READY",
        url: "https://example.com/fixture-map.jpg",
        fileName: "fixture-map.jpg",
        idStory: fixture.mine,
        idCreatedByUser: suite.testUser,
      })
      .returning({ id: tables.attachments.idAttachment });
    file = attachment.id;
    await db.insert(tables.attachmentUses).values({
      idAttachment: file,
      kind: "STORY_SCENE",
      idExternal: fixture.scene,
      tags: [],
    });
    await db.insert(tables.chats).values([
      {
        idStory: fixture.mine,
        idStoryScene: fixture.scene,
        chatText: "said on the fixture docks",
        idCreatedByUser: suite.testUser,
      },
      {
        idStory: fixture.theirs,
        idStoryScene: fixture.theirScene,
        chatText: "said at their table",
        idCreatedByUser: fixture.otherUser,
      },
    ]);
  });

  beforeEach(() => {
    // No browser session: the tools act for the token's user or for nobody.
    suite.caller = "";
  });

  after(async () => {
    if (!db) return;
    if (file) await db.delete(tables.attachments).where(eq(tables.attachments.idAttachment, file));
    await fixture?.remove();
    await removeMcpClient(db, tables, CLIENT);
  });

  it("list_stories lists the caller's stories and nobody else's", async () => {
    const stories = await read<{ idStory: number }[]>("list_stories");

    const ids = stories.map((story) => story.idStory);
    expect(ids).toContain(fixture.mine);
    expect(ids).not.toContain(fixture.theirs);
  });

  it("get_story reads the story with its counts and statuses", async () => {
    const story = await read<{
      counts: { sessions: number; scenes: number; elements: Record<string, number> };
      statuses: Record<string, unknown[]>;
    }>("get_story", { idStory: fixture.mine });

    expect(story).toMatchObject({ idStory: fixture.mine, title: "MCP reads fixture — mine" });
    expect(story.counts).toMatchObject({
      sessions: 1,
      scenes: 1,
      elements: { PLACE: 1, PERSON: 1, THING: 1 },
    });
    expect(story.statuses.story_scenes.length).toBeGreaterThan(0);
    await expectRefused("get_story", { idStory: fixture.theirs });
  });

  it("get_stat_block_template says what a system's block takes, with an example to copy", async () => {
    type Systems = { statBlockSystems: { systems: { idSystem: number }[] } };
    const story = await read<Systems>("get_story", { idStory: fixture.mine });
    const [system] = story.statBlockSystems.systems;
    // Every game system is a seeded row, so its id is below zero.
    expect(system.idSystem).toBeLessThan(0);

    const template = await read<{
      groups: { name: string; stats: { name: string; takes: string }[] }[];
      example: Record<string, unknown>;
    }>("get_stat_block_template", { idStory: fixture.mine, idSystem: system.idSystem });

    expect(template.groups.length).toBeGreaterThan(0);
    expect(Object.keys(template.example)).toEqual(template.groups.map((group) => group.name));
    await expectRefused("get_stat_block_template", { idStory: fixture.mine, idSystem: 2_000_000 });
    await expectRefused("get_stat_block_template", {
      idStory: fixture.theirs,
      idSystem: system.idSystem,
    });
  });

  it("list_sessions lists the story's sessions a page at a time", async () => {
    const sessions = await read<{ rows: unknown[] }>("list_sessions", { idStory: fixture.mine });

    expect(sessions).toMatchObject({
      rows: [{ idStorySession: session, title: "Fixture sitting" }],
      hasMore: false,
      nextOffset: null,
    });
    expect(await read("list_sessions", { idStory: fixture.mine, offset: 1 })).toMatchObject({
      rows: [],
    });
    await expectRefused("list_sessions", { idStory: fixture.theirs });
  });

  it("get_session reads the session's text and its scenes", async () => {
    const detail = await read("get_session", { idStorySession: session });

    expect(detail).toMatchObject({
      idStorySession: session,
      idStory: fixture.mine,
      title: "Fixture sitting",
      summary: "What the fixture sitting was about.",
      notes: null,
      playersCanWrite: { fields: ["notes", "lingeringQuestions"] },
      scenes: [{ idStoryScene: fixture.scene, idStorySession: session }],
    });
    await expectRefused("get_session", { idStorySession: theirSession });
  });

  it("list_scenes lists the story's scenes, and searches them", async () => {
    const all = await read("list_scenes", { idStory: fixture.mine });
    expect(all).toMatchObject({ rows: [{ idStoryScene: fixture.scene }], hasMore: false });

    expect(
      await read("list_scenes", { idStory: fixture.mine, query: "no such words" }),
    ).toMatchObject({ rows: [] });
    await expectRefused("list_scenes", { idStory: fixture.theirs });
  });

  it("get_scene reads the scene's text and what is placed in it", async () => {
    await db
      .update(tables.storyScenes)
      .set({ notes: "Fixture notes on the docks." })
      .where(eq(tables.storyScenes.idStoryScene, fixture.scene));

    const scene = await read<{
      placements: { idSceneElement?: number; idElement: number; name: string }[];
    }>("get_scene", { idStoryScene: fixture.scene });

    expect(scene).toMatchObject({
      idStoryScene: fixture.scene,
      idStory: fixture.mine,
      description: "Fog on the fixture docks.",
      notes: "Fixture notes on the docks.",
      idStorySession: session,
      locked: false,
      atTheTable: false,
      playersCanWrite: { fields: ["description", "notes"] },
    });
    // Each placement carries its element's true name, apart from what the table shows.
    expect(scene.placements.find((one) => one.idElement === fixture.zed)?.name).toBe("Fixture Zed");
    expect(scene.placements.map((placement) => placement.idElement).sort()).toEqual(
      [fixture.abbey, fixture.zed].sort(),
    );
    expect(scene.placements.map((placement) => placement.idSceneElement).sort()).toEqual(
      [
        await fixture.linkOf(fixture.scene, fixture.abbey),
        await fixture.linkOf(fixture.scene, fixture.zed),
      ].sort(),
    );
    await expectRefused("get_scene", { idStoryScene: fixture.theirScene });
  });

  it("list_elements lists a kind's elements, as many at a time as asked for", async () => {
    const things = await read("list_elements", { idStory: fixture.mine, kind: "THING" });
    expect(things).toMatchObject({ rows: [{ idElement: fixture.lantern }], hasMore: false });

    const made = await db
      .insert(tables.elements)
      .values(
        Array.from({ length: 12 }, (_, index) => ({
          idStory: fixture.mine,
          kind: "OTHER" as const,
          name: `Fixture other ${String(index).padStart(2, "0")}`,
          idCreatedByUser: suite.testUser,
          idUpdatedByUser: suite.testUser,
        })),
      )
      .returning({ id: tables.elements.idElement });
    type Rows = { rows: { name: string }[]; hasMore: boolean; nextOffset: number | null };
    const first = await read<Rows>("list_elements", {
      idStory: fixture.mine,
      kind: "OTHER",
      limit: 11,
    });
    expect(first.rows).toHaveLength(11);
    expect(first).toMatchObject({ hasMore: true, nextOffset: 11 });
    const rest = await read<Rows>("list_elements", {
      idStory: fixture.mine,
      kind: "OTHER",
      limit: 11,
      offset: 11,
    });
    expect(rest.rows.map((row) => row.name)).toEqual(["Fixture other 11"]);
    expect(rest).toMatchObject({ hasMore: false, nextOffset: null });
    await db.delete(tables.elements).where(
      inArray(
        tables.elements.idElement,
        made.map((row) => row.id),
      ),
    );

    await expectRefused("list_elements", { idStory: fixture.theirs, kind: "PERSON" });
  });

  it("get_element reads the element, and more of it only when asked", async () => {
    const alone = await read<Record<string, unknown>>("get_element", {
      idStory: fixture.mine,
      idElement: fixture.zed,
    });
    expect(alone).toMatchObject({
      element: { idElement: fixture.zed, name: "Fixture Zed", title: "Harbourmaster" },
      playersCanWrite: { fields: ["notes"] },
    });
    for (const extra of ["placement", "statBlocks", "hands", "handTemplates", "scenes"]) {
      expect(alone).not.toHaveProperty(extra);
    }

    const placement = {
      idStoryScene: fixture.scene,
      idSceneElement: await fixture.linkOf(fixture.scene, fixture.zed),
    };
    const placed = await read("get_element", {
      idStory: fixture.mine,
      idElement: fixture.zed,
      placement,
      include: ["statBlocks", "hands", "handTemplates", "scenes"],
    });
    expect(placed).toMatchObject({
      placement: { idSceneElement: placement.idSceneElement, statBlocks: [], hands: [] },
      statBlocks: [],
      scenes: [{ idStoryScene: fixture.scene }],
      handTemplates: [],
    });

    // A placement of another element is not this element's.
    await expectRefused("get_element", {
      idStory: fixture.mine,
      idElement: fixture.zed,
      placement: {
        idStoryScene: fixture.scene,
        idSceneElement: await fixture.linkOf(fixture.scene, fixture.abbey),
      },
    });
    await expectRefused("get_element", { idStory: fixture.theirs, idElement: theirElement });
    // Another storyteller's element asked for as one of the caller's own story's.
    await expectRefused("get_element", { idStory: fixture.mine, idElement: theirElement });
  });

  it("list_files lists the story's files, or one holder's", async () => {
    const all = await read<{ rows: { idAttachment: number }[]; resources: unknown[] }>(
      "list_files",
      { idStory: fixture.mine },
    );
    expect(all.rows.map((listed) => listed.idAttachment)).toEqual([file]);
    expect(all).toMatchObject({ hasMore: false, nextOffset: null });
    expect(all.resources).toEqual(expect.any(Array));

    const ofScene = await read<{ rows: { idAttachment: number }[] }>("list_files", {
      idStory: fixture.mine,
      holder: { kind: "STORY_SCENE", id: fixture.scene },
    });
    expect(ofScene.rows.map((listed) => listed.idAttachment)).toEqual([file]);

    const none = await read<{ rows: unknown[] }>("list_files", {
      idStory: fixture.mine,
      query: "no such words",
    });
    expect(none.rows).toEqual([]);
    expect(
      (await read<{ rows: unknown[] }>("list_files", { idStory: fixture.mine, offset: 1 })).rows,
    ).toEqual([]);

    // Another storyteller's scene named as a holder in the caller's story.
    const theirs = await read<{ rows: unknown[] }>("list_files", {
      idStory: fixture.mine,
      holder: { kind: "STORY_SCENE", id: fixture.theirScene },
    });
    expect(theirs.rows).toEqual([]);
    await expectRefused("list_files", { idStory: fixture.theirs });
  });

  it("read_table_chat reads a scene's or a session's lines after the table has closed", async () => {
    const ofScene = await read<{ chats: { text: string }[] }>("read_table_chat", {
      idStoryScene: fixture.scene,
    });
    expect(ofScene.chats.map((line) => line.text)).toEqual(["said on the fixture docks"]);

    const ofSession = await read<{ chats: { text: string }[] }>("read_table_chat", {
      idStorySession: session,
    });
    expect(ofSession.chats.map((line) => line.text)).toEqual(["said on the fixture docks"]);

    await expectRefused("read_table_chat", { idStoryScene: fixture.theirScene });
    await expectRefused("read_table_chat", { idStorySession: theirSession });
    await expectRefused("read_table_chat", {});
    await expectRefused("read_table_chat", {
      idStoryScene: fixture.scene,
      idStorySession: session,
    });
  });

  it("writes down which story each call was about, and how it ended", async () => {
    await db.delete(tables.mcpToolCalls).where(eq(tables.mcpToolCalls.clientId, CLIENT));

    await call("get_scene", { idStoryScene: fixture.scene });
    await call("get_scene", { idStoryScene: fixture.theirScene });

    const rows = await db
      .select({
        tool: tables.mcpToolCalls.tool,
        outcome: tables.mcpToolCalls.outcome,
        idStory: tables.mcpToolCalls.idStory,
        idUser: tables.mcpToolCalls.idCreatedByUser,
      })
      .from(tables.mcpToolCalls)
      .where(eq(tables.mcpToolCalls.clientId, CLIENT))
      .orderBy(tables.mcpToolCalls.idMcpToolCall);
    expect(rows).toEqual([
      { tool: "get_scene", outcome: "ok", idStory: fixture.mine, idUser: suite.testUser },
      { tool: "get_scene", outcome: "refused", idStory: null, idUser: suite.testUser },
    ]);
  });
});
