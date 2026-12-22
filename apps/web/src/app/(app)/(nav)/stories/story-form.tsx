"use client";

import NextLink from "next/link";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Field,
  Heading,
  HStack,
  Input,
  NativeSelect,
  Stack,
  Text,
  Textarea,
} from "@chakra-ui/react";
import { Archive, ArchiveRestore } from "lucide-react";
import type { z } from "zod";
import { storySchema, type StoryEditValues, type StoryValues } from "@/lib/story-schemas";
import { applyActionErrors } from "@/lib/forms";
import { StoryTitleMenu } from "@/components/stories/story-title-menu";

// The fields the form registers, which an action's refusal may name; the
// schema is a transform, so its shape is not there to read them from.
const STORY_FIELDS = [
  "title",
  "idSystem",
  "summary",
  "isLookingForPlayers",
  "isActive",
  "isArchived",
  "isPublic",
  "joinCode",
] as const;
import { sa_createStory, sa_updateStory } from "@/components/stories/actions";
import { FormError } from "@/components/forms/form-error";
import { JoinCodeField } from "./join-code-field";

// What the form fields hold before the schema runs: the System <select> keeps
// its raw string, and storySchema's preprocess turns it into a number or
// null on the way to onSubmit.
type StoryInput = z.input<typeof storySchema>;

type Props = {
  systems: { idSystem: number; label: string }[];
  /**
   * The story being edited, with its current values and whether it has its
   * own stat block, which a change of system deletes. Absent for the New
   * story page: the same fields then start empty and create a story instead,
   * and there is no join code to show.
   */
  story?: {
    idStory: number;
    values: StoryEditValues;
    hasOwnStatBlock: boolean;
  };
  /**
   * Where to go once a new story is made, when the page that linked here
   * said (stories/new/page.tsx); else the story's own page. Only read when
   * creating.
   */
  afterCreate?: string;
};

