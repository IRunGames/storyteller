import { z } from "zod";

// How a play space draws its elements: as pills, or as portrait cards in
// one of four sizes. The storyteller chooses for a scene
// (story_scenes.element_view, card_size), which is what the scene opens with
// on their own tables and what a player is shown until they choose for
// themselves. A player has a third view, Big text, the display table.

export const SCENE_ELEMENT_VIEWS = ["PILL", "CARD"] as const;
export type SceneElementView = (typeof SCENE_ELEMENT_VIEWS)[number];

export const CARD_SIZES = ["SMALL", "MEDIUM", "LARGE", "XLARGE"] as const;
export type CardSize = (typeof CARD_SIZES)[number];

/** A player's views: the scene's two, and Big text, the display table. */
export const PLAYER_VIEWS = ["TEXT", ...SCENE_ELEMENT_VIEWS] as const;
export type PlayerView = (typeof PLAYER_VIEWS)[number];

/** How a scene draws its elements. The size is kept while the view is Pills, for when it is Cards again. */
export type ElementView = { view: SceneElementView; size: CardSize };

/** The columns' defaults: pills, and Medium for the first time Cards is chosen. */
export const DEFAULT_ELEMENT_VIEW: ElementView = { view: "PILL", size: "MEDIUM" };

/** How wide a card is drawn at each size; its height follows from CARD_ASPECT. */
export const CARD_WIDTHS: Record<CardSize, string> = {
  SMALL: "8rem",
  MEDIUM: "11rem",
  LARGE: "15rem",
  XLARGE: "20rem",
};

/**
 * How wide a card is drawn once it is expanded, from its own button or
 * because its picture is up for the players: twice its size's width.
 */
export const EXPANDED_CARD_WIDTHS: Record<CardSize, string> = {
  SMALL: "16rem",
  MEDIUM: "22rem",
  LARGE: "30rem",
  XLARGE: "40rem",
};

/**
 * A card's width over its height: portrait, as a playing card is cut. A
 * card of a picture wider than tall is turned on its side, its width over
 * its height the other way up (PlayCardFrame).
 */
export const CARD_ASPECT = 5 / 7;

const isSceneView = (value: unknown): value is SceneElementView =>
  SCENE_ELEMENT_VIEWS.includes(value as SceneElementView);
const isCardSize = (value: unknown): value is CardSize => CARD_SIZES.includes(value as CardSize);
const isPlayerView = (value: unknown): value is PlayerView =>
  PLAYER_VIEWS.includes(value as PlayerView);

/**
 * The scene's view from its two columns. A CHECK holds each to its values,
 * so the defaults are only for a scene built by hand, as a test's is.
 */
export function elementViewOf(view: unknown, size: unknown): ElementView {
  return {
    view: isSceneView(view) ? view : DEFAULT_ELEMENT_VIEW.view,
    size: isCardSize(size) ? size : DEFAULT_ELEMENT_VIEW.size,
  };
}

/**
 * What the storyteller's switch sends: the view, and the size when one was
 * pressed. Left out, the scene keeps the size it has.
 */
export const sceneElementViewSchema = z.object({
  view: z.enum(SCENE_ELEMENT_VIEWS),
  size: z.enum(CARD_SIZES).optional(),
});

/** A player's own view of one story's table, in place of the storyteller's suggestion. */
export type PlayerChoice = { view: PlayerView; size: CardSize };

function isPlayerChoice(value: unknown): value is PlayerChoice {
  if (typeof value !== "object" || value === null) return false;
  const { view, size } = value as Record<string, unknown>;
  return isPlayerView(view) && isCardSize(size);
}

/** The stored preference as a map of choices by story id, with anything else dropped. */
function choices(stored: unknown): Record<string, PlayerChoice> {
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) return {};
  return Object.fromEntries(
    Object.entries(stored).filter((entry): entry is [string, PlayerChoice] =>
      isPlayerChoice(entry[1]),
    ),
  );
}

/**
 * The player's own choice for a story, from the preference that holds one
 * per story (PLAY_ELEMENT_VIEW), or null when they have made none and so
 * follow the storyteller. The preference is whatever JSON was stored, so
 * anything that is not a choice reads as none rather than breaking the
 * table.
 */
export function playerChoiceOf(stored: unknown, idStory: number): PlayerChoice | null {
  return choices(stored)[String(idStory)] ?? null;
}

/**
 * The preference with one story's choice set, or with null taken out, so
 * the player follows the storyteller there again. The other stories' are
 * kept.
 */
export function withPlayerChoice(
  stored: unknown,
  idStory: number,
  choice: PlayerChoice | null,
): Record<string, PlayerChoice> {
  const { [String(idStory)]: _was, ...rest } = choices(stored);
  return choice === null ? rest : { ...rest, [String(idStory)]: choice };
}
