"use server";

import { and, asc, count, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import { lockDeckForEdit, readDecks, type Deck, type Tx } from "@/db/decks";
import { DealRefused, followTemplates } from "@/db/hand-writes";
import { ownedStory } from "@/db/story-access";
import { requireAccount, type DbUser } from "@/lib/authorize";
import { pgErrorCode } from "@/lib/db-errors";
import {
  changesReplacing,
  changesTaking,
  clashingTemplateName,
  clashingTypeTitle,
  deckReplaceLosses,
  deckUpdateItems,
  type CopyState,
  type DeckChanges,
  type DesignState,
  type ReplaceLosses,
  type Snapshot,
  type UpdateItem,
} from "@/lib/deck-update";
import { idSchema } from "@/lib/schemas";

const { cardDesigns, cards, deckCards, deckDesigns, decks, handTemplates, sCardTypes } = schema;

// Update and Take everything: a story's copy of a deck design takes some of
// what the design changed since the copy's version, or becomes the design
// again (spec Domain "Update", "Take everything", Schema 14). What to offer
// and what to write is decided in lib/deck-update.ts, from the design and the
// copy read here as the SQL snapshot functions build them
// (db/functions/deck_snapshots.sql); every snapshot written here is built by
// the same functions, so it agrees byte for byte with what
// instantiate_deck_design wrote. Only the storyteller of the copy's story may
// update it.
//
// Apply and Take everything are one edit each (one transaction: the copy's
// version rises by one). They lock the design FOR SHARE first, so it cannot
// change while it is read and taken from (its editor locks it FOR UPDATE, and
// instantiate_deck_design FOR SHARE); then, as every edit of a story's deck
// does, the story FOR SHARE and the copy FOR UPDATE (lockDeckForEdit); then
// rows. The design comes first because deleting a design locks it and then
// its copies (clearing their link, ON DELETE SET NULL): taking the copy first
// would make the two wait on each other. Under the copy's lock no card of it
// can be dealt or played (a deal holds it FOR SHARE), so the cards out
// counted for the kind rule stay counted. Each refuses when the design or the
// copy is no longer at the version the storyteller reviewed.

export type { Deck } from "@/db/decks";
export type { ReplaceLosses, UpdateField, UpdateItem } from "@/lib/deck-update";

/**
 * What Update offers a copy: the design's version and the copy's it was read
 * at (Apply and Take everything are refused once either has moved), the
 * items, and what Take everything would cost.
 */
export type DeckUpdate = {
  designVersion: number;
  deckVersion: number;
  items: UpdateItem[];
  replaceLosses: ReplaceLosses;
};

export type DeckUpdateResult = { ok: true; deck: Deck } | { ok: false; error: string };

const NOT_YOURS_DECK = "That deck is not yours to change.";
const DECK_GONE = "That deck no longer exists.";
const DESIGN_GONE = "That deck design no longer exists.";
const DESIGN_CHANGED = "The design changed while you were looking; review it again.";
const DECK_CHANGED = "This deck changed while you were looking; review it again.";
// The deck editor's words for the same rule (sa_saveDeck in actions.ts).
const KIND_WITH_CARDS_OUT = "Return every card of this deck before changing its kind.";
const TITLE_TAKEN = (title: string) => `This deck already has a card type called "${title}".`;
const NAME_TAKEN = (name: string) => `This deck already has a hand template called "${name}".`;
// Two of the deck's card types, or hand templates, trading names in one
// update (rare: the design swapped two names) meet the unique name one row
// at a time.
const TITLES_CROSSED =
  "Two card types or hand templates of this deck would share a name; rename one and try again.";

/** A design's or a deck's version, as Update read it. */
const versionSchema = z.int32().min(1);

/** The items ticked, by key (lib/deck-update.ts, UpdateItem.key). */
const takeKeysSchema = z
  .array(z.string().regex(/^(settings|(type|card|hand):-?\d{1,10})$/))
  .max(20_000);

/** A refusal found inside the transaction; throwing it rolls back whatever was written. */
class UpdateRefused extends Error {}

/**
 * A rule of the database's that refused a write, by the message it raised:
 * read from the pg error, which Drizzle puts on the cause of its own, never
 * from the wrapper, whose text names the query.
 */
function databaseRefusal(error: unknown): string | null {
  for (const candidate of [(error as { cause?: unknown } | null)?.cause, error]) {
    const raised = candidate as { code?: unknown; message?: unknown } | null | undefined;
    if (raised?.code === "P0001" && typeof raised.message === "string") return raised.message;
  }
  return null;
}

/**
 * A deck of a story the caller tells, with its story and its design (null
 * once the design is deleted, and for a deck made from nothing); null for
 * another's deck, or none.
 */
async function deckOfCaller(
  user: DbUser,
  idDeck: number,
): Promise<{ idStory: number; idDeckDesign: number | null } | null> {
  const [deck] = await db
    .select({ idStory: decks.idStory, idDeckDesign: decks.idDeckDesign })
    .from(decks)
    .where(eq(decks.idDeck, idDeck))
    .limit(1);
  if (!deck || !(await ownedStory(user.id, deck.idStory))) return null;
  return deck;
}

/**
 * The copy as Update compares it: its design and the design's version it is
 * at, its settings, card types, cards and hand templates as the snapshot
 * functions build them, each with its source and snapshot, how many of each
 * card are dealt and how many hands follow each template.
 * Null for no such deck, and for one made from nothing. Its version is the
 * copy's own, which every edit of it raises. A table in a snapshot
 * call (`card_snapshot(${deckCards})`) is written as its name, which Postgres
 * reads as the whole row, so each overload gets the row it is for.
 */
async function readCopy(
  tx: Tx,
  idDeck: number,
): Promise<{ idDeckDesign: number | null; version: number; state: CopyState } | null> {
  const [deck] = await tx
    .select({
      idDeckDesign: decks.idDeckDesign,
      version: decks.version,
      deckDesignVersion: decks.deckDesignVersion,
      content: sql<Snapshot>`deck_settings_snapshot(${decks})`,
      snapshot: decks.sourceSnapshot,
    })
    .from(decks)
    .where(eq(decks.idDeck, idDeck));
  if (!deck || deck.deckDesignVersion === null) return null;
  const cardTypes = await tx
    .select({
      id: sCardTypes.idCardType,
      sourceId: sCardTypes.idCardTypeSource,
      content: sql<Snapshot>`card_type_snapshot(${sCardTypes})`,
      snapshot: sCardTypes.sourceSnapshot,
    })
    .from(sCardTypes)
    .where(eq(sCardTypes.idDeck, idDeck))
    .orderBy(asc(sCardTypes.idCardType));
  const deckCardRows = await tx
    .select({
      id: deckCards.idDeckCard,
      sourceId: deckCards.idCardDesign,
      content: sql<Snapshot>`card_snapshot(${deckCards})`,
      snapshot: deckCards.sourceSnapshot,
      // Spelled out: in a one-table select Drizzle writes a column in a SQL
      // field without its table, which would make the subquery compare
      // cards.id_deck_card with itself.
      dealt: sql<number>`(select count(*)::int from cards as dealt where dealt.id_deck_card = deck_cards.id_deck_card)`,
    })
    .from(deckCards)
    .where(eq(deckCards.idDeck, idDeck))
    .orderBy(asc(deckCards.idDeckCard));
  const templateRows = await tx
    .select({
      id: handTemplates.idHandTemplate,
      sourceId: handTemplates.idHandTemplateSource,
      content: sql<Snapshot>`hand_template_snapshot(${handTemplates})`,
      snapshot: handTemplates.sourceSnapshot,
      // Spelled out, as `dealt` is above.
      following: sql<number>`(select count(*)::int from hands as following where following.id_hand_template = hand_templates.id_hand_template)`,
    })
    .from(handTemplates)
    .where(eq(handTemplates.idDeck, idDeck))
    .orderBy(asc(handTemplates.idHandTemplate));
  return {
    idDeckDesign: deck.idDeckDesign,
    version: deck.version,
    state: {
      deckDesignVersion: deck.deckDesignVersion,
      settings: { content: deck.content, snapshot: deck.snapshot ?? null },
      cardTypes: cardTypes.map((type) => ({ ...type, snapshot: type.snapshot ?? null })),
      cards: deckCardRows.map((card) => ({ ...card, snapshot: card.snapshot ?? null })),
      handTemplates: templateRows.map((template) => ({
        ...template,
        snapshot: template.snapshot ?? null,
      })),
    },
  };
}

/**
 * The design as Update compares it, its parts as the snapshot functions build
 * them; null once it is deleted. `share` holds it FOR SHARE for the rest of
 * the caller's transaction, so an edit or a deletion of it waits for the
 * update; its cards, card types and hand templates are read under that lock,
 * as they stay.
 */
async function readDesign(
  tx: Tx,
  idDeckDesign: number,
  share: boolean,
): Promise<DesignState | null> {
  const query = tx
    .select({
      version: deckDesigns.version,
      settings: sql<Snapshot>`deck_settings_snapshot(${deckDesigns})`,
    })
    .from(deckDesigns)
    .where(eq(deckDesigns.idDeckDesign, idDeckDesign));
  const [design] = share ? await query.for("share") : await query;
  if (!design) return null;
  const cardTypes = await tx
    .select({
      id: sCardTypes.idCardType,
      content: sql<Snapshot>`card_type_snapshot(${sCardTypes})`,
      addedInVersion: sCardTypes.addedInVersion,
    })
    .from(sCardTypes)
    .where(eq(sCardTypes.idDeckDesign, idDeckDesign))
    .orderBy(asc(sCardTypes.idCardType));
  const designCards = await tx
    .select({
      id: cardDesigns.idCardDesign,
      content: sql<Snapshot>`card_snapshot(${cardDesigns})`,
      addedInVersion: cardDesigns.addedInVersion,
    })
    .from(cardDesigns)
    .where(eq(cardDesigns.idDeckDesign, idDeckDesign))
    .orderBy(asc(cardDesigns.idCardDesign));
  const designTemplates = await tx
    .select({
      id: handTemplates.idHandTemplate,
      content: sql<Snapshot>`hand_template_snapshot(${handTemplates})`,
      addedInVersion: handTemplates.addedInVersion,
    })
    .from(handTemplates)
    .where(eq(handTemplates.idDeckDesign, idDeckDesign))
    .orderBy(asc(handTemplates.idHandTemplate));
  return { ...design, cardTypes, cards: designCards, handTemplates: designTemplates };
}

/** How many of the deck's cards are dealt, all of them in its story. */
async function cardsOut(tx: Tx, idDeck: number): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(cards)
    .innerJoin(deckCards, eq(deckCards.idDeckCard, cards.idDeckCard))
    .where(eq(deckCards.idDeck, idDeck));
  return Number(row?.n ?? 0);
}

