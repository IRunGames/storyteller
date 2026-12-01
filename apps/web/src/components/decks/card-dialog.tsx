"use client";

import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import {
  Button,
  Checkbox,
  Dialog,
  Field,
  Input,
  NativeSelect,
  Portal,
  Stack,
  Text,
  Textarea,
} from "@chakra-ui/react";
import { FormError } from "@/components/forms/form-error";
import { HolderPictures } from "@/components/uploads/holder-pictures";
import { toaster } from "@/components/ui/toaster";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  cardFormSchema,
  type CardFormInput,
  type CardFormValues,
} from "@/lib/deck-schemas";
import { applyActionErrors } from "@/lib/forms";
import { sa_saveCard, type Deck, type DeckCardData } from "./actions";

// Keyed as the action answers: the card type's field is idCardType.
const FIELDS = [
  "title",
  "description",
  "kind",
  "idCardType",
  "isSelectable",
  "tags",
  "copies",
  "counterMax",
  "faceImageUrl",
  "properties",
] as const;

type Props = {
  /** The deck the card is in; its owner says whose tables the card is saved to. */
  deck: Deck;
  /** The deck's own card types, the ones its cards may carry. */
  cardTypes: { idCardType: number; typeTitle: string }[];
  /** The card being changed; absent for a new one. */
  card?: DeckCardData;
  /** A card was saved, or its cover changed. */
  onSaved: (card: DeckCardData) => void;
  onClose: () => void;
};

/**
 * The dialog for one card of a deck, a design's or a story's. A new card in
 * a story's deck stays open after its first save, now holding the saved
 * card, because pictures belong to a card that exists: the Pictures section
 * appears then, and only for a story's deck, whose pictures are the story's
 * (a design's cards take face image addresses alone until designs can hold
 * pictures). Copies is a Supply's alone, and the card types offered are the
 * deck's own.
 */
