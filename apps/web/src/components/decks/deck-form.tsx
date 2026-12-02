"use client";

import { useEffect, useId, useState } from "react";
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
  Switch,
  Text,
  Textarea,
} from "@chakra-ui/react";
import { ChevronLeft, ChevronRight, Plus, X } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { FormError } from "@/components/forms/form-error";
import { toaster } from "@/components/ui/toaster";
import {
  deckFieldsSchema,
  SORT_COLUMNS,
  SORT_LABELS,
  tagSchema,
  type DeckFields,
  type DeckOwner,
} from "@/lib/deck-schemas";
import type { ShownNeed } from "@/lib/card-rolls";
import { applyActionErrors } from "@/lib/forms";
import {
  sa_listStatBlockChoices,
  sa_saveDeck,
  type Deck,
  type StatBlockChoice,
} from "./actions";
import { CardTypesSection } from "./card-types-section";
import { StatBlockNeedsField } from "./stat-block-needs-field";

const FIELDS = [
  "name",
  "description",
  "kind",
  "spentReturnsDirectly",
  "sortByTags",
  "sortTags",
  "sortColumn",
  "sortDescending",
] as const;

/** A refusal's key that names a field of the form, a need's own key (statBlockNeeds.1.group) included. */
const isFormField = (key: string) =>
  (FIELDS as readonly string[]).includes(key) || key.startsWith("statBlockNeeds");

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

type Props = {
  /** Whose deck a new one is: the designs, or a story's. */
  owner: DeckOwner;
  /** The deck being changed; absent for a new one. */
  deck?: Deck;
  /** The tags the deck's cards carry, offered when adding a sort tag. */
  knownTags: string[];
  onSaved: (deck: Deck) => void;
  /** A card type of the deck was added, changed or deleted, which its cards and version follow. */
  onCardTypesChanged?: () => void;
  onClose: () => void;
};

/**
 * The dialog for a deck's own settings: name, kind, text, and how its cards
 * are ordered (Sort cards), and under them the deck's card types
 * (CardTypesSection), which are saved as they change rather than with Save.
 * It is mounted when opened and unmounted when closed, so each opening
 * starts from the deck as it now is rather than from whatever an earlier
 * opening left in the form. A new deck stays open after its first save, now
 * holding the saved deck, because card types belong to a deck that exists
 * (as the card dialog stays open for a new card's pictures). Spent cards
 * return directly only means something for a Supply, so it is offered only
 * when the form's kind is Supply, and saved as off otherwise. The settings
 * are a form of their own, which the footer's Save submits by its id, so the
 * card types' own forms beside it are not nested in it.
 */
