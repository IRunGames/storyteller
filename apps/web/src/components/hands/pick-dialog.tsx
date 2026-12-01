"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Button,
  Checkbox,
  Dialog,
  Field,
  Heading,
  HStack,
  Input,
  NativeSelect,
  Portal,
  Stack,
  Text,
} from "@chakra-ui/react";
import { FormError } from "@/components/forms/form-error";
import { sa_listDecks } from "@/components/decks/actions";
import type { Hand } from "./actions";
import { pickSchema } from "@/lib/hand-schemas";
import { sa_getPickList, sa_pickCards } from "./actions";

type PickList = NonNullable<Awaited<ReturnType<typeof sa_getPickList>>>;

type Props = {
  hand: Hand;
  onPicked: (hand: Hand) => void;
  onClose: () => void;
};

/**
 * Choose cards by hand from one of the story's decks: a Supply's cards by
 * quantity, a Standard deck's by checkbox (none left, none to take), and
 * cards from the discard pile as checkboxes. One Pick sends it all in one
 * action. The hand's own decks come first, then the story's others.
 */
export function PickDialog({ hand, onPicked, onClose }: Props) {
  const homeFirst = useMemo(
    () =>
      [...hand.decks].sort(
        (a, b) =>
          Number(b.idDeck === hand.idDeck) - Number(a.idDeck === hand.idDeck),
      ),
    [hand.decks, hand.idDeck],
  );
  const [others, setOthers] = useState<{ idDeck: number; name: string }[]>([]);
  const [idDeck, setIdDeck] = useState<number | null>(
    homeFirst[0]?.idDeck ?? null,
  );
  const [loaded, setLoaded] = useState<{
    idDeck: number;
    list: PickList | null;
  } | null>(null);
  // Whether the story's decks have been listed yet, so a hand with no deck
  // and nothing to choose says so rather than waiting for a deck to load.
  const [listing, setListing] = useState<"pending" | "done" | "failed">(
    "pending",
  );
  const [tag, setTag] = useState("");
  const [quantities, setQuantities] = useState<Record<number, string>>({});
  const [taken, setTaken] = useState<Set<number>>(new Set());
  const [fromDiscard, setFromDiscard] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
      [
        ...new Set(
          list?.deckCards.flatMap((entry) => entry.deckCard.tags) ?? [],
        ),
      ].sort((a, b) => a.localeCompare(b)),
    [list],
  );
  const shown = (list?.deckCards ?? []).filter(
    (entry) => tag === "" || entry.deckCard.tags.includes(tag),
  );

  function chooseDeck(next: number) {
    setIdDeck(next);
    setTag("");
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
                      onChange={(event) =>
                        chooseDeck(Number(event.target.value))
                      }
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
                  <Text color="fg.muted">
                    The decks could not be listed. Try again.
                  </Text>
                )}
                {idDeck !== null && !ready && (
                  <Text color="fg.muted">Loading the deck...</Text>
                )}
                {ready && !list && (
                  <Text color="fg.muted">That deck could not be read.</Text>
                )}
                {list && (
                  <>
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
                      {shown.length === 0 && (
                        <Text color="fg.muted">No cards to pick.</Text>
                      )}
                      {shown.map(({ deckCard, left }) => {
                        const none = left !== null && left <= 0;
                        const leftText =
                          left === null ? "Unlimited" : `${left} left`;
                        return (
                          <HStack
                            key={deckCard.id}
                            justify="space-between"
                            gap="3"
                          >
                            {isSupply ? (
                              <>
                                <Text>{deckCard.title}</Text>
                                <HStack gap="2">
                                  <Text textStyle="sm" color="fg.muted">
                                    {leftText}
                                  </Text>
                                  <Input
                                    type="number"
                                    size="sm"
                                    w="20"
                                    min={0}
                                    max={Math.min(left ?? 20, 20)}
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
                                <Checkbox.Root
                                  disabled={none}
                                  checked={taken.has(deckCard.id)}
                                  onCheckedChange={(details) =>
                                    toggle(
                                      taken,
                                      deckCard.id,
                                      details.checked === true,
                                      setTaken,
                                    )
                                  }
                                >
                                  <Checkbox.HiddenInput />
                                  <Checkbox.Control />
                                  <Checkbox.Label>
                                    {deckCard.title}
                                  </Checkbox.Label>
                                </Checkbox.Root>
                                <Text textStyle="sm" color="fg.muted">
                                  {leftText}
                                </Text>
                              </>
                            )}
                          </HStack>
                        );
                      })}
                    </Stack>
                    {list.discard.length > 0 && (
                      <Stack
                        gap="2"
                        role="group"
                        aria-labelledby="pick-discard"
                      >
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
              <Dialog.ActionTrigger asChild>
                <Button type="button" variant="outline" disabled={busy}>
                  Cancel
                </Button>
              </Dialog.ActionTrigger>
              <Button
                type="button"
                loading={busy}
                disabled={!list}
                onClick={pick}
              >
                Pick
              </Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
