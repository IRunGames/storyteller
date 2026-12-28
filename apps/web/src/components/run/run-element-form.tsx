"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { Button, Field, HStack, Input, Stack, Text, Textarea } from "@chakra-ui/react";
import { Link as LinkIcon } from "lucide-react";
import { runElementSchema, type RunElementValues } from "@/lib/element-schemas";
import type { ElementDetail } from "@/lib/run";
import type { SceneItem } from "@/lib/scene-elements";
import type { StatusOption } from "@/lib/status";
import { applyActionErrors } from "@/lib/forms";
import { sa_updateStoryElement } from "@/components/elements/actions";
import { sa_createSceneElement, sa_updateSceneElement } from "@/components/scene-elements/actions";
import { sa_listStatusOptions } from "@/components/status/actions";
import { StatusChoicePill } from "@/components/status/status-choice-pill";
import { AudioModeChoice } from "@/components/prep/audio-mode-choice";
import { ElementKindSelect } from "@/components/prep/element-kind-select";
import { FormError } from "@/components/forms/form-error";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";

/**
 * What the form writes, and with which action: a new element from a stack's
 * or a tab's +, written into the story and linked to the scene under the
 * stack's tag (sa_createSceneElement); an element in the scene, saved with
 * its link (sa_updateSceneElement); or an element alone, apart from any
 * scene, from the library or in a complete scene (sa_updateStoryElement).
 */
export type ElementFormTarget =
  | {
      kind: "create";
      idStoryScene: number;
      tag: string | null;
      /** The pictures the popover chose before the element exists: the element's own, and the link's for this scene. */
      idAttachment: number | null;
      idSceneAttachment: number | null;
      /** The audio file the popover's audio field uploaded or chose, sent only for an Audio element. */
      idAudioAttachment: number | null;
      /** The library's Add showing info switch: whether the players see the new element's description. */
      showInfo: boolean;
    }
  | { kind: "scene"; idStoryScene: number; idSceneElement: number }
  | { kind: "story"; idElement: number };

type Props = {
  idStory: number;
  /**
   * What the fields start with. A status left empty takes the workflow's
   * first, as a new row would.
   */
  initial: RunElementValues;
  onCancel: () => void;
  submitLabel: string;
  /**
   * The new-element form's pictures, which are not fields the schema
   * checks: the element's own, drawn at the top of its fields, and the
   * link's own for this scene, drawn at the top of the scene's box.
   */
  elementPicture?: ReactNode;
  scenePicture?: ReactNode;
  /**
   * The new-element form's audio file field (ElementAudioField), drawn under
   * the Audio element's Plays as choice while the kind reads Audio. An edit
   * leaves it out: an element that exists is given its file from the
   * element panel, at once.
   */
  elementAudio?: ReactNode;
  /**
   * The new-element form's audio file is still going up (the field's
   * onUploading): the submit is held until it lands, since the element
   * would be made without it.
   */
  audioUploading?: boolean;
} & (
  | {
      target: Extract<ElementFormTarget, { kind: "create" }>;
      /** What the save handed back: the pill as it now is. */
      onSaved: (saved: { item: SceneItem }) => void;
    }
  | {
      target: Extract<ElementFormTarget, { kind: "scene" }>;
      /**
       * What the save handed back: the pill as it now is, and the element's
       * other copies in the scene, which show its fields too.
       */
      onSaved: (saved: { item: SceneItem; copies: SceneItem[] }) => void;
    }
  | {
      /**
       * An element the form edits apart from any scene: the In this scene
       * pill is left out. The field still holds the workflow's first status,
       * so the schema is satisfied, and the action that saves it does not
       * read it.
       */
      target: Extract<ElementFormTarget, { kind: "story" }>;
      /** What the save handed back: the element as the story now holds it. */
      onSaved: (saved: { element: ElementDetail }) => void;
    }
);

/** The action for a target, with the form's values. */
function save(idStory: number, target: ElementFormTarget, values: RunElementValues) {
  switch (target.kind) {
    case "create":
      return sa_createSceneElement(idStory, target.idStoryScene, target.tag, {
        ...values,
        idAttachment: target.idAttachment,
        idSceneAttachment: target.idSceneAttachment,
        // The audio field's file goes with an Audio element alone.
        ...(values.kind === "AUDIO" ? { idAudioAttachment: target.idAudioAttachment } : {}),
        // Ephemera start with their info hidden whatever the switch says: a
        // handout is the storyteller's to give out, so its description is
        // not the players' at once. The pill's info toggle still shows it.
        showInfo: values.kind === "EPHEMERA" ? false : target.showInfo,
      });
    case "scene":
      return sa_updateSceneElement(idStory, target.idStoryScene, target.idSceneElement, values);
    case "story":
      return sa_updateStoryElement(idStory, target.idElement, values);
  }
}

