"use server";

import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { storyTemplate } from "@/db/stat-block-systems";
import {
  announceRoll,
  holderRollAs,
  statBlockTarget,
  type StatBlockHolder,
} from "@/db/stat-rolls";
import {
  handOwnerAccess,
  ownedCard,
  ownedHand,
  ownedSceneElement,
} from "@/db/story-access";
import { requireAccount } from "@/lib/authorize";
import {
  cardRollLabel,
  cardRollNotation,
  MAX_CARD_ROLLS,
  nothingToRoll,
  readCardRolls,
  readStatBlockNeeds,
  rollFromSchema,
  rollStatFrom,
  type RollFrom,
} from "@/lib/card-rolls";
import { rollDice } from "@/lib/dice";
import { handOwnerSchema, type HandOwner } from "@/lib/hand-schemas";
import { CARD_NOT_IN_A_HAND, NOTHING_TO_ROLL } from "@/lib/messages";
import type { Roll } from "@/lib/roll";
import { idSchema } from "@/lib/schemas";
import {
  carriedGroups,
  hasStats,
  isRepeating,
  rowsOf,
  systemKey,
  tidyStatBlock,
  type StatBlock,
  type StatBlockDefinition,
} from "@/lib/stat-blocks";

const { cards, deckCards, decks } = schema;

// Rolling a dealt card's rolls at the table, apart from hands/actions.ts
// because it is its own concern: it reads the holder's stats through the
// story template and says the roll in the chat as a stat's die does
// (sa_rollStat). A roll changes nothing, so it takes none of the locks a
// write to a hand takes, and a complete scene's hand rolls as an open one's
// does, as that copy's stat dice still roll.

const NOT_YOURS = "That card is not yours to roll.";

/** A card's roll: the roll, and whether the chat has it or only the caller does. */
export type RollCardResult =
  | { ok: true; roll: Roll; posted: boolean }
  | { ok: false; error: string };

const rollIndexSchema = z
  .int()
  .min(0)
  .max(MAX_CARD_ROLLS - 1);

/**
 * Whose stats a hand's roll reads. A scene copy's hand reads its own copy,
 * whatever link was passed. An element's hand reads the copy whose pill
 * opened the panel, which must be a link of that same element in the story
 * (a complete scene's too, since a roll changes nothing), else the
 * element's own. Null when the link passed is not such a link. The owner has
 * already been checked as the caller's, in idStory.
 */
async function rollHolder(
  userId: string,
  idStory: number,
  owner: HandOwner,
  from: RollFrom,
): Promise<StatBlockHolder | null> {
  if ("idSceneElement" in owner) {
    return { idStory, idSceneElement: owner.idSceneElement };
  }
  if (from.idSceneElement === undefined) {
    return { idStory, idElement: owner.idElement };
  }
  const copy = await ownedSceneElement(userId, from.idSceneElement, {
    allowLocked: true,
    idStory,
  });
  if (!copy.ok || copy.link.idElement !== owner.idElement) return null;
  return { idStory, idSceneElement: copy.link.idSceneElement };
}

/** The template a holder's rolls read, and the holder's stored block of it. */
type HolderTemplate = {
  definition: StatBlockDefinition | null;
  block: StatBlock | undefined;
};

/**
 * The story template (the story's own copy, else its system's) and the
 * holder's block of it, read through statBlockTarget as the stat dice read
 * them. No definition when the story has no template with stats, so every
 * stat a roll names counts as missing. Null when statBlockTarget refuses the
 * holder.
 */
async function holderTemplate(
  userId: string,
  holder: StatBlockHolder,
): Promise<HolderTemplate | null> {
  const template = await storyTemplate(holder.idStory);
  if (!template || !hasStats(template.definition)) {
    return { definition: null, block: undefined };
  }
  const checked = await statBlockTarget(userId, holder, template.idSystem);
  if (!checked.ok) return null;
  return {
    definition: checked.system.definition,
    block: checked.found.blocks[systemKey(template.idSystem)],
  };
}

