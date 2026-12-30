// Stat blocks as the MCP tools take and answer them (docs/mcp.md). The app
// stores a block as groups of stats, each stat an object ({ value: 6 }), and
// its form posts every stat of a group; an AI given only a system's
// definition has to guess all of that. So the tools speak a plainer shape,
// group to stat to value ({ "stats": { "ac": 6, "hd": "3d8" } }, a repeating
// group as a list of rows), say what each stat takes with a filled-in
// example (statTemplate), and merge what a call sends into what is stored
// (mergeValues), so a stat left out is kept and a name the system does not
// have is refused instead of dropped.
import type { ElementStatBlock } from "@/components/stat-blocks/actions";
import {
  isNumberFormat,
  isRepeating,
  MULTIPLE,
  rowKeyText,
  rowsOf,
  type EvaluatedStat,
  type StatBlock,
  type StatBlockSystem,
  type StatDefinition,
  type StatGroupDefinition,
  type StatRow,
  type StatValue,
} from "@/lib/stat-blocks";

/** A row's key for how many of it the element has, in the plain shape. */
const MULTIPLE_KEY = "multiple";

type Values = Record<string, unknown>;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const names = (list: { name: string }[]) => list.map((one) => one.name).join(", ");

/** A stat's name for a person: its label, else its description, which many systems use for it. */
const labelOf = (stat: Pick<StatDefinition, "name" | "label" | "description">) =>
  stat.label || stat.description || stat.name;

/** What a stat takes, in words an AI can act on. */
function takes(stat: StatDefinition): string {
  switch (stat.type) {
    case "display":
      return isNumberFormat(stat.format) ? "a number" : "a number or text, up to 200 characters";
    case "dice":
      return 'dice as text, such as "3d8", "d6" or "2d6+2"';
    case "rack":
      return "one of the choices";
    case "pool":
      return 'a number, or {"value": n, "min": n, "max": n}';
    case "stack":
      return 'a number, or {"value": n, "max": n}';
    case "computed":
      return `nothing: it is worked out (${stat.computedAs}), so leave it out`;
  }
}

/** A value that fits the stat, for the example. */
function exampleOf(stat: StatDefinition): unknown {
  switch (stat.type) {
    case "display":
      return isNumberFormat(stat.format) ? 1 : "Example";
    case "dice":
      return "1d6";
    case "rack":
      return stat.rack[0] ?? null;
    case "pool":
      return { value: 10, min: 0, max: 10 };
    case "stack":
      return 1;
    case "computed":
      return undefined;
  }
}

function exampleRow(group: StatGroupDefinition): Values {
  const row: Values = {};
  for (const stat of group.stats) {
    const value = exampleOf(stat);
    if (value !== undefined) row[stat.name] = value;
  }
  if (isRepeating(group) && group.canHaveMultiples) row[MULTIPLE_KEY] = 2;
  return row;
}

/**
 * What an AI needs to fill in one system's block: each group and stat by
 * name with what it takes, and a filled-in example in the shape
 * set_stat_blocks takes. Far smaller than the definition, most of which is
 * how the app's own panel draws a stat.
 */
export function statTemplate(system: StatBlockSystem) {
  const { groups } = system.definition;
  return {
    idSystem: system.idSystem,
    label: system.label,
    groups: groups.map((group) => ({
      name: group.name,
      ...(group.label ? { label: group.label } : {}),
      repeats: isRepeating(group),
      ...(isRepeating(group) ? { rowKey: group.keyedBy, multiples: group.canHaveMultiples } : {}),
      stats: group.stats.map((stat) => ({
        name: stat.name,
        label: labelOf(stat),
        type: stat.type,
        takes: takes(stat),
        ...(stat.type === "rack" ? { choices: stat.rack } : {}),
      })),
    })),
    example: Object.fromEntries(
      groups.map((group) => [
        group.name,
        isRepeating(group) ? [exampleRow(group)] : exampleRow(group),
      ]),
    ),
  };
}

/** One stat as the tools answer it: its value, or its parts when it has a max or a min. */
function plainStat(stat: EvaluatedStat): unknown {
  if (stat.type === "computed") return stat.value;
  const stored = stat.stored;
  if (!stored) return null;
  if (stat.type === "pool") {
    return { value: stored.value ?? null, min: stored.min ?? 0, max: stored.max ?? null };
  }
  if (stat.type === "stack" && stored.max !== undefined) {
    return { value: stored.value ?? null, max: stored.max };
  }
  return stored.value ?? null;
}

