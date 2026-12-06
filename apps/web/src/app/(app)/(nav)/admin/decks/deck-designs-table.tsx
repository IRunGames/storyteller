"use client";

import { useMemo, useState } from "react";
import { Box, Button, HStack, Input, Link, Stack, Table, Text, chakra } from "@chakra-ui/react";
import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  sortFn_datetime,
  tableFeatures,
  useTable,
  type SortingState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, Pencil } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { DeleteButton } from "@/components/confirm/delete-button";
import { LocalDate } from "@/components/dates/local-date";
import { sa_deleteDeck, type Deck } from "@/components/decks/actions";
import { useUserPreferences } from "@/components/preferences/user-preferences-provider";
import { useDeferredPreference } from "@/hooks/use-deferred-preference";
import { ADMIN_DECKS_VIEW } from "@/lib/preference-keys";
import { readDeckDesignsView, type DeckDesignsView } from "./deck-designs-view";

// The table's features, at module scope as TanStack Table asks: a new object
// each render would rebuild every row model. Sorting by header only; the
// search box narrows the rows before they reach the table, since it also
// looks through each design's description, which is not a column.
const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    basic: sortFn_basic,
    datetime: sortFn_datetime,
  },
});

const KIND_LABELS: Record<Deck["kind"], string> = {
  STANDARD: "Standard",
  SUPPLY: "Supply",
};

/** A design as the table shows it: the deck, and the labels of the systems whose sets hold it. */
export type DesignRow = Deck & { sets: string[] };

type Props = {
  rows: DesignRow[];
  /** Opens a design in the page's sheet, from its name or its Edit. */
  onOpen: (idDeck: number) => void;
  onDeleted: (idDeck: number) => void;
};

/**
 * Every deck design, as a table an administrator can search and sort by any
 * header, by name until they do, and as they left it when they come back
 * (the search and the sort are kept among their preferences): its name with
 * a line of its description,
 * its kind, how many cards it has, the systems whose sets hold it (so a new
 * story of each gets a copy), its version and when it was last saved, with
 * Edit (the design in the page's sheet, as its name opens it too) and
 * Delete on each row. The search looks
 * through the name, the description and the sets. The rows all came with
 * the page, since designs are few, so the search is a filter here rather
 * than a query. TanStack Table works out the rows; Chakra's Table draws
 * them, as the News table does.
 */
