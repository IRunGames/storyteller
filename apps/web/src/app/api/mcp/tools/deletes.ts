// The MCP server's delete tool (docs/mcp.md). One tool for everything an AI
// may delete, and it deletes nothing on the AI's word: the first request
// finds the row, works out what would go with it, and hands the app a
// question to put to the person; only a second request carrying a yes, for
// the very same arguments, runs the action the board's own trashcan runs.
// The app makes both requests, so to the AI it is one call. An app that
// cannot ask is refused, and the board is the way.
import { createHash } from "node:crypto";
import {
  CLIENT_CAPABILITIES_META_KEY,
  acceptedContent,
  inputRequired,
  type ClientCapabilities,
  type McpServer,
  type ServerContext,
} from "@modelcontextprotocol/server";
import * as z from "zod";
import { sa_getElementDetail, sa_listElementHistory } from "@/components/elements/actions";
import { sa_deleteHand, sa_listHands } from "@/components/hands/actions";
import {
  sa_deleteElement,
  sa_deleteStoryScene,
  sa_getStorySceneForEdit,
} from "@/components/prep/actions";
import { sa_listSceneLinks, sa_unlinkSceneElement } from "@/components/scene-elements/actions";
import { sa_deleteStorySession, sa_getSessionForEdit } from "@/components/stories/actions";
import {
  sa_deleteAttachment,
  sa_detachFromHolder,
  sa_listAttachments,
} from "@/components/uploads/actions";
import { confirmState } from "@/lib/mcp-state";
import {
  MCP_CONFIRM_MISMATCH,
  MCP_DELETE_AT_TABLE,
  MCP_DELETE_CANNOT_ASK,
  MCP_NOT_THERE,
  NOT_YOUR_STORY,
} from "@/lib/messages";
import { attachmentLabel } from "@/lib/run";
import { answer, deleteTool, refuse, type ToolAnswer, type ToolQuestion } from "../tool";
import {
  holderInput,
  holderOfInput,
  id,
  idStory,
  placedAtTable,
  placementInput,
  tablePlacements,
  tableScene,
  tellsStory,
  type Holder,
} from "./shared";

const TOOL = "delete";

const WHAT = [
  "session",
  "scene",
  "element",
  "placement",
  "hand",
  "file",
  "file-on-holder",
] as const;
const input = z.object({
  idStory,
  what: z.enum(WHAT).describe("What kind of thing to delete."),
  id: id(
    "Its id: the session's, scene's, element's, hand's or file's. Not for a placement.",
  ).optional(),
  placement: placementInput.optional().describe("For what placement: the placement to take out."),
  holder: holderInput
    .optional()
    .describe(
      "For a hand: the element or placement that holds it. For file-on-holder: the " +
        "session, scene, element or placement the file comes off.",
    ),
});

type Input = z.infer<typeof input>;

/** A call as find reads it: the holder as the actions name one. */
type Named = Omit<Input, "holder"> & { holder?: Holder };

/** What the person is asked, and the delete their yes runs. */
type Target = { ok: true; question: string; remove: () => Promise<string | null> };
type Refusal = { ok: false; error: string };

const gone: Refusal = { ok: false, error: MCP_NOT_THERE };
const atTable: Refusal = { ok: false, error: MCP_DELETE_AT_TABLE };

/** "1 hand", "3 hands". */
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** An action's answer as the reason it refused, or null when it did the delete. */
const refusalOf = (result: { ok: true } | { ok: false; error: string }) =>
  result.ok ? null : result.error;

/** How many hands a scene's placements hold between them. */
async function handsOn(idSceneElements: number[]): Promise<number> {
  const held = await Promise.all(
    idSceneElements.map((idSceneElement) => sa_listHands({ idSceneElement })),
  );
  return held.reduce((total, hands) => total + (hands?.length ?? 0), 0);
}

/**
 * Finds what a call names, through the reads the board makes, and says what
 * would go with it. Refused when it is not this story's, or is part of the
 * scene at the table.
 */
