"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { Box, Container } from "@chakra-ui/react";

type Cell = { expanded: boolean; setExpanded: (expanded: boolean) => void };

const CellContext = createContext<Cell | null>(null);

/**
 * The cell a card sits in, for the card's button that expands it to the
 * page's width and contracts it again (CollapsibleCard); null outside one.
 */
export function usePageCell(): Cell | null {
  return useContext(CellContext);
}

/**
 * One card's place in the page's columns: kept whole in one column, with the
 * gap under it. A section that draws nothing leaves its cell empty, and an
 * empty cell is not shown, so it takes no place.
 *
 * Expanded, the cell spans every column (column-span: all), so its card is
 * the page's whole width: the cards before it settle into their columns
 * above it and the cards after it go on in columns under it. Contracted
 * again, it is back in its column. Where there is one column, expanding
 * changes nothing, and the card offers no button for it.
 */
export function PageCell({ children }: { children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <CellContext.Provider value={{ expanded, setExpanded }}>
      <Box
        pb={{ base: "6", xl: "4" }}
        data-expanded={expanded || undefined}
        css={{
          breakInside: "avoid",
          columnSpan: expanded ? "all" : "none",
          "&:empty": { display: "none" },
        }}
      >
        {children}
      </Box>
    </CellContext.Provider>
  );
}

type Props = {
  /** Every card the window's full width, edge to edge, one under another. */
  wide?: boolean;
  /**
   * The cells, each a PageCell holding a PageCard. A cell may sit inside
   * another block, such as a form whose fields take two cards: the columns
   * break between its cells as between any others.
   */
  children: ReactNode;
};

/**
 * A page of cards that float: the column is a reading width to begin with;
 * on an extra-large screen it starts wider and the cards sit in two columns
 * at their own heights, filling the first column top to bottom before the
 * next, the browser balancing the columns' heights; from 2xl it is the whole
 * window less a narrower gutter, in three columns. Wide, it is one column the
 * window's full width with no gutter. The cards stay in the page's order for
 * the keyboard and screen readers. A story's page (StoryPanel) and an
 * element's edit page are laid out by it.
 */
export function PageColumns({ wide = false, children }: Props) {
  return (
    // The gutter is the Container's own padding. From 2xl the column is the
    // whole window less a narrower gutter, for a third column; wide, the
    // cards are the whole window wide, one under another, with no gutter.
    <Container
      maxW={wide ? "full" : { base: "3xl", xl: "7xl", "2xl": "full" }}
      px={wide ? "0" : { base: "4", md: "6", lg: "8", "2xl": "6" }}
      py={{ base: "8", xl: "6" }}
      position="relative"
      data-wide={wide || undefined}
    >
      {/* The last cell's gap is dropped, so the page ends at its last card.
          Only a cell of the columns' own: one inside a form whose cards
          other cells follow keeps the gap under it. */}
      <Box
        columnCount={wide ? 1 : { base: 1, xl: 2, "2xl": 3 }}
        columnGap="4"
        css={{ "& > :last-child": { pb: "0" } }}
      >
        {children}
      </Box>
    </Container>
  );
}
