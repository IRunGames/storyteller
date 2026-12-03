// Update and Take everything (spec Domain "Update" and "Take everything",
// Schema 14): what a story's copy of a deck design may take of what the
// design changed since the copy's version, and what making the copy the
// design again would cost the storyteller.
//
// Three versions of each part (the deck's settings, a card type, a card) are
// compared: the design's now, the copy's now, and the copy's source_snapshot,
// which is the design's as it stood when the copy was made or last updated.
// The design changed a part when its content differs from the snapshot; the
// storyteller changed it when the copy's differs from the snapshot. All three
// are the jsonb the SQL snapshot functions build (db/functions/
// deck_snapshots.sql), so they share their keys. A card holds its card type by
// id: the design's id in a design card and in a snapshot, the copy's own id in
// the copy's card. So a copy's card is read through its card type's source
// (id_card_type_source) before it is compared.
//
// A card's place in the deck's manual order (sort_order) is not a change of
// the card. The snapshot keeps it, but Update compares cards without it:
// moving one card numbers a whole unnumbered deck (sa_moveCard), which would
// otherwise read as every card changed, in the design or by the storyteller.
// So Apply leaves the copy's order alone, and only Take everything, which
// makes the copy the design exactly, takes the design's.
//
// A deck's hand templates are compared as its card types are, each by the
// design template it was copied from (id_hand_template_source); taking one
// the storyteller's hands follow rewrites those hands (the actions do that),
// and removing one lets them go, so a removal says how many follow it.
//
// Pure and browser-safe: the actions (components/decks/update-actions.ts)
// read the states, ask these functions what to write, and write it; the
// Update dialog only needs the types.

import { HAND_LAYOUTS, LAYOUT_LABELS, type HandLayout } from "./hand-schemas";

/** A part's content as a snapshot function builds it: snake_case keys, a card type by id. */
export type Snapshot = Record<string, unknown>;

export type UpdateGroup =
  "settings" | "cardType" | "handTemplate" | "newCard" | "changedCard" | "removedCard";

/**
 * Whether the part is new in the design, changed in it, or removed from it.
 * A card's group says so too; the card types share one group, so a card
 * type's item needs this to say which it is.
 */
export type UpdateChange = "new" | "changed" | "removed";

/**
 * One field of an item that differs somewhere: the design's when the copy
 * last took it, the design's now (null for a part the design removed), and
 * the copy's. A card's card type is the field "card_type", given as the
 * types' titles rather than their ids, which mean nothing to the reader.
 */
export type UpdateField = {
  field: string;
  designThen: unknown;
  designNow: unknown;
  yours: unknown;
};

/** One thing Update offers to take from the design, ticked or not by default. */
export type UpdateItem = {
  /** "settings", "type:<the design's card type id>", "hand:<the design's hand template id>" or "card:<the design's card id>". */
  key: string;
  group: UpdateGroup;
  change: UpdateChange;
  /** The copy's name for it, or the design's for a part new in the design. */
  title: string;
  /** A card's card type: the design's for a new card (new cards are grouped by it), the copy's otherwise; null for settings and card types. */
  cardTypeTitle: string | null;
  ticked: boolean;
  /** The storyteller changed it too, so taking it overwrites (or removes) what they did; never ticked by default. */
  changedByYou: boolean;
  /**
   * The fields that differ: those the design changed, and those only the
   * storyteller changed on a part the design changed, which taking it would
   * undo. Empty for a new part, and for a removed one the storyteller did not
   * change.
   */
  fields: UpdateField[];
  /** How many dealt cards taking it returns: those of a removed card; 0 for everything else, whose dealt cards stay. */
  dealt: number;
  /** How many hands stop following a removed hand template when it is taken; 0 for everything else. */
  following: number;
};

/** One of the copy's card types: its id, its source in the design (null for the story's own), its content and its snapshot. */
export type CopyCardType = {
  id: number;
  sourceId: number | null;
  content: Snapshot;
  snapshot: Snapshot | null;
};

