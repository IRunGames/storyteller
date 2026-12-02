import { z } from "zod";
import {
  canRoll,
  defaultFormat,
  EMPTY_DEFINITION,
  findStat,
  hasDie,
  isNumberFormat,
  isRepeating,
  MULTIPLE,
  matchRackEntry,
  numberOrText,
  rowKeyText,
  splitRack,
  stampDefinition,
  STAT_FORMATS,
  STAT_TYPES,
  statLabel,
  type StatBlockDefinition,
  type StatBlocks,
  type StatBlockSystem,
  type StatGroupDefinition,
  type StatDefinition,
  type StatRow,
  type StatType,
} from "./stat-blocks";
import { formErrors } from "./forms";
import { formulaReferences, parseFormula } from "./stat-formula";
import {
  DICE_LIMITS,
  exceedsDiceLimits,
  isRollNotation,
  MAX_ROLL_NOTATION,
  normalizeDice,
} from "./roll";

// The zod side of stat blocks (lib/stat-blocks.ts has the shapes and the
// reading): what the administrators' editor and the element forms check
// in the browser, run again by the actions that save them, so both refuse
// the same things.

const MAX_GROUPS = 20;
const MAX_STATS = 50;
const MAX_RACK = 50;
const MAX_ROWS = 50;
const MAX_LABEL = 60;
const MAX_DESCRIPTION = 300;
const MAX_FORMULA = 500;
/** On the serialised definition, as a user preference is capped (user-preference-schemas.ts). */
const MAX_DEFINITION_LENGTH = 50_000;

export const identifierSchema = z
  .string()
  .trim()
  .min(1, "Please give it a name.")
  .max(40, "Keep the name under 40 characters.")
  .regex(
    /^[a-z][a-z0-9_]*$/,
    "A name is lower-case letters, digits and underscores, starting with a letter.",
  );

const labelSchema = z
  .string()
  .trim()
  .max(MAX_LABEL, `Keep the label under ${MAX_LABEL} characters.`);

const rackEntrySchema = z.union([
  z.number(),
  z.string().trim().min(1).max(40, "Keep a rack entry under 40 characters."),
]);

export const statDefinitionSchema = z.object({
  name: identifierSchema,
  label: labelSchema,
  description: z
    .string()
    .trim()
    .max(MAX_DESCRIPTION, `Keep the description under ${MAX_DESCRIPTION} characters.`),
  type: z.enum(STAT_TYPES, { error: "Choose what kind of stat this is." }),
  rack: z.array(rackEntrySchema).max(MAX_RACK, `Keep a rack under ${MAX_RACK} entries.`),
  computedAs: z
    .string()
    .trim()
    .max(MAX_FORMULA, `Keep the formula under ${MAX_FORMULA} characters.`),
  visible: z.boolean(),
  format: z.enum(STAT_FORMATS),
  sticky: z.boolean(),
  static: z.boolean(),
  roll: z
    .string()
    .trim()
    .max(MAX_ROLL_NOTATION, `Keep a roll under ${MAX_ROLL_NOTATION} characters.`),
  global: z.boolean(),
  upDown: z.boolean(),
  leftRight: z.boolean(),
  initialRoll: z
    .string()
    .trim()
    .max(MAX_ROLL_NOTATION, `Keep a roll under ${MAX_ROLL_NOTATION} characters.`),
  // "group.stat", two names; checkDefinition says whether it is a Dice stat
  // the stat can read.
  initialFrom: z.string().trim().max(81, "Keep the Dice stat's name under 81 characters."),
});

export const statGroupDefinitionSchema = z.object({
  name: identifierSchema,
  label: labelSchema,
  keyedBy: z.string().trim().max(40, "Keep the key under 40 characters."),
  rollAll: z.boolean(),
  canHaveMultiples: z.boolean(),
  stats: z.array(statDefinitionSchema).max(MAX_STATS, `Keep a group under ${MAX_STATS} stats.`),
});

type Issue = { path: (string | number)[]; message: string };

/**
 * A definition as an editor posted it, checked and stamped for saving
 * (stampDefinition), or the field errors keyed by the issue's path,
 * "groups.1.stats.0.computedAs", which is how the editor's field arrays name
 * their inputs. The Systems page's save and a story's copy's save are the
 * same up to here; where each writes differs.
 */
