"use client";

import { useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Button,
  Dialog,
  Field,
  Input,
  NativeSelect,
  Portal,
  Stack,
} from "@chakra-ui/react";
import { FormError } from "@/components/forms/form-error";
import { toaster } from "@/components/ui/toaster";
import type { Hand } from "./actions";
import { drawSchema, type DrawInput } from "@/lib/hand-schemas";
import { sa_drawCards, sa_getPickList } from "./actions";

type Props = {
  hand: Hand;
  /** The hand's home deck, whose cards are drawn. */
  idDeck: number;
  onChanged: (hand: Hand) => void;
  onClose: () => void;
};

/** Blind draw: how many cards, and optionally only those with a tag the home deck's cards carry. */
export function DrawDialog({ hand, idDeck, onChanged, onClose }: Props) {
  const [tags, setTags] = useState<string[]>([]);

  useEffect(() => {
    let current = true;
    sa_getPickList(hand.idHand, idDeck)
      .then((list) => {
        if (!current || !list) return;
        const all = list.deckCards.flatMap((entry) => entry.deckCard.tags);
        setTags([...new Set(all)].sort((a, b) => a.localeCompare(b)));
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [hand.idHand, idDeck]);

  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<DrawInput>({
    resolver: zodResolver(drawSchema),
    defaultValues: { count: 1, tag: null },
  });

  async function draw(values: DrawInput) {
    try {
      const result = await sa_drawCards(hand.idHand, values);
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
                  <Field.Root invalid={!!errors.count}>
                    <Field.Label>How many</Field.Label>
                    <Input
                      type="number"
                      min={1}
                      max={20}
                      {...register("count", { valueAsNumber: true })}
                    />
                    <Field.HelperText>1 to 20.</Field.HelperText>
                    <Field.ErrorText>
                      {errors.count ? "Draw 1 to 20 cards." : null}
                    </Field.ErrorText>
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
                            onChange={(event) =>
                              field.onChange(event.target.value || null)
                            }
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
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isSubmitting}
                  >
                    Cancel
                  </Button>
                </Dialog.ActionTrigger>
                <Button type="submit" loading={isSubmitting}>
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