/** One of the copy's cards, as a CopyCardType, with how many of it are dealt. */
export type CopyCard = CopyCardType & { dealt: number };

/** One of the copy's hand templates, as a CopyCardType, with how many hands follow it. */
export type CopyHandTemplate = CopyCardType & { following: number };

/** A story's copy of a design: the design version it was copied from or last updated to, and its parts. */
export type CopyState = {
  deckDesignVersion: number;
  settings: { content: Snapshot; snapshot: Snapshot | null };
  cardTypes: CopyCardType[];
  cards: CopyCard[];
  handTemplates: CopyHandTemplate[];
};

/** A card type, card or hand template of a design, with the design version it was added in. */
export type DesignPart = { id: number; content: Snapshot; addedInVersion: number };

export type DesignState = {
  version: number;
  settings: Snapshot;
  cardTypes: DesignPart[];
  cards: DesignPart[];
  handTemplates: DesignPart[];
};

/** What Take everything costs the storyteller, said before they confirm it. */
export type ReplaceLosses = {
  /** Cards they changed whose changes go: set back to the design's, or removed with it. */
  overwritten: number;
  /** Design cards they had removed, which come back. */
  restored: number;
  /** Cards of the story's own, which go. */
  ownCards: number;
  /** Dealt cards of the cards that go, which return to the deck. */
  dealtReturned: number;
  /** Hands following the hand templates that go (the story's own, and those the design removed), which stop following. */
  handsLetGo: number;
};

/**
 * What an update writes to the copy, by id: the design's for what is
 * inserted or overwritten from the design, the copy's own for what is
 * deleted. Each list is in id order. takeCardOrder says whether an
 * overwritten card takes the design's sort_order (Take everything) or keeps
 * the copy's (Apply); an inserted card always comes in at the design's.
 */
export type DeckChanges = {
  settings: boolean;
  insertTypes: number[];
  overwriteTypes: number[];
  deleteTypes: number[];
  insertCards: number[];
  overwriteCards: number[];
  deleteCards: number[];
  insertTemplates: number[];
  overwriteTemplates: number[];
  deleteTemplates: number[];
  takeCardOrder: boolean;
};

