// The MCP server's write tools (docs/mcp.md): making and changing the
// sessions, scenes, elements, placements, stat blocks and hands of the
// storyteller's own stories. Each calls the actions the Timeline, the scene
// builder and the library call, as the token's user, so each write makes
// the checks it makes in the browser and tells the tables what it tells
// them there. Three things are the tools' own: every text a tool replaces
// is checked against the text as the AI last read it (staleText), the scene
// at the table takes nothing but its text (atTheTable), and a scene's
// status moves only between pending and complete, since ACTIVE is a scene
// being played.
import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import {
  sa_getElementDetail,
  sa_setElementTags,
  sa_updateStoryElement,
} from "@/components/elements/actions";
import { sa_addHandFromTemplate, sa_listHands, sa_saveHand } from "@/components/hands/actions";
import {
  sa_createLiveScene,
  sa_duplicateLiveScene,
  sa_setLiveSceneSession,
} from "@/components/live/actions";
import {
  sa_createElement,
  sa_getStorySceneForEdit,
  sa_listStatBlockSystems,
} from "@/components/prep/actions";
import { sa_setSceneStacks, sa_setSceneText } from "@/components/run/actions";
import {
  sa_copySceneElements,
  sa_linkSceneElement,
  sa_listSceneLinks,
  sa_moveSceneElement,
  sa_setSceneElementStatus,
  sa_updateSceneElement,
} from "@/components/scene-elements/actions";
import {
  sa_copyStatBlocksFromElement,
  sa_copyStatBlocksToElement,
  sa_getStatBlocks,
  sa_setDefaultRow,
  sa_setStatBlocks,
} from "@/components/stat-blocks/actions";
import { sa_setRowStatus } from "@/components/status/actions";
import {
  sa_createStorySession,
  sa_getSessionForEdit,
  sa_updateStorySession,
} from "@/components/stories/actions";
import { sa_getStoryboardScene } from "@/components/storyboard/actions";
import { AUDIO_MODES } from "@/lib/audio";
import { COPY_ELEMENTS_MAX } from "@/lib/copy-scene-elements";
import { ELEMENT_KINDS } from "@/lib/elements";
import { OFFERED_LAYOUTS } from "@/lib/hand-schemas";
import {
  ELEMENT_NOT_YOURS,
  MCP_NOTHING_TO_CHANGE,
  MCP_SCENE_AT_TABLE,
  MCP_TOOL_FAILED,
  NOT_IN_THIS_SCENE,
  NOT_YOUR_SESSION,
  NOT_YOUR_STORY,
  SCENE_NOT_YOURS,
} from "@/lib/messages";
import { SCENE_ELEMENT_STATUSES, type SceneItem } from "@/lib/scene-elements";
import { systemKey, type StatBlocks, type StatBlockSystem } from "@/lib/stat-blocks";
import { SCENE_LOCKED_STATUS, SCENE_PENDING_STATUS } from "@/lib/status";
import { answer, formRefusal, refuse, writeTool, type ToolAnswer } from "../tool";
import {
  atTheTable,
  elementOf,
  id,
  idStory,
  LINK_TEXT,
  LONG_TEXT,
  placedAtTable,
  placement,
  placementDetail,
  placementInput,
  SHORT_TEXT,
  tellsStory,
  textOf,
  type PlacementInput,
} from "./shared";
import { mergeValues, plainBlock } from "./stat-values";

// Each held to what its column takes, so the schema an AI reads says so.
const shortText = textOf(SHORT_TEXT);
const longText = textOf(LONG_TEXT);
const linkText = textOf(LINK_TEXT);

/**
 * A text field to replace: the text as it was last read and the text to put
 * in its place. Null reads as empty on either side, as the forms post "".
 */
const change = (what: string, max: number = LONG_TEXT) =>
  z
    .object({
      was: textOf(max).describe(
        "The text as you last read it; null or empty if it was empty. Only its line " +
          "endings and the blank space at its ends may differ.",
      ),
      to: textOf(max).describe(
        `The text to put in its place, at most ${max} characters; null or empty to clear it.`,
      ),
    })
    .optional()
    .describe(`${what} Leave out to keep it as it is.`);

type Change = { was: string | null; to: string | null } | undefined;

/** A text as it is compared: null as empty, line ends alike, the ends trimmed as the forms trim them. */
const plain = (value: string | null | undefined) => (value ?? "").replace(/\r\n/g, "\n").trim();

/**
 * The stale-text check: each field a call replaces, held against what is
 * stored now. A field that has moved on since the AI read it is not
 * written over; the refusal says which, and how each reads now, so the AI
 * can work from the current text. Null when every field is as it was read.
 */
function staleText(
  changes: Record<string, Change>,
  current: Record<string, unknown>,
): string | null {
  // Only text fields are ever named, so what is held under each is text or null.
  const held = (field: string) => current[field] as string | null | undefined;
  const moved = Object.entries(changes).filter(
    ([field, asked]) => asked !== undefined && plain(asked.was) !== plain(held(field)),
  );
  if (moved.length === 0) return null;
  const now = Object.fromEntries(moved.map(([field]) => [field, held(field) ?? ""]));
  return (
    "Nothing was written: this has changed since you read it. Work from the text as " +
    `it is now, and send that as "was": ${JSON.stringify(now)}`
  );
}