const FIELDS = [
  "kind",
  "audioMode",
  "name",
  "initialName",
  "title",
  "description",
  "notes",
  "privateNotes",
  "url",
  "urlText",
  "status",
  "sceneStatus",
  "sceneUrl",
  "sceneUrlText",
  "sceneLabel",
  "scenePrivateNotes",
] as const;

/**
 * The link icon at the upper right of a part of the form, which shows and
 * hides that part's link and link text. Most elements have no link, so the
 * two fields stay folded away until asked for. While they are folded and a
 * link is set, the button is tinted, so a link that exists is not hidden
 * without a sign of it.
 */
function LinkFieldsToggle({
  label,
  open,
  hasLink,
  controls,
  onToggle,
  ml,
}: {
  label: string;
  open: boolean;
  hasLink: boolean;
  controls: string;
  onToggle: () => void;
  /** Pushes the button to the end of a row whose other items do not fill it. */
  ml?: "auto";
}) {
  return (
    <IconButtonWithTooltip
      label={label}
      expanded={open}
      aria-controls={open ? controls : undefined}
      // Only passed when it applies: an undefined variant spread over the
      // button's own would take away the solid look it has while open.
      {...(!open && hasLink ? { variant: "subtle" as const } : {})}
      onClick={onToggle}
      ml={ml}
    >
      <LinkIcon />
    </IconButtonWithTooltip>
  );
}

/**
 * The run page's element form, for a new element from a stack's + and for
 * an edit from a pill's info popover, so the two ask the same things in the
 * same order. How the element stands in this scene comes first, as a status
 * pill like the one in the info popover, with the link's own external link
 * for this scene; then every field the board's form has, the element's own
 * link among them, with its status in the story as a pill beside its kind.
 * Each of the two links, with its text, sits behind a link icon at the upper
 * right of its part, and opens under that row.
 *
 * Both workflows are read as the form opens, so the pill and the dropdown
 * offer exactly what the database will accept.
 */
