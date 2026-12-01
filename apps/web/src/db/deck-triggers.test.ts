// Integration test against the real database, skipped when DATABASE_URL is
// unset so `just test` stays green offline. The rules the deck triggers keep
// (db/custom/attach_deck_triggers.sql, attach_attachment_uses_triggers.sql):
// a deck card's copies, a dealt card's story, hand, slot and selection, a
// hand's home deck, a card's card type being its own deck's, a card type
// staying with its deck, the locks a deal and a hand take, and a deck card's
// pictures. What the tables are and default to is decks-schema.test.ts.
import { after, before, it } from "node:test";
import { expect } from "expect";
import { eq, inArray, sql } from "drizzle-orm";

import {
  describeWithDb,
  makeStoryPair,
  removeStoryPair,
  type Db,
  type StoryPair,
} from "@/test/db-suite";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// Drizzle wraps a refused query in "Failed query: <sql>", which names every
// column; the trigger's own message is the error's cause.
function refused(query: PromiseLike<unknown>): Promise<unknown> {
  return Promise.resolve(query).catch((error: Error) => {
    throw error.cause ?? error;
  });
}

// Runs `attempt` on its own connection while `hold` has a write in flight on
// another, and returns what the attempt did: its error's cause, or null. The
// attempt gives up after a moment instead of waiting out the hold.
async function attemptWhileHeld(
  suite: { db: Db },
  hold: (tx: Tx) => Promise<unknown>,
  attempt: (tx: Tx) => Promise<unknown>,
): Promise<unknown> {
  const rollback = new Error("rollback");
  let outcome: unknown = null;
  await suite.db
    .transaction(async (holder) => {
      await hold(holder);
      outcome = await suite.db
        .transaction(async (tx) => {
          await tx.execute(sql`SET LOCAL lock_timeout = '300ms'`);
          await attempt(tx);
          return null;
        })
        .catch((error: Error) => error.cause ?? error);
      throw rollback;
    })
    .catch((error) => {
      if (error !== rollback) throw error;
    });
  return outcome;
}