export function DeckDesignsTable({ rows, onOpen, onDeleted }: Props) {
  // The search and the sort as the administrator last left them, read once
  // on mount; from then on the table's own state is what they see, and the
  // preference follows it a moment after each change (useDeferredPreference).
  const preferences = useUserPreferences();
  const [initial] = useState(() => readDeckDesignsView(preferences.get(ADMIN_DECKS_VIEW)));
  const [search, setSearch] = useState(initial.search);
  const [sorting, setSorting] = useState<SortingState>(initial.sorting);
  useDeferredPreference(
    ADMIN_DECKS_VIEW,
    { search, sorting: sorting.map(({ id, desc }) => ({ id, desc })) } satisfies DeckDesignsView,
    initial,
  );

  const needle = search.trim().toLowerCase();
  const data = useMemo(
    () =>
      needle
        ? rows.filter((row) =>
            [row.name, row.description, ...row.sets].some((text) =>
              text.toLowerCase().includes(needle),
            ),
          )
        : rows,
    [rows, needle],
  );

  const columns = useMemo(() => {
    const helper = createColumnHelper<typeof features, DesignRow>();
    return helper.columns([
      helper.accessor("name", {
        header: "Deck",
        sortFn: "alphanumeric",
        // The description under the name, one line of it, so a design can
        // be told from its neighbours without opening it. The name opens it,
        // drawn as the link it was when designs had pages of their own.
        cell: ({ row }) => (
          <Stack gap="0" align="flex-start">
            <Link asChild fontWeight="medium">
              <chakra.button
                type="button"
                textAlign="start"
                onClick={() => onOpen(row.original.idDeck)}
              >
                {row.original.name}
              </chakra.button>
            </Link>
            {row.original.description && (
              <Text color="fg.muted" lineClamp={1} maxW="md">
                {row.original.description}
              </Text>
            )}
          </Stack>
        ),
      }),
      helper.accessor((row) => KIND_LABELS[row.kind], {
        id: "kind",
        header: "Kind",
        sortFn: "alphanumeric",
      }),
      helper.accessor("cardCount", { header: "Cards", sortFn: "basic" }),
      // A design in no set sorts before the rest, as an empty name would.
      helper.accessor((row) => row.sets.join(", "), {
        id: "sets",
        header: "In sets",
        sortFn: "alphanumeric",
      }),
      helper.accessor("version", {
        header: "Version",
        sortFn: "basic",
        cell: (info) => `v${info.getValue()}`,
      }),
      helper.accessor("editedAt", {
        header: "Last edited",
        sortFn: "datetime",
        cell: (info) => <LocalDate value={info.getValue()} />,
      }),
      helper.display({
        id: "actions",
        header: () => <chakra.span srOnly>Actions</chakra.span>,
        cell: ({ row }) => (
          <HStack gap="0" justify="flex-end">
            <IconButtonWithTooltip
              label={`Edit ${row.original.name}`}
              onClick={() => onOpen(row.original.idDeck)}
            >
              <Pencil />
            </IconButtonWithTooltip>
            <DeleteButton
              thing={row.original.name}
              label={`Delete ${row.original.name}`}
              onDelete={() => sa_deleteDeck({ design: true }, row.original.idDeck)}
              onDeleted={() => onDeleted(row.original.idDeck)}
            >
              {row.original.name} and all of its cards will be deleted. Stories that copied it keep
              their copies. This cannot be undone.
            </DeleteButton>
          </HStack>
        ),
      }),
    ]);
  }, [onOpen, onDeleted]);

  const table = useTable({
    features,
    columns,
    data,
    state: { sorting },
    onSortingChange: setSorting,
  });

  const visible = table.getRowModel().rows;

  return (
    <Box>
      <HStack gap="3" mb="4">
        <Input
          type="search"
          aria-label="Search deck designs"
          placeholder="Search name, description or system"
          maxW="sm"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </HStack>

      <Table.ScrollArea borderWidth="1px" rounded="md">
        <Table.Root size="sm" aria-label="Deck designs">
          <Table.Header>
            {table.getHeaderGroups().map((group) => (
              <Table.Row key={group.id}>
                {group.headers.map((header) => {
                  const sorted = header.column.getIsSorted();
                  const canSort = header.column.getCanSort() && header.column.id !== "actions";
                  return (
                    <Table.ColumnHeader
                      key={header.id}
                      aria-sort={
                        sorted === "asc"
                          ? "ascending"
                          : sorted === "desc"
                            ? "descending"
                            : undefined
                      }
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        // A button, so the sort is reachable from the
                        // keyboard; the header cell carries aria-sort.
                        <Button
                          variant="plain"
                          size="xs"
                          px="0"
                          fontWeight="semibold"
                          onClick={header.column.getToggleSortingHandler()}
                        >
                          <table.FlexRender header={header} />
                          {sorted === "asc" ? (
                            <ArrowUp />
                          ) : sorted === "desc" ? (
                            <ArrowDown />
                          ) : (
                            <ArrowUpDown opacity={0.4} />
                          )}
                        </Button>
                      ) : (
                        <table.FlexRender header={header} />
                      )}
                    </Table.ColumnHeader>
                  );
                })}
              </Table.Row>
            ))}
          </Table.Header>
          <Table.Body>
            {visible.map((row) => (
              <Table.Row key={row.id}>
                {row.getAllCells().map((cell) => (
                  <Table.Cell key={cell.id}>
                    <table.FlexRender cell={cell} />
                  </Table.Cell>
                ))}
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Root>
      </Table.ScrollArea>

      {visible.length === 0 && (
        <Text color="fg.muted" mt="4">
          {needle ? "No deck design matches." : "No deck designs yet."}
        </Text>
      )}
    </Box>
  );
}
