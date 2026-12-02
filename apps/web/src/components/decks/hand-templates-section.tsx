"use client";

import { useEffect, useId, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Box, Button, Field, HStack, Input, NativeSelect, Stack, Text } from "@chakra-ui/react";
import { Pencil, Plus } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { DeleteButton } from "@/components/confirm/delete-button";
import { FormError } from "@/components/forms/form-error";
import { SlotsField } from "@/components/hands/slots-field";
import type { DeckOwner } from "@/lib/deck-schemas";
import { applyActionErrors } from "@/lib/forms";
import { LAYOUT_LABELS, OFFERED_LAYOUTS } from "@/lib/hand-schemas";
import { handTemplateFieldsSchema, type HandTemplateFields } from "@/lib/hand-template-schemas";
import {
  sa_deleteHandTemplate,
  sa_listHandTemplates,
  sa_saveHandTemplate,
  type HandTemplate,
} from "./hand-template-actions";

const FIELDS = ["name", "layout", "slots", "startingDraw"] as const;

const byName = (a: HandTemplate, b: HandTemplate) => a.name.localeCompare(b.name);

const isOffered = (layout: string): layout is (typeof OFFERED_LAYOUTS)[number] =>
  (OFFERED_LAYOUTS as readonly string[]).includes(layout);

function handCount(count: number) {
  return `${count} ${count === 1 ? "hand follows" : "hands follow"} it`;
}

/** What deleting a template does to the hands following it, for the delete popover. */
function handsWarning(count: number) {
  if (count <= 0) return undefined;
  return `${handCount(count)}. They keep their cards and stop following it.`;
}

/**
 * One template's fields, in place of its row (or under the list, for a new
 * one). A form of its own, so Enter in it saves the template and nothing
 * around it; it closes once saved, and the list shows the change.
 */
