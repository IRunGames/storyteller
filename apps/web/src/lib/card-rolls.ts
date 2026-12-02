import { z } from "zod";
import type { FormErrors } from "./forms";
import { NOTHING_TO_ROLL } from "./messages";
import { DICE_LIMITS, exceedsDiceLimits, normalizeDice } from "./roll";
import { idSchema } from "./schemas";
import { identifierSchema } from "./stat-block-schemas";
import {
  canRoll,
  evaluateStatBlock,
  findGroup,
  statLabel,
  tidyStatBlock,
  type EvaluatedStat,
  type StatBlock,
  type StatBlockDefinition,
  type StatDefinition,
} from "./stat-blocks";

// What a card's rolls and a deck's needed stat blocks are, and the checks on
// them (GLOSSARY.md: "Stat block"). Pure and browser-safe, for the deck and
// card forms, the actions that save them and the table alike.

export const MAX_CARD_ROLLS = 10;
export const MAX_STAT_BLOCK_NEEDS = 10;

const MAX_ROLL_LABEL = 60;
const DICE_MESSAGE = "Write dice like 2d6 or 1d8+1, or leave them blank.";

/** One roll of a card. `dice` is normalized or ""; `stat` is "group.stat" or "". */
export type CardRoll = { label: string; dice: string; stat: string };

export const cardRollSchema = z
  .object({
    label: z
      .string()
      .trim()
      .min(1, "Name the roll.")
      .max(
        MAX_ROLL_LABEL,
        `Keep the label under ${MAX_ROLL_LABEL} characters.`,
      ),
    dice: z
      .string()
      .trim()
      .transform((text, context) => {
        if (text === "") return "";
        const dice = normalizeDice(text);
        if (dice === null) {
          const message = exceedsDiceLimits(text) ? DICE_LIMITS : DICE_MESSAGE;
          context.addIssue({ code: "custom", message });
          return z.NEVER;
        }
        return dice;
      }),
    stat: z.union([
      z.literal(""),
      z.string().regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/),
    ]),
  })
  .superRefine((roll, context) => {
    if (roll.dice === "" && roll.stat === "") {
      context.addIssue({
        code: "custom",
        path: ["dice"],
        message: "Give the roll dice, a stat, or both.",
      });
    }
  });

export const cardRollsSchema = z
  .array(cardRollSchema)
  .max(MAX_CARD_ROLLS, `Keep a card to ${MAX_CARD_ROLLS} rolls.`);

/** A card's stored rolls as far as they read; what cannot be read is dropped. */
export function readCardRolls(raw: unknown): CardRoll[] {
  if (!Array.isArray(raw)) return [];
  const rolls: CardRoll[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) continue;
    const { label, dice, stat } = entry as Record<string, unknown>;
    const parsed = cardRollSchema.safeParse({
      label,
      dice: dice ?? "",
      stat: stat ?? "",
    });
    if (parsed.success) rolls.push(parsed.data);
  }
  return rolls.slice(0, MAX_CARD_ROLLS);
}

/** What a roll rolls, in words: its dice and its stat, joined by " + ". */
export function rollFormula(roll: Pick<CardRoll, "dice" | "stat">): string {
  return [roll.dice, roll.stat].filter((part) => part !== "").join(" + ");
}

/** A stat block a deck needs: the system whose template to read, and the stat block's name. */
export type StatBlockNeed = { idSystem: number; group: string };
/** A need with its label for display. */
export type ShownNeed = StatBlockNeed & { label: string };

export const statBlockNeedSchema = z.object({
  idSystem: idSchema,
  group: identifierSchema,
});

export const statBlockNeedsSchema = z
  .array(statBlockNeedSchema)
  .max(
    MAX_STAT_BLOCK_NEEDS,
    `Keep a deck to ${MAX_STAT_BLOCK_NEEDS} stat blocks.`,
  )
  .superRefine((needs, context) => {
    const seen = new Set<string>();
    needs.forEach((need, index) => {
      if (seen.has(need.group)) {
        context.addIssue({
          code: "custom",
          path: [index, "group"],
          message: `This deck already needs a stat block named ${need.group}.`,
        });
      }
      seen.add(need.group);
    });
  });