/** The text a field ends up with: what the call puts there, or what it holds now. */
const next = (asked: Change, current: string | null | undefined) =>
  asked === undefined ? (current ?? "") : (asked.to ?? "");

/** Whether a call named anything at all to change. */
const nothingIn = (...values: unknown[]) => values.every((value) => value === undefined);

/**
 * What a tool that makes several writes answers when one of them is
 * refused: the refusal, and the parts already written, which stay.
 */
function refuseAfter(error: string, saved: string[], idStory: number): ToolAnswer {
  return refuse(
    saved.length === 0 ? error : `${error} Already saved: ${saved.join(", ")}.`,
    idStory,
  );
}

const stack = z.string().max(40).describe("One of the scene's stacks, by name.");

/** The placement named, when it is one of the scene's and the scene one of the story's. */
async function placementIn(idStory: number, where: PlacementInput): Promise<SceneItem | null> {
  const links = await sa_listSceneLinks(idStory, where.idStoryScene);
  return links?.items.find((item) => item.idSceneElement === where.idSceneElement) ?? null;
}

/**
 * The holder a stat block or hand tool names: the element, or one placement
 * of it. Refused unless exactly one is named, the story is the caller's and
 * the holder the story's; a placement in the scene at the table is refused
 * too, since its stats and hands are in play, and with `hands` so is an
 * element placed there, whose own hands the table shows.
 */
async function holderOf(
  idStory: number,
  idElement: number | undefined,
  where: PlacementInput | undefined,
  hands = false,
): Promise<
  | { ok: true; owner: { idElement: number } | { idSceneElement: number } }
  | { ok: false; error: string }
> {
  if ((idElement === undefined) === (where === undefined)) {
    return { ok: false, error: "Name the element or a placement of it, one of the two." };
  }
  if (!(await tellsStory(idStory))) return { ok: false, error: NOT_YOUR_STORY };
  if (idElement !== undefined) {
    if (!(await sa_getElementDetail(idStory, idElement))) {
      return { ok: false, error: ELEMENT_NOT_YOURS };
    }
    return hands && (await placedAtTable(idStory, idElement))
      ? { ok: false, error: MCP_SCENE_AT_TABLE }
      : { ok: true, owner: { idElement } };
  }
  if (!(await placementIn(idStory, where!))) return { ok: false, error: NOT_IN_THIS_SCENE };
  if (await atTheTable(idStory, where!.idStoryScene)) {
    return { ok: false, error: MCP_SCENE_AT_TABLE };
  }
  return { ok: true, owner: { idSceneElement: where!.idSceneElement } };
}

/** The blocks a call sends, one system each, in the plain shape (stat-values.ts). */
const statBlockInput = z.object({
  idSystem: id("The game system, from get_story's statBlockSystems."),
  values: z
    .record(z.string(), z.unknown())
    .describe("The block's values, as get_stat_block_template's example shows them."),
});

/** The system of that id among those with stats, or why not. */
async function systemOf(idStory: number, idSystem: number): Promise<StatBlockSystem | string> {
  const { systems } = await sa_listStatBlockSystems(idStory);
  return (
    systems.find((system) => system.idSystem === idSystem) ??
    `No game system ${idSystem} has stats to fill in; get_story lists those that do.`
  );
}

/** The schema's refusals of a block, each stat by its place in the block. */
function blockRefusal(errors: Record<string, string>): string {
  const lines = Object.entries(errors).map(([field, message]) =>
    field === "root" ? message : `${field.replace(/^statBlocks\.-?\d+\./, "")}: ${message}`,
  );
  return lines.join("; ");
}

