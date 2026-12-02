// Integration test against the real database, skipped when DATABASE_URL is
// unset so `just test` stays green offline. The Drizzle tables for deck
// designs, story decks, their cards and card types, systems' sets of designs,
// hands and dealt cards (schema.ts) describe what dbmate built: each row is
// written with only its required columns and read back, so a column the
// database defaults and the table declares differently shows here. The rules
// the triggers keep (copies, decks in play, hands, card types of a deck) are
// tested in deck-triggers.test.ts.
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

/** What a query is built on: the database, or the transaction a refusal is tried in. */
type Executor = Pick<Db, "insert">;

// Drizzle wraps a refused query in "Failed query: <sql>", which names every
// column; the database's own message is the error's cause. The query is run
// in a transaction that never commits, so a row the database wrongly accepts
// is rolled back, not left in the developer's database; the test then fails
// on the missing refusal.
function refused(
  suite: { db: Db },
  build: (executor: Executor) => PromiseLike<unknown>,
): Promise<unknown> {
  return suite.db.transaction(async (tx) => {
    await Promise.resolve(build(tx)).then(
      () => {
        throw new Error("The database accepted a row it should have refused.");
      },
      (error: Error) => {
        throw error.cause ?? error;
      },
    );
  });
}

describeWithDb(
  "decks schema",
  { email: "decks-schema@example.test" },
  (suite) => {
    let pair: StoryPair | undefined;
    let idElement = 0;
    const idsSystems: number[] = [];
    const idsDesigns: number[] = [];

    before(async () => {
      const { db, tables } = suite;
      pair = await makeStoryPair(suite, {
        label: "Decks schema",
        otherEmail: "decks-schema-other@example.test",
      });
      [{ id: idElement }] = await db
        .insert(tables.elements)
        .values({ idStory: pair.mine, kind: "PERSON", name: "Deck holder" })
        .returning({ id: tables.elements.idElement });
    });

    async function makeSystem(variant: string) {
      const [{ id }] = await suite.db
        .insert(suite.tables.systems)
        .values({
          systemName: "Decks schema system",
          systemVersion: "1e",
          variant,
        })
        .returning({ id: suite.tables.systems.idSystem });
      idsSystems.push(id);
      return id;
    }

    async function makeDesign() {
      const [{ id }] = await suite.db
        .insert(suite.tables.deckStocks)
        .values({ name: "Fixture design" })
        .returning({ id: suite.tables.deckStocks.idDeckStock });
      idsDesigns.push(id);
      return id;
    }

    async function makeStoryDeck(idStory: number) {
      const [{ id }] = await suite.db
        .insert(suite.tables.decks)
        .values({ idStory, name: "Fixture deck" })
        .returning({ id: suite.tables.decks.idDeck });
      return id;
    }

    function addCardType(
      owner: { idDeckStock: number } | { idDeck: number },
      typeTitle: string,
      executor: Executor = suite.db,
    ) {
      return executor
        .insert(suite.tables.sCardTypes)
        .values({ ...owner, typeTitle })
        .returning({ id: suite.tables.sCardTypes.idCardType });
    }

    after(async () => {
      // The pair's stories take their decks, deck cards, card types, hands
      // and dealt cards with them; a design takes its cards, card types and
      // set rows; a system takes its set rows.
      await removeStoryPair(suite, pair);
      const { db, tables } = suite;
      if (idsDesigns.length)
        await db
          .delete(tables.deckStocks)
          .where(inArray(tables.deckStocks.idDeckStock, idsDesigns));
      if (idsSystems.length)
        await db
          .delete(tables.systems)
          .where(inArray(tables.systems.idSystem, idsSystems));
    });

    it("round-trips a design, its card, its card type and a set row", async () => {
      const { db, tables } = suite;
      const idSystem = await makeSystem("Round trip");
      // In one transaction, as a save that makes a design with its cards: the
      // design stays at version 1 (deck-copies.test.ts tests versions).
      const { idDeckStock, idCardStock, idCardType } = await db.transaction(
        async (tx) => {
          const [{ id: idDeckStock }] = await tx
            .insert(tables.deckStocks)
            .values({ name: "Fixture design" })
            .returning({ id: tables.deckStocks.idDeckStock });
          const [{ id: idCardStock }] = await tx
            .insert(tables.cardStocks)
            .values({ idDeckStock, title: "Magic Missile" })
            .returning({ id: tables.cardStocks.idCardStock });
          const [{ id: idCardType }] = await tx
            .insert(tables.sCardTypes)
            .values({ idDeckStock, typeTitle: "Magic-User" })
            .returning({ id: tables.sCardTypes.idCardType });
          return { idDeckStock, idCardStock, idCardType };
        },
      );
      idsDesigns.push(idDeckStock);
      await db.insert(tables.systemDeckStocks).values({ idSystem, idDeckStock });

      const [design] = await db
        .select()
        .from(tables.deckStocks)
        .where(eq(tables.deckStocks.idDeckStock, idDeckStock));
      expect(design).toMatchObject({
        name: "Fixture design",
        description: null,
        kind: "STANDARD",
        spentReturnsDirectly: false,
        sortByTags: true,
        sortTags: [],
        sortColumn: "title",
        sortDescending: false,
        statBlockNeeds: [],
        version: 1,
      });
      expect(design.editedAt).toBeInstanceOf(Date);

      const [stock] = await db
        .select()
        .from(tables.cardStocks)
        .where(eq(tables.cardStocks.idCardStock, idCardStock));
      expect(stock).toMatchObject({
        idDeckStock,
        title: "Magic Missile",
        kind: "STATIC",
        tags: [],
        rolls: [],
        properties: {},
        isSelectable: false,
        idCardType: null,
        copies: null,
        addedInVersion: 1,
      });

      const [cardType] = await db
        .select()
        .from(tables.sCardTypes)
        .where(eq(tables.sCardTypes.idCardType, idCardType));
      expect(cardType).toMatchObject({
        idDeckStock,
        idDeck: null,
        typeTitle: "Magic-User",
        tags: [],
        addedInVersion: 1,
        idCardTypeSource: null,
        sourceSnapshot: null,
      });

      const [setRow] = await db
        .select()
        .from(tables.systemDeckStocks)
        .where(eq(tables.systemDeckStocks.idDeckStock, idDeckStock));
      expect(setRow).toMatchObject({ idSystem, idDeckStock, sortOrder: null });
      expect(setRow.createdAt).toBeInstanceOf(Date);
    });

    it("round-trips a story deck, its card, its card type, a hand drawing from it and a dealt card", async () => {
      const { db, tables } = suite;
      const mine = pair!.mine;
      // The deck, its cards and its card type in one transaction, as a save
      // makes them, so the deck stays at version 1.
      const { idDeck, idDeckCard, idUntagged, idCardType } = await db.transaction(
        async (tx) => {
          const [{ id: idDeck }] = await tx
            .insert(tables.decks)
            .values({ idStory: mine, name: "Fixture deck" })
            .returning({ id: tables.decks.idDeck });
          const [{ id: idDeckCard }] = await tx
            .insert(tables.deckCards)
            .values({ idDeck, title: "Parry", tags: ["combat"] })
            .returning({ id: tables.deckCards.idDeckCard });
          const [{ id: idUntagged }] = await tx
            .insert(tables.deckCards)
            .values({ idDeck, title: "Riposte" })
            .returning({ id: tables.deckCards.idDeckCard });
          const [{ id: idCardType }] = await tx
            .insert(tables.sCardTypes)
            .values({ idDeck, typeTitle: "Fighter" })
            .returning({ id: tables.sCardTypes.idCardType });
          return { idDeck, idDeckCard, idUntagged, idCardType };
        },
      );
      const [{ id: idHand }] = await db
        .insert(tables.hands)
        .values({ idStory: mine, name: "Hand", idElement, idDeck })
        .returning({ id: tables.hands.idHand });
      const [{ id: idCard }] = await db
        .insert(tables.cards)
        .values({ idDeckCard, idStory: mine, idHand })
        .returning({ id: tables.cards.idCard });

      const [deck] = await db
        .select()
        .from(tables.decks)
        .where(eq(tables.decks.idDeck, idDeck));
      expect(deck).toMatchObject({
        idStory: mine,
        idDeckStock: null,
        deckStockVersion: null,
        name: "Fixture deck",
        description: null,
        kind: "STANDARD",
        spentReturnsDirectly: false,
        sortByTags: true,
        sortTags: [],
        sortColumn: "title",
        sortDescending: false,
        statBlockNeeds: [],
        version: 1,
        sourceSnapshot: null,
        activityLog: [],
      });
      expect(deck.editedAt).toBeInstanceOf(Date);

      const [deckCard] = await db
        .select()
        .from(tables.deckCards)
        .where(eq(tables.deckCards.idDeckCard, idDeckCard));
      expect(deckCard).toMatchObject({
        idDeck,
        idCardStock: null,
        title: "Parry",
        description: null,
        kind: "STATIC",
        tags: ["combat"],
        rolls: [],
        properties: {},
        isSelectable: false,
        idCardType: null,
        copies: null,
        counterMax: null,
        faceImageUrl: null,
        sortOrder: null,
        sourceSnapshot: null,
        activityLog: [],
        searchText: "Parry combat",
      });

      // Written without tags, read back with the column's default.
      const [untagged] = await db
        .select()
        .from(tables.deckCards)
        .where(eq(tables.deckCards.idDeckCard, idUntagged));
      expect(untagged).toMatchObject({ tags: [], searchText: "Riposte" });

      const [cardType] = await db
        .select()
        .from(tables.sCardTypes)
        .where(eq(tables.sCardTypes.idCardType, idCardType));
      expect(cardType).toMatchObject({
        idDeck,
        idDeckStock: null,
        typeTitle: "Fighter",
        tags: [],
        addedInVersion: 1,
      });

      const [hand] = await db
        .select()
        .from(tables.hands)
        .where(eq(tables.hands.idHand, idHand));
      expect(hand).toMatchObject({
        idElement,
        idDeck,
        idHandType: -1,
        slots: [],
        sortOrder: 0,
      });

      const [card] = await db
        .select()
        .from(tables.cards)
        .where(eq(tables.cards.idCard, idCard));
      expect(card).toMatchObject({
        idDeckCard,
        idStory: mine,
        idHand,
        isTapped: false,
        isSelected: false,
        slot: null,
      });
    });

    it("stat block needs must be a JSON array, on a design and on a story deck", async () => {
      const { tables } = suite;
      const mine = pair!.mine;
      await expect(
        refused(suite, (x) =>
          x.insert(tables.deckStocks).values({ name: "Not an array", statBlockNeeds: {} }),
        ),
      ).rejects.toThrow(/deck_stocks_stat_block_needs_array/);
      await expect(
        refused(suite, (x) =>
          x.insert(tables.decks).values({ idStory: mine, name: "Not an array", statBlockNeeds: {} }),
        ),
      ).rejects.toThrow(/decks_stat_block_needs_array/);
    });

    it("a hand has exactly one owner", async () => {
      const { tables } = suite;
      const mine = pair!.mine;
      await expect(
        refused(suite, (x) =>
          x.insert(tables.hands).values({
            idStory: mine,
            name: "Two owners",
            idElement,
            idStoryPlayer: 1,
          }),
        ),
      ).rejects.toThrow(/hands_one_owner/);
      await expect(
        refused(suite, (x) => x.insert(tables.hands).values({ idStory: mine, name: "No owner" })),
      ).rejects.toThrow(/hands_one_owner/);
    });

    it("one card per slot", async () => {
      const { db, tables } = suite;
      const mine = pair!.mine;
      const [{ id: idDeck }] = await db
        .insert(tables.decks)
        .values({ idStory: mine, name: "Fixture supply", kind: "SUPPLY" })
        .returning({ id: tables.decks.idDeck });
      const [{ id: idDeckCard }] = await db
        .insert(tables.deckCards)
        .values({ idDeck, title: "Shield", copies: null })
        .returning({ id: tables.deckCards.idDeckCard });
      const [{ id: idHand }] = await db
        .insert(tables.hands)
        .values({ idStory: mine, name: "Slotted", idElement, slots: ["left"] })
        .returning({ id: tables.hands.idHand });
      const dealToLeft = (executor: Executor = db) =>
        executor
          .insert(tables.cards)
          .values({ idDeckCard, idStory: mine, idHand, slot: "left" });
      await dealToLeft();
      await expect(refused(suite, dealToLeft)).rejects.toThrow(/cards_slot_per_hand/);
    });

    it("a card type belongs to exactly one design or story deck", async () => {
      const { tables } = suite;
      const idDeckStock = await makeDesign();
      const idDeck = await makeStoryDeck(pair!.mine);
      await expect(
        refused(suite, (x) =>
          x
            .insert(tables.sCardTypes)
            .values({ idDeckStock, idDeck, typeTitle: "Both" }),
        ),
      ).rejects.toThrow(/s_card_types_one_owner/);
      await expect(
        refused(suite, (x) => x.insert(tables.sCardTypes).values({ typeTitle: "Neither" })),
      ).rejects.toThrow(/s_card_types_one_owner/);
    });

    it("a card type's title is unique within its deck, not across decks", async () => {
      const designA = await makeDesign();
      const designB = await makeDesign();
      await addCardType({ idDeckStock: designA }, "Cleric");
      await expect(
        refused(suite, (x) => addCardType({ idDeckStock: designA }, "Cleric", x)),
      ).rejects.toThrow(/s_card_types_id_deck_stock_type_title_key/);
      await addCardType({ idDeckStock: designB }, "Cleric");

      const deckA = await makeStoryDeck(pair!.mine);
      const deckB = await makeStoryDeck(pair!.mine);
      await addCardType({ idDeck: deckA }, "Cleric");
      await expect(
        refused(suite, (x) => addCardType({ idDeck: deckA }, "Cleric", x)),
      ).rejects.toThrow(/s_card_types_id_deck_type_title_key/);
      await addCardType({ idDeck: deckB }, "Cleric");
    });

    it("the seeded Basic D&D Spells design keeps its card types on its own cards and is in Basic D&D's set", async () => {
      const { db, tables } = suite;
      const [design] = await db
        .select()
        .from(tables.deckStocks)
        .where(eq(tables.deckStocks.idDeckStock, -1));
      expect(design).toBeDefined();
      // Every card type of a card of the design is one of the design's own.
      const strays = await db.execute(sql`
        select cs.id_card_stock
        from card_stocks cs
                 join s_card_types t on t.id_card_type = cs.id_card_type
        where cs.id_deck_stock = -1
          and t.id_deck_stock is distinct from -1`);
      expect(strays.rows).toEqual([]);
      const set = await db
        .select({
          idSystem: tables.systemDeckStocks.idSystem,
          idDeckStock: tables.systemDeckStocks.idDeckStock,
        })
        .from(tables.systemDeckStocks)
        .where(eq(tables.systemDeckStocks.idDeckStock, -1));
      expect(set).toContainEqual({ idSystem: -122, idDeckStock: -1 });
    });

    it("decks and deck_cards are in _tables with their kinds and tags", async () => {
      const { rows } = await suite.db.execute<{
        tableName: string;
        kindColumn: string | null;
        kindValues: string[] | null;
        needsTags: boolean;
        hasTags: boolean;
        needsActivityLog: boolean;
        searchFields: string[] | null;
      }>(sql`
        select table_name as "tableName",
               kind_column as "kindColumn",
               kind_values as "kindValues",
               needs_tags as "needsTags",
               coalesce(has_tags, false) as "hasTags",
               needs_activity_log as "needsActivityLog",
               search_fields as "searchFields"
        from _tables
        where table_name in ('deck_stocks', 'decks', 'deck_cards')
        order by table_name`);
      expect(rows).toEqual([
        {
          tableName: "deck_cards",
          kindColumn: "kind",
          kindValues: ["STATIC", "SPENDABLE", "TAPPABLE"],
          needsTags: true,
          hasTags: true,
          needsActivityLog: true,
          searchFields: ["title", "description", "tags"],
        },
        {
          tableName: "deck_stocks",
          kindColumn: "kind",
          kindValues: ["STANDARD", "SUPPLY"],
          needsTags: false,
          hasTags: false,
          needsActivityLog: false,
          searchFields: null,
        },
        {
          tableName: "decks",
          kindColumn: "kind",
          kindValues: ["STANDARD", "SUPPLY"],
          needsTags: false,
          hasTags: false,
          needsActivityLog: true,
          searchFields: null,
        },
      ]);
      const { rows: enums } = await suite.db.execute<{ table: string; type: string }>(sql`
        select c.table_name as "table", c.udt_name as "type"
        from information_schema.columns c
        where c.table_schema = current_schema()
          and c.table_name in ('deck_stocks', 'decks', 'deck_cards')
          and c.column_name = 'kind'
        order by c.table_name`);
      expect(enums).toEqual([
        { table: "deck_cards", type: "deck_cards_kind" },
        { table: "deck_stocks", type: "deck_stocks_kind" },
        { table: "decks", type: "decks_kind" },
      ]);
    });

    it("designs and card types no longer belong to systems or stories", async () => {
      const { rows } = await suite.db.execute<{ table: string; column: string }>(sql`
        select c.table_name as "table", c.column_name as "column"
        from information_schema.columns c
        where c.table_schema = current_schema()
          and c.table_name in ('deck_stocks', 's_card_types')
          and c.column_name in ('id_system', 'id_story', 'id_deck_stock', 'id_deck')
        order by c.table_name, c.column_name`);
      expect(rows).toEqual([
        { table: "deck_stocks", column: "id_deck_stock" },
        { table: "s_card_types", column: "id_deck" },
        { table: "s_card_types", column: "id_deck_stock" },
      ]);
    });

    it("a story's change of system takes nothing: tr_stories_system_changed is gone", async () => {
      const { rows } = await suite.db.execute<{ functions: number; triggers: number }>(sql`
        select (select count(*)::int from pg_proc where proname = 'tr_stories_system_changed') as functions,
               (select count(*)::int from pg_trigger where tgname = 'tr_au_stories_system_changed') as triggers`);
      expect(rows).toEqual([{ functions: 0, triggers: 0 }]);
    });
  },
);
