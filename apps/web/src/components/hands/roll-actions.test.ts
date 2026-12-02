// Integration test against the real database, skipped when DATABASE_URL is
// unset. Rolling one of a dealt card's rolls at the table with its holder's
// live stats (sa_rollCard), and which of the story template's stat blocks a
// hand's holder carries (sa_heldStatBlocks). A system whose template has a
// plain stat block and one that repeats; my story with an element carrying
// both, its copies in an open scene and in a complete one, and a bystander;
// another storyteller's story with a link of its own. The deck, its card,
// the hands and the dealt cards are put straight into their tables. All
// removed in `after`.
import { after, before, it } from "node:test";
import { expect } from "expect";
import { eq, inArray } from "drizzle-orm";
import type { RollFrom } from "@/lib/card-rolls";
import { SCENE_ELEMENT_HIDDEN } from "@/lib/scene-elements";
import type { StatBlockDefinition, StatDefinition } from "@/lib/stat-blocks";
import { SCENE_LOCKED_STATUS } from "@/lib/status";
import { describeWithDb, type Db, type Tables } from "@/test/db-suite";
import { mockPublishing, publishMocks } from "@/test/scene-fixtures";

const OWNER_EMAIL = "hand-roll-actions@example.test";
const OTHER_EMAIL = "hand-roll-actions-other@example.test";
const NOT_YOURS = "That card is not yours to roll.";

let db: Db;
let tables: Tables;
let actions: typeof import("./roll-actions");

let owner = "";
let other = "";
let idSystem = 0;
let myStory = 0;
let theirStory = 0;
let roller = 0;
let openScene = 0;
let goblin1 = 0;
let goblin2 = 0;
let bystanderLink = 0;
let lockedLink = 0;
let theirLink = 0;
let deck = 0;
let elementCard = 0;
let goblinCard = 0;
let lockedCard = 0;
let discarded = 0;
const scenes: number[] = [];

function stat(
  overrides: Partial<StatDefinition> & Pick<StatDefinition, "name">,
): StatDefinition {
  return {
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
  };
}

const statsGroup = (strRoll: string) => ({
  name: "stats",
  label: "",
  keyedBy: "",
  rollAll: false,
  canHaveMultiples: false,
  stats: [
    stat({ name: "str", label: "Strength", format: "number", roll: strRoll }),
    stat({ name: "ac", label: "AC", format: "number" }),
    stat({ name: "hd", type: "dice" }),
  ],
});

const template: StatBlockDefinition = {
  groups: [
    statsGroup("1d20"),
    {
      name: "attack",
      label: "",
      keyedBy: "weapon",
      rollAll: false,
      canHaveMultiples: false,
      stats: [stat({ name: "weapon" }), stat({ name: "damage", type: "dice" })],
    },
  ],
};

const needs = (groups: string[]) =>
  groups.map((group) => ({ idSystem, group }));

/** A roll's notation, its chat words and whether the chat has it; or the refusal. */
async function roll(idCard: number, index: number, from: RollFrom = {}) {
  const result = await actions.sa_rollCard(idCard, index, from);
  return result.ok
    ? {
        notation: result.roll.notation,
        label: result.roll.label,
        posted: result.posted,
      }
    : result;
}