/** A deck's stored needs as far as they read; what cannot be read is dropped. */
export function readStatBlockNeeds(raw: unknown): StatBlockNeed[] {
  if (!Array.isArray(raw)) return [];
  const needs: StatBlockNeed[] = [];
  for (const entry of raw) {
    const parsed = statBlockNeedSchema.safeParse(entry);
    if (parsed.success) needs.push(parsed.data);
  }
  return needs.slice(0, MAX_STAT_BLOCK_NEEDS);
}

/** A need as the forms name it: "Dungeons & Dragons (Basic) · stats". */
export function needLabel(systemLabel: string | null, group: string): string {
  return `${systemLabel ?? "A deleted system"} · ${group}`;
}

/** A stat a roll may pick, with what it adds. `die` is a number stat's own roll, "" for none. */
export type RollStatChoice = {
  ref: string;
  statLabel: string;
  yields: "dice" | "number";
  die: string;
};

/** What a stat adds to a roll, or null when it adds nothing. */
function yieldsOf(stat: StatDefinition): "dice" | "number" | null {
  switch (stat.type) {
    case "dice":
      return "dice";
    case "pool":
    case "stack":
    case "computed":
      return "number";
    case "display":
      return canRoll(stat) ? "number" : null;
    case "rack":
      if (
        stat.rack.some(
          (entry) => typeof entry === "string" && normalizeDice(entry) !== null,
        )
      ) {
        return "dice";
      }
      return stat.rack.some((entry) => typeof entry === "number")
        ? "number"
        : null;
  }
}

/**
 * The stats of a template's stat block a roll may pick, in template order;
 * null when the template has no such stat block.
 */
export function groupRollStats(
  definition: StatBlockDefinition,
  group: string,
): RollStatChoice[] | null {
  const found = findGroup(definition, group);
  if (!found) return null;
  const choices: RollStatChoice[] = [];
  for (const stat of found.stats) {
    const yields = yieldsOf(stat);
    if (yields === null) continue;
    choices.push({
      ref: `${found.name}.${stat.name}`,
      statLabel: statLabel(stat),
      yields,
      die: yields === "number" && canRoll(stat) ? stat.roll : "",
    });
  }
  return choices;
}

/** A need with the stats its stat block offers (null when the template lacks it). */
export type NeedStats = ShownNeed & { stats: RollStatChoice[] | null };

/**
 * What stops a card's rolls being saved against the deck's needs, keyed as
 * the form names its fields. A stat its need no longer offers is no problem:
 * the template may have changed.
 */
export function rollProblems(
  rolls: CardRoll[],
  needs: Pick<NeedStats, "group" | "stats">[],
): FormErrors {
  const errors: FormErrors = {};
  rolls.forEach((roll, index) => {
    if (roll.stat === "") return;
    const [group] = roll.stat.split(".");
    const need = needs.find((candidate) => candidate.group === group);
    if (!need) {
      errors[`rolls.${index}.stat`] =
        "Pick a stat of a stat block this deck needs, or none.";
      return;
    }
    const choice = need.stats?.find((candidate) => candidate.ref === roll.stat);
    if (
      roll.dice === "" &&
      choice &&
      choice.yields === "number" &&
      choice.die === ""
    ) {
      errors[`rolls.${index}.dice`] =
        `${choice.statLabel} has no die of its own, so give the roll dice.`;
    }
  });
  return errors;
}

/**
 * What a roll's stat gives at the table: nothing to add (no stat), a number
 * with the die the stat rolls on its own ("" for none), dice, or a stat the
 * holder cannot give.
 */
export type RollStat =
  | { kind: "none" }
  | { kind: "number"; label: string; value: number; die: string }
  | { kind: "dice"; label: string; dice: string }
  | { kind: "missing"; label: string };

/** How a stat adds to a roll, from the stat as the holder's block shows it; null for nothing. */
function givenBy(
  stat: EvaluatedStat,
):
  | { kind: "number"; value: number; die: string }
  | { kind: "dice"; dice: string }
  | null {
  const { value } = stat;
  const hasDie = stat.type === "dice" || stat.type === "rack";
  if (hasDie && typeof value === "string") {
    const dice = normalizeDice(value);
    return dice === null ? null : { kind: "dice", dice };
  }
  if (stat.type === "dice" || (stat.type === "display" && !canRoll(stat))) {
    return null;
  }
  // A stat with nothing stored adds 0; Computed and Rack have no such default.
  const unset = stat.type !== "computed" && stat.type !== "rack";
  if (typeof value === "number") {
    return { kind: "number", value, die: canRoll(stat) ? stat.roll : "" };
  }
  if (value === null && unset) {
    return { kind: "number", value: 0, die: canRoll(stat) ? stat.roll : "" };
  }
  return null;
}

