"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import {
  Badge,
  Box,
  Button,
  Checkbox,
  Dialog,
  Heading,
  HStack,
  Portal,
  Stack,
  Text,
  VisuallyHidden,
} from "@chakra-ui/react";
import { FormError } from "@/components/forms/form-error";
import {
  dealtLine,
  fieldLabel,
  fieldValue,
  followingLine,
  replaceLossLines,
} from "@/lib/deck-update-words";
import {
  sa_getDeckUpdate,
  sa_replaceDeckFromDesign,
  sa_updateDeckFromDesign,
  type Deck,
  type DeckUpdate,
  type DeckUpdateResult,
  type UpdateField,
  type UpdateItem,
} from "./update-actions";

type Props = {
  /** The story's copy to update. */
  idDeck: number;
  /** The copy's name and its design's, as the line or the section that opened the dialog shows them. */
  deckName: string;
  designName: string;
  /**
   * The dialog is done: with the deck as Apply or Take everything left it,
   * or null when it was closed having taken nothing. The caller unmounts it.
   */
  onDone: (deck: Deck | null) => void;
};

/**
 * What the dialog holds of the review: being read, not readable, nothing to
 * read (the design is gone, or the deck is no longer the caller's copy), or
 * what Update offers with the keys ticked so far.
 */
type Review =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "gone" }
  | { state: "ready"; update: DeckUpdate; ticked: Set<string> };

const READ_FAILED = "What the design changed could not be read. Try again.";
const DESIGN_GONE = "That deck design no longer exists.";

/** The review as Update reads it, every item ticked or not as Update decides. */
async function readReview(idDeck: number): Promise<Review> {
  try {
    const update = await sa_getDeckUpdate(idDeck);
    if (!update) return { state: "gone" };
    const ticked = new Set(update.items.filter((item) => item.ticked).map((item) => item.key));
    return { state: "ready", update, ticked };
  } catch {
    return { state: "failed" };
  }
}

// What ticking an item does, as its checkbox is named: the name says what
// the tick acts on ("Take Cure Light Wounds", "Remove Purify Food"), while
// the words beside the box are the item's own.
function tickName(item: UpdateItem): string {
  if (item.group === "settings") return `Take the settings of ${item.title}`;
  if (item.group === "cardType") {
    return `${item.change === "removed" ? "Remove" : "Take"} card type ${item.title}`;
  }
  if (item.group === "handTemplate") {
    return `${item.change === "removed" ? "Remove" : "Take"} hand template ${item.title}`;
  }
  return `${item.group === "removedCard" ? "Remove" : "Take"} ${item.title}`;
}

// What the design did to a card type or a hand template, beside its tick.
const PART_CHANGE: Record<UpdateItem["change"], string> = {
  new: "new in the design",
  changed: "changed in the design",
  removed: "removed from the design",
};

/**
 * A checkbox's words: `name` for the reader of the page's structure, which
 * says what the tick acts on, and the words shown beside the box, which are
 * left out of it. The name is the label's content because Zag labels the
 * hidden input by the label (aria-labelledby), which an aria-label on the
 * input could not override.
 */
function TickLabel({ name, children }: { name: string; children: ReactNode }) {
  return (
    <Checkbox.Label>
      <VisuallyHidden>{name}</VisuallyHidden>
      <span aria-hidden="true">{children}</span>
    </Checkbox.Label>
  );
}

/** A heading and what is under it, as one named group. */
function Section({ heading, children }: { heading: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <Stack gap="2" role="group" aria-labelledby={headingId}>
      <Heading as="h3" size="sm" id={headingId}>
        {heading}
      </Heading>
      {children}
    </Stack>
  );
}

/**
 * One field that differs: the design's when the copy last took it and now,
 * then the storyteller's when it is neither. A field only the storyteller
 * changed shows the design's as unchanged, since taking the item undoes
 * theirs; a part the design removed shows what the design had. Values are
 * compared as they are shown.
 */
