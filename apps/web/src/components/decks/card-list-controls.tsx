"use client";

import { useId } from "react";
import { Button, Checkbox, HStack, Popover, Portal, Stack, Text } from "@chakra-ui/react";
import { ListFilter, ListTree, List } from "lucide-react";
import type { DeckOrder } from "@/lib/deck-schemas";
import { groupingChoices, type GroupingChoice, type SortableCard } from "@/lib/decks";
import type { DeckView } from "./use-deck-view";

type Props = {
  order: DeckOrder;
  /** Every card of the deck, whatever is shown: the filter offers each value any card has. */
  cards: SortableCard[];
  view: DeckView;
  /**
   * False draws the filter's popover where its button is rather than at the
   * end of the page: inside a modal dialog (Pick), which makes everything
   * outside itself inert.
   */
  portalled?: boolean;
};

/** One grouping's values as ticked checkboxes, a tick off hiding that value's cards. */
function GroupingValues({ choice, view }: { choice: GroupingChoice; view: DeckView }) {
  const headingId = useId();
  const hidden = view.hidden[choice.field] ?? [];
  return (
    <Stack gap="1.5" role="group" aria-labelledby={headingId}>
      <Text id={headingId} textStyle="sm" fontWeight="medium">
        {choice.label}
      </Text>
      {choice.values.map((value) => (
        <Checkbox.Root
          key={value.token}
          size="sm"
          checked={!hidden.includes(value.token)}
          onCheckedChange={(details) =>
            view.setHidden(
              choice.field,
              details.checked === true
                ? hidden.filter((token) => token !== value.token)
                : [...hidden, value.token],
            )
          }
        >
          <Checkbox.HiddenInput />
          <Checkbox.Control />
          <Checkbox.Label>
            {value.label} ({value.count})
          </Checkbox.Label>
        </Checkbox.Root>
      ))}
    </Stack>
  );
}

/**
 * The upper right of a deck's card list, after its search box, for a deck
 * with groupings: Filter, a popover with one checklist per grouping (each of
 * its values with how many cards have it, ticked while shown) and Show all;
 * and Ungroup, or Group once ungrouped. Both are the person's view of the
 * deck (useDeckView), kept between visits. A deck with no groupings has
 * nothing here: its cards are one list already. The deck editor's card table
 * and Pick use it; hands do not.
 */
export function CardListControls({ order, cards, view, portalled = true }: Props) {
  if (!order.groupBy.length) return null;
  const choices = groupingChoices(cards, order);
  // A value switched off that no card has any more hides nothing, so it is
  // not counted either.
  const hiddenCount = choices.reduce(
    (sum, choice) =>
      sum +
      choice.values.filter((value) => view.hidden[choice.field]?.includes(value.token)).length,
    0,
  );

  return (
    <HStack gap="2">
      <Popover.Root positioning={{ placement: "bottom-end" }}>
        <Popover.Trigger asChild>
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label={hiddenCount ? `Filter, ${hiddenCount} hidden` : "Filter"}
          >
            <ListFilter /> Filter{hiddenCount ? ` (${hiddenCount})` : ""}
          </Button>
        </Popover.Trigger>
        <Portal disabled={!portalled}>
          <Popover.Positioner>
            <Popover.Content maxH="80vh" overflowY="auto">
              <Popover.Body>
                <Stack gap="4">
                  {choices.map((choice) => (
                    <GroupingValues key={choice.field} choice={choice} view={view} />
                  ))}
                  <HStack>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={hiddenCount === 0}
                      onClick={view.showAll}
                    >
                      Show all
                    </Button>
                  </HStack>
                </Stack>
              </Popover.Body>
            </Popover.Content>
          </Popover.Positioner>
        </Portal>
      </Popover.Root>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => view.setUngrouped(!view.ungrouped)}
      >
        {view.ungrouped ? <ListTree /> : <List />}
        {view.ungrouped ? "Group" : "Ungroup"}
      </Button>
    </HStack>
  );
}
