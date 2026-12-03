// Integration test against the real database, skipped when DATABASE_URL is
// unset. Update and Take everything on a story's copy of a deck design
// (update-actions.ts). Each test makes its own design (two card types and five
// spells, a Supply of 3 copies each, as one save so it starts at version 1),
// copies it into the test user's story with instantiate_deck_design, and moves
// the design and the copy on with plain writes, each one save as an editor
// makes it. Cards are dealt by inserting them into the cards table, as a deal
// leaves them, into the deck's discard pile. The stories take their decks
// with them in `after`, and the designs are deleted.
import { after, before, it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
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

const DESIGN_CHANGED = "The design changed while you were looking; review it again.";
const DECK_CHANGED = "This deck changed while you were looking; review it again.";
const DESIGN_GONE = "That deck design no longer exists.";
const NOT_YOURS = "That deck is not yours to change.";
const KIND_WITH_CARDS_OUT = "Return every card of this deck before changing its kind.";

const SPELLS: [string, "Cleric" | "Magic User"][] = [
  ["Cure Light Wounds", "Cleric"],
  ["Bless", "Cleric"],
  ["Protection from Evil", "Cleric"],
  ["Magic Missile", "Magic User"],
  ["Sleep", "Magic User"],
];

/** A design the test made: its id, and its card types' and cards' ids by title. */
type Design = { id: number; types: Record<string, number>; cards: Record<string, number> };

describeWithDb("deck update actions", { email: "deck-update@example.test" }, (suite) => {
  let db: Db;
  let tables: Tables;
  let actions: typeof import("./update-actions");
  let hands: typeof import("@/db/hands");
  let pair: StoryPair | undefined;
  const designs: number[] = [];

  before(async () => {
    ({ db, tables } = suite);
    actions = await import("./update-actions");
    hands = await import("@/db/hands");
    pair = await makeStoryPair(suite, {
      label: "Deck update",
      otherEmail: "deck-update-other@example.test",
    });
  });

  after(async () => {
    // The stories take their decks, deck cards, card types and dealt cards;
    // a design takes its cards and card types.
    await removeStoryPair(suite, pair);
    if (designs.length) {
      await db.delete(tables.deckDesigns).where(inArray(tables.deckDesigns.idDeckDesign, designs));
    }
  });

  /** The design, made in one save: version 1, every part added in it. */
  async function makeDesign(): Promise<Design> {
    return db.transaction(async (tx) => {
      const [deck] = await tx
        .insert(tables.deckDesigns)
        .values({ name: "Fixture Update Spells", kind: "SUPPLY" })
        .returning({ id: tables.deckDesigns.idDeckDesign });
      designs.push(deck.id);
      const types = await tx
        .insert(tables.sCardTypes)
        .values([
          { idDeckDesign: deck.id, typeTitle: "Cleric" },
          { idDeckDesign: deck.id, typeTitle: "Magic User" },
        ])
        .returning({ id: tables.sCardTypes.idCardType, title: tables.sCardTypes.typeTitle });
      const typeIds = Object.fromEntries(types.map((one) => [one.title, one.id]));
      const cards = await tx
        .insert(tables.cardDesigns)
        .values(
          SPELLS.map(([title, type]) => ({
            idDeckDesign: deck.id,
            title,
            description: `${title}, as the rule book words it.`,
            idCardType: typeIds[type],
            copies: 3,
          })),
        )
        .returning({ id: tables.cardDesigns.idCardDesign, title: tables.cardDesigns.title });
      return {
        id: deck.id,
        types: typeIds,
        cards: Object.fromEntries(cards.map((one) => [one.title, one.id])),
      };
    });
  }

  /** One save of the design, as its editor makes it: the design locked first. */
  async function editDesign(design: Design, edit: (tx: Tx) => Promise<unknown>) {
    await db.transaction(async (tx) => {
      await tx
        .select({ id: tables.deckDesigns.idDeckDesign })
        .from(tables.deckDesigns)
        .where(eq(tables.deckDesigns.idDeckDesign, design.id))
        .for("update");
      await edit(tx);
    });
  }

  /** A design card added in a save, filed under one of the design's card types (or none). */
  const addDesignCard = (tx: Tx, design: Design, title: string, idCardType: number | null) =>
    tx
      .insert(tables.cardDesigns)
      .values({
        idDeckDesign: design.id,
        title,
        description: `${title}, new in the design.`,
        idCardType,
        copies: 3,
      })
      .returning({ id: tables.cardDesigns.idCardDesign })
      .then(([row]) => {
        design.cards[title] = row.id;
        return row.id;
      });

  const rewordDesignCard = (tx: Tx, design: Design, title: string, description: string) =>
    tx
      .update(tables.cardDesigns)
      .set({ description })
      .where(eq(tables.cardDesigns.idCardDesign, design.cards[title]));

  /** The design copied into a story (the test user's by default), as Add a deck makes it. */
  async function copyInto(design: Design, idStory = pair!.mine): Promise<number> {
    const { rows } = await db.execute<{ id_deck: number }>(
      sql`select instantiate_deck_design(${design.id}::integer, ${idStory}::integer) as id_deck`,
    );
    return rows[0].id_deck;
  }

  const copyCards = (idDeck: number) =>
    db
      .select({
        id: tables.deckCards.idDeckCard,
        source: tables.deckCards.idCardDesign,
        title: tables.deckCards.title,
        description: tables.deckCards.description,
        idCardType: tables.deckCards.idCardType,
        copies: tables.deckCards.copies,
        sortOrder: tables.deckCards.sortOrder,
        rolls: tables.deckCards.rolls,
        snapshot: tables.deckCards.sourceSnapshot,
      })
      .from(tables.deckCards)
      .where(eq(tables.deckCards.idDeck, idDeck))
      .orderBy(asc(tables.deckCards.idDeckCard));

  async function copyCard(idDeck: number, title: string) {
    const card = (await copyCards(idDeck)).find((one) => one.title === title);
    if (!card) throw new Error(`The copy has no card titled ${title}.`);
    return card;
  }

  const copyTypes = (idDeck: number) =>
    db
      .select({
        id: tables.sCardTypes.idCardType,
        title: tables.sCardTypes.typeTitle,
        source: tables.sCardTypes.idCardTypeSource,
      })
      .from(tables.sCardTypes)
      .where(eq(tables.sCardTypes.idDeck, idDeck))
      .orderBy(asc(tables.sCardTypes.typeTitle));

  const deckRow = async (idDeck: number) => {
    const [row] = await db.select().from(tables.decks).where(eq(tables.decks.idDeck, idDeck));
    return row;
  };

  /** Deals `count` copies of a deck card into the deck's discard pile, as a deal leaves them. */
  const deal = (idDeckCard: number, count = 1) =>
    db
      .insert(tables.cards)
      .values(Array.from({ length: count }, () => ({ idDeckCard, idStory: pair!.mine })))
      .returning({ idCard: tables.cards.idCard });

  /**
   * The copy's rows whose source_snapshot is not, as text, what the snapshot
   * function makes of their source now: what an update leaves must agree
   * with instantiate_deck_design byte for byte.
   */
  async function snapshotsBehindDesign(idDeck: number) {
    const { rows } = await db.execute<{ part: string; id: number }>(sql`
      select 'card' as part, dc.id_deck_card as id
      from deck_cards dc
               join card_designs cs on cs.id_card_design = dc.id_card_design
      where dc.id_deck = ${idDeck}
        and dc.source_snapshot::text is distinct from card_snapshot(cs)::text
      union all
      select 'type', ct.id_card_type
      from s_card_types ct
               join s_card_types t on t.id_card_type = ct.id_card_type_source
      where ct.id_deck = ${idDeck}
        and ct.source_snapshot::text is distinct from card_type_snapshot(t)::text
      union all
      select 'settings', d.id_deck
      from decks d
               join deck_designs ds on ds.id_deck_design = d.id_deck_design
      where d.id_deck = ${idDeck}
        and d.source_snapshot::text is distinct from deck_settings_snapshot(ds)::text`);
    return rows;
  }

  /** Whether the copy's settings are the design's, as the snapshot function writes both. */
  async function settingsLikeDesign(idDeck: number) {
    const { rows } = await db.execute<{ alike: boolean }>(sql`
      select deck_settings_snapshot(d)::text = deck_settings_snapshot(ds)::text as alike
      from decks d
               join deck_designs ds on ds.id_deck_design = d.id_deck_design
      where d.id_deck = ${idDeck}`);
    return rows[0]?.alike ?? false;
  }

  /**
   * The copy's cards whose content is not their design card's, a card type
   * compared through its source; a card with no source in the design is
   * unlike it too.
   */
  async function cardsUnlikeDesign(idDeck: number) {
    const { rows } = await db.execute<{ title: string }>(sql`
      select dc.title
      from deck_cards dc
               left join card_designs cs on cs.id_card_design = dc.id_card_design
               left join s_card_types ct on ct.id_card_type = dc.id_card_type
      where dc.id_deck = ${idDeck}
        and (cs.id_card_design is null
          or (card_snapshot(dc) || jsonb_build_object('id_card_type', ct.id_card_type_source))::text
             is distinct from card_snapshot(cs)::text)`);
    return rows.map((row) => row.title);
  }

  const designVersion = async (design: Design) => {
    const [row] = await db
      .select({ version: tables.deckDesigns.version })
      .from(tables.deckDesigns)
      .where(eq(tables.deckDesigns.idDeckDesign, design.id));
    return row.version;
  };

  it("applies the ticked items, skips the rest, and moves the copy to the design's version as one edit", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    // The class deck: the storyteller cuts their copy down to Cleric spells.
    await db
      .delete(tables.deckCards)
      .where(
        and(
          eq(tables.deckCards.idDeck, idDeck),
          inArray(tables.deckCards.title, ["Magic Missile", "Sleep"]),
        ),
      );
    // ...and moves Cure Light Wounds in its manual order, which is no change
    // of the card.
    await db
      .update(tables.deckCards)
      .set({ sortOrder: 7 })
      .where(
        and(eq(tables.deckCards.idDeck, idDeck), eq(tables.deckCards.title, "Cure Light Wounds")),
      );
    await editDesign(design, async (tx) => {
      await tx
        .update(tables.deckDesigns)
        .set({ description: "Every spell of the Basic rules." })
        .where(eq(tables.deckDesigns.idDeckDesign, design.id));
      const light = await addDesignCard(tx, design, "Light", design.types.Cleric);
      await tx
        .update(tables.cardDesigns)
        .set({ sortOrder: 4 })
        .where(eq(tables.cardDesigns.idCardDesign, light));
      await addDesignCard(tx, design, "Charm Person", design.types["Magic User"]);
      await tx
        .update(tables.cardDesigns)
        .set({ description: "Heals 1d6+1 points of damage.", sortOrder: 3 })
        .where(eq(tables.cardDesigns.idCardDesign, design.cards["Cure Light Wounds"]));
    });

    const update = await actions.sa_getDeckUpdate(idDeck);

    expect(update?.designVersion).toBe(2);
    expect(update?.items.map((item) => [item.key, item.ticked])).toEqual([
      ["settings", true],
      [`card:${design.cards.Light}`, true],
      [`card:${design.cards["Charm Person"]}`, true],
      [`card:${design.cards["Cure Light Wounds"]}`, true],
    ]);
    expect(update?.items[3].fields.map((field) => field.field)).toEqual(["description"]);
    expect(await snapshotsBehindDesign(idDeck)).toHaveLength(2);

    const before = await deckRow(idDeck);
    const applied = await actions.sa_updateDeckFromDesign(idDeck, 2, update!.deckVersion, [
      `card:${design.cards.Light}`,
      `card:${design.cards["Cure Light Wounds"]}`,
    ]);

    expect(applied).toEqual({ ok: true, deck: expect.objectContaining({ idDeck }) });
    if (!applied.ok) return;
    expect(applied.deck.version).toBe(before.version + 1);
    expect(applied.deck.source).toMatchObject({ copiedVersion: 2, currentVersion: 2 });
    const after = await deckRow(idDeck);
    expect(after).toMatchObject({ version: before.version + 1, deckDesignVersion: 2 });
    // The settings were skipped: the copy keeps its own, and its snapshot is
    // the design's now.
    expect(after.description).toBeNull();
    // Taken whole, but in the copy's place in its order; a new card comes
    // in at the design's.
    expect(await copyCard(idDeck, "Cure Light Wounds")).toMatchObject({
      description: "Heals 1d6+1 points of damage.",
      sortOrder: 7,
    });
    const light = await copyCard(idDeck, "Light");
    const types = await copyTypes(idDeck);
    const cleric = types.find((type) => type.title === "Cleric");
    expect(light).toMatchObject({
      source: design.cards.Light,
      idCardType: cleric?.id,
      copies: 3,
      sortOrder: 4,
    });
    expect(cleric?.source).toBe(design.types.Cleric);
    expect((await copyCards(idDeck)).map((card) => card.title)).not.toContain("Charm Person");
    expect(await snapshotsBehindDesign(idDeck)).toEqual([]);
  });

  it("offers nothing skipped again until the design changes it again", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    await editDesign(design, async (tx) => {
      await tx
        .update(tables.deckDesigns)
        .set({ description: "First wording." })
        .where(eq(tables.deckDesigns.idDeckDesign, design.id));
      await rewordDesignCard(tx, design, "Bless", "+1 to hit.");
      await addDesignCard(tx, design, "Read Magic", design.types["Magic User"]);
    });
    const first = await actions.sa_getDeckUpdate(idDeck);
    expect(first?.items.map((item) => item.key)).toEqual([
      "settings",
      `card:${design.cards["Read Magic"]}`,
      `card:${design.cards.Bless}`,
    ]);
    const version = (await deckRow(idDeck)).version;

    const skipped = await actions.sa_updateDeckFromDesign(
      idDeck,
      first!.designVersion,
      first!.deckVersion,
      [],
    );

    // Taking nothing still records the review: one edit.
    expect(skipped.ok).toBe(true);
    expect(await deckRow(idDeck)).toMatchObject({
      version: version + 1,
      deckDesignVersion: first!.designVersion,
    });
    // Kept as it was, Bless now differs from the design's as the storyteller
    // chose, so Take everything would overwrite it; Read Magic, skipped, is
    // one they removed.
    expect(await actions.sa_getDeckUpdate(idDeck)).toEqual({
      designVersion: first!.designVersion,
      deckVersion: (await deckRow(idDeck)).version,
      items: [],
      replaceLosses: { overwritten: 1, restored: 1, ownCards: 0, dealtReturned: 0, handsLetGo: 0 },
    });

    // Changed again, Bless is offered again: against what the copy last saw,
    // and as the storyteller's own choice, unticked.
    await editDesign(design, (tx) =>
      rewordDesignCard(tx, design, "Bless", "+1 to hit and morale."),
    );
    const again = await actions.sa_getDeckUpdate(idDeck);
    expect(again?.items).toEqual([
      expect.objectContaining({
        key: `card:${design.cards.Bless}`,
        group: "changedCard",
        ticked: false,
        changedByYou: true,
        fields: [
          {
            field: "description",
            designThen: "+1 to hit.",
            designNow: "+1 to hit and morale.",
            yours: "Bless, as the rule book words it.",
          },
        ],
      }),
    ]);

    await editDesign(design, (tx) =>
      tx
        .update(tables.deckDesigns)
        .set({ description: "Second wording." })
        .where(eq(tables.deckDesigns.idDeckDesign, design.id)),
    );
    expect((await actions.sa_getDeckUpdate(idDeck))?.items.map((item) => item.key)).toEqual([
      "settings",
      `card:${design.cards.Bless}`,
    ]);
  });

  it("removing a card returns its dealt cards, as many as the review said", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    const protection = await copyCard(idDeck, "Protection from Evil");
    const cure = await copyCard(idDeck, "Cure Light Wounds");
    await deal(protection.id, 2);
    const [kept] = await deal(cure.id);
    await editDesign(design, (tx) =>
      tx
        .delete(tables.cardDesigns)
        .where(eq(tables.cardDesigns.idCardDesign, design.cards["Protection from Evil"])),
    );

    const update = await actions.sa_getDeckUpdate(idDeck);
    const key = `card:${design.cards["Protection from Evil"]}`;
    expect(update?.items).toEqual([
      expect.objectContaining({ key, group: "removedCard", ticked: true, dealt: 2 }),
    ]);

    const applied = await actions.sa_updateDeckFromDesign(
      idDeck,
      update!.designVersion,
      update!.deckVersion,
      [key],
    );

    expect(applied.ok).toBe(true);
    expect((await copyCards(idDeck)).map((card) => card.title)).not.toContain(
      "Protection from Evil",
    );
    const dealt = await db
      .select({ idCard: tables.cards.idCard, idDeckCard: tables.cards.idDeckCard })
      .from(tables.cards)
      .where(inArray(tables.cards.idDeckCard, [protection.id, cure.id]));
    expect(dealt).toEqual([{ idCard: kept.idCard, idDeckCard: cure.id }]);
  });

  it("a change to a dealt card's text shows on the dealt card at once (Review Focus 4)", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    const cure = await copyCard(idDeck, "Cure Light Wounds");
    const [dealt] = await deal(cure.id);
    await editDesign(design, (tx) =>
      rewordDesignCard(tx, design, "Cure Light Wounds", "Heals 1d6+1 points of damage."),
    );
    const update = await actions.sa_getDeckUpdate(idDeck);

    const applied = await actions.sa_updateDeckFromDesign(
      idDeck,
      update!.designVersion,
      update!.deckVersion,
      update!.items.map((item) => item.key),
    );

    expect(applied.ok).toBe(true);
    expect(await hands.deckDiscard(pair!.mine, idDeck)).toEqual([
      expect.objectContaining({
        idCard: dealt.idCard,
        id: cure.id,
        title: "Cure Light Wounds",
        description: "Heals 1d6+1 points of damage.",
      }),
    ]);
  });

  it("refuses a design version the design has moved past, and changes nothing", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    await editDesign(design, (tx) =>
      rewordDesignCard(tx, design, "Sleep", "Puts 2d8 HD to sleep."),
    );
    const update = await actions.sa_getDeckUpdate(idDeck);
    await editDesign(design, (tx) => addDesignCard(tx, design, "Light", design.types.Cleric));
    const before = { deck: await deckRow(idDeck), cards: await copyCards(idDeck) };

    expect(
      await actions.sa_updateDeckFromDesign(
        idDeck,
        update!.designVersion,
        update!.deckVersion,
        update!.items.map((item) => item.key),
      ),
    ).toEqual({ ok: false, error: DESIGN_CHANGED });
    expect(
      await actions.sa_replaceDeckFromDesign(idDeck, update!.designVersion, update!.deckVersion),
    ).toEqual({
      ok: false,
      error: DESIGN_CHANGED,
    });

    expect(await deckRow(idDeck)).toEqual(before.deck);
    expect(await copyCards(idDeck)).toEqual(before.cards);
  });

  it("Take everything makes the copy's cards the design's, after saying what of the storyteller's goes", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    // The storyteller's own changes: a card removed, a card reworded, a card
    // and a card type of their own, and cards dealt.
    await db
      .delete(tables.deckCards)
      .where(and(eq(tables.deckCards.idDeck, idDeck), eq(tables.deckCards.title, "Bless")));
    const cure = await copyCard(idDeck, "Cure Light Wounds");
    await db
      .update(tables.deckCards)
      .set({ description: "Heals 1d8 at our table." })
      .where(eq(tables.deckCards.idDeckCard, cure.id));
    const [ownType] = await db
      .insert(tables.sCardTypes)
      .values({ idDeck, typeTitle: "House rules" })
      .returning({ id: tables.sCardTypes.idCardType });
    const [turnUndead] = await db
      .insert(tables.deckCards)
      .values({ idDeck, title: "Turn Undead", idCardType: ownType.id, copies: 1 })
      .returning({ id: tables.deckCards.idDeckCard });
    await deal(turnUndead.id);
    const [stays] = await deal(cure.id);
    // Moved in the copy's order only: no loss, but Take everything puts it back.
    await db
      .update(tables.deckCards)
      .set({ sortOrder: 42 })
      .where(and(eq(tables.deckCards.idDeck, idDeck), eq(tables.deckCards.title, "Sleep")));
    await editDesign(design, async (tx) => {
      await rewordDesignCard(tx, design, "Protection from Evil", "+1 to saves against evil.");
      await addDesignCard(tx, design, "Light", design.types.Cleric);
    });

    const update = await actions.sa_getDeckUpdate(idDeck);
    expect(update?.designVersion).toBe(await designVersion(design));
    expect(update?.replaceLosses).toEqual({
      overwritten: 1,
      restored: 1,
      ownCards: 1,
      dealtReturned: 1,
      handsLetGo: 0,
    });
    const before = await deckRow(idDeck);

    const replaced = await actions.sa_replaceDeckFromDesign(
      idDeck,
      update!.designVersion,
      update!.deckVersion,
    );

    expect(replaced.ok).toBe(true);
    if (!replaced.ok) return;
    expect(replaced.deck.version).toBe(before.version + 1);
    expect(await deckRow(idDeck)).toMatchObject({
      version: before.version + 1,
      deckDesignVersion: update!.designVersion,
    });
    const cards = await copyCards(idDeck);
    expect(cards.map((card) => card.source).sort()).toEqual(Object.values(design.cards).sort());
    expect(await cardsUnlikeDesign(idDeck)).toEqual([]);
    expect((await copyCard(idDeck, "Sleep")).sortOrder).toBeNull();
    expect(await snapshotsBehindDesign(idDeck)).toEqual([]);
    expect((await copyTypes(idDeck)).map((type) => [type.title, type.source])).toEqual([
      ["Cleric", design.types.Cleric],
      ["Magic User", design.types["Magic User"]],
    ]);
    // A dealt card of a card that stays stays where it is; the story's own
    // card went with its dealt card.
    const dealt = await db
      .select({ idCard: tables.cards.idCard })
      .from(tables.cards)
      .innerJoin(tables.deckCards, eq(tables.deckCards.idDeckCard, tables.cards.idDeckCard))
      .where(eq(tables.deckCards.idDeck, idDeck));
    expect(dealt).toEqual([{ idCard: stays.idCard }]);
    expect(await actions.sa_getDeckUpdate(idDeck)).toEqual({
      designVersion: update!.designVersion,
      deckVersion: (await deckRow(idDeck)).version,
      items: [],
      replaceLosses: { overwritten: 0, restored: 0, ownCards: 0, dealtReturned: 0, handsLetGo: 0 },
    });
  });

  it("offers no update of a copy whose design was deleted, nor of a blank deck, and refuses to apply one (Review Focus 2)", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    await editDesign(design, (tx) =>
      rewordDesignCard(tx, design, "Sleep", "Puts 2d8 HD to sleep."),
    );
    const update = await actions.sa_getDeckUpdate(idDeck);
    await db.delete(tables.deckDesigns).where(eq(tables.deckDesigns.idDeckDesign, design.id));
    const before = await deckRow(idDeck);

    expect(await actions.sa_getDeckUpdate(idDeck)).toBeNull();
    expect(
      await actions.sa_updateDeckFromDesign(idDeck, update!.designVersion, update!.deckVersion, [
        "settings",
      ]),
    ).toEqual({ ok: false, error: DESIGN_GONE });
    expect(
      await actions.sa_replaceDeckFromDesign(idDeck, update!.designVersion, update!.deckVersion),
    ).toEqual({
      ok: false,
      error: DESIGN_GONE,
    });
    expect(await deckRow(idDeck)).toEqual(before);

    const [blank] = await db
      .insert(tables.decks)
      .values({ idStory: pair!.mine, name: "Fixture blank deck" })
      .returning({ idDeck: tables.decks.idDeck });
    expect(await actions.sa_getDeckUpdate(blank.idDeck)).toBeNull();
    expect(await actions.sa_replaceDeckFromDesign(blank.idDeck, 1, 1)).toEqual({
      ok: false,
      error: DESIGN_GONE,
    });
  });

  it("is the copy's storyteller's alone", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    await editDesign(design, (tx) =>
      rewordDesignCard(tx, design, "Sleep", "Puts 2d8 HD to sleep."),
    );
    const update = await actions.sa_getDeckUpdate(idDeck);
    const before = { deck: await deckRow(idDeck), cards: await copyCards(idDeck) };

    suite.caller = pair!.otherUser;
    try {
      expect(await actions.sa_getDeckUpdate(idDeck)).toBeNull();
      expect(
        await actions.sa_updateDeckFromDesign(
          idDeck,
          update!.designVersion,
          update!.deckVersion,
          update!.items.map((item) => item.key),
        ),
      ).toEqual({ ok: false, error: NOT_YOURS });
      expect(
        await actions.sa_replaceDeckFromDesign(idDeck, update!.designVersion, update!.deckVersion),
      ).toEqual({
        ok: false,
        error: NOT_YOURS,
      });
    } finally {
      suite.caller = suite.testUser;
    }

    expect(await deckRow(idDeck)).toEqual(before.deck);
    expect(await copyCards(idDeck)).toEqual(before.cards);
    // Their own copy is theirs: the test user may not update it either.
    const theirs = await copyInto(design, pair!.theirs);
    expect(await actions.sa_getDeckUpdate(theirs)).toBeNull();
    expect(await actions.sa_replaceDeckFromDesign(theirs, update!.designVersion, 1)).toEqual({
      ok: false,
      error: NOT_YOURS,
    });
  });

  it("applies nothing when the deck's rules refuse a card: copies below the cards out", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    await deal((await copyCard(idDeck, "Cure Light Wounds")).id, 3);
    await editDesign(design, async (tx) => {
      await tx
        .update(tables.cardDesigns)
        .set({ copies: 1 })
        .where(eq(tables.cardDesigns.idCardDesign, design.cards["Cure Light Wounds"]));
      await addDesignCard(tx, design, "Light", design.types.Cleric);
    });
    const update = await actions.sa_getDeckUpdate(idDeck);
    const before = { deck: await deckRow(idDeck), cards: await copyCards(idDeck) };

    expect(
      await actions.sa_updateDeckFromDesign(
        idDeck,
        update!.designVersion,
        update!.deckVersion,
        update!.items.map((item) => item.key),
      ),
    ).toEqual({
      ok: false,
      error: '3 copies of "Cure Light Wounds" are out; copies cannot go below that.',
    });
    expect(
      await actions.sa_replaceDeckFromDesign(idDeck, update!.designVersion, update!.deckVersion),
    ).toEqual({
      ok: false,
      error: '3 copies of "Cure Light Wounds" are out; copies cannot go below that.',
    });

    expect(await deckRow(idDeck)).toEqual(before.deck);
    expect(await copyCards(idDeck)).toEqual(before.cards);
  });

  it("offers no source change for a copy made before decks had a source, and records the source it now has", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    // A copy as it was before source_text and source_link: its snapshot has
    // neither key.
    await db.execute(sql`
      update decks set source_snapshot = source_snapshot - 'source_text' - 'source_link'
      where id_deck = ${idDeck}`);
    expect((await deckRow(idDeck)).sourceSnapshot).not.toHaveProperty("source_text");
    await editDesign(design, (tx) =>
      tx
        .update(tables.deckDesigns)
        .set({ description: "Every spell of the Basic rules." })
        .where(eq(tables.deckDesigns.idDeckDesign, design.id)),
    );

    const update = await actions.sa_getDeckUpdate(idDeck);
    expect(update?.items[0]).toMatchObject({
      key: "settings",
      fields: [
        {
          field: "description",
          designThen: null,
          designNow: "Every spell of the Basic rules.",
          yours: null,
        },
      ],
    });

    const applied = await actions.sa_updateDeckFromDesign(
      idDeck,
      update!.designVersion,
      update!.deckVersion,
      ["settings"],
    );
    expect(applied.ok).toBe(true);
    expect((await deckRow(idDeck)).sourceSnapshot).toMatchObject({
      source_text: null,
      source_link: null,
    });
    expect(await settingsLikeDesign(idDeck)).toBe(true);
  });

  it("takes a design's needs and a card's rolls, and Take everything gives them back", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    const needs = [{ idSystem: -122, group: "stats" }];
    const rolls = [{ label: "Heal", dice: "1d6+1", stat: "stats.str" }];
    await editDesign(design, async (tx) => {
      await tx
        .update(tables.deckDesigns)
        .set({ statBlockNeeds: needs })
        .where(eq(tables.deckDesigns.idDeckDesign, design.id));
      await tx
        .update(tables.cardDesigns)
        .set({ rolls })
        .where(eq(tables.cardDesigns.idCardDesign, design.cards["Bless"]));
    });

    const update = await actions.sa_getDeckUpdate(idDeck);
    const settingsItem = update?.items.find((one) => one.key === "settings");
    expect(settingsItem?.fields.map((one) => one.field)).toEqual(["stat_block_needs"]);
    const blessKey = `card:${design.cards["Bless"]}`;
    const blessItem = update?.items.find((one) => one.key === blessKey);
    expect(blessItem?.fields.map((one) => one.field)).toEqual(["rolls"]);

    const applied = await actions.sa_updateDeckFromDesign(
      idDeck,
      update!.designVersion,
      update!.deckVersion,
      ["settings", blessKey],
    );
    expect(applied.ok).toBe(true);
    expect((await deckRow(idDeck)).statBlockNeeds).toEqual(needs);
    expect((await copyCard(idDeck, "Bless")).rolls).toEqual(rolls);
    expect(await settingsLikeDesign(idDeck)).toBe(true);
    expect(await snapshotsBehindDesign(idDeck)).toEqual([]);
    expect(await actions.sa_getDeckUpdate(idDeck)).toMatchObject({ items: [] });

    // The storyteller changes both on the copy; the design moves on, so
    // there is something to review, and Take everything puts the design's back.
    await db
      .update(tables.decks)
      .set({ statBlockNeeds: [] })
      .where(eq(tables.decks.idDeck, idDeck));
    await db
      .update(tables.deckCards)
      .set({ rolls: [{ label: "Mine", dice: "1d4", stat: "" }] })
      .where(eq(tables.deckCards.idDeckCard, (await copyCard(idDeck, "Bless")).id));
    await editDesign(design, (tx) =>
      tx
        .update(tables.deckDesigns)
        .set({ description: "Every spell of the Basic rules." })
        .where(eq(tables.deckDesigns.idDeckDesign, design.id)),
    );
    const again = await actions.sa_getDeckUpdate(idDeck);
    const replaced = await actions.sa_replaceDeckFromDesign(
      idDeck,
      again!.designVersion,
      again!.deckVersion,
    );
    expect(replaced.ok).toBe(true);
    expect((await deckRow(idDeck)).statBlockNeeds).toEqual(needs);
    expect((await copyCard(idDeck, "Bless")).rolls).toEqual(rolls);
    expect(await settingsLikeDesign(idDeck)).toBe(true);
    expect(await actions.sa_getDeckUpdate(idDeck)).toMatchObject({ items: [] });
  });

  it("a copy made before needs existed reads its settings as unchanged", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    // A copy as it was before stat_block_needs: its snapshot lacks the key.
    // Then complete it as migration 20261201201237 does, with the version
    // trigger off since that is bookkeeping, no edit.
    await db.execute(sql`
      update decks set source_snapshot = source_snapshot - 'stat_block_needs'
      where id_deck = ${idDeck}`);
    expect((await deckRow(idDeck)).sourceSnapshot).not.toHaveProperty("stat_block_needs");
    await db.transaction(async (tx) => {
      await tx.execute(sql`alter table decks disable trigger tr_bu_decks_version`);
      await tx.execute(sql`
        update decks
        set source_snapshot = source_snapshot || '{"stat_block_needs": []}'::jsonb
        where id_deck = ${idDeck}
          and source_snapshot is not null
          and not source_snapshot ? 'stat_block_needs'`);
      await tx.execute(sql`alter table decks enable trigger tr_bu_decks_version`);
    });

    const update = await actions.sa_getDeckUpdate(idDeck);
    expect(update?.items.map((one) => one.key) ?? []).not.toContain("settings");
  });

  it("applies nothing when the design changes the deck's kind while its cards are out", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    await deal((await copyCard(idDeck, "Sleep")).id);
    // Turned Standard as the deck editor turns it: its cards' copies cleared
    // in the same save.
    await editDesign(design, async (tx) => {
      await tx
        .update(tables.deckDesigns)
        .set({ kind: "STANDARD" })
        .where(eq(tables.deckDesigns.idDeckDesign, design.id));
      await tx
        .update(tables.cardDesigns)
        .set({ copies: null })
        .where(eq(tables.cardDesigns.idDeckDesign, design.id));
    });
    const update = await actions.sa_getDeckUpdate(idDeck);
    expect(update?.items[0]).toMatchObject({
      key: "settings",
      ticked: true,
      fields: [{ field: "kind", designThen: "SUPPLY", designNow: "STANDARD", yours: "SUPPLY" }],
    });
    const before = { deck: await deckRow(idDeck), cards: await copyCards(idDeck) };

    expect(
      await actions.sa_updateDeckFromDesign(idDeck, update!.designVersion, update!.deckVersion, [
        "settings",
      ]),
    ).toEqual({ ok: false, error: KIND_WITH_CARDS_OUT });
    expect(
      await actions.sa_replaceDeckFromDesign(idDeck, update!.designVersion, update!.deckVersion),
    ).toEqual({
      ok: false,
      error: KIND_WITH_CARDS_OUT,
    });

    expect(await deckRow(idDeck)).toEqual(before.deck);
    expect(await copyCards(idDeck)).toEqual(before.cards);
  });

  it("brings a new card type in with its cards, refusing one whose title a type of the story's own holds", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    const [ownDruid] = await db
      .insert(tables.sCardTypes)
      .values({ idDeck, typeTitle: "Druid" })
      .returning({ id: tables.sCardTypes.idCardType });
    let druid = 0;
    await editDesign(design, async (tx) => {
      [{ id: druid }] = await tx
        .insert(tables.sCardTypes)
        .values({ idDeckDesign: design.id, typeTitle: "Druid" })
        .returning({ id: tables.sCardTypes.idCardType });
      await addDesignCard(tx, design, "Entangle", druid);
    });
    const update = await actions.sa_getDeckUpdate(idDeck);
    expect(update?.items).toEqual([
      expect.objectContaining({
        key: `type:${druid}`,
        group: "cardType",
        change: "new",
        ticked: true,
      }),
      expect.objectContaining({
        key: `card:${design.cards.Entangle}`,
        group: "newCard",
        cardTypeTitle: "Druid",
        ticked: true,
      }),
    ]);
    const keys = update!.items.map((item) => item.key);
    const before = await deckRow(idDeck);

    expect(
      await actions.sa_updateDeckFromDesign(
        idDeck,
        update!.designVersion,
        update!.deckVersion,
        keys,
      ),
    ).toEqual({
      ok: false,
      error: 'This deck already has a card type called "Druid".',
    });
    expect(await deckRow(idDeck)).toEqual(before);

    // Renaming their own type is an edit of the copy, so the storyteller
    // reviews again before applying.
    await db
      .update(tables.sCardTypes)
      .set({ typeTitle: "Druid (ours)" })
      .where(eq(tables.sCardTypes.idCardType, ownDruid.id));
    const again = await actions.sa_getDeckUpdate(idDeck);
    expect(again?.deckVersion).toBe(update!.deckVersion + 1);
    expect(
      (
        await actions.sa_updateDeckFromDesign(
          idDeck,
          again!.designVersion,
          again!.deckVersion,
          keys,
        )
      ).ok,
    ).toBe(true);
    const copied = (await copyTypes(idDeck)).find((type) => type.title === "Druid");
    expect(copied?.source).toBe(druid);
    expect(await copyCard(idDeck, "Entangle")).toMatchObject({
      source: design.cards.Entangle,
      idCardType: copied?.id,
    });
    expect(await snapshotsBehindDesign(idDeck)).toEqual([]);
  });

  it("takes the design's lock: an apply waits for an edit of the design in flight, then sees it", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    await editDesign(design, (tx) =>
      rewordDesignCard(tx, design, "Sleep", "Puts 2d8 HD to sleep."),
    );
    const update = await actions.sa_getDeckUpdate(idDeck);
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let editing = () => {};
    const locked = new Promise<void>((resolve) => {
      editing = resolve;
    });
    // The design's editor, mid-save: the design locked FOR UPDATE, a card added.
    const edit = editDesign(design, async (tx) => {
      await addDesignCard(tx, design, "Light", design.types.Cleric);
      editing();
      await released;
    });
    await locked;

    const applying = actions.sa_updateDeckFromDesign(
      idDeck,
      update!.designVersion,
      update!.deckVersion,
      update!.items.map((item) => item.key),
    );
    const first = await Promise.race([
      applying.then(() => "applied"),
      delay(300).then(() => "waiting"),
    ]);
    release();
    await edit;

    expect(first).toBe("waiting");
    // The edit committed first, so the apply finds the design past the review.
    expect(await applying).toEqual({ ok: false, error: DESIGN_CHANGED });
    expect((await deckRow(idDeck)).deckDesignVersion).toBe(1);
  });

  it("cannot deadlock with deleting the design: the update waits for the deletion, then finds the design gone", async () => {
    // Deleting a design locks it and then, clearing their link
    // (ON DELETE SET NULL), its copies. An update locks the design before the
    // copy, so it waits for the deletion rather than holding the copy the
    // deletion needs.
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    await editDesign(design, (tx) =>
      rewordDesignCard(tx, design, "Sleep", "Puts 2d8 HD to sleep."),
    );
    const update = await actions.sa_getDeckUpdate(idDeck);
    const before = { deck: await deckRow(idDeck), cards: await copyCards(idDeck) };
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let holding = () => {};
    const held = new Promise<void>((resolve) => {
      holding = resolve;
    });
    // The administrator's delete, as sa_deleteDeck makes it: the design locked
    // FOR UPDATE, then deleted.
    const deletion = db.transaction(async (tx) => {
      await tx
        .select({ id: tables.deckDesigns.idDeckDesign })
        .from(tables.deckDesigns)
        .where(eq(tables.deckDesigns.idDeckDesign, design.id))
        .for("update");
      holding();
      await released;
      await tx.delete(tables.deckDesigns).where(eq(tables.deckDesigns.idDeckDesign, design.id));
    });
    await held;

    const applying = actions.sa_updateDeckFromDesign(
      idDeck,
      update!.designVersion,
      update!.deckVersion,
      update!.items.map((item) => item.key),
    );
    const first = await Promise.race([
      applying.then(() => "answered"),
      delay(300).then(() => "waiting"),
    ]);
    release();
    // The deletion commits: nothing it needed was held.
    await deletion;

    expect(first).toBe("waiting");
    expect(await applying).toEqual({ ok: false, error: DESIGN_GONE });
    // The deletion cleared the copy's link (and stamped updated_at); what the
    // update would have written is as it was.
    const { version, editedAt, deckDesignVersion, sourceSnapshot } = before.deck;
    expect(await deckRow(idDeck)).toMatchObject({
      idDeckDesign: null,
      version,
      editedAt,
      deckDesignVersion,
      sourceSnapshot,
    });
    expect(await copyCards(idDeck)).toEqual(before.cards);
  });

  it("refuses a deck the storyteller changed since the review, keeping their change", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    await editDesign(design, (tx) =>
      rewordDesignCard(tx, design, "Cure Light Wounds", "Heals 1d6+1 points of damage."),
    );
    const update = await actions.sa_getDeckUpdate(idDeck);
    expect(update?.deckVersion).toBe((await deckRow(idDeck)).version);
    expect(update?.items).toEqual([
      expect.objectContaining({ key: `card:${design.cards["Cure Light Wounds"]}`, ticked: true }),
    ]);
    // In another tab, after the review, the storyteller rewords the card.
    const cure = await copyCard(idDeck, "Cure Light Wounds");
    await db
      .update(tables.deckCards)
      .set({ description: "Heals 1d8 at our table." })
      .where(eq(tables.deckCards.idDeckCard, cure.id));
    const before = { deck: await deckRow(idDeck), cards: await copyCards(idDeck) };

    expect(
      await actions.sa_updateDeckFromDesign(
        idDeck,
        update!.designVersion,
        update!.deckVersion,
        update!.items.map((item) => item.key),
      ),
    ).toEqual({ ok: false, error: DECK_CHANGED });
    expect(
      await actions.sa_replaceDeckFromDesign(idDeck, update!.designVersion, update!.deckVersion),
    ).toEqual({ ok: false, error: DECK_CHANGED });

    expect(await deckRow(idDeck)).toEqual(before.deck);
    expect(await copyCards(idDeck)).toEqual(before.cards);
    expect((await copyCard(idDeck, "Cure Light Wounds")).description).toBe(
      "Heals 1d8 at our table.",
    );
    // A second look sees their change, and leaves the card unticked.
    expect((await actions.sa_getDeckUpdate(idDeck))?.items).toEqual([
      expect.objectContaining({
        key: `card:${design.cards["Cure Light Wounds"]}`,
        changedByYou: true,
        ticked: false,
      }),
    ]);
  });

  it("offers nothing for a design that only moved its cards in its manual order", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    await editDesign(design, async (tx) => {
      for (const [at, [title]] of SPELLS.entries()) {
        await tx
          .update(tables.cardDesigns)
          .set({ sortOrder: SPELLS.length - at })
          .where(eq(tables.cardDesigns.idCardDesign, design.cards[title]));
      }
    });

    expect(await actions.sa_getDeckUpdate(idDeck)).toMatchObject({
      designVersion: 2,
      items: [],
      replaceLosses: { overwritten: 0, restored: 0, ownCards: 0, dealtReturned: 0, handsLetGo: 0 },
    });
  });

  it("takes the design's settings and a renamed card type, and keeps a card type whose removal it skips as the story's own", async () => {
    const design = await makeDesign();
    let illusionist = 0;
    await editDesign(design, async (tx) => {
      [{ id: illusionist }] = await tx
        .insert(tables.sCardTypes)
        .values({ idDeckDesign: design.id, typeTitle: "Illusionist" })
        .returning({ id: tables.sCardTypes.idCardType });
    });
    const idDeck = await copyInto(design);
    // A card of the story's own, with copies of its own: no snapshot of it is
    // rewritten, so only the Standard rule clears them.
    await db.insert(tables.deckCards).values({ idDeck, title: "Turn Undead", copies: 2 });
    // One save of the design: turned Standard as the deck editor turns it
    // (its cards' copies cleared), described, given a source, Magic User
    // renamed, and the Illusionist card type, which no card carries, removed.
    await editDesign(design, async (tx) => {
      await tx
        .update(tables.deckDesigns)
        .set({
          kind: "STANDARD",
          description: "Every spell of the Basic rules.",
          sourceText: "Rules Cyclopedia",
          sourceLink: "https://example.com/rules-cyclopedia.pdf",
        })
        .where(eq(tables.deckDesigns.idDeckDesign, design.id));
      await tx
        .update(tables.cardDesigns)
        .set({ copies: null })
        .where(eq(tables.cardDesigns.idDeckDesign, design.id));
      await tx
        .update(tables.sCardTypes)
        .set({ typeTitle: "Magic-User", details: "Arcane casters." })
        .where(eq(tables.sCardTypes.idCardType, design.types["Magic User"]));
      await tx.delete(tables.sCardTypes).where(eq(tables.sCardTypes.idCardType, illusionist));
    });
    const update = await actions.sa_getDeckUpdate(idDeck);
    const magicUser = `type:${design.types["Magic User"]}`;
    expect(update?.items.slice(0, 3)).toEqual([
      expect.objectContaining({
        key: "settings",
        ticked: true,
        fields: [
          {
            field: "description",
            designThen: null,
            designNow: "Every spell of the Basic rules.",
            yours: null,
          },
          { field: "source_text", designThen: null, designNow: "Rules Cyclopedia", yours: null },
          {
            field: "source_link",
            designThen: null,
            designNow: "https://example.com/rules-cyclopedia.pdf",
            yours: null,
          },
          { field: "kind", designThen: "SUPPLY", designNow: "STANDARD", yours: "SUPPLY" },
        ],
      }),
      expect.objectContaining({ key: `type:${illusionist}`, change: "removed", ticked: true }),
      expect.objectContaining({ key: magicUser, change: "changed", ticked: true }),
    ]);
    // Every card changed too (its copies cleared); none of them is taken.
    expect(update?.items.slice(3).map((item) => item.group)).toEqual(
      SPELLS.map(() => "changedCard"),
    );
    const before = await deckRow(idDeck);

    const applied = await actions.sa_updateDeckFromDesign(
      idDeck,
      update!.designVersion,
      update!.deckVersion,
      ["settings", magicUser],
    );

    expect(applied.ok).toBe(true);
    expect(await deckRow(idDeck)).toMatchObject({
      version: before.version + 1,
      kind: "STANDARD",
      description: "Every spell of the Basic rules.",
      sourceText: "Rules Cyclopedia",
      sourceLink: "https://example.com/rules-cyclopedia.pdf",
      name: "Fixture Update Spells",
    });
    expect(await settingsLikeDesign(idDeck)).toBe(true);
    // The deck is Standard now, so the cards it did not take keep no copies
    // of their own either, the story's own card included.
    expect((await copyCards(idDeck)).map((card) => [card.title, card.copies])).toEqual([
      ...SPELLS.map(([title]) => [title, null]),
      ["Turn Undead", null],
    ]);
    const types = await db
      .select({
        title: tables.sCardTypes.typeTitle,
        details: tables.sCardTypes.details,
        source: tables.sCardTypes.idCardTypeSource,
        snapshot: tables.sCardTypes.sourceSnapshot,
      })
      .from(tables.sCardTypes)
      .where(eq(tables.sCardTypes.idDeck, idDeck))
      .orderBy(asc(tables.sCardTypes.typeTitle));
    expect(types).toEqual([
      expect.objectContaining({ title: "Cleric", source: design.types.Cleric }),
      // The removal skipped: kept, and the story's own from now on.
      { title: "Illusionist", details: null, source: null, snapshot: null },
      expect.objectContaining({
        title: "Magic-User",
        details: "Arcane casters.",
        source: design.types["Magic User"],
      }),
    ]);
    expect(await snapshotsBehindDesign(idDeck)).toEqual([]);
    expect(await actions.sa_getDeckUpdate(idDeck)).toMatchObject({ items: [] });
  });

  it("Take everything gives a copy the storyteller renamed and reordered the design's settings again", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    await db
      .update(tables.decks)
      .set({ name: "Cleric spells", sortColumn: "card_type", sortDescending: true })
      .where(eq(tables.decks.idDeck, idDeck));
    await editDesign(design, (tx) =>
      tx
        .update(tables.deckDesigns)
        .set({ description: "Every spell of the Basic rules." })
        .where(eq(tables.deckDesigns.idDeckDesign, design.id)),
    );
    const update = await actions.sa_getDeckUpdate(idDeck);
    expect(update?.items).toEqual([
      expect.objectContaining({
        key: "settings",
        title: "Cleric spells",
        changedByYou: true,
        ticked: false,
      }),
    ]);
    const before = await deckRow(idDeck);

    const replaced = await actions.sa_replaceDeckFromDesign(
      idDeck,
      update!.designVersion,
      update!.deckVersion,
    );

    expect(replaced.ok).toBe(true);
    if (!replaced.ok) return;
    expect(replaced.deck).toMatchObject({
      name: "Fixture Update Spells",
      description: "Every spell of the Basic rules.",
      order: { sortColumn: "title", sortDescending: false },
      version: before.version + 1,
    });
    expect(await settingsLikeDesign(idDeck)).toBe(true);
    expect(await snapshotsBehindDesign(idDeck)).toEqual([]);
    expect(await actions.sa_getDeckUpdate(idDeck)).toMatchObject({ items: [] });
  });

  it("keeps a card the design removed as the story's own when its removal is skipped, and offers it no more", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    await editDesign(design, (tx) =>
      tx.delete(tables.cardDesigns).where(eq(tables.cardDesigns.idCardDesign, design.cards.Sleep)),
    );
    const update = await actions.sa_getDeckUpdate(idDeck);
    expect(update?.items).toEqual([
      expect.objectContaining({ key: `card:${design.cards.Sleep}`, group: "removedCard" }),
    ]);

    expect(
      (
        await actions.sa_updateDeckFromDesign(
          idDeck,
          update!.designVersion,
          update!.deckVersion,
          [],
        )
      ).ok,
    ).toBe(true);

    expect(await copyCard(idDeck, "Sleep")).toMatchObject({ source: null, snapshot: null });
    expect(await actions.sa_getDeckUpdate(idDeck)).toEqual({
      designVersion: update!.designVersion,
      deckVersion: (await deckRow(idDeck)).version,
      items: [],
      replaceLosses: { overwritten: 0, restored: 0, ownCards: 1, dealtReturned: 0, handsLetGo: 0 },
    });
  });

  // ---- Hand templates --------------------------------------------------

  /** A hand template added to the design in a save; answers its id. */
  async function addDesignTemplate(
    design: Design,
    values: { name: string; idHandType?: number; slots?: string[] },
  ) {
    let id = 0;
    await editDesign(design, async (tx) => {
      [{ id }] = await tx
        .insert(tables.handTemplates)
        .values({ idDeckDesign: design.id, ...values })
        .returning({ id: tables.handTemplates.idHandTemplate });
    });
    return id;
  }

  const copyTemplate = async (idDeck: number, source: number) => {
    const [row] = await db
      .select()
      .from(tables.handTemplates)
      .where(
        and(
          eq(tables.handTemplates.idDeck, idDeck),
          eq(tables.handTemplates.idHandTemplateSource, source),
        ),
      );
    return row;
  };

  let holders = 0;
  /** A hand of a new element of my story following the copy's template, with one of the copy's cards in each of `inSlots`. */
  async function followingHand(
    idDeck: number,
    idHandTemplate: number,
    slots: string[],
    inSlots: string[],
  ) {
    const [element] = await db
      .insert(tables.elements)
      .values({ idStory: pair!.mine, kind: "PERSON", name: `Fixture update holder ${holders++}` })
      .returning({ id: tables.elements.idElement });
    const [hand] = await db
      .insert(tables.hands)
      .values({
        idStory: pair!.mine,
        name: "Fixture template hand",
        idHandType: -4,
        slots,
        idElement: element.id,
        idDeck,
        idHandTemplate,
      })
      .returning({ id: tables.hands.idHand });
    const [card] = await copyCards(idDeck);
    for (const slot of inSlots) {
      await db
        .insert(tables.cards)
        .values({ idDeckCard: card.id, idStory: pair!.mine, idHand: hand.id, slot });
    }
    return hand.id;
  }

  const handRow = async (idHand: number) => {
    const [hand] = await db
      .select({ slots: tables.hands.slots, idHandTemplate: tables.hands.idHandTemplate })
      .from(tables.hands)
      .where(eq(tables.hands.idHand, idHand));
    const held = await db
      .select({ slot: tables.cards.slot })
      .from(tables.cards)
      .where(eq(tables.cards.idHand, idHand));
    return { ...hand, cards: held.map((card) => card.slot) };
  };

  it("Apply takes a template change into the copy and its hands follow", async () => {
    const design = await makeDesign();
    const gear = await addDesignTemplate(design, {
      name: "Gear",
      idHandType: -4,
      slots: ["Head", "Hand"],
    });
    const idDeck = await copyInto(design);
    const copied = await copyTemplate(idDeck, gear);
    const idHand = await followingHand(idDeck, copied.idHandTemplate, ["Head", "Hand"], ["Hand"]);
    await editDesign(design, (tx) =>
      tx
        .update(tables.handTemplates)
        .set({ slots: ["Head"] })
        .where(eq(tables.handTemplates.idHandTemplate, gear)),
    );

    const update = await actions.sa_getDeckUpdate(idDeck);
    expect(update?.items).toEqual([
      expect.objectContaining({
        key: `hand:${gear}`,
        group: "handTemplate",
        change: "changed",
        ticked: true,
      }),
    ]);
    const applied = await actions.sa_updateDeckFromDesign(
      idDeck,
      update!.designVersion,
      update!.deckVersion,
      [`hand:${gear}`],
    );
    expect(applied.ok).toBe(true);

    expect((await copyTemplate(idDeck, gear)).slots).toEqual(["Head"]);
    expect(await handRow(idHand)).toEqual({
      slots: ["Head"],
      idHandTemplate: copied.idHandTemplate,
      cards: [null],
    });
    const { rows } = await db.execute<{ same: boolean }>(sql`
      select c.source_snapshot::text = hand_template_snapshot(t)::text as same
      from hand_templates c join hand_templates t on t.id_hand_template = c.id_hand_template_source
      where c.id_hand_template = ${copied.idHandTemplate}`);
    expect(rows[0].same).toBe(true);
  });

  it("Apply of a removal lets the hands go", async () => {
    const design = await makeDesign();
    const pouch = await addDesignTemplate(design, { name: "Pouch" });
    const idDeck = await copyInto(design);
    const copied = await copyTemplate(idDeck, pouch);
    const idHand = await followingHand(idDeck, copied.idHandTemplate, [], []);
    await editDesign(design, (tx) =>
      tx.delete(tables.handTemplates).where(eq(tables.handTemplates.idHandTemplate, pouch)),
    );

    const update = await actions.sa_getDeckUpdate(idDeck);
    expect(update?.items).toEqual([
      expect.objectContaining({ key: `hand:${pouch}`, change: "removed", following: 1 }),
    ]);
    expect(
      (
        await actions.sa_updateDeckFromDesign(idDeck, update!.designVersion, update!.deckVersion, [
          `hand:${pouch}`,
        ])
      ).ok,
    ).toBe(true);
    expect(await copyTemplate(idDeck, pouch)).toBeUndefined();
    expect((await handRow(idHand)).idHandTemplate).toBeNull();
  });

  it("Apply refuses a template name clash", async () => {
    const design = await makeDesign();
    const idDeck = await copyInto(design);
    await db.insert(tables.handTemplates).values({ idDeck, name: "Spells" });
    const spells = await addDesignTemplate(design, { name: "Spells" });

    const update = await actions.sa_getDeckUpdate(idDeck);
    const before = await deckRow(idDeck);
    expect(
      await actions.sa_updateDeckFromDesign(idDeck, update!.designVersion, update!.deckVersion, [
        `hand:${spells}`,
      ]),
    ).toEqual({ ok: false, error: 'This deck already has a hand template called "Spells".' });
    expect(await deckRow(idDeck)).toEqual(before);
    expect(await copyTemplate(idDeck, spells)).toBeUndefined();
  });

  it("a removed template the storyteller keeps becomes the story's own", async () => {
    const design = await makeDesign();
    const pouch = await addDesignTemplate(design, { name: "Pouch" });
    const idDeck = await copyInto(design);
    const copied = await copyTemplate(idDeck, pouch);
    await editDesign(design, (tx) =>
      tx.delete(tables.handTemplates).where(eq(tables.handTemplates.idHandTemplate, pouch)),
    );

    const update = await actions.sa_getDeckUpdate(idDeck);
    expect(
      (
        await actions.sa_updateDeckFromDesign(
          idDeck,
          update!.designVersion,
          update!.deckVersion,
          [],
        )
      ).ok,
    ).toBe(true);
    const [kept] = await db
      .select()
      .from(tables.handTemplates)
      .where(eq(tables.handTemplates.idHandTemplate, copied.idHandTemplate));
    expect(kept).toMatchObject({ name: "Pouch", idHandTemplateSource: null, sourceSnapshot: null });
    expect((await actions.sa_getDeckUpdate(idDeck))?.items).toEqual([]);
  });
});
