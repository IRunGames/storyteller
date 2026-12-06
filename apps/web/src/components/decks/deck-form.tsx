"use client";

import { useEffect, useId, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Button,
  Card,
  chakra,
  Collapsible,
  Dialog,
  Field,
  Grid,
  Heading,
  HStack,
  Input,
  NativeSelect,
  Portal,
  Stack,
  Switch,
  Text,
  Textarea,
} from "@chakra-ui/react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { FormError } from "@/components/forms/form-error";
import { toaster } from "@/components/ui/toaster";
import { deckFieldsSchema, type DeckFields, type DeckOwner } from "@/lib/deck-schemas";
import type { ShownNeed } from "@/lib/card-rolls";
import { applyActionErrors } from "@/lib/forms";
import { sa_listStatBlockChoices, sa_saveDeck, type Deck, type StatBlockChoice } from "./actions";
import { CardTypesSection } from "./card-types-section";
import { HandTemplatesSection } from "./hand-templates-section";
import { GroupingsField, SortFieldSelect, type ListErrors } from "./order-fields";
import { StatBlockNeedsField } from "./stat-block-needs-field";

const FIELDS = [
  "name",
  "description",
  "kind",
  "spentReturnsDirectly",
  "groupBy",
  "sortColumn",
  "sortDescending",
] as const;

/** A refusal's key that names a field of the form, a need's or a grouping's own key (statBlockNeeds.1.group, groupBy.0) included. */
const isFormField = (key: string) =>
  (FIELDS as readonly string[]).includes(key) ||
  key.startsWith("statBlockNeeds") ||
  key.startsWith("groupBy.");

/** The first message a refusal of one need left, under a path like statBlockNeeds.1.group. */
function firstNeedMessage(errors: unknown): string | undefined {
  if (!errors || typeof errors !== "object") return undefined;
  for (const [key, value] of Object.entries(errors)) {
    if (key === "message" && typeof value === "string") return value;
    const found = firstNeedMessage(value);
    if (found) return found;
  }
  return undefined;
}

/** The form's fields for a deck, or a new deck's: no groupings, Title ascending. */
function formValues(deck?: Deck): DeckFields {
  return {
    name: deck?.name ?? "",
    description: deck?.description ?? "",
    kind: deck?.kind ?? "STANDARD",
    spentReturnsDirectly: deck?.spentReturnsDirectly ?? false,
    statBlockNeeds: deck?.statBlockNeeds ?? [],
    ...(deck?.order ?? {
      groupBy: [],
      sortColumn: "title",
      sortDescending: false,
    }),
  };
}

type Props = {
  /** Whose deck a new one is: the designs, or a story's. */
  owner: DeckOwner;
  /** The deck being changed; absent for a new one. */
  deck?: Deck;
  /** The keys the deck's cards' properties have, offered when grouping or sorting by a property. */
  propertyKeys: string[];
  onSaved: (deck: Deck) => void;
  /** A card type or hand template of the deck was added, changed or deleted, which its cards and version follow. */
  onCardTypesChanged?: () => void;
  /**
   * A dialog opened over the page by default; a card in the page's flow, as
   * a deck's sheet holds it (DeckSheet), which its heading's chevron folds
   * down to the heading and opens again.
   */
  variant?: "dialog" | "card";
  /** As a card, whether it starts unfolded. */
  defaultOpen?: boolean;
  /** The dialog was closed; a card is never closed. */
  onClose?: () => void;
};

/**
 * The dialog for a deck's own settings: name, kind, text, and how its cards
 * are grouped and ordered (Group and sort cards), and under them the deck's card types
 * (CardTypesSection) and its hand templates (HandTemplatesSection), which
 * are saved as they change rather than with Save.
 * It is mounted when opened and unmounted when closed, so each opening
 * starts from the deck as it now is rather than from whatever an earlier
 * opening left in the form. A new deck stays open after its first save, now
 * holding the saved deck, because card types belong to a deck that exists
 * (as the card dialog stays open for a new card's pictures). Spent cards
 * return directly only means something for a Supply, so it is offered only
 * when the form's kind is Supply, and saved as off otherwise. The settings
 * are a form of their own, which the footer's Save submits by its id, so the
 * card types' own forms beside it are not nested in it.
 *
 * As a card (a deck's sheet, DeckSheet) the settings and the card types sit
 * side by side on a wide screen, and the card stays where it is after a
 * save: the form is reset to what was saved, so it reads as unchanged again,
 * and a new deck's card goes on holding the saved deck. The card starts
 * open unless `defaultOpen` says otherwise; folded, its body stays mounted,
 * so what was typed in it and not yet saved is still there when it opens
 * again.
 */
