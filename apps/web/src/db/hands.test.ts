// Integration test against the real database, skipped when DATABASE_URL is
// unset. Who may touch a hand, a hand read with its cards, and what is left in
// a story's deck, on a system, three stories (two of mine and another
// storyteller's), an element each and a scene copy of mine, all removed in
// `after`. The decks are my story's own: three made from nothing, and two
// copies of one design, which deal and pile apart (Review Focus 1 of the deck
// designs plan). Hands and cards are inserted straight into their tables.
import { after, before, it } from "node:test";
import { expect } from "expect";
import { eq, inArray, sql } from "drizzle-orm";
import { SCENE_LOCKED_STATUS } from "@/lib/status";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";

const OWNER_EMAIL = "hands-db@example.test";
const OTHER_EMAIL = "hands-db-other@example.test";

let db: Db;
let tables: Tables;
let hands: typeof import("./hands");
let access: typeof import("./story-access");

let owner = "";
let other = "";
let idSystem = 0;
let myStory = 0;
let secondStory = 0;
let theirStory = 0;
let myElement = 0;
let theirElement = 0;
let idScene = 0;
let idLockedScene = 0;
let openCopy = 0;
let lockedCopy = 0;

let standardDeck = 0;
let supplyDeck = 0;
let unlimitedDeck = 0;
let standardCard = 0;
let supplyCard = 0;
let unlimitedCard = 0;
let idDesign = 0;
let copyA = 0;
let copyB = 0;
let shieldA = 0;
let shieldB = 0;

let handOnElement = 0;
let handOnCopy = 0;
let handOnLockedCopy = 0;
let theirHand = 0;
let cardInHand = 0;
let cardInDiscard = 0;