function FieldLines({ item, field }: { item: UpdateItem; field: UpdateField }) {
  const then = fieldValue(field.field, field.designThen);
  const now = fieldValue(field.field, field.designNow);
  const yours = fieldValue(field.field, field.yours);
  const removed = item.change === "removed";
  const design = removed
    ? `The design had: ${then}`
    : then === now
      ? `The design: ${now}, unchanged`
      : `The design: ${then} → ${now}`;
  const showYours = yours !== then && (removed || yours !== now);
  return (
    <Box textStyle="xs">
      <Text fontWeight="medium">{fieldLabel(item.group, field.field)}</Text>
      <Text whiteSpace="pre-wrap">{design}</Text>
      {showYours && <Text whiteSpace="pre-wrap">Yours: {yours}</Text>}
    </Box>
  );
}

/** One item: its tick, what it is, and the fields that differ. */
function ItemRow({
  item,
  ticked,
  onTick,
}: {
  item: UpdateItem;
  ticked: boolean;
  onTick: (keys: string[], on: boolean) => void;
}) {
  return (
    <Box as="li">
      <Stack gap="1">
        <HStack gap="2" wrap="wrap">
          <Checkbox.Root
            checked={ticked}
            onCheckedChange={(details) => onTick([item.key], details.checked === true)}
          >
            <Checkbox.HiddenInput />
            <Checkbox.Control />
            <TickLabel name={tickName(item)}>{item.title}</TickLabel>
          </Checkbox.Root>
          {(item.group === "cardType" || item.group === "handTemplate") && (
            <Text textStyle="xs" color="fg.muted">
              {PART_CHANGE[item.change]}
            </Text>
          )}
          {item.changedByYou && (
            <Badge colorPalette="orange" size="sm">
              Changed by you as well
            </Badge>
          )}
          {item.dealt > 0 && (
            <Text textStyle="xs" color="fg.muted">
              {dealtLine(item.dealt)}
            </Text>
          )}
          {item.following > 0 && (
            <Text textStyle="xs" color="fg.muted">
              {followingLine(item.following)}
            </Text>
          )}
        </HStack>
        {item.fields.length > 0 && (
          <Stack gap="1.5" ps="6">
            {item.fields.map((field) => (
              <FieldLines key={field.field} item={item} field={field} />
            ))}
          </Stack>
        )}
      </Stack>
    </Box>
  );
}

function ItemList({
  items,
  ticked,
  onTick,
}: {
  items: UpdateItem[];
  ticked: Set<string>;
  onTick: (keys: string[], on: boolean) => void;
}) {
  return (
    <Stack as="ul" gap="3">
      {items.map((item) => (
        <ItemRow key={item.key} item={item} ticked={ticked.has(item.key)} onTick={onTick} />
      ))}
    </Stack>
  );
}

/**
 * The new cards of one card type under a tick of their own, which takes or
 * leaves them all: three class decks each skip the other classes' new
 * spells in one click. It shows a dash while only some are ticked.
 */
function TypeGroup({
  title,
  items,
  ticked,
  onTick,
}: {
  title: string | null;
  items: UpdateItem[];
  ticked: Set<string>;
  onTick: (keys: string[], on: boolean) => void;
}) {
  const keys = items.map((item) => item.key);
  const all = keys.every((key) => ticked.has(key));
  const some = keys.some((key) => ticked.has(key));
  const shown = title ?? "No card type";
  return (
    <Stack gap="2" role="group" aria-label={shown}>
      <Checkbox.Root
        checked={all ? true : some ? "indeterminate" : false}
        onCheckedChange={() => onTick(keys, !all)}
      >
        <Checkbox.HiddenInput />
        <Checkbox.Control />
        <TickLabel
          name={title === null ? "Take all cards with no card type" : `Take all ${title} cards`}
        >
          <Text as="span" fontWeight="semibold">
            {shown}
          </Text>
        </TickLabel>
      </Checkbox.Root>
      <Box ps="6">
        <ItemList items={items} ticked={ticked} onTick={onTick} />
      </Box>
    </Stack>
  );
}

