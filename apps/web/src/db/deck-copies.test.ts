// Integration test against the real database, skipped when DATABASE_URL is
// unset so `just test` stays green offline. What a deck design and a story's
// deck keep about themselves and their copies:
// - the version and last edited date (db/functions/tr_deck_version.sql,
//   attached by db/custom/attach_deck_version_triggers.sql): raised once per
//   transaction that changes the deck, its cards or its card types, never by
//   play;
// - the snapshots a copy records of its source (db/functions/deck_snapshots.sql);
// - the copy function (db/functions/instantiate_deck_design.sql);
// - the one-time migration that copied each system's set into that system's
//   existing stories (db/migrations/*_copy_system_sets_into_stories.sql).
//
// Edits are written as the app makes them (spec Schema 11): one transaction
// that locks the design, or the story and then the deck, before touching the
// deck, its cards or its card types; or a single statement on its own.
import { after, before, it } from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { expect } from "expect";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

import {
  describeWithDb,
  makeStoryPair,
  removeStoryPair,
  type Db,
  type StoryPair,
  type Tables,
} from "@/test/db-suite";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Writer = Db | Tx;
type Snapshot = Record<string, unknown>;

// Thrown once a test has made its assertions, to roll back what it built.
const ROLLBACK = new Error("rollback");

// The keys of each kind of snapshot (plan call 5).
const CARD_KEYS = [
  "title",
  "description",
  "kind",
  "tags",
  "id_card_type",
  "copies",
  "counter_max",
  "is_selectable",
  "face_image_url",
  "sort_order",
  "rolls",
  "properties",
];
const SETTINGS_KEYS = [
  "name",
  "description",
  "source_text",
  "source_link",
  "kind",
  "spent_returns_directly",
  "group_by",
  "sort_column",
  "sort_descending",
  "stat_block_needs",
];
const CARD_TYPE_KEYS = ["type_title", "details", "tags"];

// Drizzle wraps a refused query in "Failed query: <sql>", which names every
// column; the database's own message is the error's cause.
function refused(query: PromiseLike<unknown>): Promise<unknown> {
  return Promise.resolve(query).catch((error: Error) => {
    throw error.cause ?? error;
  });
}

// Runs `attempt` on its own connection while `hold` has a write in flight on
// another, and returns what the attempt did: its error's cause, or null. The
// attempt gives up after a moment instead of waiting out the hold. As in
// deck-triggers.test.ts.
async function attemptWhileHeld(
  suite: { db: Db },
  hold: (tx: Tx) => Promise<unknown>,
  attempt: (tx: Tx) => Promise<unknown>,
): Promise<unknown> {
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
      throw ROLLBACK;
    })
    .catch((error) => {
      if (error !== ROLLBACK) throw error;
    });
  return outcome;
}

// The up section of the migration that copied each system's set into that
// system's existing stories, read from its file so the test runs what ran,
// under the names the designs' tables, columns and copy function have had
// since (..._rename_deck_stocks_to_deck_designs.sql).
function copySetsMigration(): string {
  return upSection("_copy_system_sets_into_stories.sql")
    .replaceAll("system_deck_stocks", "system_deck_designs")
    .replaceAll("id_deck_stock", "id_deck_design")
    .replaceAll("instantiate_deck_stock", "instantiate_deck_design");
}

// The up section of the migration that gave existing copies' settings
// snapshots an empty stat_block_needs.
function fillNeedsMigration(): string {
  return upSection("_fill_stat_block_needs_in_copy_snapshots.sql");
}

// The up section of the migration that moved decks from sort tags to
// groupings (Review Focus 1 of docs/superpowers/plans/2026-12-02-card-groupings.md).
function moveSortTagsMigration(): string {
  return upSection("_move_deck_sort_tags_to_group_by.sql");
}

// The up sections of the two migrations that added the card tables'
// properties to their search text, in the order they run.
function cardSearchMigrations(): string {
  return upSection("_update_card_designs_search.sql") + upSection("_update_deck_cards_search.sql");
}

function upSection(suffix: string): string {
  const dir = path.resolve(process.cwd(), "../../db/migrations");
  const [file] = readdirSync(dir).filter((name) => name.endsWith(suffix));
  if (!file) throw new Error(`No *${suffix} in db/migrations.`);
  const text = readFileSync(path.join(dir, file), "utf8");
  const up = text.indexOf("-- migrate:up");
  const down = text.indexOf("-- migrate:down");
  return text.slice(up + "-- migrate:up".length, down);
}

