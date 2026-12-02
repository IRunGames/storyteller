"use client";

import { useId, useState } from "react";
import {
  Button,
  Field,
  HStack,
  NativeSelect,
  Stack,
  Text,
} from "@chakra-ui/react";
import { X } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import {
  MAX_STAT_BLOCK_NEEDS,
  needLabel,
  type ShownNeed,
} from "@/lib/card-rolls";
import type { DeckOwner } from "@/lib/deck-schemas";
import type { StatBlockChoice } from "./actions";

type Props = {
  value: ShownNeed[];
  onChange: (needs: ShownNeed[]) => void;
  owner: DeckOwner;
  /** What may be picked; null while it loads, and none where it could not be read. */
  choices: StatBlockChoice[] | null;
  /** The choices could not be loaded: say so, and offer no adding. */
  loadFailed?: boolean;
  error: string | undefined;
};

/**
 * The stat blocks a deck's card rolls take their stats from: a row per need
 * with a remove button, and a row to add one. A design picks a system and
 * then one of its stat blocks; a story's deck has the story's template alone,
 * so only the stat block. A need's name is offered once, since the table
 * matches a need by name. Nothing is offered while the choices load.
 */
export function StatBlockNeedsField({
  value,
  onChange,
  owner,
  choices,
  loadFailed = false,
  error,
}: Props) {
  const isDesign = "design" in owner;
  const headingId = useId();
  const [idSystem, setIdSystem] = useState("");
  const [group, setGroup] = useState("");

  const needed = new Set(value.map((need) => need.group));
  // Each system with the stat blocks of it not yet needed; a system with none left is not offered.
  const offered = (choices ?? [])
    .map((choice) => ({
      ...choice,
      groups: choice.groups.filter((one) => !needed.has(one.name)),
    }))
    .filter((choice) => choice.groups.length > 0);
  const system = isDesign
    ? offered.find((choice) => String(choice.idSystem) === idSystem)
    : offered[0];
  const groupChosen = system?.groups.some((one) => one.name === group);

  function add() {
    if (!system || !groupChosen) return;
    onChange([
      ...value,
      {
        idSystem: system.idSystem,
        group,
        label: needLabel(system.systemLabel, group),
      },
    ]);
    setGroup("");
    // A system with nothing more to offer drops out of the select; let it go
    // here too, or it comes back chosen when one of its needs is removed.
    const left = system.groups.filter((one) => one.name !== group).length;
    if (left === 0) setIdSystem("");
  }

  return (
    <Field.Root invalid={!!error}>
      <Stack gap="2" w="full" role="group" aria-labelledby={headingId}>
        <Text id={headingId} fontWeight="semibold">
          Stat blocks needed
        </Text>
        <Text textStyle="sm" color="fg.muted">
          The stat blocks its card rolls take their stats from. At the table a
          story reads the stat block of the same name in its own template.
          Removing one leaves the card rolls that read it rolling their own
          dice.
        </Text>
        {value.map((need) => (
          <HStack key={need.group} justify="space-between">
            <Text textStyle="sm">{need.label}</Text>
            <IconButtonWithTooltip
              label={`Remove ${need.label}`}
              size="2xs"
              portalled={false}
              onClick={() =>
                onChange(value.filter((other) => other.group !== need.group))
              }
            >
              <X />
            </IconButtonWithTooltip>
          </HStack>
        ))}
        {loadFailed && (
          <Text textStyle="sm" color="fg.muted">
            The stat blocks to pick from could not be loaded.
          </Text>
        )}
        {!loadFailed && choices !== null && choices.length === 0 && (
          <Text textStyle="sm" color="fg.muted">
            {isDesign
              ? "No system has a stat block template yet."
              : "This story has no stat block template."}
          </Text>
        )}
        {!loadFailed &&
          choices !== null &&
          offered.length > 0 &&
          value.length < MAX_STAT_BLOCK_NEEDS && (
            <HStack gap="2" align="end" wrap="wrap">
              {isDesign && (
                <Field.Root w="auto" flex="1">
                  <Field.Label>System</Field.Label>
                  <NativeSelect.Root>
                    <NativeSelect.Field
                      value={idSystem}
                      onChange={(event) => {
                        setIdSystem(event.target.value);
                        setGroup("");
                      }}
                    >
                      <option value="" />
                      {offered.map((choice) => (
                        <option key={choice.idSystem} value={choice.idSystem}>
                          {choice.systemLabel}
                        </option>
                      ))}
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                  </NativeSelect.Root>
                </Field.Root>
              )}
              <Field.Root w="auto" flex="1">
                <Field.Label>Stat block</Field.Label>
                <NativeSelect.Root disabled={!system}>
                  <NativeSelect.Field
                    value={group}
                    onChange={(event) => setGroup(event.target.value)}
                  >
                    <option value="" />
                    {/* The template's label for the stat block, then the name
                        the table matches it by; the name alone when the
                        template gives it no label of its own. */}
                    {(system?.groups ?? []).map((one) => (
                      <option key={one.name} value={one.name}>
                        {one.label === one.name ? one.name : `${one.label} (${one.name})`}
                      </option>
                    ))}
                  </NativeSelect.Field>
                  <NativeSelect.Indicator />
                </NativeSelect.Root>
              </Field.Root>
              <Button
                type="button"
                variant="outline"
                disabled={!groupChosen}
                onClick={add}
              >
                Add stat block
              </Button>
            </HStack>
          )}
        <Field.ErrorText>{error}</Field.ErrorText>
      </Stack>
    </Field.Root>
  );
}
