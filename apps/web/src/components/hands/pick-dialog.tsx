"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Button,
  chakra,
  Checkbox,
  Dialog,
  Field,
  Heading,
  HStack,
  Input,
  InputGroup,
  NativeSelect,
  Portal,
  Stack,
  Text,
  VisuallyHidden,
} from "@chakra-ui/react";
import { Info, Infinity as InfinityIcon, Minus, Plus, Search } from "lucide-react";
import { FormError } from "@/components/forms/form-error";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { WithTooltip } from "@/components/buttons/with-tooltip";
import { CardListControls } from "@/components/decks/card-list-controls";
import { CardPreviewButton } from "@/components/decks/card-preview-button";
import { useDeckView } from "@/components/decks/use-deck-view";
import { groupCards, hideValues, sortCards } from "@/lib/decks";
import { sa_listDecks } from "@/components/decks/actions";
import type { Hand } from "./actions";
import { pickSchema } from "@/lib/hand-schemas";
import { sa_getPickList, sa_pickCards } from "./actions";

type PickList = NonNullable<Awaited<ReturnType<typeof sa_getPickList>>>;
type PickEntry = PickList["deckCards"][number];

type Props = {
  hand: Hand;
  onPicked: (hand: Hand) => void;
  onClose: () => void;
};

/**
 * Choose cards by hand from one of the story's decks: a Supply's cards by
 * quantity, a Standard deck's by checkbox (none left, none to take), and
 * cards from the discard pile as checkboxes. The deck's cards show under its
 * group headings, with a search over their text and properties, the deck's
 * Filter and Ungroup (CardListControls) and a tag filter; none of them
 * changes what is chosen, and the footer counts it. One Pick sends it all in
 * one action. The hand's own decks come first, then the story's others.
 *
 * Each card's line starts with an info button that shows the card in a
 * popover (CardPreviewButton). A Supply card's quantity has a − and a +
 * before it, one fewer or one more within 0 and what may be taken; a card
 * with no limit says so with ∞. A card the hand already holds a copy of is
 * drawn on a tinted ground.
 */