function HandTemplateForm({
  owner,
  idDeck,
  template,
  onSaved,
  onCancel,
}: {
  owner: DeckOwner;
  idDeck: number;
  template?: HandTemplate;
  onSaved: (template: HandTemplate) => void;
  onCancel: () => void;
}) {
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<HandTemplateFields>({
    resolver: zodResolver(handTemplateFieldsSchema),
    defaultValues: {
      name: template?.name ?? "",
      layout: template && isOffered(template.layout) ? template.layout : "grid",
      slots: template?.slots ?? [],
      startingDraw: template?.startingDraw ?? 0,
    },
  });
  const layout = useWatch({ control, name: "layout" });

  async function save(values: HandTemplateFields) {
    try {
      const result = await sa_saveHandTemplate(owner, {
        idDeck,
        ...(template ? { idHandTemplate: template.idHandTemplate } : {}),
        ...values,
        // Slots belong to an Equipment hand alone.
        slots: values.layout === "character" ? values.slots : [],
      });
      if (!result.ok) {
        applyActionErrors({ setError }, result.errors, FIELDS);
        return;
      }
      onSaved(result.template);
    } catch {
      setError("root", { message: "The hand template could not be saved. Try again." });
    }
  }

  return (
    <form onSubmit={handleSubmit(save)} noValidate>
      <Stack gap="3" p="3" borderWidth="1px" rounded="md">
        <FormError message={errors.root?.message} size="sm" />
        <Field.Root invalid={!!errors.name}>
          <Field.Label>Name</Field.Label>
          <Input size="sm" autoComplete="off" autoFocus {...register("name")} />
          <Field.ErrorText>{errors.name?.message}</Field.ErrorText>
        </Field.Root>
        <Field.Root invalid={!!errors.layout}>
          <Field.Label>Layout</Field.Label>
          <NativeSelect.Root size="sm">
            <NativeSelect.Field {...register("layout")}>
              {OFFERED_LAYOUTS.map((one) => (
                <option key={one} value={one}>
                  {LAYOUT_LABELS[one]}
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
        <Field.Root invalid={!!errors.startingDraw}>
          <Field.Label>Starting cards</Field.Label>
          <Input
            size="sm"
            type="number"
            min={0}
            max={20}
            inputMode="numeric"
            {...register("startingDraw", { valueAsNumber: true })}
          />
          <Field.HelperText>
            Drawn from this deck when a hand is made from the template, 0 to 20.
          </Field.HelperText>
          <Field.ErrorText>{errors.startingDraw?.message}</Field.ErrorText>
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
            Save hand template
          </Button>
        </HStack>
      </Stack>
    </form>
  );
}

/**
 * A deck's hand templates, the hands it deals into, as the deck form shows
 * them under its card types: each with its layout, its starting cards and how
 * many hands follow it, a pencil that opens its fields in place, and a
 * delete that says first how many hands will stop following it. New hand
 * template opens the same fields under the list. Every change is saved at
 * once, by the template actions, rather than with the deck form's Save: a
 * template is a row of its own, and saving one rewrites the hands following
 * it. The section reads the deck's templates itself when it mounts, by the
 * deck's owner and id, and tells the editor (onChanged) after each change,
 * since the deck's version moves with them.
 */
export function HandTemplatesSection({
  owner,
  idDeck,
  onChanged,
}: {
  owner: DeckOwner;
  idDeck: number;
  onChanged?: () => void;
}) {
  const headingId = useId();
  const [templates, setTemplates] = useState<HandTemplate[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Which template's fields are open: one of the list's, or a new one.
  const [editing, setEditing] = useState<{ idHandTemplate: number } | "new" | null>(null);

  // Read again only when the deck itself changes: the owner is an object a
  // parent may build afresh on every render, so the effect keys on its story.
  const idStory = "idStory" in owner ? owner.idStory : null;
  useEffect(() => {
    let current = true;
    sa_listHandTemplates(idStory === null ? { design: true } : { idStory }, idDeck)
      .then((loaded) => {
        if (current) setTemplates(loaded);
      })
      .catch(() => {
        if (current) setLoadError("The hand templates could not be read. Try again.");
      });
    return () => {
      current = false;
    };
  }, [idStory, idDeck]);

  function saved(template: HandTemplate) {
    setTemplates((all) =>
      [
        ...(all ?? []).filter((one) => one.idHandTemplate !== template.idHandTemplate),
        template,
      ].sort(byName),
    );
    setEditing(null);
    onChanged?.();
  }

  return (
    <Stack gap="2" role="group" aria-labelledby={headingId}>
      <Text id={headingId} fontWeight="semibold">
        Hand templates
      </Text>
      <Text textStyle="sm" color="fg.muted">
        The hands this deck deals into, which an element can be given. Saved as soon as one is
        added, changed or deleted, and every hand made from one changes with it.
      </Text>
      <FormError message={loadError} size="sm" />
      {templates === null && !loadError && (
        <Text textStyle="sm" color="fg.muted">
          Loading the hand templates…
        </Text>
      )}
      {templates?.length === 0 && (
        <Text textStyle="sm" color="fg.muted">
          This deck has no hand templates yet.
        </Text>
      )}
      {templates && templates.length > 0 && (
        <Stack as="ul" gap="0" listStyleType="none">
          {templates.map((template) =>
            editing !== "new" && editing?.idHandTemplate === template.idHandTemplate ? (
              <Box as="li" key={template.idHandTemplate} py="1.5">
                <HandTemplateForm
                  owner={owner}
                  idDeck={idDeck}
                  template={template}
                  onSaved={saved}
                  onCancel={() => setEditing(null)}
                />
              </Box>
            ) : (
              <HStack
                as="li"
                key={template.idHandTemplate}
                justify="space-between"
                align="start"
                gap="2"
                py="1.5"
                borderBottomWidth="1px"
              >
                <Stack gap="0.5" minW="0">
                  <Text fontWeight="medium">{template.name}</Text>
                  <Text textStyle="sm" color="fg.muted">
                    {[
                      isOffered(template.layout) ? LAYOUT_LABELS[template.layout] : template.layout,
                      template.layout === "character" && template.slots.length > 0
                        ? template.slots.join(", ")
                        : null,
                      template.startingDraw > 0 ? `draws ${template.startingDraw}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Text>
                </Stack>
                <HStack gap="1" flexShrink={0}>
                  {template.handCount > 0 && (
                    <Text textStyle="sm" color="fg.muted">
                      {handCount(template.handCount)}
                    </Text>
                  )}
                  <IconButtonWithTooltip
                    label={`Edit ${template.name}`}
                    portalled={false}
                    onClick={() => setEditing({ idHandTemplate: template.idHandTemplate })}
                  >
                    <Pencil />
                  </IconButtonWithTooltip>
                  {/* Silent once gone: the row leaving is what shows it. */}
                  <DeleteButton
                    thing={template.name}
                    label={`Delete ${template.name}`}
                    warning={handsWarning(template.handCount)}
                    done={null}
                    portalled={false}
                    onDelete={() => sa_deleteHandTemplate(owner, template.idHandTemplate)}
                    onDeleted={() => {
                      setTemplates((all) =>
                        (all ?? []).filter((one) => one.idHandTemplate !== template.idHandTemplate),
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
        <HandTemplateForm
          owner={owner}
          idDeck={idDeck}
          onSaved={saved}
          onCancel={() => setEditing(null)}
        />
      ) : (
        templates && (
          <HStack>
            <Button type="button" size="sm" variant="outline" onClick={() => setEditing("new")}>
              <Plus /> New hand template
            </Button>
          </HStack>
        )
      )}
    </Stack>
  );
}
