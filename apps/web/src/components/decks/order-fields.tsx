"use client";

import { useId } from "react";
import { Button, Field, HStack, Input, NativeSelect, Stack, Text } from "@chakra-ui/react";
import { ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import {
  GROUP_FIELDS,
  MAX_GROUPINGS,
  PROPERTY_PREFIX,
  propertyKey,
  SORT_COLUMNS,
  SORT_LABELS,
} from "@/lib/deck-schemas";

// The deck form's card order (DeckForm's "Group and sort cards"): the
// groupings in order and the field the cards sort by inside them. A field is
// held as the deck stores it, `card_type`, `kind`, a sort column, or
// `property:<key>`; while a property's key is still being typed the value may
// be `property:` alone, which the form's schema refuses on save.

const GROUP_LABELS: Record<(typeof GROUP_FIELDS)[number] | "property", string> = {
  card_type: "Card type",
  kind: "Kind",
  property: "Property",
};

/** What a field's select shows: the field itself, or "property" for any property. */
const choiceOf = (field: string) => (propertyKey(field) !== null ? "property" : field);

/** The keys the deck's cards have, offered as a property field is typed. */
function KeySuggestions({ id, keys }: { id: string; keys: string[] }) {
  return (
    <datalist id={id}>
      {keys.map((key) => (
        <option key={key} value={key} />
      ))}
    </datalist>
  );
}

/** An error the form holds for a list and its items, as react-hook-form shapes it. */
export type ListErrors =
  | ({ message?: string; root?: { message?: string } } & Record<number, { message?: string }>)
  | undefined;

/**
 * The groupings a deck's cards are shown under, in order: each a select of
 * Card type, Kind or Property (with the property's key, suggested from the
 * keys the deck's cards have), moved up or down or removed; Add grouping
 * until there are MAX_GROUPINGS. A new grouping takes the first built-in
 * field not used yet, else a property.
 */
export function GroupingsField({
  value,
  onChange,
  propertyKeys,
  errors,
}: {
  value: string[];
  onChange: (groupBy: string[]) => void;
  propertyKeys: string[];
  errors?: ListErrors;
}) {
  const headingId = useId();
  const listId = useId();
  const listError = errors?.message ?? errors?.root?.message;

  const set = (at: number, field: string) =>
    onChange(value.map((one, i) => (i === at ? field : one)));
  const move = (at: number, by: -1 | 1) => {
    const next = [...value];
    [next[at], next[at + by]] = [next[at + by], next[at]];
    onChange(next);
  };
  const add = () =>
    onChange([...value, GROUP_FIELDS.find((field) => !value.includes(field)) ?? PROPERTY_PREFIX]);

  return (
    <Stack gap="2" role="group" aria-labelledby={headingId}>
      <Text id={headingId} textStyle="sm" fontWeight="medium">
        Groupings
      </Text>
      {value.length === 0 && (
        <Text textStyle="sm" color="fg.muted">
          None: the cards are one list.
        </Text>
      )}
      {value.map((field, at) => {
        const n = at + 1;
        const key = propertyKey(field);
        return (
          <HStack key={at} gap="1" align="start">
            <NativeSelect.Root size="sm" w="36" flexShrink={0}>
              <NativeSelect.Field
                aria-label={`Grouping ${n}`}
                value={choiceOf(field)}
                onChange={(event) =>
                  set(
                    at,
                    event.target.value === "property"
                      ? `${PROPERTY_PREFIX}${key ?? ""}`
                      : event.target.value,
                  )
                }
              >
                {Object.entries(GROUP_LABELS).map(([choice, label]) => (
                  <option key={choice} value={choice}>
                    {label}
                  </option>
                ))}
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
            {key !== null && (
              <Field.Root invalid={!!errors?.[at]?.message} flex="1">
                <Input
                  size="sm"
                  aria-label={`Grouping ${n} property`}
                  placeholder="Its key, like level"
                  autoComplete="off"
                  list={listId}
                  value={key}
                  onChange={(event) => set(at, `${PROPERTY_PREFIX}${event.target.value}`)}
                />
                <Field.ErrorText>{errors?.[at]?.message}</Field.ErrorText>
              </Field.Root>
            )}
            <HStack gap="0" ms="auto" flexShrink={0}>
              <IconButtonWithTooltip
                label={`Move grouping ${n} up`}
                size="xs"
                portalled={false}
                disabled={at === 0}
                onClick={() => move(at, -1)}
              >
                <ChevronUp />
              </IconButtonWithTooltip>
              <IconButtonWithTooltip
                label={`Move grouping ${n} down`}
                size="xs"
                portalled={false}
                disabled={at === value.length - 1}
                onClick={() => move(at, 1)}
              >
                <ChevronDown />
              </IconButtonWithTooltip>
              <IconButtonWithTooltip
                label={`Remove grouping ${n}`}
                size="xs"
                portalled={false}
                onClick={() => onChange(value.filter((_, i) => i !== at))}
              >
                <X />
              </IconButtonWithTooltip>
            </HStack>
          </HStack>
        );
      })}
      <KeySuggestions id={listId} keys={propertyKeys} />
      {value.length < MAX_GROUPINGS && (
        <HStack>
          <Button type="button" size="sm" variant="outline" onClick={add}>
            <Plus /> Add grouping
          </Button>
        </HStack>
      )}
      {listError && (
        <Text textStyle="sm" color="fg.error">
          {listError}
        </Text>
      )}
    </Stack>
  );
}

/**
 * The field cards sort by inside their groups: a built-in column, or
 * Property with its key (suggested from the deck's cards' keys).
 */
export function SortFieldSelect({
  value,
  onChange,
  propertyKeys,
  error,
}: {
  value: string;
  onChange: (sortColumn: string) => void;
  propertyKeys: string[];
  error?: string;
}) {
  const listId = useId();
  const key = propertyKey(value);
  return (
    <Stack gap="1.5">
      <HStack gap="1" align="end">
        <Field.Root invalid={!!error && key === null} flex="1">
          <Field.Label>Sort by</Field.Label>
          <NativeSelect.Root>
            <NativeSelect.Field
              value={choiceOf(value)}
              onChange={(event) =>
                onChange(
                  event.target.value === "property"
                    ? `${PROPERTY_PREFIX}${key ?? ""}`
                    : event.target.value,
                )
              }
            >
              {SORT_COLUMNS.map((column) => (
                <option key={column} value={column}>
                  {SORT_LABELS[column]}
                </option>
              ))}
              <option value="property">Property</option>
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
        </Field.Root>
        {key !== null && (
          <Field.Root invalid={!!error} flex="1">
            <Input
              aria-label="Sort by property"
              placeholder="Its key, like level"
              autoComplete="off"
              list={listId}
              value={key}
              onChange={(event) => onChange(`${PROPERTY_PREFIX}${event.target.value}`)}
            />
          </Field.Root>
        )}
      </HStack>
      <KeySuggestions id={listId} keys={propertyKeys} />
      {error && (
        <Text textStyle="sm" color="fg.error">
          {error}
        </Text>
      )}
    </Stack>
  );
}