/** The new cards, by card type in the order Update lists them (untyped last). */
function NewCards({
  items,
  ticked,
  onTick,
}: {
  items: UpdateItem[];
  ticked: Set<string>;
  onTick: (keys: string[], on: boolean) => void;
}) {
  const groups: { title: string | null; items: UpdateItem[] }[] = [];
  for (const item of items) {
    const group = groups.find((one) => one.title === item.cardTypeTitle);
    if (group) group.items.push(item);
    else groups.push({ title: item.cardTypeTitle, items: [item] });
  }
  return (
    <Stack gap="4">
      {groups.map((group) => (
        <TypeGroup
          key={group.title ?? ""}
          title={group.title}
          items={group.items}
          ticked={ticked}
          onTick={onTick}
        />
      ))}
    </Stack>
  );
}

/**
 * Update, for a story's copy of a deck design: what the design changed since
 * the copy's version, grouped as the deck's settings, its card types, its
 * hand templates, the cards new in the design (by card type, a tick per
 * type), the cards it
 * changed and the cards it removed, each ticked or not as Update decides
 * (lib/deck-update.ts): what the storyteller changed as well is flagged and
 * left unticked. Apply takes the ticked items; Take everything, after saying
 * what of the storyteller's goes, makes the copy the design again. Both send
 * the versions the review was read at, so a design or a copy that changed
 * meanwhile is refused, inline, with a way to review it again. A success
 * hands back the deck and the caller closes the dialog, whose line or row
 * then shows the copy at the design's version. Mounted when opened.
 */
