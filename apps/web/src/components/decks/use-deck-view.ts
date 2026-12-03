"use client";

import { useCallback, useMemo } from "react";
import { useUserPreferences } from "@/components/preferences/user-preferences-provider";
import type { DeckOwner } from "@/lib/deck-schemas";
import type { HiddenValues } from "@/lib/decks";
import { deckViewPreferenceKey } from "@/lib/preference-keys";
import type { JsonValue } from "@/lib/user-preference-schemas";

/** How one person views one deck's cards: ungrouped or not, and the values switched off. */
export type DeckView = {
  ungrouped: boolean;
  hidden: HiddenValues;
  setUngrouped: (ungrouped: boolean) => void;
  /** Switches off exactly these values (valueTokens) of one grouping. */
  setHidden: (field: string, tokens: string[]) => void;
  /** Switches every value back on. */
  showAll: () => void;
};

type Stored = { ungrouped: boolean; hidden: HiddenValues };

/**
 * A stored view as far as it reads: `ungrouped` a boolean, `hidden` an object
 * of string lists. Anything else, a value from an older shape or edited by
 * hand, reads as the default (grouped, nothing hidden) rather than breaking
 * the list.
 */
function readStored(value: JsonValue | undefined): Stored {
  const stored: Stored = { ungrouped: false, hidden: {} };
  if (!value || typeof value !== "object" || Array.isArray(value)) return stored;
  if (typeof value.ungrouped === "boolean") stored.ungrouped = value.ungrouped;
  const hidden = value.hidden;
  if (hidden && typeof hidden === "object" && !Array.isArray(hidden)) {
    for (const [field, tokens] of Object.entries(hidden)) {
      if (Array.isArray(tokens) && tokens.every((token) => typeof token === "string")) {
        stored.hidden[field] = tokens as string[];
      }
    }
  }
  return stored;
}

/**
 * The deck editor's and Pick's view of one deck, kept among the user's
 * preferences under deckViewPreferenceKey, so it follows them from one
 * visit, and one browser, to the next, and the two lists share it. A value
 * switched off that no card has any more is kept but hides nothing
 * (hideValues), so it comes back into force if such a card does.
 */
export function useDeckView(owner: DeckOwner, idDeck: number | null): DeckView {
  const preferences = useUserPreferences();
  const key = idDeck === null ? null : deckViewPreferenceKey(owner, idDeck);
  const stored = useMemo(
    () => readStored(key === null ? undefined : preferences.get(key)),
    [preferences, key],
  );

  const save = useCallback(
    (next: Stored) => {
      if (key !== null) void preferences.set(key, next);
    },
    [preferences, key],
  );

  return {
    ungrouped: stored.ungrouped,
    hidden: stored.hidden,
    setUngrouped: (ungrouped) => save({ ...stored, ungrouped }),
    setHidden: (field, tokens) => {
      const hidden = { ...stored.hidden };
      if (tokens.length) hidden[field] = tokens;
      else delete hidden[field];
      save({ ...stored, hidden });
    },
    showAll: () => save({ ...stored, hidden: {} }),
  };
}