describeWithDb("hand access and reads", { email: OWNER_EMAIL }, (suite) => {
  before(async () => {
    ({ db, tables } = suite);
    owner = suite.testUser;
    other = await suite.makeUser(OTHER_EMAIL);
    hands = await import("./hands");
    access = await import("./story-access");

    const [system] = await db
      .insert(tables.systems)
      .values({ systemName: "Fixture Hands Db" })
      .returning({ idSystem: tables.systems.idSystem });
    idSystem = system.idSystem;
    const stories = await db
      .insert(tables.stories)
      .values([
        { title: "Fixture hands db — mine", idSystem, idCreatedByUser: owner },
        {
          title: "Fixture hands db — mine too",
          idSystem,
          idCreatedByUser: owner,
        },
        {
          title: "Fixture hands db — theirs",
          idSystem,
          idCreatedByUser: other,
        },
      ])
      .returning({
        idStory: tables.stories.idStory,
        title: tables.stories.title,
      });
    const idOf = (title: string) =>
      stories.find((s) => s.title === title)!.idStory;
    myStory = idOf("Fixture hands db — mine");
    secondStory = idOf("Fixture hands db — mine too");
    theirStory = idOf("Fixture hands db — theirs");

    const elements = await db
      .insert(tables.elements)
      .values([
        {
          idStory: myStory,
          kind: "PERSON",
          name: "Fixture Hands Mine",
          idCreatedByUser: owner,
        },
        {
          idStory: theirStory,
          kind: "PERSON",
          name: "Fixture Hands Theirs",
          idCreatedByUser: other,
        },
      ])
      .returning({
        idElement: tables.elements.idElement,
        idStory: tables.elements.idStory,
      });
    myElement = elements.find((e) => e.idStory === myStory)!.idElement;
    theirElement = elements.find((e) => e.idStory === theirStory)!.idElement;

    const scenes = await db
      .insert(tables.storyScenes)
      .values([
        {
          idStory: myStory,
          sceneTitle: "Fixture hands open",
          idCreatedByUser: owner,
        },
        {
          idStory: myStory,
          sceneTitle: "Fixture hands locked",
          status: SCENE_LOCKED_STATUS,
          idCreatedByUser: owner,
        },
      ])
      .returning({
        idStoryScene: tables.storyScenes.idStoryScene,
        sceneTitle: tables.storyScenes.sceneTitle,
      });
    idScene = scenes.find(
      (s) => s.sceneTitle === "Fixture hands open",
    )!.idStoryScene;
    idLockedScene = scenes.find(
      (s) => s.sceneTitle === "Fixture hands locked",
    )!.idStoryScene;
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
    lockedCopy = links.find(
      (l) => l.idStoryScene === idLockedScene,
    )!.idSceneElement;

    const deckRows = await db
      .insert(tables.decks)
      .values([
        {
          idStory: myStory,
          name: "Fixture Hands Standard",
          kind: "STANDARD",
        },
        { idStory: myStory, name: "Fixture Hands Supply", kind: "SUPPLY" },
        {
          idStory: myStory,
          name: "Fixture Hands Unlimited",
          kind: "SUPPLY",
          statBlockNeeds: [{ idSystem, group: "stats" }],
        },
      ])
      .returning({ idDeck: tables.decks.idDeck, name: tables.decks.name });
    const deckOf = (name: string) =>
      deckRows.find((d) => d.name === name)!.idDeck;
    standardDeck = deckOf("Fixture Hands Standard");
    supplyDeck = deckOf("Fixture Hands Supply");
    unlimitedDeck = deckOf("Fixture Hands Unlimited");
    const deckCards = await db
      .insert(tables.deckCards)
      .values([
        { idDeck: standardDeck, title: "Fixture Sword", copies: 5 },
        {
          idDeck: supplyDeck,
          title: "Fixture Arrow",
          copies: 3,
          tags: ["ammo"],
        },
        { idDeck: unlimitedDeck, title: "Fixture Coin", copies: null },
      ])
      .returning({
        idDeckCard: tables.deckCards.idDeckCard,
        title: tables.deckCards.title,
      });
    const cardOf = (title: string) =>
      deckCards.find((c) => c.title === title)!.idDeckCard;
    standardCard = cardOf("Fixture Sword");
    supplyCard = cardOf("Fixture Arrow");
    unlimitedCard = cardOf("Fixture Coin");

    // A Standard design of one card, copied into my story twice by the one
    // copy routine, as two Add a deck choices of it would be.
    const [design] = await db
      .insert(tables.deckStocks)
      .values({ name: "Fixture Hands Design", kind: "STANDARD" })
      .returning({ idDeckStock: tables.deckStocks.idDeckStock });
    idDesign = design.idDeckStock;
    await db
      .insert(tables.cardStocks)
      .values({ idDeckStock: idDesign, title: "Fixture Shield" });
    const copy = async () => {
      const { rows } = await db.execute<{ id_deck: number }>(
        sql`select instantiate_deck_stock(${idDesign}::integer, ${myStory}::integer, ${owner}::uuid) as id_deck`,
      );
      return rows[0].id_deck;
    };
    copyA = await copy();
    copyB = await copy();
    const shields = await db
      .select({
        idDeck: tables.deckCards.idDeck,
        idDeckCard: tables.deckCards.idDeckCard,
      })
      .from(tables.deckCards)
      .where(inArray(tables.deckCards.idDeck, [copyA, copyB]));
    shieldA = shields.find((c) => c.idDeck === copyA)!.idDeckCard;
    shieldB = shields.find((c) => c.idDeck === copyB)!.idDeckCard;

    const handRows = await db
      .insert(tables.hands)
      .values([
        {
          idStory: myStory,
          name: "Fixture on element",
          idElement: myElement,
          idHandType: -8,
        },
        {
          idStory: myStory,
          name: "Fixture on copy",
          idSceneElement: openCopy,
          idHandType: -1,
        },
        {
          idStory: myStory,
          name: "Fixture on locked copy",
          idSceneElement: lockedCopy,
        },
        {
          idStory: theirStory,
          name: "Fixture theirs",
          idElement: theirElement,
        },
      ])
      .returning({ idHand: tables.hands.idHand, name: tables.hands.name });
    const handOf = (name: string) =>
      handRows.find((h) => h.name === name)!.idHand;
    handOnElement = handOf("Fixture on element");
    handOnCopy = handOf("Fixture on copy");
    handOnLockedCopy = handOf("Fixture on locked copy");
    theirHand = handOf("Fixture theirs");
  });

  after(async () => {
    if (!db) return;
    const storyIds = [myStory, secondStory, theirStory];
    await db
      .delete(tables.cards)
      .where(inArray(tables.cards.idStory, storyIds));
    await db
      .delete(tables.hands)
      .where(inArray(tables.hands.idStory, storyIds));
    // The decks take their deck cards with them.
    await db.delete(tables.decks).where(inArray(tables.decks.idStory, storyIds));
    if (idDesign)
      await db
        .delete(tables.deckStocks)
        .where(eq(tables.deckStocks.idDeckStock, idDesign));
    await db
      .delete(tables.sceneElements)
      .where(
        inArray(tables.sceneElements.idSceneElement, [openCopy, lockedCopy]),
      );
    await db
      .delete(tables.storyScenes)
      .where(inArray(tables.storyScenes.idStory, storyIds));
    await db
      .delete(tables.elements)
      .where(inArray(tables.elements.idStory, storyIds));
    await db
      .delete(tables.stories)
      .where(inArray(tables.stories.idStory, storyIds));
    await db
      .delete(tables.systems)
      .where(eq(tables.systems.idSystem, idSystem));
  });

  it("lets a storyteller touch the hands of their own element", async () => {
    expect(
      await access.handOwnerAccess(owner, { idElement: myElement }),
    ).toEqual({
      idStory: myStory,
      canEdit: true,
    });
  });

  it("answers null for another storyteller's element", async () => {
    expect(
      await access.handOwnerAccess(owner, { idElement: theirElement }),
    ).toBeNull();
    expect(
      await access.handOwnerAccess(other, { idElement: myElement }),
    ).toBeNull();
  });

  it("lets a scene copy be read in a complete scene but not changed", async () => {
    expect(
      await access.handOwnerAccess(owner, { idSceneElement: openCopy }),
    ).toEqual({
      idStory: myStory,
      canEdit: true,
    });
    expect(
      await access.handOwnerAccess(owner, { idSceneElement: lockedCopy }),
    ).toEqual({
      idStory: myStory,
      canEdit: false,
    });
    expect(
      await access.handOwnerAccess(other, { idSceneElement: openCopy }),
    ).toBeNull();
  });

  it("finds a hand through its owner", async () => {
    expect(await access.ownedHand(owner, handOnElement)).toEqual({
      idHand: handOnElement,
      idStory: myStory,
      canEdit: true,
      owner: { idElement: myElement },
    });
    expect(await access.ownedHand(owner, handOnLockedCopy)).toMatchObject({
      canEdit: false,
      owner: { idSceneElement: lockedCopy },
    });
    expect(await access.ownedHand(owner, theirHand)).toBeNull();
    expect(await access.ownedHand(owner, -1)).toBeNull();
  });

  it("finds a card through its hand, or through its story in the discard pile", async () => {
    const [inHand] = await db
      .insert(tables.cards)
      .values({
        idDeckCard: standardCard,
        idStory: myStory,
        idHand: handOnLockedCopy,
      })
      .returning({ idCard: tables.cards.idCard });
    const [discarded] = await db
      .insert(tables.cards)
      .values({ idDeckCard: supplyCard, idStory: myStory })
      .returning({ idCard: tables.cards.idCard });
    cardInHand = inHand.idCard;
    cardInDiscard = discarded.idCard;

    expect(await access.ownedCard(owner, cardInHand)).toEqual({
      idCard: cardInHand,
      idHand: handOnLockedCopy,
      idStory: myStory,
      canEdit: false,
    });
    expect(await access.ownedCard(owner, cardInDiscard)).toEqual({
      idCard: cardInDiscard,
      idHand: null,
      idStory: myStory,
      canEdit: true,
    });
    expect(await access.ownedCard(other, cardInHand)).toBeNull();
    expect(await access.ownedCard(other, cardInDiscard)).toBeNull();
  });

  it("finds a deck card through its deck's story", async () => {
    expect(await access.ownedDeckCard(owner, shieldB)).toEqual({
      idDeckCard: shieldB,
      idDeck: copyB,
      idStory: myStory,
    });
    expect(await access.ownedDeckCard(other, shieldB)).toBeNull();
    expect(await access.ownedDeckCard(owner, -1)).toBeNull();
  });

  it("counts what is left of a standard card in its own copy of a design only", async () => {
    const [dealt] = await db
      .insert(tables.cards)
      .values({ idDeckCard: shieldA, idStory: myStory })
      .returning({ idCard: tables.cards.idCard });
    expect(await hands.deckCardsLeft(myStory, copyA)).toEqual([
      { idDeckCard: shieldA, left: 0, tags: [] },
    ]);
    // The other copy of the design is a deck of its own, its shield untouched.
    expect(await hands.deckCardsLeft(myStory, copyB)).toEqual([
      { idDeckCard: shieldB, left: 1, tags: [] },
    ]);
    // Taken back out, the copy is there again.
    await db.delete(tables.cards).where(eq(tables.cards.idCard, dealt.idCard));
    expect(await hands.deckCardsLeft(myStory, copyA)).toEqual([
      { idDeckCard: shieldA, left: 1, tags: [] },
    ]);
    // The sword dealt in the test before is out of my standard deck.
    expect(await hands.deckCardsLeft(myStory, standardDeck)).toEqual([
      { idDeckCard: standardCard, left: 0, tags: [] },
    ]);
  });

  it("counts a supply card's copies, and null where it is unlimited", async () => {
    // One arrow already lies in myStory's discard pile.
    expect(await hands.deckCardsLeft(myStory, supplyDeck)).toEqual([
      { idDeckCard: supplyCard, left: 2, tags: ["ammo"] },
    ]);
    expect(await hands.deckCardsLeft(myStory, unlimitedDeck)).toEqual([
      { idDeckCard: unlimitedCard, left: null, tags: [] },
    ]);
  });

  it("counts nothing of a deck asked for as another story's", async () => {
    expect(await hands.deckCardsLeft(secondStory, supplyDeck)).toEqual([]);
    expect(await hands.deckCardsLeft(theirStory, standardDeck)).toEqual([]);
  });

  it("counts inside the caller's transaction", async () => {
    // A deal counts under its own locks, so it sees its own uncommitted cards.
    const ROLLBACK = new Error("rollback");
    let inside: unknown;
    try {
      await db.transaction(async (tx) => {
        await tx
          .insert(tables.cards)
          .values({ idDeckCard: supplyCard, idStory: myStory });
        inside = await hands.deckCardsLeft(myStory, supplyDeck, tx);
        throw ROLLBACK;
      });
    } catch (error) {
      if (error !== ROLLBACK) throw error;
    }
    expect(inside).toEqual([
      { idDeckCard: supplyCard, left: 1, tags: ["ammo"] },
    ]);
    expect(await hands.deckCardsLeft(myStory, supplyDeck)).toEqual([
      { idDeckCard: supplyCard, left: 2, tags: ["ammo"] },
    ]);
  });

  it("counts a deck's piles", async () => {
    expect(await hands.deckPiles(myStory, standardDeck)).toEqual({
      inDeck: 0,
      inHands: 1,
      discard: 0,
    });
    expect(await hands.deckPiles(myStory, supplyDeck)).toEqual({
      inDeck: 2,
      inHands: 0,
      discard: 1,
    });
    expect(await hands.deckPiles(myStory, unlimitedDeck)).toEqual({
      inDeck: null,
      inHands: 0,
      discard: 0,
    });
    // A deck is one story's: asked for as another's, it has nothing in it.
    expect(await hands.deckPiles(theirStory, supplyDeck)).toEqual({
      inDeck: 0,
      inHands: 0,
      discard: 0,
    });
  });

  it("keeps two copies of one design in separate piles and discard piles", async () => {
    const [pileA, handA] = await db
      .insert(tables.cards)
      .values([
        { idDeckCard: shieldA, idStory: myStory },
        { idDeckCard: shieldB, idStory: myStory, idHand: handOnLockedCopy },
      ])
      .returning({ idCard: tables.cards.idCard });
    try {
      expect(await hands.deckPiles(myStory, copyA)).toEqual({
        inDeck: 0,
        inHands: 0,
        discard: 1,
      });
      expect(await hands.deckPiles(myStory, copyB)).toEqual({
        inDeck: 0,
        inHands: 1,
        discard: 0,
      });
      expect(
        (await hands.deckDiscard(myStory, copyA)).map((c) => [c.idCard, c.id]),
      ).toEqual([[pileA.idCard, shieldA]]);
      expect(await hands.deckDiscard(myStory, copyB)).toEqual([]);
      // Another story's discard pile of the deck is no pile at all.
      expect(await hands.deckDiscard(theirStory, copyA)).toEqual([]);
    } finally {
      await db
        .delete(tables.cards)
        .where(inArray(tables.cards.idCard, [pileA.idCard, handA.idCard]));
    }
  });

  it("reads a discarded card as its deck card, with what the dealt copy has done", async () => {
    const [discarded] = await db
      .select({ idCard: tables.cards.idCard })
      .from(tables.cards)
      .where(eq(tables.cards.idDeckCard, supplyCard));
    const pile = await hands.deckDiscard(myStory, supplyDeck);
    expect(pile).toEqual([
      expect.objectContaining({
        id: supplyCard,
        idDeck: supplyDeck,
        idCard: discarded.idCard,
        title: "Fixture Arrow",
        tags: ["ammo"],
        isTapped: false,
        counter: null,
        coverUrl: null,
      }),
    ]);
    expect(pile[0]).not.toHaveProperty("idHand");
  });

  it("a dealt card carries its deck card's rolls", async () => {
    const rolls = [{ label: "Shoot", dice: "1d6", stat: "stats.str" }];
    await db
      .update(tables.deckCards)
      .set({ rolls })
      .where(eq(tables.deckCards.idDeckCard, supplyCard));
    try {
      const pile = await hands.deckDiscard(myStory, supplyDeck);
      expect(pile[0].rolls).toEqual(rolls);
    } finally {
      await db
        .update(tables.deckCards)
        .set({ rolls: [] })
        .where(eq(tables.deckCards.idDeckCard, supplyCard));
    }
  });

  it("reads a hand with its layout, cards and every deck they come from", async () => {
    await db
      .update(tables.hands)
      .set({ idDeck: supplyDeck })
      .where(eq(tables.hands.idHand, handOnElement));
    await db.insert(tables.cards).values([
      {
        idDeckCard: supplyCard,
        idStory: myStory,
        idHand: handOnElement,
        counter: null,
      },
      {
        idDeckCard: unlimitedCard,
        idStory: myStory,
        idHand: handOnElement,
        isTapped: true,
      },
    ]);
    const hand = await hands.readHand(handOnElement, true);
    expect(hand).toMatchObject({
      idHand: handOnElement,
      idStory: myStory,
      owner: { idElement: myElement },
      name: "Fixture on element",
      layout: "stack",
      idDeck: supplyDeck,
      canEdit: true,
    });
    expect(hand!.cards.map((c) => c.title).sort()).toEqual([
      "Fixture Arrow",
      "Fixture Coin",
    ]);
    expect(hand!.cards.find((c) => c.title === "Fixture Coin")).toMatchObject({
      id: unlimitedCard,
      isTapped: true,
      counter: null,
      idDeck: unlimitedDeck,
    });
    expect(hand!.decks.map((d) => d.idDeck).sort()).toEqual(
      [supplyDeck, unlimitedDeck].sort(),
    );
    expect(hand!.decks[0]).toMatchObject({
      kind: "SUPPLY",
      spentReturnsDirectly: false,
    });
    expect(hand!.decks[0].order).toMatchObject({ sortColumn: "title" });
    expect(
      hand!.decks.map((d) => [d.idDeck, d.statBlockNeeds]).sort(),
    ).toEqual(
      [
        [supplyDeck, []],
        [unlimitedDeck, [{ idSystem, group: "stats" }]],
      ].sort(),
    );
  });

  it("reads a home deck even when no card of it is in the hand", async () => {
    await db
      .update(tables.hands)
      .set({ idDeck: standardDeck })
      .where(eq(tables.hands.idHand, handOnCopy));
    const hand = await hands.readHand(handOnCopy, false);
    expect(hand).toMatchObject({ layout: "grid", cards: [], canEdit: false });
    expect(hand!.decks.map((d) => d.idDeck)).toEqual([standardDeck]);
    expect(await hands.readHand(-1, true)).toBeNull();
  });

  it("reads a hand's slots, and a card's selection and slot", async () => {
    // Only a selectable deck card may be dealt selected.
    await db
      .update(tables.deckCards)
      .set({ isSelectable: true })
      .where(eq(tables.deckCards.idDeckCard, unlimitedCard));
    await db
      .update(tables.hands)
      .set({ slots: ["Head", "Body"] })
      .where(eq(tables.hands.idHand, handOnCopy));
    const dealt = await db
      .insert(tables.cards)
      .values([
        {
          idDeckCard: unlimitedCard,
          idStory: myStory,
          idHand: handOnCopy,
          isSelected: true,
        },
        {
          idDeckCard: unlimitedCard,
          idStory: myStory,
          idHand: handOnCopy,
          slot: "Head",
        },
      ])
      .returning({ idCard: tables.cards.idCard });
    const [selected, slotted] = dealt.map((c) => c.idCard);
    const cardOf = (hand: Awaited<ReturnType<typeof hands.readHand>>, id: number) =>
      hand!.cards.find((c) => c.idCard === id);
    try {
      const hand = await hands.readHand(handOnCopy, true);
      expect(hand!.slots).toEqual(["Head", "Body"]);
      expect(cardOf(hand, selected)).toMatchObject({
        isSelected: true,
        slot: null,
      });
      expect(cardOf(hand, slotted)).toMatchObject({
        isSelected: false,
        slot: "Head",
      });

      // Made not selectable, the deck card keeps the copy's flag, but it no
      // longer reads as active.
      await db
        .update(tables.deckCards)
        .set({ isSelectable: false })
        .where(eq(tables.deckCards.idDeckCard, unlimitedCard));
      const after = await hands.readHand(handOnCopy, true);
      expect(cardOf(after, selected)).toMatchObject({ isSelected: false });
      const [row] = await db
        .select({ isSelected: tables.cards.isSelected })
        .from(tables.cards)
        .where(eq(tables.cards.idCard, selected));
      expect(row.isSelected).toBe(true);
    } finally {
      await db
        .delete(tables.cards)
        .where(inArray(tables.cards.idCard, [selected, slotted]));
      await db
        .update(tables.hands)
        .set({ slots: [] })
        .where(eq(tables.hands.idHand, handOnCopy));
    }
  });

  it("reads a hand inside the caller's transaction", async () => {
    await db
      .update(tables.hands)
      .set({ slots: ["Head"] })
      .where(eq(tables.hands.idHand, handOnCopy));
    const [dealt] = await db
      .insert(tables.cards)
      .values({
        idDeckCard: unlimitedCard,
        idStory: myStory,
        idHand: handOnCopy,
      })
      .returning({ idCard: tables.cards.idCard });
    const ROLLBACK = new Error("rollback");
    let inside: string | null | undefined;
    try {
      await db.transaction(async (tx) => {
        await tx
          .update(tables.cards)
          .set({ slot: "Head" })
          .where(eq(tables.cards.idCard, dealt.idCard));
        const hand = await hands.readHand(handOnCopy, true, tx);
        inside = hand!.cards.find((c) => c.idCard === dealt.idCard)?.slot;
        throw ROLLBACK;
      });
    } catch (error) {
      if (error !== ROLLBACK) throw error;
    } finally {
      const outside = await hands.readHand(handOnCopy, true);
      expect(outside!.cards.find((c) => c.idCard === dealt.idCard)?.slot).toBe(
        null,
      );
      await db
        .delete(tables.cards)
        .where(eq(tables.cards.idCard, dealt.idCard));
      await db
        .update(tables.hands)
        .set({ slots: [] })
        .where(eq(tables.hands.idHand, handOnCopy));
    }
    expect(inside).toBe("Head");
  });

  it("reads an owner's hands, oldest first", async () => {
    const [second] = await db
      .insert(tables.hands)
      .values({
        idStory: myStory,
        name: "Fixture second",
        idElement: myElement,
      })
      .returning({ idHand: tables.hands.idHand });
    const read = await hands.readHands({ idElement: myElement }, true);
    expect(read.map((h) => h.idHand)).toEqual([handOnElement, second.idHand]);
    expect(
      await hands.readHands({ idSceneElement: openCopy }, true),
    ).toHaveLength(1);
  });

  it("puts a hand with a higher sort order after a newer one", async () => {
    const [older, newer] = await db
      .insert(tables.hands)
      .values([
        {
          idStory: myStory,
          name: "Fixture sorted late",
          idSceneElement: lockedCopy,
          sortOrder: 5,
        },
        {
          idStory: myStory,
          name: "Fixture sorted early",
          idSceneElement: lockedCopy,
          sortOrder: 1,
        },
      ])
      .returning({ idHand: tables.hands.idHand });
    const read = await hands.readHands({ idSceneElement: lockedCopy }, false);
    const ids = read.map((h) => h.idHand);
    expect(ids.indexOf(newer.idHand)).toBeLessThan(ids.indexOf(older.idHand));
    expect(ids.slice(-2)).toEqual([newer.idHand, older.idHand]);
  });
});
