import { z } from "zod";

/** The name a guest is known by at the table, from the join form. */
export const nicknameSchema = z
  .string()
  .trim()
  .min(1, "Pick a name to be known by.")
  .max(40, "Keep it to 40 characters.");

/** The join form's one field; sa_joinByLink checks the nickname again. */
export const joinSchema = z.object({ nickname: nicknameSchema });
export type JoinValues = z.infer<typeof joinSchema>;

/**
 * The join code a storyteller sets on Edit story, the end of the story's
 * /join/<code> link. Empty means no code: the story then has none until the
 * table's join link makes one (sa_getOrCreateJoinLink). The characters are
 * base64url's, so a code reads the same in a URL as typed; at least six,
 * since anyone who guesses a code may take a seat, and at most 64, the
 * longest the join page looks up.
 */
export const joinCodeSchema = z
  .string()
  .trim()
  .regex(/^(?:[A-Za-z0-9_-]{6,64})?$/, "Use 6 to 64 letters, digits, hyphens or underscores.")
  .transform((code) => code || null);
