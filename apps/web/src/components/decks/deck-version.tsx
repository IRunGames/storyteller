import type { ComponentProps, ReactNode } from "react";
import { Text } from "@chakra-ui/react";
import { LocalDate } from "@/components/dates/local-date";
import type { Deck, DeckSource } from "./actions";

type TextProps = Omit<ComponentProps<typeof Text>, "children">;

/**
 * "v5 · edited Nov 30, 2026": how many saves a deck, a design's or a story's,
 * has had, and when the last was. The day is the reader's own (LocalDate).
 */
export function DeckVersion({
  deck,
  ...text
}: { deck: Pick<Deck, "version" | "editedAt"> } & TextProps) {
  return (
    <Text {...text}>
      v{deck.version} · edited <LocalDate value={deck.editedAt} />
    </Text>
  );
}

/**
 * Where a story's copy came from: "Copied from Basic D&D Spells v3", with
 * "· the design is now v5" once the design has been saved since, or "Copied
 * from a deleted design" once it is gone. The words are the line's own text,
 * so the line reads as one sentence; `children` follow them, the place for
 * what acts on the copy from its design, which a deleted design has nothing
 * left to offer.
 */
export function DeckSourceLine({
  source,
  children,
  ...text
}: { source: DeckSource; children?: ReactNode } & TextProps) {
  if (
    source.idDeckStock === null ||
    source.name === null ||
    source.currentVersion === null
  ) {
    return <Text {...text}>Copied from a deleted design</Text>;
  }
  const moved = source.currentVersion > source.copiedVersion;
  return (
    <Text {...text}>
      Copied from {source.name} v{source.copiedVersion}
      {moved && ` · the design is now v${source.currentVersion}`}
      {children}
    </Text>
  );
}
