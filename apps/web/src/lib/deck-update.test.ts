import { describe, it } from "node:test";
import { expect } from "expect";

import {
  changesReplacing,
  changesTaking,
  clashingTemplateName,
  clashingTypeTitle,
  deckReplaceLosses,
  deckUpdateItems,
  type CopyCard,
  type CopyCardType,
  type CopyHandTemplate,
  type CopyState,
  type DesignPart,
  type DesignState,
  type Snapshot,
  type UpdateItem,
} from "./deck-update";

// The class decks of the spec: a storyteller copies Basic D&D Spells at v1
// and cuts the copy down to Cleric spells. The design then moves on to v4.
// Every content and snapshot is written as the SQL snapshot functions build
// it (db/functions/deck_snapshots.sql): snake_case keys, a card's card type by
// id, the design's ids in a design card and in a snapshot, the copy's own in
// a copy's card.

const settings = (name: string, over: Snapshot = {}): Snapshot => ({
  name,
  description: null,
  kind: "STANDARD",
  spent_returns_directly: false,
  group_by: [],
  sort_column: "title",
  sort_descending: false,
  stat_block_needs: [],
  ...over,
});

const card = (title: string, over: Snapshot = {}): Snapshot => ({
  title,
  description: `${title}, as the rule book words it.`,
  kind: "STATIC",
  tags: [],
  id_card_type: null,
  copies: null,
  counter_max: null,
  is_selectable: false,
  face_image_url: null,
  sort_order: null,
  rolls: [],
  properties: {},
  ...over,
});

const type = (title: string, over: Snapshot = {}): Snapshot => ({
  type_title: title,
  details: null,
  tags: [],
  ...over,
});

// The design's ids.
const CLERIC = 11;
const MAGIC_USER = 12;
const CURE = 101;
const BLESS = 102;
const PROTECTION = 103;
const MISSILE = 104;
const SLEEP = 105;
const LIGHT = 106;
const REMOVE_FEAR = 107;
const CHARM = 108;
const READ_MAGIC = 109;

// The copy's own card type ids, each copied from the design's.
const COPY_TYPE: Record<number, number> = { [CLERIC]: 51, [MAGIC_USER]: 52 };

/** The design at v1, when the copy was made. */
const V1_TYPES: Record<number, Snapshot> = {
  [CLERIC]: type("Cleric"),
  [MAGIC_USER]: type("Magic User"),
};
const V1_CARDS: Record<number, Snapshot> = {
  [CURE]: card("Cure Light Wounds", { id_card_type: CLERIC }),
  [BLESS]: card("Bless", { id_card_type: CLERIC }),
  [PROTECTION]: card("Protection from Evil", { id_card_type: CLERIC }),
  [MISSILE]: card("Magic Missile", { id_card_type: MAGIC_USER }),
  [SLEEP]: card("Sleep", { id_card_type: MAGIC_USER }),
};
const V1_SETTINGS = settings("Basic D&D Spells");

/** A card of the copy as made from the design's `source` at v1, `content` changing it. */
function copied(source: number, over: { content?: Snapshot; dealt?: number } = {}): CopyCard {
  const snapshot = V1_CARDS[source];
  const designType = snapshot.id_card_type as number | null;
  return {
    id: 1000 + source,
    sourceId: source,
    content: {
      ...snapshot,
      id_card_type: designType === null ? null : COPY_TYPE[designType],
      ...over.content,
    },
    snapshot,
    dealt: over.dealt ?? 0,
  };
}

function copiedType(source: number, content: Snapshot = {}): CopyCardType {
  return {
    id: COPY_TYPE[source],
    sourceId: source,
    content: { ...V1_TYPES[source], ...content },
    snapshot: V1_TYPES[source],
  };
}

/** A card or card type the storyteller made: no source, no snapshot. */
const own = (id: number, content: Snapshot, dealt = 0): CopyCard => ({
  id,
  sourceId: null,
  content,
  snapshot: null,
  dealt,
});

/**
 * The Cleric copy: made at v1, then the storyteller removed the Magic User
 * spells and Bless. It keeps its Magic User card type.
 */
function clericCopy(over: Partial<CopyState> = {}): CopyState {
  return {
    deckDesignVersion: 1,
    settings: { content: V1_SETTINGS, snapshot: V1_SETTINGS },
    cardTypes: [copiedType(CLERIC), copiedType(MAGIC_USER)],
    cards: [copied(CURE), copied(PROTECTION)],
    handTemplates: [],
    ...over,
  };
}

const part = (id: number, content: Snapshot, addedInVersion = 1): DesignPart => ({
  id,
  content,
  addedInVersion,
});

/**
 * The design at v4: four new spells (two Cleric, two Magic User), Cure Light
 * Wounds reworded, Bless and Magic Missile changed.
 */
