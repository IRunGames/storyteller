"use client";

import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Button,
  Checkbox,
  CloseButton,
  Dialog,
  Field,
  HStack,
  Input,
  Portal,
  Stack,
  Textarea,
} from "@chakra-ui/react";
import type { RunPlaySpace } from "@/lib/run";
import { liveNewSceneSchema, type LiveNewSceneValues } from "@/lib/scene-schemas";
import { applyActionErrors } from "@/lib/forms";
import { sa_createRunScene, type CreateRunSceneResult } from "@/components/run/actions";
import { sa_createLiveScene } from "@/components/live/actions";
import { toaster } from "@/components/ui/toaster";
import { FormError } from "@/components/forms/form-error";

type Props = {
  idStory: number;
  open: boolean;
  onClose: () => void;
  /** The new scene's play space, once the table is on it. */
  onCreated: (space: RunPlaySpace) => void;
  /**
   * The live-edit page's dialog: the scene is made to be prepared rather
   * than played, pending and in no sitting, with the session left where it
   * was (sa_createLiveScene). Left out, the run table's sa_createRunScene
   * puts the table on the new scene.
   */
  forEditing?: boolean;
};

/**
 * The scene selector's Create new scene: a title and a description, and the
 * table goes straight to the new scene, ACTIVE, in the session being played
 * (sa_createRunScene), or pending and in no sitting when none is being
 * played. The board's New scene form also asks which sitting the scene
 * belongs to; here that is the one at the table, so it does not. The
 * live-edit page's selector opens the same dialog with `forEditing`, and
 * there it also asks whether the scene is an introduction (the run table
 * has Intro mode for that).
 */
export function RunNewSceneDialog({ idStory, open, onClose, onCreated, forEditing }: Props) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(details) => {
        if (!details.open) onClose();
      }}
      size="md"
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header>
              <Dialog.Title>New scene</Dialog.Title>
            </Dialog.Header>
            {/* Only drawn while open, so each opening starts a blank form. */}
            {open && (
              <NewSceneForm
                idStory={idStory}
                onClose={onClose}
                onCreated={onCreated}
                forEditing={forEditing}
              />
            )}
            <Dialog.CloseTrigger asChild>
              <CloseButton size="sm" />
            </Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}

function NewSceneForm({ idStory, onClose, onCreated, forEditing = false }: Omit<Props, "open">) {
  const create = forEditing ? sa_createLiveScene : sa_createRunScene;
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LiveNewSceneValues>({
    // The run table's action reads the title and description alone; the
    // tick is only drawn, and only sent on, for the live-edit page.
    resolver: zodResolver(liveNewSceneSchema),
    defaultValues: { title: "", description: "", intro: false },
  });

  async function onSubmit(values: LiveNewSceneValues) {
    let result: CreateRunSceneResult;
    try {
      // The run table's scene has no tick to send.
      const { intro, ...scene } = values;
      result = await create(idStory, forEditing ? { ...scene, intro } : scene);
    } catch {
      setError("root", { message: "Could not create the scene. Please try again." });
      return;
    }
    if (result.ok) {
      onCreated(result.space);
      onClose();
      toaster.create({ title: "Scene created", type: "success" });
      return;
    }
    applyActionErrors({ setError }, result.errors, Object.keys(liveNewSceneSchema.shape));
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate>
      <Dialog.Body>
        <Stack gap="4">
          <FormError message={errors.root?.message} />
          <Field.Root required invalid={!!errors.title}>
            <Field.Label>Title</Field.Label>
            <Input autoComplete="off" {...register("title")} />
            <Field.ErrorText>{errors.title?.message}</Field.ErrorText>
          </Field.Root>
          <Field.Root invalid={!!errors.description}>
            <Field.Label>Description (optional)</Field.Label>
            <Textarea rows={5} {...register("description")} />
            <Field.ErrorText>{errors.description?.message}</Field.ErrorText>
          </Field.Root>
          {forEditing && (
            <Field.Root>
              <Controller
                control={control}
                name="intro"
                render={({ field }) => (
                  <Checkbox.Root
                    checked={field.value === true}
                    onCheckedChange={(details) => field.onChange(details.checked === true)}
                  >
                    <Checkbox.HiddenInput onBlur={field.onBlur} />
                    <Checkbox.Control />
                    <Checkbox.Label>Intro scene</Checkbox.Label>
                  </Checkbox.Root>
                )}
              />
              <Field.HelperText>
                The scene a session opens on: it shows a recap of the previous session above its
                stacks.
              </Field.HelperText>
            </Field.Root>
          )}
        </Stack>
      </Dialog.Body>
      <Dialog.Footer>
        {/* Cancel at the start and the action at the end, as a dialog's
            footer lays them out. */}
        <HStack justify="space-between" w="full">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={isSubmitting}>
            Create scene
          </Button>
        </HStack>
      </Dialog.Footer>
    </form>
  );
}
