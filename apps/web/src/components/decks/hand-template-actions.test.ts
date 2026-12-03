// Integration test against the real database, skipped when DATABASE_URL is
// unset. An administrator and two storytellers are made under @example.test,
// with a story per storyteller and a design; the stories take their decks,
// templates, elements, hands and cards with them in `after`, and the design is
// deleted.
import { after, before, it } from "node:test";
import { expect } from "expect";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";

const ADMIN_EMAIL = "hand-templates-admin@example.test";
const TELLER_EMAIL = "hand-templates-teller@example.test";
const OTHER_TELLER_EMAIL = "hand-templates-other-teller@example.test";

const DESIGN = { design: true } as const;

let db: Db;
let tables: Tables;
let actions: typeof import("./hand-template-actions");

let admin = "";
let teller = "";
let otherTeller = "";
let idStory = 0;
let idOtherStory = 0;
let idDesign = 0;
let idCopy = 0;
let idTheirDeck = 0;
let elementCount = 0;

const fields = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  layout: "grid" as const,
  slots: [] as string[],
  startingDraw: 0,
  ...extra,
});

const templateRow = async (id: number) =>
  (
    await db.select().from(tables.handTemplates).where(eq(tables.handTemplates.idHandTemplate, id))
  )[0];

describeWithDb("hand template actions", {}, (suite) => {
  before(async () => {
    ({ db, tables } = suite);
    actions = await import("./hand-template-actions");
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
      .values({ title: "Fixture Hand Template Story", idCreatedByUser: teller })
      .returning({ id: tables.stories.idStory });
    idStory = story.id;
    const [otherStory] = await db
      .insert(tables.stories)
      .values({ title: "Fixture Other Hand Template Story", idCreatedByUser: otherTeller })
      .returning({ id: tables.stories.idStory });
    idOtherStory = otherStory.id;
    const [theirs] = await db
      .insert(tables.decks)
      .values({ idStory: idOtherStory, name: "Fixture their template deck" })
      .returning({ id: tables.decks.idDeck });
    idTheirDeck = theirs.id;
    const [design] = await db
      .insert(tables.deckDesigns)
      .values({ name: "Fixture template design" })
      .returning({ id: tables.deckDesigns.idDeckDesign });
    idDesign = design.id;
  });

  after(async () => {
    await db.delete(tables.stories).where(inArray(tables.stories.idStory, [idStory, idOtherStory]));
    await db.delete(tables.deckDesigns).where(eq(tables.deckDesigns.idDeckDesign, idDesign));
  });

  // The design's "Spells", made by the first test and copied into my story.
  let designSpells = 0;

  it("a design's templates are kept by administrators", async () => {
    suite.caller = admin;
    const saved = await actions.sa_saveHandTemplate(DESIGN, {
      idDeck: idDesign,
      ...fields("Spells", { layout: "select", startingDraw: 3 }),
    });
    expect(saved).toEqual({
      ok: true,
      template: {
        idHandTemplate: expect.any(Number),
        name: "Spells",
        layout: "select",
        slots: [],
        startingDraw: 3,
        handCount: 0,
      },
    });
    if (!saved.ok) return;
    designSpells = saved.template.idHandTemplate;
    expect(await actions.sa_listHandTemplates(DESIGN, idDesign)).toEqual([saved.template]);

    suite.caller = teller;
    expect(await actions.sa_listHandTemplates(DESIGN, idDesign)).toEqual([]);
    const refused = await actions.sa_saveHandTemplate(DESIGN, {
      idDeck: idDesign,
      ...fields("Loot"),
    });
    expect(refused.ok).toBe(false);
    expect((await actions.sa_deleteHandTemplate(DESIGN, designSpells)).ok).toBe(false);
    expect((await templateRow(designSpells)).name).toBe("Spells");
  });

  it("a story deck's templates, copied or its own, are the storyteller's", async () => {
    const { rows } = await db.execute<{ id: number }>(
      sql`select instantiate_deck_design(${idDesign}, ${idStory}) as id`,
    );
    idCopy = rows[0].id;
    suite.caller = teller;
    const owner = { idStory };
    const [copied] = await actions.sa_listHandTemplates(owner, idCopy);
    expect(copied).toMatchObject({ name: "Spells", layout: "select", startingDraw: 3 });

    const renamed = await actions.sa_saveHandTemplate(owner, {
      idDeck: idCopy,
      idHandTemplate: copied.idHandTemplate,
      ...fields("Cleric spells", { layout: "select", startingDraw: 3 }),
    });
    expect(renamed.ok).toBe(true);
    const added = await actions.sa_saveHandTemplate(owner, { idDeck: idCopy, ...fields("Loot") });
    expect(added.ok).toBe(true);

    expect(
      (await actions.sa_listHandTemplates(owner, idCopy)).map((template) => template.name),
    ).toEqual(["Cleric spells", "Loot"]);
    expect((await templateRow(designSpells)).name).toBe("Spells");
  });

  it("a template of another deck is refused", async () => {
    const [theirs] = await db
      .insert(tables.handTemplates)
      .values({ idDeck: idTheirDeck, name: "Theirs" })
      .returning({ id: tables.handTemplates.idHandTemplate });
    suite.caller = teller;
    const owner = { idStory };
    for (const idHandTemplate of [designSpells, theirs.id]) {
      const saved = await actions.sa_saveHandTemplate(owner, {
        idDeck: idCopy,
        idHandTemplate,
        ...fields("Mine now"),
      });
      expect(saved.ok).toBe(false);
      expect((await actions.sa_deleteHandTemplate(owner, idHandTemplate)).ok).toBe(false);
    }
    expect((await templateRow(designSpells)).name).toBe("Spells");
    expect((await templateRow(theirs.id)).name).toBe("Theirs");
  });

  it("a name is once per deck", async () => {
    suite.caller = teller;
    const again = await actions.sa_saveHandTemplate(
      { idStory },
      {
        idDeck: idCopy,
        ...fields("Loot"),
      },
    );
    expect(again).toEqual({
      ok: false,
      errors: { name: "This deck already has a hand of that name." },
    });
  });

  // An element of my story with a hand following the template, made with
  // `slots`, holding a card of the copy in each of `inSlots`.
  async function followingHand(idHandTemplate: number, slots: string[], inSlots: string[]) {
    const [element] = await db
      .insert(tables.elements)
      .values({ idStory, kind: "PERSON", name: `Fixture holder ${elementCount++}` })
      .returning({ id: tables.elements.idElement });
    const [hand] = await db
      .insert(tables.hands)
      .values({
        idStory,
        name: "Gear",
        idHandType: -4,
        slots,
        idElement: element.id,
        idDeck: idCopy,
        idHandTemplate,
      })
      .returning({ id: tables.hands.idHand });
    for (const slot of inSlots) {
      const [deckCard] = await db
        .insert(tables.deckCards)
        .values({ idDeck: idCopy, title: `Fixture ${slot}` })
        .returning({ id: tables.deckCards.idDeckCard });
      await db
        .insert(tables.cards)
        .values({ idDeckCard: deckCard.id, idStory, idHand: hand.id, slot });
    }
    return hand.id;
  }

  const handOf = async (idHand: number) => {
    const [hand] = await db
      .select({ name: tables.hands.name, slots: tables.hands.slots })
      .from(tables.hands)
      .where(eq(tables.hands.idHand, idHand));
    const held = await db
      .select({ slot: tables.cards.slot })
      .from(tables.cards)
      .where(eq(tables.cards.idHand, idHand))
      .orderBy(asc(tables.cards.idCard));
    return { ...hand, cards: held.map((card) => card.slot) };
  };

  it("saving a template rewrites every hand that follows it", async () => {
    suite.caller = teller;
    const owner = { idStory };
    const gear = await actions.sa_saveHandTemplate(owner, {
      idDeck: idCopy,
      ...fields("Gear", { layout: "character", slots: ["Head", "Hand"] }),
    });
    if (!gear.ok) throw new Error(JSON.stringify(gear.errors));
    const id = gear.template.idHandTemplate;
    const first = await followingHand(id, ["Head", "Hand"], ["Head", "Hand"]);
    const second = await followingHand(id, ["Head", "Hand"], ["Hand"]);
    expect(
      (await actions.sa_listHandTemplates(owner, idCopy)).find((t) => t.idHandTemplate === id)
        ?.handCount,
    ).toBe(2);

    const saved = await actions.sa_saveHandTemplate(owner, {
      idDeck: idCopy,
      idHandTemplate: id,
      ...fields("Kit", { layout: "character", slots: ["Head"] }),
    });
    expect(saved.ok).toBe(true);
    expect(await handOf(first)).toEqual({ name: "Kit", slots: ["Head"], cards: ["Head", null] });
    expect(await handOf(second)).toEqual({ name: "Kit", slots: ["Head"], cards: [null] });
  });

  it("deleting a template leaves its hands as ordinary hands", async () => {
    suite.caller = teller;
    const owner = { idStory };
    const satchel = await actions.sa_saveHandTemplate(owner, {
      idDeck: idCopy,
      ...fields("Satchel", { layout: "character", slots: ["Strap"] }),
    });
    if (!satchel.ok) throw new Error(JSON.stringify(satchel.errors));
    const id = satchel.template.idHandTemplate;
    const idHand = await followingHand(id, ["Strap"], ["Strap"]);

    expect(await actions.sa_deleteHandTemplate(owner, id)).toEqual({ ok: true });

    const [hand] = await db
      .select({ idHandTemplate: tables.hands.idHandTemplate })
      .from(tables.hands)
      .where(eq(tables.hands.idHand, idHand));
    expect(hand.idHandTemplate).toBeNull();
    expect((await handOf(idHand)).cards).toEqual(["Strap"]);
  });
});