async function find({
  idStory,
  what,
  id: named,
  placement,
  holder,
}: Named): Promise<Target | Refusal> {
  if (what === "placement") {
    if (!placement)
      return { ok: false, error: "Name the placement: its scene and idSceneElement." };
    const { idStoryScene, idSceneElement } = placement;
    if ((await tableScene(idStory)) === idStoryScene) return atTable;
    const links = await sa_listSceneLinks(idStory, idStoryScene);
    const item = links?.items.find((one) => one.idSceneElement === idSceneElement);
    if (!item) return gone;
    const hands = await handsOn([idSceneElement]);
    return {
      ok: true,
      question:
        `Take ${item.fields?.name ?? item.label} out of the scene?` +
        (hands === 0 ? "" : ` The ${count(hands, "hand")} it holds there go with it.`) +
        " The element itself stays in the story.",
      remove: async () =>
        refusalOf(await sa_unlinkSceneElement(idStory, idStoryScene, idSceneElement)),
    };
  }
  if (named === undefined) return { ok: false, error: "Name its id." };
  const id = named;
  switch (what) {
    case "session": {
      const session = await sa_getSessionForEdit(id);
      if (session?.idStory !== idStory) return gone;
      const scenes = session.scenes.filter((scene) => scene.idStorySession === id).length;
      const name = session.values.title || "with no title";
      return {
        ok: true,
        question:
          `Delete the session ${name}? Its list of players goes with it. ` +
          (scenes === 0 ? "" : `Its ${count(scenes, "scene")} stay in the story, in no session.`),
        remove: async () => refusalOf(await sa_deleteStorySession(id)),
      };
    }
    case "scene": {
      const scene = await sa_getStorySceneForEdit(id);
      if (scene?.idStory !== idStory) return gone;
      if ((await tableScene(idStory)) === id) return atTable;
      const links = (await sa_listSceneLinks(idStory, id))?.items ?? [];
      const hands = await handsOn(links.flatMap((item) => item.idSceneElement ?? []));
      const placed = `the ${count(links.length, "element")} placed in it`;
      const with_ =
        links.length === 0
          ? ""
          : hands === 0
            ? ` and ${placed}`
            : `, ${placed} and the ${count(hands, "hand")} they hold`;
      return {
        ok: true,
        question:
          `Delete the scene ${scene.values.title}${with_}? The elements themselves ` +
          "stay in the story, and so does what was said in the scene.",
        remove: async () => refusalOf(await sa_deleteStoryScene(id)),
      };
    }
    case "element": {
      const detail = await sa_getElementDetail(idStory, id);
      if (!detail) return gone;
      if ([...(await tablePlacements(idStory)).values()].includes(id)) return atTable;
      const [history, hands] = await Promise.all([
        sa_listElementHistory(idStory, id, null, 0),
        sa_listHands({ idElement: id }),
      ]);
      const scenes = history?.rows.length ?? 0;
      const where =
        scenes === 0
          ? "It is in no scene."
          : `It comes out of ${history?.hasMore ? "every scene" : `the ${count(scenes, "scene")}`} it is placed in.`;
      const held = hands?.length ? ` Its ${count(hands.length, "hand")} of cards go with it.` : "";
      return {
        ok: true,
        question: `Delete the element ${detail.element.name}? ${where}${held}`,
        remove: async () => refusalOf(await sa_deleteElement(id)),
      };
    }
    case "hand": {
      if (holder?.kind !== "ELEMENT" && holder?.kind !== "SCENE_ELEMENT") {
        return {
          ok: false,
          error: "Name the hand's element or placement as the holder (ELEMENT or PLACEMENT).",
        };
      }
      const owner =
        holder.kind === "ELEMENT" ? { idElement: holder.id } : { idSceneElement: holder.id };
      const hand = (await sa_listHands(owner))?.find((one) => one.idHand === id);
      if (hand?.idStory !== idStory) return gone;
      // The table shows the hands of what is placed in its scene, the
      // element's own as well as the placement's.
      const live =
        holder.kind === "ELEMENT"
          ? await placedAtTable(idStory, holder.id)
          : (await tablePlacements(idStory)).has(holder.id);
      if (live) return atTable;
      return {
        ok: true,
        question:
          `Delete the hand ${hand.name}?` +
          (hand.cards.length === 0
            ? ""
            : ` Its ${count(hand.cards.length, "card")} go back to their decks.`),
        remove: async () => refusalOf(await sa_deleteHand(id)),
      };
    }
    case "file": {
      const file = (await sa_listAttachments("STORY", idStory)).find(
        (one) => one.idAttachment === id && one.idStory === idStory,
      );
      if (!file) return gone;
      return {
        ok: true,
        question:
          `Delete the file ${attachmentLabel(file)}? It comes off every session, scene ` +
          "and element that uses it, and a drawing made on it goes with it.",
        remove: async () => {
          await sa_deleteAttachment(id, { dropDrawing: true });
          return null;
        },
      };
    }
    case "file-on-holder": {
      if (!holder) return { ok: false, error: "Name what the file comes off as the holder." };
      const table = await tableScene(idStory);
      if (
        (holder.kind === "STORY_SCENE" && holder.id === table) ||
        (holder.kind === "ELEMENT" && (await placedAtTable(idStory, holder.id))) ||
        (holder.kind === "SCENE_ELEMENT" && (await tablePlacements(idStory)).has(holder.id))
      ) {
        return atTable;
      }
      const file = (await sa_listAttachments(holder.kind, holder.id)).find(
        (one) => one.idAttachment === id && one.idStory === idStory,
      );
      if (!file) return gone;
      return {
        ok: true,
        question:
          `Take the file ${attachmentLabel(file)} off this ` +
          `${holder.kind.toLowerCase().replace("story_", "").replace("scene_element", "placement")}? ` +
          "The file itself stays in the story.",
        remove: async () => refusalOf(await sa_detachFromHolder(holder.kind, holder.id, [id])),
      };
    }
  }
}

