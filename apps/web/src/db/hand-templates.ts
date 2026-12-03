import { asc, count, eq } from "drizzle-orm";
import { db } from "@/db";
import type { Tx } from "@/db/decks";
import { decks, handTemplates, hands, sHandTypes } from "@/db/schema";
import type { DeckOwner } from "@/lib/deck-schemas";
import { HAND_LAYOUTS, type HandLayout } from "@/lib/hand-schemas";
import type { HandTemplate } from "@/lib/hand-template-schemas";

// Reads of a deck's hand templates. Who may read them is decided by the
// caller (editableDeck); nothing here checks.

const LAYOUT_TITLES = new Set<string>(Object.keys(HAND_LAYOUTS));

/** The deck's own templates, by name, each with the number of hands following it. */
export async function readHandTemplates(owner: DeckOwner, idDeck: number): Promise<HandTemplate[]> {
  const rows = await db
    .select({
      idHandTemplate: handTemplates.idHandTemplate,
      name: handTemplates.name,
      layoutTitle: sHandTypes.typeTitle,
      slots: handTemplates.slots,
      startingDraw: handTemplates.startingDraw,
      handCount: count(hands.idHand),
    })
    .from(handTemplates)
    .innerJoin(sHandTypes, eq(sHandTypes.idHandType, handTemplates.idHandType))
    .leftJoin(hands, eq(hands.idHandTemplate, handTemplates.idHandTemplate))
    .where(
      "design" in owner ? eq(handTemplates.idDeckDesign, idDeck) : eq(handTemplates.idDeck, idDeck),
    )
    .groupBy(handTemplates.idHandTemplate, sHandTypes.typeTitle)
    .orderBy(asc(handTemplates.name), asc(handTemplates.idHandTemplate));
  return rows.map(({ layoutTitle, handCount, ...row }) => ({
    ...row,
    layout: (LAYOUT_TITLES.has(layoutTitle) ? layoutTitle : "grid") as HandLayout,
    handCount: Number(handCount),
  }));
}

/** One of a story's decks with the hand templates it holds, as an element is offered them. */
export type StoryDeckTemplates = {
  idDeck: number;
  deckName: string;
  templates: { idHandTemplate: number; name: string; layout: HandLayout; startingDraw: number }[];
};

/** Every deck of the story that holds hand templates, by name, with its templates by name. */
export async function storyTemplates(
  executor: Tx | typeof db,
  idStory: number,
): Promise<StoryDeckTemplates[]> {
  const rows = await executor
    .select({
      idDeck: decks.idDeck,
      deckName: decks.name,
      idHandTemplate: handTemplates.idHandTemplate,
      name: handTemplates.name,
      layoutTitle: sHandTypes.typeTitle,
      startingDraw: handTemplates.startingDraw,
    })
    .from(decks)
    .innerJoin(handTemplates, eq(handTemplates.idDeck, decks.idDeck))
    .innerJoin(sHandTypes, eq(sHandTypes.idHandType, handTemplates.idHandType))
    .where(eq(decks.idStory, idStory))
    .orderBy(
      asc(decks.name),
      asc(decks.idDeck),
      asc(handTemplates.name),
      asc(handTemplates.idHandTemplate),
    );
  const byDeck: StoryDeckTemplates[] = [];
  for (const { idDeck, deckName, layoutTitle, ...template } of rows) {
    let deck = byDeck.at(-1);
    if (deck?.idDeck !== idDeck) {
      deck = { idDeck, deckName, templates: [] };
      byDeck.push(deck);
    }
    deck.templates.push({
      ...template,
      layout: (LAYOUT_TITLES.has(layoutTitle) ? layoutTitle : "grid") as HandLayout,
    });
  }
  return byDeck;
}