function designV4(over: Partial<DesignState> = {}): DesignState {
  return {
    version: 4,
    settings: V1_SETTINGS,
    cardTypes: [part(CLERIC, V1_TYPES[CLERIC]), part(MAGIC_USER, V1_TYPES[MAGIC_USER])],
    cards: [
      part(CURE, { ...V1_CARDS[CURE], description: "Heals 1d6+1 points of damage." }),
      part(BLESS, { ...V1_CARDS[BLESS], description: "+1 to hit and to morale." }),
      part(PROTECTION, V1_CARDS[PROTECTION]),
      part(MISSILE, { ...V1_CARDS[MISSILE], description: "1d6+1, never misses." }),
      part(SLEEP, V1_CARDS[SLEEP]),
      part(LIGHT, card("Light", { id_card_type: CLERIC }), 2),
      part(REMOVE_FEAR, card("Remove Fear", { id_card_type: CLERIC }), 3),
      part(CHARM, card("Charm Person", { id_card_type: MAGIC_USER }), 3),
      part(READ_MAGIC, card("Read Magic", { id_card_type: MAGIC_USER }), 4),
    ],
    handTemplates: [],
    ...over,
  };
}

const keys = (items: UpdateItem[]) => items.map((item) => item.key);
const item = (items: UpdateItem[], key: string) => items.find((one) => one.key === key);

