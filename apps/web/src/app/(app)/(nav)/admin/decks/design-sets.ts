import type { DesignChoice } from "@/components/decks/actions";

/**
 * By design, the labels of the systems whose sets hold it, sorted by label;
 * a design in no set is left out. The Deck designs table shows them in its
 * In sets column, and a design's sheet under its name.
 */
export function setLabels(
  designs: DesignChoice[],
  systems: { idSystem: number; label: string }[],
): Record<number, string[]> {
  const labels = new Map(systems.map((system) => [system.idSystem, system.label]));
  return Object.fromEntries(
    designs
      .filter((design) => design.systemIds.length > 0)
      .map((design) => [
        design.idDeckDesign,
        design.systemIds
          .flatMap((idSystem) => labels.get(idSystem) ?? [])
          .sort((a, b) => a.localeCompare(b)),
      ]),
  );
}
