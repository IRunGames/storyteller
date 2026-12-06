import { z } from "zod";
import type { schema } from "@/db";
import { readStatBlocks } from "@/lib/stat-block-schemas";
import { healthLevel, type StatBlockSystem } from "@/lib/stat-blocks";

// What goes over a story's state topic: the shape of each message the
// storyteller's table publishes and the players' table reads. Shared by both
// sides, so it holds no database or React code of its own; the zod schemas
// are what the browser checks an incoming message against, since anything
// could be published to a topic it can read.

/** The database's element row, as Drizzle types it. */
export type ElementRow = typeof schema.elements.$inferSelect;
/** The database's scene_elements row, as Drizzle types it. */
export type SceneElementRow = typeof schema.sceneElements.$inferSelect;

// A timestamp as JSON carries it: ISO 8601, or null for a column left empty.
const isoDate = z.string().nullable();
const tags = z.array(z.string());

/**
 * An element as the players may see it: every column but the two the
 * database builds for itself (search_text, activity_log). The notes are
 * the players' own, written from their table, so they go whole. Timestamps
 * are ISO strings, since the message is JSON. imageUrl is the picture the
 * players are given for the element in the scene, worked out on the way out
 * by the players' read model (playerSceneElementImageUrl in
 * db/attachment-url.ts), so the players' table need not ask again: the
 * link's or the element's cover, and for an annotated picture the players'
 * copy, never the raw picture. imageFogCovered says that copy shows nothing
 * of the picture, fogged whole (sceneElementFogCovered), for the note the
 * pill lays over it. imageFogActive says it has fog on it anywhere
 * (sceneElementFogActive), for the mark in the storyteller's full-size
 * preview: only the storyteller's own reads set it, so a broadcast to the
 * players never carries it.
 */
export const publicElementSchema = z.object({
  idElement: z.number().int(),
  idStory: z.number().int(),
  kind: z.string(),
  status: z.string(),
  initialName: z.string().nullable(),
  name: z.string(),
  title: z.string().nullable(),
  description: z.string().nullable(),
  notes: z.string().nullable(),
  imageUrl: z.string().nullable(),
  // Optional, so a message from a server that predates it still reads.
  imageFogCovered: z.boolean().optional(),
  imageFogActive: z.boolean().optional(),
  url: z.string().nullable(),
  urlText: z.string().nullable(),
  tags,
  pendingAt: isoDate,
  readyAt: isoDate,
  inactiveAt: isoDate,
  createdAt: isoDate,
  updatedAt: isoDate,
});
export type PublicElement = z.infer<typeof publicElementSchema>;

/**
 * An element's link to a scene as the players may see it: every column but
 * activity_log and stat_blocks, and of its stats only how full the story's
 * health indicator is (health, 0 to 100, null for no drop).
 */
export const publicSceneElementSchema = z.object({
  idSceneElement: z.number().int(),
  idStoryScene: z.number().int(),
  idElement: z.number().int(),
  status: z.string(),
  tags,
  elementShowing: z.string(),
  showInfo: z.boolean(),
  url: z.string().nullable(),
  urlText: z.string().nullable(),
  label: z.string().nullable(),
  // Optional, so a message from a server that predates it still reads.
  health: z.number().int().min(0).max(100).nullable().optional(),
  readyAt: isoDate,
  invisibleAt: isoDate,
  tappedAt: isoDate,
  disabledAt: isoDate,
  createdAt: isoDate,
  updatedAt: isoDate,
});
export type PublicSceneElement = z.infer<typeof publicSceneElementSchema>;

const iso = (date: Date | null) => (date ? date.toISOString() : null);

/**
 * The element row with its private columns left out, ready to publish.
 * The description and the external link go only while the link's show_info
 * allows them: the topic is one every player can read, so what they are not
 * to know yet is kept off it here, not hidden by their page.
 */
