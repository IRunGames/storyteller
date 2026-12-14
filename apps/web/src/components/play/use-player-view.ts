"use client";

import { useUserPreferences } from "@/components/preferences/user-preferences-provider";
import {
  playerChoiceOf,
  withPlayerChoice,
  type CardSize,
  type ElementView,
  type PlayerView,
} from "@/lib/element-view";
import { PLAY_ELEMENT_VIEW } from "@/lib/preference-keys";

/**
 * How one player sees one story's table: as its storyteller suggests for
 * the scene (story_scenes.element_view, card_size) until the player chooses
 * for themselves, and from then on as they chose, whatever the storyteller
 * suggests next. A player on Big text because they need it is never moved
 * off it by someone else's switch.
 *
 * The choice is the player's preference, one entry per story
 * (PLAY_ELEMENT_VIEW), so it is the same on every device and the next time
 * the story is played. Choosing what the storyteller suggests takes the
 * entry out again, so the player goes back to following the storyteller:
 * the switch marks that option for them.
 */
export function usePlayerView(
  idStory: number,
  suggested: ElementView,
): {
  /** The view to draw. */
  view: PlayerView;
  /** The cards' size to draw, and to choose Cards with. */
  size: CardSize;
  /** The player has chosen for this story, and is not following the storyteller. */
  isOwnChoice: boolean;
  /** The switch was pressed. */
  choose: (view: PlayerView, size: CardSize) => void;
} {
  const preferences = useUserPreferences();
  const stored = preferences.get(PLAY_ELEMENT_VIEW);
  const own = playerChoiceOf(stored, idStory);

  function choose(view: PlayerView, size: CardSize) {
    const followsSuggestion =
      view === suggested.view && (view !== "CARD" || size === suggested.size);
    void preferences.set(
      PLAY_ELEMENT_VIEW,
      withPlayerChoice(stored, idStory, followsSuggestion ? null : { view, size }),
    );
  }

  return {
    view: own?.view ?? suggested.view,
    size: own?.size ?? suggested.size,
    isOwnChoice: own !== null,
    choose,
  };
}