// One form for New story and Edit story. The fields, the client check and
// the way server errors land are the same either way; only the heading, the
// button and the action differ. It imports both actions itself rather than
// taking one as a prop, so the page that mounts it has nothing to relay.
export function StoryForm({ systems, story, afterCreate }: Props) {
  const {
    control,
    register,
    handleSubmit,
    setError,
    setValue,
    formState: { errors, isSubmitting, isSubmitSuccessful },
  } = useForm<StoryInput, unknown, StoryValues>({
    resolver: zodResolver(storySchema),
    defaultValues: story?.values ?? {
      title: "",
      idSystem: null,
      summary: "",
      isLookingForPlayers: false,
      isActive: true,
      isArchived: false,
      isPublic: false,
    },
  });

  // Archiving is a button rather than a third checkbox because it is not
  // one more flag among equals: an archived story is neither active nor
  // looking for players, so pressing it unticks both, and the two boxes stay
  // disabled while it is on so what will be saved is what is shown.
  // storySchema repeats the override on the server. shouldDirty so a press
  // counts as a change like typing would. useWatch rather than watch(): the
  // React Compiler cannot memoise around watch() and skips the component.
  const isArchived = useWatch({ control, name: "isArchived" });
  function toggleArchived() {
    const next = !isArchived;
    setValue("isArchived", next, { shouldDirty: true });
    if (next) {
      setValue("isActive", false, { shouldDirty: true });
      setValue("isLookingForPlayers", false, { shouldDirty: true });
    }
  }

  // A story's own stat block is a copy of its system's and stands in for
  // that system's alone, so saving it with another system deletes it. The
  // form says so the moment another system is chosen, the Save button
  // becomes Save and delete stat block, and only then is the action told it
  // may drop it; it refuses a change of system otherwise. The select holds
  // a string and the saved system a number, so both are compared as text.
  const idSystem = useWatch({ control, name: "idSystem" });
  const systemChanged = !!story && String(idSystem ?? "") !== String(story.values.idSystem ?? "");
  const dropsStatBlock = !!story?.hasOwnStatBlock && systemChanged;
  // A change of system costs the story nothing else: its decks are its own
  // copies, and they stay as they are.
  const savedSystem = systems.find((system) => system.idSystem === story?.values.idSystem);

  async function onSubmit(values: StoryValues) {
    // The join code goes only when it differs from the saved one, so a save
    // leaves alone a code the table made while this form was open
    // (storySchema's joinCode). Both sides are compared as the schema
    // leaves them: trimmed, and null for none.
    const { joinCode, ...withoutCode } = values;
    const codeChanged = !!story && joinCode !== (story.values.joinCode.trim() || null);
    const result = story
      ? await sa_updateStory(story.idStory, codeChanged ? values : withoutCode, {
          dropStatBlock: dropsStatBlock,
        })
      : await sa_createStory(values, afterCreate);

    // On success the action redirects and this never runs. Anything that
    // comes back is a field error the client check did not catch.
    applyActionErrors(
      { setError },
      result.errors,
      STORY_FIELDS,
      story
        ? "Could not save the story. Please try again."
        : "Could not create the story. Please try again.",
    );
  }

  // Controller rather than register() for every checkbox: Chakra's hidden
  // input carries a value="on" attribute, and react-hook-form reads that
  // attribute instead of the checked flag, so register() would hand the
  // schema the string "on" and z.boolean() would reject it. Active is drawn
  // in two places by mode (below), so it is made once here.
  const activeCheckbox = (
    <Controller
      control={control}
      name="isActive"
      render={({ field }) => (
        <Checkbox.Root
          name={field.name}
          checked={field.value}
          disabled={isArchived}
          onCheckedChange={(details) => field.onChange(details.checked === true)}
        >
          <Checkbox.HiddenInput onBlur={field.onBlur} ref={field.ref} />
          <Checkbox.Control />
          <Checkbox.Label>Active</Checkbox.Label>
        </Checkbox.Root>
      )}
    />
  );

  return (
    <Stack gap="6">
      <HStack justify="space-between" align="flex-start" gap="4">
        <Stack gap="1" minW="0">
          {/* On Edit story, as on the Library and the Storyboard: the
              story's title as the page's heading, its caret opening the
              story's other pages (StoryTitleMenu, which marks Edit as the
              one this is), and a pill after it naming the page. The title
              is the saved one, which the form's Title field changes only
              once it is saved. */}
          {story ? (
            <HStack gap="2" align="center" wrap="wrap" minW="0">
              <StoryTitleMenu
                idStory={story.idStory}
                title={story.values.title}
                isStoryteller
                size="2xl"
              />
              <Badge variant="solid" colorPalette="blue" flexShrink="0">
                Edit story
              </Badge>
            </HStack>
          ) : (
            <Heading size="2xl">New story</Heading>
          )}
          {!story && <Text color="fg.muted">Give it a name and a system; the rest can wait.</Text>}
        </Stack>
        {/* On Edit story, whether the story is still played sits on the
            heading's line with Archive, the two things about the story as a
            whole rather than its text; a new story is active to begin with
            and has nothing to archive, so the New story page keeps Active
            among the fields and goes without Archive. aria-pressed says
            which way the toggle currently points; the label says what
            pressing it does. */}
        {story && (
          <HStack gap="4" flexShrink="0">
            {activeCheckbox}
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-pressed={isArchived}
              onClick={toggleArchived}
            >
              {isArchived ? <ArchiveRestore size={16} /> : <Archive size={16} />}
              {isArchived ? "Unarchive" : "Archive"}
            </Button>
          </HStack>
        )}
      </HStack>

      <FormError message={errors.root?.message} />

      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <Stack gap="4">
          <Field.Root required invalid={!!errors.title}>
            <Field.Label>Title</Field.Label>
            <Input autoComplete="off" {...register("title")} />
            <Field.ErrorText>{errors.title?.message}</Field.ErrorText>
          </Field.Root>

          <Field.Root invalid={!!errors.idSystem}>
            <Field.Label>System</Field.Label>
            <NativeSelect.Root>
              <NativeSelect.Field {...register("idSystem")}>
                <option value="">No system</option>
                {systems.map((system) => (
                  <option key={system.idSystem} value={system.idSystem}>
                    {system.label}
                  </option>
                ))}
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
            <Field.ErrorText>{errors.idSystem?.message}</Field.ErrorText>
          </Field.Root>

          {dropsStatBlock && (
            <Alert.Root role="alert" status="warning">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Title>This deletes the story&apos;s own stat block.</Alert.Title>
                <Alert.Description>
                  It was copied from {savedSystem?.label ?? "its system"} and stands in for that
                  system&apos;s alone, so saving with another system deletes it and every change
                  made to it. This cannot be undone. Choose {savedSystem?.label ?? "that system"}{" "}
                  again to keep it.
                </Alert.Description>
              </Alert.Content>
            </Alert.Root>
          )}

          <Field.Root invalid={!!errors.summary}>
            <Field.Label>Summary</Field.Label>
            <Textarea rows={5} {...register("summary")} />
            <Field.ErrorText>{errors.summary?.message}</Field.ErrorText>
          </Field.Root>

          <Controller
            control={control}
            name="isLookingForPlayers"
            render={({ field }) => (
              <Checkbox.Root
                name={field.name}
                checked={field.value}
                disabled={isArchived}
                onCheckedChange={(details) => field.onChange(details.checked === true)}
              >
                <Checkbox.HiddenInput onBlur={field.onBlur} ref={field.ref} />
                <Checkbox.Control />
                <Checkbox.Label>Looking for players</Checkbox.Label>
              </Checkbox.Root>
            )}
          />

          {!story && activeCheckbox}

          {/* Not tied to Archive like the two above: whether an archived
              story's record may be read is a separate question from
              whether it is still played. */}
          <Controller
            control={control}
            name="isPublic"
            render={({ field }) => (
              <Field.Root>
                <Checkbox.Root
                  name={field.name}
                  checked={field.value}
                  onCheckedChange={(details) => field.onChange(details.checked === true)}
                >
                  <Checkbox.HiddenInput onBlur={field.onBlur} ref={field.ref} />
                  <Checkbox.Control />
                  <Checkbox.Label>Public</Checkbox.Label>
                </Checkbox.Root>
                <Field.HelperText>
                  Anyone signed in can read its sessions and played scenes. Otherwise only you and
                  its players can.
                </Field.HelperText>
              </Field.Root>
            )}
          />

          {story && <JoinCodeField control={control} savedCode={story.values.joinCode} />}

          {/* At the lower right, as a dialog's footer lays them out: Cancel,
              then the action. Cancel is a link back to the story's page with
              nothing saved, so the back button and a new tab behave. */}
          <HStack justify="flex-end" gap="2">
            {story && (
              <Button asChild variant="ghost">
                <NextLink href={`/stories/${story.idStory}`}>Cancel</NextLink>
              </Button>
            )}
            <Button
              type="submit"
              loading={isSubmitting || isSubmitSuccessful}
              colorPalette={dropsStatBlock ? "red" : undefined}
            >
              {!story
                ? "Create story"
                : dropsStatBlock
                  ? "Save and delete stat block"
                  : "Save changes"}
            </Button>
          </HStack>
        </Stack>
      </form>
    </Stack>
  );
}