describe("deckUpdateItems", () => {
  it("offers the class deck the design's four new spells, ticked, by card type, and its reworded spell", () => {
    const items = deckUpdateItems(clericCopy(), designV4());

    expect(items).toEqual([
      {
        key: `card:${LIGHT}`,
        group: "newCard",
        change: "new",
        title: "Light",
        cardTypeTitle: "Cleric",
        ticked: true,
        changedByYou: false,
        fields: [],
        dealt: 0,
        following: 0,
      },
      expect.objectContaining({
        key: `card:${REMOVE_FEAR}`,
        title: "Remove Fear",
        cardTypeTitle: "Cleric",
        ticked: true,
      }),
      expect.objectContaining({
        key: `card:${CHARM}`,
        title: "Charm Person",
        cardTypeTitle: "Magic User",
        ticked: true,
      }),
      expect.objectContaining({
        key: `card:${READ_MAGIC}`,
        title: "Read Magic",
        cardTypeTitle: "Magic User",
        ticked: true,
      }),
      {
        key: `card:${CURE}`,
        group: "changedCard",
        change: "changed",
        title: "Cure Light Wounds",
        cardTypeTitle: "Cleric",
        ticked: true,
        changedByYou: false,
        fields: [
          {
            field: "description",
            designThen: "Cure Light Wounds, as the rule book words it.",
            designNow: "Heals 1d6+1 points of damage.",
            yours: "Cure Light Wounds, as the rule book words it.",
          },
        ],
        dealt: 0,
        following: 0,
      },
    ]);
    expect(
      items.filter((one) => one.group === "newCard").every((one) => one.change === "new"),
    ).toBe(true);
  });

  it("does not offer back the Magic User spells the copy dropped, though the design changed one", () => {
    const items = deckUpdateItems(clericCopy(), designV4());

    expect(keys(items)).not.toContain(`card:${MISSILE}`);
    expect(keys(items)).not.toContain(`card:${SLEEP}`);
  });

  it("does not offer a card the storyteller removed when the design later changes it (Review Focus 3)", () => {
    const items = deckUpdateItems(clericCopy(), designV4());

    expect(item(items, `card:${BLESS}`)).toBeUndefined();
  });

  it("flags a spell the storyteller reworded too as changed by you, unticked, with their words beside the design's", () => {
    const copy = clericCopy({
      cards: [
        copied(CURE, { content: { description: "Heals 1d8 at our table." } }),
        copied(PROTECTION),
      ],
    });

    const cure = item(deckUpdateItems(copy, designV4()), `card:${CURE}`);

    expect(cure).toMatchObject({
      group: "changedCard",
      change: "changed",
      ticked: false,
      changedByYou: true,
      fields: [
        {
          field: "description",
          designThen: "Cure Light Wounds, as the rule book words it.",
          designNow: "Heals 1d6+1 points of damage.",
          yours: "Heals 1d8 at our table.",
        },
      ],
    });
  });

  it("lists a field only the storyteller changed on a card the design changed, since taking the card would undo it", () => {
    const copy = clericCopy({
      cards: [copied(CURE, { content: { tags: ["house rule"] } }), copied(PROTECTION)],
    });

    const cure = item(deckUpdateItems(copy, designV4()), `card:${CURE}`);

    expect(cure?.changedByYou).toBe(true);
    expect(cure?.fields.map((field) => field.field)).toEqual(["description", "tags"]);
    expect(cure?.fields[1]).toEqual({
      field: "tags",
      designThen: [],
      designNow: [],
      yours: ["house rule"],
    });
  });

  it("offers a card the design removed that the copy kept unchanged, ticked, saying how many of it are dealt", () => {
    const design = designV4({
      cards: designV4().cards.filter((one) => one.id !== PROTECTION),
    });
    const copy = clericCopy({ cards: [copied(CURE), copied(PROTECTION, { dealt: 2 })] });

    expect(item(deckUpdateItems(copy, design), `card:${PROTECTION}`)).toEqual({
      key: `card:${PROTECTION}`,
      group: "removedCard",
      change: "removed",
      title: "Protection from Evil",
      cardTypeTitle: "Cleric",
      ticked: true,
      changedByYou: false,
      fields: [],
      dealt: 2,
      following: 0,
    });
  });

  it("leaves a removed card the storyteller changed unticked, showing what they changed", () => {
    const design = designV4({
      cards: designV4().cards.filter((one) => one.id !== PROTECTION),
    });
    const copy = clericCopy({
      cards: [copied(CURE), copied(PROTECTION, { content: { title: "Protection from Evil 10'" } })],
    });

    expect(item(deckUpdateItems(copy, design), `card:${PROTECTION}`)).toMatchObject({
      group: "removedCard",
      change: "removed",
      title: "Protection from Evil 10'",
      ticked: false,
      changedByYou: true,
      fields: [
        {
          field: "title",
          designThen: "Protection from Evil",
          designNow: null,
          yours: "Protection from Evil 10'",
        },
      ],
    });
  });

  it("never offers the story's own cards, even one titled as a design card", () => {
    const copy = clericCopy({
      cards: [
        copied(CURE),
        copied(PROTECTION),
        own(2001, card("Turn Undead", { id_card_type: COPY_TYPE[CLERIC] }), 3),
        own(2002, card("Light")),
      ],
    });

    const items = deckUpdateItems(copy, designV4());

    expect(items.map((one) => one.title)).not.toContain("Turn Undead");
    expect(items.filter((one) => one.title === "Light")).toEqual([
      expect.objectContaining({ key: `card:${LIGHT}`, group: "newCard" }),
    ]);
  });

  it("offers settings the design changed and the copy did not, ticked, with the fields", () => {
    const design = designV4({
      settings: settings("Basic D&D Spells", {
        description: "Every spell of the Basic rules.",
        sort_column: "card_type",
      }),
    });

    expect(deckUpdateItems(clericCopy(), design)[0]).toEqual({
      key: "settings",
      group: "settings",
      change: "changed",
      title: "Basic D&D Spells",
      cardTypeTitle: null,
      ticked: true,
      changedByYou: false,
      fields: [
        {
          field: "description",
          designThen: null,
          designNow: "Every spell of the Basic rules.",
          yours: null,
        },
        {
          field: "sort_column",
          designThen: "title",
          designNow: "card_type",
          yours: "title",
        },
      ],
      dealt: 0,
      following: 0,
    });
  });

  it("offers the design's new groupings as a settings change, in the snapshot functions' order", () => {
    const design = designV4({
      settings: settings("Basic D&D Spells", { group_by: ["card_type", "property:level"] }),
    });
    expect(deckUpdateItems(clericCopy(), design)[0]?.fields).toEqual([
      {
        field: "group_by",
        designThen: [],
        designNow: ["card_type", "property:level"],
        yours: [],
      },
    ]);
  });

  it("leaves design settings unticked on a copy renamed by its storyteller, and lists the name it would undo", () => {
    const copy = clericCopy({
      settings: { content: settings("Cleric spells"), snapshot: V1_SETTINGS },
    });
    const design = designV4({
      settings: settings("Basic D&D Spells", { description: "Every spell of the Basic rules." }),
    });

    const settingsItem = deckUpdateItems(copy, design)[0];

    expect(settingsItem).toMatchObject({
      key: "settings",
      title: "Cleric spells",
      ticked: false,
      changedByYou: true,
    });
    expect(settingsItem.fields).toEqual([
      {
        field: "name",
        designThen: "Basic D&D Spells",
        designNow: "Basic D&D Spells",
        yours: "Cleric spells",
      },
      {
        field: "description",
        designThen: null,
        designNow: "Every spell of the Basic rules.",
        yours: null,
      },
    ]);
  });

  it("offers a need the design added as a settings change, ticked, with a stat_block_needs field", () => {
    const need = { idSystem: 3, group: "stats" };
    const design = designV4({
      settings: settings("Basic D&D Spells", { stat_block_needs: [need] }),
    });

    expect(deckUpdateItems(clericCopy(), design)[0]).toMatchObject({
      key: "settings",
      ticked: true,
      changedByYou: false,
      fields: [{ field: "stat_block_needs", designThen: [], designNow: [need], yours: [] }],
    });
  });

  it("offers a card whose rolls the design changed, with a rolls field; unticked when the storyteller changed them too", () => {
    const roll = { label: "Heal", dice: "1d6+1", stat: "" };
    const design = designV4({
      cards: designV4().cards.map((one) =>
        one.id === CURE ? { ...one, content: { ...one.content, rolls: [roll] } } : one,
      ),
    });

    expect(item(deckUpdateItems(clericCopy(), design), `card:${CURE}`)).toMatchObject({
      group: "changedCard",
      ticked: true,
      changedByYou: false,
      fields: expect.arrayContaining([
        { field: "rolls", designThen: [], designNow: [roll], yours: [] },
      ]),
    });

    const mine = [{ label: "Heal", dice: "1d8", stat: "" }];
    const copy = clericCopy({
      cards: [copied(CURE, { content: { rolls: mine } }), copied(PROTECTION)],
    });
    expect(item(deckUpdateItems(copy, design), `card:${CURE}`)).toMatchObject({
      ticked: false,
      changedByYou: true,
      fields: expect.arrayContaining([
        { field: "rolls", designThen: [], designNow: [roll], yours: mine },
      ]),
    });
  });

  it("offers nothing for settings only the storyteller changed", () => {
    const copy = clericCopy({
      settings: { content: settings("Cleric spells"), snapshot: V1_SETTINGS },
    });

    expect(keys(deckUpdateItems(copy, designV4()))).not.toContain("settings");
  });

  it("compares a card's card type through the copy type's source, so a fresh copy has nothing to take", () => {
    const design: DesignState = {
      version: 1,
      settings: V1_SETTINGS,
      cardTypes: [part(CLERIC, V1_TYPES[CLERIC]), part(MAGIC_USER, V1_TYPES[MAGIC_USER])],
      cards: Object.entries(V1_CARDS).map(([id, content]) => part(Number(id), content)),
      handTemplates: [],
    };
    const copy = clericCopy({ cards: Object.keys(V1_CARDS).map((id) => copied(Number(id))) });

    expect(deckUpdateItems(copy, design)).toEqual([]);
  });

  it("names card types by title in a card's fields: then, now, and the copy's own", () => {
    // The design moves Bless to Magic User; the copy had filed it under a
    // card type of the storyteller's own.
    const design = designV4({
      cards: [part(BLESS, { ...V1_CARDS[BLESS], id_card_type: MAGIC_USER })],
    });
    const copy = clericCopy({
      cardTypes: [
        copiedType(CLERIC),
        copiedType(MAGIC_USER),
        { id: 77, sourceId: null, content: type("Blessings"), snapshot: null },
      ],
      cards: [copied(BLESS, { content: { id_card_type: 77 } })],
    });

    expect(item(deckUpdateItems(copy, design), `card:${BLESS}`)).toMatchObject({
      cardTypeTitle: "Blessings",
      changedByYou: true,
      ticked: false,
      fields: [
        { field: "card_type", designThen: "Cleric", designNow: "Magic User", yours: "Blessings" },
      ],
    });
  });

  it("counts a card moved to the storyteller's own card type as their change, though the design never had that type", () => {
    const design = designV4({
      cards: [part(CURE, { ...V1_CARDS[CURE], description: "Heals 1d6+1 points of damage." })],
    });
    const copy = clericCopy({
      cardTypes: [
        copiedType(CLERIC),
        { id: 78, sourceId: null, content: type("Healing"), snapshot: null },
      ],
      cards: [copied(CURE, { content: { id_card_type: 78 } })],
    });

    expect(item(deckUpdateItems(copy, design), `card:${CURE}`)).toMatchObject({
      changedByYou: true,
      ticked: false,
    });
  });

  it("offers card types new in the design, changed in it and removed from it; never the story's own, nor one the copy dropped", () => {
    const DRUID = 13;
    const ILLUSIONIST = 14;
    const ELF = 15;
    const copy = clericCopy({
      deckDesignVersion: 2,
      cardTypes: [
        copiedType(CLERIC),
        copiedType(MAGIC_USER),
        {
          id: 54,
          sourceId: ILLUSIONIST,
          content: type("Illusionist"),
          snapshot: type("Illusionist"),
        },
        { id: 79, sourceId: null, content: type("House rules"), snapshot: null },
      ],
      cards: [],
    });
    const design = designV4({
      cardTypes: [
        part(CLERIC, V1_TYPES[CLERIC]),
        part(MAGIC_USER, type("Magic-User", { details: "Arcane casters." })),
        part(ELF, type("Elf"), 2),
        part(DRUID, type("Druid"), 3),
      ],
      cards: [],
    });

    const items = deckUpdateItems(copy, design);

    expect(items.filter((one) => one.group === "cardType")).toEqual([
      {
        key: `type:${DRUID}`,
        group: "cardType",
        change: "new",
        title: "Druid",
        cardTypeTitle: null,
        ticked: true,
        changedByYou: false,
        fields: [],
        dealt: 0,
        following: 0,
      },
      expect.objectContaining({
        key: `type:${ILLUSIONIST}`,
        change: "removed",
        title: "Illusionist",
        ticked: true,
      }),
      {
        key: `type:${MAGIC_USER}`,
        group: "cardType",
        change: "changed",
        title: "Magic User",
        cardTypeTitle: null,
        ticked: true,
        changedByYou: false,
        fields: [
          {
            field: "type_title",
            designThen: "Magic User",
            designNow: "Magic-User",
            yours: "Magic User",
          },
          { field: "details", designThen: null, designNow: "Arcane casters.", yours: null },
        ],
        dealt: 0,
        following: 0,
      },
    ]);
    // Elf existed at the copy's version 2 and the copy has no copy of it.
    expect(keys(items)).not.toContain(`type:${ELF}`);
  });

  it("leaves a card type the storyteller renamed unticked when the design changes it too", () => {
    const copy = clericCopy({
      cardTypes: [copiedType(CLERIC, { type_title: "Priest" }), copiedType(MAGIC_USER)],
      cards: [],
    });
    const design = designV4({
      cardTypes: [
        part(CLERIC, type("Cleric", { tags: ["divine"] })),
        part(MAGIC_USER, V1_TYPES[MAGIC_USER]),
      ],
      cards: [],
    });

    expect(item(deckUpdateItems(copy, design), `type:${CLERIC}`)).toMatchObject({
      title: "Priest",
      ticked: false,
      changedByYou: true,
    });
  });

  it("orders settings, card types, new cards by card type then title (untyped last), changed, removed", () => {
    const design = designV4({
      settings: settings("Basic D&D Spells", { description: "Moved on." }),
      cardTypes: [
        part(CLERIC, type("Cleric", { details: "Divine." })),
        part(MAGIC_USER, V1_TYPES[MAGIC_USER]),
      ],
      cards: [
        ...designV4().cards.filter((one) => one.id !== PROTECTION),
        part(201, card("Zap"), 4),
        part(202, card("Aardvark Ward"), 4),
      ],
    });
    const copy = clericCopy({
      cards: [copied(CURE), copied(PROTECTION), copied(SLEEP)],
    });

    expect(keys(deckUpdateItems(copy, design))).toEqual([
      "settings",
      `type:${CLERIC}`,
      `card:${LIGHT}`,
      `card:${REMOVE_FEAR}`,
      `card:${CHARM}`,
      `card:${READ_MAGIC}`,
      "card:202",
      "card:201",
      `card:${CURE}`,
      `card:${PROTECTION}`,
    ]);
  });

  it("compares content, not the order of its keys, and reads a missing value as null", () => {
    const reordered: Snapshot = Object.fromEntries(Object.entries(V1_CARDS[CURE]).reverse());
    const { face_image_url: _dropped, ...missingKey } = reordered;
    void _dropped;
    const design: DesignState = {
      version: 1,
      settings: V1_SETTINGS,
      cardTypes: [part(CLERIC, V1_TYPES[CLERIC])],
      cards: [part(CURE, missingKey)],
      handTemplates: [],
    };
    const copy = clericCopy({ cardTypes: [copiedType(CLERIC)], cards: [copied(CURE)] });

    expect(deckUpdateItems(copy, design)).toEqual([]);
  });

  it("offers no card the copy skipped once the copy's version has passed the card's", () => {
    // As an update to v4 leaves the copy: every snapshot is the design's
    // content then, and the four new spells were skipped.
    const design = designV4();
    const synced = (source: number): CopyCard => {
      const now = design.cards.find((one) => one.id === source)!.content;
      return {
        id: 1000 + source,
        sourceId: source,
        content: { ...now, id_card_type: COPY_TYPE[now.id_card_type as number] },
        snapshot: now,
        dealt: 0,
      };
    };
    const copy = clericCopy({ deckDesignVersion: 4, cards: [synced(CURE), synced(PROTECTION)] });

    expect(deckUpdateItems(copy, design)).toEqual([]);
  });

  it("treats a sourced row with no snapshot as changed by the storyteller, so nothing of theirs is overwritten unticked", () => {
    const copy = clericCopy({
      cards: [{ ...copied(CURE), snapshot: null }, copied(PROTECTION)],
    });

    expect(item(deckUpdateItems(copy, designV4()), `card:${CURE}`)).toMatchObject({
      group: "changedCard",
      changedByYou: true,
      ticked: false,
    });
  });

  it("offers nothing for a design that only moved its cards in its manual order", () => {
    const design: DesignState = {
      version: 2,
      settings: V1_SETTINGS,
      cardTypes: [part(CLERIC, V1_TYPES[CLERIC]), part(MAGIC_USER, V1_TYPES[MAGIC_USER])],
      cards: Object.entries(V1_CARDS).map(([id, content], at) =>
        part(Number(id), { ...content, sort_order: 5 - at }),
      ),
      handTemplates: [],
    };
    const copy = clericCopy({ cards: Object.keys(V1_CARDS).map((id) => copied(Number(id))) });

    expect(deckUpdateItems(copy, design)).toEqual([]);
  });

  it("does not count cards the storyteller moved as changed by them, nor list their order", () => {
    const design = designV4({
      cards: [
        part(CURE, {
          ...V1_CARDS[CURE],
          description: "Heals 1d6+1 points of damage.",
          sort_order: 2,
        }),
      ],
    });
    const copy = clericCopy({
      cards: [
        copied(CURE, { content: { sort_order: 9 } }),
        copied(PROTECTION, { content: { sort_order: 1 } }),
      ],
    });

    const items = deckUpdateItems(copy, design);

    expect(item(items, `card:${CURE}`)).toMatchObject({
      group: "changedCard",
      ticked: true,
      changedByYou: false,
      fields: [
        {
          field: "description",
          designThen: "Cure Light Wounds, as the rule book words it.",
          designNow: "Heals 1d6+1 points of damage.",
          yours: "Cure Light Wounds, as the rule book words it.",
        },
      ],
    });
    // Removed from the design, and only moved by the storyteller: ticked.
    expect(item(items, `card:${PROTECTION}`)).toMatchObject({
      group: "removedCard",
      ticked: true,
      changedByYou: false,
      fields: [],
    });
  });
});

