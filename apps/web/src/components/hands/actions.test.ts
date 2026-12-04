// Integration test against the real database, skipped when DATABASE_URL is
// unset. My story with an element, an open scene and a complete one (each with
// a copy of the element) and a deck of its own, and another storyteller's
// story with a deck of theirs; all removed in `after`, the decks with their
// stories. The designs a test copies into my story are made straight in their
// tables and removed by id. Cards a test only needs lying somewhere are put
// straight into the cards table; the deals under test go through the actions.
import { after, before, it } from "node:test";
import { expect } from "expect";
import { setTimeout as delay } from "node:timers/promises";
import { eq, inArray, sql } from "drizzle-orm";
import { SCENE_COMPLETE } from "@/lib/messages";
import { SCENE_LOCKED_STATUS } from "@/lib/status";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";
import { mockPublishing, publishMocks } from "@/test/scene-fixtures";

const OWNER_EMAIL = "hand-actions@example.test";
const OTHER_EMAIL = "hand-actions-other@example.test";
const NOT_YOURS = "That hand is not yours to change.";

let db: Db;
let tables: Tables;
let actions: typeof import("./actions");
let decksActions: typeof import("@/components/decks/actions");
let prep: typeof import("@/components/prep/actions");
let sceneElements: typeof import("@/components/scene-elements/actions");
let piles: typeof import("@/db/hands");

let owner = "";
let other = "";
let idSystem = 0;
let myStory = 0;
let theirStory = 0;
let myElement = 0;
let theirElement = 0;
let disposable = 0;
let idScene = 0;
let idLockedScene = 0;
let openCopy = 0;
let lockedCopy = 0;
let deck = 0;
let foreignDeck = 0;
let cardA = 0;
let lockedHand = 0;
let extraDecks = 0;
const designs: number[] = [];

const fields = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  layout: "grid" as const,
  idDeck: null,
  slots: [],
  ...extra,
});

async function make(
  owner_: Parameters<typeof actions.sa_saveHand>[0]["owner"],
  name: string,
  extra = {},
) {
  const saved = await actions.sa_saveHand({
    owner: owner_,
    ...fields(name, extra),
  });
  if (!saved.ok) throw new Error(JSON.stringify(saved.errors));
  return saved.hand;
}