export function parseDefinitionToSave(
  input: unknown,
): { ok: true; definition: StatBlockDefinition } | { ok: false; errors: Record<string, string> } {
  const parsed = statBlockDefinitionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: formErrors(parsed.error) };
  return { ok: true, definition: stampDefinition(parsed.data) };
}

const healthIndicatorSchema = z.string().trim().max(81).optional();

/**
 * The health indicator's rule, said on its select: it names a pool or a
 * stack held to a number, in a group that does not repeat, since a drop
 * shows one value against its max. Nothing for none.
 */
function checkHealthIndicator(definition: StatBlockDefinition): Issue[] {
  const named = definition.healthIndicator ?? "";
  if (named === "") return [];
  const refuse = (message: string) => [{ path: ["healthIndicator"], message }];
  const [groupName, statName] = named.split(".");
  const group = definition.groups.find((candidate) => candidate.name === groupName);
  const stat = group?.stats.find((candidate) => candidate.name === statName);
  if (!group || !stat) return refuse(`There is no stat ${named} in this template.`);
  if (stat.type !== "pool" && stat.type !== "stack") {
    return refuse("A health indicator is a pool or a stack.");
  }
  if (!isNumberFormat(stat.format)) {
    return refuse("A health indicator is held to a number; set its format.");
  }
  if (isRepeating(group)) {
    return refuse(`${group.name} repeats, so it has no one value to show as health.`);
  }
  return [];
}

/**
 * The rules a definition keeps beyond its shape, each said on the field
 * that breaks it: names unique, each type with the fields it needs and no
 * other, every formula reference pointing at a stat that exists, and no
 * stat reading, directly or through others, itself.
 */
