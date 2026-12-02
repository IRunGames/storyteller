"use client";

import { useEffect, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Button,
  Dialog,
  Field,
  HStack,
  Input,
  NativeSelect,
  Portal,
  Stack,
  Text,
} from "@chakra-ui/react";
import { ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { FormError } from "@/components/forms/form-error";
import { sa_listDecks } from "@/components/decks/actions";
import { toaster } from "@/components/ui/toaster";
import type { Hand } from "./actions";
import { applyActionErrors } from "@/lib/forms";
import {
  handFieldsSchema,
  LAYOUT_LABELS,
  OFFERED_LAYOUTS,
  slotsSchema,
  type HandFields,
  type HandOwner,
} from "@/lib/hand-schemas";
import { sa_saveHand } from "./actions";

const FIELDS = ["name", "layout", "idDeck", "slots"] as const;

type Props = {
  idStory: number;
  owner: HandOwner;
  /** The hand being changed; absent for a new one. */
  hand?: Hand;
  onSaved: (hand: Hand) => void;
  onClose: () => void;
};

/** A hand's name, home deck (one of the story's decks, or none) and layout. */
export function HandSettingsDialog({
  idStory,
  owner,
  hand,
  onSaved,
  onClose,
}: Props) {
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
              deck.idDeck === hand?.idDeck &&
              !listed.some((one) => one.idDeck === deck.idDeck),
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
      layout:
        hand?.layout === undefined || !isOffered(hand.layout)
          ? "grid"
          : hand.layout,
      idDeck: hand?.idDeck ?? null,
      slots: hand?.slots ?? [],
    },
  });

  const layout = useWatch({ control, name: "layout" });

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
                <Dialog.Title>
                  {hand ? "Hand settings" : "New hand"}
                </Dialog.Title>
              </Dialog.Header>
              <Dialog.Body>
                <Stack gap="4">
                  <FormError message={errors.root?.message} size="sm" />
                  <Field.Root invalid={!!errors.name}>
                    <Field.Label>Name</Field.Label>
                    <Input autoComplete="off" autoFocus {...register("name")} />
                    <Field.ErrorText>{errors.name?.message}</Field.ErrorText>
                  </Field.Root>
                  <Controller
                    control={control}
                    name="idDeck"
                    render={({ field }) => (
                      <Field.Root invalid={!!errors.idDeck}>
                        <Field.Label>Home deck</Field.Label>
                        <NativeSelect.Root>
                          <NativeSelect.Field
                            name={field.name}
                            value={
                              field.value === null ? "" : String(field.value)
                            }
                            onBlur={field.onBlur}
                            onChange={(event) =>
                              field.onChange(
                                event.target.value === ""
                                  ? null
                                  : Number(event.target.value),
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
                        <Field.HelperText>
                          The deck Draw takes from.
                        </Field.HelperText>
                        <Field.ErrorText>
                          {errors.idDeck?.message}
                        </Field.ErrorText>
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
                          </option>
                        ))}
                      </NativeSelect.Field>
                      <NativeSelect.Indicator />
                    </NativeSelect.Root>
                    <Field.ErrorText>{errors.layout?.message}</Field.ErrorText>
                  </Field.Root>
                  {layout === "character" && (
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
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isSubmitting}
                  >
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

/** An Equipment hand's slots: an ordered list with move, remove and add. */
function SlotsField({
  value,
  onChange,
  error,
}: {
  value: string[];
  onChange: (slots: string[]) => void;
  error?: string;
}) {
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState<string | null>(null);

  function add() {
    if (draft.trim() === "") return;
    const checked = slotsSchema.safeParse([...value, draft]);
    if (!checked.success) {
      setDraftError(checked.error.issues[0].message);
      return;
    }
    setDraftError(null);
    setDraft("");
    onChange(checked.data);
  }

  function move(at: number, by: -1 | 1) {
    const next = [...value];
    [next[at], next[at + by]] = [next[at + by], next[at]];
    onChange(next);
  }

  return (
    <Field.Root invalid={!!error || !!draftError}>
      <Field.Label>Slots</Field.Label>
      <Stack gap="1" w="full">
        {value.map((slot, at) => (
          <HStack key={slot} gap="1">
            <Text flex="1">{slot}</Text>
            <IconButtonWithTooltip
              label={`Move ${slot} up`}
              size="2xs"
              portalled={false}
              disabled={at === 0}
              onClick={() => move(at, -1)}
            >
              <ChevronUp />
            </IconButtonWithTooltip>
            <IconButtonWithTooltip
              label={`Move ${slot} down`}
              size="2xs"
              portalled={false}
              disabled={at === value.length - 1}
              onClick={() => move(at, 1)}
            >
              <ChevronDown />
            </IconButtonWithTooltip>
            <IconButtonWithTooltip
              label={`Remove ${slot}`}
              size="2xs"
              portalled={false}
              onClick={() => onChange(value.filter((other) => other !== slot))}
            >
              <X />
            </IconButtonWithTooltip>
          </HStack>
        ))}
      </Stack>
      <HStack gap="1" w="full">
        <Input
          aria-label="Add a slot"
          autoComplete="off"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            add();
          }}
        />
        <IconButtonWithTooltip label="Add slot" portalled={false} onClick={add}>
          <Plus />
        </IconButtonWithTooltip>
      </HStack>
      <Field.HelperText>
        Leave empty to start with the default slots.
      </Field.HelperText>
      <Field.ErrorText>{error ?? draftError}</Field.ErrorText>
    </Field.Root>
  );
}