/**
 * Rolls one of a dealt card's rolls with its holder's live stats, read only
 * through the needs of the card's deck, and says it in the chat as the
 * holder's stat dice would: kept to the caller while the copy is invisible or
 * no session is being played. An element's hand passes the link whose pill
 * opened the panel, if any, in `from`.
 */
export async function sa_rollCard(
  idCard: number,
  rollIndex: number,
  from: RollFrom = {},
): Promise<RollCardResult> {
  const user = await requireAccount();
  const id = idSchema.safeParse(idCard);
  const index = rollIndexSchema.safeParse(rollIndex);
  const rollFrom = rollFromSchema.safeParse(from);
  if (!id.success || !index.success || !rollFrom.success) {
    return { ok: false, error: NOT_YOURS };
  }
  const owned = await ownedCard(user.id, id.data);
  if (!owned) return { ok: false, error: NOT_YOURS };
  if (owned.idHand === null) return { ok: false, error: CARD_NOT_IN_A_HAND };
  const hand = await ownedHand(user.id, owned.idHand);
  if (!hand) return { ok: false, error: NOT_YOURS };

  const [card] = await db
    .select({
      title: deckCards.title,
      rolls: deckCards.rolls,
      needs: decks.statBlockNeeds,
    })
    .from(cards)
    .innerJoin(deckCards, eq(deckCards.idDeckCard, cards.idDeckCard))
    .innerJoin(decks, eq(decks.idDeck, deckCards.idDeck))
    .where(eq(cards.idCard, id.data))
    .limit(1);
  if (!card) return { ok: false, error: NOT_YOURS };
  const roll = readCardRolls(card.rolls)[index.data];
  if (!roll) return { ok: false, error: NOTHING_TO_ROLL };

  const holder = await rollHolder(
    user.id,
    hand.idStory,
    hand.owner,
    rollFrom.data,
  );
  if (!holder) return { ok: false, error: NOT_YOURS };
  const template = await holderTemplate(user.id, holder);
  if (!template) return { ok: false, error: NOT_YOURS };
  const needs = readStatBlockNeeds(card.needs).map((need) => need.group);
  const stat = rollStatFrom(roll, needs, template.definition, template.block);

  const notation = cardRollNotation(roll, stat);
  if (notation === "") return { ok: false, error: nothingToRoll(stat) };
  const as = await holderRollAs(holder);
  if (!as) return { ok: false, error: NOT_YOURS };
  const result = rollDice(
    notation,
    cardRollLabel(as.title, card.title, roll, stat),
  );
  if (!result.ok) return result;
  const posted = await announceRoll(holder.idStory, user.id, result.roll, as.quiet);
  return { ok: true, roll: result.roll, posted };
}

/**
 * The names of the story template's stat blocks that a hand's holder
 * carries, in template order, the holder found as a roll finds it; [] when
 * the story has no template with stats. A hands section reads it once to say
 * which of its decks' needs the holder lacks. Null when the owner is not the
 * caller's, or the link passed is not one of the element's.
 */
export async function sa_heldStatBlocks(
  owner: HandOwner,
  from: RollFrom = {},
): Promise<string[] | null> {
  const user = await requireAccount();
  const parsedOwner = handOwnerSchema.safeParse(owner);
  const rollFrom = rollFromSchema.safeParse(from);
  if (!parsedOwner.success || !rollFrom.success) return null;
  const access = await handOwnerAccess(user.id, parsedOwner.data);
  if (!access) return null;
  const holder = await rollHolder(
    user.id,
    access.idStory,
    parsedOwner.data,
    rollFrom.data,
  );
  if (!holder) return null;
  const template = await holderTemplate(user.id, holder);
  if (!template) return null;
  if (!template.definition) return [];
  // As the roll reads it: a repeating block with no rows is missing.
  const tidy = template.block
    ? tidyStatBlock(template.definition, template.block)
    : undefined;
  return carriedGroups(template.definition, tidy)
    .filter(
      (group) =>
        !isRepeating(group) || rowsOf(group, tidy?.[group.name]).length > 0,
    )
    .map((group) => group.name);
}