describe("changesTaking", () => {
  it("turns the taken keys into inserts, overwrites and deletes, and ignores keys not offered", () => {
    const design = designV4({
      settings: settings("Basic D&D Spells", { description: "Moved on." }),
      cardTypes: [part(CLERIC, type("Cleric", { details: "Divine." })), part(16, type("Druid"), 2)],
      cards: designV4().cards.filter((one) => one.id !== PROTECTION),
    });
    const copy = clericCopy();

    expect(
      changesTaking(copy, design, [
        "settings",
        "type:16",
        `type:${CLERIC}`,
        `type:${MAGIC_USER}`,
        `card:${LIGHT}`,
        `card:${CURE}`,
        `card:${PROTECTION}`,
        `card:${MISSILE}`,
        "card:999",
        "nonsense",
      ]),
    ).toEqual({
      settings: true,
      insertTypes: [16],
      overwriteTypes: [CLERIC],
      deleteTypes: [COPY_TYPE[MAGIC_USER]],
      insertCards: [LIGHT],
      overwriteCards: [CURE],
      deleteCards: [1000 + PROTECTION],
      insertTemplates: [],
      overwriteTemplates: [],
      deleteTemplates: [],
      takeCardOrder: false,
    });
  });

  it("takes nothing when no key is ticked", () => {
    expect(changesTaking(clericCopy(), designV4(), [])).toEqual({
      settings: false,
      insertTypes: [],
      overwriteTypes: [],
      deleteTypes: [],
      insertCards: [],
      overwriteCards: [],
      deleteCards: [],
      insertTemplates: [],
      overwriteTemplates: [],
      deleteTemplates: [],
      takeCardOrder: false,
    });
  });
});

