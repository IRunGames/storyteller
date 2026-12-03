import { readCardRolls, readStatBlockNeeds, rollFormula } from "./card-rolls";
import {
  propertyKey,
  SORT_LABELS,
  type GroupField,
  type SortColumn,
  type SortField,
} from "./deck-schemas";
import { fieldLabel as orderFieldLabel } from "./decks";
import type { ReplaceLosses, UpdateGroup } from "./deck-update";

// How the Update dialog words what it shows: a field of an item by the name
// the deck form or the card dialog gives it, a field's value as those forms
// show it, and what Take everything costs the storyteller. The values are
// the raw snapshot values lib/deck-update.ts hands over (snake_case keys,
// kinds as their enum labels, lists as arrays), so the words are found here
// rather than in the comparison, which knows nothing of the screen.

const SETTINGS_LABELS: Record<string, string> = {
  name: "Name",
  description: "Description",
  kind: "Kind",
  spent_returns_directly: "Spent cards return directly",
  group_by: "Groups",
  sort_column: "Sort by",
  sort_descending: "Direction",
  stat_block_needs: "Stat blocks needed",
};

const CARD_TYPE_LABELS: Record<string, string> = {
  type_title: "Title",
  details: "Details",
  tags: "Tags",
};

// As the deck form's hand template fields name them; the hand type is given
// as its layout (lib/deck-update.ts).
const HAND_TEMPLATE_LABELS: Record<string, string> = {
  name: "Name",
  layout: "Layout",
  slots: "Slots",
  starting_draw: "Starting cards",
};

// The card dialog calls a card's description its Text.
const CARD_LABELS: Record<string, string> = {
  title: "Title",
  description: "Text",
  kind: "Kind",
  tags: "Tags",
  card_type: "Card type",
  copies: "Copies",
  counter_max: "Counter max",
  is_selectable: "Selectable",
  face_image_url: "Face image address",
  rolls: "Rolls",
  properties: "Properties",
};

const KIND_LABELS: Record<string, string> = {
  STANDARD: "Standard",
  SUPPLY: "Supply",
  STATIC: "Static",
  SPENDABLE: "Spendable",
  TAPPABLE: "Tappable",
};

/**
 * A field of an item as the form that edits it names it. A key the
 * snapshots gain later, which no form names yet, reads as its words.
 */
export function fieldLabel(group: UpdateGroup, field: string): string {
  const labels =
    group === "settings"
      ? SETTINGS_LABELS
      : group === "cardType"
        ? CARD_TYPE_LABELS
        : group === "handTemplate"
          ? HAND_TEMPLATE_LABELS
          : CARD_LABELS;
  const words = field.replaceAll("_", " ");
  return labels[field] ?? words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * A field's value in words: a kind or a card order as the forms say it (the
 * groupings joined with " › ", a property sort as "Level (property)"),
 * Descending or Ascending for the direction, Yes or No for a switch, a list
 * joined, a card with no limit Unlimited (the name of the ∞ in the deck's card table),
 * and nothing at all None. A deck's needs are the stat block names joined; a
 * card's rolls are each "label: formula", joined by "; ". Other values with
 * parts of their own (a card's properties) are shown as stored.
 */
export function fieldValue(field: string, value: unknown): string {
  if (field === "copies" && (value === null || value === undefined)) return "Unlimited";
  if (value === null || value === undefined || value === "") return "None";
  if (field === "kind" && typeof value === "string") return KIND_LABELS[value] ?? value;
  if (field === "sort_column" && typeof value === "string") {
    if (propertyKey(value) !== null) return `${orderFieldLabel(value as SortField)} (property)`;
    return SORT_LABELS[value as SortColumn] ?? value;
  }
  if (field === "group_by" && Array.isArray(value)) {
    if (value.length === 0) return "None";
    return value.map((one) => orderFieldLabel(String(one) as GroupField)).join(" › ");
  }
  if (field === "sort_descending" && typeof value === "boolean") {
    return value ? "Descending" : "Ascending";
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (field === "stat_block_needs") {
    const names = readStatBlockNeeds(value).map((need) => need.group);
    return names.length === 0 ? "None" : names.join(", ");
  }
  if (field === "rolls") {
    const rolls = readCardRolls(value).map((roll) => `${roll.label}: ${rollFormula(roll)}`);
    return rolls.length === 0 ? "None" : rolls.join("; ");
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "None";
    return value.map((one) => (typeof one === "string" ? one : JSON.stringify(one))).join(", ");
  }
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/**
 * What Take everything costs the storyteller, one sentence per count that is
 * not 0, as its question lists them. A new card they left unticked in an
 * earlier update is not offered again (it is as if they had removed it), so
 * it comes back with the cards they removed.
 */
export function replaceLossLines(losses: ReplaceLosses): string[] {
  const { overwritten, restored, ownCards, dealtReturned, handsLetGo } = losses;
  const lines: string[] = [];
  if (overwritten > 0) {
    lines.push(
      `${overwritten} ${plural(overwritten, "card you changed is", "cards you changed are")} overwritten with the design's.`,
    );
  }
  if (restored > 0) {
    lines.push(
      `${restored} ${plural(restored, "card you removed or skipped comes", "cards you removed or skipped come")} back.`,
    );
  }
  if (ownCards > 0) {
    lines.push(
      `${ownCards} ${plural(ownCards, "card of your own is", "cards of your own are")} deleted.`,
    );
  }
  if (dealtReturned > 0) {
    lines.push(
      `${dealtReturned} ${plural(dealtReturned, "dealt card goes", "dealt cards go")} back to the deck.`,
    );
  }
  if (handsLetGo > 0) {
    lines.push(
      `${handsLetGo} ${plural(handsLetGo, "hand stops", "hands stop")} following a hand template that goes, and ${plural(handsLetGo, "keeps its", "keep their")} cards.`,
    );
  }
  return lines;
}

/** What taking a card the design removed does to the cards of it that are dealt. */
export function dealtLine(dealt: number): string {
  return `returns ${dealt} ${plural(dealt, "dealt card", "dealt cards")}`;
}

/** What taking a hand template's removal does: the hands following it stop following it. */
export function followingLine(following: number): string {
  return `${following} ${plural(following, "hand follows", "hands follow")} it`;
}