/** A digest of what a call names, which its confirmation is held to. */
function digest({ idStory, what, id, placement, holder }: Named): string {
  const named = [
    idStory,
    what,
    id ?? null,
    placement?.idStoryScene ?? null,
    placement?.idSceneElement ?? null,
    holder?.kind ?? null,
    holder?.id ?? null,
  ];
  return createHash("sha256").update(JSON.stringify(named)).digest("hex");
}

/**
 * Whether the app can put a question to the person: it says so in the
 * capabilities each 2026-07-28 request carries. A 2025-era request carries
 * none, and has no way to answer one here, since nothing is kept between
 * requests.
 */
function canAsk(ctx: ServerContext): boolean {
  // The SDK types the envelope without its keys, so the one read is named here.
  const envelope = ctx.mcpReq.envelope as Record<string, unknown> | undefined;
  const capabilities = envelope?.[CLIENT_CAPABILITIES_META_KEY] as ClientCapabilities | undefined;
  const elicitation = capabilities?.elicitation;
  if (!elicitation) return false;
  // An app that names no mode takes a form; one that names only another does not.
  return Object.keys(elicitation).length === 0 || "form" in elicitation;
}

const confirmation = z.object({
  confirm: z.boolean().describe("Yes, delete it. This cannot be undone."),
});

export function registerDeleteTool(server: McpServer) {
  deleteTool(
    server,
    TOOL,
    {
      title: "Delete",
      description:
        "Deletes one thing from a story you tell: a session, a scene, an element, a " +
        "placement (an element taken out of one scene), a hand, a file, or a file " +
        "taken off the session, scene, element or placement that uses it " +
        "(file-on-holder; the file stays). Call it once: Storyteller shows the person " +
        "a question in the app naming what goes with it, and you get deleted true, " +
        "or deleted false when they said no. Do not ask them yourself first, and do " +
        "not call again after a no unless they ask. It cannot be undone. Not for " +
        "anything in the scene at the table.",
      input,
    },
    async (given, ctx): Promise<ToolAnswer | ToolQuestion> => {
      const { idStory } = given;
      if (!(await tellsStory(idStory))) return refuse(NOT_YOUR_STORY);
      if (!canAsk(ctx)) return refuse(MCP_DELETE_CANNOT_ASK, idStory);
      const holder = given.holder ? holderOfInput(given.holder) : undefined;
      if (typeof holder === "string") return refuse(holder, idStory);
      const args: Named = { ...given, holder };
      const target = await find(args);
      if (!target.ok) return refuse(target.error, idStory);

      // Already checked by the server before this ran (requestState.verify):
      // unchanged, in time, and made for this person through this app.
      const state = ctx.mcpReq.requestState<{ tool: string; args: string }>();
      const answered = "confirm" in (ctx.mcpReq.inputResponses ?? {});
      if (state === undefined || !answered) {
        return {
          ask: inputRequired({
            inputRequests: {
              confirm: inputRequired.elicit({
                message: target.question,
                requestedSchema: confirmation,
              }),
            },
            requestState: await confirmState().mint({ tool: TOOL, args: digest(args) }, ctx),
          }),
        };
      }
      if (state.tool !== TOOL || state.args !== digest(args)) {
        return refuse(MCP_CONFIRM_MISMATCH, idStory);
      }
      const said = acceptedContent(ctx.mcpReq.inputResponses, "confirm", confirmation);
      if (said?.confirm !== true) {
        return answer({ deleted: false, why: "The person did not confirm it." }, idStory);
      }
      const refused = await target.remove();
      return refused === null ? answer({ deleted: true }, idStory) : refuse(refused, idStory);
    },
  );
}