function checkDefinition(definition: StatBlockDefinition): Issue[] {
  const issues: Issue[] = [];
  const groupNames = new Set<string>();
  // Who each stat depends on, for the cycle walk below.
  const dependencies = new Map<string, string[]>();
  const groupOf = (name: string) => definition.groups.find((group) => group.name === name);
  // A repeating group has no one value to read, so only its own stats, which
  // read their own row, may name one of them.
  const readsIntoRows = (from: string, target: { group: string }) => {
    const targetGroup = groupOf(target.group);
    return targetGroup !== undefined && isRepeating(targetGroup) && target.group !== from;
  };
  const rowsMessage = (target: { group: string; stat: string }) =>
    `${target.group} repeats; only a stat in ${target.group} can read ${target.group}.${target.stat}.`;

  definition.groups.forEach((group, g) => {
    if (groupNames.has(group.name)) {
      issues.push({ path: ["groups", g, "name"], message: "Another group has this name." });
    }
    groupNames.add(group.name);
    const statNames = new Set<string>();

    if (group.rollAll && !isRepeating(group)) {
      issues.push({
        path: ["groups", g, "rollAll"],
        message: "Only a group that repeats can roll all.",
      });
    }
    if (group.canHaveMultiples && !isRepeating(group)) {
      issues.push({
        path: ["groups", g, "canHaveMultiples"],
        message: "Only a group that repeats can have multiples.",
      });
    }

    if (isRepeating(group)) {
      const key = group.stats.find((stat) => stat.name === group.keyedBy);
      if (!key) {
        issues.push({
          path: ["groups", g, "keyedBy"],
          message: `There is no stat ${group.keyedBy} in this group.`,
        });
      } else if (key.type !== "display" && key.type !== "rack") {
        // A pool or stack is spent and refilled and a computed stat stores
        // nothing, so none of them can tell one row from another.
        issues.push({
          path: ["groups", g, "keyedBy"],
          message:
            "A key is a display or a rack; a pool, stack or computed stat cannot tell rows apart.",
        });
      }
    }

    group.stats.forEach((stat, s) => {
      const at = (field: keyof StatDefinition) => ["groups", g, "stats", s, field];
      if (statNames.has(stat.name)) {
        issues.push({ path: at("name"), message: "Another stat in this group has this name." });
      }
      statNames.add(stat.name);
      const deps: string[] = [];

      if (stat.type === "rack" && stat.rack.length === 0) {
        issues.push({ path: at("rack"), message: "A rack needs at least one entry." });
      }
      if (stat.type !== "rack" && stat.rack.length > 0) {
        issues.push({ path: at("rack"), message: "Only a rack has entries." });
      }

      if (stat.roll !== "") {
        if (!canRoll(stat)) {
          issues.push({
            path: at("roll"),
            message: "Only a pool, a stack or a display held to a number has a roll.",
          });
        } else if (!isRollNotation(stat.roll)) {
          issues.push({ path: at("roll"), message: "That is not a roll I can read. Try 2d6+1." });
        }
      }

      if (stat.initialRoll !== "") {
        if (!canRoll(stat)) {
          issues.push({
            path: at("initialRoll"),
            message: "Only a pool, a stack or a display held to a number is initialized by a roll.",
          });
        } else if (!isRollNotation(stat.initialRoll)) {
          issues.push({
            path: at("initialRoll"),
            message: "That is not a roll I can read. Try 2d6+1.",
          });
        }
      }

      if (stat.initialFrom !== "") {
        const [sourceGroupName = "", sourceName = ""] = stat.initialFrom.split(".");
        const sourceGroup = definition.groups.find((other) => other.name === sourceGroupName);
        const source = findStat(definition, sourceGroupName, sourceName);
        const message = !canRoll(stat)
          ? "Only a pool, a stack or a display held to a number is initialized by a roll."
          : stat.initialRoll !== ""
            ? "Initialize it from dice or from a Dice stat, not both."
            : !source || !sourceGroup
              ? `There is no stat ${stat.initialFrom}.`
              : source.type !== "dice"
                ? `${statLabel(source)} is not a Dice stat.`
                : // A row reads its own row's dice; a plain group has no row
                  // to read a repeating group's from.
                  isRepeating(group) && sourceGroup.name !== group.name
                  ? "A stat in a group that repeats rolls a Dice stat of its own row."
                  : !isRepeating(group) && isRepeating(sourceGroup)
                    ? `${statLabel(source)} is in a group that repeats, so there is one per row; roll a Dice stat in a plain group.`
                    : null;
        if (message) issues.push({ path: at("initialFrom"), message });
      }

      if (stat.global && !hasDie(stat)) {
        issues.push({
          path: at("global"),
          message: "Only a stat with a die can be rolled for all.",
        });
      }

      if (stat.type === "computed") {
        if (stat.computedAs === "") {
          issues.push({ path: at("computedAs"), message: "A computed stat needs a formula." });
        } else {
          const parsed = parseFormula(stat.computedAs);
          if (!parsed.ok) {
            issues.push({
              path: at("computedAs"),
              message: `${parsed.message} (at character ${parsed.position + 1})`,
            });
          } else {
            for (const reference of formulaReferences(parsed.tree)) {
              const target = findStat(definition, reference.group, reference.stat);
              if (!target) {
                issues.push({
                  path: at("computedAs"),
                  message: `There is no stat ${reference.group}.${reference.stat}.`,
                });
              } else if (readsIntoRows(group.name, reference)) {
                issues.push({ path: at("computedAs"), message: rowsMessage(reference) });
              } else if (
                reference.part !== "value" &&
                target.type !== "pool" &&
                target.type !== "stack"
              ) {
                issues.push({
                  path: at("computedAs"),
                  message: `${reference.group}.${reference.stat} has no ${reference.part}; only a pool or a stack has one.`,
                });
              } else {
                deps.push(`${reference.group}.${reference.stat}`);
              }
            }
          }
        }
      } else if (stat.computedAs !== "") {
        issues.push({ path: at("computedAs"), message: "Only a computed stat has a formula." });
      }

      dependencies.set(`${group.name}.${stat.name}`, deps);
    });
  });

  // A depth-first walk from every stat over what it depends on: coming back
  // to the stat it started from is a cycle, reported on that stat's formula,
  // the one field that leads out of it. Only the stats in the loop are reported, not one
  // that merely reads a stat in the loop, so the message lands where the
  // fix is. Quadratic in the number of stats, which is bounded above.
  const dependsOnItself = (start: string): boolean => {
    const seen = new Set<string>();
    const walk = (id: string): boolean =>
      (dependencies.get(id) ?? []).some((dep) => {
        if (dep === start) return true;
        if (seen.has(dep)) return false;
        seen.add(dep);
        return walk(dep);
      });
    return walk(start);
  };
  definition.groups.forEach((group, g) => {
    group.stats.forEach((stat, s) => {
      const id = `${group.name}.${stat.name}`;
      if (dependsOnItself(id)) {
        issues.push({
          path: ["groups", g, "stats", s, "computedAs"],
          message: "This stat ends up depending on itself.",
        });
      }
    });
  });

  return issues;
}

/**
 * A whole definition, shape and rules, as the editor posts it and the
 * column holds it.
 */
