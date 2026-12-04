"use client";

import { useEffect, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button, Dialog, Field, Input, NativeSelect, Portal, Stack, Text } from "@chakra-ui/react";
import { FormError } from "@/components/forms/form-error";
import { sa_listDecks } from "@/components/decks/actions";
import { toaster } from "@/components/ui/toaster";
import type { Hand } from "./actions";
import { applyActionErrors } from "@/lib/forms";
import {
  handFieldsSchema,
  LAYOUT_LABELS,
  OFFERED_LAYOUTS,
  type HandFields,
  type HandOwner,
} from "@/lib/hand-schemas";
import { sa_saveHand } from "./actions";
import { SlotsField } from "./slots-field";

const FIELDS = ["name", "layout", "idDeck", "slots"] as const;

type Props = {
  idStory: number;
  owner: HandOwner;
  /** The hand being changed; absent for a new one. */
  hand?: Hand;
  onSaved: (hand: Hand) => void;
  onClose: () => void;
};

/**
 * A hand's name, home deck (one of the story's decks, or none) and layout. A
 * hand made from a hand template takes its name, deck and slots from the
 * template, so for it they are shown and not changed, and the dialog says
 * which template it follows and where they are changed; its layout is its
 * own to choose, the template's marked among them, which has it follow the
 * template's layout again.
 */
export function HandSettingsDialog({ idStory, owner, hand, onSaved, onClose }: Props) {
  const [decks, setDecks] = useState<{ idDeck: number; name: string }[]>(
    () => hand?.decks.map(({ idDeck, name }) => ({ idDeck, name })) ?? [],
  );

  useEffect(() => {
    let current = true;
    sa_listDecks({ idStory })
      .then((list) => {
        if (!current) return;
        setDecks((known) => {
          const listed = list.map(({ idDeck, name }) => ({ idDeck, name }));
          // The current home deck stays choosable even if the list no longer
          // has it (deleted since the hand was read), so the form never
          // shows a home deck it cannot name; saving it is then refused.
          const keep = known.filter(
            (deck) =>
              deck.idDeck === hand?.idDeck && !listed.some((one) => one.idDeck === deck.idDeck),
          );
          return [...listed, ...keep];
        });
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [idStory, hand?.idDeck]);

  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<HandFields>({
    resolver: zodResolver(handFieldsSchema),
    defaultValues: {
      name: hand?.name ?? "",
      layout: hand?.layout === undefined || !isOffered(hand.layout) ? "grid" : hand.layout,
      idDeck: hand?.idDeck ?? null,
      slots: hand?.slots ?? [],
    },
  });

  const layout = useWatch({ control, name: "layout" });
  const follows = hand?.template ?? null;

  async function save(values: HandFields) {
    try {
      const result = await sa_saveHand({
        owner,
        idHand: hand?.idHand,
        ...values,
      });
      if (!result.ok) {
        applyActionErrors({ setError }, result.errors, FIELDS);
        return;
      }
      onSaved(result.hand);
      onClose();
      toaster.create({ title: `${result.hand.name} saved.`, type: "success" });
    } catch {
      setError("root", { message: "The hand could not be saved. Try again." });
    }
  }

  return (
    <Dialog.Root open onOpenChange={(details) => !details.open && onClose()}>
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <form onSubmit={handleSubmit(save)} noValidate>
              <Dialog.Header>
                <Dialog.Title>{hand ? "Hand settings" : "New hand"}</Dialog.Title>
              </Dialog.Header>
              <Dialog.Body>
                <Stack gap="4">
                  <FormError message={errors.root?.message} size="sm" />
                  {follows && (
                    <Text textStyle="sm" color="fg.muted">
                      This hand follows the {follows.name} hand template of its deck. Its name, deck
                      and slots are the template&apos;s; change them on the deck. Its layout is its
                      own.
                    </Text>
                  )}
                  <Field.Root invalid={!!errors.name} disabled={!!follows}>
                    <Field.Label>Name</Field.Label>
                    <Input autoComplete="off" autoFocus={!follows} {...register("name")} />
                    <Field.ErrorText>{errors.name?.message}</Field.ErrorText>
                  </Field.Root>
                  <Controller
                    control={control}
                    name="idDeck"
                    render={({ field }) => (
                      <Field.Root invalid={!!errors.idDeck} disabled={!!follows}>
                        <Field.Label>Home deck</Field.Label>
                        <NativeSelect.Root>
                          <NativeSelect.Field
                            name={field.name}
                            value={field.value === null ? "" : String(field.value)}
                            onBlur={field.onBlur}
                            onChange={(event) =>
                              field.onChange(
                                event.target.value === "" ? null : Number(event.target.value),
                              )
                            }
                          >
                            <option value="">None</option>
                            {decks.map((deck) => (
                              <option key={deck.idDeck} value={deck.idDeck}>
                                {deck.name}
                              </option>
                            ))}
                          </NativeSelect.Field>
                          <NativeSelect.Indicator />
                        </NativeSelect.Root>
                        <Field.HelperText>The deck Draw starts on.</Field.HelperText>
                        <Field.ErrorText>{errors.idDeck?.message}</Field.ErrorText>
                      </Field.Root>
                    )}
                  />
                  <Field.Root invalid={!!errors.layout}>
                    <Field.Label>Layout</Field.Label>
                    <NativeSelect.Root>
                      <NativeSelect.Field {...register("layout")}>
                        {OFFERED_LAYOUTS.map((layout) => (
                          <option key={layout} value={layout}>
                            {LAYOUT_LABELS[layout]}
                            {follows?.layout === layout ? " (the template's)" : ""}
                          </option>
                        ))}
                      </NativeSelect.Field>
                      <NativeSelect.Indicator />
                    </NativeSelect.Root>
                    <Field.ErrorText>{errors.layout?.message}</Field.ErrorText>
                  </Field.Root>
                  {layout === "character" && follows && (
                    <Stack gap="1">
                      <Text textStyle="sm" fontWeight="medium">
                        Slots
                      </Text>
                      <Text textStyle="sm">
                        {hand?.slots.join(", ") || "The Equipment layout's own"}
                      </Text>
                    </Stack>
                  )}
                  {layout === "character" && !follows && (
                    <Controller
                      control={control}
                      name="slots"
                      render={({ field }) => (
                        <SlotsField
                          value={field.value}
                          onChange={field.onChange}
                          error={errors.slots?.message}
                        />
                      )}
                    />
                  )}
                </Stack>
              </Dialog.Body>
              <Dialog.Footer>
                <Dialog.ActionTrigger asChild>
                  <Button type="button" variant="outline" disabled={isSubmitting}>
                    Cancel
                  </Button>
                </Dialog.ActionTrigger>
                <Button type="submit" loading={isSubmitting}>
                  Save
                </Button>
              </Dialog.Footer>
            </form>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}

function isOffered(layout: string): layout is (typeof OFFERED_LAYOUTS)[number] {
  return (OFFERED_LAYOUTS as readonly string[]).includes(layout);
}
