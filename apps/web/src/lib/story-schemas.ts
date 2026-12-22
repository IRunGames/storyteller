import { z } from "zod";
import { joinCodeSchema } from "@/lib/join-schemas";
import { selectIntSchema, titleSchema } from "@/lib/schemas";

// One schema for creating and editing: both forms post the same fields.
const storyFields = z.object({
  title: titleSchema("story"),
  // The system <select> posts "" for "no system", which the column holds as null.
  idSystem: selectIntSchema,
  summary: z.string().trim().max(4000, "Keep the summary under 4000 characters."),
  isLookingForPlayers: z.boolean(),
  isActive: z.boolean(),
  isArchived: z.boolean(),
  /** Anyone signed in may read its sessions; else only the storyteller and players. */
  isPublic: z.boolean(),
  /**
   * Edit story's join code, sent only when the storyteller changed it, so a
   * save leaves alone a code the table made while the form was open. Absent
   * on New story, and from any caller that does not send it: the story's
   * code is then not touched. Null clears it.
   */
  joinCode: joinCodeSchema.optional(),
});

/**
 * An archived story is neither active nor looking for players. The form
 * unticks both when Archive is pressed, and this repeats that on the server,
 * so a request that skipped the form cannot archive a story and leave it
 * open at the same time. A transform rather than a refine: the combination
 * is not an error to report, it is one the archive flag simply overrides.
 */
export const storySchema = storyFields.transform((values) =>
  values.isArchived ? { ...values, isActive: false, isLookingForPlayers: false } : values,
);

export type StoryValues = z.infer<typeof storySchema>;

/**
 * What Edit story starts from (sa_getStoryForEdit): the saved values, with
 * the join code as the field holds it, "" for none.
 */
export type StoryEditValues = Omit<StoryValues, "joinCode"> & { joinCode: string };
