"use client";

import { useEffect, useState } from "react";
import { Heading, HStack, Stack, Text } from "@chakra-ui/react";
import { LayoutTemplate, Plus } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import type { Hand } from "./actions";
import type { RollFrom } from "@/lib/card-rolls";
import type { HandOwner } from "@/lib/hand-schemas";
import { sa_listHands } from "./actions";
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
   * Whether an owner with no hands yet may be given one; false for a scene
   * element in a complete scene. An owner with hands is judged by them.
   */
  canAdd?: boolean;
  /** Where the table rolls the cards' rolls from; without it they are listed as text. */
  rollFrom?: RollFrom;
};

/**
 * An owner's hands, each a HandView, with New hand, and for an element From
 * template (a hand made from one of its story's hand templates, which
 * follows it; a scene element is not given those). The list is kept here
 * from what each action returns; nothing is shown until it has loaded, and
 * nothing when it cannot be read.
 */
export function HandsSection({
  idStory,
  owner,
  heading,
  headingLevel,
  canAdd = true,
  rollFrom,
}: Props) {
  const ownerKey = JSON.stringify(owner);
  const [loaded, setLoaded] = useState<{
    key: string;
    hands: Hand[] | null;
  } | null>(null);
  const [held, setHeld] = useState<{
    key: string;
    carried: string[] | null;
  } | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [isPicking, setIsPicking] = useState(false);

  useEffect(() => {
    let current = true;
    sa_listHands(JSON.parse(ownerKey) as HandOwner)
      .then((hands) => {
        if (current) setLoaded({ key: ownerKey, hands });
      })
      .catch(() => {
        if (current) setLoaded({ key: ownerKey, hands: null });
      });
    return () => {
      current = false;
    };
  }, [ownerKey]);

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
  const hands = loaded?.key === ownerKey ? loaded.hands : null;
  if (!hands) return null;

  function update(change: (list: Hand[]) => Hand[]) {
    setLoaded((state) => (state && state.hands ? { ...state, hands: change(state.hands) } : state));
  }

  const canChange = hands.some((hand) => hand.canEdit) || (hands.length === 0 && canAdd);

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
        {canChange && (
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
        )}
      </HStack>
      {hands.length === 0 && (
        <Text textStyle="xs" color="fg.muted">
          No hands yet.
        </Text>
      )}
      {hands.map((hand) => (
        <HandView
          key={hand.idHand}
          hand={hand}
          idStory={idStory}
          rollFrom={rollFrom}
          carried={carried ?? undefined}
          onChanged={(next) =>
            update((list) => list.map((one) => (one.idHand === next.idHand ? next : one)))
          }
          onDeleted={(idHand) => update((list) => list.filter((one) => one.idHand !== idHand))}
        />
      ))}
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
    </Stack>
  );
}
