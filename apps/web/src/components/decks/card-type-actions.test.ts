// Integration test against the real database, skipped when DATABASE_URL is
// unset. An administrator and two storytellers are made under @example.test,
// with a story per storyteller holding a deck or two, and a design; the
// stories take their decks with them in `after`, and the design is deleted.
import { after, before, it } from "node:test";
import { expect } from "expect";
import { eq, inArray } from "drizzle-orm";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";

const ADMIN_EMAIL = "card-types-admin@example.test";
const TELLER_EMAIL = "card-types-teller@example.test";
const OTHER_TELLER_EMAIL = "card-types-other-teller@example.test";

const DESIGN = { design: true } as const;

let db: Db;
let tables: Tables;
let actions: typeof import("./card-type-actions");

let admin = "";
let teller = "";
let otherTeller = "";
let idStory = 0;
let idOtherStory = 0;
let idDeck = 0;
let idOtherDeck = 0;
let idTheirDeck = 0;
let idDesign = 0;

const fields = (typeTitle: string) => ({ typeTitle, details: "", tags: [] as string[] });

const versionOf = async (id: number) =>
  (
    await db
      .select({ version: tables.decks.version })
      .from(tables.decks)
      .where(eq(tables.decks.idDeck, id))
  )[0].version;

describeWithDb("card type actions", {}, (suite) => {
  before(async () => {
    ({ db, tables } = suite);
    actions = await import("./card-type-actions");
    admin = await suite.makeUser(ADMIN_EMAIL);
    teller = await suite.makeUser(TELLER_EMAIL);
    otherTeller = await suite.makeUser(OTHER_TELLER_EMAIL);
    await db.update(tables.user).set({ idUserType: -100 }).where(eq(tables.user.id, admin));
    await db
      .update(tables.user)
      .set({ idUserType: -25 })
      .where(inArray(tables.user.id, [teller, otherTeller]));
    const [story] = await db
      .insert(tables.stories)
      .values({ title: "Fixture Card Type Story", idCreatedByUser: teller })
      .returning({ id: tables.stories.idStory });
    idStory = story.id;
    const [otherStory] = await db
      .insert(tables.stories)
      .values({ title: "Fixture Other Card Type Story", idCreatedByUser: otherTeller })
      .returning({ id: tables.stories.idStory });
    idOtherStory = otherStory.id;
    const [deck, other] = await db
      .insert(tables.decks)
      .values([
        { idStory, name: "Fixture typed deck" },
        { idStory, name: "Fixture other typed deck" },
      ])
      .returning({ id: tables.decks.idDeck });
    idDeck = deck.id;
    idOtherDeck = other.id;
    const [theirs] = await db
      .insert(tables.decks)
      .values({ idStory: idOtherStory, name: "Fixture their typed deck" })
      .returning({ id: tables.decks.idDeck });
    idTheirDeck = theirs.id;
    const [design] = await db
      .insert(tables.deckStocks)
      .values({ name: "Fixture typed design" })
      .returning({ id: tables.deckStocks.idDeckStock });
    idDesign = design.id;
    suite.caller = teller;
  });

  after(async () => {
    await db
      .delete(tables.stories)
      .where(inArray(tables.stories.idStory, [idStory, idOtherStory]));
    await db.delete(tables.deckStocks).where(eq(tables.deckStocks.idDeckStock, idDesign));
  });

  it("a storyteller adds, renames and deletes a card type of their story's deck", async () => {
    suite.caller = teller;
    const owner = { idStory };
    const added = await actions.sa_saveCardType(owner, {
      idDeck,
      typeTitle: "Spell",
      details: "Cast it",
      tags: ["magic"],
    });
    expect(added).toEqual({
      ok: true,
      cardType: {
        idCardType: expect.any(Number),
        typeTitle: "Spell",
        details: "Cast it",
        tags: ["magic"],
        cardCount: 0,
      },
    });
    if (!added.ok) return;

    const renamed = await actions.sa_saveCardType(owner, {
      idDeck,
      idCardType: added.cardType.idCardType,
      ...fields("Incantation"),
    });
    expect(renamed.ok && renamed.cardType.typeTitle).toBe("Incantation");
    expect(
      (await actions.sa_listCardTypes(owner, idDeck)).map((type) => type.typeTitle),
    ).toEqual(["Incantation"]);
    // Each deck has its own.
    expect(await actions.sa_listCardTypes(owner, idOtherDeck)).toEqual([]);

    expect(await actions.sa_deleteCardType(owner, added.cardType.idCardType)).toEqual({
      ok: true,
      cardsCleared: 0,
    });
    expect(await actions.sa_listCardTypes(owner, idDeck)).toEqual([]);
  });

  it("a title is once per deck: refused on the field in the same deck, free in another", async () => {
    suite.caller = teller;
    const owner = { idStory };
    const first = await actions.sa_saveCardType(owner, { idDeck, ...fields("Relic") });
    expect(first.ok).toBe(true);
    expect(await actions.sa_saveCardType(owner, { idDeck, ...fields("Relic") })).toEqual({
      ok: false,
      errors: { typeTitle: "There is already a card type called Relic." },
    });
    const elsewhere = await actions.sa_saveCardType(owner, {
      idDeck: idOtherDeck,
      ...fields("Relic"),
    });
    expect(elsewhere.ok).toBe(true);
    if (first.ok) await actions.sa_deleteCardType(owner, first.cardType.idCardType);
    if (elsewhere.ok) await actions.sa_deleteCardType(owner, elsewhere.cardType.idCardType);
  });

  it("deleting a card type clears it from the deck's cards, which stay", async () => {
    suite.caller = teller;
    const owner = { idStory };
    const saved = await actions.sa_saveCardType(owner, { idDeck, ...fields("Weapon") });
    if (!saved.ok) throw new Error("the type was not saved");
    const idCardType = saved.cardType.idCardType;
    const [sword] = await db
      .insert(tables.deckCards)
      .values({ idDeck, title: "Sword", idCardType })
      .returning({ id: tables.deckCards.idDeckCard });

    expect(
      (await actions.sa_listCardTypes(owner, idDeck)).find(
        (type) => type.idCardType === idCardType,
      )?.cardCount,
    ).toBe(1);
    expect(await actions.sa_deleteCardType(owner, idCardType)).toEqual({
      ok: true,
      cardsCleared: 1,
    });
    const [after] = await db
      .select({ idCardType: tables.deckCards.idCardType })
      .from(tables.deckCards)
      .where(eq(tables.deckCards.idDeckCard, sword.id));
    expect(after).toEqual({ idCardType: null });
  });

  it("saving or deleting a card type is an edit of its deck", async () => {
    suite.caller = teller;
    const owner = { idStory };
    const before = await versionOf(idOtherDeck);
    const saved = await actions.sa_saveCardType(owner, {
      idDeck: idOtherDeck,
      ...fields("Counted"),
    });
    if (!saved.ok) throw new Error("the type was not saved");
    expect(await versionOf(idOtherDeck)).toBe(before + 1);
    await actions.sa_deleteCardType(owner, saved.cardType.idCardType);
    expect(await versionOf(idOtherDeck)).toBe(before + 2);
  });

  it("a type of another deck is not changed or deleted through this one", async () => {
    suite.caller = otherTeller;
    const theirs = await actions.sa_saveCardType(
      { idStory: idOtherStory },
      { idDeck: idTheirDeck, typeTitle: "Theirs", details: "keep", tags: ["a"] },
    );
    if (!theirs.ok) throw new Error("the type was not saved");

    suite.caller = teller;
    const owner = { idStory };
    expect(
      (
        await actions.sa_saveCardType(owner, {
          idDeck,
          idCardType: theirs.cardType.idCardType,
          ...fields("Hijacked"),
        })
      ).ok,
    ).toBe(false);
    expect(await actions.sa_deleteCardType(owner, theirs.cardType.idCardType)).toMatchObject({
      ok: false,
    });

    suite.caller = otherTeller;
    expect(await actions.sa_listCardTypes({ idStory: idOtherStory }, idTheirDeck)).toEqual([
      {
        idCardType: theirs.cardType.idCardType,
        typeTitle: "Theirs",
        details: "keep",
        tags: ["a"],
        cardCount: 0,
      },
    ]);
  });

  it("another storyteller, and an administrator who does not tell the story, are refused", async () => {
    suite.caller = teller;
    const mine = await actions.sa_saveCardType({ idStory }, { idDeck, ...fields("Mine") });
    if (!mine.ok) throw new Error("the type was not saved");
    for (const stranger of [otherTeller, admin]) {
      suite.caller = stranger;
      expect(await actions.sa_listCardTypes({ idStory }, idDeck)).toEqual([]);
      expect(
        (await actions.sa_saveCardType({ idStory }, { idDeck, ...fields("Planted") })).ok,
      ).toBe(false);
      expect(
        (
          await actions.sa_saveCardType(
            { idStory },
            { idDeck, idCardType: mine.cardType.idCardType, ...fields("Renamed") },
          )
        ).ok,
      ).toBe(false);
      expect(
        await actions.sa_deleteCardType({ idStory }, mine.cardType.idCardType),
      ).toMatchObject({ ok: false });
    }
    suite.caller = teller;
    expect(
      (await actions.sa_listCardTypes({ idStory }, idDeck)).map((type) => type.typeTitle),
    ).toEqual(["Mine"]);
    await actions.sa_deleteCardType({ idStory }, mine.cardType.idCardType);
  });

  it("a design's card types are an administrator's", async () => {
    suite.caller = admin;
    const saved = await actions.sa_saveCardType(DESIGN, {
      idDeck: idDesign,
      ...fields("Cleric"),
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(
      (await actions.sa_listCardTypes(DESIGN, idDesign)).map((type) => type.typeTitle),
    ).toEqual(["Cleric"]);

    suite.caller = teller;
    expect(await actions.sa_listCardTypes(DESIGN, idDesign)).toEqual([]);
    expect(
      (await actions.sa_saveCardType(DESIGN, { idDeck: idDesign, ...fields("Thief") })).ok,
    ).toBe(false);
    expect(await actions.sa_deleteCardType(DESIGN, saved.cardType.idCardType)).toMatchObject({
      ok: false,
    });

    suite.caller = admin;
    expect(await actions.sa_deleteCardType(DESIGN, saved.cardType.idCardType)).toEqual({
      ok: true,
      cardsCleared: 0,
    });
  });
});