export function DeckForm({
  owner,
  deck,
  propertyKeys,
  onSaved,
  onCardTypesChanged,
  variant = "dialog",
  defaultOpen = true,
  onClose,
}: Props) {
  const formId = useId();
  // As a card, whether its body is unfolded under the heading.
  const [detailsOpen, setDetailsOpen] = useState(defaultOpen);
  // The deck as last saved: the one opened, or the new one once made.
  const [saved, setSaved] = useState<Deck | null>(deck ?? null);

  const {
    register,
    control,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<DeckFields>({
    resolver: zodResolver(deckFieldsSchema),
    defaultValues: formValues(deck),
  });
  // What a need may be picked from: null while loading, [] when it cannot be
  // read (not allowed); a load that failed is its own state.
  const [choices, setChoices] = useState<StatBlockChoice[] | null>(null);
  const [choicesFailed, setChoicesFailed] = useState(false);
  useEffect(() => {
    let current = true;
    sa_listStatBlockChoices(owner).then(
      (found) => current && setChoices(found ?? []),
      () => current && setChoicesFailed(true),
    );
    return () => {
      current = false;
    };
    // Once on mount: the owner of an opened form does not change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const kind = useWatch({ control, name: "kind" });

  async function save(values: DeckFields) {
    try {
      const result = await sa_saveDeck({
        owner: saved?.owner ?? owner,
        idDeck: saved?.idDeck,
        ...values,
        spentReturnsDirectly: values.kind === "SUPPLY" && values.spentReturnsDirectly,
      });
      if (!result.ok) {
        applyActionErrors({ setError }, result.errors, isFormField);
        return;
      }
      onSaved(result.deck);
      toaster.create({ title: `${result.deck.name} saved.`, type: "success" });
      if (variant === "card") {
        reset(formValues(result.deck));
        setSaved(result.deck);
      } else if (saved) onClose?.();
      else setSaved(result.deck);
    } catch {
      setError("root", { message: "The deck could not be saved. Try again." });
    }
  }

  const settings = (
    <form id={formId} onSubmit={handleSubmit(save)} noValidate>
      <Stack gap="4">
        <FormError message={errors.root?.message} size="sm" />
        <Field.Root invalid={!!errors.name}>
          <Field.Label>Name</Field.Label>
          <Input
            autoComplete="off"
            // A dialog opens on the name; a deck's sheet opens on the deck
            // itself, and only a new one has nothing to read before the name.
            autoFocus={variant === "dialog" || !deck}
            {...register("name")}
          />
          <Field.ErrorText>{errors.name?.message}</Field.ErrorText>
        </Field.Root>
        <Field.Root invalid={!!errors.kind}>
          <Field.Label>Kind</Field.Label>
          <NativeSelect.Root>
            <NativeSelect.Field {...register("kind")}>
              <option value="STANDARD">Standard</option>
              <option value="SUPPLY">Supply</option>
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
          <Field.ErrorText>{errors.kind?.message}</Field.ErrorText>
        </Field.Root>
        <Field.Root invalid={!!errors.description}>
          <Field.Label>Description</Field.Label>
          <Textarea rows={3} {...register("description")} />
          <Field.HelperText>Optional.</Field.HelperText>
          <Field.ErrorText>{errors.description?.message}</Field.ErrorText>
        </Field.Root>
        {kind === "SUPPLY" && (
          <Controller
            control={control}
            name="spentReturnsDirectly"
            render={({ field }) => (
              <Field.Root invalid={!!errors.spentReturnsDirectly}>
                <Switch.Root
                  name={field.name}
                  checked={field.value}
                  onCheckedChange={(details) => field.onChange(details.checked)}
                >
                  {/* Chakra renders a checkbox input; role="switch" is the ARIA
                  pattern for an on/off toggle and what tests query. */}
                  <Switch.HiddenInput role="switch" onBlur={field.onBlur} ref={field.ref} />
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                  <Switch.Label>Spent cards return directly</Switch.Label>
                </Switch.Root>
                <Field.HelperText>
                  A spent card goes straight back into the supply instead of to the discard pile.
                </Field.HelperText>
                <Field.ErrorText>{errors.spentReturnsDirectly?.message}</Field.ErrorText>
              </Field.Root>
            )}
          />
        )}

        <Stack gap="3" role="group" aria-labelledby="deck-sort-heading">
          <Text id="deck-sort-heading" fontWeight="semibold">
            Group and sort cards
          </Text>
          <Controller
            control={control}
            name="groupBy"
            render={({ field }) => (
              <GroupingsField
                value={field.value}
                onChange={(groupBy) => field.onChange(groupBy as DeckFields["groupBy"])}
                propertyKeys={propertyKeys}
                errors={errors.groupBy as ListErrors}
              />
            )}
          />
          <Controller
            control={control}
            name="sortColumn"
            render={({ field }) => (
              <SortFieldSelect
                value={field.value}
                onChange={(sortColumn) => field.onChange(sortColumn as DeckFields["sortColumn"])}
                propertyKeys={propertyKeys}
                error={errors.sortColumn?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="sortDescending"
            render={({ field }) => (
              <Field.Root invalid={!!errors.sortDescending}>
                <Field.Label>Direction</Field.Label>
                <NativeSelect.Root>
                  <NativeSelect.Field
                    name={field.name}
                    value={field.value ? "desc" : "asc"}
                    onBlur={field.onBlur}
                    ref={field.ref}
                    onChange={(event) => field.onChange(event.target.value === "desc")}
                  >
                    <option value="asc">Ascending</option>
                    <option value="desc">Descending</option>
                  </NativeSelect.Field>
                  <NativeSelect.Indicator />
                </NativeSelect.Root>
                <Field.ErrorText>{errors.sortDescending?.message}</Field.ErrorText>
              </Field.Root>
            )}
          />
        </Stack>
        <Controller
          control={control}
          name="statBlockNeeds"
          render={({ field }) => (
            <StatBlockNeedsField
              value={field.value as ShownNeed[]}
              onChange={field.onChange}
              owner={saved?.owner ?? owner}
              choices={choices}
              loadFailed={choicesFailed}
              error={
                errors.statBlockNeeds?.message ??
                errors.statBlockNeeds?.root?.message ??
                firstNeedMessage(errors.statBlockNeeds)
              }
            />
          )}
        />
      </Stack>
    </form>
  );
  // A deck's card types and hand templates belong to a deck that exists.
  const cardTypes = saved ? (
    <Stack gap="6">
      <CardTypesSection owner={saved.owner} idDeck={saved.idDeck} onChanged={onCardTypesChanged} />
      <HandTemplatesSection
        owner={saved.owner}
        idDeck={saved.idDeck}
        onChanged={onCardTypesChanged}
      />
    </Stack>
  ) : (
    <Stack gap="6">
      <Stack gap="2">
        <Text fontWeight="semibold">Card types</Text>
        <Text textStyle="sm" color="fg.muted">
          Card types can be added once the deck is saved.
        </Text>
      </Stack>
      <Stack gap="2">
        <Text fontWeight="semibold">Hand templates</Text>
        <Text textStyle="sm" color="fg.muted">
          Hand templates can be added once the deck is saved.
        </Text>
      </Stack>
    </Stack>
  );

  if (variant === "card") {
    // The header takes the space between it and the body below it, which
    // the body would otherwise have on top, so a folded card keeps it too.
    return (
      <Collapsible.Root
        open={detailsOpen}
        onOpenChange={(details) => setDetailsOpen(details.open)}
        asChild
      >
        <Card.Root>
          <Card.Header pb="6">
            <Heading size="md">
              <Collapsible.Trigger asChild>
                <chakra.button
                  type="button"
                  display="inline-flex"
                  alignItems="center"
                  gap="2"
                  cursor="pointer"
                  rounded="sm"
                  _focusVisible={{ outline: "2px solid", outlineColor: "colorPalette.focusRing" }}
                >
                  <chakra.span display="inline-flex" aria-hidden>
                    {detailsOpen ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                  </chakra.span>
                  Deck Details
                </chakra.button>
              </Collapsible.Trigger>
            </Heading>
          </Card.Header>
          <Collapsible.Content>
            <Card.Body pt="0">
              <Grid templateColumns={{ base: "1fr", lg: "minmax(0, 3fr) minmax(0, 2fr)" }} gap="8">
                <Stack gap="4">
                  {settings}
                  <HStack justify="flex-end">
                    <Button type="submit" form={formId} size="sm" loading={isSubmitting}>
                      Save details
                    </Button>
                  </HStack>
                </Stack>
                {cardTypes}
              </Grid>
            </Card.Body>
          </Collapsible.Content>
        </Card.Root>
      </Collapsible.Root>
    );
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(details) => !details.open && onClose?.()}
      scrollBehavior="inside"
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header>
              <Dialog.Title>{deck ? "Edit deck" : "New deck"}</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              <Stack gap="6">
                {settings}
                {cardTypes}
              </Stack>
            </Dialog.Body>
            <Dialog.Footer>
              <Dialog.ActionTrigger asChild>
                <Button type="button" variant="outline" disabled={isSubmitting}>
                  {!deck && saved ? "Close" : "Cancel"}
                </Button>
              </Dialog.ActionTrigger>
              <Button type="submit" form={formId} loading={isSubmitting}>
                Save
              </Button>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
