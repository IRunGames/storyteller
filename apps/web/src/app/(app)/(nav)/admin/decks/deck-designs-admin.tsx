"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Heading, HStack, Stack, Text } from "@chakra-ui/react";
import { Plus } from "lucide-react";
import { DeleteButton } from "@/components/confirm/delete-button";
import { sa_deleteDeck, type Deck } from "@/components/decks/actions";
import { showDeckInAddress } from "@/components/decks/deck-address";
import { DeckSheet } from "@/components/decks/deck-sheet";
import { DeckDesignsTable, type DesignRow } from "./deck-designs-table";

const DESIGNS = { design: true } as const;

type Props = {
  initial: DesignRow[];
  /** The design an address's ?deck= names, opened as the page opens; null for none. */
  openDeck?: number | null;
};

/**
 * The body of the administrators' Deck designs page: New deck above the
 * table of every design, and the design opened from either in a sheet over
 * the page (DeckSheet), its details open: an empty one from New deck, which
 * stays open on the new design once its details are saved. The rows live
 * here, so a design made, changed or deleted in the sheet, or deleted from
 * its row, shows at once without reloading the list. The open design is
 * kept in the address (?deck=<id>, showDeckInAddress), a new one once its
 * first save gives it an id, so a reload or a link (a system's set links to
 * its designs so) opens it as the page does; closing it takes the ?deck=
 * off again.
 */
export function DeckDesignsAdmin({ initial, openDeck = null }: Props) {
  const [rows, setRows] = useState(initial);
  // The design open in the sheet, by its id, null for a new one not yet
  // saved; and which opening it is, so the sheet is not drawn afresh when a
  // new design's first save gives it an id.
  const [sheet, setSheet] = useState<{ idDeck: number | null; opening: number } | null>(() =>
    openDeck !== null && initial.some((row) => row.idDeck === openDeck)
      ? { idDeck: openDeck, opening: 0 }
      : null,
  );
  const shown = sheet?.idDeck == null ? null : rows.find((row) => row.idDeck === sheet.idDeck);
  // The address follows the sheet; one that named no design loses its ?deck=.
  const shownId = shown?.idDeck ?? null;
  useEffect(() => showDeckInAddress(shownId), [shownId]);

  // Stable, since the table's columns are memoised on it.
  const onDeleted = useCallback(
    (idDeck: number) => setRows((current) => current.filter((row) => row.idDeck !== idDeck)),
    [],
  );
  const onOpen = useCallback(
    (idDeck: number | null) =>
      setSheet((current) => ({ idDeck, opening: (current?.opening ?? 0) + 1 })),
    [],
  );

  /** A design's new self in its row, or a new design's row, keeping the sets it is in. */
  function changed(deck: Deck) {
    setRows((current) =>
      current.some((row) => row.idDeck === deck.idDeck)
        ? current.map((row) => (row.idDeck === deck.idDeck ? { ...deck, sets: row.sets } : row))
        : [...current, { ...deck, sets: [] }],
    );
    setSheet((current) => current && { ...current, idDeck: deck.idDeck });
  }

  const close = () => setSheet(null);

  return (
    <Stack gap="6">
      <HStack justify="space-between" align="flex-start" gap="4">
        <Stack gap="1">
          <Heading size="2xl">Deck designs</Heading>
          <Text color="fg.muted">
            The decks a story copies to play with. A change here reaches no story: each keeps its
            own copy.
          </Text>
        </Stack>
        <Button type="button" size="sm" flexShrink={0} onClick={() => onOpen(null)}>
          <Plus /> New deck
        </Button>
      </HStack>

      <DeckDesignsTable rows={rows} onOpen={onOpen} onDeleted={onDeleted} />

      {sheet && (
        <DeckSheet
          key={sheet.opening}
          owner={DESIGNS}
          deck={shown ?? null}
          detailsOpen
          inSets={shown?.sets ?? []}
          actions={(deck) => (
            <DeleteButton
              trigger="button"
              thing={deck.name}
              label="Delete deck"
              portalled={false}
              onDelete={() => sa_deleteDeck(DESIGNS, deck.idDeck)}
              onDeleted={() => {
                onDeleted(deck.idDeck);
                close();
              }}
            >
              {deck.name} and all of its cards will be deleted. Stories that copied it keep their
              copies. This cannot be undone.
            </DeleteButton>
          )}
          onChanged={changed}
          onClose={close}
        />
      )}
    </Stack>
  );
}