describe("changesReplacing", () => {
  it("makes the copy the design: own cards and types go, dropped ones come back, every difference is overwritten", () => {
    const copy = clericCopy({
      settings: { content: settings("Cleric spells"), snapshot: V1_SETTINGS },
      cardTypes: [
        copiedType(CLERIC),
        { id: 79, sourceId: null, content: type("House rules"), snapshot: null },
      ],
      cards: [
        copied(CURE),
        copied(PROTECTION, { content: { description: "Our wording." } }),
        own(2001, card("Turn Undead")),
      ],
    });
    const design = designV4({
      cards: designV4().cards.filter((one) => one.id !== MISSILE),
    });

    expect(changesReplacing(copy, design)).toEqual({
      settings: true,
      insertTypes: [MAGIC_USER],
      overwriteTypes: [],
      deleteTypes: [79],
      insertCards: [BLESS, SLEEP, LIGHT, REMOVE_FEAR, CHARM, READ_MAGIC],
      overwriteCards: [CURE, PROTECTION],
      deleteCards: [2001],
      insertTemplates: [],
      overwriteTemplates: [],
      deleteTemplates: [],
      takeCardOrder: true,
    });
  });

  it("overwrites a card whose only difference is its place in the order, taking the design's", () => {
    const design: DesignState = {
      version: 2,
      settings: V1_SETTINGS,
      cardTypes: [part(CLERIC, V1_TYPES[CLERIC]), part(MAGIC_USER, V1_TYPES[MAGIC_USER])],
      cards: [part(CURE, V1_CARDS[CURE]), part(PROTECTION, V1_CARDS[PROTECTION])],
      handTemplates: [],
    };
    const copy = clericCopy({
      cards: [copied(CURE, { content: { sort_order: 4 } }), copied(PROTECTION)],
    });

    expect(changesReplacing(copy, design)).toMatchObject({
      overwriteCards: [CURE],
      insertTemplates: [],
      overwriteTemplates: [],
      deleteTemplates: [],
      takeCardOrder: true,
    });
    expect(deckReplaceLosses(copy, design).overwritten).toBe(0);
  });

  it("deletes a card the design removed and leaves a card that already matches alone", () => {
    const design: DesignState = {
      version: 2,
      settings: V1_SETTINGS,
      cardTypes: [part(CLERIC, V1_TYPES[CLERIC]), part(MAGIC_USER, V1_TYPES[MAGIC_USER])],
      cards: [part(CURE, V1_CARDS[CURE])],
      handTemplates: [],
    };
    const copy = clericCopy({ cards: [copied(CURE), copied(PROTECTION)] });

    expect(changesReplacing(copy, design)).toEqual({
      settings: false,
      insertTypes: [],
      overwriteTypes: [],
      deleteTypes: [],
      insertCards: [],
      overwriteCards: [],
      deleteCards: [1000 + PROTECTION],
      insertTemplates: [],
      overwriteTemplates: [],
      deleteTemplates: [],
      takeCardOrder: true,
    });
  });
});

