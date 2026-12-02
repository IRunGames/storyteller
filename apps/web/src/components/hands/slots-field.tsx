"use client";

import { useState } from "react";
import { Field, HStack, Input, Stack, Text } from "@chakra-ui/react";
import { ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { slotsSchema } from "@/lib/hand-schemas";

/** An Equipment hand's slots: an ordered list with move, remove and add. */
export function SlotsField({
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
      <Field.HelperText>Leave empty to start with the default slots.</Field.HelperText>
      <Field.ErrorText>{error ?? draftError}</Field.ErrorText>
    </Field.Root>
  );
}
