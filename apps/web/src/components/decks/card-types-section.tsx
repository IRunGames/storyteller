"use client";

import { useEffect, useId, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Box,
  Button,
  Field,
  HStack,
  Input,
  Stack,
  Text,
  Textarea,
} from "@chakra-ui/react";
import { Pencil, Plus } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { DeleteButton } from "@/components/confirm/delete-button";
import { FormError } from "@/components/forms/form-error";
import { cardTypeFieldsSchema, type DeckOwner } from "@/lib/deck-schemas";
import { applyActionErrors } from "@/lib/forms";
import {
  sa_deleteCardType,
  sa_listCardTypes,
  sa_saveCardType,
  type CardType,
} from "./card-type-actions";

const FIELDS = ["typeTitle", "details", "tags"] as const;

// The form holds the tags as one comma-separated text, as the card dialog
// does; the title and details are checked as the action checks them, and
// the tags, once split, by the action itself.
const formSchema = z.object({
  typeTitle: cardTypeFieldsSchema.shape.typeTitle,
  details: cardTypeFieldsSchema.shape.details,
  tags: z.string(),
});
type Values = z.infer<typeof formSchema>;

const byTitle = (a: CardType, b: CardType) =>
  a.typeTitle.localeCompare(b.typeTitle);

function cardCount(count: number) {
  if (count === 0) return "No cards";
  return `${count} ${count === 1 ? "card" : "cards"}`;
}

/** What deleting a type does to the cards that carry it, for the delete popover. */
function cardsWarning(count: number) {
  if (count <= 0) return undefined;
  return `${count} ${count === 1 ? "card carries" : "cards carry"} this type and will have none.`;
}

/**
 * One card type's fields, in place of its row (or under the list, for a new
 * one). A form of its own, so Enter in it saves the card type and nothing
 * around it; it closes once saved, and the list shows the change.
 */
function CardTypeForm({
  owner,
  idDeck,
  cardType,
  onSaved,
  onCancel,
}: {
  owner: DeckOwner;
  idDeck: number;
  cardType?: CardType;
  onSaved: (cardType: CardType) => void;
  onCancel: () => void;
}) {
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      typeTitle: cardType?.typeTitle ?? "",
      details: cardType?.details ?? "",
      tags: cardType?.tags.join(", ") ?? "",
    },
  });

  async function save(values: Values) {
    try {
      const result = await sa_saveCardType(owner, {
        idDeck,
        ...(cardType ? { idCardType: cardType.idCardType } : {}),
        typeTitle: values.typeTitle,
        details: values.details,
        tags: values.tags
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
      });
      if (!result.ok) {
        applyActionErrors({ setError }, result.errors, FIELDS);
        return;
      }
      onSaved(result.cardType);
    } catch {
      setError("root", {
        message: "The card type could not be saved. Try again.",
      });
    }
  }

  return (
    <form onSubmit={handleSubmit(save)} noValidate>
      <Stack gap="3" p="3" borderWidth="1px" rounded="md">
        <FormError message={errors.root?.message} size="sm" />
        <Field.Root invalid={!!errors.typeTitle}>
          <Field.Label>Title</Field.Label>
          <Input
            size="sm"
            autoComplete="off"
            autoFocus
            {...register("typeTitle")}
          />
          <Field.ErrorText>{errors.typeTitle?.message}</Field.ErrorText>
        </Field.Root>
        <Field.Root invalid={!!errors.details}>
          <Field.Label>Details</Field.Label>
          <Textarea size="sm" rows={2} {...register("details")} />
          <Field.HelperText>Optional.</Field.HelperText>
          <Field.ErrorText>{errors.details?.message}</Field.ErrorText>
        </Field.Root>
        <Field.Root invalid={!!errors.tags}>
          <Field.Label>Tags</Field.Label>
          <Input size="sm" autoComplete="off" {...register("tags")} />
          <Field.HelperText>
            Optional. Separate them with commas.
          </Field.HelperText>
          <Field.ErrorText>{errors.tags?.message}</Field.ErrorText>
        </Field.Root>
        <HStack justify="space-between" gap="2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={isSubmitting}
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button type="submit" size="sm" loading={isSubmitting}>
            Save card type
          </Button>
        </HStack>
      </Stack>
    </form>
  );
}

/**
 * A deck's card types, the categories its cards are filed under, as the
 * deck form shows them under the deck's own settings: each with how many of
 * the deck's cards carry it, a pencil that opens its fields in place, and a
 * delete that says first how many cards will lose it. New card type opens
 * the same fields under the list. Every change is saved at once, by the
 * card type actions, rather than with the deck form's Save: a card type is
 * a row of its own. The section reads the deck's types itself when it
 * mounts, by the deck's owner and id, and tells the editor (onChanged) after
 * each change, since the deck's cards and version move with them.
 */