describeWithDb("hand actions", { email: OWNER_EMAIL }, (suite) => {
  const mocks = publishMocks();

  before(async () => {
    mockPublishing(mocks);
    ({ db, tables } = suite);
    owner = suite.testUser;
    other = await suite.makeUser(OTHER_EMAIL);
    actions = await import("./actions");
    decksActions = await import("@/components/decks/actions");
    prep = await import("@/components/prep/actions");
    sceneElements = await import("@/components/scene-elements/actions");
    piles = await import("@/db/hands");

    const [system] = await db
      .insert(tables.systems)
      .values({ systemName: "Fixture Hand Actions" })
      .returning({ idSystem: tables.systems.idSystem });
    idSystem = system.idSystem;
    const stories = await db
      .insert(tables.stories)
      .values([
        {
          title: "Fixture hand actions — mine",
          idSystem,
          idCreatedByUser: owner,
        },
        {
          title: "Fixture hand actions — theirs",
          idSystem,
          idCreatedByUser: other,
        },
      ])
      .returning({
        idStory: tables.stories.idStory,
        title: tables.stories.title,
      });
    myStory = stories.find((s) => s.title.endsWith("mine"))!.idStory;
    theirStory = stories.find((s) => s.title.endsWith("theirs"))!.idStory;
    const elements = await db
      .insert(tables.elements)
      .values([
        {
          idStory: myStory,
          kind: "PERSON",
          name: "Fixture Hand Mine",
          idCreatedByUser: owner,
        },
        {
          idStory: myStory,
          kind: "PERSON",
          name: "Fixture Hand Disposable",
          idCreatedByUser: owner,
        },
        {
          idStory: theirStory,
          kind: "PERSON",
          name: "Fixture Hand Theirs",
          idCreatedByUser: other,
        },
      ])
      .returning({
        idElement: tables.elements.idElement,
        name: tables.elements.name,
      });
    const el = (name: string) => elements.find((e) => e.name === name)!.idElement;
    myElement = el("Fixture Hand Mine");
    disposable = el("Fixture Hand Disposable");
    theirElement = el("Fixture Hand Theirs");
    const scenes = await db
      .insert(tables.storyScenes)
      .values([
        {
          idStory: myStory,
          sceneTitle: "Fixture hand open",
          idCreatedByUser: owner,
        },
        {
          idStory: myStory,
          sceneTitle: "Fixture hand locked",
          status: SCENE_LOCKED_STATUS,
          idCreatedByUser: owner,
        },
      ])
      .returning({
        idStoryScene: tables.storyScenes.idStoryScene,
        title: tables.storyScenes.sceneTitle,
      });
    idScene = scenes.find((s) => s.title === "Fixture hand open")!.idStoryScene;
    idLockedScene = scenes.find((s) => s.title === "Fixture hand locked")!.idStoryScene;
    const links = await db
      .insert(tables.sceneElements)
      .values([
        { idStoryScene: idScene, idElement: myElement, idCreatedByUser: owner },
        {
          idStoryScene: idLockedScene,
          idElement: myElement,
          idCreatedByUser: owner,
        },
      ])
      .returning({
        idSceneElement: tables.sceneElements.idSceneElement,
        idStoryScene: tables.sceneElements.idStoryScene,
      });
    openCopy = links.find((l) => l.idStoryScene === idScene)!.idSceneElement;
    lockedCopy = links.find((l) => l.idStoryScene === idLockedScene)!.idSceneElement;

    const decks = await db
      .insert(tables.decks)
      .values([
        { idStory: myStory, name: "Fixture Hand Actions Deck", kind: "SUPPLY" },
        {
          idStory: theirStory,
          name: "Fixture Hand Actions Foreign",
          kind: "SUPPLY",
        },
      ])
      .returning({ idDeck: tables.decks.idDeck, name: tables.decks.name });
    deck = decks.find((d) => d.name.endsWith("Deck"))!.idDeck;
    foreignDeck = decks.find((d) => d.name.endsWith("Foreign"))!.idDeck;
    const [deckCard] = await db
      .insert(tables.deckCards)
      .values({ idDeck: deck, title: "Fixture Hand Card", copies: 5 })
      .returning({ idDeckCard: tables.deckCards.idDeckCard });
    cardA = deckCard.idDeckCard;

    const [locked] = await db
      .insert(tables.hands)
      .values({
        idStory: myStory,
        name: "Fixture locked hand",
        idSceneElement: lockedCopy,
      })
      .returning({ idHand: tables.hands.idHand });
    lockedHand = locked.idHand;
  });

  after(async () => {
    if (!db) return;
    const storyIds = [myStory, theirStory];
    await db.delete(tables.cards).where(inArray(tables.cards.idStory, storyIds));
    await db.delete(tables.hands).where(inArray(tables.hands.idStory, storyIds));
    // The decks take their deck cards with them; the copies are decks too.
    await db.delete(tables.decks).where(inArray(tables.decks.idStory, storyIds));
    if (designs.length)
      await db.delete(tables.deckDesigns).where(inArray(tables.deckDesigns.idDeckDesign, designs));
    await db
      .delete(tables.sceneElements)
      .where(inArray(tables.sceneElements.idStoryScene, [idScene, idLockedScene]));
    await db.delete(tables.storyScenes).where(inArray(tables.storyScenes.idStory, storyIds));
    await db.delete(tables.elements).where(inArray(tables.elements.idStory, storyIds));
    await db.delete(tables.stories).where(inArray(tables.stories.idStory, storyIds));
    await db.delete(tables.systems).where(eq(tables.systems.idSystem, idSystem));
  });

  const asOther = async <T>(work: () => Promise<T>) => {
    suite.caller = other;
    try {
      return await work();
    } finally {
      suite.caller = owner;
    }
  };

  it("lists each owner's hands under that owner only, new ones last", async () => {
    const first = await make({ idElement: myElement }, "Fixture first");
    const second = await make({ idElement: myElement }, "Fixture second");
    const onCopy = await make({ idSceneElement: openCopy }, "Fixture on copy");
    expect(first.idStory).toBe(myStory);
    const mine = await actions.sa_listHands({ idElement: myElement });
    expect(mine?.map((h) => h.name)).toEqual(["Fixture first", "Fixture second"]);
    expect(mine?.every((h) => h.canEdit)).toBe(true);
    expect(second.idHand).toBeGreaterThan(first.idHand);
    const copies = await actions.sa_listHands({ idSceneElement: openCopy });
    expect(copies?.map((h) => h.idHand)).toEqual([onCopy.idHand]);
  });

  it("renames, changes layout and home deck on update, never moving the owner", async () => {
    const hand = await make({ idElement: myElement }, "Fixture editable");
    expect(hand.state).toBeNull();
    const saved = await actions.sa_saveHand({
      owner: { idElement: myElement },
      idHand: hand.idHand,
      ...fields("Fixture renamed", { layout: "block", idDeck: deck }),
    });
    expect(saved.ok && saved.hand).toMatchObject({
      idHand: hand.idHand,
      name: "Fixture renamed",
      layout: "block",
      idDeck: deck,
      owner: { idElement: myElement },
    });
  });

  it("refuses another story's deck as a home deck, on the idDeck field", async () => {
    const saved = await actions.sa_saveHand({
      owner: { idElement: myElement },
      ...fields("Fixture foreign", { idDeck: foreignDeck }),
    });
    expect(saved).toEqual({
      ok: false,
      errors: { idDeck: "That deck is not in play in this story." },
    });
  });

  it("closes a Stack, opens it, and clears the state when it goes back to a Grid", async () => {
    const hand = await make({ idElement: myElement }, "Fixture stack", {
      layout: "stack",
    });
    expect(hand.state).toBe("closed");
    const opened = await actions.sa_setHandState(hand.idHand, "open");
    expect(opened.ok && opened.hand.state).toBe("open");
    const kept = await actions.sa_saveHand({
      owner: { idElement: myElement },
      idHand: hand.idHand,
      ...fields("Fixture stack", { layout: "stack" }),
    });
    expect(kept.ok && kept.hand.state).toBe("open");
    const closed = await actions.sa_setHandState(hand.idHand, "closed");
    expect(closed.ok && closed.hand.state).toBe("closed");
    const grid = await actions.sa_saveHand({
      owner: { idElement: myElement },
      idHand: hand.idHand,
      ...fields("Fixture stack"),
    });
    expect(grid.ok && grid.hand.state).toBeNull();
    const refused = await actions.sa_setHandState(hand.idHand, "open");
    expect(refused).toEqual({
      ok: false,
      error: "Only a Stack opens and closes.",
    });
    const back = await actions.sa_saveHand({
      owner: { idElement: myElement },
      idHand: hand.idHand,
      ...fields("Fixture stack", { layout: "stack" }),
    });
    expect(back.ok && back.hand.state).toBe("closed");
  });

  it("keeps another storyteller out of the hands", async () => {
    const hand = await make({ idElement: myElement }, "Fixture private");
    await asOther(async () => {
      expect(await actions.sa_listHands({ idElement: myElement })).toBeNull();
      expect(await actions.sa_listHands({ idSceneElement: openCopy })).toBeNull();
      expect(
        await actions.sa_saveHand({
          owner: { idElement: myElement },
          ...fields("Fixture intruder"),
        }),
      ).toEqual({
        ok: false,
        errors: { root: NOT_YOURS },
      });
      expect(
        await actions.sa_saveHand({
          owner: { idElement: theirElement },
          idHand: hand.idHand,
          ...fields("Fixture steal"),
        }),
      ).toEqual({ ok: false, errors: { root: NOT_YOURS } });
      expect(await actions.sa_deleteHand(hand.idHand)).toEqual({
        ok: false,
        error: NOT_YOURS,
      });
      expect(await actions.sa_setHandState(hand.idHand, "open")).toEqual({
        ok: false,
        error: NOT_YOURS,
      });
    });
    expect(await actions.sa_deleteHand(0)).toEqual({
      ok: false,
      error: NOT_YOURS,
    });
    const [row] = await db.select().from(tables.hands).where(eq(tables.hands.idHand, hand.idHand));
    expect(row.name).toBe("Fixture private");
  });

  it("lists a complete scene's copy with canEdit false and refuses every change", async () => {
    const listed = await actions.sa_listHands({ idSceneElement: lockedCopy });
    expect(listed?.map((h) => [h.idHand, h.canEdit])).toEqual([[lockedHand, false]]);
    expect(
      await actions.sa_saveHand({
        owner: { idSceneElement: lockedCopy },
        ...fields("Fixture new"),
      }),
    ).toEqual({
      ok: false,
      errors: { root: SCENE_COMPLETE },
    });
    expect(
      await actions.sa_saveHand({
        owner: { idSceneElement: lockedCopy },
        idHand: lockedHand,
        ...fields("Fixture edit"),
      }),
    ).toEqual({ ok: false, errors: { root: SCENE_COMPLETE } });
    expect(await actions.sa_deleteHand(lockedHand)).toEqual({
      ok: false,
      error: SCENE_COMPLETE,
    });
    expect(await actions.sa_setHandState(lockedHand, "open")).toEqual({
      ok: false,
      error: SCENE_COMPLETE,
    });
  });

  async function dealTwo(idHand: number) {
    await db.insert(tables.cards).values([
      { idDeckCard: cardA, idStory: myStory, idHand },
      { idDeckCard: cardA, idStory: myStory, idHand },
    ]);
  }

  it("returns a deleted hand's cards to the deck", async () => {
    const hand = await make({ idElement: myElement }, "Fixture doomed");
    await dealTwo(hand.idHand);
    expect(await piles.deckPiles(myStory, deck)).toMatchObject({
      inDeck: 3,
      inHands: 2,
    });
    expect(await actions.sa_deleteHand(hand.idHand)).toEqual({ ok: true });
    const left = await db.select().from(tables.cards).where(eq(tables.cards.idHand, hand.idHand));
    expect(left).toEqual([]);
    expect(await piles.deckPiles(myStory, deck)).toMatchObject({
      inDeck: 5,
      inHands: 0,
      discard: 0,
    });
  });

  it("takes hands and their cards with a deleted element", async () => {
    const hand = await make({ idElement: disposable }, "Fixture element hand");
    await dealTwo(hand.idHand);
    const deleted = await prep.sa_deleteElement(disposable);
    expect(deleted.ok).toBe(true);
    expect(
      await db.select().from(tables.hands).where(eq(tables.hands.idHand, hand.idHand)),
    ).toEqual([]);
    expect(await piles.deckPiles(myStory, deck)).toMatchObject({
      inDeck: 5,
      inHands: 0,
    });
  });

  it("takes a scene copy's hands and cards with an unlinked copy", async () => {
    const hand = await make({ idSceneElement: openCopy }, "Fixture copy hand");
    await dealTwo(hand.idHand);
    const unlinked = await sceneElements.sa_unlinkSceneElement(myStory, idScene, openCopy);
    expect(unlinked.ok).toBe(true);
    expect(
      await db.select().from(tables.hands).where(eq(tables.hands.idHand, hand.idHand)),
    ).toEqual([]);
    expect(await piles.deckPiles(myStory, deck)).toMatchObject({
      inDeck: 5,
      inHands: 0,
    });
  });

  // ---- dealing ----

  type CardSpec = {
    title: string;
    copies?: number | null;
    tags?: string[];
    counterMax?: number | null;
  };

  /** A deck of my story made from nothing, with its deck cards. */
  async function dealDeck(kind: "STANDARD" | "SUPPLY", specs: CardSpec[]) {
    const [d] = await db
      .insert(tables.decks)
      .values({
        idStory: myStory,
        name: `Fixture deal ${kind} ${extraDecks++}`,
        kind,
      })
      .returning({ idDeck: tables.decks.idDeck });
    const rows = await db
      .insert(tables.deckCards)
      .values(
        specs.map((s) => ({
          idDeck: d.idDeck,
          title: s.title,
          copies: s.copies ?? null,
          tags: s.tags ?? [],
          counterMax: s.counterMax ?? null,
        })),
      )
      .returning({
        idDeckCard: tables.deckCards.idDeckCard,
        title: tables.deckCards.title,
      });
    return { idDeck: d.idDeck, deckCards: rows };
  }

  /**
   * A Standard design made straight in its tables, and two copies of it in
   * my story through Add a deck, as a storyteller cutting one design into two
   * decks would have them.
   */
  async function twoCopies(titles: string[]) {
    const [design] = await db
      .insert(tables.deckDesigns)
      .values({
        name: `Fixture deal design ${designs.length}`,
        kind: "STANDARD",
      })
      .returning({ idDeckDesign: tables.deckDesigns.idDeckDesign });
    designs.push(design.idDeckDesign);
    await db
      .insert(tables.cardDesigns)
      .values(titles.map((title) => ({ idDeckDesign: design.idDeckDesign, title })));
    const copy = async () => {
      const added = await decksActions.sa_addDeck(myStory, design.idDeckDesign);
      if (!added.ok) throw new Error(added.error);
      const rows = await db
        .select({
          idDeckCard: tables.deckCards.idDeckCard,
          title: tables.deckCards.title,
        })
        .from(tables.deckCards)
        .where(eq(tables.deckCards.idDeck, added.idDeck))
        .orderBy(tables.deckCards.title);
      return { idDeck: added.idDeck, deckCards: rows };
    };
    return { a: await copy(), b: await copy() };
  }

  const cardsOf = (idHand: number) =>
    db.select().from(tables.cards).where(eq(tables.cards.idHand, idHand));

  const byNumber = (ids: number[]) => [...ids].sort((x, y) => x - y);

  it("deals each card of a Standard deck once, and a second copy of its design its own cards", async () => {
    const { a, b } = await twoCopies(["S1", "S2", "S3"]);
    const handA = await make({ idElement: myElement }, "Fixture draw copy A", {
      idDeck: a.idDeck,
    });
    const all = await actions.sa_drawCards(handA.idHand, {
      count: 3,
      tag: null,
    });
    expect(all.ok && [all.drawn, all.short]).toEqual([3, 0]);
    const ofA = byNumber(a.deckCards.map((c) => c.idDeckCard));
    expect(all.ok && byNumber(all.hand.cards.map((c) => c.id))).toEqual(ofA);
    const more = await actions.sa_drawCards(handA.idHand, {
      count: 1,
      tag: null,
    });
    expect(more.ok && [more.drawn, more.short]).toEqual([0, 1]);

    // Copy B is a deck of its own: copy A's cards being out takes none of its.
    const handB = await make({ idElement: myElement }, "Fixture draw copy B", {
      idDeck: b.idDeck,
    });
    const again = await actions.sa_drawCards(handB.idHand, {
      count: 3,
      tag: null,
    });
    expect(again.ok && again.drawn).toBe(3);
    const ofB = byNumber(b.deckCards.map((c) => c.idDeckCard));
    expect(again.ok && byNumber(again.hand.cards.map((c) => c.id))).toEqual(ofB);
    expect(ofB.some((id) => ofA.includes(id))).toBe(false);
    expect(again.ok && again.hand.cards.every((c) => c.idDeck === b.idDeck)).toBe(true);

    // Each has its own piles: a card of B discarded is in B's pile alone.
    expect(await piles.deckPiles(myStory, a.idDeck)).toEqual({
      inDeck: 0,
      inHands: 3,
      discard: 0,
    });
    const discarded = again.ok ? again.hand.cards[0].idCard : 0;
    expect((await actions.sa_discardCard(discarded)).ok).toBe(true);
    expect(await piles.deckPiles(myStory, b.idDeck)).toEqual({
      inDeck: 0,
      inHands: 2,
      discard: 1,
    });
    expect((await piles.deckPiles(myStory, a.idDeck)).discard).toBe(0);
  });

  it("picks a card back from copy B's discard pile, and never through copy A", async () => {
    const { a, b } = await twoCopies(["P1", "P2"]);
    const hand = await make({ idElement: myElement }, "Fixture pick copies", {
      idDeck: a.idDeck,
    });
    const [discarded] = await db
      .insert(tables.cards)
      .values({
        idDeckCard: b.deckCards[0].idDeckCard,
        idStory: myStory,
        idHand: null,
        isTapped: true,
      })
      .returning({ idCard: tables.cards.idCard });

    const listA = await actions.sa_getPickList(hand.idHand, a.idDeck);
    expect(listA?.deckCards.map((c) => [c.deckCard.title, c.left])).toEqual([
      ["P1", 1],
      ["P2", 1],
    ]);
    expect(listA?.discard).toEqual([]);
    const listB = await actions.sa_getPickList(hand.idHand, b.idDeck);
    expect(listB?.deck).toMatchObject({ idDeck: b.idDeck, kind: "STANDARD" });
    expect(listB?.deckCards.map((c) => [c.deckCard.id, c.left])).toEqual([
      [b.deckCards[0].idDeckCard, 0],
      [b.deckCards[1].idDeckCard, 1],
    ]);
    expect(listB?.discard.map((c) => [c.idCard, c.id])).toEqual([
      [discarded.idCard, b.deckCards[0].idDeckCard],
    ]);

    // Named through copy A, B's discarded card is not in that pile, and B's
    // deck card is not in A.
    expect(
      await actions.sa_pickCards(hand.idHand, {
        idDeck: a.idDeck,
        deckCards: [],
        fromDiscard: [discarded.idCard],
      }),
    ).toEqual({
      ok: false,
      error: "That card is not in this deck's discard pile.",
    });
    expect(
      await actions.sa_pickCards(hand.idHand, {
        idDeck: a.idDeck,
        deckCards: [{ idDeckCard: b.deckCards[1].idDeckCard, quantity: 1 }],
        fromDiscard: [],
      }),
    ).toEqual({ ok: false, error: "That card is not in this deck." });
    expect(await cardsOf(hand.idHand)).toEqual([]);

    const picked = await actions.sa_pickCards(hand.idHand, {
      idDeck: b.idDeck,
      deckCards: [],
      fromDiscard: [discarded.idCard],
    });
    expect(picked.ok && picked.hand.cards).toEqual([
      expect.objectContaining({
        idCard: discarded.idCard,
        id: b.deckCards[0].idDeckCard,
        idDeck: b.idDeck,
        isTapped: false,
      }),
    ]);
    expect(picked.ok && byNumber(picked.hand.decks.map((d) => d.idDeck))).toEqual(
      byNumber([a.idDeck, b.idDeck]),
    );
    expect(await piles.deckPiles(myStory, b.idDeck)).toEqual({
      inDeck: 1,
      inHands: 1,
      discard: 0,
    });
    expect(await piles.deckPiles(myStory, a.idDeck)).toEqual({
      inDeck: 2,
      inHands: 0,
      discard: 0,
    });
  });

  it("draws what is left on a short draw and leaves the discard pile alone", async () => {
    const standard = await dealDeck("STANDARD", [
      { title: "D1" },
      { title: "D2" },
      { title: "D3" },
    ]);
    const hand = await make({ idElement: myElement }, "Fixture draw short", {
      idDeck: standard.idDeck,
    });
    await db.insert(tables.cards).values({
      idDeckCard: standard.deckCards[0].idDeckCard,
      idStory: myStory,
      idHand: null,
    });
    const drawn = await actions.sa_drawCards(hand.idHand, {
      count: 5,
      tag: null,
    });
    expect(drawn.ok && [drawn.drawn, drawn.short]).toEqual([2, 3]);
    const pile = await db
      .select()
      .from(tables.cards)
      .where(eq(tables.cards.idDeckCard, standard.deckCards[0].idDeckCard));
    expect(pile.filter((c) => c.idHand === null)).toHaveLength(1);
    expect(pile).toHaveLength(1);
  });

  it("never deals one card twice to two draws started together", async () => {
    const standard = await dealDeck("STANDARD", [
      { title: "K1" },
      { title: "K2" },
      { title: "K3" },
    ]);
    const one = await make({ idElement: myElement }, "Fixture race one", {
      idDeck: standard.idDeck,
    });
    const two = await make({ idElement: myElement }, "Fixture race two", {
      idDeck: standard.idDeck,
    });
    const [a, b] = await Promise.all([
      actions.sa_drawCards(one.idHand, { count: 2, tag: null }),
      actions.sa_drawCards(two.idHand, { count: 2, tag: null }),
    ]);
    if (!a.ok || !b.ok) throw new Error("a draw failed");
    expect(a.drawn + b.drawn).toBe(3);
    expect(a.short + b.short).toBe(1);
    const ids = [...(await cardsOf(one.idHand)), ...(await cardsOf(two.idHand))].map(
      (c) => c.idDeckCard,
    );
    expect(new Set(ids).size).toBe(3);
    expect(ids).toHaveLength(3);
  });

  it("limits a Supply card to its copies, or none when unlimited", async () => {
    const supply = await dealDeck("SUPPLY", [{ title: "Two", copies: 2 }]);
    const hand = await make({ idElement: myElement }, "Fixture supply", {
      idDeck: supply.idDeck,
    });
    const r = await actions.sa_drawCards(hand.idHand, { count: 5, tag: null });
    expect(r.ok && [r.drawn, r.short]).toEqual([2, 3]);
    const free = await dealDeck("SUPPLY", [{ title: "Many", copies: null }]);
    const hand2 = await make({ idElement: myElement }, "Fixture unlimited", {
      idDeck: free.idDeck,
    });
    const s = await actions.sa_drawCards(hand2.idHand, {
      count: 10,
      tag: null,
    });
    expect(s.ok && [s.drawn, s.short]).toEqual([10, 0]);
  });

  it("draws only cards with the tag, with the counter at its maximum", async () => {
    const tagged = await dealDeck("SUPPLY", [
      { title: "Red", copies: 5, tags: ["red"], counterMax: 4 },
      { title: "Blue", copies: 5, tags: ["blue"] },
    ]);
    const hand = await make({ idElement: myElement }, "Fixture tagged", {
      idDeck: tagged.idDeck,
    });
    const r = await actions.sa_drawCards(hand.idHand, { count: 3, tag: "red" });
    expect(r.ok && r.drawn).toBe(3);
    const rows = await cardsOf(hand.idHand);
    expect(rows.every((c) => c.idDeckCard === tagged.deckCards[0].idDeckCard)).toBe(true);
    expect(rows.every((c) => c.counter === 4 && !c.isTapped)).toBe(true);
  });

  it("refuses a draw with no deck, in a complete scene, or by another storyteller", async () => {
    const bare = await make({ idElement: myElement }, "Fixture no deck");
    expect(await actions.sa_drawCards(bare.idHand, { count: 1, tag: null })).toEqual({
      ok: false,
      error: "This hand has no deck to draw from.",
    });
    expect(await actions.sa_drawCards(lockedHand, { count: 1, tag: null })).toEqual({
      ok: false,
      error: SCENE_COMPLETE,
    });
    await asOther(async () => {
      expect(await actions.sa_drawCards(bare.idHand, { count: 1, tag: null })).toEqual({
        ok: false,
        error: NOT_YOURS,
      });
      expect(await actions.sa_getPickList(bare.idHand, deck)).toBeNull();
    });
  });

  it("draws from another of the story's decks when one is named, and never another story's", async () => {
    const supply = await dealDeck("SUPPLY", [{ title: "Rope", copies: null }]);
    // A hand with no home deck of its own draws from the deck named.
    const bare = await make({ idElement: myElement }, "Fixture draw named deck");
    const r = await actions.sa_drawCards(bare.idHand, {
      count: 2,
      tag: null,
      idDeck: supply.idDeck,
    });
    expect(r.ok && [r.drawn, r.short]).toEqual([2, 0]);
    const rope = supply.deckCards[0].idDeckCard;
    expect((await cardsOf(bare.idHand)).map((c) => c.idDeckCard)).toEqual([rope, rope]);
    expect(
      await actions.sa_drawCards(bare.idHand, { count: 1, tag: null, idDeck: foreignDeck }),
    ).toEqual({ ok: false, error: "That deck is not in play in this story." });
    expect(await cardsOf(bare.idHand)).toHaveLength(2);
  });

  it("a pick list carries each card's search text, its properties' values included", async () => {
    const d = await dealDeck("SUPPLY", [{ title: "Pick Searched", copies: 2 }]);
    await db
      .update(tables.deckCards)
      .set({ properties: { school: "Evocation", link: "https://rules.example.test/x" } })
      .where(eq(tables.deckCards.idDeckCard, d.deckCards[0].idDeckCard));
    const hand = await make({ idElement: myElement }, "Fixture pick search", { idDeck: d.idDeck });
    const list = await actions.sa_getPickList(hand.idHand, d.idDeck);
    const [entry] = list?.deckCards ?? [];
    expect(entry.searchText).toContain("Pick Searched");
    expect(entry.searchText).toContain("Evocation");
    expect(entry.searchText).not.toContain("example.test");
  });

  it("lists a Supply's card without a limit as unlimited, not as none left", async () => {
    const d = await dealDeck("SUPPLY", [
      { title: "Pick Unlimited", copies: null },
      { title: "Pick Counted", copies: 2 },
    ]);
    const hand = await make({ idElement: myElement }, "Fixture pick unlimited", {
      idDeck: d.idDeck,
    });
    const list = await actions.sa_getPickList(hand.idHand, d.idDeck);
    expect(list?.deckCards.map((c) => [c.deckCard.title, c.left])).toEqual([
      ["Pick Counted", 2],
      ["Pick Unlimited", null],
    ]);
  });

  it("picks chosen cards and takes one back from the discard pile", async () => {
    const d = await dealDeck("SUPPLY", [
      { title: "Pick A", copies: 5, counterMax: 3 },
      { title: "Pick B", copies: 5, counterMax: 2 },
    ]);
    const hand = await make({ idElement: myElement }, "Fixture pick", {
      idDeck: d.idDeck,
    });
    const [discarded] = await db
      .insert(tables.cards)
      .values({
        idDeckCard: d.deckCards[1].idDeckCard,
        idStory: myStory,
        idHand: null,
        isTapped: true,
        counter: 0,
      })
      .returning({ idCard: tables.cards.idCard });
    const list = await actions.sa_getPickList(hand.idHand, d.idDeck);
    expect(list?.deck.idDeck).toBe(d.idDeck);
    expect(list?.deckCards.map((c) => [c.deckCard.title, c.left])).toEqual([
      ["Pick A", 5],
      ["Pick B", 4],
    ]);
    expect(list?.discard.map((c) => c.idCard)).toEqual([discarded.idCard]);
    const picked = await actions.sa_pickCards(hand.idHand, {
      idDeck: d.idDeck,
      deckCards: [{ idDeckCard: d.deckCards[0].idDeckCard, quantity: 2 }],
      fromDiscard: [discarded.idCard],
    });
    expect(picked.ok && picked.hand.cards).toHaveLength(3);
    const back = (await cardsOf(hand.idHand)).find((c) => c.idCard === discarded.idCard)!;
    expect(back).toMatchObject({
      isTapped: false,
      isSelected: false,
      counter: 2,
    });
    const fresh = (await cardsOf(hand.idHand)).filter(
      (c) => c.idDeckCard === d.deckCards[0].idDeckCard,
    );
    expect(fresh.map((c) => c.counter)).toEqual([3, 3]);
  });

  it("refuses a pick of a Standard card already out, a card not in the pile, or another story's deck", async () => {
    const standard = await dealDeck("STANDARD", [{ title: "P1" }]);
    const hand = await make({ idElement: myElement }, "Fixture pick bad", {
      idDeck: standard.idDeck,
    });
    const first = await actions.sa_pickCards(hand.idHand, {
      idDeck: standard.idDeck,
      deckCards: [{ idDeckCard: standard.deckCards[0].idDeckCard, quantity: 1 }],
      fromDiscard: [],
    });
    expect(first.ok).toBe(true);
    const second = await actions.sa_pickCards(hand.idHand, {
      idDeck: standard.idDeck,
      deckCards: [{ idDeckCard: standard.deckCards[0].idDeckCard, quantity: 1 }],
      fromDiscard: [],
    });
    expect(!second.ok && second.error).toContain("No copies of");
    const inHand = (await cardsOf(hand.idHand))[0];
    const notPile = await actions.sa_pickCards(hand.idHand, {
      idDeck: deck,
      deckCards: [{ idDeckCard: cardA, quantity: 1 }],
      fromDiscard: [inHand.idCard],
    });
    expect(notPile).toEqual({
      ok: false,
      error: "That card is not in this deck's discard pile.",
    });
    expect(await cardsOf(hand.idHand)).toHaveLength(1);
    const outOfPlay = await actions.sa_pickCards(hand.idHand, {
      idDeck: foreignDeck,
      deckCards: [{ idDeckCard: cardA, quantity: 1 }],
      fromDiscard: [],
    });
    expect(outOfPlay).toEqual({
      ok: false,
      error: "That deck is not in play in this story.",
    });
    expect(await actions.sa_getPickList(hand.idHand, foreignDeck)).toBeNull();
    expect(
      await actions.sa_pickCards(lockedHand, {
        idDeck: deck,
        deckCards: [{ idDeckCard: cardA, quantity: 1 }],
        fromDiscard: [],
      }),
    ).toEqual({ ok: false, error: SCENE_COMPLETE });
  });

  // ---- card actions ----

  async function cardKit(
    deckKind: "STANDARD" | "SUPPLY",
    direct: boolean,
    owner_: Parameters<typeof actions.sa_saveHand>[0]["owner"] = {
      idElement: myElement,
    },
  ) {
    const [d] = await db
      .insert(tables.decks)
      .values({
        idStory: myStory,
        name: `Fixture card ${extraDecks++}`,
        kind: deckKind,
        spentReturnsDirectly: direct,
      })
      .returning({ idDeck: tables.decks.idDeck });
    const rows = await db
      .insert(tables.deckCards)
      .values(
        (["STATIC", "SPENDABLE", "TAPPABLE"] as const).map((kind) => ({
          idDeck: d.idDeck,
          title: kind,
          kind,
          copies: deckKind === "SUPPLY" ? 5 : null,
          counterMax: kind === "STATIC" ? null : 4,
        })),
      )
      .returning({
        idDeckCard: tables.deckCards.idDeckCard,
        kind: tables.deckCards.kind,
      });
    const hand = await make(owner_, "Fixture card hand", { idDeck: d.idDeck });
    const put = async (kind: string, idHand: number | null = hand.idHand) => {
      const [c] = await db
        .insert(tables.cards)
        .values({
          idDeckCard: rows.find((r) => r.kind === kind)!.idDeckCard,
          idStory: myStory,
          idHand,
          counter: kind === "STATIC" ? null : 4,
        })
        .returning({ idCard: tables.cards.idCard });
      return c.idCard;
    };
    return { idDeck: d.idDeck, hand, put };
  }

  const row = async (idCard: number) =>
    (await db.select().from(tables.cards).where(eq(tables.cards.idCard, idCard)))[0];

  it("spends a Spendable card to the discard pile, or back to a direct-return Supply", async () => {
    const std = await cardKit("STANDARD", false);
    const a = await std.put("SPENDABLE");
    const spent = await actions.sa_spendCard(a);
    expect(spent.ok && spent.hand.cards).toHaveLength(0);
    expect((await row(a)).idHand).toBeNull();
    expect((await piles.deckPiles(myStory, std.idDeck)).discard).toBe(1);

    const sup = await cardKit("SUPPLY", true);
    const b = await sup.put("SPENDABLE");
    expect((await piles.deckPiles(myStory, sup.idDeck)).inDeck).toBe(14);
    expect((await actions.sa_spendCard(b)).ok).toBe(true);
    expect(await row(b)).toBeUndefined();
    expect(await piles.deckPiles(myStory, sup.idDeck)).toMatchObject({
      inDeck: 15,
      discard: 0,
    });
  });

  it("refuses to spend a card that is not Spendable, and discards any card", async () => {
    const kit = await cardKit("STANDARD", false);
    const s = await kit.put("STATIC");
    expect(await actions.sa_spendCard(s)).toEqual({
      ok: false,
      error: "Only a Spendable card can be spent.",
    });
    expect((await row(s)).idHand).toBe(kit.hand.idHand);
    expect((await actions.sa_discardCard(s)).ok).toBe(true);
    expect((await row(s)).idHand).toBeNull();
    const t = await kit.put("TAPPABLE");
    await actions.sa_setCardTapped(t, true);
    expect((await actions.sa_discardCard(t)).ok).toBe(true);
    expect(await row(t)).toMatchObject({ idHand: null, isTapped: false });
  });

  it("returns a card to its deck by deleting it", async () => {
    const kit = await cardKit("SUPPLY", false);
    const c = await kit.put("STATIC");
    const back = await actions.sa_returnCard(c);
    expect(back.ok && back.hand.cards).toHaveLength(0);
    expect(await row(c)).toBeUndefined();
  });

  it("taps and untaps a Tappable card only", async () => {
    const kit = await cardKit("STANDARD", false);
    const t = await kit.put("TAPPABLE");
    const tapped = await actions.sa_setCardTapped(t, true);
    expect(tapped.ok).toBe(true);
    expect((await row(t)).isTapped).toBe(true);
    expect((await actions.sa_setCardTapped(t, false)).ok).toBe(true);
    expect((await row(t)).isTapped).toBe(false);
    expect((await actions.sa_setCardTapped(t, false)).ok).toBe(true);
    const s = await kit.put("SPENDABLE");
    expect(await actions.sa_setCardTapped(s, true)).toEqual({
      ok: false,
      error: "Only a Tappable card can be tapped.",
    });
  });

  it("untaps every tapped card of one hand only", async () => {
    const kit = await cardKit("STANDARD", false);
    const other_ = await make({ idElement: myElement }, "Fixture untap other", {
      idDeck: kit.idDeck,
    });
    const a = await kit.put("TAPPABLE");
    const b = await kit.put("SPENDABLE");
    const c = await kit.put("STATIC", other_.idHand);
    await db
      .update(tables.cards)
      .set({ isTapped: true })
      .where(inArray(tables.cards.idCard, [a, b, c]));
    const done = await actions.sa_untapHand(kit.hand.idHand);
    expect(done.ok && done.hand.cards.every((x) => !x.isTapped)).toBe(true);
    expect((await row(a)).isTapped).toBe(false);
    expect((await row(b)).isTapped).toBe(false);
    expect((await row(c)).isTapped).toBe(true);
  });

  it("sets a counter from 0 to the maximum, whole numbers only", async () => {
    const kit = await cardKit("STANDARD", false);
    const t = await kit.put("TAPPABLE");
    expect((await actions.sa_setCardCounter(t, 0)).ok).toBe(true);
    expect((await row(t)).counter).toBe(0);
    expect((await actions.sa_setCardCounter(t, 4)).ok).toBe(true);
    expect((await row(t)).counter).toBe(4);
    const bad = { ok: false, error: "The counter goes from 0 to 4." };
    expect(await actions.sa_setCardCounter(t, -1)).toEqual(bad);
    expect(await actions.sa_setCardCounter(t, 5)).toEqual(bad);
    expect(await actions.sa_setCardCounter(t, 1.5)).toEqual(bad);
    expect(await actions.sa_setCardCounter(t, Number.NaN)).toEqual(bad);
    expect((await row(t)).counter).toBe(4);
    const s = await kit.put("STATIC");
    expect(await actions.sa_setCardCounter(s, 1)).toEqual({
      ok: false,
      error: "This card has no counter.",
    });
  });

  it("lets a counter above a lowered max step down, but not up", async () => {
    const kit = await cardKit("STANDARD", false);
    const t = await kit.put("TAPPABLE");
    expect((await actions.sa_setCardCounter(t, 4)).ok).toBe(true);
    await db
      .update(tables.deckCards)
      .set({ counterMax: 2 })
      .where(eq(tables.deckCards.idDeck, kit.idDeck));
    const bad = { ok: false, error: "The counter goes from 0 to 2." };
    expect(await actions.sa_setCardCounter(t, 4)).toEqual(bad);
    expect(await actions.sa_setCardCounter(t, 5)).toEqual(bad);
    expect((await actions.sa_setCardCounter(t, 3)).ok).toBe(true);
    expect((await row(t)).counter).toBe(3);
    expect(await actions.sa_setCardCounter(t, -1)).toEqual(bad);
    expect((await actions.sa_setCardCounter(t, 2)).ok).toBe(true);
    expect(await actions.sa_setCardCounter(t, 3)).toEqual(bad);
    expect((await row(t)).counter).toBe(2);
  });

  it("refuses a card in the discard pile, another storyteller, and a complete scene's copy", async () => {
    const kit = await cardKit("STANDARD", false);
    const pile = await kit.put("SPENDABLE", null);
    const notHand = { ok: false, error: "That card is not in a hand." };
    expect(await actions.sa_spendCard(pile)).toEqual(notHand);
    expect(await actions.sa_discardCard(pile)).toEqual(notHand);
    expect(await actions.sa_returnCard(pile)).toEqual(notHand);
    expect(await actions.sa_setCardTapped(pile, true)).toEqual(notHand);
    expect(await actions.sa_setCardCounter(pile, 1)).toEqual(notHand);

    const mine = await kit.put("TAPPABLE");
    const notYours = { ok: false, error: "That card is not yours to change." };
    await asOther(async () => {
      expect(await actions.sa_spendCard(mine)).toEqual(notYours);
      expect(await actions.sa_discardCard(mine)).toEqual(notYours);
      expect(await actions.sa_returnCard(mine)).toEqual(notYours);
      expect(await actions.sa_setCardTapped(mine, true)).toEqual(notYours);
      expect(await actions.sa_setCardCounter(mine, 1)).toEqual(notYours);
      expect(await actions.sa_untapHand(kit.hand.idHand)).toEqual({
        ok: false,
        error: NOT_YOURS,
      });
    });
    expect(await row(mine)).toMatchObject({ idHand: kit.hand.idHand });
    expect(await actions.sa_spendCard(999999999)).toEqual(notYours);

    const locked = await db
      .insert(tables.cards)
      .values({
        idDeckCard: (
          await db.select().from(tables.deckCards).where(eq(tables.deckCards.idDeck, kit.idDeck))
        )[0].idDeckCard,
        idStory: myStory,
        idHand: lockedHand,
      })
      .returning({ idCard: tables.cards.idCard });
    const id = locked[0].idCard;
    const gone = { ok: false, error: SCENE_COMPLETE };
    expect(await actions.sa_spendCard(id)).toEqual(gone);
    expect(await actions.sa_discardCard(id)).toEqual(gone);
    expect(await actions.sa_returnCard(id)).toEqual(gone);
    expect(await actions.sa_setCardTapped(id, true)).toEqual(gone);
    expect(await actions.sa_setCardCounter(id, 1)).toEqual(gone);
    expect(await actions.sa_untapHand(lockedHand)).toEqual(gone);
    expect(await row(id)).toBeDefined();
  });

  // ---- active cards and slots ----

  const TITLES = ["A", "B", "C", "X"] as const;
  type Title = (typeof TITLES)[number];

  /**
   * A hand of my element in `layout`, holding a copy of each card of a deck of
   * its own: A, B and C selectable, X not, which the deck's order (by title)
   * shows in that order. `on` and `slots` read the dealt cards' own columns.
   */
  async function activeKit(layout: string) {
    const [d] = await db
      .insert(tables.decks)
      .values({
        idStory: myStory,
        name: `Fixture active ${extraDecks++}`,
        kind: "SUPPLY",
      })
      .returning({ idDeck: tables.decks.idDeck });
    const rows = await db
      .insert(tables.deckCards)
      .values(
        TITLES.map((title) => ({
          idDeck: d.idDeck,
          title,
          isSelectable: title !== "X",
        })),
      )
      .returning({
        idDeckCard: tables.deckCards.idDeckCard,
        title: tables.deckCards.title,
      });
    const deckCard = (title: Title) => rows.find((r) => r.title === title)!.idDeckCard;
    const hand = await make({ idElement: myElement }, `Fixture ${layout}`, {
      layout,
      idDeck: d.idDeck,
    });
    const dealt = await db
      .insert(tables.cards)
      .values(
        TITLES.map((title) => ({
          idDeckCard: deckCard(title),
          idStory: myStory,
          idHand: hand.idHand,
        })),
      )
      .returning({
        idCard: tables.cards.idCard,
        idDeckCard: tables.cards.idDeckCard,
      });
    const card = Object.fromEntries(
      TITLES.map((title) => [title, dealt.find((c) => c.idDeckCard === deckCard(title))!.idCard]),
    ) as Record<Title, number>;
    const titleOf = (idCard: number) => TITLES.find((title) => card[title] === idCard)!;
    const on = async () =>
      (await cardsOf(hand.idHand))
        .filter((c) => c.isSelected)
        .map((c) => titleOf(c.idCard))
        .sort();
    const slots = async () =>
      Object.fromEntries((await cardsOf(hand.idHand)).map((c) => [titleOf(c.idCard), c.slot]));
    return { hand, card, deckCard, on, slots };
  }

  const activeIn = (result: Awaited<ReturnType<typeof actions.sa_stepTrack>>) =>
    result.ok ? result.hand.cards.filter((c) => c.isSelected).map((c) => c.title) : result;

  it("keeps one card active in a Select hand, and turns it off", async () => {
    const kit = await activeKit("select");
    expect(activeIn(await actions.sa_setCardSelected(kit.card.A, true))).toEqual(["A"]);
    expect(activeIn(await actions.sa_setCardSelected(kit.card.B, true))).toEqual(["B"]);
    expect(await kit.on()).toEqual(["B"]);
    expect(activeIn(await actions.sa_setCardSelected(kit.card.B, false))).toEqual([]);
    expect(await kit.on()).toEqual([]);
  });

  it("turns each card on and off on its own in a Current effects hand", async () => {
    const kit = await activeKit("current");
    expect((await actions.sa_setCardSelected(kit.card.A, true)).ok).toBe(true);
    expect(activeIn(await actions.sa_setCardSelected(kit.card.B, true))).toEqual(["A", "B"]);
    expect(activeIn(await actions.sa_setCardSelected(kit.card.A, false))).toEqual(["B"]);
    expect(await kit.on()).toEqual(["B"]);
  });

  it("refuses a card that cannot be selected and changes no other card", async () => {
    const kit = await activeKit("select");
    expect((await actions.sa_setCardSelected(kit.card.A, true)).ok).toBe(true);
    expect(await actions.sa_setCardSelected(kit.card.X, true)).toEqual({
      ok: false,
      error: "This card cannot be selected.",
    });
    expect(await kit.on()).toEqual(["A"]);
  });

  it("clears the flag of an active card whose deck card stopped being selectable when another is selected", async () => {
    const kit = await activeKit("select");
    expect((await actions.sa_setCardSelected(kit.card.A, true)).ok).toBe(true);
    await db
      .update(tables.deckCards)
      .set({ isSelectable: false })
      .where(eq(tables.deckCards.idDeckCard, kit.deckCard("A")));
    expect(activeIn(await actions.sa_setCardSelected(kit.card.B, true))).toEqual(["B"]);
    expect(await kit.on()).toEqual(["B"]);
  });

  it("refuses to select again a card whose deck card stopped being selectable, and changes no other card", async () => {
    const kit = await activeKit("select");
    expect((await actions.sa_setCardSelected(kit.card.A, true)).ok).toBe(true);
    await db
      .update(tables.deckCards)
      .set({ isSelectable: false })
      .where(eq(tables.deckCards.idDeckCard, kit.deckCard("A")));
    expect(await actions.sa_setCardSelected(kit.card.A, true)).toEqual({
      ok: false,
      error: "This card cannot be selected.",
    });
    expect(await kit.on()).toEqual(["A"]);
  });

  it("refuses an action the hand's layout does not have, and a step of two", async () => {
    const grid = await activeKit("grid");
    expect(await actions.sa_setCardSelected(grid.card.A, true)).toEqual({
      ok: false,
      error: "This hand has no active cards.",
    });
    const select = await activeKit("select");
    expect(await actions.sa_setCardSlot(select.card.A, "Head")).toEqual({
      ok: false,
      error: "This hand has no slots.",
    });
    expect(await actions.sa_stepTrack(select.hand.idHand, 1)).toEqual({
      ok: false,
      error: "Only a Track steps.",
    });
    const track = await activeKit("track");
    expect(await actions.sa_stepTrack(track.hand.idHand, 2 as -1)).toEqual({
      ok: false,
      error: "A track steps one card at a time.",
    });
    expect(await grid.on()).toEqual([]);
    expect(await track.on()).toEqual([]);
  });

  it("steps a Track through its selectable cards in order, stopping at either end", async () => {
    const kit = await activeKit("track");
    const step = async (delta: -1 | 1) =>
      activeIn(await actions.sa_stepTrack(kit.hand.idHand, delta));
    expect(await step(1)).toEqual(["A"]);
    expect(await step(1)).toEqual(["B"]);
    expect(await step(1)).toEqual(["C"]);
    expect(await kit.on()).toEqual(["C"]);
    // X is not selectable, so C is the last card: Next stays on it.
    expect(await step(1)).toEqual(["C"]);
    expect(await step(-1)).toEqual(["B"]);
    expect(await kit.on()).toEqual(["B"]);
    expect((await actions.sa_setCardSelected(kit.card.B, false)).ok).toBe(true);
    expect(await step(-1)).toEqual(["C"]);
    expect(await kit.on()).toEqual(["C"]);
  });

  it("puts a card in a slot, moving the one there to Not equipped", async () => {
    const kit = await activeKit("character");
    await db
      .update(tables.hands)
      .set({ slots: ["Head", "Body"] })
      .where(eq(tables.hands.idHand, kit.hand.idHand));
    const equipped = await actions.sa_setCardSlot(kit.card.A, "Head");
    expect(equipped.ok && equipped.hand.cards.find((c) => c.title === "A")?.slot).toBe("Head");
    expect((await actions.sa_setCardSlot(kit.card.B, "Head")).ok).toBe(true);
    expect(await kit.slots()).toEqual({ A: null, B: "Head", C: null, X: null });
    expect((await actions.sa_setCardSlot(kit.card.B, "Body")).ok).toBe(true);
    expect((await actions.sa_setCardSlot(kit.card.B, "Body")).ok).toBe(true);
    expect(await kit.slots()).toEqual({ A: null, B: "Body", C: null, X: null });
    expect((await actions.sa_setCardSlot(kit.card.B, null)).ok).toBe(true);
    expect(await kit.slots()).toEqual({ A: null, B: null, C: null, X: null });
    const notASlot = {
      ok: false,
      error: "That slot is not one of the hand's slots.",
    };
    expect(await actions.sa_setCardSlot(kit.card.A, "Belt")).toEqual(notASlot);
    expect(await actions.sa_setCardSlot(kit.card.A, "  ")).toEqual(notASlot);
    expect(await kit.slots()).toEqual({ A: null, B: null, C: null, X: null });
  });

  const saveKit = (kit: Awaited<ReturnType<typeof activeKit>>, layout: string, slots: string[]) =>
    actions.sa_saveHand({
      owner: { idElement: myElement },
      idHand: kit.hand.idHand,
      ...fields(kit.hand.name, { layout, idDeck: kit.hand.idDeck, slots }),
    });
  const setCard = (idCard: number, set: Record<string, unknown>) =>
    db.update(tables.cards).set(set).where(eq(tables.cards.idCard, idCard));

  it("gives an Equipment hand saved with no slots the hand type's default slots", async () => {
    const [type] = await db
      .select({ props: tables.sHandTypes.customProperties })
      .from(tables.sHandTypes)
      .where(eq(tables.sHandTypes.idHandType, -4));
    const defaults = (type.props as { slots: string[] }).slots;
    expect(defaults.length).toBeGreaterThan(0);
    const created = await make({ idElement: myElement }, "Fixture new gear", {
      layout: "character",
    });
    expect(created.slots).toEqual(defaults);
    const other = await make({ idElement: myElement }, "Fixture new grid");
    expect(other.slots).toEqual([]);
    const emptied = await actions.sa_saveHand({
      owner: { idElement: myElement },
      idHand: created.idHand,
      ...fields("Fixture new gear", { layout: "character" }),
    });
    expect(emptied.ok && emptied.hand.slots).toEqual(defaults);
  });

  it("takes a card out of a slot the saved list no longer has", async () => {
    const kit = await activeKit("character");
    await db
      .update(tables.hands)
      .set({ slots: ["Head", "Body"] })
      .where(eq(tables.hands.idHand, kit.hand.idHand));
    await setCard(kit.card.A, { slot: "Body" });
    await setCard(kit.card.B, { slot: "Head" });
    const saved = await saveKit(kit, "character", ["Head", "Belt"]);
    expect(saved.ok && saved.hand.slots).toEqual(["Head", "Belt"]);
    expect(await kit.slots()).toEqual({ A: null, B: "Head", C: null, X: null });
  });

  it("turns every card off when the layout changes, and keeps them when it does not", async () => {
    const kit = await activeKit("current");
    await setCard(kit.card.A, { isSelected: true });
    await setCard(kit.card.B, { isSelected: true });
    expect((await saveKit(kit, "current", ["New"])).ok).toBe(true);
    expect(await kit.on()).toEqual(["A", "B"]);
    expect((await saveKit(kit, "select", [])).ok).toBe(true);
    expect(await kit.on()).toEqual([]);
  });

  it("takes cards out of their slots when a hand leaves Equipment, and keeps the slot names", async () => {
    const kit = await activeKit("character");
    await db
      .update(tables.hands)
      .set({ slots: ["Head", "Body"] })
      .where(eq(tables.hands.idHand, kit.hand.idHand));
    await setCard(kit.card.A, { slot: "Head" });
    const grid = await saveKit(kit, "grid", ["Head", "Body"]);
    expect(grid.ok && grid.hand.slots).toEqual(["Head", "Body"]);
    expect(await kit.slots()).toEqual({ A: null, B: null, C: null, X: null });
    const back = await saveKit(kit, "character", ["Head", "Body"]);
    expect(back.ok && back.hand.slots).toEqual(["Head", "Body"]);
    expect(await kit.slots()).toEqual({ A: null, B: null, C: null, X: null });
  });

  it("refuses slot names that repeat or are blank, and saves nothing", async () => {
    const kit = await activeKit("character");
    expect(await saveKit(kit, "character", ["Head", "Head"])).toEqual({
      ok: false,
      errors: { slots: "Each slot needs its own name." },
    });
    const blank = await saveKit(kit, "character", [" "]);
    expect(!blank.ok && Object.keys(blank.errors)).toEqual(["slots.0"]);
  });

  it("refuses the active and slot actions on a complete scene's copy, to another storyteller, and on a card in the discard pile", async () => {
    const kit = await activeKit("character");
    const [locked] = await db
      .insert(tables.cards)
      .values({
        idDeckCard: kit.deckCard("A"),
        idStory: myStory,
        idHand: lockedHand,
      })
      .returning({ idCard: tables.cards.idCard });
    const gone = { ok: false, error: SCENE_COMPLETE };
    expect(await actions.sa_setCardSelected(locked.idCard, true)).toEqual(gone);
    expect(await actions.sa_setCardSlot(locked.idCard, "Head")).toEqual(gone);
    expect(await actions.sa_stepTrack(lockedHand, 1)).toEqual(gone);

    const notYours = { ok: false, error: "That card is not yours to change." };
    await asOther(async () => {
      expect(await actions.sa_setCardSelected(kit.card.A, true)).toEqual(notYours);
      expect(await actions.sa_setCardSlot(kit.card.A, "Head")).toEqual(notYours);
      expect(await actions.sa_stepTrack(kit.hand.idHand, 1)).toEqual({
        ok: false,
        error: NOT_YOURS,
      });
    });

    const [pile] = await db
      .insert(tables.cards)
      .values({ idDeckCard: kit.deckCard("A"), idStory: myStory, idHand: null })
      .returning({ idCard: tables.cards.idCard });
    const notHand = { ok: false, error: "That card is not in a hand." };
    expect(await actions.sa_setCardSelected(pile.idCard, true)).toEqual(notHand);
    expect(await actions.sa_setCardSlot(pile.idCard, "Head")).toEqual(notHand);
    expect(await kit.on()).toEqual([]);
  });

  // ---- Hands made from a hand template ----------------------------------

  // A template of the kit's deck, which the kit's hand is then made to follow.
  async function follow(
    kit: Awaited<ReturnType<typeof activeKit>>,
    template: { name?: string; idHandType?: number; slots?: string[] } = {},
  ) {
    const [{ idHandTemplate }] = await db
      .insert(tables.handTemplates)
      .values({
        idDeck: kit.hand.idDeck!,
        name: template.name ?? kit.hand.name,
        idHandType: template.idHandType ?? -1,
        slots: template.slots ?? [],
      })
      .returning({ idHandTemplate: tables.handTemplates.idHandTemplate });
    await db
      .update(tables.hands)
      .set({ idHandTemplate })
      .where(eq(tables.hands.idHand, kit.hand.idHand));
    return idHandTemplate;
  }

  it("sa_saveHand gives a template's hand a layout of its own, which the template then leaves", async () => {
    const { followTemplates } = await import("@/db/hand-writes");
    const kit = await activeKit("grid");
    const idHandTemplate = await follow(kit);
    // Only the layout is taken: the name and deck stay the template's.
    const saved = await actions.sa_saveHand({
      owner: { idElement: myElement },
      idHand: kit.hand.idHand,
      ...fields("Fixture renamed", { idDeck: null, layout: "stack" }),
    });
    expect(saved).toMatchObject({
      ok: true,
      hand: {
        name: kit.hand.name,
        idDeck: kit.hand.idDeck,
        layout: "stack",
        state: "closed",
        template: { idHandTemplate, layout: "grid" },
      },
    });

    // The template renamed and made a Row: the name follows, the layout stays.
    const rewrite = async (idHandType: number) => {
      await db
        .update(tables.handTemplates)
        .set({ name: "Fixture template", idHandType })
        .where(eq(tables.handTemplates.idHandTemplate, idHandTemplate));
      await db.transaction((tx) => followTemplates(tx, owner, myStory, [idHandTemplate]));
      return (await actions.sa_listHands({ idElement: myElement }))?.find(
        (hand) => hand.idHand === kit.hand.idHand,
      );
    };
    expect(await rewrite(-2)).toMatchObject({ name: "Fixture template", layout: "stack" });

    // Given the template's layout again, it follows the template's again.
    await actions.sa_saveHand({
      owner: { idElement: myElement },
      idHand: kit.hand.idHand,
      ...fields("Fixture template", { idDeck: kit.hand.idDeck, layout: "block" }),
    });
    expect(await rewrite(-1)).toMatchObject({ layout: "grid" });
  });

  it("sa_listHands answers a template-made hand's template", async () => {
    const kit = await activeKit("grid");
    const idHandTemplate = await follow(kit, { name: "Spells" });
    const listed = await actions.sa_listHands({ idElement: myElement });
    expect(listed?.find((hand) => hand.idHand === kit.hand.idHand)?.template).toEqual({
      idHandTemplate,
      name: "Spells",
      layout: "grid",
    });
    const ordinary = await make({ idElement: myElement }, "Fixture ordinary");
    expect(ordinary.template).toBeNull();
  });

  it("followTemplates rewrites the following hands as their own save would", async () => {
    const { followTemplates } = await import("@/db/hand-writes");
    const kit = await activeKit("character");
    const idHandTemplate = await follow(kit, {
      name: "Kit",
      idHandType: -4,
      slots: ["Head", "Hand"],
    });
    await db
      .update(tables.hands)
      .set({ slots: ["Head", "Hand"] })
      .where(eq(tables.hands.idHand, kit.hand.idHand));
    await setCard(kit.card.A, { slot: "Hand" });
    await setCard(kit.card.B, { isSelected: true });

    const rewrite = async (set: { idHandType: number; slots: string[] }) => {
      await db
        .update(tables.handTemplates)
        .set(set)
        .where(eq(tables.handTemplates.idHandTemplate, idHandTemplate));
      await db.transaction((tx) => followTemplates(tx, owner, myStory, [idHandTemplate]));
    };

    await rewrite({ idHandType: -4, slots: ["Head"] });
    const [hand] = await db
      .select({ slots: tables.hands.slots, name: tables.hands.name })
      .from(tables.hands)
      .where(eq(tables.hands.idHand, kit.hand.idHand));
    expect(hand).toEqual({ slots: ["Head"], name: "Kit" });
    expect(await kit.slots()).toEqual({ A: null, B: null, C: null, X: null });
    expect(await kit.on()).toEqual(["B"]);

    await rewrite({ idHandType: -5, slots: [] });
    expect(await kit.on()).toEqual([]);
    expect(await cardsOf(kit.hand.idHand)).toHaveLength(4);
  });

  // ---- Giving an element a hand from a template -------------------------

  let freshElements = 0;
  async function freshElement() {
    const [row] = await db
      .insert(tables.elements)
      .values({
        idStory: myStory,
        kind: "PERSON",
        name: `Fixture template holder ${freshElements++}`,
        idCreatedByUser: owner,
      })
      .returning({ id: tables.elements.idElement });
    return row.id;
  }

  /** A Standard deck of my story with `count` cards and one template on it. */
  async function templatedDeck(
    name: string,
    count: number,
    template: { name: string; idHandType?: number; startingDraw?: number },
  ) {
    const [d] = await db
      .insert(tables.decks)
      .values({ idStory: myStory, name, kind: "STANDARD" })
      .returning({ idDeck: tables.decks.idDeck });
    if (count > 0)
      await db
        .insert(tables.deckCards)
        .values(
          Array.from({ length: count }, (_, at) => ({ idDeck: d.idDeck, title: `${name} ${at}` })),
        );
    const [t] = await db
      .insert(tables.handTemplates)
      .values({ idDeck: d.idDeck, ...template })
      .returning({ id: tables.handTemplates.idHandTemplate });
    return { idDeck: d.idDeck, idHandTemplate: t.id };
  }

  /** A design with a "Spells" template (Select, 3 starting cards) and ten cards, copied into my story. */
  async function spellsCopy() {
    const [design] = await db
      .insert(tables.deckDesigns)
      .values({ name: "Fixture Basic Spells", kind: "STANDARD" })
      .returning({ idDeckDesign: tables.deckDesigns.idDeckDesign });
    designs.push(design.idDeckDesign);
    await db.insert(tables.cardDesigns).values(
      Array.from({ length: 10 }, (_, at) => ({
        idDeckDesign: design.idDeckDesign,
        title: `Spell ${at}`,
      })),
    );
    const [designSpells] = await db
      .insert(tables.handTemplates)
      .values({
        idDeckDesign: design.idDeckDesign,
        name: "Spells",
        idHandType: -5,
        startingDraw: 3,
      })
      .returning({ id: tables.handTemplates.idHandTemplate });
    const added = await decksActions.sa_addDeck(myStory, design.idDeckDesign);
    if (!added.ok) throw new Error(added.error);
    const [copied] = await db
      .select({ id: tables.handTemplates.idHandTemplate })
      .from(tables.handTemplates)
      .where(eq(tables.handTemplates.idDeck, added.idDeck));
    return { idDeck: added.idDeck, spells: copied.id, designSpells: designSpells.id };
  }

  it("offers each deck's templates the element does not have", async () => {
    const copy = await spellsCopy();
    const loot = await templatedDeck("Fixture Loot", 0, { name: "Coins" });
    const holder = await freshElement();
    const mine = (choices: Awaited<ReturnType<typeof actions.sa_listHandTemplateChoices>>) =>
      (choices ?? [])
        .filter((choice) => [copy.idDeck, loot.idDeck].includes(choice.idDeck))
        .map((choice) => ({
          deckName: choice.deckName,
          templates: choice.templates.map((template) => template.name),
        }));

    expect(mine(await actions.sa_listHandTemplateChoices({ idElement: holder }))).toEqual([
      { deckName: "Fixture Basic Spells", templates: ["Spells"] },
      { deckName: "Fixture Loot", templates: ["Coins"] },
    ]);
    expect((await actions.sa_addHandFromTemplate({ idElement: holder }, copy.spells)).ok).toBe(
      true,
    );
    expect(mine(await actions.sa_listHandTemplateChoices({ idElement: holder }))).toEqual([
      { deckName: "Fixture Loot", templates: ["Coins"] },
    ]);
  });

  it("makes the hand from the template and deals its starting cards", async () => {
    const copy = await spellsCopy();
    const holder = await freshElement();
    const made = await actions.sa_addHandFromTemplate({ idElement: holder }, copy.spells);
    if (!made.ok) throw new Error(made.error);
    expect(made.hand).toMatchObject({
      name: "Spells",
      layout: "select",
      idDeck: copy.idDeck,
      owner: { idElement: holder },
      template: { idHandTemplate: copy.spells, name: "Spells" },
    });
    expect(made.hand.cards).toHaveLength(3);
    expect([made.drawn, made.short]).toEqual([3, 0]);
  });

  it("a deck that runs short deals what it has", async () => {
    const few = await templatedDeck("Fixture Few", 2, { name: "Few", startingDraw: 5 });
    const made = await actions.sa_addHandFromTemplate(
      { idElement: await freshElement() },
      few.idHandTemplate,
    );
    expect(made.ok && [made.hand.cards.length, made.drawn, made.short]).toEqual([2, 2, 3]);

    const none = await templatedDeck("Fixture Empty", 0, { name: "Empty", startingDraw: 2 });
    const empty = await actions.sa_addHandFromTemplate(
      { idElement: await freshElement() },
      none.idHandTemplate,
    );
    expect(empty.ok && [empty.hand.cards.length, empty.drawn, empty.short]).toEqual([0, 0, 2]);
  });

  it("the same template twice is refused", async () => {
    const deck = await templatedDeck("Fixture Twice", 4, { name: "Twice", startingDraw: 1 });
    const holder = await freshElement();
    const [first, second] = await Promise.all([
      actions.sa_addHandFromTemplate({ idElement: holder }, deck.idHandTemplate),
      actions.sa_addHandFromTemplate({ idElement: holder }, deck.idHandTemplate),
    ]);
    expect([first.ok, second.ok].sort()).toEqual([false, true]);
    const again = await actions.sa_addHandFromTemplate({ idElement: holder }, deck.idHandTemplate);
    expect(again.ok).toBe(false);
    const made = await db
      .select({ id: tables.hands.idHand })
      .from(tables.hands)
      .where(eq(tables.hands.idElement, holder));
    expect(made).toHaveLength(1);
  });

  it("refuses a design's template, another story's template, an element of another story, and a scene element owner", async () => {
    const copy = await spellsCopy();
    const [theirs] = await db
      .insert(tables.handTemplates)
      .values({ idDeck: foreignDeck, name: "Theirs" })
      .returning({ id: tables.handTemplates.idHandTemplate });
    const holder = await freshElement();

    for (const idHandTemplate of [copy.designSpells, theirs.id]) {
      expect((await actions.sa_addHandFromTemplate({ idElement: holder }, idHandTemplate)).ok).toBe(
        false,
      );
    }
    expect(
      (await actions.sa_addHandFromTemplate({ idElement: theirElement }, copy.spells)).ok,
    ).toBe(false);
    const sceneOwner = { idSceneElement: openCopy } as unknown as { idElement: number };
    expect((await actions.sa_addHandFromTemplate(sceneOwner, copy.spells)).ok).toBe(false);
    expect(await actions.sa_listHandTemplateChoices({ idSceneElement: openCopy })).toBeNull();
    expect(
      await asOther(() => actions.sa_listHandTemplateChoices({ idElement: holder })),
    ).toBeNull();
    const made = await db
      .select({ id: tables.hands.idHand })
      .from(tables.hands)
      .where(eq(tables.hands.idElement, holder));
    expect(made).toEqual([]);
  });

  // A template save in flight, as its action holds it: the story FOR SHARE,
  // the deck FOR UPDATE, the template written, not yet committed; an add from
  // that template started meanwhile, which waits for the save to commit.
  async function addDuringTemplateWrite(
    deck: { idDeck: number; idHandTemplate: number },
    write: (tx: Parameters<Parameters<Db["transaction"]>[0]>[0]) => Promise<unknown>,
  ) {
    const holder = await freshElement();
    let adding!: ReturnType<typeof actions.sa_addHandFromTemplate>;
    await db.transaction(async (tx) => {
      await tx.execute(sql`select 1 from stories where id_story = ${myStory} for share`);
      await tx.execute(sql`select 1 from decks where id_deck = ${deck.idDeck} for update`);
      await write(tx);
      adding = actions.sa_addHandFromTemplate({ idElement: holder }, deck.idHandTemplate);
      // Long enough for the add to read the template and reach the deck's lock.
      await delay(300);
    });
    return adding;
  }

  it("a hand made while its template is being saved takes the template as saved", async () => {
    const deck = await templatedDeck("Fixture Racing", 3, { name: "Before" });
    const made = await addDuringTemplateWrite(deck, (tx) =>
      tx
        .update(tables.handTemplates)
        .set({ name: "After", idHandType: -5 })
        .where(eq(tables.handTemplates.idHandTemplate, deck.idHandTemplate)),
    );
    expect(made.ok && [made.hand.name, made.hand.layout]).toEqual(["After", "select"]);
  });

  it("a hand asked for while its template is being deleted is refused, not an error", async () => {
    const deck = await templatedDeck("Fixture Vanishing", 3, { name: "Gone" });
    const made = await addDuringTemplateWrite(deck, (tx) =>
      tx
        .delete(tables.handTemplates)
        .where(eq(tables.handTemplates.idHandTemplate, deck.idHandTemplate)),
    );
    expect(made.ok).toBe(false);
  });
});