export function DeckForm({
  owner,
  deck,
  knownTags,
  onSaved,
  onCardTypesChanged,
  onClose,
}: Props) {
  const formId = useId();
  // The deck as last saved: the one opened, or the new one once made.
  const [saved, setSaved] = useState<Deck | null>(deck ?? null);

  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<DeckFields>({
    resolver: zodResolver(deckFieldsSchema),
    defaultValues: {
      name: deck?.name ?? "",
      description: deck?.description ?? "",
      kind: deck?.kind ?? "STANDARD",
      spentReturnsDirectly: deck?.spentReturnsDirectly ?? false,
      statBlockNeeds: deck?.statBlockNeeds ?? [],
      ...(deck?.order ?? {
        sortByTags: true,
        sortTags: [],
        sortColumn: "title",
        sortDescending: false,
      }),
    },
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
  const sortByTags = useWatch({ control, name: "sortByTags" });

  async function save(values: DeckFields) {
    try {
      const result = await sa_saveDeck({
        owner: saved?.owner ?? owner,
        idDeck: saved?.idDeck,
        ...values,
        spentReturnsDirectly:
          values.kind === "SUPPLY" && values.spentReturnsDirectly,
      });
      if (!result.ok) {
        applyActionErrors({ setError }, result.errors, isFormField);
        return;
      }
      onSaved(result.deck);
      toaster.create({ title: `${result.deck.name} saved.`, type: "success" });
      if (saved) onClose();
      else setSaved(result.deck);
    } catch {
      setError("root", { message: "The deck could not be saved. Try again." });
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
            <Dialog.Header>
              <Dialog.Title>{deck ? "Edit deck" : "New deck"}</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              <Stack gap="6">
                <form id={formId} onSubmit={handleSubmit(save)} noValidate>
                  <Stack gap="4">
                    <FormError message={errors.root?.message} size="sm" />
                    <Field.Root invalid={!!errors.name}>
                      <Field.Label>Name</Field.Label>
                      <Input
                        autoComplete="off"
                        autoFocus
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
                      <Field.ErrorText>
                        {errors.description?.message}
                      </Field.ErrorText>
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
                              onCheckedChange={(details) =>
                                field.onChange(details.checked)
                              }
                            >
                              {/* Chakra renders a checkbox input; role="switch" is the ARIA
                              pattern for an on/off toggle and what tests query. */}
                              <Switch.HiddenInput
                                role="switch"
                                onBlur={field.onBlur}
                                ref={field.ref}
                              />
                              <Switch.Control>
                                <Switch.Thumb />
                              </Switch.Control>
                              <Switch.Label>
                                Spent cards return directly
                              </Switch.Label>
                            </Switch.Root>
                            <Field.HelperText>
                              A spent card goes straight back into the supply
                              instead of to the discard pile.
                            </Field.HelperText>
                            <Field.ErrorText>
                              {errors.spentReturnsDirectly?.message}
                            </Field.ErrorText>
                          </Field.Root>
                        )}
                      />
                    )}

                    <Stack
                      gap="3"
                      role="group"
                      aria-labelledby="deck-sort-heading"
                    >
                      <Text id="deck-sort-heading" fontWeight="semibold">
                        Sort cards
                      </Text>
                      <Controller
                        control={control}
                        name="sortByTags"
                        render={({ field }) => (
                          <Switch.Root
                            name={field.name}
                            checked={field.value}
                            onCheckedChange={(details) =>
                              field.onChange(details.checked)
                            }
                          >
                            <Switch.HiddenInput
                              role="switch"
                              onBlur={field.onBlur}
                              ref={field.ref}
                            />
                            <Switch.Control>
                              <Switch.Thumb />
                            </Switch.Control>
                            <Switch.Label>Sort by tags</Switch.Label>
                          </Switch.Root>
                        )}
                      />
                      {sortByTags && (
                        <Controller
                          control={control}
                          name="sortTags"
                          render={({ field }) => (
                            <SortTagsField
                              value={field.value}
                              onChange={field.onChange}
                              suggestions={knownTags}
                              error={errors.sortTags?.message}
                            />
                          )}
                        />
                      )}
                      <Field.Root invalid={!!errors.sortColumn}>
                        <Field.Label>Sort by</Field.Label>
                        <NativeSelect.Root>
                          <NativeSelect.Field {...register("sortColumn")}>
                            {SORT_COLUMNS.map((column) => (
                              <option key={column} value={column}>
                                {SORT_LABELS[column]}
                              </option>
                            ))}
                          </NativeSelect.Field>
                          <NativeSelect.Indicator />
                        </NativeSelect.Root>
                        <Field.ErrorText>
                          {errors.sortColumn?.message}
                        </Field.ErrorText>
                      </Field.Root>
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
                                onChange={(event) =>
                                  field.onChange(event.target.value === "desc")
                                }
                              >
                                <option value="asc">Ascending</option>
                                <option value="desc">Descending</option>
                              </NativeSelect.Field>
                              <NativeSelect.Indicator />
                            </NativeSelect.Root>
                            <Field.ErrorText>
                              {errors.sortDescending?.message}
                            </Field.ErrorText>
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
                {saved ? (
                  <CardTypesSection
                    owner={saved.owner}
                    idDeck={saved.idDeck}
                    onChanged={onCardTypesChanged}
                  />
                ) : (
                  <Stack gap="2">
                    <Text fontWeight="semibold">Card types</Text>
                    <Text textStyle="sm" color="fg.muted">
                      Card types can be added once the deck is saved.
                    </Text>
                  </Stack>
                )}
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

/**
 * The ordered list of tags a deck sorts by: chips in the order cards are
 * grouped, each movable left or right and removable, and an input to add one,
 * typed or picked from the deck's own tags. Enter adds rather than submitting
 * the form around it.
 */
function SortTagsField({
  value,
  onChange,
  suggestions,
  error,
}: {
  value: string[];
  onChange: (tags: string[]) => void;
  suggestions: string[];
  error?: string;
}) {
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState<string | null>(null);

  function add() {
    if (draft.trim() === "") return;
    const tag = tagSchema.safeParse(draft);
    if (!tag.success) {
      setDraftError("A tag is 1 to 40 characters.");
      return;
    }
    setDraftError(null);
    setDraft("");
    if (!value.includes(tag.data)) onChange([...value, tag.data]);
  }

  function move(at: number, by: -1 | 1) {
    const next = [...value];
    [next[at], next[at + by]] = [next[at + by], next[at]];
    onChange(next);
  }

  return (
    <Field.Root invalid={!!error || !!draftError}>
      <Field.Label>Sort tags</Field.Label>
      <HStack gap="1" wrap="wrap">
        {value.map((tag, at) => (
          <HStack key={tag} gap="0" borderWidth="1px" rounded="full" px="1">
            <IconButtonWithTooltip
              label={`Move ${tag} left`}
              size="2xs"
              portalled={false}
              disabled={at === 0}
              onClick={() => move(at, -1)}
            >
              <ChevronLeft />
            </IconButtonWithTooltip>
            <Text textStyle="sm">{tag}</Text>
            <IconButtonWithTooltip
              label={`Move ${tag} right`}
              size="2xs"
              portalled={false}
              disabled={at === value.length - 1}
              onClick={() => move(at, 1)}
            >
              <ChevronRight />
            </IconButtonWithTooltip>
            <IconButtonWithTooltip
              label={`Remove ${tag}`}
              size="2xs"
              portalled={false}
              onClick={() => onChange(value.filter((other) => other !== tag))}
            >
              <X />
            </IconButtonWithTooltip>
          </HStack>
        ))}
      </HStack>
      <HStack gap="1" w="full">
        <Input
          aria-label="Add a sort tag"
          list="deck-sort-tag-suggestions"
          autoComplete="off"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            add();
          }}
        />
        <datalist id="deck-sort-tag-suggestions">
          {suggestions
            .filter((tag) => !value.includes(tag))
            .map((tag) => (
              <option key={tag} value={tag} />
            ))}
        </datalist>
        <IconButtonWithTooltip
          label="Add sort tag"
          portalled={false}
          onClick={add}
        >
          <Plus />
        </IconButtonWithTooltip>
      </HStack>
      <Field.HelperText>
        Cards with the first tag come first. Cards with none of them come last.
      </Field.HelperText>
      <Field.ErrorText>{error ?? draftError}</Field.ErrorText>
    </Field.Root>
  );
}
