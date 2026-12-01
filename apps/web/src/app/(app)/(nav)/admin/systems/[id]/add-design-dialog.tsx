"use client";

import { useEffect, useState } from "react";
import { Button, Dialog, Portal, Stack, Text } from "@chakra-ui/react";
import { FormError } from "@/components/forms/form-error";
import { sa_listDesigns, type DesignChoice } from "@/components/decks/actions";
import { sa_addToSystemSet } from "@/components/decks/system-set-actions";
import { designLabel } from "@/lib/decks";

type Props = {
  idSystem: number;
  /** The designs the set holds now, which are not offered again. */
  inSet: number[];
  /** A design went into the set. */
  onAdded: () => void;
  onClose: () => void;
};

/**
 * Add design, on a system's page: the designs not in the system's set, each
 * with its version and card count, read when the dialog opens so a design
 * made a moment ago in Admin → Decks is among them. A choice is the whole
 * question, so pressing one puts it in the set at once; the dialog then
 * closes and the set shows it. A refusal stays in the dialog. Mounted when
 * opened and unmounted when closed.
 */
export function AddDesignDialog({ idSystem, inSet, onAdded, onClose }: Props) {
  const [designs, setDesigns] = useState<DesignChoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    sa_listDesigns()
      .then((all) => {
        if (current) setDesigns(all);
      })
      .catch(() => {
        if (current) setError("The designs could not be read. Try again.");
      });
    return () => {
      current = false;
    };
  }, []);

  const offered = (designs ?? []).filter(
    (design) => !inSet.includes(design.idDeckStock),
  );

  async function add(idDeckStock: number) {
    setBusy(true);
    setError(null);
    try {
      const result = await sa_addToSystemSet(idSystem, idDeckStock);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onAdded();
      onClose();
    } catch {
      setError("The design could not be added. Try again.");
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
              <Dialog.Title>Add design</Dialog.Title>
            </Dialog.Header>
            <Dialog.Body>
              <Stack gap="1">
                <FormError message={error} size="sm" />
                {designs === null && !error && (
                  <Text textStyle="sm" color="fg.muted">
                    Loading the designs…
                  </Text>
                )}
                {designs !== null && offered.length === 0 && (
                  <Text textStyle="sm" color="fg.muted">
                    {designs.length === 0
                      ? "There are no deck designs yet."
                      : "Every design is in this set already."}
                  </Text>
                )}
                {offered.map((design) => (
                  <Button
                    key={design.idDeckStock}
                    type="button"
                    variant="ghost"
                    justifyContent="flex-start"
                    disabled={busy}
                    onClick={() => void add(design.idDeckStock)}
                  >
                    {designLabel(design)}
                  </Button>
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
