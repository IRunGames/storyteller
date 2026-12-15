"use client";

import { useId, useState, type FormEvent } from "react";
import NextLink from "next/link";
import { Controller, useForm, useWatch, type Resolver } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button, chakra, Field, HStack, Input, Stack, Text, Textarea } from "@chakra-ui/react";
import { DEFAULT_AUDIO_MODE } from "@/lib/audio";
import {
  elementSchema,
  elementFormSchema,
  type ElementFormInput,
  type ElementValues,
} from "@/lib/element-schemas";
import type { ElementKind } from "@/lib/elements";
import { hasStats, systemKey, toStatBlockFields, type StatBlock } from "@/lib/stat-blocks";
import { applyActionErrors } from "@/lib/forms";
import {
  sa_createElement,
  sa_updateElement,
  type StatBlockSystems,
} from "@/components/prep/actions";
import { StatBlockFields } from "@/components/stat-blocks/stat-block-fields";
import { FormError } from "@/components/forms/form-error";
import { CollapsibleCard } from "@/components/page-cards/collapsible-card";
import { PageCell } from "@/components/page-cards/page-columns";
import { ElementAudioField } from "@/components/uploads/element-audio-field";
import type { ElementAudioFile } from "@/components/uploads/actions";
import { AudioModeChoice } from "./audio-mode-choice";
import { DeleteElementButton } from "./delete-element-button";
import { ElementKindSelect } from "./element-kind-select";

type Props = {
  /** The story the element belongs to, and the board the edit form goes back to. */
  idStory: number;
  /**
   * The kind a new element starts as: the column whose + opened the form.
   * The dropdown can still change it.
   */
  kind?: ElementKind;
  /**
   * The element being edited, with its current values. Absent for a new one:
   * the same fields then start empty and create an element instead.
   */
  element?: { idElement: number; values: ElementValues };
  /** New element only: it is in, so the dialog it sits in can close. */
  onCreated?: (kind: ElementKind) => void;
  /** New element only: the dialog's Cancel. */
  onCancel?: () => void;
  /**
   * The systems the Stat blocks section may draw, and the story's own, which
   * a new element starts with a block for. Left out, the section is not
   * drawn and the form posts no blocks, so the element's are left alone.
   */
  statBlockSystems?: StatBlockSystems;
};

/**
 * What the blocks start as: the story's own system's block, read against
 * its template, for an edit; for a new element, that system's block with
 * no stat blocks picked yet, so the section opens on the picker. Nothing
 * when the story has no system or its template has no stats, and the
 * section is then not drawn. A block stored for any other system is
 * neither drawn nor posted, which leaves it as it is.
 */
function initialBlocks(
  systems: StatBlockSystems | undefined,
  element: Props["element"],
): ElementFormInput["statBlocks"] {
  const own = systems?.systems.find((system) => system.idSystem === systems.storySystem);
  if (!own || !hasStats(own.definition)) return {};
  const key = systemKey(own.idSystem);
  // Read against the definition as it is drawn, so the type the schema
  // gives the column (anything) is narrowed here and nowhere else.
  const stored = element?.values.statBlocks?.[key] as StatBlock | undefined;
  return { [key]: toStatBlockFields(own.definition, stored ?? {}) };
}