describeWithDb(
  "deck triggers",
  { email: "deck-triggers@example.test" },
  (suite) => {
    let pair: StoryPair | undefined;
    let idElement = 0;
    let theirElement = 0;
    const idsDesigns: number[] = [];
    const idsFiles: number[] = [];

    before(async () => {
      const { db, tables } = suite;
      pair = await makeStoryPair(suite, {
        label: "Deck triggers",
        otherEmail: "deck-triggers-other@example.test",
      });
      [{ id: idElement }, { id: theirElement }] = await db
        .insert(tables.elements)
        .values([
          { idStory: pair.mine, kind: "PERSON", name: "Deck holder" },
          { idStory: pair.theirs, kind: "PERSON", name: "Their holder" },
        ])
        .returning({ id: tables.elements.idElement });
    });

    after(async () => {
      // The pair's stories take their decks, deck cards, card types, hands,
      // dealt cards and files with them; a design takes its cards and card
      // types. A file no use claimed has no story, so it goes by hand.
      await removeStoryPair(suite, pair);
      const { db, tables } = suite;
      if (idsDesigns.length)
        await db
          .delete(tables.deckStocks)
          .where(inArray(tables.deckStocks.idDeckStock, idsDesigns));
      if (idsFiles.length)
        await db
          .delete(tables.attachments)
          .where(inArray(tables.attachments.idAttachment, idsFiles));
    });

    async function makeDeck(
      idStory: number,
      kind: "STANDARD" | "SUPPLY" = "STANDARD",
      idDeckStock: number | null = null,
    ) {
      const [{ id }] = await suite.db
        .insert(suite.tables.decks)
        .values({ idStory, name: "Fixture deck", kind, idDeckStock })
        .returning({ id: suite.tables.decks.idDeck });
      return id;
    }

    async function makeDeckCard(
      idDeck: number,
      extra: {
        copies?: number | null;
        isSelectable?: boolean;
        idCardType?: number;
        idCardStock?: number;
      } = {},
    ) {
      const [{ id }] = await suite.db
        .insert(suite.tables.deckCards)
        .values({ idDeck, title: "Fixture card", ...extra })
        .returning({ id: suite.tables.deckCards.idDeckCard });
      return id;
    }

    async function makeDesign(kind: "STANDARD" | "SUPPLY" = "STANDARD") {
      const [{ id }] = await suite.db
        .insert(suite.tables.deckStocks)
        .values({ name: "Fixture design", kind })
        .returning({ id: suite.tables.deckStocks.idDeckStock });
      idsDesigns.push(id);
      return id;
    }

    async function makeCardStock(
      idDeckStock: number,
      extra: { copies?: number | null; idCardType?: number } = {},
    ) {
      const [{ id }] = await suite.db
        .insert(suite.tables.cardStocks)
        .values({ idDeckStock, title: "Fixture design card", ...extra })
        .returning({ id: suite.tables.cardStocks.idCardStock });
      return id;
    }

    let typeCount = 0;
    async function makeCardType(owner: { idDeckStock: number } | { idDeck: number }) {
      const [{ id }] = await suite.db
        .insert(suite.tables.sCardTypes)
        .values({ ...owner, typeTitle: `Fixture type ${typeCount++}` })
        .returning({ id: suite.tables.sCardTypes.idCardType });
      return id;
    }

    async function makeHand(
      idStory: number,
      element: number,
      extra: { slots?: string[]; idDeck?: number } = {},
    ) {
      const [{ id }] = await suite.db
        .insert(suite.tables.hands)
        .values({ idStory, name: "Fixture hand", idElement: element, ...extra })
        .returning({ id: suite.tables.hands.idHand });
      return id;
    }

    function deal(
      idDeckCard: number,
      idStory: number,
      extra: { idHand?: number; slot?: string; isSelected?: boolean } = {},
    ) {
      return suite.db
        .insert(suite.tables.cards)
        .values({ idDeckCard, idStory, ...extra })
        .returning({ id: suite.tables.cards.idCard });
    }

    async function cardOf(idCard: number) {
      const [card] = await suite.db
        .select()
        .from(suite.tables.cards)
        .where(eq(suite.tables.cards.idCard, idCard));
      return card;
    }

    async function copiesOfDeckCard(idDeckCard: number) {
      const [row] = await suite.db
        .select({ copies: suite.tables.deckCards.copies })
        .from(suite.tables.deckCards)
        .where(eq(suite.tables.deckCards.idDeckCard, idDeckCard));
      return row.copies;
    }

    function setDeckCardCopies(idDeckCard: number, copies: number | null) {
      return suite.db
        .update(suite.tables.deckCards)
        .set({ copies })
        .where(eq(suite.tables.deckCards.idDeckCard, idDeckCard));
    }

    async function makeFile(idStory: number | null) {
      const [{ id }] = await suite.db
        .insert(suite.tables.attachments)
        .values({
          status: "READY",
          url: "https://example.com/deck-card.jpg",
          idStory,
          idCreatedByUser: suite.testUser,
        })
        .returning({ id: suite.tables.attachments.idAttachment });
      idsFiles.push(id);
      return id;
    }

    function useFile(
      idAttachment: number,
      kind: "DECK_CARD" | "CARD_STOCK",
      idExternal: number,
    ) {
      return suite.db
        .insert(suite.tables.attachmentUses)
        .values({ idAttachment, kind, idExternal, tags: [] })
        .returning({
          idStory: suite.tables.attachmentUses.idStory,
          kind: suite.tables.attachmentUses.kind,
        });
    }

    async function usesOf(idAttachment: number) {
      return suite.db
        .select({ kind: suite.tables.attachmentUses.kind })
        .from(suite.tables.attachmentUses)
        .where(eq(suite.tables.attachmentUses.idAttachment, idAttachment));
    }

    // ---- Copies --------------------------------------------------------

    it("a standard deck card is dealt once in its story", async () => {
      const mine = pair!.mine;
      const card = await makeDeckCard(await makeDeck(mine));
      await deal(card, mine);
      await expect(refused(deal(card, mine))).rejects.toThrow(
        'No copies of "Fixture card" are left in the deck.',
      );
    });

    it("two concurrent deals of one standard deck card: the second waits for the first, then finds none left", async () => {
      const { db, tables } = suite;
      const mine = pair!.mine;
      const card = await makeDeckCard(await makeDeck(mine));

      // The second deal queues on the deck card the first one locked.
      expect(
        await attemptWhileHeld(
          suite,
          (tx) => tx.insert(tables.cards).values({ idDeckCard: card, idStory: mine }),
          (tx) => tx.insert(tables.cards).values({ idDeckCard: card, idStory: mine }),
        ),
      ).toEqual(expect.objectContaining({ code: "55P03" }));

      // Once the first commits, the second counts its card and is refused.
      const results = await Promise.allSettled([
        db.transaction(async (tx) => {
          await tx.insert(tables.cards).values({ idDeckCard: card, idStory: mine });
          await new Promise((r) => setTimeout(r, 200));
        }),
        db.transaction(async (tx) => {
          await tx.insert(tables.cards).values({ idDeckCard: card, idStory: mine });
        }),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const [loser] = results.filter((r) => r.status === "rejected");
      expect(
        String((loser as PromiseRejectedResult).reason.cause?.message),
      ).toContain("No copies");
    });

    it("a supply deck card caps at its copies; unlimited never runs out", async () => {
      const mine = pair!.mine;
      const supply = await makeDeck(mine, "SUPPLY");
      const capped = await makeDeckCard(supply, { copies: 2 });
      await deal(capped, mine);
      await deal(capped, mine);
      await expect(refused(deal(capped, mine))).rejects.toThrow(/No copies/);
      const unlimited = await makeDeckCard(supply, { copies: null });
      for (let i = 0; i < 5; i++) await deal(unlimited, mine);
    });

    it("two copies of one design in one story each deal their own card once", async () => {
      const mine = pair!.mine;
      const design = await makeDesign();
      const stock = await makeCardStock(design);
      const cardA = await makeDeckCard(await makeDeck(mine, "STANDARD", design), {
        idCardStock: stock,
      });
      const cardB = await makeDeckCard(await makeDeck(mine, "STANDARD", design), {
        idCardStock: stock,
      });
      await deal(cardA, mine);
      await deal(cardB, mine);
      await expect(refused(deal(cardA, mine))).rejects.toThrow(/No copies/);
      await expect(refused(deal(cardB, mine))).rejects.toThrow(/No copies/);
    });

    it("a supply deck card's copies cannot go below the cards out", async () => {
      const mine = pair!.mine;
      const card = await makeDeckCard(await makeDeck(mine, "SUPPLY"), { copies: 3 });
      await deal(card, mine);
      await deal(card, mine);
      await expect(refused(setDeckCardCopies(card, 1))).rejects.toThrow(
        '2 copies of "Fixture card" are out; copies cannot go below that.',
      );
      await setDeckCardCopies(card, 2);
      expect(await copiesOfDeckCard(card)).toBe(2);
    });

    it("a standard deck's card and a standard design's card keep no copies of their own", async () => {
      const { db, tables } = suite;
      const card = await makeDeckCard(await makeDeck(pair!.mine), { copies: 3 });
      expect(await copiesOfDeckCard(card)).toBeNull();
      await setDeckCardCopies(card, 2);
      expect(await copiesOfDeckCard(card)).toBeNull();

      const stockCopies = async (id: number) =>
        (
          await db
            .select({ copies: tables.cardStocks.copies })
            .from(tables.cardStocks)
            .where(eq(tables.cardStocks.idCardStock, id))
        )[0].copies;
      const standard = await makeCardStock(await makeDesign("STANDARD"), { copies: 3 });
      expect(await stockCopies(standard)).toBeNull();
      const supply = await makeCardStock(await makeDesign("SUPPLY"), { copies: 3 });
      expect(await stockCopies(supply)).toBe(3);
    });

    // ---- Decks in play and hands ---------------------------------------

    it("a card of another story's deck is refused", async () => {
      const theirCard = await makeDeckCard(await makeDeck(pair!.theirs));
      await expect(refused(deal(theirCard, pair!.mine))).rejects.toThrow(
        "That deck is not in play in this story.",
      );
      await deal(theirCard, pair!.theirs);
    });

    it("a hand's home deck is one of its story's decks", async () => {
      const { db, tables } = suite;
      const mine = pair!.mine;
      const theirDeck = await makeDeck(pair!.theirs);
      await expect(
        refused(makeHand(mine, idElement, { idDeck: theirDeck })),
      ).rejects.toThrow("That deck is not in play in this story.");
      const hand = await makeHand(mine, idElement, { idDeck: await makeDeck(mine) });
      await expect(
        refused(
          db
            .update(tables.hands)
            .set({ idDeck: theirDeck })
            .where(eq(tables.hands.idHand, hand)),
        ),
      ).rejects.toThrow("That deck is not in play in this story.");
    });

    it("a hand's element is its story's", async () => {
      await expect(refused(makeHand(pair!.mine, theirElement))).rejects.toThrow(
        "The hand's owner belongs to another story.",
      );
    });

    it("a card in another story's hand is refused", async () => {
      const mine = pair!.mine;
      const card = await makeDeckCard(await makeDeck(mine));
      const theirHand = await makeHand(pair!.theirs, theirElement);
      await expect(
        refused(deal(card, mine, { idHand: theirHand })),
      ).rejects.toThrow("That hand belongs to another story.");
    });

    it("a card is selected only when its deck card is selectable", async () => {
      const mine = pair!.mine;
      const deck = await makeDeck(mine);
      const plain = await makeDeckCard(deck);
      const selectable = await makeDeckCard(deck, { isSelectable: true });
      const hand = await makeHand(mine, idElement);
      await expect(
        refused(deal(plain, mine, { idHand: hand, isSelected: true })),
      ).rejects.toThrow("This card cannot be selected.");
      await deal(selectable, mine, { idHand: hand, isSelected: true });
    });

    it("a slot is one of the hand's", async () => {
      const mine = pair!.mine;
      const card = await makeDeckCard(await makeDeck(mine, "SUPPLY"), { copies: null });
      const hand = await makeHand(mine, idElement, { slots: ["left"] });
      await expect(
        refused(deal(card, mine, { idHand: hand, slot: "right" })),
      ).rejects.toThrow("That slot is not one of the hand's slots.");
      await deal(card, mine, { idHand: hand, slot: "left" });
    });

    it("leaving a hand clears the card's slot and selection", async () => {
      const { db, tables } = suite;
      const mine = pair!.mine;
      const deckCard = await makeDeckCard(await makeDeck(mine), { isSelectable: true });
      const handA = await makeHand(mine, idElement, { slots: ["Head"] });
      const handB = await makeHand(mine, idElement, { slots: ["Head"] });
      const moveTo = (idCard: number, set: { idHand: number | null; slot?: string }) =>
        db.update(tables.cards).set(set).where(eq(tables.cards.idCard, idCard));

      const [{ id: idCard }] = await deal(deckCard, mine, {
        idHand: handA,
        slot: "Head",
        isSelected: true,
      });
      await moveTo(idCard, { idHand: handB });
      expect(await cardOf(idCard)).toMatchObject({
        idHand: handB,
        slot: null,
        isSelected: false,
      });

      // A move that names its slot keeps it.
      await moveTo(idCard, { idHand: handA, slot: "Head" });
      expect(await cardOf(idCard)).toMatchObject({ idHand: handA, slot: "Head" });

      // To the discard pile: no hand, no slot, not selected.
      await db
        .update(tables.cards)
        .set({ isSelected: true })
        .where(eq(tables.cards.idCard, idCard));
      await moveTo(idCard, { idHand: null });
      expect(await cardOf(idCard)).toMatchObject({
        idHand: null,
        slot: null,
        isSelected: false,
      });
    });

    it("a card can be tapped after its selection or slot stops being allowed", async () => {
      const { db, tables } = suite;
      const mine = pair!.mine;
      const deck = await makeDeck(mine);
      const selectable = await makeDeckCard(deck, { isSelectable: true });
      const hand = await makeHand(mine, idElement, { slots: ["Head"] });
      const [{ id: selected }] = await deal(selectable, mine, {
        idHand: hand,
        isSelected: true,
      });
      const [{ id: slotted }] = await deal(await makeDeckCard(deck), mine, {
        idHand: hand,
        slot: "Head",
      });
      await db
        .update(tables.deckCards)
        .set({ isSelectable: false })
        .where(eq(tables.deckCards.idDeckCard, selectable));
      await db
        .update(tables.hands)
        .set({ slots: [] })
        .where(eq(tables.hands.idHand, hand));
      for (const idCard of [selected, slotted])
        await db
          .update(tables.cards)
          .set({ isTapped: true })
          .where(eq(tables.cards.idCard, idCard));
      expect(await cardOf(selected)).toMatchObject({ isTapped: true, isSelected: true });
      expect(await cardOf(slotted)).toMatchObject({ isTapped: true, slot: "Head" });
    });

    // ---- Card types ----------------------------------------------------

    it("a deck card's card type is one of its deck's", async () => {
      const { db, tables } = suite;
      const mine = pair!.mine;
      const deck = await makeDeck(mine);
      const ownType = await makeCardType({ idDeck: deck });
      const otherDeckType = await makeCardType({ idDeck: await makeDeck(mine) });
      const designType = await makeCardType({ idDeckStock: await makeDesign() });

      for (const idCardType of [otherDeckType, designType])
        await expect(refused(makeDeckCard(deck, { idCardType }))).rejects.toThrow(
          "That card type belongs to another deck.",
        );
      const card = await makeDeckCard(deck, { idCardType: ownType });
      await expect(
        refused(
          db
            .update(tables.deckCards)
            .set({ idCardType: otherDeckType })
            .where(eq(tables.deckCards.idDeckCard, card)),
        ),
      ).rejects.toThrow("That card type belongs to another deck.");
    });

    it("a design card's card type is one of its design's", async () => {
      const { db, tables } = suite;
      const design = await makeDesign();
      const ownType = await makeCardType({ idDeckStock: design });
      const otherDesignType = await makeCardType({ idDeckStock: await makeDesign() });
      const storyDeckType = await makeCardType({ idDeck: await makeDeck(pair!.mine) });

      for (const idCardType of [otherDesignType, storyDeckType])
        await expect(refused(makeCardStock(design, { idCardType }))).rejects.toThrow(
          "That card type belongs to another deck.",
        );
      const stock = await makeCardStock(design, { idCardType: ownType });
      await expect(
        refused(
          db
            .update(tables.cardStocks)
            .set({ idCardType: otherDesignType })
            .where(eq(tables.cardStocks.idCardStock, stock)),
        ),
      ).rejects.toThrow("That card type belongs to another deck.");
    });

    it("a card type stays with its deck", async () => {
      const { db, tables } = suite;
      const mine = pair!.mine;
      const deck = await makeDeck(mine);
      const design = await makeDesign();
      const deckType = await makeCardType({ idDeck: deck });
      const designType = await makeCardType({ idDeckStock: design });
      const move = (
        idCardType: number,
        set: { idDeck?: number | null; idDeckStock?: number | null },
      ) =>
        refused(
          db
            .update(tables.sCardTypes)
            .set(set)
            .where(eq(tables.sCardTypes.idCardType, idCardType)),
        );

      const stays = "A card type stays with its deck.";
      await expect(move(deckType, { idDeck: await makeDeck(mine) })).rejects.toThrow(stays);
      await expect(move(designType, { idDeckStock: await makeDesign() })).rejects.toThrow(
        stays,
      );
      await expect(move(designType, { idDeckStock: null, idDeck: deck })).rejects.toThrow(
        stays,
      );
      await db
        .update(tables.sCardTypes)
        .set({ typeTitle: "Renamed type" })
        .where(eq(tables.sCardTypes.idCardType, deckType));
    });

    // ---- Locks ---------------------------------------------------------

    it("a deal and a hand drawing from a deck wait for a change to the deck or its story", async () => {
      const { tables } = suite;
      const mine = pair!.mine;
      const deck = await makeDeck(mine);
      const card = await makeDeckCard(deck);
      const lockTimeout = expect.objectContaining({ code: "55P03" });
      const holds = [
        (tx: Tx) =>
          tx.update(tables.decks).set({ name: "Held" }).where(eq(tables.decks.idDeck, deck)),
        (tx: Tx) =>
          tx
            .update(tables.stories)
            .set({ title: "Deck triggers — held" })
            .where(eq(tables.stories.idStory, mine)),
      ];
      for (const hold of holds) {
        expect(
          await attemptWhileHeld(suite, hold, (tx) =>
            tx.insert(tables.cards).values({ idDeckCard: card, idStory: mine }),
          ),
        ).toEqual(lockTimeout);
        expect(
          await attemptWhileHeld(suite, hold, (tx) =>
            tx
              .insert(tables.hands)
              .values({ idStory: mine, name: "Locked hand", idElement, idDeck: deck }),
          ),
        ).toEqual(lockTimeout);
      }
    });

    it("deals of two cards of one deck do not wait for each other", async () => {
      const { tables } = suite;
      const mine = pair!.mine;
      const deck = await makeDeck(mine);
      const cardA = await makeDeckCard(deck);
      const cardB = await makeDeckCard(deck);
      expect(
        await attemptWhileHeld(
          suite,
          (tx) => tx.insert(tables.cards).values({ idDeckCard: cardA, idStory: mine }),
          (tx) => tx.insert(tables.cards).values({ idDeckCard: cardB, idStory: mine }),
        ),
      ).toBeNull();
    });

    // ---- Pictures ------------------------------------------------------

    it("a deck card takes a picture of its deck's story, and claims one of no story", async () => {
      const mine = pair!.mine;
      const card = await makeDeckCard(await makeDeck(mine));
      const [use] = await useFile(await makeFile(mine), "DECK_CARD", card);
      expect(use).toEqual({ idStory: mine, kind: "DECK_CARD" });

      const unclaimed = await makeFile(null);
      const [claimed] = await useFile(unclaimed, "DECK_CARD", card);
      expect(claimed.idStory).toBe(mine);
      const [file] = await suite.db
        .select({ idStory: suite.tables.attachments.idStory })
        .from(suite.tables.attachments)
        .where(eq(suite.tables.attachments.idAttachment, unclaimed));
      expect(file.idStory).toBe(mine);
    });

    it("a deck card refuses a picture of another story", async () => {
      const theirCard = await makeDeckCard(await makeDeck(pair!.theirs));
      await expect(
        refused(useFile(await makeFile(pair!.mine), "DECK_CARD", theirCard)),
      ).rejects.toThrow(/belongs to story .*, not to story .* of DECK_CARD/);
    });

    it("a picture of a deck card that does not exist is refused", async () => {
      await expect(
        refused(useFile(await makeFile(pair!.mine), "DECK_CARD", 2147483647)),
      ).rejects.toThrow("has no deck_cards row");
    });

    it("a picture on a design's card is refused for now", async () => {
      const stock = await makeCardStock(await makeDesign());
      await expect(
        refused(useFile(await makeFile(pair!.mine), "CARD_STOCK", stock)),
      ).rejects.toThrow("Pictures on a deck design's cards are not supported yet.");
    });

    it("deleting a deck card deletes its picture uses, not the picture", async () => {
      const { db, tables } = suite;
      const card = await makeDeckCard(await makeDeck(pair!.mine));
      const file = await makeFile(pair!.mine);
      await useFile(file, "DECK_CARD", card);
      expect(await usesOf(file)).toEqual([{ kind: "DECK_CARD" }]);
      await db.delete(tables.deckCards).where(eq(tables.deckCards.idDeckCard, card));
      expect(await usesOf(file)).toEqual([]);
      const [kept] = await db
        .select({ id: tables.attachments.idAttachment })
        .from(tables.attachments)
        .where(eq(tables.attachments.idAttachment, file));
      expect(kept).toEqual({ id: file });
    });
  },
);