describeWithDb("card roll actions", { email: OWNER_EMAIL }, (suite) => {
  const mocks = publishMocks();

  before(async () => {
    mockPublishing(mocks);
    ({ db, tables } = suite);
    owner = suite.testUser;
    other = await suite.makeUser(OTHER_EMAIL);
    actions = await import("./roll-actions");

    const [system] = await db
      .insert(tables.systems)
      .values({
        systemName: "Fixture Hand Roll Actions",
        statBlockDefinition: template,
      })
      .returning({ idSystem: tables.systems.idSystem });
    idSystem = system.idSystem;
    const stories = await db
      .insert(tables.stories)
      .values([
        {
          title: "Fixture hand rolls — mine",
          idSystem,
          idCreatedByUser: owner,
        },
        {
          title: "Fixture hand rolls — theirs",
          idSystem,
          idCreatedByUser: other,
        },
      ])
      .returning({
        idStory: tables.stories.idStory,
        owner: tables.stories.idCreatedByUser,
      });
    myStory = stories.find((s) => s.owner === owner)!.idStory;
    theirStory = stories.find((s) => s.owner === other)!.idStory;

    const elements = await db
      .insert(tables.elements)
      .values([
        {
          idStory: myStory,
          kind: "PERSON",
          name: "Fixture Roller",
          statBlocks: {
            [idSystem]: {
              stats: {
                str: { value: 3 },
                ac: { value: 5 },
                hd: { value: "2d8" },
              },
              attack: [
                { weapon: { value: "Sword" }, damage: { value: "1d8" } },
                { weapon: { value: "Bow" }, damage: { value: "1d6" } },
              ],
            },
          },
          idCreatedByUser: owner,
        },
        {
          idStory: myStory,
          kind: "PERSON",
          name: "Fixture Bystander",
          idCreatedByUser: owner,
        },
        {
          idStory: theirStory,
          kind: "PERSON",
          name: "Fixture Theirs",
          idCreatedByUser: other,
        },
      ])
      .returning({
        idElement: tables.elements.idElement,
        name: tables.elements.name,
      });
    const el = (name: string) =>
      elements.find((e) => e.name === name)!.idElement;
    roller = el("Fixture Roller");
    const bystander = el("Fixture Bystander");

    const made = await db
      .insert(tables.storyScenes)
      .values([
        {
          idStory: myStory,
          sceneTitle: "Fixture rolls open",
          idCreatedByUser: owner,
        },
        {
          idStory: myStory,
          sceneTitle: "Fixture rolls complete",
          status: SCENE_LOCKED_STATUS,
          idCreatedByUser: owner,
        },
        {
          idStory: theirStory,
          sceneTitle: "Fixture rolls theirs",
          idCreatedByUser: other,
        },
      ])
      .returning({
        idStoryScene: tables.storyScenes.idStoryScene,
        title: tables.storyScenes.sceneTitle,
      });
    const scene = (title: string) =>
      made.find((s) => s.title === title)!.idStoryScene;
    scenes.push(...made.map((s) => s.idStoryScene));
    openScene = scene("Fixture rolls open");

    const goblin = (label: string, str: number) => ({
      idStoryScene: openScene,
      idElement: roller,
      label,
      elementShowing: "label",
      statBlocks: { [idSystem]: { stats: { str: { value: str } } } },
      idCreatedByUser: owner,
    });
    const links = await db
      .insert(tables.sceneElements)
      .values([
        goblin("Goblin 1", 5),
        goblin("Goblin 2", 7),
        {
          idStoryScene: openScene,
          idElement: bystander,
          idCreatedByUser: owner,
        },
        {
          idStoryScene: scene("Fixture rolls complete"),
          idElement: roller,
          idCreatedByUser: owner,
        },
        {
          idStoryScene: scene("Fixture rolls theirs"),
          idElement: el("Fixture Theirs"),
          idCreatedByUser: other,
        },
      ])
      .returning({
        idSceneElement: tables.sceneElements.idSceneElement,
        idStoryScene: tables.sceneElements.idStoryScene,
        idElement: tables.sceneElements.idElement,
        label: tables.sceneElements.label,
      });
    const link = (match: (l: (typeof links)[number]) => boolean) =>
      links.find(match)!.idSceneElement;
    goblin1 = link((l) => l.label === "Goblin 1");
    goblin2 = link((l) => l.label === "Goblin 2");
    bystanderLink = link((l) => l.idElement === bystander);
    lockedLink = link(
      (l) => l.idStoryScene === scene("Fixture rolls complete"),
    );
    theirLink = link((l) => l.idStoryScene === scene("Fixture rolls theirs"));

    const [madeDeck] = await db
      .insert(tables.decks)
      .values({
        idStory: myStory,
        name: "Fixture Roll Deck",
        kind: "SUPPLY",
        statBlockNeeds: needs(["stats", "attack"]),
      })
      .returning({ idDeck: tables.decks.idDeck });
    deck = madeDeck.idDeck;
    const [fireball] = await db
      .insert(tables.deckCards)
      .values({
        idDeck: deck,
        title: "Fireball",
        rolls: [
          { label: "Damage", dice: "2d6", stat: "stats.str" },
          { label: "Hit dice", dice: "", stat: "stats.hd" },
          { label: "Strike", dice: "1d4", stat: "attack.damage" },
          { label: "Guard", dice: "", stat: "stats.ac" },
          { label: "Luck", dice: "1d6", stat: "stats.luck" },
          { label: "Check", dice: "", stat: "stats.str" },
        ],
      })
      .returning({ idDeckCard: tables.deckCards.idDeckCard });

    const hands = await db
      .insert(tables.hands)
      .values([
        { idStory: myStory, name: "Fixture roller hand", idElement: roller },
        {
          idStory: myStory,
          name: "Fixture goblin hand",
          idSceneElement: goblin1,
        },
        {
          idStory: myStory,
          name: "Fixture complete hand",
          idSceneElement: lockedLink,
        },
      ])
      .returning({ idHand: tables.hands.idHand, name: tables.hands.name });
    const cards = await db
      .insert(tables.cards)
      .values([
        ...hands.map((h) => ({
          idDeckCard: fireball.idDeckCard,
          idStory: myStory,
          idHand: h.idHand,
        })),
        { idDeckCard: fireball.idDeckCard, idStory: myStory, idHand: null },
      ])
      .returning({ idCard: tables.cards.idCard, idHand: tables.cards.idHand });
    const dealtTo = (name: string | null) => {
      const idHand = hands.find((h) => h.name === name)?.idHand ?? null;
      return cards.find((c) => c.idHand === idHand)!.idCard;
    };
    elementCard = dealtTo("Fixture roller hand");
    goblinCard = dealtTo("Fixture goblin hand");
    lockedCard = dealtTo("Fixture complete hand");
    discarded = dealtTo(null);
  });

  after(async () => {
    if (!db) return;
    const storyIds = [myStory, theirStory];
    await db
      .delete(tables.cards)
      .where(inArray(tables.cards.idStory, storyIds));
    await db
      .delete(tables.hands)
      .where(inArray(tables.hands.idStory, storyIds));
    // The deck takes its deck card with it.
    await db
      .delete(tables.decks)
      .where(inArray(tables.decks.idStory, storyIds));
    if (scenes.length) {
      await db
        .delete(tables.sceneElements)
        .where(inArray(tables.sceneElements.idStoryScene, scenes));
    }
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

  const asOther = async <T>(work: () => Promise<T>) => {
    suite.caller = other;
    try {
      return await work();
    } finally {
      suite.caller = owner;
    }
  };

  it("rolls an element's card with the element's own stats, under its name", async () => {
    expect(await roll(elementCard, 0)).toEqual({
      notation: "2d6+3",
      label: "for Fixture Roller: Fireball, Damage",
      posted: false,
    });
  });

  it("opened from a pill, an element's card reads that copy's live stats and speaks as its pill", async () => {
    expect(
      await roll(elementCard, 0, { idSceneElement: goblin1 }),
    ).toMatchObject({
      notation: "2d6+5",
      label: "for Goblin 1: Fireball, Damage",
    });
    expect(
      await roll(elementCard, 0, { idSceneElement: goblin2 }),
    ).toMatchObject({
      notation: "2d6+7",
      label: "for Goblin 2: Fireball, Damage",
    });
  });

  it("a scene copy's card always reads its own copy", async () => {
    expect(await roll(goblinCard, 0)).toMatchObject({
      notation: "2d6+5",
      label: "for Goblin 1: Fireball, Damage",
    });
    expect(
      await roll(goblinCard, 0, { idSceneElement: goblin2 }),
    ).toMatchObject({
      notation: "2d6+5",
      label: "for Goblin 1: Fireball, Damage",
    });
  });

  it("a scene copy's card ignores a link passed that is not its own", async () => {
    for (const idSceneElement of [bystanderLink, theirLink]) {
      expect(await roll(goblinCard, 0, { idSceneElement })).toMatchObject({
        notation: "2d6+5",
        label: "for Goblin 1: Fireball, Damage",
      });
    }
  });

  it("adds a Dice stat's dice, and a repeating stat block's from its default row", async () => {
    expect(await roll(elementCard, 1)).toMatchObject({
      notation: "2d8",
      label: "for Fixture Roller: Fireball, Hit dice",
    });
    expect(await roll(elementCard, 2)).toMatchObject({
      notation: "1d4+1d8",
      label: "for Fixture Roller: Fireball, Strike",
    });
    expect(await roll(elementCard, 5)).toMatchObject({
      notation: "1d20+3",
      label: "for Fixture Roller: Fireball, Check",
    });
  });

  it("rolls the card's dice alone for a stat the holder lacks or the deck no longer needs, and refuses when nothing is left", async () => {
    expect(await roll(goblinCard, 2)).toMatchObject({
      notation: "1d4",
      label: "for Goblin 1: Fireball, Strike (no damage)",
    });
    expect(await roll(elementCard, 4)).toMatchObject({
      notation: "1d6",
      label: "for Fixture Roller: Fireball, Luck (no luck)",
    });
    expect(await roll(goblinCard, 1)).toEqual({
      ok: false,
      error: "There is nothing to roll: no hd.",
    });
    expect(await roll(elementCard, 3)).toEqual({
      ok: false,
      error: "There is nothing to roll.",
    });

    await db
      .update(tables.decks)
      .set({ statBlockNeeds: needs(["stats"]) })
      .where(eq(tables.decks.idDeck, deck));
    try {
      expect(await roll(elementCard, 2)).toMatchObject({
        notation: "1d4",
        label: "for Fixture Roller: Fireball, Strike (no damage)",
      });
    } finally {
      await db
        .update(tables.decks)
        .set({ statBlockNeeds: needs(["stats", "attack"]) })
        .where(eq(tables.decks.idDeck, deck));
    }
  });

  it("reads the story's own copy of its template in the system's place", async () => {
    // The copy rolls Strength on a d12 and holds no attack.
    await db
      .update(tables.stories)
      .set({ statBlockDefinition: { groups: [statsGroup("1d12")] } })
      .where(eq(tables.stories.idStory, myStory));
    try {
      expect(await roll(elementCard, 5)).toMatchObject({ notation: "1d12+3" });
      expect(await roll(elementCard, 2)).toMatchObject({
        notation: "1d4",
        label: "for Fixture Roller: Fireball, Strike (no damage)",
      });
    } finally {
      await db
        .update(tables.stories)
        .set({ statBlockDefinition: null })
        .where(eq(tables.stories.idStory, myStory));
    }
  });

  it("says the roll in the chat while a session is played, unless the copy is invisible", async () => {
    const chatsOf = () =>
      db
        .select({ text: tables.chats.chatText })
        .from(tables.chats)
        .where(eq(tables.chats.idStory, myStory));
    const [goblin] = await db
      .select({ status: tables.sceneElements.status })
      .from(tables.sceneElements)
      .where(eq(tables.sceneElements.idSceneElement, goblin1));

    const [session] = await db
      .insert(tables.storySessions)
      .values({
        idStory: myStory,
        status: "OPEN",
        idStoryScene: openScene,
        idCreatedByUser: owner,
      })
      .returning({ idStorySession: tables.storySessions.idStorySession });
    await db
      .update(tables.stories)
      .set({ idStorySession: session.idStorySession })
      .where(eq(tables.stories.idStory, myStory));
    try {
      expect(await roll(goblinCard, 0)).toMatchObject({ posted: true });
      const lines = await chatsOf();
      expect(lines).toHaveLength(1);
      expect(lines[0].text).toMatch(/^\d+ for Goblin 1: Fireball, Damage$/);

      // From the library, with no copy, the element rolls in the open.
      expect(await roll(elementCard, 0)).toMatchObject({ posted: true });
      const both = await chatsOf();
      expect(both).toHaveLength(2);
      expect(both.map((line) => line.text)).toContainEqual(
        expect.stringMatching(/^\d+ for Fixture Roller: Fireball, Damage$/),
      );

      await db
        .update(tables.sceneElements)
        .set({ status: SCENE_ELEMENT_HIDDEN })
        .where(eq(tables.sceneElements.idSceneElement, goblin1));
      expect(await roll(goblinCard, 0)).toMatchObject({ posted: false });
      expect(await chatsOf()).toHaveLength(2);
    } finally {
      await db.delete(tables.chats).where(eq(tables.chats.idStory, myStory));
      await db
        .update(tables.stories)
        .set({ idStorySession: null })
        .where(eq(tables.stories.idStory, myStory));
      await db
        .delete(tables.storySessions)
        .where(
          eq(tables.storySessions.idStorySession, session.idStorySession),
        );
      await db
        .update(tables.sceneElements)
        .set({ status: goblin.status })
        .where(eq(tables.sceneElements.idSceneElement, goblin1));
    }
  });

  it("refuses what is not the caller's to roll; a complete scene's card still rolls", async () => {
    expect(await asOther(() => roll(elementCard, 0))).toEqual({
      ok: false,
      error: NOT_YOURS,
    });
    expect(await roll(discarded, 0)).toEqual({
      ok: false,
      error: "That card is not in a hand.",
    });
    expect(await roll(elementCard, 6)).toEqual({
      ok: false,
      error: "There is nothing to roll.",
    });
    expect(
      await roll(elementCard, 0, { idSceneElement: theirLink }),
    ).toEqual({ ok: false, error: NOT_YOURS });
    expect(
      await roll(elementCard, 0, { idSceneElement: bystanderLink }),
    ).toEqual({ ok: false, error: NOT_YOURS });
    const complete = await actions.sa_rollCard(lockedCard, 0);
    expect(complete.ok).toBe(true);
    // The element's hand opened from the complete scene's pill rolls too.
    expect(
      await roll(elementCard, 0, { idSceneElement: lockedLink }),
    ).toMatchObject({ notation: "2d6", posted: false });
  });

  it("says which stat blocks a holder carries", async () => {
    expect(await actions.sa_heldStatBlocks({ idElement: roller })).toEqual([
      "stats",
      "attack",
    ]);
    expect(
      await actions.sa_heldStatBlocks(
        { idElement: roller },
        { idSceneElement: goblin1 },
      ),
    ).toEqual(["stats"]);
    expect(
      await actions.sa_heldStatBlocks({ idSceneElement: goblin1 }),
    ).toEqual(["stats"]);
    expect(
      await asOther(() => actions.sa_heldStatBlocks({ idElement: roller })),
    ).toBeNull();
  });

  it("has no held stat blocks for a link that is not the element's, or a story with no template", async () => {
    expect(
      await actions.sa_heldStatBlocks(
        { idElement: roller },
        { idSceneElement: theirLink },
      ),
    ).toBeNull();
    expect(
      await actions.sa_heldStatBlocks(
        { idElement: roller },
        { idSceneElement: bystanderLink },
      ),
    ).toBeNull();

    await db
      .update(tables.systems)
      .set({ statBlockDefinition: { groups: [] } })
      .where(eq(tables.systems.idSystem, idSystem));
    try {
      expect(await actions.sa_heldStatBlocks({ idElement: roller })).toEqual([]);
      expect(
        await actions.sa_heldStatBlocks({ idSceneElement: goblin1 }),
      ).toEqual([]);
    } finally {
      await db
        .update(tables.systems)
        .set({ statBlockDefinition: template })
        .where(eq(tables.systems.idSystem, idSystem));
    }
  });

  it("does not count a repeating stat block with no rows as carried", async () => {
    const [row] = await db
      .select({ statBlocks: tables.elements.statBlocks })
      .from(tables.elements)
      .where(eq(tables.elements.idElement, roller));
    const kept = row.statBlocks as Record<string, Record<string, unknown>>;
    try {
      await db
        .update(tables.elements)
        .set({ statBlocks: { [idSystem]: { ...kept[idSystem], attack: [] } } })
        .where(eq(tables.elements.idElement, roller));
      expect(await actions.sa_heldStatBlocks({ idElement: roller })).toEqual([
        "stats",
      ]);
    } finally {
      await db
        .update(tables.elements)
        .set({ statBlocks: kept })
        .where(eq(tables.elements.idElement, roller));
    }
  });
});