export function CardTypesSection({
  owner,
  idDeck,
  onChanged,
}: {
  owner: DeckOwner;
  idDeck: number;
  onChanged?: () => void;
}) {
  const headingId = useId();
  const [cardTypes, setCardTypes] = useState<CardType[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Which card type's fields are open: one of the list's, or a new one.
  const [editing, setEditing] = useState<{ idCardType: number } | "new" | null>(
    null,
  );

  // Read again only when the deck itself changes: the owner is an object a
  // parent may build afresh on every render, so the effect keys on its story.
  const idStory = "idStory" in owner ? owner.idStory : null;
  useEffect(() => {
    let current = true;
    sa_listCardTypes(idStory === null ? { design: true } : { idStory }, idDeck)
      .then((loaded) => {
        if (current) setCardTypes(loaded);
      })
      .catch(() => {
        if (current)
          setLoadError("The card types could not be read. Try again.");
      });
    return () => {
      current = false;
    };
  }, [idStory, idDeck]);

  function saved(cardType: CardType) {
    setCardTypes((all) =>
      [
        ...(all ?? []).filter((one) => one.idCardType !== cardType.idCardType),
        cardType,
      ].sort(byTitle),
    );
    setEditing(null);
    onChanged?.();
  }

  return (
    <Stack gap="2" role="group" aria-labelledby={headingId}>
      <Text id={headingId} fontWeight="semibold">
        Card types
      </Text>
      <Text textStyle="sm" color="fg.muted">
        Saved as soon as one is added, changed or deleted.
      </Text>
      <FormError message={loadError} size="sm" />
      {cardTypes === null && !loadError && (
        <Text textStyle="sm" color="fg.muted">
          Loading the card types…
        </Text>
      )}
      {cardTypes?.length === 0 && (
        <Text textStyle="sm" color="fg.muted">
          This deck has no card types yet.
        </Text>
      )}
      {cardTypes && cardTypes.length > 0 && (
        <Stack as="ul" gap="0" listStyleType="none">
          {cardTypes.map((cardType) =>
            editing !== "new" && editing?.idCardType === cardType.idCardType ? (
              <Box as="li" key={cardType.idCardType} py="1.5">
                <CardTypeForm
                  owner={owner}
                  idDeck={idDeck}
                  cardType={cardType}
                  onSaved={saved}
                  onCancel={() => setEditing(null)}
                />
              </Box>
            ) : (
              <HStack
                as="li"
                key={cardType.idCardType}
                justify="space-between"
                align="start"
                gap="2"
                py="1.5"
                borderBottomWidth="1px"
              >
                <Stack gap="0.5" minW="0">
                  <Text fontWeight="medium">{cardType.typeTitle}</Text>
                  {cardType.details && (
                    <Text textStyle="sm" color="fg.muted">
                      {cardType.details}
                    </Text>
                  )}
                  {cardType.tags.length > 0 && (
                    <HStack gap="1" wrap="wrap">
                      {cardType.tags.map((tag) => (
                        <Box
                          key={tag}
                          as="span"
                          px="1.5"
                          rounded="full"
                          bg="bg.muted"
                          textStyle="xs"
                        >
                          {tag}
                        </Box>
                      ))}
                    </HStack>
                  )}
                </Stack>
                <HStack gap="1" flexShrink={0}>
                  <Text textStyle="sm" color="fg.muted">
                    {cardCount(cardType.cardCount)}
                  </Text>
                  <IconButtonWithTooltip
                    label={`Edit ${cardType.typeTitle}`}
                    portalled={false}
                    onClick={() =>
                      setEditing({ idCardType: cardType.idCardType })
                    }
                  >
                    <Pencil />
                  </IconButtonWithTooltip>
                  {/* Silent once gone: the row leaving is what shows it. */}
                  <DeleteButton
                    thing={cardType.typeTitle}
                    label={`Delete ${cardType.typeTitle}`}
                    warning={cardsWarning(cardType.cardCount)}
                    done={null}
                    portalled={false}
                    onDelete={() =>
                      sa_deleteCardType(owner, cardType.idCardType)
                    }
                    onDeleted={() => {
                      setCardTypes((all) =>
                        (all ?? []).filter(
                          (one) => one.idCardType !== cardType.idCardType,
                        ),
                      );
                      onChanged?.();
                    }}
                  />
                </HStack>
              </HStack>
            ),
          )}
        </Stack>
      )}
      {editing === "new" ? (
        <CardTypeForm
          owner={owner}
          idDeck={idDeck}
          onSaved={saved}
          onCancel={() => setEditing(null)}
        />
      ) : (
        cardTypes && (
          <HStack>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setEditing("new")}
            >
              <Plus /> New card type
            </Button>
          </HStack>
        )
      )}
    </Stack>
  );
}
