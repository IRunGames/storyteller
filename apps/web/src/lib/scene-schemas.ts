import { z } from "zod";
import { longTextSchema, selectIntSchema, titleSchema } from "@/lib/schemas";

// One schema for creating and editing a scene: both forms post the same
// fields. The status is not among them; a new scene takes the workflow's
// default, and it moves by its pill from then on.
export const sceneSchema = z.object({
  title: titleSchema("scene"),
  description: longTextSchema("description"),
  // The sitting <select> posts "" for "not played yet", which the column holds as null.
  idStorySession: selectIntSchema,
});

export type SceneValues = z.infer<typeof sceneSchema>;

// The storyteller's table makes a scene for the session it is running, so
// its New scene form asks for the title and description only; the action
// puts the scene in that session.
export const runSceneSchema = sceneSchema.pick({ title: true, description: true });

export type RunSceneValues = z.infer<typeof runSceneSchema>;

// The scene builder's New scene form asks one thing more: whether the scene
// is an introduction, the scene a session opens on (story_scenes.kind INTRO).
export const liveNewSceneSchema = runSceneSchema.extend({ intro: z.boolean().optional() });

export type LiveNewSceneValues = z.infer<typeof liveNewSceneSchema>;

// The panel behind the scene's title at either table: the description, as
// the scene forms bound it, and the notes beside it. Both may be empty.
export const sceneTextSchema = z.object({
  description: sceneSchema.shape.description,
  notes: longTextSchema("notes"),
});

export type SceneTextValues = z.infer<typeof sceneTextSchema>;

// The same panel on a scene's live-edit page, which renames the scene too,
// so its title is bound as the scene forms bind it.
export const liveSceneTextSchema = sceneTextSchema.extend({ title: sceneSchema.shape.title });

export type LiveSceneTextValues = z.infer<typeof liveSceneTextSchema>;

// The same panel where renaming is allowed but not required: the storyboard's
// card hands the title over with the text for a scene in any status, while
// the tables' panels hand text alone, so the title is optional here and
// bound as the scene forms bind it when it comes.
export const sceneTextWithTitleSchema = sceneTextSchema.extend({
  title: sceneSchema.shape.title.optional(),
});
