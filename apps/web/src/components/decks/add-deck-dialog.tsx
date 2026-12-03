"use client";

import { useId, useState } from "react";
import { Button, Dialog, Portal, Stack, Text } from "@chakra-ui/react";
import { FormError } from "@/components/forms/form-error";
import { designLabel } from "@/lib/decks";
import { sa_addDeck, type DesignChoice } from "./actions";

/**
 * What Add a deck offers a story: every design, and the story's system (its
 * id and how it is named, or null for a story with none), whose set is
 * listed first.
 */
export type DeckChoices = {
  idSystem: number | null;
  systemLabel: string | null;
  designs: DesignChoice[];
};

type Props = DeckChoices & {
  idStory: number;
  /**
   * Only the designs handed in, as the story's system's set, under its
   * heading: no blank deck and no other designs. The story page's Decks card
   * offers this; the Decks page offers everything.
   */
  systemOnly?: boolean;
  /** The deck was made; the editor opens it. */
  onAdded: (idDeck: number) => void;
  onClose: () => void;
};

/** A heading and the designs under it, as one named group of buttons. */
function DesignGroup({
  heading,
  designs,
  busy,
  onChoose,
}: {
  heading: string;
  designs: DesignChoice[];
  busy: boolean;
  onChoose: (idDeckDesign: number) => void;
}) {
  const headingId = useId();
  if (designs.length === 0) return null;
  return (
    <Stack gap="1" role="group" aria-labelledby={headingId}>
      <Text id={headingId} fontWeight="semibold">
        {heading}
      </Text>
      {designs.map((design) => (
        <Button
          key={design.idDeckDesign}
          type="button"
          variant="ghost"
          justifyContent="flex-start"
          disabled={busy}
          onClick={() => onChoose(design.idDeckDesign)}
        >
          {designLabel(design)}
        </Button>
      ))}
    </Stack>
  );
}

/**
 * Add a deck, on a story's Decks page: a blank deck, or a copy of a design,
 * the story's system's set first under "<System>'s decks" and every other
 * design under "All designs", each with its version and card count. A choice
 * is the whole question, so pressing one makes the deck at once
 * (sa_addDeck); the dialog then closes and the editor opens the new deck,
 * which is what shows it worked. A refusal stays in the dialog. Mounted when
 * opened and unmounted when closed. With `systemOnly` it offers the system's
 * set alone, every design handed in being one of it.
 */
export function AddDeckDialog({
  idStory,
  idSystem,
  systemLabel,
  designs,
  systemOnly = false,
  onAdded,
  onClose,
}: Props) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inSet = (design: DesignChoice) =>
    systemOnly || (idSystem !== null && design.systemIds.includes(idSystem));
  const ofSystem = designs.filter(inSet);
  const others = designs.filter((design) => !inSet(design));

  async function add(idDeckDesign: number | null) {
    setBusy(true);
    setError(null);
    try {
      const result = await sa_addDeck(idStory, idDeckDesign);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onAdded(result.idDeck);
      onClose();
    } catch {
      setError("The deck could not be added. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root
      open
      onOpenChange={(details) => !details.open && onClose()}
      scrollBehavior="inside"
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header>
              <Dialog.Title>Add a deck</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              <Stack gap="5">
                <FormError message={error} size="sm" />
                {!systemOnly && (
                  <Button
                    type="button"
                    variant="outline"
                    justifyContent="flex-start"
                    h="auto"
                    py="2"
                    disabled={busy}
                    onClick={() => void add(null)}
                  >
                    <Stack gap="0" align="start">
                      <Text>Blank deck</Text>
                      <Text textStyle="xs" fontWeight="normal" color="fg.muted">
                        A new deck with no cards, to make from nothing.
                      </Text>
                    </Stack>
                  </Button>
                )}
                {systemLabel !== null && (
                  <DesignGroup
                    heading={`${systemLabel}'s decks`}
                    designs={ofSystem}
                    busy={busy}
                    onChoose={(id) => void add(id)}
                  />
                )}
                {!systemOnly && (
                  <DesignGroup
                    heading="All designs"
                    designs={systemLabel !== null ? others : designs}
                    busy={busy}
                    onChoose={(id) => void add(id)}
                  />
                )}
              </Stack>
            </Dialog.Body>
            <Dialog.Footer>
              <Dialog.ActionTrigger asChild>
                <Button type="button" variant="outline" disabled={busy}>
                  Cancel
                </Button>
              </Dialog.ActionTrigger>
            </Dialog.Footer>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