/**
 * Deletes deck cards of the copy, which returns their dealt cards (cards go
 * with their deck card, ON DELETE CASCADE). The deck cards and then their
 * dealt cards are locked FOR UPDATE in id order first, the order a deal takes
 * them in after the deck.
 */
async function deleteDeckCards(tx: Tx, idDeck: number, ids: number[]) {
  if (!ids.length) return;
  const ofDeck = and(eq(deckCards.idDeck, idDeck), inArray(deckCards.idDeckCard, ids));
  await tx
    .select({ id: deckCards.idDeckCard })
    .from(deckCards)
    .where(ofDeck)
    .orderBy(asc(deckCards.idDeckCard))
    .for("update");
  await tx
    .select({ id: cards.idCard })
    .from(cards)
    .where(inArray(cards.idDeckCard, ids))
    .orderBy(asc(cards.idCard))
    .for("update");
  await tx.delete(deckCards).where(ofDeck);
}

/**
 * Writes the changes into the copy, under the caller's locks, in an order
 * the deck's rules can follow: what goes first (so its title is free and its
 * dealt cards no longer count against a change of kind), then the settings
 * (so the cards come in under the deck's new kind), then the card types (so
 * the cards can be filed under them), then the cards, then the hand
 * templates. A design card's card
 * type becomes the copy's type copied from it, as instantiate_deck_design
 * maps it; a card whose type the copy has not got (the storyteller left the
 * new type out, or removed their copy of it) comes in with none. A card
 * overwritten by Apply keeps its place in the copy's order (changes.
 * takeCardOrder); a new one comes in at the design's. A hand template
 * removed lets the hands following it go (ON DELETE SET NULL); one
 * overwritten rewrites them (followTemplates), each locked after the copy, as
 * a template's own save does.
 */