describe("deckReplaceLosses", () => {
  it("counts what Take everything costs the storyteller: changed cards overwritten, removed cards back, own cards gone, dealt cards returned", () => {
    const design = designV4({
      cards: designV4().cards.filter((one) => one.id !== PROTECTION && one.id !== SLEEP),
    });
    const copy = clericCopy({
      cards: [
        // Reworded by the storyteller; the design reworded it too.
        copied(CURE, { content: { description: "Ours." }, dealt: 1 }),
        // Removed from the design, changed by the storyteller: their change goes.
        copied(PROTECTION, { content: { tags: ["ours"] }, dealt: 2 }),
        // Kept unchanged by the copy; the design removed it.
        copied(SLEEP, { dealt: 4 }),
        own(2001, card("Turn Undead"), 3),
        own(2002, card("Detect Undead")),
      ],
    });

    // Bless and Magic Missile were dropped by the storyteller and come back;
    // the four new spells are new, not theirs.
    expect(deckReplaceLosses(copy, design)).toEqual({
      overwritten: 2,
      restored: 2,
      ownCards: 2,
      dealtReturned: 2 + 4 + 3,
      handsLetGo: 0,
    });
  });

  it("does not count a change the storyteller made the same way the design did", () => {
    const design = designV4();
    const copy = clericCopy({
      cards: [
        copied(CURE, { content: { description: "Heals 1d6+1 points of damage." } }),
        copied(PROTECTION),
        copied(BLESS),
        copied(MISSILE),
        copied(SLEEP),
      ],
    });

    expect(deckReplaceLosses(copy, design)).toEqual({
      overwritten: 0,
      restored: 0,
      ownCards: 0,
      dealtReturned: 0,
      handsLetGo: 0,
    });
  });
});

