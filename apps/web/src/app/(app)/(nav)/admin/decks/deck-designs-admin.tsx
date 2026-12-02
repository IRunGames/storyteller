"use client";

import { useCallback, useState } from "react";
import NextLink from "next/link";
import { Button, Heading, HStack, Stack, Text } from "@chakra-ui/react";
import { Plus } from "lucide-react";
import { DeckDesignsTable, type DesignRow } from "./deck-designs-table";

/**
 * The body of the administrators' Deck designs page: New deck, which opens
 * an empty design's page, above the table of every design. The rows live
 * here so a deleted design goes at once without reloading the list; a design
 * is made and changed on its own page, which the table's links lead to.
 */
export function DeckDesignsAdmin({ initial }: { initial: DesignRow[] }) {
  const [rows, setRows] = useState(initial);

  // Stable, since the table's columns are memoised on it.
  const onDeleted = useCallback(
    (idDeck: number) => setRows((current) => current.filter((row) => row.idDeck !== idDeck)),
    [],
  );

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
        <Button asChild size="sm" flexShrink={0}>
          <NextLink href="/admin/decks/new">
            <Plus /> New deck
          </NextLink>
        </Button>
      </HStack>

      <DeckDesignsTable rows={rows} onDeleted={onDeleted} />
    </Stack>
  );
}