export const statBlockDefinitionSchema = z
  .object({
    groups: z
      .array(statGroupDefinitionSchema)
      .max(MAX_GROUPS, `Keep it under ${MAX_GROUPS} groups.`),
    // The action's stamp (stampDefinition), not the editor's: kept when a
    // stored definition is read, and replaced by the action on every save.
    updatedAt: z.iso.datetime().optional(),
    // "group.stat" or "" (healthIndicatorOf); two identifiers and the dot.
    healthIndicator: healthIndicatorSchema,
  })
  .superRefine((definition, ctx) => {
    if (JSON.stringify(definition).length > MAX_DEFINITION_LENGTH) {
      ctx.addIssue({
        code: "custom",
        path: ["groups"],
        message: `Keep the definition under ${MAX_DEFINITION_LENGTH} characters.`,
      });
      return;
    }
    for (const issue of [...checkDefinition(definition), ...checkHealthIndicator(definition)]) {
      ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
    }
  });

/**
 * The editor's form: the definition with each rack as its text field, piped
 * into the real schema so the rules above land on the same paths.
 */
export const statBlockDefinitionFormSchema = z
  .object({
    // None is the select's "", saved as no field at all, so a template that
    // names none is stored as it was before there could be one.
    healthIndicator: healthIndicatorSchema.transform((named) => named || undefined).optional(),
    groups: z.array(
      statGroupDefinitionSchema.extend({
        stats: z.array(statDefinitionSchema.extend({ rack: z.string().transform(splitRack) })),
      }),
    ),
  })
  .pipe(statBlockDefinitionSchema);

export type StatBlockDefinitionFormInput = z.input<typeof statBlockDefinitionFormSchema>;

/**
 * What a definition column holds, as a definition; the empty one for
 * anything that does not parse, since a row's jsonb is only as sound as
 * what last wrote it and a page is better empty than broken.
 */
export function readStatBlockDefinition(raw: unknown): StatBlockDefinition {
  const stored = withDefaults(raw);
  const parsed = statBlockDefinitionSchema.safeParse(stored);
  if (parsed.success) return parsed.data;
  // A health indicator that no longer fits (its stat renamed outside the
  // editor, say) costs the drop alone, not every stat of the system.
  if (typeof stored === "object" && stored !== null && "healthIndicator" in stored) {
    const { healthIndicator: _stale, ...rest } = stored;
    const without = statBlockDefinitionSchema.safeParse(rest);
    if (without.success) return without.data;
  }
  return EMPTY_DEFINITION;
}

/**
 * A stored definition with the fields later versions added: keyedBy,
 * rollAll and canHaveMultiples on every group, and description, visible,
 * format, sticky, static, roll, global, upDown, leftRight, initialRoll and
 * initialFrom on every stat. Columns written before groups could repeat
 * have no keyedBy and read as plain groups that do not roll all and have no
 * multiples; those written before a stat had the flags read as shown, in
 * the format its type starts with, not sticky, not static, with no roll,
 * not global, without the up/down changer, with the left/right buttons on a
 * rack alone, and starting at 0, rolled from no Dice stat. Each reads that way rather than failing whole.
 * Anything that is not the expected shape is handed on as it is for the
 * schema to refuse.
 */
function withDefaults(raw: unknown): unknown {
  if (
    typeof raw !== "object" ||
    raw === null ||
    !Array.isArray((raw as { groups?: unknown }).groups)
  ) {
    return raw;
  }
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null;
  const groups = (raw as { groups: unknown[] }).groups.map((group) => {
    if (!isRecord(group)) return group;
    const flags = (stat: Record<string, unknown>) => ({
      description: "",
      visible: true,
      format: defaultFormat(stat.type as StatType),
      sticky: false,
      static: false,
      roll: "",
      global: false,
      upDown: false,
      // A rack drew its left/right buttons before the template could say,
      // so one stored without the flag keeps them.
      leftRight: stat.type === "rack",
      initialRoll: "",
      initialFrom: "",
    });
    const stats = Array.isArray(group.stats)
      ? group.stats.map((stat) => (isRecord(stat) ? { ...flags(stat), ...stat } : stat))
      : group.stats;
    return {
      ...group,
      stats,
      ...("keyedBy" in group ? {} : { keyedBy: "" }),
      ...("rollAll" in group ? {} : { rollAll: false }),
      ...("canHaveMultiples" in group ? {} : { canHaveMultiples: false }),
    };
  });
  return { ...raw, groups };
}

