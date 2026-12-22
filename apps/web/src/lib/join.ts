import { USER_TYPES } from "@/lib/user-types";

/**
 * How many people may take a seat at one story through its join link, by
 * the storyteller's s_user_types id. Only seats from the link count
 * (story_players.is_from_link): players the storyteller invited, or who
 * joined a story looking for players, are not capped by this.
 */
export const JOIN_CAP_UNPAID = 3;
export const JOIN_CAP_PAID = 10;

// isUserTypeShown's order: a smaller id may do more, so a paid storyteller
// and anything above it (an administrator) gets the larger table.
export function joinCap(idUserType: number): number {
  return idUserType <= USER_TYPES.paidStoryteller ? JOIN_CAP_PAID : JOIN_CAP_UNPAID;
}

export const TABLE_FULL = "This table is full.";

/**
 * A fresh join code: nine random bytes as base64url, which is 12 characters
 * and too many to guess. The Web Crypto API rather than node:crypto, so the
 * Edit story form's recycle button makes one in the browser the same way
 * sa_getOrCreateJoinLink makes one on the server. Nine bytes is a multiple
 * of three, so base64 has no padding to strip.
 */
export function newJoinCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_");
}