async function writeChanges(
  tx: Tx,
  userId: string,
  copy: { idStory: number; idDeck: number; idDeckDesign: number; state: CopyState },
  design: DesignState,
  changes: DeckChanges,
) {
  const { idStory, idDeck, idDeckDesign } = copy;
  await deleteDeckCards(tx, idDeck, changes.deleteCards);
  if (changes.deleteTypes.length) {
    await tx
      .delete(sCardTypes)
      .where(
        and(eq(sCardTypes.idDeck, idDeck), inArray(sCardTypes.idCardType, changes.deleteTypes)),
      );
  }
  if (changes.deleteTemplates.length) {
    await tx
      .delete(handTemplates)
      .where(
        and(
          eq(handTemplates.idDeck, idDeck),
          inArray(handTemplates.idHandTemplate, changes.deleteTemplates),
        ),
      );
  }

  if (changes.settings) {
    const kind = design.settings.kind;
    // A Standard deck's cards and a Supply's are dealt by different rules,
    // so the kind holds while any card of the deck is out, as in the editor.
    if (kind !== copy.state.settings.content.kind && (await cardsOut(tx, idDeck)) > 0) {
      throw new UpdateRefused(KIND_WITH_CARDS_OUT);
    }
    await tx.execute(sql`
      UPDATE decks AS d
      SET name                   = ds.name,
          description            = ds.description,
          source_text            = ds.source_text,
          source_link            = ds.source_link,
          kind                   = ds.kind::text::decks_kind,
          spent_returns_directly = ds.spent_returns_directly,
          sort_by_tags           = ds.sort_by_tags,
          sort_tags              = ds.sort_tags,
          sort_column            = ds.sort_column,
          sort_descending        = ds.sort_descending,
          stat_block_needs       = ds.stat_block_needs,
          source_snapshot        = deck_settings_snapshot(ds),
          id_updated_by_user     = ${userId}::uuid
      FROM deck_designs AS ds
      WHERE d.id_deck = ${idDeck}
        AND ds.id_deck_design = ${idDeckDesign}`);
    // A Standard deck's cards keep no copies of their own: a deck turned
    // Standard clears those its untaken cards had, as the editor does.
    if (kind === "STANDARD") {
      await tx
        .update(deckCards)
        .set({ copies: null })
        .where(and(eq(deckCards.idDeck, idDeck), isNotNull(deckCards.copies)));
    }
  }

  if (changes.overwriteTypes.length) {
    await tx.execute(sql`
      UPDATE s_card_types AS ct
      SET type_title         = t.type_title,
          details            = t.details,
          tags               = t.tags,
          source_snapshot    = card_type_snapshot(t),
          id_updated_by_user = ${userId}::uuid
      FROM s_card_types AS t
      WHERE ct.id_deck = ${idDeck}
        AND ct.id_card_type_source = t.id_card_type
        AND t.id_deck_design = ${idDeckDesign}
        AND t.id_card_type IN ${changes.overwriteTypes}`);
  }
  if (changes.insertTypes.length) {
    await tx.execute(sql`
      INSERT INTO s_card_types (id_deck, type_title, details, tags, id_card_type_source,
                                source_snapshot, id_created_by_user, id_updated_by_user)
      SELECT ${idDeck}, t.type_title, t.details, t.tags, t.id_card_type,
             card_type_snapshot(t), ${userId}::uuid, ${userId}::uuid
      FROM s_card_types AS t
      WHERE t.id_deck_design = ${idDeckDesign}
        AND t.id_card_type IN ${changes.insertTypes}
      ORDER BY t.id_card_type`);
  }

  if (changes.overwriteCards.length) {
    await tx.execute(sql`
      UPDATE deck_cards AS dc
      SET title              = cs.title,
          description        = cs.description,
          kind               = cs.kind::text::deck_cards_kind,
          tags               = cs.tags,
          id_card_type       = copy_type.id_card_type,
          copies             = cs.copies,
          counter_max        = cs.counter_max,
          is_selectable      = cs.is_selectable,
          face_image_url     = cs.face_image_url,
          ${changes.takeCardOrder ? sql`sort_order = cs.sort_order,` : sql``}
          rolls              = cs.rolls,
          properties         = cs.properties,
          source_snapshot    = card_snapshot(cs),
          id_updated_by_user = ${userId}::uuid
      FROM card_designs AS cs
               LEFT JOIN s_card_types AS copy_type
                         ON copy_type.id_deck = ${idDeck}
                             AND copy_type.id_card_type_source = cs.id_card_type
      WHERE dc.id_deck = ${idDeck}
        AND dc.id_card_design = cs.id_card_design
        AND cs.id_deck_design = ${idDeckDesign}
        AND cs.id_card_design IN ${changes.overwriteCards}`);
  }
  if (changes.insertCards.length) {
    await tx.execute(sql`
      INSERT INTO deck_cards (id_deck, id_card_design, title, description, kind, tags, id_card_type,
                              copies, counter_max, is_selectable, face_image_url, sort_order, rolls,
                              properties, source_snapshot, id_created_by_user, id_updated_by_user)
      SELECT ${idDeck}, cs.id_card_design, cs.title, cs.description, cs.kind::text::deck_cards_kind,
             cs.tags, copy_type.id_card_type, cs.copies, cs.counter_max, cs.is_selectable,
             cs.face_image_url, cs.sort_order, cs.rolls, cs.properties, card_snapshot(cs),
             ${userId}::uuid, ${userId}::uuid
      FROM card_designs AS cs
               LEFT JOIN s_card_types AS copy_type
                         ON copy_type.id_deck = ${idDeck}
                             AND copy_type.id_card_type_source = cs.id_card_type
      WHERE cs.id_deck_design = ${idDeckDesign}
        AND cs.id_card_design IN ${changes.insertCards}
      ORDER BY cs.id_card_design`);
  }

  if (changes.overwriteTemplates.length) {
    const { rows } = await tx.execute<{ id: number }>(sql`
      UPDATE hand_templates AS ht
      SET name               = t.name,
          id_hand_type       = t.id_hand_type,
          slots              = t.slots,
          starting_draw      = t.starting_draw,
          source_snapshot    = hand_template_snapshot(t),
          id_updated_by_user = ${userId}::uuid
      FROM hand_templates AS t
      WHERE ht.id_deck = ${idDeck}
        AND ht.id_hand_template_source = t.id_hand_template
        AND t.id_deck_design = ${idDeckDesign}
        AND t.id_hand_template IN ${changes.overwriteTemplates}
      RETURNING ht.id_hand_template AS id`);
    await followTemplates(
      tx,
      userId,
      idStory,
      rows.map((row) => row.id),
    );
  }
  if (changes.insertTemplates.length) {
    await tx.execute(sql`
      INSERT INTO hand_templates (id_deck, name, id_hand_type, slots, starting_draw,
                                  id_hand_template_source, source_snapshot, id_created_by_user,
                                  id_updated_by_user)
      SELECT ${idDeck}, t.name, t.id_hand_type, t.slots, t.starting_draw, t.id_hand_template,
             hand_template_snapshot(t), ${userId}::uuid, ${userId}::uuid
      FROM hand_templates AS t
      WHERE t.id_deck_design = ${idDeckDesign}
        AND t.id_hand_template IN ${changes.insertTemplates}
      ORDER BY t.id_hand_template`);
  }
}

