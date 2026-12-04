"use client";

import { useState, type ReactElement } from "react";
import { chakra, Editable, Heading, HStack, Stack, Text } from "@chakra-ui/react";
import { WithTooltip } from "@/components/buttons/with-tooltip";
import { LAYOUT_LABELS } from "@/lib/hand-schemas";
import type { Hand } from "./actions";
import { sa_saveHand } from "./actions";

type Props = {
  hand: Hand;
  onChanged: (hand: Hand) => void;
};

/**
 * A hand's name, its layout in small print beside it, and its home deck's
 * name as the name's tooltip. Whoever may change the hand edits the name in
 * place: a click turns it into an input, Enter or leaving it saves it
 * (sa_saveHand, with the hand's other settings as they are), and Escape
 * puts it back. A refusal says why under the name and puts the old one
 * back. A hand that follows a hand template keeps the template's name, so
 * its name is not offered for editing.
 */
export function HandName({ hand, onChanged }: Props) {
  const [draft, setDraft] = useState(hand.name);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const homeDeck = hand.decks.find((deck) => deck.idDeck === hand.idDeck);
  const layoutLabel = (LAYOUT_LABELS as Record<string, string>)[hand.layout] ?? hand.layout;
  const editable = hand.canEdit && hand.template === null;

  async function commit(next: string) {
    const name = next.trim();
    if (name === hand.name) {
      setDraft(hand.name);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await sa_saveHand({
        owner: hand.owner,
        idHand: hand.idHand,
        name,
        layout: hand.layout,
        idDeck: hand.idDeck,
        slots: hand.slots,
      });
      if (result.ok) {
        onChanged(result.hand);
        setDraft(result.hand.name);
      } else {
        setError(result.errors.name ?? result.errors.root ?? "The name could not be saved.");
        setDraft(hand.name);
      }
    } catch {
      setError("The name could not be saved. Try again.");
      setDraft(hand.name);
    } finally {
      setSaving(false);
    }
  }

  // The deck's name on hover over the name; none for a hand with no home deck.
  const withDeck = (name: ReactElement) =>
    homeDeck ? <WithTooltip tooltip={homeDeck.name}>{name}</WithTooltip> : name;

  return (
    <Stack gap="0">
      <HStack gap="2" align="baseline" wrap="wrap">
        <Heading as="h3" size="md">
          {editable ? (
            <Editable.Root
              as="span"
              display="inline-flex"
              value={draft}
              onValueChange={(details) => setDraft(details.value)}
              onValueCommit={(details) => void commit(details.value)}
              onValueRevert={() => setDraft(hand.name)}
              disabled={saving}
              submitMode="both"
              activationMode="click"
            >
              {withDeck(<Editable.Preview />)}
              <Editable.Input aria-label="Hand name" minW="12rem" />
            </Editable.Root>
          ) : (
            withDeck(<chakra.span>{hand.name}</chakra.span>)
          )}
        </Heading>
        <Text as="span" textStyle="xs" color="fg.muted">
          {layoutLabel}
        </Text>
      </HStack>
      {error && (
        <Text role="alert" textStyle="sm" color="fg.error">
          {error}
        </Text>
      )}
    </Stack>
  );
}