export function CardDialog({ deck, cardTypes, card, onSaved, onClose }: Props) {
  const idStory = "idStory" in deck.owner ? deck.owner.idStory : null;
  const [saved, setSaved] = useState<DeckCardData | null>(card ?? null);
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CardFormInput, unknown, CardFormValues>({
    resolver: zodResolver(cardFormSchema),
    defaultValues: {
      title: card?.title ?? "",
      description: card?.description ?? "",
      kind: card?.kind ?? "STATIC",
      idCardType:
        card?.idCardType === null || !card ? "" : String(card.idCardType),
      isSelectable: card?.isSelectable ?? false,
      tags: card?.tags.join(", ") ?? "",
      copies: card?.copies === null || !card ? "" : String(card.copies),
      counterMax:
        card?.counterMax === null || !card ? "" : String(card.counterMax),
      faceImageUrl: card?.faceImageUrl ?? "",
      properties:
        card && Object.keys(card.properties).length > 0
          ? JSON.stringify(card.properties, null, 2)
          : "",
    },
  });
  const isSupply = deck.kind === "SUPPLY";

  async function save(values: CardFormValues) {
    try {
      const result = await sa_saveCard(deck.owner, {
        idDeck: deck.idDeck,
        id: saved?.id,
        ...values,
        copies: isSupply ? values.copies : null,
      });
      if (!result.ok) {
        applyActionErrors({ setError }, result.errors, FIELDS);
        return;
      }
      onSaved(result.card);
      toaster.create({ title: `${result.card.title} saved.`, type: "success" });
      if (idStory !== null && !saved) setSaved(result.card);
      else onClose();
    } catch {
      setError("root", { message: "The card could not be saved. Try again." });
    }
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(details) => !details.open && onClose()}
      scrollBehavior="inside"
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <form onSubmit={handleSubmit(save)} noValidate>
              <Dialog.Header>
                <Dialog.Title>{card ? "Edit card" : "New card"}</Dialog.Title>
              </Dialog.Header>
              <Dialog.Body>
                <Stack gap="4">
                  <FormError message={errors.root?.message} size="sm" />
                  <Field.Root invalid={!!errors.title}>
                    <Field.Label>Title</Field.Label>
                    <Input
                      autoComplete="off"
                      autoFocus
                      {...register("title")}
                    />
                    <Field.ErrorText>{errors.title?.message}</Field.ErrorText>
                  </Field.Root>
                  <Field.Root invalid={!!errors.description}>
                    <Field.Label>Text</Field.Label>
                    <Textarea rows={4} {...register("description")} />
                    <Field.HelperText>Optional.</Field.HelperText>
                    <Field.ErrorText>
                      {errors.description?.message}
                    </Field.ErrorText>
                  </Field.Root>
                  <Field.Root invalid={!!errors.kind}>
                    <Field.Label>Kind</Field.Label>
                    <NativeSelect.Root>
                      <NativeSelect.Field {...register("kind")}>
                        <option value="STATIC">Static</option>
                        <option value="SPENDABLE">Spendable</option>
                        <option value="TAPPABLE">Tappable</option>
                      </NativeSelect.Field>
                      <NativeSelect.Indicator />
                    </NativeSelect.Root>
                    <Field.ErrorText>{errors.kind?.message}</Field.ErrorText>
                  </Field.Root>
                  <Field.Root invalid={!!errors.idCardType}>
                    <Field.Label>Card type</Field.Label>
                    <NativeSelect.Root>
                      <NativeSelect.Field {...register("idCardType")}>
                        <option value="">None</option>
                        {cardTypes.map((type) => (
                          <option key={type.idCardType} value={type.idCardType}>
                            {type.typeTitle}
                          </option>
                        ))}
                      </NativeSelect.Field>
                      <NativeSelect.Indicator />
                    </NativeSelect.Root>
                    {cardTypes.length === 0 && (
                      <Field.HelperText>
                        This deck has no card types yet. They are added in the
                        deck&apos;s settings.
                      </Field.HelperText>
                    )}
                    <Field.ErrorText>
                      {errors.idCardType?.message}
                    </Field.ErrorText>
                  </Field.Root>
                  {/* Controller rather than register(): see the Checkbox note in story-form.tsx. */}
                  <Controller
                    control={control}
                    name="isSelectable"
                    render={({ field }) => (
                      <Checkbox.Root
                        name={field.name}
                        checked={field.value}
                        onCheckedChange={(details) =>
                          field.onChange(details.checked === true)
                        }
                      >
                        <Checkbox.HiddenInput
                          onBlur={field.onBlur}
                          ref={field.ref}
                        />
                        <Checkbox.Control />
                        <Checkbox.Label>Selectable</Checkbox.Label>
                      </Checkbox.Root>
                    )}
                  />
                  <Field.Root invalid={!!errors.tags}>
                    <Field.Label>Tags</Field.Label>
                    <Input autoComplete="off" {...register("tags")} />
                    <Field.HelperText>
                      Optional. Separate them with commas.
                    </Field.HelperText>
                    <Field.ErrorText>{errors.tags?.message}</Field.ErrorText>
                  </Field.Root>
                  {isSupply && (
                    <Field.Root invalid={!!errors.copies}>
                      <Field.Label>Copies</Field.Label>
                      <Input
                        inputMode="numeric"
                        autoComplete="off"
                        {...register("copies")}
                      />
                      <Field.HelperText>
                        Leave blank for unlimited.
                      </Field.HelperText>
                      <Field.ErrorText>
                        {errors.copies?.message}
                      </Field.ErrorText>
                    </Field.Root>
                  )}
                  <Field.Root invalid={!!errors.counterMax}>
                    <Field.Label>Counter max</Field.Label>
                    <Input
                      inputMode="numeric"
                      autoComplete="off"
                      {...register("counterMax")}
                    />
                    <Field.HelperText>
                      Optional. For a Spendable card, how many it starts with.
                    </Field.HelperText>
                    <Field.ErrorText>
                      {errors.counterMax?.message}
                    </Field.ErrorText>
                  </Field.Root>
                  <Field.Root invalid={!!errors.faceImageUrl}>
                    <Field.Label>Face image address</Field.Label>
                    <Input
                      type="url"
                      autoComplete="off"
                      {...register("faceImageUrl")}
                    />
                    <Field.HelperText>
                      Optional. Shown when the card has no cover picture of its
                      own.
                    </Field.HelperText>
                    <Field.ErrorText>
                      {errors.faceImageUrl?.message}
                    </Field.ErrorText>
                  </Field.Root>
                  <Field.Root invalid={!!errors.properties}>
                    <Field.Label>Properties</Field.Label>
                    <Textarea
                      rows={4}
                      fontFamily="mono"
                      spellCheck={false}
                      autoComplete="off"
                      {...register("properties")}
                    />
                    <Field.HelperText>
                      Optional. Anything else the card carries, as a JSON
                      object, like {'{"range": "120\'", "duration": "6 turns"}'}
                      .
                    </Field.HelperText>
                    <Field.ErrorText>
                      {errors.properties?.message}
                    </Field.ErrorText>
                  </Field.Root>
                  {idStory !== null &&
                    (saved ? (
                      <HolderPictures
                        idStory={idStory}
                        holder={{ kind: "DECK_CARD", idExternal: saved.id }}
                        onCoverChange={(url) => {
                          const next = { ...saved, coverUrl: url };
                          setSaved(next);
                          onSaved(next);
                        }}
                      />
                    ) : (
                      <Text textStyle="sm" color="fg.muted">
                        Pictures can be added once the card is saved.
                      </Text>
                    ))}
                </Stack>
              </Dialog.Body>
              <Dialog.Footer>
                <Dialog.ActionTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isSubmitting}
                  >
                    {saved && idStory !== null ? "Close" : "Cancel"}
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
