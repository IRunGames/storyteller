// Integration test against the real database, skipped when DATABASE_URL is
// unset. An administrator and two storytellers are made under @example.test,
// with a story per storyteller and a fixture system for the designs' sets;
// the designs the tests make are tracked and removed in `after`, and the
// stories take their decks with them. Cards dealt in a story are inserted
// straight into the cards table, as a deal would leave them.
import { after, before, it } from "node:test";
import { expect } from "expect";
import { and, eq, inArray, sql } from "drizzle-orm";
import { needLabel } from "@/lib/card-rolls";
import { SCENE_LOCKED_STATUS } from "@/lib/status";
import type { StatBlockDefinition, StatDefinition } from "@/lib/stat-blocks";
import type { DeckOrder, DeckOwner } from "@/lib/deck-schemas";
import { describeWithDb, type Db, type DbSuite, type Tables } from "@/test/db-suite";

const ADMIN_EMAIL = "decks-admin@example.test";
const TELLER_EMAIL = "decks-teller@example.test";
const OTHER_TELLER_EMAIL = "decks-other-teller@example.test";
const SYSTEM_NAME = "Fixture Deck System";
const OTHER_SYSTEM_NAME = "Fixture Other Deck System";
const STORY_TITLE = "Fixture Deck Story";
const OTHER_STORY_TITLE = "Fixture Other Deck Story";
const DECK_PREFIX = "Fixture Deck ";

const DESIGN = { design: true } as const;

let db: Db;
let tables: Tables;
let suite: DbSuite;
let actions: typeof import("./actions");

let admin = "";
let teller = "";
let otherTeller = "";
let idSystem = 0;
let idOtherSystem = 0;
let idStory = 0;
let idOtherStory = 0;
const designs: number[] = [];

const order: DeckOrder = {
  groupBy: [],
  sortColumn: "title",
  sortDescending: false,
};

const stat = (name: string, overrides: Partial<StatDefinition> = {}): StatDefinition => ({
  name,
  label: "",
  description: "",
  type: "display",
  rack: [],
  computedAs: "",
  visible: true,
  format: "",
  sticky: false,
  static: false,
  roll: "",
  global: false,
  upDown: false,
  leftRight: false,
  initialRoll: "",
  initialFrom: "",
  ...overrides,
});

const group = (
  name: string,
  keyedBy: string,
  stats: StatDefinition[],
): StatBlockDefinition["groups"][number] => ({
  name,
  label: "",
  keyedBy,
  rollAll: false,
  canHaveMultiples: false,
  stats,
});

/** The fixture system's template: a plain stat block and a repeating one. */
const TEMPLATE: StatBlockDefinition = {
  groups: [
    {
      ...group("stats", "", [
        stat("str", { format: "number", label: "Strength", roll: "1d20" }),
        stat("ac", { format: "number", label: "AC" }),
        stat("hd", { type: "dice" }),
      ]),
      label: "Ability scores",
    },
    group("attack", "weapon", [stat("weapon"), stat("damage", { type: "dice" })]),
  ],
};

const deckFields = (
  name: string,
  extra: Partial<
    typeof order & {
      kind: "STANDARD" | "SUPPLY";
      statBlockNeeds: { idSystem: number; group: string }[];
    }
  > = {},
) => ({
  name: `${DECK_PREFIX}${name}`,
  description: "",
  kind: "STANDARD" as "STANDARD" | "SUPPLY",
  spentReturnsDirectly: false,
  statBlockNeeds: [] as { idSystem: number; group: string }[],
  ...order,
  ...extra,
});

const cardFields = (title: string, extra: Record<string, unknown> = {}) => ({
  title,
  description: "",
  kind: "STATIC" as const,
  idCardType: null,
  isSelectable: false,
  tags: [] as string[],
  copies: null,
  counterMax: null,
  faceImageUrl: null,
  properties: {},
  rolls: [] as { label: string; dice: string; stat: string }[],
  ...extra,
});

/** A deck of `owner` made through sa_saveDeck by whoever the caller is. */
async function makeDeck(
  owner: DeckOwner,
  name: string,
  extra: Parameters<typeof deckFields>[1] = {},
) {
  const saved = await actions.sa_saveDeck({ owner, ...deckFields(name, extra) });
  if (!saved.ok) throw new Error(`could not make deck: ${JSON.stringify(saved.errors)}`);
  if ("design" in owner) designs.push(saved.deck.idDeck);
  return saved.deck;
}

/** A design, made by the administrator; the caller is put back after. */
async function design(name: string, extra: Parameters<typeof deckFields>[1] = {}) {
  const caller = suite.caller;
  suite.caller = admin;
  try {
    return await makeDeck(DESIGN, name, extra);
  } finally {
    suite.caller = caller;
  }
}

/** A deck of the teller's story. */
const storyDeck = (name: string, extra: Parameters<typeof deckFields>[1] = {}) =>
  makeDeck({ idStory }, name, extra);

async function card(
  owner: DeckOwner,
  idDeck: number,
  title: string,
  extra: Record<string, unknown> = {},
) {
  const saved = await actions.sa_saveCard(owner, {
    idDeck,
    ...cardFields(title, extra),
  });
  if (!saved.ok) throw new Error(`could not make card: ${JSON.stringify(saved.errors)}`);
  return saved.card;
}

const readDeckCardsOf = async (owner: DeckOwner, idDeck: number) =>
  (await actions.sa_getDeck(owner, idDeck))?.cards ?? [];

const deal = (idDeckCard: number) =>
  db
    .insert(tables.cards)
    .values({ idDeckCard, idStory })
    .returning({ idCard: tables.cards.idCard });

/** The deck as its owner's editor reads it. */
const read = async (owner: DeckOwner, idDeck: number) =>
  (await actions.sa_getDeck(owner, idDeck))?.deck;

