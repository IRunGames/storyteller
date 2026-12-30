// The MCP write tools through the endpoint, against the real database;
// skipped when DATABASE_URL is unset. Two test users each tell a story; the
// app is connected to the first, and each tool writes to the first's rows
// and is then asked to write to the second's.
import { after, before, beforeEach, describe, it } from "node:test";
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

const TEST_USER_EMAIL = "api-mcp-writes@example.test";
const CLIENT = "https://claude.ai/storyteller-test-fixtures/mcp-write-tests/client.json";

let POST: typeof import("../route").POST;
let db: Db;
let tables: Tables;
let fixture: SceneFixture;
let token = "";
let session = 0;
let theirSession = 0;
let theirElement = 0;
let deck = 0;
let template = 0;

describeWithDb("the MCP write tools", { email: TEST_USER_EMAIL }, (suite) => {
  async function call(tool: string, args: Record<string, unknown> = {}): Promise<ToolReply> {
    return toolReply(await POST(toolRequest(token, tool, args)));
  }

  /** The reply's data, having checked the tool answered rather than refused. */
  async function done<T = Record<string, unknown>>(
    tool: string,
    args: Record<string, unknown>,
  ): Promise<T> {
    const reply = await call(tool, args);
    expect([tool, reply.refusal]).toEqual([tool, undefined]);
    return reply.data as T;
  }

  /** That the tool turned the call down in words; the words, for a test that reads them. */
  async function refused(tool: string, args: Record<string, unknown>): Promise<string> {
    const reply = await call(tool, args);
    expect([tool, reply.data]).toEqual([tool, undefined]);
    expect(reply.refusal).toEqual(expect.any(String));
    return reply.refusal!;
  }

  /** A game system the story can set a block of, with the template the tools give for it. */
  async function aSystem() {
    const story = await done<{ statBlockSystems: { systems: { idSystem: number }[] } }>(
      "get_story",
      { idStory: fixture.mine },
    );
    const [{ idSystem }] = story.statBlockSystems.systems;
    const template = await done<{
      groups: { name: string; repeats: boolean }[];
      example: Record<string, unknown>;
    }>("get_stat_block_template", { idStory: fixture.mine, idSystem });
    return { idSystem, template };
  }

  const sceneOf = async (id: number) =>
    (await db.select().from(tables.storyScenes).where(eq(tables.storyScenes.idStoryScene, id)))[0];
  const elementOf = async (id: number) =>
    (await db.select().from(tables.elements).where(eq(tables.elements.idElement, id)))[0];
  const linkRow = async (id: number) =>
    (
      await db
        .select()
        .from(tables.sceneElements)
        .where(eq(tables.sceneElements.idSceneElement, id))
    )[0];
  const sessionOf = async (id: number) =>
    (
      await db
        .select()
        .from(tables.storySessions)
        .where(eq(tables.storySessions.idStorySession, id))
    )[0];

  before(async () => {
    ({ db, tables } = suite);
    // What a write tells the tables goes nowhere in a test.
    mockPublishing(publishMocks());
    await removeMcpClient(db, tables, CLIENT);
    ({ POST } = await import("../route"));
    await db
      .update(tables.user)
      .set({ idUserType: USER_TYPES.paidStoryteller })
      .where(eq(tables.user.id, suite.testUser));
    await connectApp(db, tables, suite.testUser, CLIENT);
    token = await mintToken({
      idUser: suite.testUser,
      clientId: CLIENT,
      scope: "stories:read stories:write",
    });

    fixture = await makeSceneFixture(suite, "MCP writes fixture");
    const sessions = await db
      .insert(tables.storySessions)
      .values([
        {
          idStory: fixture.mine,
          status: "DONE",
          title: "Fixture sitting",
          summary: "As first written.",
          idCreatedByUser: suite.testUser,
        },
        { idStory: fixture.theirs, status: "DONE", idCreatedByUser: fixture.otherUser },
      ])
      .returning({ id: tables.storySessions.idStorySession });
    [session, theirSession] = sessions.map((row) => row.id);
    const [stranger] = await db
      .insert(tables.elements)
      .values({
        idStory: fixture.theirs,
        kind: "PERSON",
        name: "Fixture stranger",
        idCreatedByUser: fixture.otherUser,
      })
      .returning({ id: tables.elements.idElement });
    theirElement = stranger.id;
    const [made] = await db
      .insert(tables.decks)
      .values({ idStory: fixture.mine, name: "Fixture MCP deck", kind: "SUPPLY" })
      .returning({ idDeck: tables.decks.idDeck });
    deck = made.idDeck;
    await db.insert(tables.deckCards).values({ idDeck: deck, title: "Fixture card", copies: 5 });
    const [offered] = await db
      .insert(tables.handTemplates)
      .values({ idDeck: deck, name: "Fixture kit", startingDraw: 2 })
      .returning({ id: tables.handTemplates.idHandTemplate });
    template = offered.id;
  });

  beforeEach(() => {
    // No browser session: the tools act for the token's user or for nobody.
    suite.caller = "";
  });

  after(async () => {
    if (!db) return;
    if (fixture) {
      const stories = [fixture.mine, fixture.theirs];
      await db.delete(tables.cards).where(inArray(tables.cards.idStory, stories));
      await db.delete(tables.hands).where(inArray(tables.hands.idStory, stories));
      await db.delete(tables.decks).where(inArray(tables.decks.idStory, stories));
    }
    await fixture?.remove();
    await removeMcpClient(db, tables, CLIENT);
  });

  it("refuses every write to a token that may only read", async () => {
    const reader = await mintToken({
      idUser: suite.testUser,
      clientId: CLIENT,
      scope: "stories:read",
    });

    const response = await POST(
      toolRequest(reader, "create_session", { idStory: fixture.mine, title: "Not made" }),
    );

    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toContain("insufficient_scope");
  });

  it("records a write as it records a read", async () => {
    const made = await done<{ idStoryScene: number }>("create_scene", {
      idStory: fixture.mine,
      title: "Recorded scene",
    });

    const calls = await db
      .select()
      .from(tables.mcpToolCalls)
      .where(
        and(eq(tables.mcpToolCalls.clientId, CLIENT), eq(tables.mcpToolCalls.tool, "create_scene")),
      );
    expect(calls.at(-1)).toMatchObject({ outcome: "ok", idStory: fixture.mine });
    expect(made.idStoryScene).toEqual(expect.any(Number));
  });

  describe("sessions", () => {
    it("create_session adds a suspended session to the caller's story", async () => {
      const made = await done<{ idStorySession: number }>("create_session", {
        idStory: fixture.mine,
        title: "Written ahead",
      });

      expect(await sessionOf(made.idStorySession)).toMatchObject({
        idStory: fixture.mine,
        title: "Written ahead",
        status: "SUSPENDED",
      });
      await refused("create_session", { idStory: fixture.theirs, title: "Not made" });
    });

    it("update_session replaces the text it was sent as it was read", async () => {
      const now = await done("update_session", {
        idStorySession: session,
        summary: { was: "As first written.", to: "Written up afterwards." },
        notes: { was: null, to: "A note." },
      });

      expect(now).toMatchObject({
        title: "Fixture sitting",
        summary: "Written up afterwards.",
        notes: "A note.",
      });
      expect(await sessionOf(session)).toMatchObject({
        title: "Fixture sitting",
        summary: "Written up afterwards.",
        notes: "A note.",
        status: "DONE",
      });
    });

    it("update_session writes nothing over text that changed since it was read", async () => {
      await db
        .update(tables.storySessions)
        .set({ lingeringQuestions: "Asked at the table." })
        .where(eq(tables.storySessions.idStorySession, session));

      const why = await refused("update_session", {
        idStorySession: session,
        title: { was: "Fixture sitting", to: "Renamed" },
        lingeringQuestions: { was: "", to: "Mine instead." },
      });

      expect(why).toContain("Asked at the table.");
      expect(await sessionOf(session)).toMatchObject({
        title: "Fixture sitting",
        lingeringQuestions: "Asked at the table.",
      });
    });

    it("update_session refuses another storyteller's session, and a call that changes nothing", async () => {
      await refused("update_session", {
        idStorySession: theirSession,
        summary: { was: "", to: "Not written." },
      });
      await refused("update_session", { idStorySession: session });

      expect((await sessionOf(theirSession)).summary).toBeNull();
    });
  });

  describe("scenes", () => {
    it("create_scene adds a pending scene, or an introduction", async () => {
      const plain = await done<{ idStoryScene: number }>("create_scene", {
        idStory: fixture.mine,
        title: "The crossing",
        description: "Rain on the water.",
      });
      const intro = await done<{ idStoryScene: number }>("create_scene", {
        idStory: fixture.mine,
        title: "Previously",
        intro: true,
      });
      // Notes and the session it is in, in the same call.
      const filed = await done<{ idStoryScene: number }>("create_scene", {
        idStory: fixture.mine,
        title: "The far bank",
        notes: "What waits there.",
        idStorySession: session,
      });
      expect(await sceneOf(filed.idStoryScene)).toMatchObject({
        notes: "What waits there.",
        idStorySession: session,
      });
      await refused("create_scene", {
        idStory: fixture.mine,
        title: "Not made",
        idStorySession: theirSession,
      });

      expect(await sceneOf(plain.idStoryScene)).toMatchObject({
        idStory: fixture.mine,
        sceneTitle: "The crossing",
        sceneDescription: "Rain on the water.",
        status: "PENDING",
        kind: "STANDARD",
        idStorySession: null,
      });
      expect((await sceneOf(intro.idStoryScene)).kind).toBe("INTRO");
      await refused("create_scene", { idStory: fixture.theirs, title: "Not made" });
    });

    it("update_scene writes the text, the session, the stacks and the status", async () => {
      const scene = await fixture.sceneIn("PENDING", "Before");

      const now = await done("update_scene", {
        idStoryScene: scene,
        title: { was: "Before", to: "After" },
        notes: { was: "", to: "What happened." },
        idStorySession: session,
        stacks: { tags: ["foes", "friends"] },
        status: "COMPLETE",
      });

      expect(now).toMatchObject({ title: "After", notes: "What happened.", status: "COMPLETE" });
      expect(await sceneOf(scene)).toMatchObject({
        sceneTitle: "After",
        notes: "What happened.",
        idStorySession: session,
        tags: ["foes", "friends"],
        status: "COMPLETE",
      });
    });

    it("update_scene writes a complete scene's notes and keeps its description", async () => {
      const scene = await fixture.sceneIn("COMPLETE", "Played out");
      await db
        .update(tables.storyScenes)
        .set({ sceneDescription: "As it was played." })
        .where(eq(tables.storyScenes.idStoryScene, scene));

      await done("update_scene", {
        idStoryScene: scene,
        notes: { was: null, to: "Written up." },
      });

      expect(await sceneOf(scene)).toMatchObject({
        sceneDescription: "As it was played.",
        notes: "Written up.",
        status: "COMPLETE",
      });
    });

    it("update_scene writes nothing over text that changed since it was read", async () => {
      const scene = await fixture.sceneIn("PENDING", "Stale scene");
      await db
        .update(tables.storyScenes)
        .set({ notes: "Written at the table." })
        .where(eq(tables.storyScenes.idStoryScene, scene));

      const why = await refused("update_scene", {
        idStoryScene: scene,
        title: { was: "Stale scene", to: "Renamed" },
        notes: { was: "", to: "Mine instead." },
      });

      expect(why).toContain("Written at the table.");
      expect(await sceneOf(scene)).toMatchObject({
        sceneTitle: "Stale scene",
        notes: "Written at the table.",
      });
    });

    it("update_scene moves a scene to no status but pending and complete", async () => {
      const scene = await fixture.sceneIn("PENDING", "Not played here");

      await refused("update_scene", { idStoryScene: scene, status: "ACTIVE" });

      expect((await sceneOf(scene)).status).toBe("PENDING");
      await refused("update_scene", {
        idStoryScene: fixture.theirScene,
        status: "COMPLETE",
      });
    });

    it("duplicate_scene makes a pending copy with what was placed in the original", async () => {
      const copy = await done<{ idStoryScene: number }>("duplicate_scene", {
        idStoryScene: fixture.scene,
      });

      expect(copy.idStoryScene).not.toBe(fixture.scene);
      expect((await sceneOf(copy.idStoryScene)).status).toBe("PENDING");
      expect((await fixture.linksOf(copy.idStoryScene)).map((link) => link.idElement)).toEqual(
        (await fixture.linksOf(fixture.scene)).map((link) => link.idElement),
      );
      await refused("duplicate_scene", { idStoryScene: fixture.theirScene });
    });
  });

  describe("elements", () => {
    it("create_element adds an element and answers its id", async () => {
      const made = await done<{ idElement: number }>("create_element", {
        idStory: fixture.mine,
        kind: "PERSON",
        name: "Maren",
        title: "Ferrywoman",
        privateNotes: null,
        tags: ["River", "ally"],
      });

      expect(await elementOf(made.idElement)).toMatchObject({
        idStory: fixture.mine,
        kind: "PERSON",
        name: "Maren",
        title: "Ferrywoman",
        privateNotes: null,
        tags: ["river", "ally"],
      });
      await refused("create_element", { idStory: fixture.theirs, kind: "PERSON", name: "Nobody" });
      await refused("create_element", { idStory: fixture.mine, kind: "AUDIO", name: "No mode" });
    });

    it("create_element places the element in the scene named", async () => {
      const scene = await fixture.sceneIn("PENDING", "Scene to fill");

      const made = await done<{ idElement: number; idSceneElement: number }>("create_element", {
        idStory: fixture.mine,
        kind: "THING",
        name: "A sealed letter",
        idStoryScene: scene,
        hidden: true,
      });

      expect(await elementOf(made.idElement)).toMatchObject({ name: "A sealed letter" });
      expect(await linkRow(made.idSceneElement)).toMatchObject({
        idStoryScene: scene,
        idElement: made.idElement,
        status: "INVISIBLE",
      });
    });

    it("update_element replaces what it was sent and keeps the rest", async () => {
      await db
        .update(tables.elements)
        .set({ description: "As first written.", notes: "Kept." })
        .where(eq(tables.elements.idElement, fixture.lantern));

      const now = await done("update_element", {
        idStory: fixture.mine,
        idElement: fixture.lantern,
        description: { was: "As first written.", to: "It burns blue." },
        url: "https://example.com/lantern",
        tags: ["light"],
      });

      expect(now).toMatchObject({ description: "It burns blue.", tags: ["light"] });
      expect(await elementOf(fixture.lantern)).toMatchObject({
        kind: "THING",
        name: "Fixture Lantern",
        description: "It burns blue.",
        notes: "Kept.",
        url: "https://example.com/lantern",
        tags: ["light"],
      });
    });

    it("update_element writes nothing over text that changed since it was read", async () => {
      const why = await refused("update_element", {
        idStory: fixture.mine,
        idElement: fixture.zed,
        title: { was: "Dockhand", to: "Admiral" },
      });

      expect(why).toContain("Harbourmaster");
      expect((await elementOf(fixture.zed)).title).toBe("Harbourmaster");
    });

    it("update_element refuses an element of another story", async () => {
      await refused("update_element", {
        idStory: fixture.mine,
        idElement: theirElement,
        name: { was: "Fixture stranger", to: "Renamed" },
      });
      await refused("update_element", {
        idStory: fixture.theirs,
        idElement: theirElement,
        name: { was: "Fixture stranger", to: "Renamed" },
      });

      expect((await elementOf(theirElement)).name).toBe("Fixture stranger");
    });
  });

  describe("placements", () => {
    it("place_element places an element, and again as a copy", async () => {
      const scene = await fixture.sceneIn("PENDING", "Scene to place in");

      const first = await done<{ idSceneElement: number; duplicate: boolean }>("place_element", {
        idStory: fixture.mine,
        idStoryScene: scene,
        idElement: fixture.lantern,
      });
      const second = await done<{ idSceneElement: number; duplicate: boolean }>("place_element", {
        idStory: fixture.mine,
        idStoryScene: scene,
        idElement: fixture.lantern,
        hidden: true,
      });

      expect([first.duplicate, second.duplicate]).toEqual([false, true]);
      expect(await linkRow(second.idSceneElement)).toMatchObject({
        idStoryScene: scene,
        idElement: fixture.lantern,
        status: "INVISIBLE",
      });
      await refused("place_element", {
        idStory: fixture.mine,
        idStoryScene: scene,
        idElement: theirElement,
      });
      await refused("place_element", {
        idStory: fixture.mine,
        idStoryScene: await fixture.sceneIn("COMPLETE", "Closed to placing"),
        idElement: fixture.lantern,
      });
    });

    it("update_placement changes the placement and leaves the element as it was", async () => {
      const scene = await fixture.sceneIn("PENDING", "Scene to stand in");
      await db
        .update(tables.storyScenes)
        .set({ tags: ["near", "far"] })
        .where(eq(tables.storyScenes.idStoryScene, scene));
      const placed = await done<{ idSceneElement: number }>("place_element", {
        idStory: fixture.mine,
        idStoryScene: scene,
        idElement: fixture.abbey,
        stack: "near",
      });
      const before = await elementOf(fixture.abbey);

      const now = await done("update_placement", {
        idStory: fixture.mine,
        placement: { idStoryScene: scene, idSceneElement: placed.idSceneElement },
        label: "The ruin",
        privateNotes: { was: "", to: "Trapped." },
        status: "TAPPED",
        stack: { from: "near", to: "far" },
      });

      expect(now).toMatchObject({
        label: "The ruin",
        privateNotes: "Trapped.",
        status: "TAPPED",
        stacks: ["far"],
      });
      expect(await linkRow(placed.idSceneElement)).toMatchObject({
        label: "The ruin",
        privateNotes: "Trapped.",
        status: "TAPPED",
        tags: ["far"],
      });
      // The run form saves the element with the placement, so who touched it
      // last and when are the only things of the element that move.
      const fields = ({ updatedAt: _at, idUpdatedByUser: _by, ...rest }: typeof before) => rest;
      expect(fields(await elementOf(fixture.abbey))).toEqual(fields(before));
    });

    it("update_placement writes nothing over notes that changed since they were read", async () => {
      const link = await fixture.linkOf(fixture.scene, fixture.zed);
      await db
        .update(tables.sceneElements)
        .set({ privateNotes: "Written at the table." })
        .where(eq(tables.sceneElements.idSceneElement, link));

      const why = await refused("update_placement", {
        idStory: fixture.mine,
        placement: { idStoryScene: fixture.scene, idSceneElement: link },
        privateNotes: { was: "", to: "Mine instead." },
      });

      expect(why).toContain("Written at the table.");
      expect((await linkRow(link)).privateNotes).toBe("Written at the table.");
    });

    it("copy_scene_elements copies every placement of another scene when none is named", async () => {
      const scene = await fixture.sceneIn("PENDING", "Scene to copy into");

      const copied = await done<{ placements: { idElement: number }[] }>("copy_scene_elements", {
        idStory: fixture.mine,
        idStoryScene: scene,
        idSourceScene: fixture.scene,
      });

      const there = (await fixture.linksOf(fixture.scene)).map((link) => link.idElement);
      expect(copied.placements.map((one) => one.idElement).sort()).toEqual([...there].sort());
      expect((await fixture.linksOf(scene)).map((link) => link.idElement).sort()).toEqual(
        [...there].sort(),
      );
      await refused("copy_scene_elements", {
        idStory: fixture.mine,
        idStoryScene: scene,
        idSourceScene: fixture.theirScene,
      });
    });
  });

  describe("the scene at the table", () => {
    let link = 0;

    before(async () => {
      link = await fixture.linkOf(fixture.scene, fixture.abbey);
      await fixture.openSession(fixture.mine, fixture.scene);
    });

    after(async () => {
      await db
        .delete(tables.storySessions)
        .where(
          and(
            eq(tables.storySessions.idStory, fixture.mine),
            eq(tables.storySessions.status, "OPEN"),
          ),
        );
    });

    it("takes its text", async () => {
      const was = (await sceneOf(fixture.scene)).notes;

      await done("update_scene", {
        idStoryScene: fixture.scene,
        notes: { was, to: "Written as it is played." },
      });

      expect((await sceneOf(fixture.scene)).notes).toBe("Written as it is played.");
    });

    it("takes no status, stacks, element or placement", async () => {
      const here = { idStory: fixture.mine, idStoryScene: fixture.scene };
      const links = await fixture.linksOf(fixture.scene);
      const scene = await sceneOf(fixture.scene);

      await refused("update_scene", { idStoryScene: fixture.scene, status: "COMPLETE" });
      await refused("update_scene", { idStoryScene: fixture.scene, stacks: { tags: ["new"] } });
      await refused("place_element", { ...here, idElement: fixture.lantern });
      await refused("create_element", { ...here, kind: "THING", name: "Not made here" });
      await refused("update_placement", {
        idStory: fixture.mine,
        placement: { idStoryScene: fixture.scene, idSceneElement: link },
        status: "INVISIBLE",
      });
      // The table shows the hands of what is placed in its scene.
      await refused("add_hand", {
        idStory: fixture.mine,
        idElement: fixture.zed,
        idHandTemplate: template,
      });
      // Nor is it filed under another session while it is played.
      await refused("update_scene", { idStoryScene: fixture.scene, idStorySession: session });
      await refused("copy_scene_elements", {
        ...here,
        idSourceScene: await fixture.sceneIn("PENDING", "Source for the table"),
      });
      await refused("set_stat_blocks", {
        idStory: fixture.mine,
        placement: { idStoryScene: fixture.scene, idSceneElement: link },
        copyFromElement: true,
      });

      expect(await fixture.linksOf(fixture.scene)).toEqual(links);
      expect(await sceneOf(fixture.scene)).toMatchObject({
        status: scene.status,
        tags: scene.tags,
      });
      expect((await linkRow(link)).status).toBe("READY");
    });
  });

  describe("stat blocks", () => {
    it("set_stat_blocks copies the element's blocks over a placement's", async () => {
      const scene = await fixture.sceneIn("PENDING", "Scene with stats");
      const placed = await done<{ idSceneElement: number }>("place_element", {
        idStory: fixture.mine,
        idStoryScene: scene,
        idElement: fixture.zed,
      });

      const now = await done<{ blocks: unknown[] }>("set_stat_blocks", {
        idStory: fixture.mine,
        placement: { idStoryScene: scene, idSceneElement: placed.idSceneElement },
        copyFromElement: true,
      });

      expect(now.blocks).toEqual(expect.any(Array));
    });

    it("set_stat_blocks writes a system's values, then merges what a later call sends", async () => {
      const mine = { idStory: fixture.mine, idElement: fixture.lantern };
      const system = await aSystem();
      const [first] = system.template.groups.filter((group) => !group.repeats);
      const [name] = Object.keys(system.template.example[first.name] as object);

      const set = await done<{ values: Record<string, Record<string, unknown>> }>(
        "set_stat_blocks",
        { ...mine, idSystem: system.idSystem, values: system.template.example },
      );
      expect(set.values).toMatchObject(system.template.example);

      // One group alone, and nothing of it: the rest of the block is kept.
      const again = await done<{ values: Record<string, unknown> }>("set_stat_blocks", {
        ...mine,
        idSystem: system.idSystem,
        values: { [first.name]: {} },
      });
      expect(again.values).toMatchObject(system.template.example);

      const read = await done<{ statBlocks: { idSystem: number; values: unknown }[] }>(
        "get_element",
        { ...mine, include: ["statBlocks"] },
      );
      expect(read.statBlocks).toMatchObject([
        { idSystem: system.idSystem, values: system.template.example },
      ]);

      const why = await refused("set_stat_blocks", {
        ...mine,
        idSystem: system.idSystem,
        values: { [first.name]: { [name]: 1, "no such stat": 1 } },
      });
      expect(why).toContain("no such stat");
      await db
        .update(tables.elements)
        .set({ statBlocks: {} })
        .where(eq(tables.elements.idElement, fixture.lantern));
    });

    it("create_element makes an element with its stat blocks in the one call", async () => {
      const system = await aSystem();

      const made = await done<{ idElement: number }>("create_element", {
        idStory: fixture.mine,
        kind: "PERSON",
        name: "Fixture ghoul",
        statBlocks: [{ idSystem: system.idSystem, values: system.template.example }],
      });

      const stored = (await elementOf(made.idElement)).statBlocks as Record<string, unknown>;
      expect(Object.keys(stored)).toEqual([String(system.idSystem)]);
      // A block the system has no group for makes no element at all.
      const before = await db.$count(tables.elements, eq(tables.elements.idStory, fixture.mine));
      await refused("create_element", {
        idStory: fixture.mine,
        kind: "PERSON",
        name: "Not made",
        statBlocks: [{ idSystem: system.idSystem, values: { "no such group": {} } }],
      });
      expect(await db.$count(tables.elements, eq(tables.elements.idStory, fixture.mine))).toBe(
        before,
      );
    });

    it("set_stat_blocks refuses a block of no system, two things at once, and another story's element", async () => {
      const mine = { idStory: fixture.mine, idElement: fixture.zed };

      await refused("set_stat_blocks", { ...mine, idSystem: 2147483000, values: {} });
      await refused("set_stat_blocks", { ...mine, values: {} });
      await refused("set_stat_blocks", {
        ...mine,
        idSystem: -1,
        values: {},
        copyFromElement: true,
      });
      await refused("set_stat_blocks", { ...mine });
      await refused("set_stat_blocks", {
        idStory: fixture.mine,
        idElement: theirElement,
        idSystem: (await aSystem()).idSystem,
        values: {},
      });

      expect((await elementOf(fixture.zed)).statBlocks).toEqual({});
    });
  });

  describe("hands", () => {
    it("add_hand gives the element a hand from a template, then update_hand lays it out", async () => {
      const owner = { idStory: fixture.mine, idElement: fixture.zed };

      const made = await done<{ hand: { idHand: number; name: string }; drawn: number }>(
        "add_hand",
        { ...owner, idHandTemplate: template },
      );
      const now = await done<{ layout: string; name: string }>("update_hand", {
        ...owner,
        idHand: made.hand.idHand,
        layout: "block",
      });

      expect(made).toMatchObject({ hand: { name: "Fixture kit" }, drawn: 2 });
      expect(now).toMatchObject({ layout: "block", name: "Fixture kit" });
      await refused("add_hand", { ...owner, idHandTemplate: template });
    });

    it("refuses a hand on another story's element, and a hand that is not the element's", async () => {
      const theirs = { idStory: fixture.mine, idElement: theirElement };
      const [hand] = await db
        .select({ idHand: tables.hands.idHand })
        .from(tables.hands)
        .where(eq(tables.hands.idElement, fixture.zed));

      await refused("add_hand", { ...theirs, idHandTemplate: template });
      await refused("update_hand", {
        idStory: fixture.mine,
        idElement: fixture.abbey,
        idHand: hand.idHand,
        name: "Renamed",
      });
    });
  });
});
