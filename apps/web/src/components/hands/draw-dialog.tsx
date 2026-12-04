"use client";

import { useEffect, useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button, Dialog, Field, Input, NativeSelect, Portal, Stack, Text } from "@chakra-ui/react";
import { FormError } from "@/components/forms/form-error";
import { sa_listDecks } from "@/components/decks/actions";
import { toaster } from "@/components/ui/toaster";
import type { Hand } from "./actions";
import { drawSchema, type DrawInput } from "@/lib/hand-schemas";
import { sa_drawCards, sa_getPickList } from "./actions";

type Props = {
  hand: Hand;
  onChanged: (hand: Hand) => void;
  onClose: () => void;
};

/**
 * Blind draw: from which deck, how many cards, and optionally only those with
 * a tag that deck's cards carry. Any of the story's decks may be drawn from,
 * a Supply as well as a Standard deck; the hand's own decks come first, its
 * home deck at the top and chosen to begin with, then the story's others, as
 * Pick has them. A hand with no deck yet starts on the story's first.
 * Choosing another deck sets the tag back to Any, since its tags are its own.
 */
export function DrawDialog({ hand, onChanged, onClose }: Props) {
  const homeFirst = useMemo(
    () =>
      [...hand.decks].sort(
        (a, b) => Number(b.idDeck === hand.idDeck) - Number(a.idDeck === hand.idDeck),
      ),
    [hand.decks, hand.idDeck],
  );
  const [others, setOthers] = useState<{ idDeck: number; name: string }[]>([]);
  const [idDeck, setIdDeck] = useState<number | null>(homeFirst[0]?.idDeck ?? null);
  // Whether the story's decks have been listed yet, so a hand with no deck
  // and nothing to draw from says so rather than waiting for a deck.
  const [listing, setListing] = useState<"pending" | "done" | "failed">("pending");
  const [tagsOf, setTagsOf] = useState<{ idDeck: number; tags: string[] } | null>(null);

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
      .then((list) => {
        if (!current || !list) return;
        const all = list.deckCards.flatMap((entry) => entry.deckCard.tags);
        setTagsOf({ idDeck, tags: [...new Set(all)].sort((a, b) => a.localeCompare(b)) });
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [hand.idHand, idDeck]);

  const tags = tagsOf?.idDeck === idDeck ? tagsOf.tags : [];

  const {
    register,
    control,
    handleSubmit,
    setError,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<DrawInput>({
    resolver: zodResolver(drawSchema),
    defaultValues: { count: 1, tag: null },
  });

  function chooseDeck(next: number) {
    setIdDeck(next);
    setValue("tag", null);
  }

  async function draw(values: DrawInput) {
    if (idDeck === null) return;
    try {
      const result = await sa_drawCards(hand.idHand, { ...values, idDeck });
      if (!result.ok) {
        setError("root", { message: result.error });
        return;
      }
      onChanged(result.hand);
      onClose();
      const wanted = result.drawn + result.short;
      toaster.create({
        title:
          result.short > 0
            ? `Drew ${result.drawn} of ${wanted}: ${
                values.tag ? "no more cards with that tag" : "the deck ran out"
              }.`
            : `Drew ${result.drawn} ${result.drawn === 1 ? "card" : "cards"}.`,
        type: result.short > 0 ? "warning" : "success",
      });
    } catch {
      setError("root", { message: "The cards could not be drawn. Try again." });
    }
  }

  return (
    <Dialog.Root open onOpenChange={(details) => !details.open && onClose()}>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <form onSubmit={handleSubmit(draw)} noValidate>
              <Dialog.Header>
                <Dialog.Title>Draw cards</Dialog.Title>
              </Dialog.Header>
              <Dialog.Body>
                <Stack gap="4">
                  <FormError message={errors.root?.message} size="sm" />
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
                  <Field.Root invalid={!!errors.count}>
                    <Field.Label>How many</Field.Label>
                    <Input
                      type="number"
                      min={1}
                      max={20}
                      {...register("count", { valueAsNumber: true })}
                    />
                    <Field.HelperText>1 to 20.</Field.HelperText>
                    <Field.ErrorText>{errors.count ? "Draw 1 to 20 cards." : null}</Field.ErrorText>
                  </Field.Root>
                  <Controller
                    control={control}
                    name="tag"
                    render={({ field }) => (
                      <Field.Root invalid={!!errors.tag}>
                        <Field.Label>Tag</Field.Label>
                        <NativeSelect.Root>
                          <NativeSelect.Field
                            name={field.name}
                            value={field.value ?? ""}
                            onBlur={field.onBlur}
                            onChange={(event) => field.onChange(event.target.value || null)}
                          >
                            <option value="">Any</option>
                            {tags.map((tag) => (
                              <option key={tag} value={tag}>
                                {tag}
                              </option>
                            ))}
                          </NativeSelect.Field>
                          <NativeSelect.Indicator />
                        </NativeSelect.Root>
                        <Field.ErrorText>{errors.tag?.message}</Field.ErrorText>
                      </Field.Root>
                    )}
                  />
                </Stack>
              </Dialog.Body>
              <Dialog.Footer>
                <Dialog.ActionTrigger asChild>
                  <Button type="button" variant="outline" disabled={isSubmitting}>
                    Cancel
                  </Button>
                </Dialog.ActionTrigger>
                <Button type="submit" loading={isSubmitting} disabled={idDeck === null}>
                  Draw
                </Button>
              </Dialog.Footer>
            </form>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