/**
 * Reads a roll's stat from the holder's stored block of that stat block's
 * name, through the deck's needs only. A repeating stat block gives its
 * first row. `definition` is the template the table reads.
 */
export function rollStatFrom(
  roll: CardRoll,
  needs: string[],
  definition: StatBlockDefinition | null,
  block: StatBlock | undefined,
): RollStat {
  if (roll.stat === "") return { kind: "none" };
  const [group = "", name = ""] = roll.stat.split(".");
  const defined = definition
    ? findGroup(definition, group)?.stats.find((stat) => stat.name === name)
    : undefined;
  const missing: RollStat = {
    kind: "missing",
    label: defined ? statLabel(defined) : name,
  };
  if (!definition || !needs.includes(group) || !block) return missing;
  if (block[group] === undefined) return missing;
  const evaluated = evaluateStatBlock(
    definition,
    tidyStatBlock(definition, block),
  ).find((candidate) => candidate.name === group);
  const stats = evaluated?.rows.length
    ? evaluated.rows[0].stats
    : evaluated?.stats;
  const found = stats?.find((candidate) => candidate.name === name);
  const given = found ? givenBy(found) : null;
  if (!found || !given) return missing;
  return { ...given, label: missing.label };
}

/** `dice` with a modifier added to it: "1d6+1" and 3 make "1d6+4". */
function addModifier(dice: string, bonus: number): string {
  const [, count, sides, sign, amount] =
    /^(\d+)d(\d+)(?:([+-])(\d+))?$/.exec(dice) ?? [];
  if (!count) return dice;
  const total = (sign === "-" ? -1 : 1) * Number(amount ?? 0) + bonus;
  const modifier =
    total === 0 ? "" : `${total < 0 ? "-" : "+"}${Math.abs(total)}`;
  return `${count}d${sides}${modifier}`;
}

/**
 * What a stat's own die rolls with its number, as notationFor does at the
 * table: folded into the modifier when the die reads as one dice group, else
 * appended to it as written; the die alone at 0.
 */
function ownDie(die: string, value: number): string {
  if (die === "") return "";
  const dice = normalizeDice(die);
  if (dice !== null) return addModifier(dice, value);
  if (value === 0) return die;
  return `${die}${value < 0 ? "-" : "+"}${Math.abs(value)}`;
}

/**
 * What a card roll rolls: its dice with the stat's number folded into the
 * modifier, or the stat's dice added after them; with no card dice, what the
 * stat's own die rolls ("1d20+3"). "" when there is nothing to roll.
 */
export function cardRollNotation(roll: CardRoll, stat: RollStat): string {
  const own = normalizeDice(roll.dice) ?? "";
  switch (stat.kind) {
    case "number":
      if (own !== "") return addModifier(own, stat.value);
      return ownDie(stat.die, stat.value);
    case "dice":
      return own === "" ? stat.dice : `${own}+${stat.dice}`;
    default:
      return own;
  }
}

/** The chat words naming a card's roll: "for Goblin 1: Fireball, Damage (no Strength)". */
export function cardRollLabel(
  title: string,
  cardTitle: string,
  roll: CardRoll,
  stat: RollStat,
): string {
  const label = `for ${title}: ${cardTitle}, ${roll.label}`;
  return stat.kind === "missing" ? `${label} (no ${stat.label})` : label;
}

/** The refusal when a roll has nothing to roll. */
export function nothingToRoll(stat: RollStat): string {
  return stat.kind === "missing"
    ? `There is nothing to roll: no ${stat.label}.`
    : NOTHING_TO_ROLL;
}

/** The need names of the decks that `carried` lacks, each once, in order. */
export function missingNeeds(
  decks: { statBlockNeeds: StatBlockNeed[] }[],
  carried: string[],
): string[] {
  const names = decks.flatMap((deck) =>
    deck.statBlockNeeds.map((need) => need.group),
  );
  return [...new Set(names)].filter((name) => !carried.includes(name));
}

/** What an element's hand passes to a roll: the link whose block it reads. */
export type RollFrom = { idSceneElement?: number };

export const rollFromSchema = z.object({
  idSceneElement: idSchema.optional(),
});