describe("clashingTypeTitle", () => {
  it("names a card type title the change would give two of the deck's types", () => {
    const copy = clericCopy({
      cardTypes: [
        copiedType(CLERIC),
        { id: 79, sourceId: null, content: type("Druid"), snapshot: null },
      ],
    });
    const design = designV4({
      cardTypes: [part(CLERIC, V1_TYPES[CLERIC]), part(16, type("Druid"), 2)],
    });

    expect(clashingTypeTitle(copy, design, changesTaking(copy, design, ["type:16"]))).toBe("Druid");
    expect(clashingTypeTitle(copy, design, changesTaking(copy, design, []))).toBeNull();
  });

  it("allows a title freed by a type the same change removes or renames", () => {
    const copy = clericCopy({
      cardTypes: [copiedType(CLERIC), copiedType(MAGIC_USER)],
    });
    const design = designV4({
      cardTypes: [part(CLERIC, type("Priest")), part(16, type("Cleric"), 2)],
    });
    const changes = changesTaking(copy, design, [
      `type:${CLERIC}`,
      "type:16",
      `type:${MAGIC_USER}`,
    ]);

    expect(clashingTypeTitle(copy, design, changes)).toBeNull();
  });
});

// Hand templates: the design's Gear, Pouch and Spells templates at v1, which
// the copy got copies of; the design then changes Gear, removes Pouch and adds
// Charms at v3.
const GEAR = 201;
const POUCH = 202;
const SPELLS = 203;
const CHARMS = 204;

const tpl = (name: string, over: Snapshot = {}): Snapshot => ({
  name,
  id_hand_type: -1,
  slots: [],
  starting_draw: 0,
  ...over,
});

const V1_TEMPLATES: Record<number, Snapshot> = {
  [GEAR]: tpl("Gear", { id_hand_type: -4, slots: ["Head", "Hand"] }),
  [POUCH]: tpl("Pouch"),
  [SPELLS]: tpl("Spells", { id_hand_type: -5, starting_draw: 3 }),
};

/** The copy's template copied from the design's `source` at v1, `content` changing it. */
function copiedTemplate(
  source: number,
  over: { content?: Snapshot; following?: number } = {},
): CopyHandTemplate {
  return {
    id: 100 + source,
    sourceId: source,
    content: { ...V1_TEMPLATES[source], ...over.content },
    snapshot: V1_TEMPLATES[source],
    following: over.following ?? 0,
  };
}

const ownTemplate = (id: number, name: string, following = 0): CopyHandTemplate => ({
  id,
  sourceId: null,
  content: tpl(name),
  snapshot: null,
  following,
});

/** The design at v3: Gear down to one slot, Pouch removed, Charms added at v3. */
function templatesV3(over: Partial<Record<number, Snapshot>> = {}): DesignPart[] {
  const now: Record<number, Snapshot> = {
    [GEAR]: tpl("Gear", { id_hand_type: -4, slots: ["Head"] }),
    [SPELLS]: V1_TEMPLATES[SPELLS],
    [CHARMS]: tpl("Charms", { id_hand_type: -7 }),
    ...over,
  };
  return Object.entries(now).map(([id, content]) =>
    part(Number(id), content!, Number(id) === CHARMS ? 3 : 1),
  );
}