describeWithDb("deck actions", {}, (harness) => {
  suite = harness;

  before(async () => {
    ({ db, tables } = suite);
    actions = await import("./actions");
    admin = await suite.makeUser(ADMIN_EMAIL);
    teller = await suite.makeUser(TELLER_EMAIL);
    otherTeller = await suite.makeUser(OTHER_TELLER_EMAIL);
    await db.update(tables.user).set({ idUserType: -100 }).where(eq(tables.user.id, admin));
    await db
      .update(tables.user)
      .set({ idUserType: -25 })
      .where(inArray(tables.user.id, [teller, otherTeller]));
    for (const name of [SYSTEM_NAME, OTHER_SYSTEM_NAME, "Fixture Deck Throwaway System"]) {
      await db.delete(tables.systems).where(eq(tables.systems.systemName, name));
    }
    const [system] = await db
      .insert(tables.systems)
      .values({ systemName: SYSTEM_NAME, statBlockDefinition: TEMPLATE })
      .returning({ idSystem: tables.systems.idSystem });
    idSystem = system.idSystem;
    const [other] = await db
      .insert(tables.systems)
      .values({ systemName: OTHER_SYSTEM_NAME })
      .returning({ idSystem: tables.systems.idSystem });
    idOtherSystem = other.idSystem;
    const [story] = await db
      .insert(tables.stories)
      .values({ title: STORY_TITLE, idSystem, idCreatedByUser: teller })
      .returning({ idStory: tables.stories.idStory });
    idStory = story.idStory;
    const [otherStory] = await db
      .insert(tables.stories)
      .values({
        title: OTHER_STORY_TITLE,
        idSystem,
        idCreatedByUser: otherTeller,
      })
      .returning({ idStory: tables.stories.idStory });
    idOtherStory = otherStory.idStory;
    suite.caller = teller;
  });

  after(async () => {
    // Deleting a story takes its decks, their cards and card types, and the
    // cards dealt of them; deleting a system takes its set.
    await db.delete(tables.stories).where(inArray(tables.stories.idStory, [idStory, idOtherStory]));
    await db
      .delete(tables.systems)
      .where(inArray(tables.systems.idSystem, [idSystem, idOtherSystem]));
    if (designs.length) {
      await db.delete(tables.deckDesigns).where(inArray(tables.deckDesigns.idDeckDesign, designs));
    }
  });

  it("an administrator makes, lists and edits a design", async () => {
    suite.caller = admin;
    const made = await makeDeck(DESIGN, "Design A");
    expect(made).toMatchObject({
      owner: DESIGN,
      canEdit: true,
      cardCount: 0,
      kind: "STANDARD",
      version: 1,
      source: null,
    });
    expect(made.editedAt).toBeInstanceOf(Date);
    expect((await actions.sa_listDecks(DESIGN)).map((one) => one.idDeck)).toContain(made.idDeck);

    const renamed = await actions.sa_saveDeck({
      owner: DESIGN,
      idDeck: made.idDeck,
      ...deckFields("Design A renamed"),
    });
    expect(renamed).toMatchObject({
      ok: true,
      deck: { name: `${DECK_PREFIX}Design A renamed`, version: 2 },
    });
    const typed = await card(DESIGN, made.idDeck, "Fireball");
    const got = await actions.sa_getDeck(DESIGN, made.idDeck);
    expect(got?.cards.map((one) => one.id)).toEqual([typed.id]);
    expect(got?.cards[0]).toMatchObject({ idDeck: made.idDeck, title: "Fireball" });
  });

  it("a deck keeps the stat blocks it needs, labelled, and changing them is one save", async () => {
    const label = needLabel(SYSTEM_NAME, "stats");
    const needs = [{ idSystem, group: "stats" }];

    const made = await design("Needs design", { statBlockNeeds: needs });
    expect(made.statBlockNeeds).toEqual([{ ...needs[0], label }]);
    suite.caller = admin;
    const kept = await actions.sa_saveDeck({
      owner: DESIGN,
      idDeck: made.idDeck,
      ...deckFields("Needs design", { statBlockNeeds: [] }),
    });
    suite.caller = teller;
    expect(kept).toMatchObject({
      ok: true,
      deck: { statBlockNeeds: [], version: made.version + 1 },
    });

    const mine = await storyDeck("Needs story", { statBlockNeeds: needs });
    expect(mine.statBlockNeeds).toEqual([{ ...needs[0], label }]);
    expect((await read({ idStory }, mine.idDeck))?.statBlockNeeds).toEqual([
      { ...needs[0], label },
    ]);
    const changed = await actions.sa_saveDeck({
      owner: { idStory },
      idDeck: mine.idDeck,
      ...deckFields("Needs story", {
        statBlockNeeds: [...needs, { idSystem, group: "attack" }],
      }),
    });
    expect(changed).toMatchObject({ ok: true, deck: { version: mine.version + 1 } });

    // A need whose system is gone reads as a deleted system.
    const [gone] = await db
      .insert(tables.systems)
      .values({ systemName: "Fixture Deck Throwaway System" })
      .returning({ idSystem: tables.systems.idSystem });
    const orphan = await storyDeck("Needs orphan", {
      statBlockNeeds: [{ idSystem: gone.idSystem, group: "stats" }],
    });
    await db.delete(tables.systems).where(eq(tables.systems.idSystem, gone.idSystem));
    expect((await read({ idStory }, orphan.idDeck))?.statBlockNeeds).toEqual([
      { idSystem: gone.idSystem, group: "stats", label: "A deleted system · stats" },
    ]);
  });

  it("a deck refuses a stat block it already needs", async () => {
    const result = await actions.sa_saveDeck({
      owner: { idStory },
      ...deckFields("Needs twice", {
        statBlockNeeds: [
          { idSystem, group: "stats" },
          { idSystem: idOtherSystem, group: "stats" },
        ],
      }),
    });
    expect(result).toEqual({
      ok: false,
      errors: {
        "statBlockNeeds.1.group": "This deck already needs a stat block named stats.",
      },
    });
  });

  it("lists the stat blocks a design may need for administrators, and a story's for its storyteller", async () => {
    suite.caller = admin;
    const designs = await actions.sa_listStatBlockChoices(DESIGN);
    suite.caller = teller;
    expect(designs?.find((one) => one.idSystem === idSystem)).toEqual({
      idSystem,
      systemLabel: SYSTEM_NAME,
      groups: [
        { name: "stats", label: "Ability scores" },
        { name: "attack", label: "attack" },
      ],
    });
    expect(await actions.sa_listStatBlockChoices({ idStory })).toEqual([
      {
        idSystem,
        systemLabel: SYSTEM_NAME,
        groups: [
          { name: "stats", label: "Ability scores" },
          { name: "attack", label: "attack" },
        ],
      },
    ]);
    // Not the designs for a storyteller, nor another's story.
    expect(await actions.sa_listStatBlockChoices(DESIGN)).toBeNull();
    suite.caller = otherTeller;
    expect(await actions.sa_listStatBlockChoices({ idStory })).toBeNull();
    suite.caller = teller;
    expect(await actions.sa_listStatBlockChoices({ idStory: -1 })).toBeNull();
  });

  it("a story whose template has no stat blocks lists none, and the design list leaves out a system with no stats", async () => {
    const [bare] = await db
      .insert(tables.stories)
      .values({
        title: "Fixture Deck Bare Story",
        idSystem: idOtherSystem,
        idCreatedByUser: teller,
      })
      .returning({ idStory: tables.stories.idStory });
    try {
      expect(await actions.sa_listStatBlockChoices({ idStory: bare.idStory })).toEqual([]);
      suite.caller = admin;
      const designs = await actions.sa_listStatBlockChoices(DESIGN);
      suite.caller = teller;
      expect(designs?.some((one) => one.idSystem === idSystem)).toBe(true);
      expect(designs?.some((one) => one.idSystem === idOtherSystem)).toBe(false);
    } finally {
      suite.caller = teller;
      await db.delete(tables.stories).where(eq(tables.stories.idStory, bare.idStory));
    }
  });

  it("a copy carries its design's needs", async () => {
    const needs = [{ idSystem, group: "attack" }];
    const source = await design("Needs copied", { statBlockNeeds: needs });
    const copied = await actions.sa_addDeck(idStory, source.idDeck);
    if (!copied.ok) throw new Error(JSON.stringify(copied));
    expect((await read({ idStory }, copied.idDeck))?.statBlockNeeds).toEqual([
      { ...needs[0], label: needLabel(SYSTEM_NAME, "attack") },
    ]);
  });

  it("a storyteller neither makes, reads nor changes a design", async () => {
    const made = await design("Design B");
    suite.caller = admin;
    const designCard = await card(DESIGN, made.idDeck, "Kept");
    const before = await read(DESIGN, made.idDeck);

    suite.caller = teller;
    expect(await actions.sa_listDecks(DESIGN)).toEqual([]);
    expect(await actions.sa_getDeck(DESIGN, made.idDeck)).toBeNull();
    expect(await actions.sa_saveDeck({ owner: DESIGN, ...deckFields("Mine now") })).toMatchObject({
      ok: false,
      errors: { root: expect.any(String) },
    });
    expect(
      await actions.sa_saveDeck({
        owner: DESIGN,
        idDeck: made.idDeck,
        ...deckFields("Hijacked"),
      }),
    ).toMatchObject({ ok: false, errors: { root: expect.any(String) } });
    expect(
      (
        await actions.sa_saveCard(DESIGN, {
          idDeck: made.idDeck,
          ...cardFields("Planted"),
        })
      ).ok,
    ).toBe(false);
    expect(await actions.sa_deleteCard(DESIGN, designCard.id)).toMatchObject({
      ok: false,
    });
    expect(await actions.sa_moveCard(DESIGN, designCard.id, 1)).toMatchObject({
      ok: false,
    });
    expect(await actions.sa_searchCards(DESIGN, made.idDeck, "")).toBeNull();
    expect(await actions.sa_deleteDeck(DESIGN, made.idDeck)).toMatchObject({
      ok: false,
    });

    const [row] = await db
      .select()
      .from(tables.deckDesigns)
      .where(eq(tables.deckDesigns.idDeckDesign, made.idDeck));
    expect(row).toMatchObject({
      name: `${DECK_PREFIX}Design B`,
      version: before?.version,
    });
    const cards = await db
      .select({ title: tables.cardDesigns.title })
      .from(tables.cardDesigns)
      .where(eq(tables.cardDesigns.idDeckDesign, made.idDeck));
    expect(cards).toEqual([{ title: "Kept" }]);
  });

  it("a story's decks are its storyteller's to make, read and change, and no one else's", async () => {
    suite.caller = teller;
    const mine = await storyDeck("Story A");
    expect(mine).toMatchObject({
      owner: { idStory },
      canEdit: true,
      version: 1,
      source: null,
    });
    expect((await actions.sa_listDecks({ idStory })).map((one) => one.idDeck)).toContain(
      mine.idDeck,
    );
    const renamed = await actions.sa_saveDeck({
      owner: { idStory },
      idDeck: mine.idDeck,
      ...deckFields("Story A renamed"),
    });
    expect(renamed.ok && renamed.deck.name).toBe(`${DECK_PREFIX}Story A renamed`);
    expect(
      await actions.sa_saveDeck({
        owner: { idStory },
        ...deckFields("x"),
        name: "  ",
      }),
    ).toMatchObject({ ok: false, errors: { name: expect.any(String) } });
    const kept = await card({ idStory }, mine.idDeck, "Kept");

    // Another storyteller, and an administrator who does not tell the story.
    for (const stranger of [otherTeller, admin]) {
      suite.caller = stranger;
      expect(await actions.sa_listDecks({ idStory })).toEqual([]);
      expect(await actions.sa_getDeck({ idStory }, mine.idDeck)).toBeNull();
      expect(
        await actions.sa_saveDeck({ owner: { idStory }, ...deckFields("Intruder") }),
      ).toMatchObject({ ok: false });
      expect(
        await actions.sa_saveDeck({
          owner: { idStory },
          idDeck: mine.idDeck,
          ...deckFields("Hijacked"),
        }),
      ).toMatchObject({ ok: false });
      expect(
        (await actions.sa_saveCard({ idStory }, { idDeck: mine.idDeck, ...cardFields("Planted") }))
          .ok,
      ).toBe(false);
      expect(await actions.sa_deleteCard({ idStory }, kept.id)).toMatchObject({
        ok: false,
      });
      expect(await actions.sa_deleteDeck({ idStory }, mine.idDeck)).toMatchObject({
        ok: false,
      });
      expect(await actions.sa_searchCards({ idStory }, mine.idDeck, "")).toBeNull();
    }

    // Nor through a story of one's own: the deck is not that story's.
    suite.caller = otherTeller;
    expect(await actions.sa_getDeck({ idStory: idOtherStory }, mine.idDeck)).toBeNull();
    expect(
      await actions.sa_saveDeck({
        owner: { idStory: idOtherStory },
        idDeck: mine.idDeck,
        ...deckFields("Hijacked"),
      }),
    ).toMatchObject({ ok: false });
    expect(await actions.sa_deleteDeck({ idStory: idOtherStory }, mine.idDeck)).toMatchObject({
      ok: false,
    });

    suite.caller = teller;
    const [row] = await db
      .select({ name: tables.decks.name })
      .from(tables.decks)
      .where(eq(tables.decks.idDeck, mine.idDeck));
    expect(row.name).toBe(`${DECK_PREFIX}Story A renamed`);
    const planted = await db
      .select({ title: tables.deckCards.title })
      .from(tables.deckCards)
      .where(eq(tables.deckCards.idDeck, mine.idDeck));
    expect(planted).toEqual([{ title: "Kept" }]);
  });

  it("Add a deck makes a blank deck, or a copy of a design that says where it came from", async () => {
    const spells = await design("Spells", { kind: "SUPPLY" });
    suite.caller = admin;
    const [type] = await db
      .insert(tables.sCardTypes)
      .values({ idDeckDesign: spells.idDeck, typeTitle: "Cleric" })
      .returning({ id: tables.sCardTypes.idCardType });
    await card(DESIGN, spells.idDeck, "Bless", { idCardType: type.id, copies: 2 });
    await card(DESIGN, spells.idDeck, "Light");
    const designed = await read(DESIGN, spells.idDeck);
    if (!designed) throw new Error("setup");

    suite.caller = teller;
    const blank = await actions.sa_addDeck(idStory, null);
    if (!blank.ok) throw new Error(blank.error);
    expect(await read({ idStory }, blank.idDeck)).toMatchObject({
      name: "New deck",
      kind: "STANDARD",
      order: {
        groupBy: [],
        sortColumn: "title",
        sortDescending: false,
      },
      version: 1,
      source: null,
      cardCount: 0,
    });

    const copied = await actions.sa_addDeck(idStory, spells.idDeck);
    if (!copied.ok) throw new Error(copied.error);
    const copy = await actions.sa_getDeck({ idStory }, copied.idDeck);
    expect(copy?.deck).toMatchObject({
      owner: { idStory },
      name: designed.name,
      kind: "SUPPLY",
      version: 1,
      cardCount: 2,
      source: {
        idDeckDesign: spells.idDeck,
        name: designed.name,
        copiedVersion: designed.version,
        currentVersion: designed.version,
      },
    });
    expect(copy?.cards.map((one) => [one.title, one.cardTypeTitle])).toEqual([
      ["Bless", "Cleric"],
      ["Light", null],
    ]);
    // The copy's card type is its own, not the design's.
    expect(copy?.cardTypes).toEqual([
      expect.objectContaining({ typeTitle: "Cleric", cardCount: 1 }),
    ]);
    expect(copy?.cardTypes[0].idCardType).not.toBe(type.id);

    // A story may hold several copies of one design.
    const again = await actions.sa_addDeck(idStory, spells.idDeck);
    expect(again).toMatchObject({ ok: true });
    expect(again.ok && again.idDeck).not.toBe(copied.idDeck);

    expect(await actions.sa_addDeck(idStory, 2 ** 31 - 1)).toEqual({
      ok: false,
      error: "That deck design no longer exists.",
    });
    expect(await actions.sa_addDeck(2 ** 40, null)).toMatchObject({ ok: false });

    suite.caller = otherTeller;
    const before = (await db.select().from(tables.decks).where(eq(tables.decks.idStory, idStory)))
      .length;
    expect(await actions.sa_addDeck(idStory, null)).toMatchObject({ ok: false });
    expect(await actions.sa_addDeck(idStory, spells.idDeck)).toMatchObject({
      ok: false,
    });
    expect(
      (await db.select().from(tables.decks).where(eq(tables.decks.idStory, idStory))).length,
    ).toBe(before);
  });

  it("a deck's version counts its saves, one for each however many rows it touches", async () => {
    suite.caller = teller;
    const deck = await storyDeck("Versioned", { kind: "SUPPLY" });
    expect(deck.version).toBe(1);
    const renamed = await actions.sa_saveDeck({
      owner: { idStory },
      idDeck: deck.idDeck,
      ...deckFields("Versioned renamed", { kind: "SUPPLY" }),
    });
    expect(renamed.ok && renamed.deck.version).toBe(2);
    if (!renamed.ok) return;
    expect(renamed.deck.editedAt.getTime()).toBeGreaterThan(deck.editedAt.getTime());

    const potion = await card({ idStory }, deck.idDeck, "Potion", { copies: 3 });
    await card({ idStory }, deck.idDeck, "Elixir", { copies: 2 });
    expect((await read({ idStory }, deck.idDeck))?.version).toBe(4);

    await actions.sa_saveCard(
      { idStory },
      { idDeck: deck.idDeck, id: potion.id, ...cardFields("Potion", { copies: 4 }) },
    );
    expect((await read({ idStory }, deck.idDeck))?.version).toBe(5);

    // Turning it Standard clears both cards' copies in the same save.
    const standard = await actions.sa_saveDeck({
      owner: { idStory },
      idDeck: deck.idDeck,
      ...deckFields("Versioned renamed", { kind: "STANDARD" }),
    });
    expect(standard.ok && standard.deck.version).toBe(6);
    expect(
      (await actions.sa_getDeck({ idStory }, deck.idDeck))?.cards.map((one) => one.copies),
    ).toEqual([null, null]);

    expect(await actions.sa_deleteCard({ idStory }, potion.id)).toEqual({ ok: true });
    expect((await read({ idStory }, deck.idDeck))?.version).toBe(7);

    // A design counts the same way.
    const made = await design("Versioned design");
    suite.caller = admin;
    await card(DESIGN, made.idDeck, "One");
    const again = await actions.sa_saveDeck({
      owner: DESIGN,
      idDeck: made.idDeck,
      ...deckFields("Versioned design 2"),
    });
    expect(again.ok && again.deck.version).toBe(3);
  });

  it("a copy says when its design has moved on, and when the design is gone", async () => {
    const made = await design("Moving on");
    suite.caller = teller;
    const copied = await actions.sa_addDeck(idStory, made.idDeck);
    if (!copied.ok) throw new Error(copied.error);

    suite.caller = admin;
    await actions.sa_saveDeck({
      owner: DESIGN,
      idDeck: made.idDeck,
      ...deckFields("Moved on"),
    });
    await card(DESIGN, made.idDeck, "New in the design");

    suite.caller = teller;
    const listed = (await actions.sa_listDecks({ idStory })).find(
      (one) => one.idDeck === copied.idDeck,
    );
    expect(listed).toMatchObject({
      name: `${DECK_PREFIX}Moving on`,
      version: 1,
      cardCount: 0,
      source: {
        idDeckDesign: made.idDeck,
        name: `${DECK_PREFIX}Moved on`,
        copiedVersion: 1,
        currentVersion: 3,
      },
    });

    suite.caller = admin;
    expect(await actions.sa_deleteDeck(DESIGN, made.idDeck)).toEqual({ ok: true });
    suite.caller = teller;
    // Deleting the design is not an edit of the copy.
    expect(await read({ idStory }, copied.idDeck)).toMatchObject({
      version: 1,
      editedAt: listed?.editedAt,
      source: {
        idDeckDesign: null,
        name: null,
        copiedVersion: 1,
        currentVersion: null,
      },
    });
  });

  it("lists every design for anyone signed in, with the systems whose sets hold it", async () => {
    const made = await design("Listed");
    suite.caller = admin;
    await card(DESIGN, made.idDeck, "One");
    await card(DESIGN, made.idDeck, "Two");
    await db.insert(tables.systemDeckDesigns).values([
      { idSystem, idDeckDesign: made.idDeck },
      { idSystem: idOtherSystem, idDeckDesign: made.idDeck },
    ]);

    suite.caller = teller;
    const listed = (await actions.sa_listDesigns()).find((one) => one.idDeckDesign === made.idDeck);
    expect(listed).toEqual({
      idDeckDesign: made.idDeck,
      name: `${DECK_PREFIX}Listed`,
      version: 3,
      cardCount: 2,
      systemIds: [idSystem, idOtherSystem].sort((a, b) => a - b),
    });
  });

  it("the card filter finds cards by title, text or tag, case ignored, for those who may edit the deck", async () => {
    suite.caller = teller;
    const deck = await storyDeck("Searched");
    const mine = { idStory };
    const cure = await card(mine, deck.idDeck, "Cure Light Wounds", {
      description: "Heals 2-7 damage.",
      tags: ["level 1", "reversible"],
    });
    const light = await card(mine, deck.idDeck, "Light", {
      description: "A ball of light.",
      tags: ["level 1"],
    });
    const bless = await card(mine, deck.idDeck, "Bless", {
      description: "Raises morale by 50%.",
      tags: ["level 2"],
    });
    const search = async (needle: string) =>
      (await actions.sa_searchCards(mine, deck.idDeck, needle))?.sort((a, b) => a - b);
    const ids = (...cards: { id: number }[]) => cards.map((one) => one.id).sort((a, b) => a - b);

    expect(await search("cURE")).toEqual(ids(cure));
    expect(await search("ball of")).toEqual(ids(light));
    expect(await search("reversible")).toEqual(ids(cure));
    expect(await search("level 1")).toEqual(ids(cure, light));
    // A % or _ is a letter to look for, not a wildcard.
    expect(await search("50%")).toEqual(ids(bless));
    expect(await search("%")).toEqual(ids(bless));
    expect(await search("  ")).toEqual(ids(cure, light, bless));
    expect(await actions.sa_searchCards(mine, deck.idDeck, "x".repeat(201))).toBeNull();

    const made = await design("Searched design");
    suite.caller = admin;
    const shared = await card(DESIGN, made.idDeck, "Shared light");
    expect(await actions.sa_searchCards(DESIGN, made.idDeck, "light")).toEqual([shared.id]);

    suite.caller = otherTeller;
    expect(await actions.sa_searchCards(mine, deck.idDeck, "light")).toBeNull();
    expect(
      await actions.sa_searchCards({ idStory: idOtherStory }, deck.idDeck, "light"),
    ).toBeNull();
  });

  it("cards come back in the deck's card order", async () => {
    suite.caller = teller;
    const deck = await storyDeck("Ordered", { groupBy: ["property:school"] });
    await card({ idStory }, deck.idDeck, "Zap", { properties: { school: "magic" } });
    await card({ idStory }, deck.idDeck, "Apple");
    await card({ idStory }, deck.idDeck, "Bolt", { properties: { school: "magic" } });
    const got = await actions.sa_getDeck({ idStory }, deck.idDeck);
    expect(got?.cards.map((c) => c.title)).toEqual(["Bolt", "Zap", "Apple"]);
    expect(got?.deck.cardCount).toBe(3);
  });

  it("kind is fixed while cards are out", async () => {
    suite.caller = teller;
    const deck = await storyDeck("Kind");
    const only = await card({ idStory }, deck.idDeck, "Only");
    const [dealt] = await deal(only.id);
    const before = await read({ idStory }, deck.idDeck);

    const refused = await actions.sa_saveDeck({
      owner: { idStory },
      idDeck: deck.idDeck,
      ...deckFields("Kind", { kind: "SUPPLY" }),
    });
    expect(refused).toEqual({
      ok: false,
      errors: {
        kind: "Return every card of this deck before changing its kind.",
      },
    });
    const [row] = await db.select().from(tables.decks).where(eq(tables.decks.idDeck, deck.idDeck));
    // Refused whole: nothing of the save was written, so it is no edit.
    expect(row).toMatchObject({ kind: "STANDARD", version: before?.version });

    await db.delete(tables.cards).where(eq(tables.cards.idCard, dealt.idCard));
    const changed = await actions.sa_saveDeck({
      owner: { idStory },
      idDeck: deck.idDeck,
      ...deckFields("Kind", { kind: "SUPPLY" }),
    });
    expect(changed.ok && changed.deck.kind).toBe("SUPPLY");
  });

  it("lowering copies below cards out lands on the copies field", async () => {
    suite.caller = teller;
    const deck = await storyDeck("Copies", { kind: "SUPPLY" });
    const potion = await card({ idStory }, deck.idDeck, "Potion", { copies: 5 });
    expect(potion.copies).toBe(5);
    for (let n = 0; n < 3; n++) await deal(potion.id);

    expect(await actions.sa_cardsOutOfCard({ idStory }, potion.id)).toBe(3);
    expect(await actions.sa_cardsOut({ idStory }, deck.idDeck)).toBe(3);

    const refused = await actions.sa_saveCard(
      { idStory },
      { idDeck: deck.idDeck, id: potion.id, ...cardFields("Potion", { copies: 2 }) },
    );
    expect(refused).toEqual({
      ok: false,
      errors: {
        copies: '3 copies of "Potion" are out; copies cannot go below that.',
      },
    });

    const allowed = await actions.sa_saveCard(
      { idStory },
      { idDeck: deck.idDeck, id: potion.id, ...cardFields("Potion", { copies: 3 }) },
    );
    expect(allowed.ok && allowed.card.copies).toBe(3);

    // A standard deck's card keeps no copies of its own.
    const standard = await storyDeck("Standard copies");
    expect((await card({ idStory }, standard.idDeck, "One", { copies: 4 })).copies).toBeNull();

    // A design is never dealt from.
    const made = await design("Never dealt", { kind: "SUPPLY" });
    suite.caller = admin;
    const designCard = await card(DESIGN, made.idDeck, "Design card", { copies: 4 });
    expect(await actions.sa_cardsOut(DESIGN, made.idDeck)).toBe(0);
    expect(await actions.sa_cardsOutOfCard(DESIGN, designCard.id)).toBe(0);

    suite.caller = otherTeller;
    expect(await actions.sa_cardsOut({ idStory }, deck.idDeck)).toBe(0);
    expect(await actions.sa_cardsOutOfCard({ idStory }, potion.id)).toBe(0);
  });

  it("a card's type is one of its own deck's", async () => {
    suite.caller = teller;
    const deck = await storyDeck("Typed");
    const other = await storyDeck("Typed elsewhere");
    const [own] = await db
      .insert(tables.sCardTypes)
      .values({ idDeck: deck.idDeck, typeTitle: "Own type" })
      .returning({ id: tables.sCardTypes.idCardType });
    const [foreign] = await db
      .insert(tables.sCardTypes)
      .values({ idDeck: other.idDeck, typeTitle: "Foreign type" })
      .returning({ id: tables.sCardTypes.idCardType });

    expect(
      await actions.sa_saveCard(
        { idStory },
        { idDeck: deck.idDeck, ...cardFields("Wrong", { idCardType: foreign.id }) },
      ),
    ).toEqual({
      ok: false,
      errors: { idCardType: "That card type belongs to another deck." },
    });
    expect(
      await actions.sa_saveCard(
        { idStory },
        { idDeck: deck.idDeck, ...cardFields("Missing", { idCardType: 2 ** 31 - 1 }) },
      ),
    ).toEqual({
      ok: false,
      errors: { idCardType: "That card type does not exist." },
    });

    const right = await card({ idStory }, deck.idDeck, "Right", {
      idCardType: own.id,
    });
    expect(right.cardTypeTitle).toBe("Own type");
    expect((await actions.sa_getDeck({ idStory }, deck.idDeck))?.cardTypes).toEqual([
      {
        idCardType: own.id,
        typeTitle: "Own type",
        details: "",
        tags: [],
        cardCount: 1,
      },
    ]);

    // A design's card takes none of a story deck's types either.
    const made = await design("Typed design");
    suite.caller = admin;
    expect(
      await actions.sa_saveCard(DESIGN, {
        idDeck: made.idDeck,
        ...cardFields("Wrong", { idCardType: own.id }),
      }),
    ).toEqual({
      ok: false,
      errors: { idCardType: "That card type belongs to another deck." },
    });
  });

  it("a deck counts its cards in all and by card type", async () => {
    const made = await design("Counted");
    suite.caller = admin;
    const [type] = await db
      .insert(tables.sCardTypes)
      .values({ idDeckDesign: made.idDeck, typeTitle: "Count type" })
      .returning({ id: tables.sCardTypes.idCardType });
    await card(DESIGN, made.idDeck, "One", { idCardType: type.id });
    await card(DESIGN, made.idDeck, "Two", { idCardType: type.id });
    await card(DESIGN, made.idDeck, "Plain");

    const listed = (await actions.sa_listDecks(DESIGN)).find((one) => one.idDeck === made.idDeck);
    expect(listed).toMatchObject({
      cardCount: 3,
      cardTypeCounts: [{ title: "Count type", count: 2 }],
    });
  });

  it("a card keeps its properties, and they are always a JSON object", async () => {
    suite.caller = teller;
    const deck = await storyDeck("Propertied");
    const saved = await card({ idStory }, deck.idDeck, "Detect Evil", {
      properties: { range: "120'", duration: "6 turns", reversible: false },
    });
    const got = await actions.sa_getDeck({ idStory }, deck.idDeck);
    expect(got?.cards.find((one) => one.id === saved.id)?.properties).toEqual({
      range: "120'",
      duration: "6 turns",
      reversible: false,
    });

    for (const properties of [[1, 2], "text", null]) {
      expect(
        (
          await actions.sa_saveCard(
            { idStory },
            {
              idDeck: deck.idDeck,
              ...cardFields("Bad"),
              // Not an object: what a caller other than the form might send.
              properties: properties as never,
            },
          )
        ).ok,
      ).toBe(false);
    }
    await expect(
      db
        .update(tables.deckCards)
        .set({ properties: sql`'[]'::jsonb` })
        .where(eq(tables.deckCards.idDeckCard, saved.id)),
    ).rejects.toThrow();
  });

  it("a card keeps its rolls, tidied, and changing them alone is one save", async () => {
    const needs = [{ idSystem, group: "stats" }];
    const rolls = [{ label: " Damage ", dice: "2D6", stat: "stats.str" }];
    const tidy = [{ label: "Damage", dice: "2d6", stat: "stats.str" }];

    const rollsDesign = await design("Rolls design", { statBlockNeeds: needs });
    suite.caller = admin;
    const strike = await card(DESIGN, rollsDesign.idDeck, "Strike", { rolls });
    expect(strike.rolls).toEqual(tidy);
    expect((await actions.sa_getDeck(DESIGN, rollsDesign.idDeck))?.cards[0].rolls).toEqual(tidy);
    suite.caller = teller;

    const mine = await storyDeck("Rolls story", { statBlockNeeds: needs });
    const saved = await card({ idStory }, mine.idDeck, "Strike");
    expect(saved.rolls).toEqual([]);
    const before = await read({ idStory }, mine.idDeck);
    const changed = await actions.sa_saveCard(
      { idStory },
      { idDeck: mine.idDeck, id: saved.id, ...cardFields("Strike", { rolls }) },
    );
    expect(changed).toMatchObject({ ok: true, card: { rolls: tidy } });
    expect((await read({ idStory }, mine.idDeck))?.version).toBe(before!.version + 1);
  });

  it("a roll's stat must be of a stat block the deck needs", async () => {
    const needs = [{ idSystem, group: "stats" }];
    const mine = await storyDeck("Rolls wrong block", { statBlockNeeds: needs });
    const refused = await actions.sa_saveCard(
      { idStory },
      {
        idDeck: mine.idDeck,
        ...cardFields("Strike", {
          rolls: [{ label: "Hit", dice: "1d6", stat: "attack.damage" }],
        }),
      },
    );
    expect(refused).toEqual({
      ok: false,
      errors: {
        "rolls.0.stat": "Pick a stat of a stat block this deck needs, or none.",
      },
    });
    expect(await readDeckCardsOf({ idStory }, mine.idDeck)).toEqual([]);
  });

  it("blank dice with a stat that has no die is refused, for a design and a story deck alike", async () => {
    const needs = [{ idSystem, group: "stats" }];
    const blank = (stat: string) => [{ label: "Hit", dice: "", stat }];
    const rollsDesign = await design("Rolls blank design", { statBlockNeeds: needs });
    const mine = await storyDeck("Rolls blank story", { statBlockNeeds: needs });
    for (const [owner, idDeck, caller] of [
      [DESIGN, rollsDesign.idDeck, admin],
      [{ idStory }, mine.idDeck, teller],
    ] as const) {
      suite.caller = caller;
      expect(
        await actions.sa_saveCard(owner, {
          idDeck,
          ...cardFields("Blank AC", { rolls: blank("stats.ac") }),
        }),
      ).toEqual({
        ok: false,
        errors: {
          "rolls.0.dice": "AC has no die of its own, so give the roll dice.",
        },
      });
      for (const stat of ["stats.str", "stats.hd"]) {
        expect(
          await actions.sa_saveCard(owner, {
            idDeck,
            ...cardFields(`Blank ${stat}`, { rolls: blank(stat) }),
          }),
        ).toMatchObject({ ok: true });
      }
    }
    suite.caller = teller;
  });

  it("a roll with neither dice nor stat is refused on its dice", async () => {
    const mine = await storyDeck("Rolls empty");
    expect(
      await actions.sa_saveCard(
        { idStory },
        {
          idDeck: mine.idDeck,
          ...cardFields("Empty", {
            rolls: [{ label: "Nothing", dice: "", stat: "" }],
          }),
        },
      ),
    ).toEqual({
      ok: false,
      errors: { "rolls.0.dice": "Give the roll dice, a stat, or both." },
    });
  });

  it("lists each need's stats for the deck's editor", async () => {
    const needs = [
      { idSystem, group: "stats" },
      { idSystem, group: "attack" },
    ];
    const refs = (listed: Awaited<ReturnType<typeof actions.sa_listRollStats>>) =>
      listed?.map((need) => need.stats?.map((one) => one.ref) ?? null);

    const rollsDesign = await design("Rolls listed design", { statBlockNeeds: needs });
    suite.caller = admin;
    const listed = await actions.sa_listRollStats(DESIGN, rollsDesign.idDeck);
    expect(listed?.map((need) => need.label)).toEqual([
      needLabel(SYSTEM_NAME, "stats"),
      needLabel(SYSTEM_NAME, "attack"),
    ]);
    expect(refs(listed)).toEqual([["stats.str", "stats.ac", "stats.hd"], ["attack.damage"]]);
    suite.caller = teller;

    const mine = await storyDeck("Rolls listed story", { statBlockNeeds: needs });
    const own: StatBlockDefinition = {
      groups: [group("stats", "", [stat("hd", { type: "dice" })])],
    };
    await db
      .update(tables.stories)
      .set({ statBlockDefinition: own })
      .where(eq(tables.stories.idStory, idStory));
    try {
      expect(refs(await actions.sa_listRollStats({ idStory }, mine.idDeck))).toEqual([
        ["stats.hd"],
        null,
      ]);
    } finally {
      await db
        .update(tables.stories)
        .set({ statBlockDefinition: null })
        .where(eq(tables.stories.idStory, idStory));
    }

    suite.caller = otherTeller;
    expect(await actions.sa_listRollStats({ idStory }, mine.idDeck)).toBeNull();
    expect(await actions.sa_listRollStats(DESIGN, rollsDesign.idDeck)).toBeNull();
    suite.caller = teller;
  });

  it("lists no stats for a story deck whose story has no template at all", async () => {
    const [bare] = await db
      .insert(tables.stories)
      .values({
        title: "Fixture Deck Bare Story",
        idSystem: idOtherSystem,
        idCreatedByUser: teller,
      })
      .returning({ idStory: tables.stories.idStory });
    try {
      const mine = await makeDeck({ idStory: bare.idStory }, "Rolls no template", {
        statBlockNeeds: [
          { idSystem, group: "stats" },
          { idSystem, group: "attack" },
        ],
      });
      const listed = await actions.sa_listRollStats({ idStory: bare.idStory }, mine.idDeck);
      expect(listed?.length).toBe(2);
      expect(listed?.map((need) => need.stats)).toEqual([null, null]);
    } finally {
      await db.delete(tables.stories).where(eq(tables.stories.idStory, bare.idStory));
    }
  });

  it("Manual order moves a card up and down", async () => {
    suite.caller = teller;
    const deck = await storyDeck("Manual", {
      sortColumn: "sort_order",
    });
    const mine = { idStory };
    const a = await card(mine, deck.idDeck, "A");
    const b = await card(mine, deck.idDeck, "B");
    const c = await card(mine, deck.idDeck, "C");
    const titles = async () =>
      (await actions.sa_getDeck(mine, deck.idDeck))?.cards.map((x) => x.title);
    expect(await titles()).toEqual(["A", "B", "C"]);

    expect(await actions.sa_moveCard(mine, c.id, -1)).toEqual({ ok: true });
    expect(await titles()).toEqual(["A", "C", "B"]);
    expect(await actions.sa_moveCard(mine, a.id, 1)).toEqual({ ok: true });
    expect(await titles()).toEqual(["C", "A", "B"]);
    // At an end there is nothing to swap with.
    expect(await actions.sa_moveCard(mine, c.id, -1)).toEqual({ ok: true });
    expect(await titles()).toEqual(["C", "A", "B"]);
    expect(b.id).toBeGreaterThan(0);

    suite.caller = otherTeller;
    expect(await actions.sa_moveCard(mine, a.id, 1)).toMatchObject({
      ok: false,
    });

    // A design's cards move the same way.
    const made = await design("Manual design", {
      sortColumn: "sort_order",
    });
    suite.caller = admin;
    const first = await card(DESIGN, made.idDeck, "First");
    await card(DESIGN, made.idDeck, "Second");
    expect(await actions.sa_moveCard(DESIGN, first.id, 1)).toEqual({ ok: true });
    expect((await actions.sa_getDeck(DESIGN, made.idDeck))?.cards.map((x) => x.title)).toEqual([
      "Second",
      "First",
    ]);
  });

  it("saving a card leaves its sort order alone, even from a stale form", async () => {
    suite.caller = teller;
    const deck = await storyDeck("Numbering", {
      sortColumn: "sort_order",
    });
    const mine = { idStory };
    const a = await card(mine, deck.idDeck, "A");
    const b = await card(mine, deck.idDeck, "B");
    expect(await actions.sa_moveCard(mine, b.id, -1)).toEqual({ ok: true });
    const numberOf = async (idDeckCard: number) =>
      (
        await db
          .select({ sortOrder: tables.deckCards.sortOrder })
          .from(tables.deckCards)
          .where(eq(tables.deckCards.idDeckCard, idDeckCard))
      )[0].sortOrder;
    const before = await numberOf(a.id);
    expect(before).not.toBeNull();

    // A tab opened before the move still carries the old number.
    const saved = await actions.sa_saveCard(mine, {
      idDeck: deck.idDeck,
      id: a.id,
      ...cardFields("A renamed", { sortOrder: 99 }),
    });
    expect(saved.ok).toBe(true);
    expect(await numberOf(a.id)).toBe(before);
    expect((await actions.sa_getDeck(mine, deck.idDeck))?.cards.map((x) => x.title)).toEqual([
      "B",
      "A renamed",
    ]);
  });

  it("Manual order follows the order shown: groups and descending", async () => {
    suite.caller = teller;
    const mine = { idStory };
    const tagged = await storyDeck("Manual groups", {
      groupBy: ["property:school"],
      sortColumn: "sort_order",
    });
    const a = await card(mine, tagged.idDeck, "A", { properties: { school: "x" } });
    await card(mine, tagged.idDeck, "B");
    const c = await card(mine, tagged.idDeck, "C", { properties: { school: "x" } });
    const titles = async (idDeck: number) =>
      (await actions.sa_getDeck(mine, idDeck))?.cards.map((x) => x.title);
    expect(await titles(tagged.idDeck)).toEqual(["A", "C", "B"]);
    expect(await actions.sa_moveCard(mine, c.id, -1)).toEqual({ ok: true });
    expect(await titles(tagged.idDeck)).toEqual(["C", "A", "B"]);
    expect(a.id).toBeGreaterThan(0);

    const reversed = await storyDeck("Manual descending", {
      sortColumn: "sort_order",
      sortDescending: true,
    });
    await card(mine, reversed.idDeck, "A");
    const middle = await card(mine, reversed.idDeck, "B");
    await card(mine, reversed.idDeck, "C");
    // Renumbering must not reverse what is shown.
    expect(await titles(reversed.idDeck)).toEqual(["A", "B", "C"]);
    expect(await actions.sa_moveCard(mine, middle.id, -1)).toEqual({ ok: true });
    expect(await titles(reversed.idDeck)).toEqual(["B", "A", "C"]);
    expect(await actions.sa_moveCard(mine, middle.id, 1)).toEqual({ ok: true });
    expect(await titles(reversed.idDeck)).toEqual(["A", "B", "C"]);
  });

  it("Manual order moves along the flat list when the editor is ungrouped", async () => {
    suite.caller = teller;
    const mine = { idStory };
    const deck = await storyDeck("Manual ungrouped", {
      groupBy: ["property:school"],
      sortColumn: "sort_order",
    });
    // Grouped: Fire, Wind (school a), Ice (b). Flat, by id: Fire, Ice, Wind.
    await card(mine, deck.idDeck, "Fire", { properties: { school: "a" } });
    await card(mine, deck.idDeck, "Ice", { properties: { school: "b" } });
    const wind = await card(mine, deck.idDeck, "Wind", { properties: { school: "a" } });
    expect(await actions.sa_moveCard(mine, wind.id, -1, false)).toEqual({ ok: true });
    const numbered = (await readDeckCardsOf(mine, deck.idDeck))
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      .map((one) => one.title);
    // Ungrouped, the card above Wind was Ice, not Fire.
    expect(numbered).toEqual(["Fire", "Wind", "Ice"]);
  });

  it("saves a deck's groupings and a property sort, and refuses a fourth grouping", async () => {
    suite.caller = teller;
    const deck = await storyDeck("Grouped", {
      groupBy: ["card_type", "property:level"],
      sortColumn: "property:range",
      sortDescending: true,
    });
    expect((await read({ idStory }, deck.idDeck))?.order).toEqual({
      groupBy: ["card_type", "property:level"],
      sortColumn: "property:range",
      sortDescending: true,
    });
    const refused = await actions.sa_saveDeck({
      owner: { idStory },
      idDeck: deck.idDeck,
      ...deckFields("Grouped", {
        groupBy: ["card_type", "kind", "property:a", "property:b"],
      }),
    });
    expect(refused.ok).toBe(false);
    expect(refused.ok ? null : Object.keys(refused.errors)).toEqual(["groupBy"]);
  });

  it("a card of another's deck cannot be changed through one's own", async () => {
    suite.caller = otherTeller;
    const theirs = await makeDeck({ idStory: idOtherStory }, "Theirs");
    const theirCard = await card({ idStory: idOtherStory }, theirs.idDeck, "Theirs");

    suite.caller = teller;
    const mine = await storyDeck("Mine");
    const crossed = await actions.sa_saveCard(
      { idStory },
      { idDeck: mine.idDeck, id: theirCard.id, ...cardFields("Taken") },
    );
    expect(crossed.ok).toBe(false);
    const [row] = await db
      .select()
      .from(tables.deckCards)
      .where(eq(tables.deckCards.idDeckCard, theirCard.id));
    expect(row).toMatchObject({ title: "Theirs", idDeck: theirs.idDeck });
    expect(await actions.sa_deleteCard({ idStory }, theirCard.id)).toMatchObject({
      ok: false,
    });
    expect(await actions.sa_moveCard({ idStory }, theirCard.id, 1)).toMatchObject({
      ok: false,
    });
  });

  it("deleting a deck returns its cards", async () => {
    suite.caller = teller;
    const deck = await storyDeck("Doomed");
    const one = await card({ idStory }, deck.idDeck, "One");
    const two = await card({ idStory }, deck.idDeck, "Two");
    await deal(one.id);
    await deal(two.id);
    expect(await actions.sa_cardsOut({ idStory }, deck.idDeck)).toBe(2);

    expect(await actions.sa_deleteCard({ idStory }, two.id)).toEqual({ ok: true });
    expect(await actions.sa_cardsOut({ idStory }, deck.idDeck)).toBe(1);

    expect(await actions.sa_deleteDeck({ idStory }, deck.idDeck)).toEqual({
      ok: true,
    });
    const left = await db
      .select()
      .from(tables.cards)
      .where(and(eq(tables.cards.idDeckCard, one.id)));
    expect(left).toEqual([]);
    expect(await actions.sa_getDeck({ idStory }, deck.idDeck)).toBeNull();
  });

  // ---- piles ----

  const dealIn = (story: number, idDeckCard: number, idHand: number | null) =>
    db.insert(tables.cards).values({ idDeckCard, idStory: story, idHand });

  async function makeHand(story: number) {
    const [element] = await db
      .insert(tables.elements)
      .values({ idStory: story, kind: "PERSON", name: "Piles holder" })
      .returning({ idElement: tables.elements.idElement });
    const [hand] = await db
      .insert(tables.hands)
      .values({
        idStory: story,
        name: "Piles hand",
        idElement: element.idElement,
      })
      .returning({ idHand: tables.hands.idHand });
    return hand.idHand;
  }

  /** Where the dealt cards of one deck lie: the hand of each, null in the discard pile. */
  const cardsOf = (idDeck: number) =>
    db
      .select({ idHand: tables.cards.idHand })
      .from(tables.cards)
      .innerJoin(tables.deckCards, eq(tables.deckCards.idDeckCard, tables.cards.idDeckCard))
      .where(eq(tables.deckCards.idDeck, idDeck));

  /** A story deck's only card, as its storyteller's editor reads it. */
  const onlyCard = async (owner: DeckOwner, idDeck: number) =>
    (await actions.sa_getDeck(owner, idDeck))!.cards[0].id;

  /**
   * Two copies in the teller's story of one Supply design of ten coins, made
   * through Add a deck, each dealt the same way: two in a hand, three
   * discarded. They are separate decks with separate piles (Review Focus 1).
   */
  async function twoDealtCopies(name: string) {
    const made = await design(name, { kind: "SUPPLY" });
    suite.caller = admin;
    await card(DESIGN, made.idDeck, "Coin", { copies: 10 });
    suite.caller = teller;
    const copies: number[] = [];
    for (let i = 0; i < 2; i++) {
      const added = await actions.sa_addDeck(idStory, made.idDeck);
      if (!added.ok) throw new Error(`could not copy: ${added.error}`);
      const coin = await onlyCard({ idStory }, added.idDeck);
      const hand = await makeHand(idStory);
      for (const h of [hand, hand, null, null, null]) await dealIn(idStory, coin, h);
      copies.push(added.idDeck);
    }
    return { a: copies[0], b: copies[1] };
  }

  it("counts the piles of one of the story's decks, for its storyteller only", async () => {
    const { a, b } = await twoDealtCopies("Piles");
    const piles = { inDeck: 5, inHands: 2, discard: 3 };
    expect(await actions.sa_getDeckPiles(idStory, a)).toEqual(piles);
    expect(await actions.sa_getDeckPiles(idStory, b)).toEqual(piles);
    suite.caller = otherTeller;
    expect(await actions.sa_getDeckPiles(idStory, a)).toBeNull();
    // A deck of the first story is no deck of the other's, even to the
    // other's storyteller.
    expect(await actions.sa_getDeckPiles(idOtherStory, a)).toBeNull();
    suite.caller = teller;
  });

  it("shuffling in empties this deck's discard pile and not another copy's", async () => {
    const { a, b } = await twoDealtCopies("Shuffle");
    expect(await actions.sa_shuffleDiscardIn(idStory, a)).toEqual({
      ok: true,
      piles: { inDeck: 8, inHands: 2, discard: 0 },
    });
    expect((await cardsOf(a)).every((c) => c.idHand !== null)).toBe(true);
    expect((await cardsOf(a)).length).toBe(2);
    expect((await cardsOf(b)).length).toBe(5);
    expect(await actions.sa_getDeckPiles(idStory, b)).toEqual({
      inDeck: 5,
      inHands: 2,
      discard: 3,
    });
  });

  it("reset returns every card of the deck from every hand, and none of another copy's", async () => {
    const { a, b } = await twoDealtCopies("Reset");
    const done = await actions.sa_resetDeck(idStory, a);
    expect(done).toEqual({
      ok: true,
      piles: { inDeck: 10, inHands: 0, discard: 0 },
    });
    expect(await cardsOf(a)).toEqual([]);
    expect((await cardsOf(b)).length).toBe(5);
  });

  /** A hand of a scene copy of a new element, in a scene of the given status. */
  async function makeSceneHand(story: number, status?: string) {
    const [element] = await db
      .insert(tables.elements)
      .values({ idStory: story, kind: "PERSON", name: "Scene holder" })
      .returning({ idElement: tables.elements.idElement });
    const [scene] = await db
      .insert(tables.storyScenes)
      .values({ idStory: story, sceneTitle: "Piles scene", status })
      .returning({ idStoryScene: tables.storyScenes.idStoryScene });
    const [copy] = await db
      .insert(tables.sceneElements)
      .values({
        idStoryScene: scene.idStoryScene,
        idElement: element.idElement,
      })
      .returning({ idSceneElement: tables.sceneElements.idSceneElement });
    const [hand] = await db
      .insert(tables.hands)
      .values({
        idStory: story,
        name: "Scene hand",
        idSceneElement: copy.idSceneElement,
      })
      .returning({ idHand: tables.hands.idHand });
    return hand.idHand;
  }

  it("reset keeps the hands of scene copies in completed scenes", async () => {
    suite.caller = teller;
    const deck = await storyDeck("Reset hands", { kind: "SUPPLY" });
    const coin = await card({ idStory }, deck.idDeck, "Coin", { copies: 10 });
    const element = await makeHand(idStory);
    const open = await makeSceneHand(idStory);
    const done = await makeSceneHand(idStory, SCENE_LOCKED_STATUS);
    for (const h of [element, open, done, null]) await dealIn(idStory, coin.id, h);

    expect(await actions.sa_resetDeck(idStory, deck.idDeck)).toEqual({
      ok: true,
      piles: { inDeck: 9, inHands: 1, discard: 0 },
    });
    expect(await cardsOf(deck.idDeck)).toEqual([{ idHand: done }]);
  });

  it("refuses another's story and a deck of another story", async () => {
    const { a } = await twoDealtCopies("Refused");
    suite.caller = otherTeller;
    const notYours = { ok: false, error: "That story is not yours." };
    expect(await actions.sa_shuffleDiscardIn(idStory, a)).toEqual(notYours);
    expect(await actions.sa_resetDeck(idStory, a)).toEqual(notYours);
    const notInPlay = {
      ok: false,
      error: "That deck is not in play in this story.",
    };
    expect(await actions.sa_shuffleDiscardIn(idOtherStory, a)).toEqual(notInPlay);
    expect(await actions.sa_resetDeck(idOtherStory, a)).toEqual(notInPlay);
    expect(await actions.sa_resetDeck(idOtherStory, 0)).toEqual(notInPlay);
    suite.caller = teller;
    expect((await cardsOf(a)).length).toBe(5);
  });
});
