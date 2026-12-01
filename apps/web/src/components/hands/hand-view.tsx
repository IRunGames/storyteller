"use client";

import { useState } from "react";
import { Button, Heading, HStack, Stack, Text } from "@chakra-ui/react";
import { Settings } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { DeleteButton } from "@/components/confirm/delete-button";
import { FormError } from "@/components/forms/form-error";
import type { Hand } from "./actions";
import { LAYOUT_LABELS } from "@/lib/hand-schemas";
import { groupHandCards } from "@/lib/hands";
import { DrawDialog } from "./draw-dialog";
import { HandCardView } from "./hand-card";
import { HandSettingsDialog } from "./hand-settings-dialog";
import { BlockLayout } from "./layouts/block";
import { BlockVerticalLayout } from "./layouts/block-vertical";
import { GridLayout } from "./layouts/grid";
import type { LayoutProps } from "./layouts/layout-props";
import { StackLayout } from "./layouts/stack";
import { PickDialog } from "./pick-dialog";
import { sa_deleteHand, sa_setHandState, sa_untapHand } from "./actions";

type Props = {
  hand: Hand;
  idStory: number;
  onChanged: (hand: Hand) => void;
  onDeleted: (idHand: number) => void;
};

/**
 * One hand: its name, layout and home deck, a toolbar (Draw, Pick, Untap all,
 * settings, delete) for whoever may change it, and its cards in its layout.
 * Every action hands back the whole hand, which goes up through onChanged.
 */
export function HandView({ hand, idStory, onChanged, onDeleted }: Props) {
  const [dialog, setDialog] = useState<"draw" | "pick" | "settings" | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  const homeDeck = hand.decks.find((deck) => deck.idDeck === hand.idDeck);
  const groups = groupHandCards(hand.cards, hand.decks, hand.idDeck);
  const layoutLabel =
    (LAYOUT_LABELS as Record<string, string>)[hand.layout] ?? hand.layout;
  const anyTapped = hand.cards.some((card) => card.isTapped);

  async function run(
    action: () => Promise<
      { ok: true; hand: Hand } | { ok: false; error: string }
    >,
  ) {
    setError(null);
    try {
      const result = await action();
      if (result.ok) onChanged(result.hand);
      else setError(result.error);
    } catch {
      setError("That could not be done. Try again.");
    }
  }

  const layoutProps: LayoutProps = {
    groups,
    homeDeck: hand.idDeck,
    renderCard: (card, deck) => (
      <HandCardView
        card={card}
        deck={deck}
        canEdit={hand.canEdit}
        onChanged={onChanged}
      />
    ),
  };

  return (
    <Stack gap="3" aria-label={hand.name} role="group">
      <HStack justify="space-between" align="flex-start" wrap="wrap" gap="2">
        <Stack gap="0">
          <Heading as="h3" size="md">
            {hand.name}
          </Heading>
          <Text textStyle="sm" color="fg.muted">
            {layoutLabel}
            {homeDeck ? ` · ${homeDeck.name}` : ""}
          </Text>
        </Stack>
        {hand.canEdit && (
          <HStack gap="1" wrap="wrap">
            {hand.idDeck !== null && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => setDialog("draw")}
              >
                Draw
              </Button>
            )}
            <Button
              size="xs"
              variant="outline"
              onClick={() => setDialog("pick")}
            >
              Pick…
            </Button>
            {anyTapped && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => run(() => sa_untapHand(hand.idHand))}
              >
                Untap all
              </Button>
            )}
            <IconButtonWithTooltip
              label="Hand settings"
              onClick={() => setDialog("settings")}
            >
              <Settings />
            </IconButtonWithTooltip>
            <DeleteButton
              thing={hand.name}
              label="Delete hand"
              onDelete={() => sa_deleteHand(hand.idHand)}
              onDeleted={() => onDeleted(hand.idHand)}
            >
              Its cards go back to their decks.
            </DeleteButton>
          </HStack>
        )}
      </HStack>
      <FormError message={error} size="sm" />
      {hand.cards.length === 0 && (
        <Text color="fg.muted">No cards in this hand.</Text>
      )}
      {hand.cards.length > 0 && (
        <Layout
          hand={hand}
          {...layoutProps}
          onToggle={
            hand.canEdit
              ? () =>
                  run(() =>
                    sa_setHandState(
                      hand.idHand,
                      hand.state === "open" ? "closed" : "open",
                    ),
                  )
              : undefined
          }
        />
      )}
      {dialog === "draw" && hand.idDeck !== null && (
        <DrawDialog
          hand={hand}
          idDeck={hand.idDeck}
          onChanged={onChanged}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "pick" && (
        <PickDialog
          hand={hand}
          onPicked={onChanged}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "settings" && (
        <HandSettingsDialog
          idStory={idStory}
          owner={hand.owner}
          hand={hand}
          onSaved={onChanged}
          onClose={() => setDialog(null)}
        />
      )}
    </Stack>
  );
}

function Layout({
  hand,
  onToggle,
  ...props
}: LayoutProps & { hand: Hand; onToggle?: () => void }) {
  switch (hand.layout) {
    case "block":
      return <BlockLayout {...props} />;
    case "block-vertical":
      return <BlockVerticalLayout {...props} />;
    case "stack":
      return (
        <StackLayout
          {...props}
          open={hand.state === "open"}
          onToggle={onToggle}
        />
      );
    default:
      return <GridLayout {...props} />;
  }
}
