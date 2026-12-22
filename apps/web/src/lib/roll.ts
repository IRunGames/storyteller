import { z } from "zod";

// A roll as the table chat keeps and shows it, made on the server by
// rollDice (lib/dice.ts). Kept apart from the roller so the browser, which
// checks a roll off the chat topic against this, never loads the dice
// library.

/** As long as a roll's notation may be. */
export const MAX_ROLL_NOTATION = 100;

/**
 * A dice group as written: "2d6", "d%", "4dF". Shared with the server's
 * roller, which counts the groups before the dice library sees them, and
 * with the template editor, which asks only whether there is one.
 */
export const ROLL_GROUP = /(\d*)d(\d+|%|F)/gi;

/** The most dice one roll may throw, all its groups together; the roller refuses more. */
export const MAX_DICE = 100;

/** The most sides a die may have; the roller refuses more. */
export const MAX_SIDES = 1000;

/** What a roll beyond MAX_DICE or MAX_SIDES is told, at the table and in an editor alike. */
export const DICE_LIMITS = `Keep a roll to ${MAX_DICE} dice of up to ${MAX_SIDES} sides each.`;

/** The most a dice stat's dice may be multiplied by ("2d4x10"). */
export const MAX_MULTIPLIER = 1000;

/**
 * One dice group as written, with what it is multiplied by and its modifier:
 * "2d6", "d8", "2d6 + 2", "2d4x10", "1d4 x 10 + 20". The multiplier is
 * written with an x, a × or a *.
 */
function readDiceGroup(text: string) {
  const match = /^(\d*)d(\d+)(?:\s*[x×*]\s*(\d+))?(?:\s*([+-])\s*(\d+))?$/i.exec(text.trim());
  if (!match) return null;
  return {
    count: match[1] === "" ? 1 : Number(match[1]),
    sides: Number(match[2]),
    multiplier: match[3] === undefined ? 1 : Number(match[3]),
    sign: match[4],
    modifier: match[5] === undefined ? 0 : Number(match[5]),
  };
}

/**
 * A notation as the dice library reads it: an x or a × between two operands
 * ("2d4x10", "2d6 × 3") becomes the library's *. The table writes a
 * multiplied roll with an x, as the rule books do; the library knows only *.
 */
export function libraryNotation(notation: string): string {
  return notation.replace(/(?<=[\d%F)])\s*[x×]\s*(?=[\d(])/gi, "*");
}

/**
 * The dice a dice stat holds, as "xdy" for x dice of y sides, with "xp" when
 * the dice are multiplied by p and "+z" or "-z" added on when there is one:
 * "2d6", "1d8", "2d6+2", "2d4x10", "1d4x10+20". The count may be left off
 * ("d8") and reads as 1; a multiplier of 1 and a modifier of 0 are dropped,
 * and the multiplier, typed with an x, a × or a *, is kept as x. Written back
 * tidily, lower-case and without spaces, so the table can roll it as it
 * stands; null for anything else, and for more dice or sides than the roller
 * rolls (MAX_DICE, MAX_SIDES), so nothing is kept that the table would refuse;
 * a multiplier is held between 1 and MAX_MULTIPLIER.
 */
export function normalizeDice(text: string): string | null {
  const group = readDiceGroup(text);
  if (!group) return null;
  const { count, sides, multiplier, sign, modifier } = group;
  if (count < 1 || sides < 1 || count > MAX_DICE || sides > MAX_SIDES) return null;
  if (multiplier < 1 || multiplier > MAX_MULTIPLIER) return null;
  const times = multiplier === 1 ? "" : `x${multiplier}`;
  return `${count}d${sides}${times}${modifier === 0 ? "" : `${sign}${modifier}`}`;
}

/**
 * Whether dice written the way normalizeDice reads them are more than the
 * roller rolls: what lets an editor answer with DICE_LIMITS rather than with
 * how to write dice.
 */
export function exceedsDiceLimits(text: string): boolean {
  const group = readDiceGroup(text);
  return group !== null && (group.count > MAX_DICE || group.sides > MAX_SIDES);
}

/**
 * Whether a text could be a roll: short enough and holding at least one
 * dice group. The roller on the server has the last word; this is what the
 * browser can say without the dice library.
 */
export function isRollNotation(text: string): boolean {
  return text.length <= MAX_ROLL_NOTATION && [...text.matchAll(ROLL_GROUP)].length > 0;
}

export const rollSchema = z.object({
  /** As typed: "2d4+2". */
  notation: z.string(),
  /** The text typed after the dice: "for initiative", or null. */
  label: z.string().nullable(),
  total: z.number(),
  /** Every die as it landed, and whether it counted (a kept or dropped die). */
  dice: z.array(z.object({ value: z.number(), dropped: z.boolean() })),
  /** The roll written out: "2d4+2: [3, 1]+2 = 6". */
  detail: z.string(),
});
export type Roll = z.infer<typeof rollSchema>;

/** The line a roll says in the chat: the total then its text, "6 for initiative", or "6". */
export function rollText(roll: Pick<Roll, "total" | "label">): string {
  return roll.label ? `${roll.total} ${roll.label}` : String(roll.total);
}