export function RunElementForm({
  idStory,
  initial,
  target,
  onSaved,
  onCancel,
  submitLabel,
  elementPicture,
  scenePicture,
  elementAudio,
  audioUploading = false,
}: Props) {
  const inScene = target.kind !== "story";
  const heldId = useId();
  const [options, setOptions] = useState<{
    element: StatusOption[];
    scene: StatusOption[];
  } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const {
    register,
    control,
    handleSubmit,
    setError,
    setValue,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<z.input<typeof runElementSchema>, unknown, RunElementValues>({
    resolver: zodResolver(runElementSchema),
    defaultValues: initial,
  });
  const kindShown = useWatch({ control, name: "kind" });
  const [sceneUrlShown, urlShown] = useWatch({ control, name: ["sceneUrl", "url"] });
  const sceneLinkId = useId();
  const elementLinkId = useId();
  const [sceneLinkToggled, setSceneLinkToggled] = useState(false);
  const [elementLinkToggled, setElementLinkToggled] = useState(false);
  // A refused link or link text opens its fields, since an error on a field
  // that is folded away would leave the save failing with nothing to read.
  const sceneLinkOpen = sceneLinkToggled || !!errors.sceneUrl || !!errors.sceneUrlText;
  const elementLinkOpen = elementLinkToggled || !!errors.url || !!errors.urlText;

  useEffect(() => {
    let live = true;
    Promise.all([sa_listStatusOptions("elements"), sa_listStatusOptions("scene_elements")])
      .then(([element, scene]) => {
        if (!live) return;
        setOptions({ element, scene });
        // A new element starts in each workflow's first status unless the
        // form was given one.
        if (!getValues("status") && element[0]) setValue("status", element[0].key);
        if (!getValues("sceneStatus") && scene[0]) setValue("sceneStatus", scene[0].key);
      })
      .catch(() => {
        if (live) setLoadFailed(true);
      });
    return () => {
      live = false;
    };
  }, [getValues, setValue]);

  async function onSubmit(values: RunElementValues) {
    let result: Awaited<ReturnType<typeof save>>;
    try {
      result = await save(idStory, target, values);
    } catch {
      setError("root", { message: "Could not save the element. Please try again." });
      return;
    }
    if (result.ok) {
      // Each target's action answers the shape its onSaved takes, which the
      // union of props says but one call cannot carry.
      (onSaved as (saved: Extract<typeof result, { ok: true }>) => void)(result);
      return;
    }
    applyActionErrors({ setError }, result.errors, FIELDS);
  }

  if (loadFailed) {
    return <Text color="fg.muted">The form could not be loaded. Close it and try again.</Text>;
  }
  if (options === null) return <Text color="fg.muted">Loading…</Text>;

  const submit = handleSubmit(onSubmit);
  return (
    <form
      onSubmit={(event) => {
        if (audioUploading) event.preventDefault();
        else void submit(event);
      }}
      noValidate
    >
      <Stack gap="3">
        <FormError message={errors.root?.message} />
        {/* The scene's part of the element in a box of its own, darker than
            the form round it, so what belongs to this scene alone reads
            apart from the element's own fields below. */}
        {inScene && (
          <Stack gap="3" bg="bg.muted" rounded="md" p="3" data-testid="scene-element-fields">
            {scenePicture}
            <Field.Root invalid={!!errors.sceneStatus}>
              <HStack gap="3">
                <Field.Label m="0">In this scene</Field.Label>
                <Controller
                  control={control}
                  name="sceneStatus"
                  render={({ field }) => (
                    <StatusChoicePill
                      label="In this scene"
                      value={field.value}
                      options={options.scene}
                      onChange={field.onChange}
                    />
                  )}
                />
                <LinkFieldsToggle
                  label="Link in this scene"
                  open={sceneLinkOpen}
                  hasLink={!!sceneUrlShown}
                  controls={sceneLinkId}
                  onToggle={() => setSceneLinkToggled(!sceneLinkOpen)}
                  ml="auto"
                />
              </HStack>
              <Field.ErrorText>{errors.sceneStatus?.message}</Field.ErrorText>
            </Field.Root>
            {sceneLinkOpen && (
              <Stack gap="3" id={sceneLinkId}>
                <Field.Root invalid={!!errors.sceneUrl}>
                  <Field.Label>Link in this scene (optional)</Field.Label>
                  <Input size="sm" autoComplete="off" inputMode="url" {...register("sceneUrl")} />
                  <Field.HelperText>
                    A web address the players can open from the pill, in this scene only.
                  </Field.HelperText>
                  <Field.ErrorText>{errors.sceneUrl?.message}</Field.ErrorText>
                </Field.Root>
                <Field.Root invalid={!!errors.sceneUrlText}>
                  <Field.Label>Link text in this scene (optional)</Field.Label>
                  <Input size="sm" autoComplete="off" {...register("sceneUrlText")} />
                  <Field.ErrorText>{errors.sceneUrlText?.message}</Field.ErrorText>
                </Field.Root>
              </Stack>
            )}
            <Field.Root invalid={!!errors.sceneLabel}>
              <Field.Label>Label in this scene (optional)</Field.Label>
              <Input size="sm" autoComplete="off" {...register("sceneLabel")} />
              <Field.HelperText>
                Words of this copy&apos;s own, which its pill can show in place of the
                element&apos;s fields; a second copy of an element gets a numbered one as it is
                added.
              </Field.HelperText>
              <Field.ErrorText>{errors.sceneLabel?.message}</Field.ErrorText>
            </Field.Root>
            <Field.Root invalid={!!errors.scenePrivateNotes}>
              <Field.Label>Private notes in this scene (optional)</Field.Label>
              <Textarea size="sm" rows={3} {...register("scenePrivateNotes")} />
              <Field.HelperText>
                Yours alone, for this scene only: the players are never shown these.
              </Field.HelperText>
              <Field.ErrorText>{errors.scenePrivateNotes?.message}</Field.ErrorText>
            </Field.Root>
          </Stack>
        )}
        {elementPicture}
        {/* The kind and, beside it, the element's status in the story as a
            pill: one row, since both are a word rather than a line. */}
        <HStack gap="3" align="flex-start">
          <Field.Root invalid={!!errors.kind} flex="1">
            <Field.Label>Kind</Field.Label>
            <ElementKindSelect {...register("kind")} />
            <Field.ErrorText>{errors.kind?.message}</Field.ErrorText>
          </Field.Root>
          <Field.Root invalid={!!errors.status} w="auto">
            <Field.Label>Status</Field.Label>
            <Controller
              control={control}
              name="status"
              render={({ field }) => (
                <StatusChoicePill
                  label="Status"
                  value={field.value}
                  options={options.element}
                  onChange={field.onChange}
                />
              )}
            />
            <Field.ErrorText>{errors.status?.message}</Field.ErrorText>
          </Field.Root>
          <LinkFieldsToggle
            label="Link"
            open={elementLinkOpen}
            hasLink={!!urlShown}
            controls={elementLinkId}
            onToggle={() => setElementLinkToggled(!elementLinkOpen)}
          />
        </HStack>
        {elementLinkOpen && (
          <Stack gap="3" id={elementLinkId}>
            <Field.Root invalid={!!errors.url}>
              <Field.Label>Link (optional)</Field.Label>
              <Input size="sm" autoComplete="off" inputMode="url" {...register("url")} />
              <Field.HelperText>A web address the players can open from the pill.</Field.HelperText>
              <Field.ErrorText>{errors.url?.message}</Field.ErrorText>
            </Field.Root>
            <Field.Root invalid={!!errors.urlText}>
              <Field.Label>Link text (optional)</Field.Label>
              <Input size="sm" autoComplete="off" {...register("urlText")} />
              <Field.ErrorText>{errors.urlText?.message}</Field.ErrorText>
            </Field.Root>
          </Stack>
        )}
        {/* Only an Audio element plays, so only it is asked how. */}
        {kindShown === "AUDIO" && (
          <>
            <Field.Root invalid={!!errors.audioMode}>
              <Field.Label>Plays as</Field.Label>
              <Controller
                control={control}
                name="audioMode"
                render={({ field }) => (
                  <AudioModeChoice
                    value={field.value ?? null}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                  />
                )}
              />
              <Field.ErrorText>{errors.audioMode?.message}</Field.ErrorText>
            </Field.Root>
            {elementAudio}
          </>
        )}
        <Field.Root required invalid={!!errors.name}>
          <Field.Label>Name</Field.Label>
          <Input size="sm" autoComplete="off" {...register("name")} />
          <Field.ErrorText>{errors.name?.message}</Field.ErrorText>
        </Field.Root>
        <Field.Root invalid={!!errors.initialName}>
          <Field.Label>Initial name (optional)</Field.Label>
          <Input size="sm" autoComplete="off" {...register("initialName")} />
          <Field.HelperText>What the players know it as at first.</Field.HelperText>
          <Field.ErrorText>{errors.initialName?.message}</Field.ErrorText>
        </Field.Root>
        <Field.Root invalid={!!errors.title}>
          <Field.Label>Title (optional)</Field.Label>
          <Input size="sm" autoComplete="off" {...register("title")} />
          <Field.ErrorText>{errors.title?.message}</Field.ErrorText>
        </Field.Root>
        <Field.Root invalid={!!errors.description}>
          <Field.Label>Description (optional)</Field.Label>
          <Textarea size="sm" rows={3} {...register("description")} />
          <Field.ErrorText>{errors.description?.message}</Field.ErrorText>
        </Field.Root>
        <Field.Root invalid={!!errors.notes}>
          <Field.Label>Notes (optional)</Field.Label>
          <Textarea size="sm" rows={3} {...register("notes")} />
          <Field.ErrorText>{errors.notes?.message}</Field.ErrorText>
        </Field.Root>
        <Field.Root invalid={!!errors.privateNotes}>
          <Field.Label>Private notes (optional)</Field.Label>
          <Textarea size="sm" rows={3} {...register("privateNotes")} />
          <Field.HelperText>Yours alone: the players are never shown these.</Field.HelperText>
          <Field.ErrorText>{errors.privateNotes?.message}</Field.ErrorText>
        </Field.Root>
        {/* Cancel at the start and the action at the end, as a dialog's
            footer lays them out. */}
        <HStack justify="space-between" w="full" pt="1">
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          {/* aria-disabled rather than disabled while the audio file goes
              up, so it stays in reach and says why (docs/standards.md, UI);
              the form's submit refuses meanwhile. */}
          <Button
            type="submit"
            size="sm"
            loading={isSubmitting}
            aria-disabled={audioUploading || undefined}
            aria-describedby={audioUploading ? heldId : undefined}
          >
            {submitLabel}
          </Button>
          {audioUploading && (
            <Text id={heldId} srOnly>
              Wait for the audio file to finish uploading.
            </Text>
          )}
        </HStack>
      </Stack>
    </form>
  );
}