/**
 * The review is recorded: the copy is now at the design's version, and every
 * part it shares with the design remembers the design's content now, taken
 * or not, so what was skipped is offered again only when the design changes
 * it again. A part the design removed that the copy kept (its removal
 * skipped) has no content in the design left to remember, and the design can
 * never change it again, so it is the story's own from now on: its source and
 * snapshot are cleared, as a part the storyteller made has neither. Each
 * statement writes only rows that differ.
 */
async function recordReview(tx: Tx, userId: string, idDeck: number, idDeckDesign: number) {
  await tx.execute(sql`
    UPDATE decks AS d
    SET source_snapshot    = deck_settings_snapshot(ds),
        deck_design_version = ds.version,
        id_updated_by_user = ${userId}::uuid
    FROM deck_designs AS ds
    WHERE d.id_deck = ${idDeck}
      AND ds.id_deck_design = ${idDeckDesign}
      AND (d.source_snapshot IS DISTINCT FROM deck_settings_snapshot(ds)
        OR d.deck_design_version IS DISTINCT FROM ds.version)`);
  await tx.execute(sql`
    UPDATE s_card_types AS ct
    SET source_snapshot = card_type_snapshot(t)
    FROM s_card_types AS t
    WHERE ct.id_deck = ${idDeck}
      AND ct.id_card_type_source = t.id_card_type
      AND t.id_deck_design = ${idDeckDesign}
      AND ct.source_snapshot IS DISTINCT FROM card_type_snapshot(t)`);
  await tx.execute(sql`
    UPDATE deck_cards AS dc
    SET source_snapshot = card_snapshot(cs)
    FROM card_designs AS cs
    WHERE dc.id_deck = ${idDeck}
      AND dc.id_card_design = cs.id_card_design
      AND cs.id_deck_design = ${idDeckDesign}
      AND dc.source_snapshot IS DISTINCT FROM card_snapshot(cs)`);
  await tx.execute(sql`
    UPDATE hand_templates AS ht
    SET source_snapshot = hand_template_snapshot(t)
    FROM hand_templates AS t
    WHERE ht.id_deck = ${idDeck}
      AND ht.id_hand_template_source = t.id_hand_template
      AND t.id_deck_design = ${idDeckDesign}
      AND ht.source_snapshot IS DISTINCT FROM hand_template_snapshot(t)`);
  await tx.execute(sql`
    UPDATE hand_templates AS ht
    SET id_hand_template_source = NULL,
        source_snapshot         = NULL
    WHERE ht.id_deck = ${idDeck}
      AND ht.id_hand_template_source IS NOT NULL
      AND NOT EXISTS (SELECT 1
                      FROM hand_templates AS t
                      WHERE t.id_hand_template = ht.id_hand_template_source
                        AND t.id_deck_design = ${idDeckDesign})`);
  await tx.execute(sql`
    UPDATE s_card_types AS ct
    SET id_card_type_source = NULL,
        source_snapshot     = NULL
    WHERE ct.id_deck = ${idDeck}
      AND ct.id_card_type_source IS NOT NULL
      AND NOT EXISTS (SELECT 1
                      FROM s_card_types AS t
                      WHERE t.id_card_type = ct.id_card_type_source
                        AND t.id_deck_design = ${idDeckDesign})`);
  await tx.execute(sql`
    UPDATE deck_cards AS dc
    SET id_card_design   = NULL,
        source_snapshot = NULL
    WHERE dc.id_deck = ${idDeck}
      AND dc.id_card_design IS NOT NULL
      AND NOT EXISTS (SELECT 1
                      FROM card_designs AS cs
                      WHERE cs.id_card_design = dc.id_card_design
                        AND cs.id_deck_design = ${idDeckDesign})`);
}