describeWithDb("deck versions and copies", { email: "deck-copies@example.test" }, (suite) => {
  let pair: StoryPair | undefined;
  let idElement = 0;
  const idsDesigns: number[] = [];
  const idsSystems: number[] = [];

  before(async () => {
    const { db, tables } = suite;
    pair = await makeStoryPair(suite, {
      label: "Deck copies",
      otherEmail: "deck-copies-other@example.test",
    });
    [{ id: idElement }] = await db
      .insert(tables.elements)
      .values({ idStory: pair.mine, kind: "PERSON", name: "Deck holder" })
      .returning({ id: tables.elements.idElement });
  });

  after(async () => {
    // The pair's stories take their decks, deck cards, card types, hands
    // and dealt cards with them; a design takes its cards and card types.
    await removeStoryPair(suite, pair);
    const { db, tables } = suite;
    if (idsDesigns.length)
      await db
        .delete(tables.deckDesigns)
        .where(inArray(tables.deckDesigns.idDeckDesign, idsDesigns));
    if (idsSystems.length)
      await db.delete(tables.systems).where(inArray(tables.systems.idSystem, idsSystems));
  });

  async function rolledBack(work: (tx: Tx) => Promise<void>) {
    try {
      await suite.db.transaction(async (tx) => {
        await work(tx);
        throw ROLLBACK;
      });
    } catch (error) {
      if (error !== ROLLBACK) throw error;
    }
  }

  // ---- Fixtures --------------------------------------------------------

  type DesignValues = Partial<Tables["deckDesigns"]["$inferInsert"]>;
  type DeckValues = Partial<Tables["decks"]["$inferInsert"]>;
  type CardDesignValues = Partial<Tables["cardDesigns"]["$inferInsert"]>;
  type DeckCardValues = Partial<Tables["deckCards"]["$inferInsert"]>;
  type CardTypeValues = Partial<Tables["sCardTypes"]["$inferInsert"]>;

  // A design, and whatever `fill` adds to it in the same transaction, as a
  // save that makes a design with its cards does.
  async function makeDesign(
    values: DesignValues = {},
    fill?: (tx: Tx, idDeckDesign: number) => Promise<unknown>,
  ) {
    const { deckDesigns } = suite.tables;
    const id = await suite.db.transaction(async (tx) => {
      const [{ id }] = await tx
        .insert(deckDesigns)
        .values({ name: "Fixture design", ...values })
        .returning({ id: deckDesigns.idDeckDesign });
      await fill?.(tx, id);
      return id;
    });
    idsDesigns.push(id);
    return id;
  }

  // A story deck made from nothing, and whatever `fill` adds to it in the
  // same transaction.
  function makeStoryDeck(
    idStory: number,
    values: DeckValues = {},
    fill?: (tx: Tx, idDeck: number) => Promise<unknown>,
  ) {
    const { decks } = suite.tables;
    return suite.db.transaction(async (tx) => {
      const [{ id }] = await tx
        .insert(decks)
        .values({ idStory, name: "Fixture deck", ...values })
        .returning({ id: decks.idDeck });
      await fill?.(tx, id);
      return id;
    });
  }

  async function addCardDesign(db: Writer, idDeckDesign: number, values: CardDesignValues = {}) {
    const { cardDesigns } = suite.tables;
    const [{ id }] = await db
      .insert(cardDesigns)
      .values({ idDeckDesign, title: "Fixture design card", ...values })
      .returning({ id: cardDesigns.idCardDesign });
    return id;
  }

  async function addDeckCard(db: Writer, idDeck: number, values: DeckCardValues = {}) {
    const { deckCards } = suite.tables;
    const [{ id }] = await db
      .insert(deckCards)
      .values({ idDeck, title: "Fixture deck card", ...values })
      .returning({ id: deckCards.idDeckCard });
    return id;
  }

  async function addCardType(
    db: Writer,
    owner: { idDeckDesign: number } | { idDeck: number },
    typeTitle: string,
    values: CardTypeValues = {},
  ) {
    const { sCardTypes } = suite.tables;
    const [{ id }] = await db
      .insert(sCardTypes)
      .values({ ...owner, typeTitle, ...values })
      .returning({ id: sCardTypes.idCardType });
    return id;
  }

  // A design off every default: SUPPLY, every setting set, two card types
  // with details and tags, and three cards with every content column
  // filled in, one of them with no card type.
  function makeRichDesign() {
    return makeDesign(
      {
        name: "Rich design",
        description: "Every setting set",
        sourceText: "Rules Cyclopedia",
        sourceLink: "https://example.com/rules-cyclopedia.pdf",
        kind: "SUPPLY",
        spentReturnsDirectly: true,
        groupBy: ["card_type", "property:range"],
        sortColumn: "sort_order",
        sortDescending: true,
      },
      async (tx, id) => {
        const cleric = await addCardType(tx, { idDeckDesign: id }, "Cleric", {
          details: "Divine spells",
          tags: ["holy"],
        });
        const mage = await addCardType(tx, { idDeckDesign: id }, "Magic-User", {
          details: "Arcane spells",
          tags: ["arcane"],
        });
        await addCardDesign(tx, id, {
          title: "Cure Light Wounds",
          description: "Heals 1d6+1.",
          kind: "SPENDABLE",
          tags: ["level 1"],
          idCardType: cleric,
          copies: 3,
          counterMax: 2,
          isSelectable: true,
          faceImageUrl: "https://example.com/cure.jpg",
          sortOrder: 2,
          rolls: [{ label: "Heal", dice: "1d6+1" }],
          properties: { range: "touch" },
        });
        await addCardDesign(tx, id, {
          title: "Magic Missile",
          kind: "TAPPABLE",
          tags: ["level 1"],
          idCardType: mage,
          sortOrder: 1,
        });
        await addCardDesign(tx, id, { title: "Typeless", copies: 1 });
      },
    );
  }

  async function designStamp(idDeckDesign: number) {
    const { deckDesigns } = suite.tables;
    const [row] = await suite.db
      .select({ version: deckDesigns.version, editedAt: deckDesigns.editedAt })
      .from(deckDesigns)
      .where(eq(deckDesigns.idDeckDesign, idDeckDesign));
    return row;
  }

  async function deckStamp(idDeck: number) {
    const { decks } = suite.tables;
    const [row] = await suite.db
      .select({ version: decks.version, editedAt: decks.editedAt })
      .from(decks)
      .where(eq(decks.idDeck, idDeck));
    return row;
  }

  // A design edit as the app makes it: one transaction that locks the
  // design FOR UPDATE before touching it, its cards or its card types.
  // Answers the design's version as the transaction ends, and whether its
  // edited_at is that transaction's now().
  function editDesign(idDeckDesign: number, edit: (tx: Tx) => Promise<unknown>) {
    return suite.db.transaction(async (tx) => {
      await tx.execute(
        sql`select 1 from deck_designs where id_deck_design = ${idDeckDesign} for update`,
      );
      await edit(tx);
      const { rows } = await tx.execute<{ version: number; stamped: boolean }>(sql`
          select version, edited_at = now() as stamped
          from deck_designs where id_deck_design = ${idDeckDesign}`);
      return rows[0];
    });
  }

  // A story deck edit as the app makes it: the story FOR SHARE, then the
  // deck FOR UPDATE, then its rows. Answers as editDesign does.
  function editDeck(idDeck: number, edit: (tx: Tx) => Promise<unknown>) {
    return suite.db.transaction(async (tx) => {
      await tx.execute(sql`
          select 1 from stories
          where id_story = (select id_story from decks where id_deck = ${idDeck})
          for share`);
      await tx.execute(sql`select 1 from decks where id_deck = ${idDeck} for update`);
      await edit(tx);
      const { rows } = await tx.execute<{ version: number; stamped: boolean }>(sql`
          select version, edited_at = now() as stamped
          from decks where id_deck = ${idDeck}`);
      return rows[0];
    });
  }

  async function copy(db: Writer, idDeckDesign: number, idStory: number, idUser?: string) {
    const { rows } = await db.execute<{ id: number }>(
      idUser === undefined
        ? sql`select instantiate_deck_design(${idDeckDesign}, ${idStory}) as id`
        : sql`select instantiate_deck_design(${idDeckDesign}, ${idStory}, ${idUser}::uuid) as id`,
    );
    return rows[0].id;
  }

  // Everything a copy holds, as rows, to compare before and after.
  async function copyRows(idDeck: number) {
    const { db, tables } = suite;
    const [deck] = await db.select().from(tables.decks).where(eq(tables.decks.idDeck, idDeck));
    const cards = await db
      .select()
      .from(tables.deckCards)
      .where(eq(tables.deckCards.idDeck, idDeck))
      .orderBy(asc(tables.deckCards.idDeckCard));
    const types = await db
      .select()
      .from(tables.sCardTypes)
      .where(eq(tables.sCardTypes.idDeck, idDeck))
      .orderBy(asc(tables.sCardTypes.idCardType));
    return { deck, cards, types };
  }

  // Each card of a copy beside the design card it came from: the copy's
  // content (card_snapshot of the deck card), its source_snapshot, the
  // source's content now, and its card type's deck and source.
  async function copiedCards(idDeck: number) {
    const { rows } = await suite.db.execute<{
      idCardDesign: number;
      copied: Snapshot;
      snapshot: Snapshot;
      source: Snapshot;
      typeDeck: number | null;
      typeSource: number | null;
    }>(sql`
        select dc.id_card_design as "idCardDesign",
               card_snapshot(dc) as copied,
               dc.source_snapshot as snapshot,
               card_snapshot(cs) as source,
               t.id_deck as "typeDeck",
               t.id_card_type_source as "typeSource"
        from deck_cards dc
                 join card_designs cs on cs.id_card_design = dc.id_card_design
                 left join s_card_types t on t.id_card_type = dc.id_card_type
        where dc.id_deck = ${idDeck}
        order by dc.id_card_design`);
    return rows;
  }

  // Each card type of a copy beside the design's type it came from.
  async function copiedCardTypes(idDeck: number) {
    const { rows } = await suite.db.execute<{
      copied: Snapshot;
      snapshot: Snapshot;
      source: Snapshot;
    }>(sql`
        select card_type_snapshot(t) as copied,
               t.source_snapshot as snapshot,
               card_type_snapshot(s) as source
        from s_card_types t
                 join s_card_types s on s.id_card_type = t.id_card_type_source
        where t.id_deck = ${idDeck}
        order by t.id_card_type_source`);
    return rows;
  }

  // ---- Versions --------------------------------------------------------

  it("editing a design card raises the design's version by 1 and stamps it edited now", async () => {
    const { tables } = suite;
    let card = 0;
    const design = await makeDesign({}, async (tx, id) => {
      card = await addCardDesign(tx, id);
    });
    const before = await designStamp(design);
    expect(before.version).toBe(1);

    expect(
      await editDesign(design, (tx) =>
        tx
          .update(tables.cardDesigns)
          .set({ title: "Reworded" })
          .where(eq(tables.cardDesigns.idCardDesign, card)),
      ),
    ).toEqual({ version: 2, stamped: true });
    const after = await designStamp(design);
    expect(after.version).toBe(2);
    expect(after.editedAt.getTime()).toBeGreaterThan(before.editedAt.getTime());

    // A single statement on its own is a save too.
    await suite.db
      .update(tables.cardDesigns)
      .set({ description: "Reworded again." })
      .where(eq(tables.cardDesigns.idCardDesign, card));
    expect((await designStamp(design)).version).toBe(3);
  });

  it("adding 20 cards in one transaction raises the version by 1", async () => {
    const { db, tables } = suite;
    const design = await makeDesign();
    expect(
      await editDesign(design, async (tx) => {
        for (let i = 1; i <= 20; i++) await addCardDesign(tx, design, { title: `Card ${i}` });
      }),
    ).toEqual({ version: 2, stamped: true });
    const added = await db
      .select({ addedInVersion: tables.cardDesigns.addedInVersion })
      .from(tables.cardDesigns)
      .where(eq(tables.cardDesigns.idDeckDesign, design));
    expect(added).toHaveLength(20);
    expect(new Set(added.map((card) => card.addedInVersion))).toEqual(new Set([2]));
  });

  it("a design made with its card types and cards in one transaction is version 1", async () => {
    const { db, tables } = suite;
    const design = await makeRichDesign();
    expect((await designStamp(design)).version).toBe(1);
    const cards = await db
      .select({ addedInVersion: tables.cardDesigns.addedInVersion })
      .from(tables.cardDesigns)
      .where(eq(tables.cardDesigns.idDeckDesign, design));
    const types = await db
      .select({ addedInVersion: tables.sCardTypes.addedInVersion })
      .from(tables.sCardTypes)
      .where(eq(tables.sCardTypes.idDeckDesign, design));
    expect([...cards, ...types].map((row) => row.addedInVersion)).toEqual([1, 1, 1, 1, 1]);
  });

  it("a new card or card type of a design is added in the design's new version", async () => {
    const { db, tables } = suite;
    const design = await makeDesign();
    const druid = await addCardType(db, { idDeckDesign: design }, "Druid");
    const entangle = await addCardDesign(db, design, { idCardType: druid });
    expect((await designStamp(design)).version).toBe(3);

    let ranger = 0;
    let track = 0;
    expect(
      await editDesign(design, async (tx) => {
        ranger = await addCardType(tx, { idDeckDesign: design }, "Ranger");
        track = await addCardDesign(tx, design, { idCardType: ranger });
      }),
    ).toEqual({ version: 4, stamped: true });

    const typeAdded = async (id: number) =>
      (
        await db
          .select({ addedInVersion: tables.sCardTypes.addedInVersion })
          .from(tables.sCardTypes)
          .where(eq(tables.sCardTypes.idCardType, id))
      )[0].addedInVersion;
    const cardAdded = async (id: number) =>
      (
        await db
          .select({ addedInVersion: tables.cardDesigns.addedInVersion })
          .from(tables.cardDesigns)
          .where(eq(tables.cardDesigns.idCardDesign, id))
      )[0].addedInVersion;
    expect(await typeAdded(druid)).toBe(2);
    expect(await cardAdded(entangle)).toBe(3);
    expect(await typeAdded(ranger)).toBe(4);
    expect(await cardAdded(track)).toBe(4);
  });

  it("a template is deck content: adding, changing and deleting one raise its deck's version", async () => {
    const { db, tables } = suite;
    const t = tables.handTemplates;
    const design = await makeDesign();
    let spells = 0;
    expect(
      await editDesign(design, async (tx) => {
        [{ id: spells }] = await tx
          .insert(t)
          .values({ idDeckDesign: design, name: "Spells" })
          .returning({ id: t.idHandTemplate });
      }),
    ).toEqual({ version: 2, stamped: true });
    const [{ addedInVersion }] = await db
      .select({ addedInVersion: t.addedInVersion })
      .from(t)
      .where(eq(t.idHandTemplate, spells));
    expect(addedInVersion).toBe(2);

    let gear = 0;
    const deck = await makeStoryDeck(pair!.mine, {}, async (tx, id) => {
      [{ id: gear }] = await tx
        .insert(t)
        .values({ idDeck: id, name: "Gear" })
        .returning({ id: t.idHandTemplate });
    });
    expect((await deckStamp(deck)).version).toBe(1);
    // Two changes in one transaction raise it once.
    expect(
      await editDeck(deck, async (tx) => {
        await tx.update(t).set({ startingDraw: 2 }).where(eq(t.idHandTemplate, gear));
        await tx
          .update(t)
          .set({ slots: ["Head"] })
          .where(eq(t.idHandTemplate, gear));
      }),
    ).toEqual({ version: 2, stamped: true });
    expect(await editDeck(deck, (tx) => tx.delete(t).where(eq(t.idHandTemplate, gear)))).toEqual({
      version: 3,
      stamped: true,
    });
  });

  it("renaming a card type counts, for a design and for a story deck", async () => {
    const { db, tables } = suite;
    let designType = 0;
    const design = await makeDesign({}, async (tx, id) => {
      designType = await addCardType(tx, { idDeckDesign: id }, "Elf");
    });
    await db
      .update(tables.sCardTypes)
      .set({ typeTitle: "Elves" })
      .where(eq(tables.sCardTypes.idCardType, designType));
    expect((await designStamp(design)).version).toBe(2);

    let deckType = 0;
    const deck = await makeStoryDeck(pair!.mine, {}, async (tx, id) => {
      deckType = await addCardType(tx, { idDeck: id }, "Dwarf");
    });
    expect(
      await editDeck(deck, (tx) =>
        tx
          .update(tables.sCardTypes)
          .set({ details: "Sturdy" })
          .where(eq(tables.sCardTypes.idCardType, deckType)),
      ),
    ).toEqual({ version: 2, stamped: true });
  });

  it("one transaction raises a story deck's version once, however many of its rows it changes", async () => {
    const { tables } = suite;
    let card = 0;
    let doomed = 0;
    let type = 0;
    const deck = await makeStoryDeck(pair!.mine, {}, async (tx, id) => {
      card = await addDeckCard(tx, id);
      doomed = await addDeckCard(tx, id, { title: "Doomed" });
      type = await addCardType(tx, { idDeck: id }, "Halfling");
    });
    expect((await deckStamp(deck)).version).toBe(1);

    expect(
      await editDeck(deck, async (tx) => {
        await tx.update(tables.decks).set({ name: "Renamed" }).where(eq(tables.decks.idDeck, deck));
        await addDeckCard(tx, deck, { title: "Added" });
        await tx
          .update(tables.deckCards)
          .set({ idCardType: type })
          .where(eq(tables.deckCards.idDeckCard, card));
        await tx.delete(tables.deckCards).where(eq(tables.deckCards.idDeckCard, doomed));
        await addCardType(tx, { idDeck: deck }, "Gnome");
        await tx
          .update(tables.sCardTypes)
          .set({ typeTitle: "Halflings" })
          .where(eq(tables.sCardTypes.idCardType, type));
      }),
    ).toEqual({ version: 2, stamped: true });
  });

  it("deleting a card or a card type counts, and moving a card counts for both decks", async () => {
    const { db, tables } = suite;
    let card = 0;
    let type = 0;
    const design = await makeDesign({}, async (tx, id) => {
      type = await addCardType(tx, { idDeckDesign: id }, "Thief");
      card = await addCardDesign(tx, id, { idCardType: type });
      await addCardDesign(tx, id, { idCardType: type });
    });
    await db.delete(tables.cardDesigns).where(eq(tables.cardDesigns.idCardDesign, card));
    expect((await designStamp(design)).version).toBe(2);
    // Deleting the type clears it from the design's cards, in the same save.
    await db.delete(tables.sCardTypes).where(eq(tables.sCardTypes.idCardType, type));
    expect((await designStamp(design)).version).toBe(3);

    let moving = 0;
    const from = await makeStoryDeck(pair!.mine, {}, async (tx, id) => {
      moving = await addDeckCard(tx, id);
    });
    const to = await makeStoryDeck(pair!.mine);
    await db
      .update(tables.deckCards)
      .set({ idDeck: to })
      .where(eq(tables.deckCards.idDeckCard, moving));
    expect((await deckStamp(from)).version).toBe(2);
    expect((await deckStamp(to)).version).toBe(2);
  });

  it("a deck's own bookkeeping alone is not an edit: version, edited_at, the activity log, who updated it", async () => {
    const { db, tables } = suite;
    let card = 0;
    const design = await makeDesign();
    const deck = await makeStoryDeck(pair!.mine, {}, async (tx, id) => {
      card = await addDeckCard(tx, id);
    });
    const touchDesign = (set: Partial<Tables["deckDesigns"]["$inferInsert"]>) =>
      db.update(tables.deckDesigns).set(set).where(eq(tables.deckDesigns.idDeckDesign, design));
    const touchDeck = (set: Partial<Tables["decks"]["$inferInsert"]>) =>
      db.update(tables.decks).set(set).where(eq(tables.decks.idDeck, deck));

    await touchDesign({ version: 5 });
    await touchDesign({ editedAt: new Date("2026-01-01T00:00:00Z") });
    await touchDesign({ updatedAt: new Date(), idUpdatedByUser: suite.testUser });
    expect(await designStamp(design)).toEqual({
      version: 5,
      editedAt: new Date("2026-01-01T00:00:00Z"),
    });
    await touchDesign({ sortDescending: true });
    expect((await designStamp(design)).version).toBe(6);

    await touchDeck({ activityLog: [{ action: "viewed" }], idUpdatedByUser: suite.testUser });
    await db
      .update(tables.deckCards)
      .set({ activityLog: [{ action: "viewed" }], idUpdatedByUser: suite.testUser })
      .where(eq(tables.deckCards.idDeckCard, card));
    expect((await deckStamp(deck)).version).toBe(1);
    await touchDeck({ spentReturnsDirectly: true });
    expect((await deckStamp(deck)).version).toBe(2);
  });

  it("writing what Update keeps (source snapshot, design version, card type source) alone is an edit", async () => {
    const { db, tables } = suite;
    let card = 0;
    let type = 0;
    const deck = await makeStoryDeck(pair!.mine, {}, async (tx, id) => {
      card = await addDeckCard(tx, id);
      type = await addCardType(tx, { idDeck: id }, "Druid");
    });
    await db
      .update(tables.decks)
      .set({ sourceSnapshot: { name: "Then" } })
      .where(eq(tables.decks.idDeck, deck));
    await db
      .update(tables.decks)
      .set({ deckDesignVersion: 7 })
      .where(eq(tables.decks.idDeck, deck));
    await db
      .update(tables.deckCards)
      .set({ sourceSnapshot: { title: "Then" } })
      .where(eq(tables.deckCards.idDeckCard, card));
    await db
      .update(tables.sCardTypes)
      .set({ idCardTypeSource: 1 })
      .where(eq(tables.sCardTypes.idCardType, type));
    expect((await deckStamp(deck)).version).toBe(5);
  });

  it("dealing, drawing, tapping and discarding a story deck's cards leave its version alone", async () => {
    const { db, tables } = suite;
    const mine = pair!.mine;
    let torch = 0;
    const deck = await makeStoryDeck(mine, { kind: "SUPPLY" }, async (tx, id) => {
      torch = await addDeckCard(tx, id, { title: "Torch", copies: null, kind: "TAPPABLE" });
    });
    const before = await deckStamp(deck);
    expect(before.version).toBe(1);

    const [{ id: hand }] = await db
      .insert(tables.hands)
      .values({ idStory: mine, name: "Drawing hand", idElement, idDeck: deck })
      .returning({ id: tables.hands.idHand });
    const deal = (idHand: number | null) =>
      db
        .insert(tables.cards)
        .values({ idDeckCard: torch, idStory: mine, idHand })
        .returning({ id: tables.cards.idCard })
        .then(([row]) => row.id);
    const setCard = (idCard: number, set: Partial<Tables["cards"]["$inferInsert"]>) =>
      db.update(tables.cards).set(set).where(eq(tables.cards.idCard, idCard));

    const discarded = await deal(null);
    const drawn = await deal(hand);
    await setCard(drawn, { isTapped: true, counter: 2 });
    await setCard(drawn, { idHand: null });
    await setCard(discarded, { idHand: hand });
    await db.delete(tables.cards).where(eq(tables.cards.idCard, discarded));

    expect(await deckStamp(deck)).toEqual(before);
  });

  it("changing the stat blocks a design or a story deck needs is one edit", async () => {
    const { db, tables } = suite;
    const needs = [{ idSystem: -1, group: "stats" }];
    const design = await makeDesign();
    await db
      .update(tables.deckDesigns)
      .set({ statBlockNeeds: needs })
      .where(eq(tables.deckDesigns.idDeckDesign, design));
    expect((await designStamp(design)).version).toBe(2);

    const deck = await makeStoryDeck(pair!.mine);
    expect(
      await editDeck(deck, (tx) =>
        tx.update(tables.decks).set({ statBlockNeeds: needs }).where(eq(tables.decks.idDeck, deck)),
      ),
    ).toEqual({ version: 2, stamped: true });
  });

  // ---- Snapshots -------------------------------------------------------

  it("snapshots are keyed by the content columns' SQL names", async () => {
    const design = await makeRichDesign();
    const { rows: settings } = await suite.db.execute<{ snapshot: Snapshot }>(sql`
        select deck_settings_snapshot(d) as snapshot
        from deck_designs d where d.id_deck_design = ${design}`);
    expect(settings[0].snapshot).toEqual({
      name: "Rich design",
      description: "Every setting set",
      source_text: "Rules Cyclopedia",
      source_link: "https://example.com/rules-cyclopedia.pdf",
      kind: "SUPPLY",
      spent_returns_directly: true,
      group_by: ["card_type", "property:range"],
      sort_column: "sort_order",
      sort_descending: true,
      stat_block_needs: [],
    });

    const { rows: cards } = await suite.db.execute<{ snapshot: Snapshot; type: number }>(sql`
        select card_snapshot(cs) as snapshot, cs.id_card_type as type
        from card_designs cs
        where cs.id_deck_design = ${design} and cs.title = 'Cure Light Wounds'`);
    expect(cards[0].snapshot).toEqual({
      title: "Cure Light Wounds",
      description: "Heals 1d6+1.",
      kind: "SPENDABLE",
      tags: ["level 1"],
      id_card_type: cards[0].type,
      copies: 3,
      counter_max: 2,
      is_selectable: true,
      face_image_url: "https://example.com/cure.jpg",
      sort_order: 2,
      rolls: [{ label: "Heal", dice: "1d6+1" }],
      properties: { range: "touch" },
    });

    const { rows: types } = await suite.db.execute<{ snapshot: Snapshot }>(sql`
        select card_type_snapshot(t) as snapshot
        from s_card_types t
        where t.id_deck_design = ${design} and t.type_title = 'Cleric'`);
    expect(types[0].snapshot).toEqual({
      type_title: "Cleric",
      details: "Divine spells",
      tags: ["holy"],
    });

    // A story deck's rows give the same keys.
    const idDeck = await copy(suite.db, design, pair!.mine);
    const { rows: story } = await suite.db.execute<{
      settings: Snapshot;
      card: Snapshot;
      type: Snapshot;
    }>(sql`
        select deck_settings_snapshot(d) as settings,
               (select card_snapshot(dc) from deck_cards dc
                where dc.id_deck = d.id_deck limit 1) as card,
               (select card_type_snapshot(t) from s_card_types t
                where t.id_deck = d.id_deck limit 1) as type
        from decks d where d.id_deck = ${idDeck}`);
    expect(Object.keys(story[0].settings).sort()).toEqual([...SETTINGS_KEYS].sort());
    expect(Object.keys(story[0].card).sort()).toEqual([...CARD_KEYS].sort());
    expect(Object.keys(story[0].type).sort()).toEqual([...CARD_TYPE_KEYS].sort());
  });

  // ---- Copies ----------------------------------------------------------

  it("a copy of a design with card types and cards has its settings, its card types and its cards on the copy's own card types", async () => {
    const { db, tables } = suite;
    const mine = pair!.mine;
    const idDesign = await makeDesign(
      { name: "Spells fixture", kind: "SUPPLY" },
      async (tx, id) => {
        const typeIds = [
          await addCardType(tx, { idDeckDesign: id }, "Druid"),
          await addCardType(tx, { idDeckDesign: id }, "Magic-User"),
          await addCardType(tx, { idDeckDesign: id }, "Cleric"),
        ];
        for (let i = 0; i < 9; i++)
          await addCardDesign(tx, id, { title: `Spell ${i}`, idCardType: typeIds[i % 3] });
      },
    );
    const [design] = await db
      .select()
      .from(tables.deckDesigns)
      .where(eq(tables.deckDesigns.idDeckDesign, idDesign));
    const idDeck = await copy(db, idDesign, mine, suite.testUser);
    const { deck, cards, types } = await copyRows(idDeck);

    expect(deck).toMatchObject({
      idStory: mine,
      idDeckDesign: idDesign,
      deckDesignVersion: design.version,
      version: 1,
      name: design.name,
      description: design.description,
      kind: design.kind,
      spentReturnsDirectly: design.spentReturnsDirectly,
      groupBy: design.groupBy,
      sortColumn: design.sortColumn,
      sortDescending: design.sortDescending,
      idCreatedByUser: suite.testUser,
    });
    const { rows: settings } = await db.execute<{ snapshot: Snapshot }>(sql`
        select deck_settings_snapshot(d) as snapshot from deck_designs d where d.id_deck_design = ${idDesign}`);
    expect(deck.sourceSnapshot).toEqual(settings[0].snapshot);

    expect(types).toHaveLength(3);
    const designTypes = await db
      .select({ id: tables.sCardTypes.idCardType, typeTitle: tables.sCardTypes.typeTitle })
      .from(tables.sCardTypes)
      .where(eq(tables.sCardTypes.idDeckDesign, idDesign))
      .orderBy(asc(tables.sCardTypes.idCardType));
    expect(types.map((t) => ({ id: t.idCardTypeSource, typeTitle: t.typeTitle }))).toEqual(
      designTypes,
    );
    expect(types.every((t) => t.idDeckDesign === null && t.idDeck === idDeck)).toBe(true);
    for (const type of await copiedCardTypes(idDeck)) {
      expect(type.snapshot).toEqual(type.source);
      expect(type.copied).toEqual(type.source);
    }

    // Review Focus 5: every card is filed under one of the copy's own card
    // types, the one copied from its design card's type.
    expect(cards).toHaveLength(9);
    const copied = await copiedCards(idDeck);
    expect(copied).toHaveLength(9);
    const typeIds = new Set(types.map((t) => t.idCardType));
    const designTypeIds = new Set(designTypes.map((t) => t.id));
    expect(cards.filter((c) => c.idCardType === null || !typeIds.has(c.idCardType))).toEqual([]);
    expect(cards.filter((c) => designTypeIds.has(c.idCardType!))).toEqual([]);
    expect(
      copied.filter(
        (c) =>
          c.typeDeck !== idDeck ||
          c.typeSource !== c.source.id_card_type ||
          !isDeepStrictEqual({ ...c.copied, id_card_type: c.typeSource }, c.source),
      ),
    ).toEqual([]);
    expect(copied.filter((c) => !isDeepStrictEqual(c.snapshot, c.source))).toEqual([]);
  });

  it("a copy carries every setting and card column, starts at version 1 and records the design's version", async () => {
    const { db, tables } = suite;
    const mine = pair!.mine;
    const design = await makeRichDesign();
    const [{ id: system }] = await db
      .insert(tables.systems)
      .values({ systemName: "Deck copies needs", systemVersion: "1e", variant: "Needs" })
      .returning({ id: tables.systems.idSystem });
    idsSystems.push(system);
    const needs = [{ idSystem: system, group: "stats" }];
    await db
      .update(tables.deckDesigns)
      .set({ name: "Rich design, revised", statBlockNeeds: needs })
      .where(eq(tables.deckDesigns.idDeckDesign, design));
    await db
      .update(tables.cardDesigns)
      .set({ description: "Heals 1d8." })
      .where(
        and(
          eq(tables.cardDesigns.idDeckDesign, design),
          eq(tables.cardDesigns.title, "Cure Light Wounds"),
        ),
      );
    expect((await designStamp(design)).version).toBe(3);

    // Two copies in one story: separate decks, cards and card types.
    const first = await copy(db, design, mine);
    const second = await copy(db, design, mine);
    expect(second).not.toBe(first);
    const a = await copyRows(first);
    const b = await copyRows(second);
    for (const { deck, cards, types } of [a, b]) {
      expect(deck).toMatchObject({
        idDeckDesign: design,
        deckDesignVersion: 3,
        version: 1,
        name: "Rich design, revised",
        description: "Every setting set",
        sourceText: "Rules Cyclopedia",
        sourceLink: "https://example.com/rules-cyclopedia.pdf",
        kind: "SUPPLY",
        spentReturnsDirectly: true,
        groupBy: ["card_type", "property:range"],
        sortColumn: "sort_order",
        sortDescending: true,
        statBlockNeeds: needs,
        idCreatedByUser: null,
      });
      expect(deck.sourceSnapshot).toMatchObject({ stat_block_needs: needs });
      expect(cards).toHaveLength(3);
      expect(types).toHaveLength(2);
    }
    const ids = (rows: { idDeckCard: number }[]) => rows.map((r) => r.idDeckCard);
    expect(ids(a.cards).filter((id) => ids(b.cards).includes(id))).toEqual([]);
    const typeIdsOf = (rows: { idCardType: number }[]) => rows.map((r) => r.idCardType);
    expect(
      b.cards.filter((c) => c.idCardType !== null && typeIdsOf(a.types).includes(c.idCardType)),
    ).toEqual([]);

    const copied = await copiedCards(first);
    expect(copied).toHaveLength(3);
    for (const card of copied) {
      expect(card.snapshot).toEqual(card.source);
      expect({ ...card.copied, id_card_type: card.typeSource }).toEqual(card.source);
      if (card.typeSource !== null) expect(card.typeDeck).toBe(first);
    }
    expect(copied.map((c) => c.copied.description)).toContain("Heals 1d8.");
    expect(copied.find((c) => c.copied.title === "Typeless")?.copied.id_card_type).toBeNull();
  });

  it("a copy gets copies of the design's templates, each with its source and snapshot", async () => {
    const { db, tables } = suite;
    const t = tables.handTemplates;
    const design = await makeDesign({}, (tx, id) =>
      tx.insert(t).values([
        { idDeckDesign: id, name: "Spells", idHandType: -5, startingDraw: 3 },
        { idDeckDesign: id, name: "Gear", idHandType: -4, slots: ["Head"] },
      ]),
    );
    const deck = await copy(db, design, pair!.mine);

    const { rows } = await db.execute<{
      name: string;
      copied: Snapshot;
      snapshot: Snapshot;
      source: Snapshot;
    }>(sql`
        select c.name,
               hand_template_snapshot(c) as copied,
               c.source_snapshot as snapshot,
               hand_template_snapshot(s) as source
        from hand_templates c
                 join hand_templates s on s.id_hand_template = c.id_hand_template_source
        where c.id_deck = ${deck}
          and s.id_deck_design = ${design}
        order by c.id_hand_template_source`);
    expect(rows.map((row) => row.name)).toEqual(["Spells", "Gear"]);
    for (const row of rows) {
      expect(row.copied).toEqual(row.source);
      expect(row.snapshot).toEqual(row.source);
    }
    expect(rows.map((row) => row.copied)).toEqual([
      { name: "Spells", id_hand_type: -5, slots: [], starting_draw: 3 },
      { name: "Gear", id_hand_type: -4, slots: ["Head"], starting_draw: 0 },
    ]);
    expect((await deckStamp(deck)).version).toBe(1);
  });

  it("editing the design afterwards changes nothing in the copy", async () => {
    const { db, tables } = suite;
    const design = await makeRichDesign();
    const idDeck = await copy(db, design, pair!.mine);
    const before = await copyRows(idDeck);

    await editDesign(design, async (tx) => {
      await tx
        .update(tables.deckDesigns)
        .set({ name: "Rich design, renamed", kind: "STANDARD", groupBy: [] })
        .where(eq(tables.deckDesigns.idDeckDesign, design));
      await tx
        .update(tables.cardDesigns)
        .set({ title: "Cure Serious Wounds", tags: ["level 4"] })
        .where(
          and(
            eq(tables.cardDesigns.idDeckDesign, design),
            eq(tables.cardDesigns.title, "Cure Light Wounds"),
          ),
        );
      await tx
        .delete(tables.cardDesigns)
        .where(
          and(
            eq(tables.cardDesigns.idDeckDesign, design),
            eq(tables.cardDesigns.title, "Typeless"),
          ),
        );
      await addCardDesign(tx, design, { title: "New in the design" });
      await tx
        .update(tables.sCardTypes)
        .set({ typeTitle: "Clerics" })
        .where(
          and(
            eq(tables.sCardTypes.idDeckDesign, design),
            eq(tables.sCardTypes.typeTitle, "Cleric"),
          ),
        );
      await tx
        .delete(tables.sCardTypes)
        .where(
          and(
            eq(tables.sCardTypes.idDeckDesign, design),
            eq(tables.sCardTypes.typeTitle, "Magic-User"),
          ),
        );
    });
    expect((await designStamp(design)).version).toBe(2);
    expect(await copyRows(idDeck)).toEqual(before);
  });

  it("deleting the design leaves the copy, its version and its cards, with no design", async () => {
    const { db, tables } = suite;
    const design = await makeRichDesign();
    const idDeck = await copy(db, design, pair!.mine);
    const before = await copyRows(idDeck);

    await db.delete(tables.deckDesigns).where(eq(tables.deckDesigns.idDeckDesign, design));

    const after = await copyRows(idDeck);
    expect(after.deck).toEqual({
      ...before.deck,
      idDeckDesign: null,
      updatedAt: after.deck.updatedAt,
    });
    expect(after.deck).toMatchObject({ deckDesignVersion: 1, version: 1 });
    expect(after.cards).toEqual(before.cards);
    expect(after.types).toEqual(before.types);
    expect(after.cards.every((card) => card.idCardDesign !== null)).toBe(true);
  });

  it("a copy of a design that does not exist is refused", async () => {
    await expect(refused(copy(suite.db, 2147483647, pair!.mine))).rejects.toThrow(
      "That deck design no longer exists.",
    );
  });

  it("a copy holds its design FOR SHARE: an edit of the design and a copy wait for each other, two copies don't", async () => {
    const { tables } = suite;
    const mine = pair!.mine;
    let card = 0;
    const design = await makeDesign({}, async (tx, id) => {
      card = await addCardDesign(tx, id);
    });
    const lockTimeout = expect.objectContaining({ code: "55P03" });
    const copyIn = (tx: Tx) => copy(tx, design, mine);

    // A design edit in flight holds a copy back...
    expect(
      await attemptWhileHeld(
        suite,
        (tx) =>
          tx
            .update(tables.deckDesigns)
            .set({ name: "Being edited" })
            .where(eq(tables.deckDesigns.idDeckDesign, design)),
        copyIn,
      ),
    ).toEqual(lockTimeout);
    // ...and a copy in flight holds an edit of the design's cards back.
    expect(
      await attemptWhileHeld(suite, copyIn, (tx) =>
        tx
          .update(tables.cardDesigns)
          .set({ title: "Being edited" })
          .where(eq(tables.cardDesigns.idCardDesign, card)),
      ),
    ).toEqual(lockTimeout);
    expect(await attemptWhileHeld(suite, copyIn, copyIn)).toBeNull();
  });

  // ---- Copying systems' sets into existing stories ---------------------

  it("the groupings migration moves an untouched copy to its design's groups, keeps a changed one's sort, and moves no version", async () => {
    const up = moveSortTagsMigration();
    const mine = pair!.mine;
    type Row = {
      id: number;
      groupBy: string[];
      sortColumn: string;
      snapshot: Snapshot;
      version: number;
      editedAt: string;
      designVersion: number | null;
      matchesDesign: boolean | null;
    };
    await rolledBack(async (tx) => {
      // The tables as they stood before the migration: the sort tag columns
      // back, and the seeded Palladium Wizard Spells design (-2) with no
      // groups and its level tags. The version trigger is off for the setup,
      // so the design's edited_at is not stamped now() and a version the
      // migration raised would show.
      await tx.execute(
        sql.raw(`
          ALTER TABLE deck_designs ADD COLUMN sort_by_tags boolean NOT NULL DEFAULT true,
                                   ADD COLUMN sort_tags text[] NOT NULL DEFAULT '{}';
          ALTER TABLE decks ADD COLUMN sort_by_tags boolean NOT NULL DEFAULT true,
                            ADD COLUMN sort_tags text[] NOT NULL DEFAULT '{}';
          ALTER TABLE deck_designs DISABLE TRIGGER tr_bu_deck_designs_version;
          UPDATE deck_designs
          SET group_by = '{}', sort_by_tags = true, sort_tags = '{level 1,legend}',
              sort_column = 'title', sort_descending = false
          WHERE id_deck_design = -2;
          ALTER TABLE deck_designs ENABLE TRIGGER tr_bu_deck_designs_version;`),
      );
      // Its settings snapshot as copies took it then, in the old keys.
      const oldSnapshot = sql`(deck_settings_snapshot(ds) - 'group_by')
          || jsonb_build_object('sort_by_tags', true, 'sort_tags', '["level 1", "legend"]'::jsonb)`;
      const copy = async (name: string, idDeckDesign: number | null, sortColumn: string) => {
        const { rows } = await tx.execute<{ id: number }>(sql`
            insert into decks (id_story, id_deck_design, deck_design_version, name, description,
                               kind, spent_returns_directly, sort_by_tags, sort_tags, sort_column,
                               sort_descending, stat_block_needs, source_text, source_link,
                               source_snapshot, version, edited_at)
            select ${mine}, ${idDeckDesign}, ds.version, ${name}, ds.description,
                   ds.kind::text::decks_kind, ds.spent_returns_directly, true,
                   '{level 1,legend}', ${sortColumn}, false, ds.stat_block_needs, ds.source_text,
                   ds.source_link, ${oldSnapshot}, 3, '2026-01-01T00:00:00Z'
            from deck_designs ds where ds.id_deck_design = -2
            returning id_deck as id`);
        return rows[0].id;
      };
      const untouched = await copy("Groupings migration, untouched", -2, "title");
      const changed = await copy("Groupings migration, re-sorted", -2, "card_type");
      const orphan = await copy("Groupings migration, design gone", null, "title");
      const ids = [untouched, changed, orphan];

      const read = async () => {
        const { rows } = await tx.execute<Row>(sql`
            select d.id_deck as id, d.group_by as "groupBy", d.sort_column as "sortColumn",
                   d.source_snapshot as snapshot, d.version, d.edited_at::text as "editedAt",
                   d.deck_design_version as "designVersion",
                   (d.source_snapshot = deck_settings_snapshot(ds)) as "matchesDesign"
            from decks d left join deck_designs ds on ds.id_deck_design = d.id_deck_design
            where d.id_deck in (${sql.raw(ids.join(", "))}) order by d.id_deck`);
        return new Map(rows.map((row) => [row.id, row]));
      };
      const design = async () =>
        (
          await tx.execute<{ version: number; editedAt: string }>(sql`
              select version, edited_at::text as "editedAt"
              from deck_designs where id_deck_design = -2`)
        ).rows[0];
      const before = await read();
      const designBefore = await design();

      await tx.execute(sql.raw(up));

      const after = await read();
      expect(after.get(untouched)).toMatchObject({
        groupBy: ["property:level"],
        sortColumn: "title",
      });
      expect(after.get(changed)).toMatchObject({ groupBy: [], sortColumn: "card_type" });
      expect(after.get(orphan)).toMatchObject({ groupBy: [], sortColumn: "title" });

      for (const id of [untouched, changed]) {
        const snapshot = after.get(id)!.snapshot;
        expect(snapshot).toMatchObject({ group_by: ["property:level"], sort_column: "title" });
        // The comparison Update makes: the design as it now stands against the
        // copy's record of it. Equal, so no settings change is offered.
        expect(after.get(id)!.matchesDesign).toBe(true);
      }
      expect(after.get(orphan)!.snapshot).toMatchObject({ group_by: [], sort_column: "title" });
      for (const id of ids) {
        const { snapshot, version, editedAt, designVersion } = after.get(id)!;
        expect(snapshot).not.toHaveProperty("sort_by_tags");
        expect(snapshot).not.toHaveProperty("sort_tags");
        expect({ version, editedAt, designVersion }).toEqual({
          version: before.get(id)!.version,
          editedAt: before.get(id)!.editedAt,
          designVersion: before.get(id)!.designVersion,
        });
      }
      expect(await design()).toEqual(designBefore);
    });
  });

  it("the search text migrations let both design cards and deck cards be found by their property values, not their web addresses", async () => {
    const up = cardSearchMigrations();
    const { tables } = suite;
    const properties = { school: "Quorbian", source_link: "https://example.com/quorbian" };
    await rolledBack(async (tx) => {
      // The search text as it stood before the migration: title,
      // description and tags.
      await tx.execute(
        sql.raw(`
          ALTER TABLE card_designs DROP COLUMN search_text;
          ALTER TABLE deck_cards DROP COLUMN search_text;
          UPDATE _tables SET search_fields = '{title,description,tags}'
          WHERE table_name IN ('card_designs', 'deck_cards');
          CALL _p_update_tables_search_fields();`),
      );
      const [{ id: idDesign }] = await tx
        .insert(tables.deckDesigns)
        .values({ name: "Search text fixture" })
        .returning({ id: tables.deckDesigns.idDeckDesign });
      const idCardDesign = await addCardDesign(tx, idDesign, { properties });
      const [{ id: idDeck }] = await tx
        .insert(tables.decks)
        .values({ idStory: pair!.mine, name: "Search text fixture" })
        .returning({ id: tables.decks.idDeck });
      const idDeckCard = await addDeckCard(tx, idDeck, { properties });

      await tx.execute(sql.raw(up));

      const found = async (term: string) => {
        const { rows } = await tx.execute<{ designCard: boolean; deckCard: boolean }>(sql`
            select exists (select 1 from card_designs
                           where id_card_design = ${idCardDesign}
                             and search_text ilike ${`%${term}%`}) as "designCard",
                   exists (select 1 from deck_cards
                           where id_deck_card = ${idDeckCard}
                             and search_text ilike ${`%${term}%`}) as "deckCard"`);
        return rows[0];
      };
      expect(await found("quorbian")).toEqual({ designCard: true, deckCard: true });
      expect(await found("example.com")).toEqual({ designCard: false, deckCard: false });
    });
  });

  it("the copy migration's statement, run twice, copies each system's set into its stories once", async () => {
    const up = copySetsMigration();
    const { tables } = suite;
    await rolledBack(async (tx) => {
      const [{ id: system }, { id: emptySystem }] = await tx
        .insert(tables.systems)
        .values([
          { systemName: "Deck copies system", systemVersion: "1e", variant: "With a set" },
          { systemName: "Deck copies system", systemVersion: "1e", variant: "Empty set" },
        ])
        .returning({ id: tables.systems.idSystem });
      const design = async (name: string, cards: number) => {
        const [{ id }] = await tx
          .insert(tables.deckDesigns)
          .values({ name })
          .returning({ id: tables.deckDesigns.idDeckDesign });
        const type = await addCardType(tx, { idDeckDesign: id }, "Set type");
        for (let i = 1; i <= cards; i++)
          await addCardDesign(tx, id, { title: `${name} ${i}`, idCardType: type });
        return id;
      };
      const first = await design("Set design A", 2);
      const second = await design("Set design B", 3);
      await tx.insert(tables.systemDeckDesigns).values([
        { idSystem: system, idDeckDesign: first, sortOrder: 1 },
        { idSystem: system, idDeckDesign: second, sortOrder: 2 },
      ]);
      const stories = await tx
        .insert(tables.stories)
        .values([
          { title: "Deck copies — no copies yet", idSystem: system },
          { title: "Deck copies — holds a copy", idSystem: system },
          { title: "Deck copies — empty set", idSystem: emptySystem },
          { title: "Deck copies — no system" },
        ])
        .returning({ id: tables.stories.idStory });
      const [fresh, holding, emptied, systemless] = stories.map((s) => s.id);
      const already = await copy(tx, first, holding);

      await tx.execute(sql.raw(up));
      await tx.execute(sql.raw(up));

      const { rows } = await tx.execute<{
        idStory: number;
        idDeckDesign: number;
        copies: number;
        cards: number;
      }>(sql`
          select d.id_story as "idStory", d.id_deck_design as "idDeckDesign",
                 count(distinct d.id_deck)::int as copies,
                 count(dc.id_deck_card)::int as cards
          from decks d
                   left join deck_cards dc on dc.id_deck = d.id_deck
          where d.id_story in (${sql.raw([fresh, holding, emptied, systemless].join(", "))})
          group by d.id_story, d.id_deck_design
          order by d.id_story, d.id_deck_design`);
      expect(rows).toEqual(
        [
          { idStory: fresh, idDeckDesign: first, copies: 1, cards: 2 },
          { idStory: fresh, idDeckDesign: second, copies: 1, cards: 3 },
          { idStory: holding, idDeckDesign: first, copies: 1, cards: 2 },
          { idStory: holding, idDeckDesign: second, copies: 1, cards: 3 },
        ].sort((x, y) => x.idStory - y.idStory || x.idDeckDesign - y.idDeckDesign),
      );
      // The story that already held a copy of the first design kept it.
      const [{ id: kept }] = await tx
        .select({ id: tables.decks.idDeck })
        .from(tables.decks)
        .where(and(eq(tables.decks.idStory, holding), eq(tables.decks.idDeckDesign, first)));
      expect(kept).toBe(already);
    });
  });

  // ---- Filling the snapshots of copies made before needs ---------------

  it("the snapshot fill gives copies made before needs an empty list, once, and leaves their version", async () => {
    const up = fillNeedsMigration();
    const { db } = suite;
    const needs = [{ idSystem: -1, group: "stats" }];
    const old = await copy(db, await makeRichDesign(), pair!.mine);
    const withNeeds = await copy(db, await makeDesign({ statBlockNeeds: needs }), pair!.mine);
    const versionOf = async (tx: Tx, idDeck: number) => {
      const { rows } = await tx.execute<{ version: number }>(
        sql`select version from decks where id_deck = ${idDeck}`,
      );
      return rows[0].version;
    };
    const snapshotOf = async (tx: Tx, idDeck: number) => {
      const { rows } = await tx.execute<{ snapshot: Snapshot }>(
        sql`select source_snapshot as snapshot from decks where id_deck = ${idDeck}`,
      );
      return rows[0].snapshot;
    };

    await rolledBack(async (tx) => {
      // A copy as it was before the key: strip it without the trigger, so
      // the strip is no edit either.
      await tx.execute(sql`alter table decks disable trigger tr_bu_decks_version`);
      await tx.execute(sql`
          update decks set source_snapshot = source_snapshot - 'stat_block_needs'
          where id_deck = ${old}`);
      await tx.execute(sql`alter table decks enable trigger tr_bu_decks_version`);
      expect(await snapshotOf(tx, old)).not.toHaveProperty("stat_block_needs");
      const versionBefore = await versionOf(tx, old);
      const withNeedsBefore = await snapshotOf(tx, withNeeds);
      expect(withNeedsBefore).toMatchObject({ stat_block_needs: needs });

      await tx.execute(sql.raw(up));
      await tx.execute(sql.raw(up));

      expect(await snapshotOf(tx, old)).toMatchObject({ stat_block_needs: [] });
      expect(await versionOf(tx, old)).toBe(versionBefore);
      expect(await snapshotOf(tx, withNeeds)).toEqual(withNeedsBefore);
      const { rows } = await tx.execute<{ enabled: string }>(sql`
          select tgenabled as enabled from pg_trigger
          where tgrelid = 'decks'::regclass and tgname = 'tr_bu_decks_version'`);
      expect(rows).toEqual([{ enabled: "O" }]);
    });
  });
});