// A number as an input posts it: "" and whitespace for nothing, digits for
// a number, anything else left for the number check to refuse. The optional
// form carries the preprocess inside, since an optional wrapper only lets
// an undefined through before the preprocess has turned "" into one.
const asNumber = (value: unknown) => {
  if (typeof value !== "string") return value;
  const text = value.trim();
  if (text === "") return undefined;
  const number = numberOrText(text);
  return typeof number === "number" ? number : value;
};
const optionalNumberInput = z.preprocess(
  asNumber,
  z.number({ error: "Enter a number." }).optional(),
);

// A group's multiple as the Multiple box posts it: 1 or more, whole; blank
// for none set, which reads as 1.
const multipleInput = z.preprocess(
  asNumber,
  z
    .number({ error: "Enter a number." })
    .int("A whole number of times.")
    .min(1, "At least once.")
    .max(99, "Keep it under 99.")
    .optional(),
);

// A display's value: a number when it reads as one, else the words; blank
// is nothing yet.
const displayValue = z.preprocess(
  (value) => {
    if (typeof value !== "string") return value;
    const text = value.trim();
    if (text === "") return undefined;
    const number = numberOrText(text);
    return typeof number === "number" ? number : value;
  },
  z.union([z.number(), z.string().trim().max(200, "Keep it under 200 characters.")]).optional(),
);

/**
 * The schema for one stat's stored value, by its type. Every box may be
 * left blank, which stores no value for that part: the prep form fills what
 * is known and the rest shows as nothing yet. Stored keys the type does not
 * have are dropped (zod strips what an object does not name), which is how
 * a stale max is shed. A computed stat stores nothing at all.
 */
function statValueSchema(stat: StatDefinition) {
  switch (stat.type) {
    case "display":
      // A number format holds the value to a number; otherwise a word does.
      return z.object({
        value: isNumberFormat(stat.format) ? optionalNumberInput : displayValue,
      });
    case "pool": {
      const base = z.object({
        value: optionalNumberInput,
        min: optionalNumberInput.transform((min) => min ?? 0),
        max: optionalNumberInput,
      });
      return base.superRefine((pool, ctx) => {
        if ("max" in pool && typeof pool.max === "number" && pool.min > pool.max) {
          ctx.addIssue({ code: "custom", path: ["min"], message: "The min is above the max." });
        }
        if (pool.value === undefined) return;
        if (pool.value < pool.min) {
          ctx.addIssue({ code: "custom", path: ["value"], message: "That is below the min." });
        }
        if ("max" in pool && typeof pool.max === "number" && pool.value > pool.max) {
          ctx.addIssue({
            code: "custom",
            path: ["value"],
            message: `That is above the max of ${pool.max}.`,
          });
        }
      });
    }
    case "stack":
      return z
        .object({
          value: optionalNumberInput,
          max: optionalNumberInput,
        })
        .superRefine((stack, ctx) => {
          if ("max" in stack && typeof stack.max === "number" && stack.max < 0) {
            ctx.addIssue({ code: "custom", path: ["max"], message: "A max cannot be below 0." });
          }
          if (stack.value === undefined) return;
          if (stack.value < 0) {
            ctx.addIssue({
              code: "custom",
              path: ["value"],
              message: "A stack cannot go below 0.",
            });
          }
          if ("max" in stack && typeof stack.max === "number" && stack.value > stack.max) {
            ctx.addIssue({
              code: "custom",
              path: ["value"],
              message: `That is above the max of ${stack.max}.`,
            });
          }
        });
    case "rack":
      return z.object({
        value: z.union([z.number(), z.string()]).transform((value, ctx) => {
          const entry = matchRackEntry(stat.rack, value);
          if (entry === null) {
            ctx.addIssue({ code: "custom", message: "Choose one of the rack's entries." });
            return z.NEVER;
          }
          return entry;
        }),
      });
    case "dice":
      // Blank is nothing yet; otherwise written tidily, "d8" as "1d8".
      return z.object({
        value: z.string().transform((text, ctx) => {
          if (text.trim() === "") return undefined;
          const dice = normalizeDice(text);
          if (dice === null) {
            const message = exceedsDiceLimits(text)
              ? DICE_LIMITS
              : "Write dice as 2d6, d8 or 2d6+2.";
            ctx.addIssue({ code: "custom", message });
            return z.NEVER;
          }
          return dice;
        }),
      });
    case "computed":
      return z.object({});
  }
}