/**
 * Apply and Take everything alike: lock, check the design is the one the
 * storyteller reviewed, write what `plan` decides from the copy and the
 * design as they stand under the locks, and record the review; one
 * transaction, so a refusal of any part, the app's or the database's, leaves
 * the copy as it was.
 */
async function updateFromDesign(
  user: DbUser,
  idDeck: number,
  reviewed: { designVersion: number; deckVersion: number },
  plan: (copy: CopyState, design: DesignState) => DeckChanges,
): Promise<DeckUpdateResult> {
  const found = await deckOfCaller(user, idDeck);
  if (!found) return { ok: false, error: NOT_YOURS_DECK };
  const { idStory, idDeckDesign } = found;
  if (idDeckDesign === null) return { ok: false, error: DESIGN_GONE };
  try {
    await db.transaction(async (tx) => {
      // The design first (see the top of the file). A copy's link to its
      // design changes only when the design is deleted, which this lock
      // holds off, so the design read before the lock is still the copy's.
      const design = await readDesign(tx, idDeckDesign, true);
      if (!design) throw new UpdateRefused(DESIGN_GONE);
      if (design.version !== reviewed.designVersion) throw new UpdateRefused(DESIGN_CHANGED);
      if (!(await lockDeckForEdit(tx, { idStory }, idDeck))) throw new UpdateRefused(DECK_GONE);
      const copy = await readCopy(tx, idDeck);
      if (!copy || copy.idDeckDesign !== idDeckDesign) throw new UpdateRefused(DESIGN_GONE);
      // An edit of the copy since the review (another tab, say) may have
      // changed what an item would overwrite; the storyteller reviews again.
      if (copy.version !== reviewed.deckVersion) throw new UpdateRefused(DECK_CHANGED);
      const changes = plan(copy.state, design);
      const clash = clashingTypeTitle(copy.state, design, changes);
      if (clash !== null) throw new UpdateRefused(TITLE_TAKEN(clash));
      const nameClash = clashingTemplateName(copy.state, design, changes);
      if (nameClash !== null) throw new UpdateRefused(NAME_TAKEN(nameClash));
      await writeChanges(
        tx,
        user.id,
        { idStory, idDeck, idDeckDesign, state: copy.state },
        design,
        changes,
      );
      await recordReview(tx, user.id, idDeck, idDeckDesign);
    });
  } catch (error) {
    if (error instanceof UpdateRefused || error instanceof DealRefused)
      return { ok: false, error: error.message };
    // The deck's own rules (copies below the cards out) refuse in the
    // database, by message.
    const refusal = databaseRefusal(error);
    if (refusal !== null) return { ok: false, error: refusal };
    if (pgErrorCode(error) === "23505") return { ok: false, error: TITLES_CROSSED };
    throw error;
  }
  const [deck] = await readDecks({ idStory }, [idDeck]);
  return deck ? { ok: true, deck } : { ok: false, error: DECK_GONE };
}

