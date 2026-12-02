"use client";

import { useId } from "react";
import {
  Controller,
  useFieldArray,
  type Control,
  type FieldErrors,
  type UseFormRegister,
} from "react-hook-form";
import {
  Button,
  Field,
  HStack,
  Input,
  NativeSelect,
  Stack,
  Text,
} from "@chakra-ui/react";
import { Plus, X } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { MAX_CARD_ROLLS, type NeedStats } from "@/lib/card-rolls";
import type { CardFormInput, CardFormValues } from "@/lib/deck-schemas";

type Props = {
  control: Control<CardFormInput, unknown, CardFormValues>;
  register: UseFormRegister<CardFormInput>;
  errors: FieldErrors<CardFormInput>["rolls"];
  /** The stats the deck's needs offer; null until they are known. */
  needs: NeedStats[] | null;
  /** The stats could not be loaded: the rows behave as while loading, and the section says so. */
  loadFailed?: boolean;
};

/**
 * A card's rolls: a row each of label, dice and a stat picked from the stat
 * blocks the deck needs. While the needs load, the select offers None and the
 * row's own stat, so nothing it holds can be lost; once they are known, a
 * stat they no longer offer stays selected, marked, until another is picked.
 */
export function CardRollsField({ control, register, errors, needs, loadFailed = false }: Props) {
  const { fields, append, remove } = useFieldArray({ control, name: "rolls" });
  const headingId = useId();
  const arrayError = errors?.message ?? errors?.root?.message;

  return (
    <Field.Root invalid={!!arrayError}>
      <Stack w="full" gap="3" role="group" aria-labelledby={headingId}>
        <HStack justify="space-between">
          <Text id={headingId} fontWeight="semibold">
            Rolls
          </Text>
          {fields.length < MAX_CARD_ROLLS && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => append({ label: "", dice: "", stat: "" })}
            >
              <Plus /> Add roll
            </Button>
          )}
        </HStack>
        {fields.length === 0 && (
          <Text textStyle="sm" color="fg.muted">
            No rolls.
          </Text>
        )}
        {needs === null && !loadFailed && (
          <Text textStyle="sm" color="fg.muted">
            Loading the stats to pick from…
          </Text>
        )}
        {loadFailed && (
          <Text textStyle="sm" color="fg.muted">
            The stats to pick from could not be loaded.
          </Text>
        )}
        {needs !== null && needs.length === 0 && (
          <Text textStyle="sm" color="fg.muted">
            This deck needs no stat blocks yet. Add them in the deck&apos;s
            settings to let a roll add a stat.
          </Text>
        )}
        {fields.map((field, index) => {
          const number = index + 1;
          const rowErrors = errors?.[index];
          return (
            <HStack key={field.id} align="start" gap="2" wrap="wrap">
              <Field.Root invalid={!!rowErrors?.label} w="auto" flex="2">
                <Input
                  aria-label={`Roll ${number} label`}
                  placeholder="Damage"
                  autoComplete="off"
                  {...register(`rolls.${index}.label`)}
                />
                <Field.ErrorText>{rowErrors?.label?.message}</Field.ErrorText>
              </Field.Root>
              <Field.Root invalid={!!rowErrors?.dice} w="auto" flex="1">
                <Input
                  aria-label={`Roll ${number} dice`}
                  placeholder="2d6"
                  autoComplete="off"
                  {...register(`rolls.${index}.dice`)}
                />
                <Field.ErrorText>{rowErrors?.dice?.message}</Field.ErrorText>
              </Field.Root>
              <Controller
                control={control}
                name={`rolls.${index}.stat`}
                render={({ field: stat }) => {
                  // Nothing to pick, and nothing picked: leave the select out.
                  if (needs !== null && needs.length === 0 && !stat.value) {
                    return <></>;
                  }
                  const offered =
                    needs?.some((need) =>
                      need.stats?.some((choice) => choice.ref === stat.value),
                    ) ?? false;
                  return (
                    <Field.Root invalid={!!rowErrors?.stat} w="auto" flex="2">
                      <NativeSelect.Root>
                        <NativeSelect.Field
                          aria-label={`Roll ${number} stat`}
                          name={stat.name}
                          ref={stat.ref}
                          onBlur={stat.onBlur}
                          value={stat.value ?? ""}
                          onChange={(event) =>
                            stat.onChange(event.target.value)
                          }
                        >
                          <option value="">None</option>
                          {(needs ?? []).map((need) => (
                            <optgroup key={need.group} label={need.label}>
                              {need.stats === null || need.stats.length === 0 ? (
                                <option value="" disabled>
                                  No stats to pick
                                </option>
                              ) : (
                                need.stats.map((choice) => (
                                  <option key={choice.ref} value={choice.ref}>
                                    {choice.statLabel}
                                  </option>
                                ))
                              )}
                            </optgroup>
                          ))}
                          {stat.value && !offered && (
                            <option value={stat.value}>
                              {needs === null
                                ? stat.value
                                : `${stat.value} (no longer offered)`}
                            </option>
                          )}
                        </NativeSelect.Field>
                        <NativeSelect.Indicator />
                      </NativeSelect.Root>
                      <Field.ErrorText>
                        {rowErrors?.stat?.message}
                      </Field.ErrorText>
                    </Field.Root>
                  );
                }}
              />
              <IconButtonWithTooltip
                label={`Remove roll ${number}`}
                size="2xs"
                portalled={false}
                onClick={() => remove(index)}
              >
                <X />
              </IconButtonWithTooltip>
            </HStack>
          );
        })}
        <Field.ErrorText>{arrayError}</Field.ErrorText>
      </Stack>
    </Field.Root>
  );
}