export function registerWriteTools(server: McpServer) {
  writeTool(
    server,
    "create_session",
    {
      title: "Add a session",
      description:
        "Adds a session (one sitting of play) to a story you tell, written ahead of " +
        "play: it starts suspended and opens no table. Its summary, notes and " +
        "lingering questions can be written in the same call. Answers the new " +
        "session with its id.",
      replaces: false,
      input: z.object({
        idStory,
        title: z.string().max(SHORT_TEXT).describe("The session's title."),
        summary: longText.optional().describe("What happens or happened in the session."),
        notes: longText.optional().describe("The session's notes."),
        lingeringQuestions: longText.optional().describe("The questions it leaves open."),
      }),
    },
    async ({ idStory, title, summary, notes, lingeringQuestions }) => {
      if (!(await tellsStory(idStory))) return refuse(NOT_YOUR_STORY);
      const made = await sa_createStorySession(idStory, title);
      if (!made.ok) return refuse(made.error, idStory);
      const { session } = made;
      if (nothingIn(summary, notes, lingeringQuestions)) return answer(session, idStory);
      const written = await sa_updateStorySession(session.idStorySession, {
        title: session.title ?? title,
        summary: summary ?? "",
        notes: notes ?? "",
        lingeringQuestions: lingeringQuestions ?? "",
      });
      if (!written.ok) {
        return refuse(
          `The session was made (idStorySession ${session.idStorySession}) without its ` +
            `text: ${formRefusal(written.errors)}`,
          idStory,
        );
      }
      const now = await sa_getSessionForEdit(session.idStorySession);
      return answer({ ...session, ...now?.values }, idStory);
    },
  );

  writeTool(
    server,
    "update_session",
    {
      title: "Write up a session",
      description:
        "Replaces a session's title, summary, notes or lingering questions, for a " +
        "write-up after play or notes ahead of it. Read the session first " +
        "(get_session): each text you replace is sent with the text as you read " +
        "it, and nothing is written if it has changed since. Its status is not " +
        "changed here. Answers the session's text as it now is.",
      replaces: true,
      input: z.object({
        idStorySession: id("The session's id, from list_sessions."),
        title: change("The session's title.", SHORT_TEXT),
        summary: change("What happened in the session."),
        notes: change("The session's notes."),
        lingeringQuestions: change("The questions the session left open."),
      }),
    },
    async ({ idStorySession, ...asked }) => {
      const edit = await sa_getSessionForEdit(idStorySession);
      if (!edit) return refuse(NOT_YOUR_SESSION);
      const { title, summary, notes, lingeringQuestions } = asked;
      if (nothingIn(title, summary, notes, lingeringQuestions)) {
        return refuse(MCP_NOTHING_TO_CHANGE, edit.idStory);
      }
      const stale = staleText(asked, edit.values);
      if (stale) return refuse(stale, edit.idStory);

      const saved = await sa_updateStorySession(idStorySession, {
        title: next(title, edit.values.title),
        summary: next(summary, edit.values.summary),
        notes: next(notes, edit.values.notes),
        lingeringQuestions: next(lingeringQuestions, edit.values.lingeringQuestions),
      });
      if (!saved.ok) return refuse(formRefusal(saved.errors), edit.idStory);
      const now = await sa_getSessionForEdit(idStorySession);
      return answer({ idStorySession, ...now?.values }, edit.idStory);
    },
  );

  writeTool(
    server,
    "create_scene",
    {
      title: "Add a scene",
      description:
        "Adds a scene to a story you tell, to be prepared: pending, with the story's " +
        "standard stacks, in the session named or in none. With intro it is an " +
        "introduction, the scene a session opens on. Its notes can be written in the " +
        "same call. Answers the new scene with its id; place elements in it with " +
        "place_element or create_element.",
      replaces: false,
      input: z.object({
        idStory,
        title: z.string().max(SHORT_TEXT).describe("The scene's title."),
        description: longText.optional().describe("What the scene is, as the players may read it."),
        notes: longText.optional().describe("The storyteller's notes on the scene."),
        idStorySession: id("The session to put the scene in, from list_sessions.").optional(),
        intro: z.boolean().optional().describe("Whether the scene is an introduction."),
      }),
    },
    async ({ idStory, title, description, notes, idStorySession, intro }) => {
      if (!(await tellsStory(idStory))) return refuse(NOT_YOUR_STORY);
      const made = await sa_createLiveScene(idStory, {
        title,
        description: description ?? "",
        intro,
      });
      const scene = made.ok ? made.space.scene : null;
      if (!made.ok) return refuse(formRefusal(made.errors), idStory);
      if (!scene) return refuse(MCP_TOOL_FAILED, idStory);
      const idStoryScene = scene.idStoryScene;
      const without = (what: string, why: string) =>
        refuse(
          `The scene was made (idStoryScene ${idStoryScene}) without ${what}: ${why}`,
          idStory,
        );
      if (notes) {
        const written = await sa_setSceneText(idStory, idStoryScene, {
          description: description ?? "",
          notes,
        });
        if (!written.ok) return without("its notes", formRefusal(written.errors));
      }
      if (idStorySession !== undefined) {
        const placed = await sa_setLiveSceneSession(idStory, idStoryScene, idStorySession);
        if (!placed.ok) return without("its session", placed.error);
      }
      return answer(
        {
          idStoryScene,
          title: scene.title,
          status: scene.status,
          kind: scene.kind,
          description: description ?? "",
          notes: notes ?? "",
          idStorySession: idStorySession ?? null,
        },
        idStory,
      );
    },
  );

  writeTool(
    server,
    "update_scene",
    {
      title: "Change a scene",
      description:
        "Changes a scene of a story you tell: its title, description and notes " +
        "(each sent with the text as you read it in get_scene; nothing is written " +
        "if it has changed since), the session it is in, its stacks, and " +
        "its status, between PENDING and COMPLETE only. A complete scene takes " +
        "text and a session but no new stacks. The scene at the table takes text " +
        "only, and what is written there shows on the players' screens at once. The " +
        "parts are written one after another; if one is refused, the " +
        "refusal names the parts already saved.",
      replaces: true,
      input: z.object({
        idStoryScene: id("The scene's id, from list_scenes or get_session."),
        title: change("The scene's title.", SHORT_TEXT),
        description: change("What the scene is, as the players may read it."),
        notes: change("The scene's notes, written as it is played or afterwards."),
        idStorySession: id("The session the scene is in.")
          .nullable()
          .optional()
          .describe("The session the scene is in; null for none. Leave out to keep it."),
        stacks: z
          .object({
            tags: z.array(stack).max(20).describe("The scene's stacks, in order."),
            renames: z
              .array(z.object({ from: stack, to: stack }))
              .max(20)
              .default([])
              .describe("Stacks renamed, so the elements filed under each follow it."),
            saveForStory: z
              .boolean()
              .default(false)
              .describe("Whether new scenes of the story start with these stacks too."),
          })
          .optional()
          .describe("The scene's stacks, replaced whole. Leave out to keep them."),
        status: z
          .enum([SCENE_PENDING_STATUS, SCENE_LOCKED_STATUS])
          .optional()
          .describe("PENDING for a scene still to be played, COMPLETE for one played out."),
      }),
    },
    async ({ idStoryScene, title, description, notes, idStorySession, stacks, status }) => {
      const edit = await sa_getStorySceneForEdit(idStoryScene);
      if (!edit) return refuse(SCENE_NOT_YOURS);
      const story = edit.idStory;
      if (nothingIn(title, description, notes, idStorySession, stacks, status)) {
        return refuse(MCP_NOTHING_TO_CHANGE, story);
      }
      // The notes are read where the storyboard reads them: the edit form's
      // own read does not carry them.
      const board = await sa_getStoryboardScene(idStoryScene);
      const current = {
        title: edit.values.title,
        description: edit.values.description,
        notes: board?.scene?.text.notes ?? "",
      };
      const stale = staleText({ title, description, notes }, current);
      if (stale) return refuse(stale, story);
      const moves = status !== undefined && status !== edit.status;
      const elsewhere =
        idStorySession !== undefined && idStorySession !== edit.values.idStorySession;
      if ((moves || elsewhere || stacks !== undefined) && (await atTheTable(story, idStoryScene))) {
        return refuse(MCP_SCENE_AT_TABLE, story);
      }

      const saved: string[] = [];
      const move = async () => {
        const moved = await sa_setRowStatus("story_scenes", idStoryScene, status!);
        if (moved.ok) saved.push("status");
        return moved;
      };
      // Back to pending first, since a complete scene takes no stacks; on to
      // complete last, for the same reason.
      if (moves && status === SCENE_PENDING_STATUS) {
        const moved = await move();
        if (!moved.ok) return refuseAfter(moved.error, saved, story);
      }
      if (!nothingIn(title, description, notes)) {
        const written = await sa_setSceneText(story, idStoryScene, {
          ...(title === undefined ? {} : { title: title.to ?? "" }),
          description: next(description, current.description),
          notes: next(notes, current.notes),
        });
        if (!written.ok) return refuseAfter(formRefusal(written.errors), saved, story);
        saved.push("text");
      }
      if (idStorySession !== undefined) {
        const placed = await sa_setLiveSceneSession(story, idStoryScene, idStorySession);
        if (!placed.ok) return refuseAfter(placed.error, saved, story);
        saved.push("session");
      }
      if (stacks !== undefined) {
        const stacked = await sa_setSceneStacks(story, idStoryScene, stacks);
        if (!stacked.ok) return refuseAfter(formRefusal(stacked.errors), saved, story);
        saved.push("stacks");
      }
      if (moves && status === SCENE_LOCKED_STATUS) {
        const moved = await move();
        if (!moved.ok) return refuseAfter(moved.error, saved, story);
      }

      const [now, text] = await Promise.all([
        sa_getStorySceneForEdit(idStoryScene),
        sa_getStoryboardScene(idStoryScene),
      ]);
      return answer(
        {
          idStoryScene,
          status: now?.status,
          ...now?.values,
          notes: text?.scene?.text.notes ?? "",
          stacks: text?.tags ?? [],
        },
        story,
      );
    },
  );

  writeTool(
    server,
    "duplicate_scene",
    {
      title: "Duplicate a scene",
      description:
        "Makes a new pending scene from one of a story you tell, named with " +
        '"(copy)" after its title and carrying its description, notes, stacks, ' +
        "pictures and every element placed in it as it stands there. The original " +
        "is untouched. Answers the new scene's id.",
      replaces: false,
      input: z.object({ idStoryScene: id("The scene to copy, from list_scenes.") }),
    },
    async ({ idStoryScene }) => {
      const edit = await sa_getStorySceneForEdit(idStoryScene);
      if (!edit) return refuse(SCENE_NOT_YOURS);
      const made = await sa_duplicateLiveScene(edit.idStory, idStoryScene);
      return made.ok
        ? answer({ idStoryScene: made.idStoryScene }, edit.idStory)
        : refuse(made.error, edit.idStory);
    },
  );

  writeTool(
    server,
    "create_element",
    {
      title: "Add an element",
      description:
        "Adds an element (a person, place, thing, other, ephemera or audio) to a " +
        "story you tell, complete in one call: its text, tags, status and stat " +
        "blocks (see get_stat_block_template). Name a scene to place it there as " +
        "it is made, in the stack named or the scene's first; not in the scene at " +
        "the table. Answers the new element's id, and its placement's when it was " +
        "placed.",
      replaces: false,
      input: z.object({
        idStory,
        kind: z
          .enum(ELEMENT_KINDS)
          .describe("What kind of element it is; EPHEMERA is a handout, OTHER anything else."),
        name: z.string().max(SHORT_TEXT).describe("Its true name, which the storyteller sees."),
        initialName: shortText
          .optional()
          .describe("What the players call it before they learn its name."),
        title: shortText.optional().describe("A short line under the name."),
        description: longText.optional().describe("What it is, as the players may read it."),
        notes: longText.optional().describe("Notes on it, which the players may read and write."),
        privateNotes: longText.optional().describe("The storyteller's own notes, never shown."),
        url: linkText.optional().describe("A full web address to link from it."),
        urlText: shortText.optional().describe("The words to show for the link."),
        audioMode: z
          .enum(AUDIO_MODES)
          .optional()
          .describe("How an AUDIO element plays; needed for that kind alone."),
        tags: z.array(z.string().max(40)).max(20).optional().describe("The element's tags."),
        status: z
          .string()
          .max(64)
          .optional()
          .describe("One of the element statuses get_story lists; the first when left out."),
        statBlocks: z
          .array(statBlockInput)
          .max(5)
          .optional()
          .describe("Its stat blocks, one for each game system it has stats in."),
        idStoryScene: id("A scene to place the new element in.").optional(),
        stack: stack.optional(),
        hidden: z
          .boolean()
          .default(false)
          .describe("Whether it is placed invisible to the players."),
      }),
    },
    async ({ idStory, tags, status, statBlocks, idStoryScene, stack, hidden, ...given }) => {
      if (!(await tellsStory(idStory))) return refuse(NOT_YOUR_STORY);
      if (idStoryScene !== undefined && (await atTheTable(idStory, idStoryScene))) {
        return refuse(MCP_SCENE_AT_TABLE, idStory);
      }
      const blocks: StatBlocks = {};
      for (const { idSystem, values } of statBlocks ?? []) {
        const system = await systemOf(idStory, idSystem);
        if (typeof system === "string") return refuse(system, idStory);
        const merged = mergeValues(system, undefined, values);
        if (!merged.ok) return refuse(merged.error, idStory);
        blocks[systemKey(idSystem)] = merged.block;
      }
      const created = await sa_createElement(idStory, {
        kind: given.kind,
        name: given.name,
        initialName: given.initialName ?? "",
        title: given.title ?? "",
        description: given.description ?? "",
        notes: given.notes ?? "",
        privateNotes: given.privateNotes ?? "",
        url: given.url ?? "",
        urlText: given.urlText ?? "",
        audioMode: given.audioMode ?? null,
        ...(statBlocks === undefined ? {} : { statBlocks: blocks }),
      });
      if (!created.ok) return refuse(blockRefusal(created.errors), idStory);
      const made: { idElement: number; idSceneElement?: number } = {
        idElement: created.idElement,
      };
      // The element is made by here, so a later part that is refused says so
      // and names it: the AI can go on from the element it has.
      const without = (what: string, why: string) =>
        refuse(`The element was made (idElement ${made.idElement}) ${what}: ${why}`, idStory);
      if (status !== undefined) {
        const moved = await sa_setRowStatus("elements", made.idElement, status);
        if (!moved.ok) return without("in its first status", moved.error);
      }
      if (tags !== undefined) {
        const tagged = await sa_setElementTags(idStory, made.idElement, tags);
        if (!tagged.ok) return without("without its tags", tagged.error);
      }
      if (idStoryScene !== undefined) {
        const linked = await sa_linkSceneElement(idStory, idStoryScene, made.idElement, {
          hidden,
          tag: stack ?? null,
        });
        if (!linked.ok) return without("but not placed in the scene", linked.error);
        made.idSceneElement = linked.item.idSceneElement;
      }
      return answer(made, idStory);
    },
  );

  writeTool(
    server,
    "update_element",
    {
      title: "Change an element",
      description:
        "Changes an element of a story you tell, in every scene it is in: its " +
        "names, title, description, notes and private notes (each sent with the " +
        "text as you read it in get_element; nothing is written if it has changed " +
        "since), its link, its status and its tags. Its kind is not changed here. " +
        "An element placed in the scene at the table changes on the players' " +
        "screens at once. Answers the element as it now is.",
      replaces: true,
      input: z.object({
        idStory,
        idElement: id("The element's id, from list_elements or get_scene."),
        name: change("Its true name.", SHORT_TEXT),
        initialName: change("What the players call it before they learn its name.", SHORT_TEXT),
        title: change("The short line under the name.", SHORT_TEXT),
        description: change("What it is, as the players may read it."),
        notes: change("Notes on it, which the players may read and write."),
        privateNotes: change("The storyteller's own notes."),
        url: linkText.optional().describe("A full web address to link from it; null to remove."),
        urlText: shortText.optional().describe("The words to show for the link; null for none."),
        status: z
          .string()
          .max(64)
          .optional()
          .describe("One of the element statuses get_story lists."),
        tags: z
          .array(z.string().max(40))
          .max(20)
          .optional()
          .describe("The element's tags, replaced whole."),
      }),
    },
    async ({ idStory, idElement, url, urlText, status, tags, ...asked }) => {
      if (!(await tellsStory(idStory))) return refuse(NOT_YOUR_STORY);
      const detail = await sa_getElementDetail(idStory, idElement);
      if (!detail) return refuse(ELEMENT_NOT_YOURS, idStory);
      const { name, initialName, title, description, notes, privateNotes } = asked;
      const fields = nothingIn(name, initialName, title, description, notes, privateNotes);
      if (fields && nothingIn(url, urlText, status, tags)) {
        return refuse(MCP_NOTHING_TO_CHANGE, idStory);
      }
      const held = detail.element;
      const stale = staleText(asked, held);
      if (stale) return refuse(stale, idStory);

      let now = held;
      if (!fields || !nothingIn(url, urlText, status)) {
        const saved = await sa_updateStoryElement(idStory, idElement, {
          kind: held.kind,
          name: next(name, held.name),
          initialName: next(initialName, held.initialName),
          title: next(title, held.title),
          description: next(description, held.description),
          notes: next(notes, held.notes),
          privateNotes: next(privateNotes, held.privateNotes),
          url: url === undefined ? (held.url ?? "") : (url ?? ""),
          urlText: urlText === undefined ? (held.urlText ?? "") : (urlText ?? ""),
          status: status ?? held.status,
          audioMode: held.audioMode ?? null,
        });
        if (!saved.ok) return refuse(formRefusal(saved.errors), idStory);
        now = saved.element;
      }
      if (tags !== undefined) {
        const tagged = await sa_setElementTags(idStory, idElement, tags);
        if (!tagged.ok) return refuseAfter(tagged.error, fields ? [] : ["text"], idStory);
        now = (await sa_getElementDetail(idStory, idElement))?.element ?? now;
      }
      return answer(now, idStory);
    },
  );

  writeTool(
    server,
    "set_stat_blocks",
    {
      title: "Set stat blocks",
      description:
        "Sets an element's game statistics for one game system (a stat block), or " +
        "those of one placement of it, which keeps its own copy. Call " +
        "get_stat_block_template first: it names the system's groups and stats, says " +
        "what each takes and gives a filled-in example. Send values as group to stat " +
        'to value, such as {"stats": {"ac": 6, "hd": "3d8"}}; a repeating group is a ' +
        "list of rows, each with its key stat. What you send is merged into what is " +
        "stored: a stat or group left out is kept, a row is matched by its key, and " +
        "removeRows takes rows out. replace writes the block as exactly what you " +
        "sent. Or, one a call: copyToElement, copyFromElement or defaultRow. Not for " +
        "a placement in the scene at the table. Answers the block as it now is, in " +
        "the same shape, with computed stats worked out.",
      replaces: true,
      input: z.object({
        idStory,
        idElement: id("The element whose own block to set.").optional(),
        placement: placementInput.optional(),
        idSystem: id("The game system, from get_story's statBlockSystems.").optional(),
        values: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("The values to write, as get_stat_block_template's example shows them."),
        removeRows: z
          .record(z.string(), z.array(z.union([z.string(), z.number()])).max(50))
          .optional()
          .describe('Rows to take out of repeating groups, by key: {"attack": ["Claw"]}.'),
        replace: z
          .boolean()
          .default(false)
          .describe("Write the block as exactly the values sent, dropping the rest."),
        copyToElement: z
          .boolean()
          .optional()
          .describe("Copy the placement's block of idSystem onto its element."),
        copyFromElement: z
          .boolean()
          .optional()
          .describe("Copy the element's blocks, every system's, over the placement's."),
        defaultRow: z
          .object({
            group: z.string().max(40).describe("The repeating group's name."),
            rowKey: z.string().max(200).describe("The row's key, as the block shows it."),
          })
          .optional()
          .describe("Make this row of idSystem's block the group's default, by moving it first."),
      }),
    },
    async ({ idStory, idElement, placement: where, idSystem, replace, ...asked }) => {
      const { values, removeRows, defaultRow } = asked;
      const flag = (value: boolean | undefined) => (value === true ? true : undefined);
      const [copyToElement, copyFromElement] = [asked.copyToElement, asked.copyFromElement].map(
        flag,
      );
      const writes = values !== undefined || removeRows !== undefined ? true : undefined;
      const named = [writes, copyToElement, copyFromElement, defaultRow].filter(
        (one) => one !== undefined,
      );
      if (named.length !== 1) {
        return refuse("Name one of values, copyToElement, copyFromElement and defaultRow.");
      }
      const found = await holderOf(idStory, idElement, where);
      if (!found.ok) return refuse(found.error);
      const holder = { idStory, ...found.owner };

      if (copyFromElement) {
        const copied = await sa_copyStatBlocksFromElement(holder);
        return copied.ok
          ? answer({ blocks: copied.blocks.filter((one) => one.stored).map(plainBlock) }, idStory)
          : refuse(copied.error, idStory);
      }
      if (idSystem === undefined) return refuse("Name idSystem, the game system.", idStory);
      if (copyToElement) {
        const copied = await sa_copyStatBlocksToElement(holder, idSystem);
        return copied.ok ? answer({ copied: true }, idStory) : refuse(copied.error, idStory);
      }
      if (defaultRow !== undefined) {
        const { group, rowKey } = defaultRow;
        const starred = await sa_setDefaultRow(holder, idSystem, group, rowKey);
        return starred.ok
          ? answer(plainBlock(starred.block), idStory)
          : refuse(starred.error, idStory);
      }

      const system = await systemOf(idStory, idSystem);
      if (typeof system === "string") return refuse(system, idStory);
      const held = (await sa_getStatBlocks(holder))?.find(
        (one) => one.idSystem === idSystem && one.stored,
      );
      const merged = mergeValues(system, held?.block, values ?? {}, { replace, removeRows });
      if (!merged.ok) return refuse(merged.error, idStory);
      const set = await sa_setStatBlocks(holder, { [systemKey(idSystem)]: merged.block });
      if (!set.ok) return refuse(blockRefusal(set.errors), idStory);
      const now = set.blocks.find((one) => one.idSystem === idSystem);
      return answer(
        { ...(now ? plainBlock(now) : { idSystem }), copiedToElement: set.copiedToElement },
        idStory,
      );
    },
  );

  writeTool(
    server,
    "place_element",
    {
      title: "Place an element in a scene",
      description:
        "Places one of a story's elements in one of its scenes, in the stack named " +
        "or the scene's first. An element already there is placed again, as a copy " +
        "with its own status, label and stat blocks (duplicate says so). Not in a " +
        "complete scene, nor in the scene at the table. Answers the placement with " +
        "its id.",
      replaces: false,
      input: z.object({
        idStory,
        idStoryScene: id("The scene to place it in."),
        idElement: id("The element to place, from list_elements."),
        stack: stack.optional(),
        hidden: z
          .boolean()
          .default(false)
          .describe("Whether it is placed invisible to the players."),
        showInfo: z
          .boolean()
          .optional()
          .describe("Whether the players may read its description in this scene."),
      }),
    },
    async ({ idStory, idStoryScene, idElement, stack, hidden, showInfo }) => {
      if (!(await tellsStory(idStory))) return refuse(NOT_YOUR_STORY);
      if (await atTheTable(idStory, idStoryScene)) return refuse(MCP_SCENE_AT_TABLE, idStory);
      const linked = await sa_linkSceneElement(idStory, idStoryScene, idElement, {
        hidden,
        tag: stack ?? null,
        showInfo,
      });
      if (!linked.ok) return refuse(linked.error, idStory);
      return answer(
        {
          idSceneElement: linked.item.idSceneElement,
          duplicate: linked.duplicate,
          placement: placement(linked.item),
        },
        idStory,
      );
    },
  );

  writeTool(
    server,
    "update_placement",
    {
      title: "Change a placement",
      description:
        "Changes how an element stands in one scene, and nothing about the element " +
        "elsewhere: the placement's label, its own link, its private notes (sent " +
        "with the text as you read it in get_element with this placement; nothing is " +
        "written if it has changed since), its status (READY, INVISIBLE to the " +
        "players, TAPPED for used, or DISABLED for switched off) and the stack it is " +
        "in. Not in a complete scene, nor in the scene at the table. " +
        "Answers the placement as it now is.",
      replaces: true,
      input: z.object({
        idStory,
        placement: placementInput,
        label: shortText
          .optional()
          .describe("What it is called in this scene, such as Goblin 2; null for the element's."),
        url: linkText.optional().describe("The placement's own web address; null for none."),
        urlText: shortText.optional().describe("The words to show for that link; null for none."),
        privateNotes: change("The storyteller's own notes on the element in this scene."),
        status: z.enum(SCENE_ELEMENT_STATUSES).optional().describe("How it stands in the scene."),
        stack: z
          .object({
            from: stack
              .nullable()
              .default(null)
              .describe("The stack it is in now, from get_scene; null when it is in none."),
            to: stack.describe("The stack it is moved to."),
          })
          .optional()
          .describe("Move it to another of the scene's stacks."),
      }),
    },
    async ({ idStory, placement: where, ...asked }) => {
      const { idStoryScene, idSceneElement } = where;
      const { label, url, urlText, privateNotes, status, stack } = asked;
      if (!(await tellsStory(idStory))) return refuse(NOT_YOUR_STORY);
      const links = await sa_listSceneLinks(idStory, idStoryScene);
      if (!links) return refuse(SCENE_NOT_YOURS, idStory);
      const item = links.items.find((one) => one.idSceneElement === idSceneElement);
      if (!item) return refuse(NOT_IN_THIS_SCENE, idStory);
      const read = () =>
        sa_getElementDetail(idStory, elementOf(item), idStoryScene, idSceneElement);
      const detail = await read();
      if (!detail?.link) return refuse(NOT_IN_THIS_SCENE, idStory);
      const own = nothingIn(label, url, urlText, privateNotes);
      if (own && nothingIn(status, stack)) return refuse(MCP_NOTHING_TO_CHANGE, idStory);
      const { element, link } = detail;
      const stale = staleText({ privateNotes }, link);
      if (stale) return refuse(stale, idStory);
      if (await atTheTable(idStory, idStoryScene)) return refuse(MCP_SCENE_AT_TABLE, idStory);

      const saved: string[] = [];
      if (!own) {
        // The run form saves the element's fields with the placement's, so
        // the element's go back as they were read.
        const written = await sa_updateSceneElement(idStory, idStoryScene, idSceneElement, {
          kind: element.kind,
          name: element.name,
          initialName: element.initialName ?? "",
          title: element.title ?? "",
          description: element.description ?? "",
          notes: element.notes ?? "",
          privateNotes: element.privateNotes ?? "",
          url: element.url ?? "",
          urlText: element.urlText ?? "",
          audioMode: element.audioMode ?? null,
          status: element.status,
          sceneStatus: link.status,
          sceneUrl: url === undefined ? (link.url ?? "") : (url ?? ""),
          sceneUrlText: urlText === undefined ? (link.urlText ?? "") : (urlText ?? ""),
          sceneLabel: label === undefined ? (link.label ?? "") : (label ?? ""),
          scenePrivateNotes: next(privateNotes, link.privateNotes),
        });
        if (!written.ok) return refuse(formRefusal(written.errors), idStory);
        saved.push("text");
      }
      if (stack !== undefined) {
        const moved = await sa_moveSceneElement(
          idStory,
          idStoryScene,
          idSceneElement,
          stack.from,
          stack.to,
        );
        if (!moved.ok) return refuseAfter(moved.error, saved, idStory);
        saved.push("stack");
      }
      if (status !== undefined) {
        const stood = await sa_setSceneElementStatus(idStory, idStoryScene, idSceneElement, status);
        if (!stood.ok) return refuseAfter(stood.error, saved, idStory);
      }
      const now = (await read())?.link;
      return answer(now ? placementDetail(now) : null, idStory);
    },
  );

  writeTool(
    server,
    "copy_scene_elements",
    {
      title: "Copy elements between scenes",
      description:
        "Copies placements from another scene of the same story into a scene, each " +
        "as it stands there: its status, label, private notes, link, stat blocks " +
        "and pictures, in the stack of the same name where the scene has one. Leave " +
        "the placements out to copy every one. The scene copied from is only read, " +
        "so it may be complete; the scene copied into may not be, nor be at the " +
        "table. All are copied or none. Answers the new placements.",
      replaces: false,
      input: z.object({
        idStory,
        idStoryScene: id("The scene to copy into."),
        idSourceScene: id("The scene to copy from."),
        idSceneElements: z
          .array(id("A placement's id in the scene copied from."))
          .min(1)
          .max(COPY_ELEMENTS_MAX)
          .optional()
          .describe("The placements to copy, from get_scene; leave out for all of them."),
      }),
    },
    async ({ idStory, idStoryScene, idSourceScene, idSceneElements }) => {
      if (!(await tellsStory(idStory))) return refuse(NOT_YOUR_STORY);
      if (await atTheTable(idStory, idStoryScene)) return refuse(MCP_SCENE_AT_TABLE, idStory);
      let ids = idSceneElements;
      if (ids === undefined) {
        const source = await sa_listSceneLinks(idStory, idSourceScene);
        if (!source) return refuse(SCENE_NOT_YOURS, idStory);
        ids = source.items.flatMap((item) => item.idSceneElement ?? []);
        if (ids.length === 0)
          return refuse("That scene has nothing placed in it to copy.", idStory);
      }
      const copied = await sa_copySceneElements(idStory, idStoryScene, idSourceScene, ids);
      return copied.ok
        ? answer({ placements: copied.items.map(placement) }, idStory)
        : refuse(copied.error, idStory);
    },
  );

  writeTool(
    server,
    "add_hand",
    {
      title: "Give an element a hand",
      description:
        "Gives an element of a story you tell a hand (a set of cards it holds) made " +
        "from one of the story's hand templates (get_element with handTemplates " +
        "lists the ones it has no hand of yet): " +
        "the hand takes the template's name, layout and deck, and its starting " +
        "cards are drawn from that deck at random, which takes them out of the " +
        "deck. Not for an element placed in the scene at the table. Answers the hand, how many " +
        "cards were drawn and how many the deck was short.",
      replaces: false,
      input: z.object({
        idStory,
        idElement: id("The element to give the hand to."),
        idHandTemplate: id("The hand template, from get_element's handTemplates."),
      }),
    },
    async ({ idStory, idElement, idHandTemplate }) => {
      const found = await holderOf(idStory, idElement, undefined, true);
      if (!found.ok) return refuse(found.error);
      const made = await sa_addHandFromTemplate({ idElement }, idHandTemplate);
      return made.ok
        ? answer({ hand: made.hand, drawn: made.drawn, short: made.short }, idStory)
        : refuse(made.error, idStory);
    },
  );

  writeTool(
    server,
    "update_hand",
    {
      title: "Change a hand",
      description:
        "Changes a hand of an element of a story you tell, or of one placement of " +
        "it: its name, layout, home deck and slots. A hand made from a template " +
        "takes a layout only; the rest stays the template's. No card is drawn, " +
        "played or moved here. Not for a placement in the scene at the table, nor " +
        "an element placed there. Answers the hand as it now is.",
      replaces: true,
      input: z.object({
        idStory,
        idElement: id("The element whose hand it is.").optional(),
        placement: placementInput.optional(),
        idHand: id("The hand's id, from get_element."),
        name: z.string().max(100).optional().describe("The hand's name."),
        layout: z.enum(OFFERED_LAYOUTS).optional().describe("How the hand is laid out."),
        idDeck: id("One of the story's decks.")
          .nullable()
          .optional()
          .describe("The deck the hand draws from; null for none."),
        slots: z
          .array(z.string().max(40))
          .max(12)
          .optional()
          .describe("An Equipment hand's slot names."),
      }),
    },
    async ({ idStory, idElement, placement: where, idHand, name, layout, idDeck, slots }) => {
      if (nothingIn(name, layout, idDeck, slots)) return refuse(MCP_NOTHING_TO_CHANGE);
      const found = await holderOf(idStory, idElement, where, true);
      if (!found.ok) return refuse(found.error);
      const hand = (await sa_listHands(found.owner))?.find((one) => one.idHand === idHand);
      if (!hand) return refuse("That hand is not one of this element's.", idStory);
      const saved = await sa_saveHand({
        owner: found.owner,
        idHand,
        name: name ?? hand.name,
        // A layout no longer offered stays as it is unless the call names one.
        layout: layout ?? (hand.layout as (typeof OFFERED_LAYOUTS)[number]),
        idDeck: idDeck === undefined ? hand.idDeck : idDeck,
        slots: slots ?? hand.slots,
      });
      return saved.ok ? answer(saved.hand, idStory) : refuse(formRefusal(saved.errors), idStory);
    },
  );
}