export function UpdateDeckDialog({ idDeck, deckName, designName, onDone }: Props) {
  const [review, setReview] = useState<Review>({ state: "loading" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const confirmId = useId();

  useEffect(() => {
    let stale = false;
    void readReview(idDeck).then((read) => {
      if (!stale) setReview(read);
    });
    return () => {
      stale = true;
    };
  }, [idDeck]);

  function reviewAgain() {
    setReview({ state: "loading" });
    setError(null);
    setConfirming(false);
    void readReview(idDeck).then(setReview);
  }

  function tick(keys: string[], on: boolean) {
    setReview((was) => {
      if (was.state !== "ready") return was;
      const ticked = new Set(was.ticked);
      for (const key of keys) {
        if (on) ticked.add(key);
        else ticked.delete(key);
      }
      return { ...was, ticked };
    });
  }

  async function run(action: () => Promise<DeckUpdateResult>, failed: string) {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      if (!result.ok) {
        setError(result.error);
        setConfirming(false);
        return;
      }
      onDone(result.deck);
    } catch {
      setError(failed);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  const ready = review.state === "ready" ? review : null;

  function apply() {
    if (!ready) return;
    const { designVersion, deckVersion, items } = ready.update;
    const keys = items.filter((item) => ready.ticked.has(item.key)).map((item) => item.key);
    void run(
      () => sa_updateDeckFromDesign(idDeck, designVersion, deckVersion, keys),
      "The update could not be applied. Try again.",
    );
  }

  function replace() {
    if (!ready) return;
    const { designVersion, deckVersion } = ready.update;
    void run(
      () => sa_replaceDeckFromDesign(idDeck, designVersion, deckVersion),
      "The deck could not be made the design again. Try again.",
    );
  }

  const problem = review.state === "failed" ? READ_FAILED : error;
  const items = ready?.update.items ?? [];
  const inGroup = (group: UpdateItem["group"]) => items.filter((item) => item.group === group);
  const lists: { heading: string; group: UpdateItem["group"] }[] = [
    { heading: "Deck settings", group: "settings" },
    { heading: "Card types", group: "cardType" },
    { heading: "Hand templates", group: "handTemplate" },
    { heading: "New in the design", group: "newCard" },
    { heading: "Changed in the design", group: "changedCard" },
    { heading: "Removed from the design", group: "removedCard" },
  ];
  const losses = ready ? replaceLossLines(ready.update.replaceLosses) : [];

  return (
    <Dialog.Root
      open
      size="lg"
      scrollBehavior="inside"
      onOpenChange={(details) => {
        if (!details.open && !busy) onDone(null);
      }}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header>
              <Dialog.Title>Update {deckName}</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              {review.state === "loading" && (
                <Text color="fg.muted">Reading what the design changed...</Text>
              )}
              {review.state === "gone" && <Text>{DESIGN_GONE}</Text>}
              {ready && (
                <Stack gap="5">
                  {items.length === 0 ? (
                    <Stack gap="1">
                      <Text>The design has nothing new for this deck.</Text>
                      <Text textStyle="sm" color="fg.muted">
                        Apply marks it as up to date with v{ready.update.designVersion}, changing
                        nothing in it.
                      </Text>
                    </Stack>
                  ) : (
                    <Text textStyle="sm" color="fg.muted">
                      What {designName} v{ready.update.designVersion} changed since this deck last
                      took from it. Apply takes what is ticked and leaves the rest as it is: a
                      change you skip comes back only if the design changes it again, and a new card
                      you skip does not come back.
                    </Text>
                  )}
                  {lists.map(({ heading, group }) => {
                    const listed = inGroup(group);
                    if (listed.length === 0) return null;
                    return (
                      <Section key={group} heading={heading}>
                        {group === "newCard" ? (
                          <NewCards items={listed} ticked={ready.ticked} onTick={tick} />
                        ) : (
                          <ItemList items={listed} ticked={ready.ticked} onTick={tick} />
                        )}
                      </Section>
                    );
                  })}
                </Stack>
              )}
            </Dialog.Body>
            <Dialog.Footer>
              <Stack w="full" gap="3">
                {problem && (
                  <HStack align="start" gap="3">
                    <Box flex="1">
                      <FormError message={problem} size="sm" />
                    </Box>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={reviewAgain}
                    >
                      Review again
                    </Button>
                  </HStack>
                )}
                {ready && confirming ? (
                  // The question stays in the dialog, where the review it
                  // replaces was: a popover would be one more layer over a
                  // modal, which keeps focus to itself.
                  <Stack
                    gap="2"
                    role="group"
                    aria-labelledby={confirmId}
                    borderWidth="1px"
                    borderColor="border.error"
                    rounded="md"
                    p="3"
                  >
                    <Text id={confirmId} fontWeight="semibold">
                      Take everything from {designName} v{ready.update.designVersion}?
                    </Text>
                    <Text textStyle="sm">
                      This deck&apos;s settings, card types, hand templates and cards become the
                      design&apos;s again.
                    </Text>
                    {losses.length > 0 && (
                      <Box as="ul" ps="5" listStyleType="disc" textStyle="sm">
                        {losses.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </Box>
                    )}
                    <HStack justify="space-between" gap="2">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        autoFocus
                        onClick={() => setConfirming(false)}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        colorPalette="red"
                        loading={busy}
                        onClick={replace}
                      >
                        Take everything
                      </Button>
                    </HStack>
                  </Stack>
                ) : (
                  <HStack justify="space-between" gap="2">
                    <Dialog.ActionTrigger asChild>
                      <Button type="button" variant="outline" disabled={busy}>
                        {ready ? "Cancel" : "Close"}
                      </Button>
                    </Dialog.ActionTrigger>
                    {ready && (
                      <HStack gap="2">
                        <Button
                          type="button"
                          variant="outline"
                          colorPalette="red"
                          disabled={busy}
                          onClick={() => {
                            setError(null);
                            setConfirming(true);
                          }}
                        >
                          Take everything
                        </Button>
                        <Button type="button" loading={busy} onClick={apply}>
                          Apply
                        </Button>
                      </HStack>
                    )}
                  </HStack>
                )}
              </Stack>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
