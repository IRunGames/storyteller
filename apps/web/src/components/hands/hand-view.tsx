"use client";

import { useState } from "react";
import { Button, HStack, Stack, Text } from "@chakra-ui/react";
import { ChevronsDownUp, ChevronsUpDown, Settings } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { DeleteButton } from "@/components/confirm/delete-button";
import { FormError } from "@/components/forms/form-error";
import type { Hand } from "./actions";
import { missingNeeds, type RollFrom } from "@/lib/card-rolls";
import { groupHandCards } from "@/lib/hands";
import { DrawDialog } from "./draw-dialog";
import { HandCardView } from "./hand-card";
import { HandName } from "./hand-name";
import { HandSettingsDialog } from "./hand-settings-dialog";
import { BlockLayout } from "./layouts/block";
import { BlockVerticalLayout } from "./layouts/block-vertical";
import { GridLayout } from "./layouts/grid";
import type { LayoutProps } from "./layouts/layout-props";
import { CharacterLayout } from "./layouts/character";
import { CurrentLayout } from "./layouts/current";
import { SelectLayout } from "./layouts/select";
import { StackLayout } from "./layouts/stack";
import { TrackLayout } from "./layouts/track";
import { PickDialog } from "./pick-dialog";
import {
  sa_deleteHand,
  sa_setCardSelected,
  sa_setCardSlot,
  sa_setHandState,
  sa_stepTrack,
  sa_untapHand,
} from "./actions";

type Props = {
  hand: Hand;
  idStory: number;
  onChanged: (hand: Hand) => void;
  onDeleted: (idHand: number) => void;
  /** Where the table rolls the cards' rolls from; without it they are listed as text. */
  rollFrom?: RollFrom;
  /** The stat blocks the holder carries; with it, a hand says which of its decks' needs are missing. */
  carried?: string[];
  /** A Grid hand opens on its titles rather than its cards: the run page's panel. */
  startTitlesOnly?: boolean;
};

/**
 * One hand: its name (HandName: editable in place, its layout beside it and
 * its home deck as its tooltip), a toolbar (Draw, Pick, Untap all,
 * settings, delete) for whoever may change it, and its cards in its layout.
 * Every action hands back the whole hand, which goes up through onChanged.
 * A Grid hand's cards are drawn close (HandCardView's tight), and a button
 * before the toolbar, for anyone, folds them to their titles under their
 * headings and opens them again; the hand opens on its cards, or on its
 * titles where `startTitlesOnly` asks.
 */
export function HandView({
  hand,
  idStory,
  onChanged,
  onDeleted,
  rollFrom,
  carried,
  startTitlesOnly = false,
}: Props) {
  const [dialog, setDialog] = useState<"draw" | "pick" | "settings" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [titlesOnly, setTitlesOnly] = useState(startTitlesOnly);
  const isGrid = hand.layout === "grid";

  const groups = groupHandCards(hand.cards, hand.decks, hand.idDeck);
  const needs = carried ? missingNeeds(hand.decks, carried) : [];
  const anyTapped = hand.cards.some((card) => card.isTapped);

  async function run(
    action: () => Promise<{ ok: true; hand: Hand } | { ok: false; error: string }>,
  ): Promise<void> {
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
    renderCard: (card, deck, extra) => (
      <HandCardView
        card={card}
        deck={deck}
        canEdit={hand.canEdit}
        onChanged={onChanged}
        extra={extra}
        rollFrom={rollFrom}
        tight={isGrid}
      />
    ),
  };

  return (
    <Stack gap="3" aria-label={hand.name} role="group">
      <HStack justify="space-between" align="flex-start" wrap="wrap" gap="2">
        <Stack gap="0">
          {/* Keyed by the name, so a name changed elsewhere (its template's)
              is the one it edits from. */}
          <HandName key={hand.name} hand={hand} onChanged={onChanged} />
          {needs.length > 0 && (
            <Text textStyle="sm" color="fg.muted">
              {`Needs: ${needs.join(", ")}`}
            </Text>
          )}
        </Stack>
        <HStack gap="1" wrap="wrap">
          {isGrid && hand.cards.length > 0 && (
            <IconButtonWithTooltip
              label={titlesOnly ? "Show the cards" : "Show the titles only"}
              onClick={() => setTitlesOnly((was) => !was)}
            >
              {titlesOnly ? <ChevronsUpDown /> : <ChevronsDownUp />}
            </IconButtonWithTooltip>
          )}
          {hand.canEdit && (
            <>
              {/* From any of the story's decks, the home deck first. */}
              <Button size="xs" variant="outline" onClick={() => setDialog("draw")}>
                Draw
              </Button>
              <Button size="xs" variant="outline" onClick={() => setDialog("pick")}>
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
              <IconButtonWithTooltip label="Hand settings" onClick={() => setDialog("settings")}>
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
            </>
          )}
        </HStack>
      </HStack>
      <FormError message={error} size="sm" />
      {hand.cards.length === 0 && <Text color="fg.muted">No cards in this hand.</Text>}
      {(hand.cards.length > 0 || (hand.layout === "character" && hand.slots.length > 0)) && (
        <Layout
          hand={hand}
          {...layoutProps}
          titlesOnly={titlesOnly}
          onSelect={
            hand.canEdit
              ? (idCard, selected) => run(() => sa_setCardSelected(idCard, selected))
              : undefined
          }
          onSlot={
            hand.canEdit ? (idCard, slot) => run(() => sa_setCardSlot(idCard, slot)) : undefined
          }
          onStep={hand.canEdit ? (delta) => run(() => sa_stepTrack(hand.idHand, delta)) : undefined}
          onToggle={
            hand.canEdit
              ? () =>
                  run(() => sa_setHandState(hand.idHand, hand.state === "open" ? "closed" : "open"))
              : undefined
          }
        />
      )}
      {dialog === "draw" && (
        <DrawDialog hand={hand} onChanged={onChanged} onClose={() => setDialog(null)} />
      )}
      {dialog === "pick" && (
        <PickDialog hand={hand} onPicked={onChanged} onClose={() => setDialog(null)} />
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
  onSelect,
  onSlot,
  onStep,
  titlesOnly,
  ...props
}: LayoutProps & {
  hand: Hand;
  /** A Grid hand's cards as their titles alone. */
  titlesOnly: boolean;
  onToggle?: () => void;
  onSelect?: (idCard: number, selected: boolean) => Promise<void>;
  onSlot?: (idCard: number, slot: string | null) => Promise<void>;
  onStep?: (delta: -1 | 1) => Promise<void>;
}) {
  switch (hand.layout) {
    case "block":
      return <BlockLayout {...props} />;
    case "block-vertical":
      return <BlockVerticalLayout {...props} />;
    case "stack":
      return <StackLayout {...props} open={hand.state === "open"} onToggle={onToggle} />;
    case "select":
      return <SelectLayout {...props} onSelect={onSelect} />;
    case "track":
      return <TrackLayout {...props} onStep={onStep} />;
    case "current":
      return <CurrentLayout {...props} onSelect={onSelect} />;
    case "character":
      return <CharacterLayout {...props} slots={hand.slots} onSlot={onSlot} />;
    default:
      return <GridLayout {...props} titlesOnly={titlesOnly} />;
  }
}