// One form for a new element and an edited one, as SceneForm is for scenes:
// a new element is written in the board's dialog, which carries the title
// and closes when it is done, and an edited one on a page of its own, which
// goes back to the board when it saves. On that page the form is two cards
// of the page's PageColumns, its details and then its stat blocks, with the
// page's other cards after them; one form still, so Save changes at the foot
// of the details posts the stat blocks too, and Enter in either card saves.
// The status is not here; it moves by its pill.
export function ElementForm({
  idStory,
  kind = "PERSON",
  element,
  onCreated,
  onCancel,
  statBlockSystems,
}: Props) {
  const {
    register,
    control,
    setValue,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting, isSubmitSuccessful },
  } = useForm<ElementFormInput, unknown, ElementValues>({
    // The schema's input has the blocks optional, since the run forms post
    // none; this form always holds them, so the resolver is told so.
    resolver: zodResolver(elementFormSchema(statBlockSystems?.systems ?? [])) as Resolver<
      ElementFormInput,
      unknown,
      ElementValues
    >,
    defaultValues: {
      ...(element?.values ?? {
        kind,
        name: "",
        initialName: "",
        title: "",
        description: "",
        notes: "",
        privateNotes: "",
        url: "",
        urlText: "",
      }),
      // What the choice starts on, should the kind be or become Audio; the
      // schema puts any other kind's back to none.
      audioMode: element?.values.audioMode ?? DEFAULT_AUDIO_MODE,
      statBlocks: initialBlocks(statBlockSystems, element),
      removedSystems: [],
    },
  });
  const kindShown = useWatch({ control, name: "kind" });
  // A new Audio element's file, uploaded or chosen before it exists, sent
  // for the create action to give it. Held here rather than in the field,
  // which is drawn only while the kind reads Audio.
  const [newAudio, setNewAudio] = useState<ElementAudioFile | null>(null);
  // While that file is still going up the form is held: made then, the
  // element would be made without it. The field says when it is going up.
  const [audioUploading, setAudioUploading] = useState(false);
  const held = !element && audioUploading;
  const heldId = useId();
  const submit = handleSubmit(onSubmit);
  const onFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (held) event.preventDefault();
    else void submit(event);
  };

  async function onSubmit(values: ElementValues) {
    // Without the section, the blocks are not the form's to post: the
    // action leaves the column alone for a form that says nothing of them.
    const posted = statBlockSystems
      ? values
      : { ...values, statBlocks: undefined, removedSystems: undefined };
    const result = element
      ? await sa_updateElement(element.idElement, posted)
      : await sa_createElement(
          idStory,
          // The file goes with an Audio element alone; any other kind's
          // request is as it was before there were any.
          values.kind === "AUDIO"
            ? { ...posted, idAudioAttachment: newAudio?.idAttachment ?? null }
            : posted,
        );
    if (result.ok) {
      onCreated?.(values.kind);
      return;
    }

    // An edit that saves redirects, so this never runs for it. Anything that
    // comes back is an error the client check did not catch. A stat's error
    // is keyed by its path, statBlocks.<system>.<group>.<stat>.<part>, which
    // is the field's own name.
    applyActionErrors(
      { setError },
      result.errors,
      (field) => field in elementSchema.shape || field.startsWith("statBlocks."),
      element
        ? "Could not save the element. Please try again."
        : "Could not create the element. Please try again.",
    );
  }

  const details = (
    <>
      <Field.Root required invalid={!!errors.kind}>
        <Field.Label>Kind</Field.Label>
        <ElementKindSelect {...register("kind")} />
        <Field.ErrorText>{errors.kind?.message}</Field.ErrorText>
      </Field.Root>

      {/* Only an Audio element plays, so only it is asked how, and given a
          file. An element saved as another kind is given its file once it
          is saved as Audio: the server gives a file to an Audio element
          alone. */}
      {kindShown === "AUDIO" && (
        <>
          <Field.Root invalid={!!errors.audioMode}>
            <Field.Label>Plays as</Field.Label>
            <Controller
              control={control}
              name="audioMode"
              render={({ field }) => (
                <AudioModeChoice
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                />
              )}
            />
            <Field.ErrorText>{errors.audioMode?.message}</Field.ErrorText>
          </Field.Root>
          <Field.Root>
            <Field.Label>Audio file (optional)</Field.Label>
            {!element ? (
              <ElementAudioField
                idElement={null}
                idStory={idStory}
                value={newAudio}
                onChange={setNewAudio}
                onUploading={setAudioUploading}
                audition
              />
            ) : element.values.kind === "AUDIO" ? (
              <ElementAudioField idElement={element.idElement} idStory={idStory} audition />
            ) : (
              <Text fontSize="sm" color="fg.muted">
                Save the element as Audio to give it a file.
              </Text>
            )}
          </Field.Root>
        </>
      )}

      <Field.Root required invalid={!!errors.name}>
        <Field.Label>Name</Field.Label>
        <Input autoComplete="off" {...register("name")} />
        <Field.ErrorText>{errors.name?.message}</Field.ErrorText>
      </Field.Root>

      <Field.Root invalid={!!errors.initialName}>
        <Field.Label>Initial name (optional)</Field.Label>
        <Input autoComplete="off" {...register("initialName")} />
        <Field.ErrorText>{errors.initialName?.message}</Field.ErrorText>
      </Field.Root>

      <Field.Root invalid={!!errors.title}>
        <Field.Label>Title (optional)</Field.Label>
        <Input autoComplete="off" {...register("title")} />
        <Field.ErrorText>{errors.title?.message}</Field.ErrorText>
      </Field.Root>

      <Field.Root invalid={!!errors.description}>
        <Field.Label>Description (optional)</Field.Label>
        <Textarea rows={5} {...register("description")} />
        <Field.ErrorText>{errors.description?.message}</Field.ErrorText>
      </Field.Root>

      <Field.Root invalid={!!errors.notes}>
        <Field.Label>Notes (optional)</Field.Label>
        <Textarea rows={5} {...register("notes")} />
        <Field.ErrorText>{errors.notes?.message}</Field.ErrorText>
      </Field.Root>

      <Field.Root invalid={!!errors.privateNotes}>
        <Field.Label>Private notes (optional)</Field.Label>
        <Textarea rows={5} {...register("privateNotes")} />
        <Field.HelperText>Yours alone: the players are never shown these.</Field.HelperText>
        <Field.ErrorText>{errors.privateNotes?.message}</Field.ErrorText>
      </Field.Root>
    </>
  );

  const link = (
    <>
      <Field.Root invalid={!!errors.url}>
        <Field.Label>Link (optional)</Field.Label>
        <Input autoComplete="off" inputMode="url" {...register("url")} />
        <Field.HelperText>A web address the players can open from the pill.</Field.HelperText>
        <Field.ErrorText>{errors.url?.message}</Field.ErrorText>
      </Field.Root>

      <Field.Root invalid={!!errors.urlText}>
        <Field.Label>Link text (optional)</Field.Label>
        <Input autoComplete="off" {...register("urlText")} />
        <Field.ErrorText>{errors.urlText?.message}</Field.ErrorText>
      </Field.Root>
    </>
  );

  // Cancel at the lower left and the action at the far end of the same line.
  const buttons = (
    <HStack justify="space-between" gap="3">
      {element ? (
        <Button asChild variant="ghost">
          <NextLink href={`/stories/${idStory}/library`}>Cancel</NextLink>
        </Button>
      ) : (
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      )}
      {/* aria-disabled rather than disabled while held, so it stays in
          reach and says why (docs/standards.md, UI); the form's submit
          refuses meanwhile. The field shows the file going up. */}
      <Button
        type="submit"
        loading={isSubmitting || isSubmitSuccessful}
        aria-disabled={held || undefined}
        aria-describedby={held ? heldId : undefined}
      >
        {element ? "Save changes" : "Create element"}
      </Button>
      {held && (
        <Text id={heldId} srOnly>
          Wait for the audio file to finish uploading.
        </Text>
      )}
    </HStack>
  );

  const statBlockProps = statBlockSystems && {
    systems: statBlockSystems,
    control,
    register,
    setValue,
    errors,
  };

  if (element) {
    // Each card folds, but not over an error of its own: the details hold
    // every field but the stat blocks, and the form's own refusal. The stat
    // blocks card is StatBlockFields' own, and a story with no system has
    // none: its cell is then empty, and an empty cell takes no place.
    const detailsErred = Object.keys(errors).some((name) => name !== "statBlocks");
    return (
      <chakra.form onSubmit={handleSubmit(onSubmit)} noValidate>
        <PageCell>
          {/* The trashcan at the heading's far end, well away from Save at
              the foot: an edit's way out of the story altogether, which
              asks first. */}
          <CollapsibleCard
            title="Edit element"
            titleSize="2xl"
            gap="6"
            holdOpen={detailsErred}
            actions={
              <DeleteElementButton idElement={element.idElement} name={element.values.name} />
            }
          >
            <FormError message={errors.root?.message} />
            <Stack gap="4">
              {details}
              {link}
              {buttons}
            </Stack>
          </CollapsibleCard>
        </PageCell>
        {statBlockProps && (
          <PageCell>
            <StatBlockFields {...statBlockProps} card />
          </PageCell>
        )}
      </chakra.form>
    );
  }

  return (
    <Stack gap="6">
      <FormError message={errors.root?.message} />

      <form onSubmit={onFormSubmit} noValidate>
        <Stack gap="4">
          {details}
          {statBlockProps && <StatBlockFields {...statBlockProps} />}
          {link}
          {buttons}
        </Stack>
      </form>
    </Stack>
  );
}