// Each kind's fields in the order the dialog lists them (the snapshot
// functions' order). jsonb keeps its keys in an order of its own, so they are
// listed from these, and a key a snapshot gains later comes after them.
const SETTINGS_FIELDS = [
  "name",
  "description",
  "source_text",
  "source_link",
  "kind",
  "spent_returns_directly",
  "sort_by_tags",
  "sort_tags",
  "sort_column",
  "sort_descending",
  "stat_block_needs",
];
const CARD_TYPE_FIELDS = ["type_title", "details", "tags"];
const HAND_TEMPLATE_FIELDS = ["name", "id_hand_type", "slots", "starting_draw"];
const CARD_FIELDS = [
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

/**
 * Whether two JSON values are the same: objects by their keys whatever the
 * order, arrays item by item, and a missing value the same as null, since a
 * snapshot function writes every key and a null is a null.
 */
function same(a: unknown, b: unknown): boolean {
  const x = a ?? null;
  const y = b ?? null;
  if (x === y) return true;
  if (typeof x !== "object" || typeof y !== "object" || x === null || y === null) return false;
  if (Array.isArray(x) || Array.isArray(y)) {
    return (
      Array.isArray(x) &&
      Array.isArray(y) &&
      x.length === y.length &&
      x.every((value, at) => same(value, y[at]))
    );
  }
  const xs = x as Record<string, unknown>;
  const ys = y as Record<string, unknown>;
  return [...new Set([...Object.keys(xs), ...Object.keys(ys)])].every((key) =>
    same(xs[key], ys[key]),
  );
}

const text = (value: unknown): string | null => (typeof value === "string" ? value : null);

/** A card without its place in the manual order, which Update does not count as a change. */
function withoutOrder(card: Snapshot): Snapshot {
  const { sort_order: _order, ...rest } = card;
  void _order;
  return rest;
}

/** The keys of `order` first, then any other key of the snapshots, sorted. */
function fieldKeys(order: string[], snapshots: Snapshot[]): string[] {
  const known = new Set(order);
  const others = new Set(
    snapshots.flatMap((one) => Object.keys(one)).filter((key) => !known.has(key)),
  );
  return [...order, ...[...others].sort()];
}

/** The copy and the design, with the lookups every comparison needs. */
type Context = {
  copy: CopyState;
  design: DesignState;
  copyTypeById: Map<number, CopyCardType>;
  copyTypeBySource: Map<number, CopyCardType>;
  copyCardSources: Set<number>;
  designTypeById: Map<number, DesignPart>;
  designCardById: Map<number, DesignPart>;
  copyTemplateBySource: Map<number, CopyHandTemplate>;
  designTemplateById: Map<number, DesignPart>;
};

function context(copy: CopyState, design: DesignState): Context {
  const sourced = <T extends CopyCardType>(rows: T[]) =>
    rows.filter((row): row is T & { sourceId: number } => row.sourceId !== null);
  return {
    copy,
    design,
    copyTypeById: new Map(copy.cardTypes.map((type) => [type.id, type])),
    copyTypeBySource: new Map(sourced(copy.cardTypes).map((type) => [type.sourceId, type])),
    copyCardSources: new Set(sourced(copy.cards).map((card) => card.sourceId)),
    designTypeById: new Map(design.cardTypes.map((type) => [type.id, type])),
    designCardById: new Map(design.cards.map((card) => [card.id, card])),
    copyTemplateBySource: new Map(
      sourced(copy.handTemplates).map((template) => [template.sourceId, template]),
    ),
    designTemplateById: new Map(design.handTemplates.map((template) => [template.id, template])),
  };
}

/**
 * A copy's card as the design would hold it: its card type as that type's
 * source in the design. A card type of the story's own has no source, so it
 * becomes a value no design id can equal, and a card the storyteller filed
 * under one of their own types reads as changed by them.
 */
function asDesign(ctx: Context, card: Snapshot): Snapshot {
  const id = card.id_card_type;
  if (id === null || id === undefined) return { ...card, id_card_type: null };
  const source = ctx.copyTypeById.get(id as number)?.sourceId;
  return { ...card, id_card_type: source ?? `own:${String(id)}` };
}

/** A snapshot's card type (a design id) by its title then: the copy type's snapshot of it, else the design's title now. */
function titleThen(ctx: Context, id: unknown): string | null {
  if (typeof id !== "number") return null;
  return (
    text(ctx.copyTypeBySource.get(id)?.snapshot?.type_title) ??
    text(ctx.designTypeById.get(id)?.content.type_title)
  );
}

const titleNow = (ctx: Context, id: unknown): string | null =>
  typeof id === "number" ? text(ctx.designTypeById.get(id)?.content.type_title) : null;

const copyTitle = (ctx: Context, id: unknown): string | null =>
  typeof id === "number" ? text(ctx.copyTypeById.get(id)?.content.type_title) : null;

/**
 * The fields worth showing for a part the design changed: those the design
 * changed (then differs from now) and those where the copy differs from the
 * design now. `yours` is compared as the design would hold it.
 */
function changedKeys(order: string[], then: Snapshot, now: Snapshot, yours: Snapshot): string[] {
  return fieldKeys(order, [then, now, yours]).filter(
    (key) => !same(then[key], now[key]) || !same(yours[key], now[key]),
  );
}

/** The fields the storyteller changed on a part the design removed. */
function yourKeys(order: string[], then: Snapshot, yours: Snapshot): string[] {
  return fieldKeys(order, [then, yours]).filter((key) => !same(then[key], yours[key]));
}

const plainField = (
  key: string,
  then: Snapshot,
  now: Snapshot | null,
  yours: Snapshot,
): UpdateField => ({
  field: key,
  designThen: then[key] ?? null,
  designNow: now ? (now[key] ?? null) : null,
  yours: yours[key] ?? null,
});

/** A card's field; its card type given by title, as the reader knows it. */
function cardField(
  ctx: Context,
  key: string,
  then: Snapshot,
  now: Snapshot | null,
  yours: Snapshot,
): UpdateField {
  if (key !== "id_card_type") return plainField(key, then, now, yours);
  return {
    field: "card_type",
    designThen: titleThen(ctx, then.id_card_type),
    designNow: now ? titleNow(ctx, now.id_card_type) : null,
    yours: copyTitle(ctx, yours.id_card_type),
  };
}

/** A hand type id as the layout the hand form names it; the id itself for one no layout names. */
function layoutLabel(value: unknown): unknown {
  const layout = (Object.keys(HAND_LAYOUTS) as HandLayout[]).find(
    (one) => HAND_LAYOUTS[one] === value,
  );
  return layout && layout in LAYOUT_LABELS
    ? LAYOUT_LABELS[layout as keyof typeof LAYOUT_LABELS]
    : (value ?? null);
}

/** A hand template's field; its hand type given as its layout, as the reader knows it. */
function templateField(
  key: string,
  then: Snapshot,
  now: Snapshot | null,
  yours: Snapshot,
): UpdateField {
  if (key !== "id_hand_type") return plainField(key, then, now, yours);
  return {
    field: "layout",
    designThen: layoutLabel(then.id_hand_type),
    designNow: now ? layoutLabel(now.id_hand_type) : null,
    yours: layoutLabel(yours.id_hand_type),
  };
}

/** What taking an item writes: the settings, or a card type, card or hand template by the design's id or the copy's. */
type Target =
  | { part: "settings" }
  | {
      part: "type" | "card" | "template";
      change: UpdateChange;
      designId: number;
      copyId: number | null;
    };

type Offer = { item: UpdateItem; target: Target };

function settingsOffer(ctx: Context): Offer | null {
  const { content: yours, snapshot } = ctx.copy.settings;
  const now = ctx.design.settings;
  if (snapshot && same(now, snapshot)) return null;
  // A copy with no snapshot of its settings cannot say what changed, so it is
  // offered as changed by both, and left unticked.
  const then = snapshot ?? {};
  const byYou = !snapshot || !same(yours, snapshot);
  return {
    item: {
      key: "settings",
      group: "settings",
      change: "changed",
      title: text(yours.name) ?? "",
      cardTypeTitle: null,
      ticked: !byYou,
      changedByYou: byYou,
      fields: changedKeys(SETTINGS_FIELDS, then, now, yours).map((key) =>
        plainField(key, then, now, yours),
      ),
      dealt: 0,
      following: 0,
    },
    target: { part: "settings" },
  };
}

function cardTypeOffers(ctx: Context): Offer[] {
  const offers: Offer[] = [];
  for (const type of ctx.copy.cardTypes) {
    // The story's own card types are never offered.
    if (type.sourceId === null) continue;
    const now = ctx.designTypeById.get(type.sourceId);
    const then = type.snapshot ?? {};
    const byYou = !type.snapshot || !same(type.content, type.snapshot);
    const base = {
      key: `type:${type.sourceId}`,
      group: "cardType" as const,
      title: text(type.content.type_title) ?? "",
      cardTypeTitle: null,
      ticked: !byYou,
      changedByYou: byYou,
      dealt: 0,
      following: 0,
    };
    if (!now) {
      offers.push({
        item: {
          ...base,
          change: "removed",
          fields: byYou
            ? yourKeys(CARD_TYPE_FIELDS, then, type.content).map((key) =>
                plainField(key, then, null, type.content),
              )
            : [],
        },
        target: { part: "type", change: "removed", designId: type.sourceId, copyId: type.id },
      });
    } else if (!type.snapshot || !same(now.content, type.snapshot)) {
      offers.push({
        item: {
          ...base,
          change: "changed",
          fields: changedKeys(CARD_TYPE_FIELDS, then, now.content, type.content).map((key) =>
            plainField(key, then, now.content, type.content),
          ),
        },
        target: { part: "type", change: "changed", designId: now.id, copyId: type.id },
      });
    }
    // Changed only by the storyteller, or not at all: nothing to offer.
  }
  for (const now of ctx.design.cardTypes) {
    // A design card type the copy has not got: new when the design added it
    // after the copy's version; otherwise the storyteller removed it, and it
    // is not offered back.
    if (ctx.copyTypeBySource.has(now.id) || now.addedInVersion <= ctx.copy.deckDesignVersion) {
      continue;
    }
    offers.push({
      item: {
        key: `type:${now.id}`,
        group: "cardType",
        change: "new",
        title: text(now.content.type_title) ?? "",
        cardTypeTitle: null,
        ticked: true,
        changedByYou: false,
        fields: [],
        dealt: 0,
        following: 0,
      },
      target: { part: "type", change: "new", designId: now.id, copyId: null },
    });
  }
  return offers;
}

function handTemplateOffers(ctx: Context): Offer[] {
  const offers: Offer[] = [];
  for (const template of ctx.copy.handTemplates) {
    // The story's own templates are never offered.
    if (template.sourceId === null) continue;
    const now = ctx.designTemplateById.get(template.sourceId);
    const then = template.snapshot ?? {};
    const byYou = !template.snapshot || !same(template.content, template.snapshot);
    const base = {
      key: `hand:${template.sourceId}`,
      group: "handTemplate" as const,
      title: text(template.content.name) ?? "",
      cardTypeTitle: null,
      ticked: !byYou,
      changedByYou: byYou,
      dealt: 0,
    };
    if (!now) {
      offers.push({
        item: {
          ...base,
          change: "removed",
          fields: byYou
            ? yourKeys(HAND_TEMPLATE_FIELDS, then, template.content).map((key) =>
                templateField(key, then, null, template.content),
              )
            : [],
          following: template.following,
        },
        target: {
          part: "template",
          change: "removed",
          designId: template.sourceId,
          copyId: template.id,
        },
      });
    } else if (!template.snapshot || !same(now.content, template.snapshot)) {
      offers.push({
        item: {
          ...base,
          change: "changed",
          fields: changedKeys(HAND_TEMPLATE_FIELDS, then, now.content, template.content).map(
            (key) => templateField(key, then, now.content, template.content),
          ),
          following: 0,
        },
        target: { part: "template", change: "changed", designId: now.id, copyId: template.id },
      });
    }
    // Changed only by the storyteller, or not at all: nothing to offer.
  }
  for (const now of ctx.design.handTemplates) {
    // As for card types: new after the copy's version, or deleted by the
    // storyteller and not offered back.
    if (ctx.copyTemplateBySource.has(now.id) || now.addedInVersion <= ctx.copy.deckDesignVersion) {
      continue;
    }
    offers.push({
      item: {
        key: `hand:${now.id}`,
        group: "handTemplate",
        change: "new",
        title: text(now.content.name) ?? "",
        cardTypeTitle: null,
        ticked: true,
        changedByYou: false,
        fields: [],
        dealt: 0,
        following: 0,
      },
      target: { part: "template", change: "new", designId: now.id, copyId: null },
    });
  }
  return offers;
}

function cardOffers(ctx: Context): Offer[] {
  const offers: Offer[] = [];
  for (const card of ctx.copy.cards) {
    // The story's own cards are never offered.
    if (card.sourceId === null) continue;
    const now = ctx.designCardById.get(card.sourceId);
    // Compared and listed without sort_order, on every side.
    const then = withoutOrder(card.snapshot ?? {});
    const yours = withoutOrder(asDesign(ctx, card.content));
    const byYou = !card.snapshot || !same(yours, then);
    const base = {
      key: `card:${card.sourceId}`,
      title: text(card.content.title) ?? "",
      cardTypeTitle: copyTitle(ctx, card.content.id_card_type),
      ticked: !byYou,
      changedByYou: byYou,
    };
    if (!now) {
      offers.push({
        item: {
          ...base,
          group: "removedCard",
          change: "removed",
          fields: byYou
            ? yourKeys(CARD_FIELDS, then, yours).map((key) =>
                cardField(ctx, key, then, null, card.content),
              )
            : [],
          dealt: card.dealt,
          following: 0,
        },
        target: { part: "card", change: "removed", designId: card.sourceId, copyId: card.id },
      });
    } else if (!card.snapshot || !same(withoutOrder(now.content), then)) {
      offers.push({
        item: {
          ...base,
          group: "changedCard",
          change: "changed",
          fields: changedKeys(CARD_FIELDS, then, withoutOrder(now.content), yours).map((key) =>
            cardField(ctx, key, then, now.content, card.content),
          ),
          dealt: 0,
          following: 0,
        },
        target: { part: "card", change: "changed", designId: now.id, copyId: card.id },
      });
    }
  }
  for (const now of ctx.design.cards) {
    // As for card types: new after the copy's version, or removed by the
    // storyteller and not offered back, whatever the design did to it since.
    if (ctx.copyCardSources.has(now.id) || now.addedInVersion <= ctx.copy.deckDesignVersion) {
      continue;
    }
    offers.push({
      item: {
        key: `card:${now.id}`,
        group: "newCard",
        change: "new",
        title: text(now.content.title) ?? "",
        cardTypeTitle: titleNow(ctx, now.content.id_card_type),
        ticked: true,
        changedByYou: false,
        fields: [],
        dealt: 0,
        following: 0,
      },
      target: { part: "card", change: "new", designId: now.id, copyId: null },
    });
  }
  return offers;
}

const byTitle = (a: UpdateItem, b: UpdateItem) =>
  a.title.localeCompare(b.title) || a.key.localeCompare(b.key);

/** New cards by card type title, the untyped last, then by title. */
function byCardTypeThenTitle(a: UpdateItem, b: UpdateItem): number {
  if (a.cardTypeTitle !== b.cardTypeTitle) {
    if (a.cardTypeTitle === null) return 1;
    if (b.cardTypeTitle === null) return -1;
    const byType = a.cardTypeTitle.localeCompare(b.cardTypeTitle);
    if (byType) return byType;
  }
  return byTitle(a, b);
}

/** Every offer, in the dialog's order: settings, card types, hand templates, new cards, changed cards, removed cards. */
function offersOf(copy: CopyState, design: DesignState): Offer[] {
  const ctx = context(copy, design);
  const settings = settingsOffer(ctx);
  const cards = cardOffers(ctx);
  const inGroup = (group: UpdateGroup) => cards.filter((offer) => offer.item.group === group);
  const sorted = (offers: Offer[], compare: (a: UpdateItem, b: UpdateItem) => number) =>
    [...offers].sort((a, b) => compare(a.item, b.item));
  return [
    ...(settings ? [settings] : []),
    ...sorted(cardTypeOffers(ctx), byTitle),
    ...sorted(handTemplateOffers(ctx), byTitle),
    ...sorted(inGroup("newCard"), byCardTypeThenTitle),
    ...sorted(inGroup("changedCard"), byTitle),
    ...sorted(inGroup("removedCard"), byTitle),
  ];
}

/**
 * What Update offers a copy from its design, each item ticked or not by
 * default (spec Domain "Update"):
 * - new in the design (a card or card type added after the copy's version,
 *   and not in the copy): ticked;
 * - changed in the design (the design's differs from the snapshot): ticked,
 *   unless the copy differs from the snapshot too (changed by you, unticked);
 * - removed from the design (the copy's source is no longer in it): ticked,
 *   unless the storyteller changed it.
 * Not offered: what only the storyteller changed; a design part the copy no
 * longer has though it existed at the copy's version (they removed it, so it
 * is not offered back, whatever the design did to it since); and the story's
 * own cards and card types, which have no source.
 */
export function deckUpdateItems(copy: CopyState, design: DesignState): UpdateItem[] {
  return offersOf(copy, design).map((offer) => offer.item);
}

const noChanges = (): DeckChanges => ({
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

function inIdOrder(changes: DeckChanges): DeckChanges {
  const sorted = (ids: number[]) => [...ids].sort((a, b) => a - b);
  return {
    settings: changes.settings,
    insertTypes: sorted(changes.insertTypes),
    overwriteTypes: sorted(changes.overwriteTypes),
    deleteTypes: sorted(changes.deleteTypes),
    insertCards: sorted(changes.insertCards),
    overwriteCards: sorted(changes.overwriteCards),
    deleteCards: sorted(changes.deleteCards),
    insertTemplates: sorted(changes.insertTemplates),
    overwriteTemplates: sorted(changes.overwriteTemplates),
    deleteTemplates: sorted(changes.deleteTemplates),
    takeCardOrder: changes.takeCardOrder,
  };
}

/**
 * What Apply writes for the items whose keys the storyteller ticked. A key
 * that names nothing offered is left alone: the copy was changed, or the key
 * is not one of ours, and either way there is nothing of the design's to take
 * for it.
 */
export function changesTaking(
  copy: CopyState,
  design: DesignState,
  takeKeys: readonly string[],
): DeckChanges {
  const taking = new Set(takeKeys);
  const changes = noChanges();
  for (const { item, target } of offersOf(copy, design)) {
    if (!taking.has(item.key)) continue;
    if (target.part === "settings") {
      changes.settings = true;
      continue;
    }
    const lists =
      target.part === "type"
        ? {
            insert: changes.insertTypes,
            overwrite: changes.overwriteTypes,
            remove: changes.deleteTypes,
          }
        : target.part === "template"
          ? {
              insert: changes.insertTemplates,
              overwrite: changes.overwriteTemplates,
              remove: changes.deleteTemplates,
            }
          : {
              insert: changes.insertCards,
              overwrite: changes.overwriteCards,
              remove: changes.deleteCards,
            };
    if (target.change === "new") lists.insert.push(target.designId);
    if (target.change === "changed") lists.overwrite.push(target.designId);
    if (target.change === "removed" && target.copyId !== null) lists.remove.push(target.copyId);
  }
  return inIdOrder(changes);
}

/**
 * What Take everything writes to make the copy the design again: settings,
 * card types, hand templates and cards that differ are overwritten (what only the storyteller
 * changed included, and a card's place in the manual order, which Update
 * leaves alone), the design's parts the copy lacks are inserted (new ones,
 * and those the storyteller removed), and the copy's parts the design lacks
 * are deleted (those the design removed, and the story's own).
 */
export function changesReplacing(copy: CopyState, design: DesignState): DeckChanges {
  const ctx = context(copy, design);
  const changes = noChanges();
  // The copy becomes the design exactly, its cards' order included.
  changes.takeCardOrder = true;
  changes.settings = !same(copy.settings.content, design.settings);
  for (const type of copy.cardTypes) {
    const now = type.sourceId === null ? undefined : ctx.designTypeById.get(type.sourceId);
    if (!now) changes.deleteTypes.push(type.id);
    else if (!same(type.content, now.content)) changes.overwriteTypes.push(now.id);
  }
  for (const now of design.cardTypes) {
    if (!ctx.copyTypeBySource.has(now.id)) changes.insertTypes.push(now.id);
  }
  for (const card of copy.cards) {
    const now = card.sourceId === null ? undefined : ctx.designCardById.get(card.sourceId);
    if (!now) changes.deleteCards.push(card.id);
    else if (!same(asDesign(ctx, card.content), now.content)) changes.overwriteCards.push(now.id);
  }
  for (const now of design.cards) {
    if (!ctx.copyCardSources.has(now.id)) changes.insertCards.push(now.id);
  }
  for (const template of copy.handTemplates) {
    const now =
      template.sourceId === null ? undefined : ctx.designTemplateById.get(template.sourceId);
    if (!now) changes.deleteTemplates.push(template.id);
    else if (!same(template.content, now.content)) changes.overwriteTemplates.push(now.id);
  }
  for (const now of design.handTemplates) {
    if (!ctx.copyTemplateBySource.has(now.id)) changes.insertTemplates.push(now.id);
  }
  return inIdOrder(changes);
}

/**
 * What Take everything would cost the storyteller (ReplaceLosses). A change
 * of theirs that the design made the same way is not lost, so it is not
 * counted; the design's new cards are not theirs to get back, so they are not
 * counted as restored.
 */
export function deckReplaceLosses(copy: CopyState, design: DesignState): ReplaceLosses {
  const ctx = context(copy, design);
  const losses: ReplaceLosses = {
    overwritten: 0,
    restored: 0,
    ownCards: 0,
    dealtReturned: 0,
    handsLetGo: 0,
  };
  for (const card of copy.cards) {
    if (card.sourceId === null) {
      losses.ownCards += 1;
      losses.dealtReturned += card.dealt;
      continue;
    }
    // A card moved in the copy's order is not one the storyteller changed.
    const yours = withoutOrder(asDesign(ctx, card.content));
    const byYou = !card.snapshot || !same(yours, withoutOrder(card.snapshot));
    const now = ctx.designCardById.get(card.sourceId);
    if (!now) {
      losses.dealtReturned += card.dealt;
      if (byYou) losses.overwritten += 1;
    } else if (byYou && !same(yours, withoutOrder(now.content))) {
      losses.overwritten += 1;
    }
  }
  losses.restored = design.cards.filter(
    (now) => !ctx.copyCardSources.has(now.id) && now.addedInVersion <= copy.deckDesignVersion,
  ).length;
  // The templates that go: the story's own, and those the design removed.
  for (const template of copy.handTemplates) {
    if (template.sourceId === null || !ctx.designTemplateById.has(template.sourceId)) {
      losses.handsLetGo += template.following;
    }
  }
  return losses;
}

/**
 * A card type title that two of the copy's card types would share once the
 * changes are written, or null. A deck's titles are unique
 * (s_card_types_id_deck_type_title_key): a type of the storyteller's own may
 * already carry the title of one the design adds or renames to. Titles that
 * the same changes free, by deleting or renaming a type, are free.
 */
export function clashingTypeTitle(
  copy: CopyState,
  design: DesignState,
  changes: DeckChanges,
): string | null {
  const ctx = context(copy, design);
  const deleted = new Set(changes.deleteTypes);
  const overwritten = new Set(changes.overwriteTypes);
  const titles: unknown[] = [];
  for (const type of copy.cardTypes) {
    if (deleted.has(type.id)) continue;
    const taken =
      type.sourceId !== null && overwritten.has(type.sourceId)
        ? ctx.designTypeById.get(type.sourceId)?.content
        : undefined;
    titles.push((taken ?? type.content).type_title);
  }
  for (const id of changes.insertTypes) titles.push(ctx.designTypeById.get(id)?.content.type_title);
  const seen = new Set<unknown>();
  for (const title of titles) {
    if (seen.has(title)) return text(title);
    seen.add(title);
  }
  return null;
}

/**
 * A hand template name that two of the copy's templates would share once the
 * changes are written, or null, as clashingTypeTitle finds for card types: a
 * template of the storyteller's own may already carry the name of one the
 * design adds or renames to (hand_templates_id_deck_name_key).
 */
export function clashingTemplateName(
  copy: CopyState,
  design: DesignState,
  changes: DeckChanges,
): string | null {
  const ctx = context(copy, design);
  const deleted = new Set(changes.deleteTemplates);
  const overwritten = new Set(changes.overwriteTemplates);
  const names: unknown[] = [];
  for (const template of copy.handTemplates) {
    if (deleted.has(template.id)) continue;
    const taken =
      template.sourceId !== null && overwritten.has(template.sourceId)
        ? ctx.designTemplateById.get(template.sourceId)?.content
        : undefined;
    names.push((taken ?? template.content).name);
  }
  for (const id of changes.insertTemplates) {
    names.push(ctx.designTemplateById.get(id)?.content.name);
  }
  const seen = new Set<unknown>();
  for (const name of names) {
    if (seen.has(name)) return text(name);
    seen.add(name);
  }
  return null;
}