const plainRow = (stats: EvaluatedStat[]) =>
  Object.fromEntries(stats.map((stat) => [stat.name, plainStat(stat)]));

/**
 * A stored block as the tools answer it: the groups it carries, each stat's
 * value under its name, computed stats worked out. What is read here can be
 * sent back to set_stat_blocks as it is.
 */
export function plainBlock(view: ElementStatBlock) {
  const values: Values = {};
  for (const group of view.groups) {
    if (!view.carried.includes(group.name)) continue;
    values[group.name] = group.keyedBy
      ? group.rows.map((row) => ({
          ...plainRow(row.stats),
          ...(group.canHaveMultiples ? { [MULTIPLE_KEY]: row.multiple } : {}),
        }))
      : plainRow(group.stats);
  }
  return { idSystem: view.idSystem, label: view.label, values };
}

type Merged = { ok: true; block: StatBlock } | { ok: false; error: string };

/** Thrown inside mergeValues with what is wrong, in words for the AI. */
class Wrong extends Error {}

/** A stat with nothing in it, as the app's schema takes one. */
function blankOf(stat: StatDefinition, where: string): StatValue {
  if (stat.type === "rack") {
    throw new Wrong(`${where}: choose one of ${stat.rack.join(", ")}.`);
  }
  // The schema wants a dice stat's value as text even when there is none.
  return stat.type === "dice" ? ({ value: "" } as StatValue) : {};
}

/** A number part of a pool or stack, or nothing for null. */
function part(raw: unknown, where: string): number | undefined {
  if (raw === null || raw === undefined) return undefined;
  if (typeof raw !== "number" || !Number.isFinite(raw)) throw new Wrong(`${where}: a number.`);
  return raw;
}

/** What a call sent for one stat, as the app stores it. */
function storedOf(stat: StatDefinition, raw: unknown, where: string): StatValue {
  if (raw === null || raw === "") return blankOf(stat, where);
  if (isObject(raw)) {
    const allowed =
      stat.type === "pool"
        ? ["value", "min", "max"]
        : stat.type === "stack"
          ? ["value", "max"]
          : [];
    const extra = Object.keys(raw).filter((key) => !allowed.includes(key));
    if (allowed.length === 0 || extra.length > 0) {
      throw new Wrong(`${where} takes ${takes(stat)}.`);
    }
    const stored: StatValue = {};
    for (const key of allowed as ("value" | "min" | "max")[]) {
      const value = part(raw[key], `${where}.${key}`);
      if (value !== undefined) stored[key] = value;
    }
    return stored;
  }
  if (typeof raw !== "number" && typeof raw !== "string") {
    throw new Wrong(`${where} takes ${takes(stat)}.`);
  }
  if (stat.type === "rack") {
    const entry = stat.rack.find(
      (one) => String(one).toLowerCase() === String(raw).trim().toLowerCase(),
    );
    if (entry === undefined) throw new Wrong(`${where}: choose one of ${stat.rack.join(", ")}.`);
    return { value: entry };
  }
  return { value: stat.type === "dice" ? String(raw) : raw };
}

/** A stat as it is stored now, put the way the schema takes it back. */
function keptOf(stat: StatDefinition, stored: StatValue | undefined, where: string): StatValue {
  if (stored === undefined) return blankOf(stat, where);
  return stat.type === "dice" && stored.value === undefined ? ({ value: "" } as StatValue) : stored;
}

/** A stored row with every stat the form would post: a blank one filled in as blank. */
function asPosted(group: StatGroupDefinition, row: StatRow): StatRow {
  const posted: StatRow = { ...row };
  for (const stat of group.stats) {
    if (stat.type === "computed") continue;
    const held = row[stat.name];
    if (stat.type === "dice" && held?.value === undefined) posted[stat.name] = { value: "" };
    // A rack with nothing chosen is left for the schema to name.
    else if (held === undefined && stat.type !== "rack") posted[stat.name] = {};
  }
  return posted;
}

