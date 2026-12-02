"use client";

import { useEffect, useId, useState } from "react";
import { Button, Dialog, Portal, Stack, Text } from "@chakra-ui/react";
import { FormError } from "@/components/forms/form-error";
import { toaster } from "@/components/ui/toaster";
import { LAYOUT_LABELS, OFFERED_LAYOUTS, type HandLayout } from "@/lib/hand-schemas";
import {
  sa_addHandFromTemplate,
  sa_listHandTemplateChoices,
  type Hand,
  type TemplateChoice,
} from "./actions";

type Props = {
  owner: { idElement: number };
  /** The hand was made, with its starting cards dealt. */
  onAdded: (hand: Hand) => void;
  onClose: () => void;
};

const layoutLabel = (layout: HandLayout) =>
  (OFFERED_LAYOUTS as readonly string[]).includes(layout)
    ? LAYOUT_LABELS[layout as (typeof OFFERED_LAYOUTS)[number]]
    : layout;

/** One template as its button words it: its name, its layout, and the cards it starts with. */
function templateLine(template: TemplateChoice["templates"][number]) {
  const draws =
    template.startingDraw > 0
      ? ` · starts with ${template.startingDraw} ${template.startingDraw === 1 ? "card" : "cards"}`
      : "";
  return `${template.name} · ${layoutLabel(template.layout)}${draws}`;
}

/** A deck's heading and its templates under it, as one named group of buttons. */
function DeckGroup({
  choice,
  busy,
  onChoose,
}: {
  choice: TemplateChoice;
  busy: boolean;
  onChoose: (idHandTemplate: number) => void;
}) {
  const headingId = useId();
  return (
    <Stack gap="1" role="group" aria-labelledby={headingId}>
      <Text id={headingId} fontWeight="semibold">
        {choice.deckName}
      </Text>
      {choice.templates.map((template) => (
        <Button
          key={template.idHandTemplate}
          type="button"
          variant="ghost"
          justifyContent="flex-start"
          disabled={busy}
          onClick={() => onChoose(template.idHandTemplate)}
        >
          {templateLine(template)}
        </Button>
      ))}
    </Stack>
  );
}

/**
 * Give an element a hand from a template: the hand templates its story's
 * decks hold, by deck, leaving out those it has a hand of already. A choice
 * is the whole question, so pressing one makes the hand at once and deals
 * its starting cards (sa_addHandFromTemplate); the dialog then closes and
 * the hand joins the element's list. A deck that ran short says how many it
 * could not deal. A refusal stays in the dialog. Mounted when opened and
 * unmounted when closed.
 */
export function AddHandFromTemplateDialog({ owner, onAdded, onClose }: Props) {
  const [choices, setChoices] = useState<TemplateChoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const idElement = owner.idElement;

  useEffect(() => {
    let current = true;
    sa_listHandTemplateChoices({ idElement })
      .then((loaded) => {
        if (!current) return;
        setChoices(loaded ?? []);
        if (loaded === null) setError("The hand templates could not be read.");
      })
      .catch(() => {
        if (current) setError("The hand templates could not be read. Try again.");
      });
    return () => {
      current = false;
    };
  }, [idElement]);

  async function add(idHandTemplate: number) {
    setBusy(true);
    setError(null);
    try {
      const result = await sa_addHandFromTemplate({ idElement }, idHandTemplate);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onAdded(result.hand);
      onClose();
      toaster.create({
        title:
          result.short > 0
            ? `${result.hand.name} made; the deck ran short by ${result.short} ${result.short === 1 ? "card" : "cards"}.`
            : `${result.hand.name} made.`,
        type: "success",
      });
    } catch {
      setError("The hand could not be made. Try again.");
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
              <Dialog.Title>Hand from a template</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              <Stack gap="5">
                <FormError message={error} size="sm" />
                {choices === null && !error && (
                  <Text textStyle="sm" color="fg.muted">
                    Loading the hand templates…
                  </Text>
                )}
                {choices?.length === 0 && (
                  <Text textStyle="sm" color="fg.muted">
                    No deck of this story has a hand template this element has not been given.
                  </Text>
                )}
                {choices?.map((choice) => (
                  <DeckGroup
                    key={choice.idDeck}
                    choice={choice}
                    busy={busy}
                    onChoose={(id) => void add(id)}
                  />
                ))}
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