/**
 * What Update offers one of the caller's copies from its design, read as one
 * snapshot of the database (repeatable read), so the items, the losses and
 * the design version all describe the same design. Null when the deck is not
 * a copy of the caller's story, or its design is gone (a copy of a deleted
 * design has nothing left to take), or it was made from nothing.
 */
export async function sa_getDeckUpdate(idDeck: number): Promise<DeckUpdate | null> {
  const user = await requireAccount();
  const id = idSchema.safeParse(idDeck);
  if (!id.success || !(await deckOfCaller(user, id.data))) return null;
  return db.transaction(
    async (tx) => {
      const copy = await readCopy(tx, id.data);
      if (!copy || copy.idDeckDesign === null) return null;
      const design = await readDesign(tx, copy.idDeckDesign, false);
      if (!design) return null;
      return {
        designVersion: design.version,
        deckVersion: copy.version,
        items: deckUpdateItems(copy.state, design),
        replaceLosses: deckReplaceLosses(copy.state, design),
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

/**
 * Apply: takes the items whose keys are ticked into the copy, when the design
 * and the copy are still at `designVersion` and `deckVersion`, the versions
 * the storyteller reviewed. A new part is inserted from the design, a changed
 * one overwritten (a card keeping its place in the copy's order), a removed
 * one deleted (a card returning its dealt cards); every snapshot is then the
 * design's now and the copy at the design's version, so a skipped item is
 * offered again only when the design changes it again.
 */
export async function sa_updateDeckFromDesign(
  idDeck: number,
  designVersion: number,
  deckVersion: number,
  takeKeys: string[],
): Promise<DeckUpdateResult> {
  const user = await requireAccount();
  const id = idSchema.safeParse(idDeck);
  if (!id.success) return { ok: false, error: NOT_YOURS_DECK };
  const design = versionSchema.safeParse(designVersion);
  const deck = versionSchema.safeParse(deckVersion);
  const keys = takeKeysSchema.safeParse(takeKeys);
  // A version or keys no review gave: whatever the storyteller saw, it was not this.
  if (!design.success || !keys.success) return { ok: false, error: DESIGN_CHANGED };
  if (!deck.success) return { ok: false, error: DECK_CHANGED };
  return updateFromDesign(
    user,
    id.data,
    { designVersion: design.data, deckVersion: deck.data },
    (copy, now) => changesTaking(copy, now, keys.data),
  );
}

/**
 * Take everything: the copy becomes the design again, when the design and
 * the copy are still at `designVersion` and `deckVersion`. Its settings, card
 * types and cards are the design's, its cards' order included: what the
 * storyteller changed is overwritten, what they removed comes back, and what
 * is their own goes, its dealt cards returned. Dealt cards of the cards that
 * stay stay where they are.
 */
export async function sa_replaceDeckFromDesign(
  idDeck: number,
  designVersion: number,
  deckVersion: number,
): Promise<DeckUpdateResult> {
  const user = await requireAccount();
  const id = idSchema.safeParse(idDeck);
  if (!id.success) return { ok: false, error: NOT_YOURS_DECK };
  const design = versionSchema.safeParse(designVersion);
  if (!design.success) return { ok: false, error: DESIGN_CHANGED };
  const deck = versionSchema.safeParse(deckVersion);
  if (!deck.success) return { ok: false, error: DECK_CHANGED };
  return updateFromDesign(
    user,
    id.data,
    { designVersion: design.data, deckVersion: deck.data },
    changesReplacing,
  );
}
