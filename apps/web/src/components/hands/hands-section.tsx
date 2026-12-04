"use client";

import { useEffect, useState } from "react";
import { Heading, HStack, Stack, Text } from "@chakra-ui/react";
import { LayoutTemplate, Plus } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { CollapsibleCard } from "@/components/page-cards/collapsible-card";
import type { RollFrom } from "@/lib/card-rolls";
import type { HandOwner } from "@/lib/hand-schemas";
import { useHandsOf, type LoadedHands } from "./use-hands";
import { AddHandFromTemplateDialog } from "./add-hand-from-template-dialog";
import { HandSettingsDialog } from "./hand-settings-dialog";
import { HandView } from "./hand-view";
import { sa_heldStatBlocks } from "./roll-actions";

type Props = {
  idStory: number;
  owner: HandOwner;
  heading: string;
  headingLevel: 2 | 3;
  /**
   * The section as a card of a page of cards (CollapsibleCard), as an
   * element's edit page has it: the card and its title are drawn at once,
   * the hands when they have loaded, and a hands list that cannot be read is
   * said so. The card folds to its title, its New hand and From template
   * with it.
   */
  card?: boolean;
  /**
   * Whether an owner with no hands yet may be given one; false for a scene
   * element in a complete scene. An owner with hands is judged by them.
   */
  canAdd?: boolean;
  /** Where the table rolls the cards' rolls from; without it they are listed as text. */
  rollFrom?: RollFrom;
  /** Each Grid hand opens on its titles rather than its cards (HandView). */
  startTitlesOnly?: boolean;
  /**
   * The owner's hands as a caller read them (useHandsOf), where it counts
   * them too (ElementHands); left out, the section reads its own.
   */
  loaded?: LoadedHands;
};

/**
 * An owner's hands, each a HandView, with New hand, and for an element From
 * template (a hand made from one of its story's hand templates, which
 * follows it; a scene element is not given those). The list is read here
 * (useHandsOf), or by the caller that hands it over (`loaded`), and kept
 * from what each action returns; nothing is shown until it has loaded, and
 * nothing when it cannot be read, except as a card (`card`).
 */
export function HandsSection({
  idStory,
  owner,
  heading,
  headingLevel,
  card = false,
  canAdd = true,
  rollFrom,
  startTitlesOnly = false,
  loaded,
}: Props) {
  const handsOf = useHandsOf(loaded ? [] : [owner]);
  const { hands: list, update } = loaded ?? handsOf(owner);
  const [held, setHeld] = useState<{
    key: string;
    carried: string[] | null;
  } | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [isPicking, setIsPicking] = useState(false);

  // What the holder carries, read once beside the hands; a failure or a null
  // says nothing, so no note is drawn.
  const heldKey = JSON.stringify([owner, rollFrom ?? {}]);
  useEffect(() => {
    let current = true;
    const [heldOwner, heldFrom] = JSON.parse(heldKey) as [HandOwner, RollFrom];
    sa_heldStatBlocks(heldOwner, heldFrom)
      .then((carried) => {
        if (current) setHeld({ key: heldKey, carried });
      })
      .catch(() => {
        if (current) setHeld({ key: heldKey, carried: null });
      });
    return () => {
      current = false;
    };
  }, [heldKey]);

  const carried = held?.key === heldKey ? held.carried : null;
  const hands = list ?? null;
  const failed = list === null;

  if (!hands && !card) return null;

  const canChange =
    !!hands && (hands.some((hand) => hand.canEdit) || (hands.length === 0 && canAdd));

  const actions = canChange && (
    <HStack gap="1">
      {"idElement" in owner && (
        <IconButtonWithTooltip label="From template" onClick={() => setIsPicking(true)}>
          <LayoutTemplate />
        </IconButtonWithTooltip>
      )}
      <IconButtonWithTooltip label="New hand" onClick={() => setIsAdding(true)}>
        <Plus />
      </IconButtonWithTooltip>
    </HStack>
  );

  const body = (
    <>
      {failed && (
        <Text textStyle="xs" color="fg.muted">
          The hands could not be read.
        </Text>
      )}
      {hands?.length === 0 && (
        <Text textStyle="xs" color="fg.muted">
          No hands yet.
        </Text>
      )}
      {hands?.map((hand) => (
        <HandView
          key={hand.idHand}
          hand={hand}
          idStory={idStory}
          rollFrom={rollFrom}
          carried={carried ?? undefined}
          startTitlesOnly={startTitlesOnly}
          onChanged={(next) =>
            update((list) => list.map((one) => (one.idHand === next.idHand ? next : one)))
          }
          onDeleted={(idHand) => update((list) => list.filter((one) => one.idHand !== idHand))}
        />
      ))}
    </>
  );

  const dialogs = (
    <>
      {isAdding && (
        <HandSettingsDialog
          idStory={idStory}
          owner={owner}
          onSaved={(hand) => update((list) => [...list, hand])}
          onClose={() => setIsAdding(false)}
        />
      )}
      {isPicking && "idElement" in owner && (
        <AddHandFromTemplateDialog
          owner={owner}
          onAdded={(hand) => update((list) => [...list, hand])}
          onClose={() => setIsPicking(false)}
        />
      )}
    </>
  );

  if (card) {
    return (
      <>
        <CollapsibleCard title={heading} gap="2" actions={actions}>
          {body}
        </CollapsibleCard>
        {dialogs}
      </>
    );
  }
  return (
    <Stack gap="2">
      <HStack gap="1" justify="space-between">
        {headingLevel === 2 ? (
          <Heading as="h2" size="md">
            {heading}
          </Heading>
        ) : (
          <Heading as="h3" textStyle="sm" fontWeight="medium">
            {heading}
          </Heading>
        )}
        {actions}
      </HStack>
      {body}
      {dialogs}
    </Stack>
  );
}