export function PickDialog({ hand, onPicked, onClose }: Props) {
  const homeFirst = useMemo(
    () =>
      [...hand.decks].sort(
        (a, b) => Number(b.idDeck === hand.idDeck) - Number(a.idDeck === hand.idDeck),
      ),
    [hand.decks, hand.idDeck],
  );
  const [others, setOthers] = useState<{ idDeck: number; name: string }[]>([]);
  const [idDeck, setIdDeck] = useState<number | null>(homeFirst[0]?.idDeck ?? null);
  const [loaded, setLoaded] = useState<{
    idDeck: number;
    list: PickList | null;
  } | null>(null);
  // Whether the story's decks have been listed yet, so a hand with no deck
  // and nothing to choose says so rather than waiting for a deck to load.
  const [listing, setListing] = useState<"pending" | "done" | "failed">("pending");
  const [tag, setTag] = useState("");
  // Pick's search: what the cards' search text must contain, case ignored.
  const [query, setQuery] = useState("");
  // Ungrouped or not, and the values switched off: the person's view of the
  // deck, shared with the deck editor (Pick's decks are the story's own).
  const view = useDeckView({ idStory: hand.idStory }, idDeck);
  const [quantities, setQuantities] = useState<Record<number, string>>({});
  const [taken, setTaken] = useState<Set<number>>(new Set());
  const [fromDiscard, setFromDiscard] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // How many copies of each deck card the hand holds, by deck card.
  const held = useMemo(() => {
    const counts = new Map<number, number>();
    for (const card of hand.cards) counts.set(card.id, (counts.get(card.id) ?? 0) + 1);
    return counts;
  }, [hand.cards]);

  useEffect(() => {
    let current = true;
    sa_listDecks({ idStory: hand.idStory })
      .then((list) => {
        if (!current) return;
        setListing("done");
        const known = new Set(hand.decks.map((deck) => deck.idDeck));
        const rest = list
          .filter((deck) => !known.has(deck.idDeck))
          .map(({ idDeck, name }) => ({ idDeck, name }));
        setOthers(rest);
        // A hand with no decks yet starts on the story's first.
        setIdDeck((now) => now ?? rest[0]?.idDeck ?? null);
      })
      .catch(() => current && setListing("failed"));
    return () => {
      current = false;
    };
  }, [hand.idStory, hand.decks]);

  useEffect(() => {
    if (idDeck === null) return;
    let current = true;
    sa_getPickList(hand.idHand, idDeck)
      .then((list) => current && setLoaded({ idDeck, list }))
      .catch(() => current && setLoaded({ idDeck, list: null }));
    return () => {
      current = false;
    };
  }, [hand.idHand, idDeck]);

  const ready = loaded !== null && loaded.idDeck === idDeck;
  const list = ready ? loaded.list : null;
  const isSupply = list?.deck.kind === "SUPPLY";
  const tags = useMemo(
    () =>
      [...new Set(list?.deckCards.flatMap((entry) => entry.deckCard.tags) ?? [])].sort((a, b) =>
        a.localeCompare(b),
      ),
    [list],
  );
  // The deck's cards on screen: by the tag and the search, less the values
  // switched off, grouped under headings unless ungrouped. Filters change
  // what is shown, never what is chosen: a card given a quantity or a tick
  // stays chosen while hidden, and Pick deals it.
  const entryOf = new Map((list?.deckCards ?? []).map((entry) => [entry.deckCard.id, entry]));
  const needle = query.trim().toLowerCase();
  const order = list?.deck.order;
  const visible = order
    ? hideValues(
        sortCards(
          (list?.deckCards ?? [])
            .filter(
              (entry) =>
                (tag === "" || entry.deckCard.tags.includes(tag)) &&
                (needle === "" || entry.searchText.toLowerCase().includes(needle)),
            )
            .map((entry) => entry.deckCard),
          order,
          { grouped: !view.ungrouped },
        ),
        order,
        view.hidden,
      )
    : [];
  const grouped = !!order && !view.ungrouped && order.groupBy.length > 0;
  const groups = order && grouped ? groupCards(visible, order) : [];
  // Every card chosen, shown or not: a Supply's quantities, a Standard
  // deck's ticks and the cards from the discard pile.
  const chosen =
    (isSupply
      ? Object.values(quantities).reduce((sum, text) => sum + Math.max(0, Number(text) || 0), 0)
      : taken.size) + fromDiscard.size;

  function chooseDeck(next: number) {
    setIdDeck(next);
    setTag("");
    setQuery("");
    setQuantities({});
    setTaken(new Set());
    setFromDiscard(new Set());
    setError(null);
  }

  const toggle = (
    set: Set<number>,
    id: number,
    on: boolean,
    update: (next: Set<number>) => void,
  ) => {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    update(next);
  };

  async function pick() {
    if (idDeck === null || !list) return;
    const deckCards = isSupply
      ? list.deckCards
          .map((entry) => ({
            idDeckCard: entry.deckCard.id,
            quantity: Number(quantities[entry.deckCard.id] ?? 0),
          }))
          .filter((entry) => entry.quantity > 0)
      : list.deckCards
          .filter((entry) => taken.has(entry.deckCard.id))
          .map((entry) => ({ idDeckCard: entry.deckCard.id, quantity: 1 }));
    const parsed = pickSchema.safeParse({
      idDeck,
      deckCards,
      fromDiscard: list.discard
        .filter((card) => fromDiscard.has(card.idCard))
        .map((card) => card.idCard),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Choose at least one card.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await sa_pickCards(hand.idHand, parsed.data);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onPicked(result.hand);
      onClose();
    } catch {
      setError("The cards could not be picked. Try again.");
    } finally {
      setBusy(false);
    }
  }

  /**
   * A Supply card's quantity moved by its − or +, kept within 0 and `most`.
   * From the quantity as it stands when the press lands, so quick presses
   * each count.
   */
  function step(idDeckCard: number, by: number, most: number) {
    setQuantities((now) => {
      const current = Math.max(0, Number(now[idDeckCard]) || 0);
      return { ...now, [idDeckCard]: String(Math.min(most, Math.max(0, current + by))) };
    });
  }

  /**
   * One deck card's line: its info button, its quantity (a Supply) with its
   * − and +, or its checkbox, and how many are left; tinted when the hand
   * holds a copy.
   */
  function entryRow({ deckCard, left }: PickEntry) {
    const none = left !== null && left <= 0;
    // What one pick may take of it: what is left, and never more than 20.
    const most = Math.min(left ?? 20, 20);
    const quantity = Math.max(0, Number(quantities[deckCard.id]) || 0);
    const inHand = held.get(deckCard.id) ?? 0;
    // Tooltips drawn in place: the dialog hides what is outside it.
    const leftShown =
      left === null ? (
        <WithTooltip tooltip="Unlimited" portalled={false}>
          <chakra.span color="fg.muted" display="inline-flex" role="img" aria-label="Unlimited">
            <InfinityIcon size={16} />
          </chakra.span>
        </WithTooltip>
      ) : (
        <Text textStyle="sm" color="fg.muted">
          {left} left
        </Text>
      );
    const preview = <CardPreviewButton card={deckCard} icon={<Info />} portalled={false} />;
    return (
      <HStack
        key={deckCard.id}
        justify="space-between"
        gap="3"
        px="2"
        py="1"
        rounded="l2"
        bg={inHand > 0 ? "bg.muted" : undefined}
        data-in-hand={inHand > 0 || undefined}
      >
        {inHand > 0 && <VisuallyHidden>{inHand} in the hand</VisuallyHidden>}
        {isSupply ? (
          <>
            <HStack gap="1">
              {preview}
              <Text>{deckCard.title}</Text>
            </HStack>
            <HStack gap="2">
              {leftShown}
              <IconButtonWithTooltip
                label={`One fewer ${deckCard.title}`}
                tooltip="One fewer"
                portalled={false}
                outlined
                disabled={none || quantity <= 0}
                onClick={() => step(deckCard.id, -1, most)}
              >
                <Minus />
              </IconButtonWithTooltip>
              <IconButtonWithTooltip
                label={`One more ${deckCard.title}`}
                tooltip="One more"
                portalled={false}
                outlined
                disabled={none || quantity >= most}
                onClick={() => step(deckCard.id, 1, most)}
              >
                <Plus />
              </IconButtonWithTooltip>
              <Input
                type="number"
                size="sm"
                w="20"
                min={0}
                max={most}
                disabled={none}
                aria-label={`Quantity of ${deckCard.title}`}
                value={quantities[deckCard.id] ?? "0"}
                onChange={(event) =>
                  setQuantities({
                    ...quantities,
                    [deckCard.id]: event.target.value,
                  })
                }
              />
            </HStack>
          </>
        ) : (
          <>
            <HStack gap="1">
              {preview}
              <Checkbox.Root
                disabled={none}
                checked={taken.has(deckCard.id)}
                onCheckedChange={(details) =>
                  toggle(taken, deckCard.id, details.checked === true, setTaken)
                }
              >
                <Checkbox.HiddenInput />
                <Checkbox.Control />
                <Checkbox.Label>{deckCard.title}</Checkbox.Label>
              </Checkbox.Root>
            </HStack>
            {leftShown}
          </>
        )}
      </HStack>
    );
  }

  return (
    <Dialog.Root
      open
      scrollBehavior="inside"
      onOpenChange={(details) => !details.open && onClose()}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header>
              <Dialog.Title>Pick cards</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              <Stack gap="4">
                <FormError message={error} size="sm" />
                <Field.Root>
                  <Field.Label>Deck</Field.Label>
                  <NativeSelect.Root>
                    <NativeSelect.Field
                      value={idDeck ?? ""}
                      onChange={(event) => chooseDeck(Number(event.target.value))}
                    >
                      {[...homeFirst, ...others].map((deck) => (
                        <option key={deck.idDeck} value={deck.idDeck}>
                          {deck.name}
                        </option>
                      ))}
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                  </NativeSelect.Root>
                </Field.Root>
                {idDeck === null && listing === "pending" && (
                  <Text color="fg.muted">Loading the decks...</Text>
                )}
                {idDeck === null && listing === "done" && (
                  <Text color="fg.muted">This story has no decks yet.</Text>
                )}
                {idDeck === null && listing === "failed" && (
                  <Text color="fg.muted">The decks could not be listed. Try again.</Text>
                )}
                {idDeck !== null && !ready && <Text color="fg.muted">Loading the deck...</Text>}
                {ready && !list && <Text color="fg.muted">That deck could not be read.</Text>}
                {list && (
                  <>
                    <HStack gap="2" wrap="wrap" justify="flex-end">
                      <InputGroup startElement={<Search size={14} />} w="56">
                        <Input
                          type="search"
                          size="sm"
                          aria-label="Search cards"
                          placeholder="Search cards"
                          value={query}
                          onChange={(event) => setQuery(event.target.value)}
                        />
                      </InputGroup>
                      <CardListControls
                        order={list.deck.order}
                        cards={list.deckCards.map((entry) => entry.deckCard)}
                        view={view}
                        portalled={false}
                      />
                    </HStack>
                    <Field.Root>
                      <Field.Label>Tag</Field.Label>
                      <NativeSelect.Root>
                        <NativeSelect.Field
                          value={tag}
                          onChange={(event) => setTag(event.target.value)}
                        >
                          <option value="">Any</option>
                          {tags.map((one) => (
                            <option key={one} value={one}>
                              {one}
                            </option>
                          ))}
                        </NativeSelect.Field>
                        <NativeSelect.Indicator />
                      </NativeSelect.Root>
                    </Field.Root>
                    <Stack gap="2" role="group" aria-label="Cards in the deck">
                      {visible.length === 0 && <Text color="fg.muted">No cards to pick.</Text>}
                      {grouped
                        ? groups.map((group) => (
                            <Stack key={group.key} gap="2" role="group" aria-label={group.heading}>
                              <Heading as="h4" size="xs" color="fg.muted">
                                {group.heading}
                              </Heading>
                              {group.cards.map((card) => entryRow(entryOf.get(card.id)!))}
                            </Stack>
                          ))
                        : visible.map((card) => entryRow(entryOf.get(card.id)!))}
                    </Stack>
                    {list.discard.length > 0 && (
                      <Stack gap="2" role="group" aria-labelledby="pick-discard">
                        <Heading as="h4" size="sm" id="pick-discard">
                          Discard pile
                        </Heading>
                        {list.discard.map((card) => (
                          <Checkbox.Root
                            key={card.idCard}
                            checked={fromDiscard.has(card.idCard)}
                            onCheckedChange={(details) =>
                              toggle(
                                fromDiscard,
                                card.idCard,
                                details.checked === true,
                                setFromDiscard,
                              )
                            }
                          >
                            <Checkbox.HiddenInput />
                            <Checkbox.Control />
                            <Checkbox.Label>{card.title}</Checkbox.Label>
                          </Checkbox.Root>
                        ))}
                      </Stack>
                    )}
                  </>
                )}
              </Stack>
            </Dialog.Body>
            <Dialog.Footer>
              {list && (
                <Text role="status" textStyle="sm" color="fg.muted" me="auto">
                  {chosen} {chosen === 1 ? "card" : "cards"} chosen
                </Text>
              )}
              <Dialog.ActionTrigger asChild>
                <Button type="button" variant="outline" disabled={busy}>
                  Cancel
                </Button>
              </Dialog.ActionTrigger>
              <Button type="button" loading={busy} disabled={!list} onClick={pick}>
                Pick
              </Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