const templateItems = (copy: CopyState, design: DesignState) =>
  deckUpdateItems(copy, design).filter((one) => one.group === "handTemplate");

describe("hand templates in Update", () => {
  const copy = (handTemplates: CopyHandTemplate[]) => clericCopy({ cards: [], handTemplates });
  const design = (handTemplates = templatesV3()) => designV4({ cards: [], handTemplates });

  it("a template new, changed or removed in the design is offered, ticked unless the storyteller changed it", () => {
    const items = templateItems(
      copy([copiedTemplate(GEAR), copiedTemplate(POUCH, { following: 2 }), copiedTemplate(SPELLS)]),
      design(),
    );
    expect(items).toEqual([
      {
        key: `hand:${CHARMS}`,
        group: "handTemplate",
        change: "new",
        title: "Charms",
        cardTypeTitle: null,
        ticked: true,
        changedByYou: false,
        fields: [],
        dealt: 0,
        following: 0,
      },
      {
        key: `hand:${GEAR}`,
        group: "handTemplate",
        change: "changed",
        title: "Gear",
        cardTypeTitle: null,
        ticked: true,
        changedByYou: false,
        fields: [
          {
            field: "slots",
            designThen: ["Head", "Hand"],
            designNow: ["Head"],
            yours: ["Head", "Hand"],
          },
        ],
        dealt: 0,
        following: 0,
      },
      {
        key: `hand:${POUCH}`,
        group: "handTemplate",
        change: "removed",
        title: "Pouch",
        cardTypeTitle: null,
        ticked: true,
        changedByYou: false,
        fields: [],
        dealt: 0,
        following: 2,
      },
    ]);

    const renamed = templateItems(
      copy([copiedTemplate(GEAR, { content: { name: "Kit" } }), copiedTemplate(SPELLS)]),
      design(),
    );
    expect(renamed.find((one) => one.key === `hand:${GEAR}`)).toMatchObject({
      title: "Kit",
      ticked: false,
      changedByYou: true,
    });
  });

  it("gives a template's layout by its label", () => {
    const items = templateItems(
      copy([copiedTemplate(GEAR), copiedTemplate(SPELLS)]),
      design(templatesV3({ [GEAR]: tpl("Gear", { id_hand_type: -5, slots: ["Head", "Hand"] }) })),
    );
    expect(items.find((one) => one.key === `hand:${GEAR}`)?.fields).toEqual([
      { field: "layout", designThen: "Equipment", designNow: "Select", yours: "Equipment" },
    ]);
  });

  it("a template the storyteller deleted is not offered back, and the story's own are never offered", () => {
    const items = templateItems(
      copy([copiedTemplate(SPELLS), ownTemplate(401, "Gear"), ownTemplate(402, "Satchel")]),
      design(),
    );
    expect(keys(items)).toEqual([`hand:${CHARMS}`]);
  });

  it("changesTaking writes only the ticked templates", () => {
    const state = copy([copiedTemplate(GEAR), copiedTemplate(POUCH), copiedTemplate(SPELLS)]);
    const changes = changesTaking(state, design(), [`hand:${GEAR}`, `hand:${POUCH}`]);
    expect(changes).toMatchObject({
      insertTemplates: [],
      overwriteTemplates: [GEAR],
      deleteTemplates: [100 + POUCH],
    });
    expect(changesTaking(state, design(), [`hand:${CHARMS}`])).toMatchObject({
      insertTemplates: [CHARMS],
      overwriteTemplates: [],
      deleteTemplates: [],
    });
  });

  it("changesReplacing deletes the story's own templates and counts their hands in handsLetGo", () => {
    const state = copy([
      copiedTemplate(GEAR),
      copiedTemplate(POUCH, { following: 2 }),
      ownTemplate(401, "Satchel", 3),
    ]);
    expect(changesReplacing(state, design())).toMatchObject({
      insertTemplates: [SPELLS, CHARMS],
      overwriteTemplates: [GEAR],
      deleteTemplates: [100 + POUCH, 401],
    });
    expect(deckReplaceLosses(state, design()).handsLetGo).toBe(5);
  });

  it("clashingTemplateName finds a name two templates would share, and none when the same changes free it", () => {
    const state = copy([copiedTemplate(SPELLS), ownTemplate(401, "Charms")]);
    expect(
      clashingTemplateName(state, design(), changesTaking(state, design(), [`hand:${CHARMS}`])),
    ).toBe("Charms");
    expect(clashingTemplateName(state, design(), changesTaking(state, design(), []))).toBeNull();

    // The design renames Gear to Kit, the name the copy already gave its own
    // copy of Gear: the same row takes it, so no two share it.
    const freed = copy([
      copiedTemplate(GEAR, { content: { name: "Kit" } }),
      copiedTemplate(SPELLS),
    ]);
    const renaming = design(
      templatesV3({ [GEAR]: tpl("Kit", { id_hand_type: -4, slots: ["Head"] }) }),
    );
    expect(
      clashingTemplateName(freed, renaming, changesTaking(freed, renaming, [`hand:${GEAR}`])),
    ).toBeNull();
  });
});