export function toPublicElement(
  row: ElementRow,
  imageUrl: string | null,
  showInfo: boolean,
  imageFogCovered: boolean,
  imageFogActive = false,
): PublicElement {
  // Picked field by field rather than spread, so a column added to elements
  // later does not reach the players until someone decides it should.
  return {
    idElement: row.idElement,
    idStory: row.idStory,
    kind: row.kind,
    status: row.status,
    initialName: row.initialName,
    name: row.name,
    title: row.title,
    description: showInfo ? row.description : null,
    notes: row.notes,
    imageUrl,
    imageFogCovered,
    ...(imageFogActive ? { imageFogActive: true } : {}),
    url: showInfo ? row.url : null,
    urlText: showInfo ? row.urlText : null,
    tags: row.tags,
    pendingAt: iso(row.pendingAt),
    readyAt: iso(row.readyAt),
    inactiveAt: iso(row.inactiveAt),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

/**
 * The link row with its activity log left out, ready to publish. Picked
 * field by field, as the element is: scene_elements.show_image is not sent,
 * since what the players' preview shows is a pulse (below), not state, and
 * the link's own external link goes only while its show_info allows it, as
 * the element's does. Its stat blocks stay off the topic whole: the players
 * learn only how full the health indicator of the story's template is
 * (storyTemplate), for the pill's drop, and nothing with no template.
 */
export function toPublicSceneElement(
  row: SceneElementRow,
  template: Pick<StatBlockSystem, "idSystem" | "definition"> | null,
): PublicSceneElement {
  return {
    idSceneElement: row.idSceneElement,
    idStoryScene: row.idStoryScene,
    idElement: row.idElement,
    status: row.status,
    tags: row.tags,
    elementShowing: row.elementShowing,
    showInfo: row.showInfo,
    url: row.showInfo ? row.url : null,
    urlText: row.showInfo ? row.urlText : null,
    label: row.label,
    health: healthLevel(template, readStatBlocks(row.statBlocks)),
    readyAt: iso(row.readyAt),
    invisibleAt: iso(row.invisibleAt),
    tappedAt: iso(row.tappedAt),
    disabledAt: iso(row.disabledAt),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

// Every message says which story it is about and when it was made, and
// carries a version so a later shape can be told from this one.
const base = { v: z.literal(1), at: z.string(), idStory: z.number().int() };

/**
 * The pulses this build answers on a `scene_element.custom` message: the
 * storyteller's tack opening an element's picture full size on the players'
 * table, and closing it again. A preview.open from the pin in a pill's
 * full-size preview names one of the element's other pictures and carries
 * it as the players see it (pulsedPictureOf); without one, the pill's own
 * picture is opened. A pulse is something that happens, not state:
 * nothing is written for it, a table that was not listening never hears of
 * it, and the message's `custom` is open (passthrough) so a later pulse can
 * carry more than an action without a new message shape.
 */
export const SCENE_ELEMENT_PULSES = ["preview.open", "preview.close"] as const;
export type ScenePulse = (typeof SCENE_ELEMENT_PULSES)[number];

export function isScenePulse(action: unknown): action is ScenePulse {
  return SCENE_ELEMENT_PULSES.includes(action as ScenePulse);
}

/** What a pulse carries: its action, and whatever else that action needs. */
export const scenePulseSchema = z.looseObject({ action: z.string() });
export type ScenePulseCustom = z.infer<typeof scenePulseSchema>;

/** A picture a preview.open pulse carries: its address as the players see it, and whether fog covers it whole. */
export type PulsedPicture = { url: string; fogCovered: boolean };

const pulsedPictureSchema = z.object({ url: z.string(), fogCovered: z.boolean() });

/** The picture a pulse carries, or null for none or one this build cannot read. */
export function pulsedPictureOf(custom: ScenePulseCustom): PulsedPicture | null {
  const parsed = pulsedPictureSchema.safeParse(custom.picture);
  return parsed.success ? parsed.data : null;
}

/**
 * The messages on a story's state topic. An element the players may see
 * comes whole, element and link together, whenever either changes;
 * `removed` is the only word of one they may not see, or that has left the
 * scene, and carries ids alone. `scene.changed` says the table moved to
 * another scene, or the scene's own stacks or status changed, which is
 * cheaper to reload than to describe. `scene_element.custom` is a pulse
 * about one link of a scene (SCENE_ELEMENT_PULSES), named by the link and
 * its element since an element may be in the scene more than once, which
 * the players' table acts on and does not keep. `resources.changed` says the
 * story resources the players see may have changed, so a table's resources
 * menu reads them again (sa_listStoryResources); it carries nothing, since
 * what each person sees is theirs to ask for.
 */
export const storyEventSchema = z.discriminatedUnion("type", [
  z.object({
    ...base,
    type: z.literal("scene_element.upserted"),
    element: publicElementSchema,
    sceneElement: publicSceneElementSchema,
  }),
  z.object({
    ...base,
    type: z.literal("scene_element.removed"),
    idStoryScene: z.number().int(),
    idElement: z.number().int(),
    idSceneElement: z.number().int().nullable(),
  }),
  z.object({
    ...base,
    type: z.literal("scene.changed"),
    idStoryScene: z.number().int().nullable(),
  }),
  z.object({
    ...base,
    type: z.literal("session.updated"),
    idStorySession: z.number().int(),
    title: z.string().nullable(),
  }),
  z.object({
    ...base,
    type: z.literal("resources.changed"),
  }),
  z.object({
    ...base,
    type: z.literal("scene_element.custom"),
    idStoryScene: z.number().int(),
    idElement: z.number().int(),
    idSceneElement: z.number().int(),
    custom: scenePulseSchema,
  }),
]);
export type StoryEvent = z.infer<typeof storyEventSchema>;

/** A message as read off the topic, or null for one that is not one of ours. */
export function parseStoryEvent(raw: unknown): StoryEvent | null {
  const parsed = storyEventSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** What a message is about, in a few words, for a log of them. */
export function storyEventTitle(event: StoryEvent): string {
  switch (event.type) {
    case "scene_element.upserted":
      return `${event.type} · ${event.element.name} (${event.sceneElement.status})`;
    case "scene_element.removed":
      return `${event.type} · element ${event.idElement}`;
    case "scene.changed":
      return `${event.type} · scene ${event.idStoryScene ?? "none"}`;
    case "session.updated":
      return `${event.type} · ${event.title ?? "untitled"}`;
    case "scene_element.custom":
      return `${event.type} · element ${event.idElement} (${event.custom.action})`;
    case "resources.changed":
      return event.type;
  }
}