/**
 * The schema for one system's block, built from its definition so the
 * numbers are checked against the stats the system has. A group is there or
 * not, as the element picked it; every stat of a group that is there is
 * required (the form posts a carried group whole), and
 * after the shape, the block is worked out and a pool's or stack's value is
 * held to the max that feeds it, which only the evaluation knows. That
 * check runs once the shape is right, as zod runs an object's refinement
 * only when every field parsed, so a block with a word where a number
 * should be hears about the word first and the max on the next try.
 */
export function statBlockSchema(definition: StatBlockDefinition) {
  const groups: Record<string, z.ZodType> = {};
  for (const group of definition.groups) {
    const stats: Record<string, z.ZodType> = {};
    for (const stat of group.stats) {
      const schema = statValueSchema(stat);
      // Nothing is stored for a computed stat, so the key may be missing;
      // every other stat must be posted.
      stats[stat.name] = stat.type === "computed" ? schema.optional() : schema;
    }
    // A row of a group that can have multiples carries its own, a whole
    // number of 1 or more; blank is 1.
    const row = z.object(
      group.canHaveMultiples
        ? { ...stats, [MULTIPLE]: z.object({ value: multipleInput }).optional() }
        : stats,
    );
    // Optional either way: a block holds only the groups the element
    // picked, and a repeating group with no rows posts nothing for its key.
    groups[group.name] = (isRepeating(group) ? rowsSchema(group, row) : row).optional();
  }
  return z.object(groups);
}

/**
 * A repeating group's rows: each a row as a plain group is checked, with
 * the key stat filled on every row and no two rows sharing a key. A
 * duplicate is reported on the later row, where the storyteller just typed
 * it. The array is optional in the block, since a field array with no rows
 * posts nothing for its key; absent and empty both mean no rows.
 */
function rowsSchema(group: StatGroupDefinition, row: z.ZodType) {
  const keyStat = group.stats.find((stat) => stat.name === group.keyedBy);
  return z
    .array(row)
    .max(MAX_ROWS, `Keep it under ${MAX_ROWS} rows.`)
    .superRefine((rows, ctx) => {
      if (!keyStat) return;
      const seen = new Set<string>();
      (rows as StatRow[]).forEach((stored, i) => {
        const text = rowKeyText(stored[keyStat.name]?.value);
        if (text === null) {
          ctx.addIssue({
            code: "custom",
            path: [i, keyStat.name, "value"],
            message: "Every row needs one.",
          });
        } else if (seen.has(text)) {
          ctx.addIssue({
            code: "custom",
            path: [i, keyStat.name, "value"],
            message: `Another row has this ${statLabel(keyStat)}.`,
          });
        } else {
          seen.add(text);
        }
      });
    });
}

/**
 * The blocks an element form posts: one per system it shows, each checked
 * against that system's definition, keyed by system id. A system the list
 * does not know, or one with nothing to fill in, is refused on its key.
 */
export function statBlocksSchema(systems: StatBlockSystem[]) {
  const byKey = new Map(systems.map((system) => [String(system.idSystem), system]));
  return z.record(z.string(), z.unknown()).superRefine((blocks, ctx) => {
    for (const [key, block] of Object.entries(blocks)) {
      const system = byKey.get(key);
      if (!system) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: "That system has no stats to fill in.",
        });
        continue;
      }
      const parsed = statBlockSchema(system.definition).safeParse(block);
      if (parsed.success) {
        blocks[key] = parsed.data;
      } else {
        for (const issue of parsed.error.issues) {
          ctx.addIssue({ code: "custom", path: [key, ...issue.path], message: issue.message });
        }
      }
    }
  }) as z.ZodType<StatBlocks, Record<string, unknown>>;
}

/**
 * What an elements.stat_blocks column holds, loosely: system keys to groups
 * to stats to objects, or to an array of such records for a group that
 * repeats. Each stat is then read against its definition by
 * evaluateStatBlock, and each row by tidyStatBlock, which is where a value
 * that no longer fits is let go.
 */
const looseRow = z.record(z.string(), z.record(z.string(), z.unknown()));
const looseBlocksSchema = z.record(
  z.string(),
  z.record(z.string(), z.union([looseRow, z.array(looseRow)])),
);

export function readStatBlocks(raw: unknown): StatBlocks {
  const parsed = looseBlocksSchema.safeParse(raw);
  return parsed.success ? (parsed.data as StatBlocks) : {};
}