/** One group's row, or one row of a repeating group: what was sent over what was there. */
function mergeRow(
  group: StatGroupDefinition,
  base: StatRow,
  given: Values,
  where: string,
): StatRow {
  const known = new Set(group.stats.map((stat) => stat.name));
  if (isRepeating(group)) known.add(MULTIPLE_KEY);
  const unknown = Object.keys(given).filter((name) => !known.has(name));
  if (unknown.length > 0) {
    throw new Wrong(
      `${where} has no stat ${unknown.join(", ")}; its stats are ${names(group.stats)}.`,
    );
  }
  const row: StatRow = {};
  for (const stat of group.stats) {
    // A computed stat stores nothing; one read and sent back is let go.
    if (stat.type === "computed") continue;
    const at = `${where}.${stat.name}`;
    row[stat.name] =
      stat.name in given ? storedOf(stat, given[stat.name], at) : keptOf(stat, base[stat.name], at);
  }
  if (MULTIPLE_KEY in given && given[MULTIPLE_KEY] !== null) {
    if (!group.canHaveMultiples) throw new Wrong(`${where} takes no multiple.`);
    row[MULTIPLE] = { value: part(given[MULTIPLE_KEY], `${where}.${MULTIPLE_KEY}`) };
  } else if (base[MULTIPLE]) {
    row[MULTIPLE] = base[MULTIPLE];
  }
  return row;
}

/**
 * One system's block after a call: the values sent, merged into the block
 * as stored. A group or a stat left out keeps what it holds; a repeating
 * group's rows are matched by their key, so a row sent changes the row of
 * that key or is added, and `removeRows` names the keys to take out. With
 * `replace`, the block is what was sent and nothing else. A group or stat
 * the system does not have is refused by name. The result still goes
 * through the app's own schema, which holds the numbers to their limits.
 */
export function mergeValues(
  system: StatBlockSystem,
  stored: StatBlock | undefined,
  values: unknown,
  options: { replace?: boolean; removeRows?: Record<string, (string | number)[]> } = {},
): Merged {
  const { groups } = system.definition;
  const find = (name: string) => {
    const group = groups.find((one) => one.name === name);
    if (!group) {
      throw new Wrong(`${system.label} has no group ${name}; its groups are ${names(groups)}.`);
    }
    return group;
  };
  try {
    if (!isObject(values)) throw new Wrong("values is an object of groups, each of stats.");
    const block: StatBlock = options.replace ? {} : structuredClone(stored ?? {});
    for (const [name, given] of Object.entries(values)) {
      const group = find(name);
      if (!isRepeating(group)) {
        if (!isObject(given)) throw new Wrong(`${name} is one set of stats: an object.`);
        const base = options.replace || Array.isArray(block[name]) ? {} : (block[name] ?? {});
        block[name] = mergeRow(group, base as StatRow, given, name);
        continue;
      }
      if (!Array.isArray(given)) throw new Wrong(`${name} repeats: send a list of rows.`);
      const rows = options.replace ? [] : [...rowsOf(group, block[name])];
      given.forEach((row, index) => {
        const where = `${name} row ${index + 1}`;
        if (!isObject(row)) throw new Wrong(`${where} is an object of stats.`);
        const key = rowKeyText(row[group.keyedBy]);
        if (key === null) {
          throw new Wrong(`${where} needs ${group.keyedBy}, which is what names the row.`);
        }
        const at = rows.findIndex((one) => rowKeyText(one[group.keyedBy]?.value) === key);
        if (at === -1) rows.push(mergeRow(group, {}, row, where));
        else rows[at] = mergeRow(group, rows[at], row, where);
      });
      block[name] = rows;
    }
    for (const [name, keys] of Object.entries(options.removeRows ?? {})) {
      const group = find(name);
      if (!isRepeating(group)) throw new Wrong(`${name} does not repeat, so it has no rows.`);
      const gone = new Set(keys.map((key) => rowKeyText(key)));
      block[name] = rowsOf(group, block[name]).filter(
        (row) => !gone.has(rowKeyText(row[group.keyedBy]?.value)),
      );
    }
    // A group the call did not name goes back as it is stored, put the way
    // the schema takes it: a blank stat is stored as nothing at all.
    for (const group of groups) {
      const held = block[group.name];
      if (held === undefined || group.name in values) continue;
      block[group.name] = Array.isArray(held)
        ? held.map((row) => asPosted(group, row))
        : asPosted(group, held);
    }
    return { ok: true, block };
  } catch (error) {
    if (error instanceof Wrong) return { ok: false, error: error.message };
    throw error;
  }
}
