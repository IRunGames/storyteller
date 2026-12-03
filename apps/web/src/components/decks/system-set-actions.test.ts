// Integration test against the real database, skipped when DATABASE_URL is
// unset. An administrator and a storyteller are made under @example.test,
// with a fixture system, a story on it and three designs; the story, the
// system (and so its set) and the designs are removed in `after`.
import { after, before, it } from "node:test";
import { expect } from "expect";
import { eq, inArray, sql } from "drizzle-orm";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";

const ADMIN_EMAIL = "system-set-admin@example.test";
const TELLER_EMAIL = "system-set-teller@example.test";
const SYSTEM_NAME = "Fixture Set System";

let db: Db;
let tables: Tables;
let actions: typeof import("./system-set-actions");

let admin = "";
let teller = "";
let idSystem = 0;
let idStory = 0;
let zebra = 0;
let apple = 0;
let mango = 0;

const inSet = async () => (await actions.sa_listSystemSet(idSystem)).map((deck) => deck.idDeck);

describeWithDb("system set actions", {}, (suite) => {
  before(async () => {
    ({ db, tables } = suite);
    actions = await import("./system-set-actions");
    admin = await suite.makeUser(ADMIN_EMAIL);
    teller = await suite.makeUser(TELLER_EMAIL);
    await db.update(tables.user).set({ idUserType: -100 }).where(eq(tables.user.id, admin));
    await db.update(tables.user).set({ idUserType: -25 }).where(eq(tables.user.id, teller));
    await db.delete(tables.systems).where(eq(tables.systems.systemName, SYSTEM_NAME));
    const [system] = await db
      .insert(tables.systems)
      .values({ systemName: SYSTEM_NAME })
      .returning({ id: tables.systems.idSystem });
    idSystem = system.id;
    const [story] = await db
      .insert(tables.stories)
      .values({ title: "Fixture Set Story", idSystem, idCreatedByUser: teller })
      .returning({ id: tables.stories.idStory });
    idStory = story.id;
    const made = await db
      .insert(tables.deckDesigns)
      .values([
        { name: "Fixture set Zebra" },
        { name: "Fixture set Apple" },
        { name: "Fixture set Mango" },
      ])
      .returning({ id: tables.deckDesigns.idDeckDesign, name: tables.deckDesigns.name });
    const idOf = (name: string) => made.find((row) => row.name === name)!.id;
    zebra = idOf("Fixture set Zebra");
    apple = idOf("Fixture set Apple");
    mango = idOf("Fixture set Mango");
    await db.insert(tables.cardDesigns).values({ idDeckDesign: zebra, title: "Stripe" });
    suite.caller = admin;
  });

  after(async () => {
    await db.delete(tables.stories).where(eq(tables.stories.idStory, idStory));
    await db.delete(tables.systems).where(eq(tables.systems.idSystem, idSystem));
    await db
      .delete(tables.deckDesigns)
      .where(inArray(tables.deckDesigns.idDeckDesign, [zebra, apple, mango]));
  });

  it("an administrator adds designs to a system's set, listed in the order they were added", async () => {
    suite.caller = admin;
    expect(await actions.sa_listSystemSet(idSystem)).toEqual([]);
    expect(await actions.sa_addToSystemSet(idSystem, zebra)).toEqual({ ok: true });
    expect(await actions.sa_addToSystemSet(idSystem, apple)).toEqual({ ok: true });
    // Adding one already there changes nothing.
    expect(await actions.sa_addToSystemSet(idSystem, zebra)).toEqual({ ok: true });
    expect(await inSet()).toEqual([zebra, apple]);

    const [first] = await actions.sa_listSystemSet(idSystem);
    expect(first).toMatchObject({
      idDeck: zebra,
      owner: { design: true },
      name: "Fixture set Zebra",
      cardCount: 1,
      source: null,
      canEdit: true,
    });

    // Designs the set lists alike come by name.
    await db
      .update(tables.systemDeckDesigns)
      .set({ sortOrder: 1 })
      .where(eq(tables.systemDeckDesigns.idSystem, idSystem));
    expect(await inSet()).toEqual([apple, zebra]);
  });

  it("removing a design from the set leaves the copies stories made of it", async () => {
    suite.caller = admin;
    await actions.sa_addToSystemSet(idSystem, mango);
    const {
      rows: [copy],
    } = await db.execute<{ id: number }>(
      sql`select instantiate_deck_design(${mango}, ${idStory}) as id`,
    );

    expect(await actions.sa_removeFromSystemSet(idSystem, mango)).toEqual({ ok: true });
    expect(await inSet()).not.toContain(mango);
    const [kept] = await db
      .select({ idDeckDesign: tables.decks.idDeckDesign })
      .from(tables.decks)
      .where(eq(tables.decks.idDeck, copy.id));
    expect(kept).toEqual({ idDeckDesign: mango });
    // The design itself stays too.
    const [design] = await db
      .select({ id: tables.deckDesigns.idDeckDesign })
      .from(tables.deckDesigns)
      .where(eq(tables.deckDesigns.idDeckDesign, mango));
    expect(design).toEqual({ id: mango });
  });

  it("refuses a design or a system that is not there", async () => {
    suite.caller = admin;
    expect(await actions.sa_addToSystemSet(idSystem, 2 ** 31 - 1)).toMatchObject({
      ok: false,
      error: expect.any(String),
    });
    expect(await actions.sa_addToSystemSet(2 ** 31 - 1, apple)).toMatchObject({
      ok: false,
      error: expect.any(String),
    });
    expect(await actions.sa_addToSystemSet(idSystem, 2 ** 40)).toMatchObject({ ok: false });
    expect(await actions.sa_listSystemSet(2 ** 40)).toEqual([]);
  });

  it("is an administrator's alone", async () => {
    suite.caller = teller;
    try {
      const refusal = "Only an administrator can do that.";
      await expect(actions.sa_listSystemSet(idSystem)).rejects.toThrow(refusal);
      await expect(actions.sa_addToSystemSet(idSystem, mango)).rejects.toThrow(refusal);
      await expect(actions.sa_removeFromSystemSet(idSystem, zebra)).rejects.toThrow(refusal);
    } finally {
      suite.caller = admin;
    }
    expect(await inSet()).not.toContain(mango);
    expect(await inSet()).toContain(zebra);
  });
});
