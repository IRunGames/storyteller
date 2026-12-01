"use client";

import { useId, useState } from "react";
import { Button, Card, Heading, HStack, Stack, Text } from "@chakra-ui/react";
import { Import, RefreshCw } from "lucide-react";
import { FormError } from "@/components/forms/form-error";
import {
  sa_getStorySystemDecks,
  type StorySystemDecks,
} from "@/components/stories/actions";
import { designLabel } from "@/lib/decks";
import { sa_addDeck } from "./actions";
import { UpdateDeckDialog } from "./update-deck-dialog";

type SystemDesign = StorySystemDecks["designs"][number];
type Copy = SystemDesign["copies"][number];

/**
 * One design of the set: its name, version and cards, Import, and the
 * story's copies of it, each with the version it was copied from (or last
 * updated to) and Update once the design is past it.
 */
function DesignRow({
  entry,
  busy,
  onImport,
  onUpdate,
}: {
  entry: SystemDesign;
  busy: boolean;
  onImport: () => void;
  onUpdate: (copy: Copy) => void;
}) {
  const { design, copies } = entry;
  const labelId = useId();
  return (
    <Stack gap="2" role="group" aria-labelledby={labelId}>
      <HStack justify="space-between" gap="3">
        <Text id={labelId} fontWeight="semibold">
          {designLabel(design)}
        </Text>
        <Button
          type="button"
          size="xs"
          variant="outline"
          aria-label={`Import ${design.name}`}
          disabled={busy}
          onClick={onImport}
        >
          <Import /> Import
        </Button>
      </HStack>
      {copies.length === 0 ? (
        <Text textStyle="sm" color="fg.muted">
          This story has no copy of it yet.
        </Text>
      ) : (
        <Stack as="ul" gap="1" ps="4">
          {copies.map((copy) => (
            <HStack as="li" key={copy.idDeck} justify="space-between" gap="3">
              <Text textStyle="sm">
                {copy.name} · copied from v{copy.copiedVersion}
              </Text>
              {copy.copiedVersion < design.version && (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  aria-label={`Update ${copy.name}`}
                  disabled={busy}
                  onClick={() => onUpdate(copy)}
                >
                  <RefreshCw /> Update
                </Button>
              )}
            </HStack>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

/**
 * The Edit story page's section for the story's system's decks: each design
 * in the system's set, with its version and card count, and the story's
 * copies of it. Import adds another copy (sa_addDeck); Update opens the
 * Update dialog for a copy whose design has moved past the version it was
 * copied from. After either the section is read again
 * (sa_getStorySystemDecks), which is what shows it worked. A story with no
 * system, or a system whose set is empty, says so. The copies are edited on
 * the story's Decks page.
 */
export function SystemDecksSection({
  idStory,
  data: initial,
}: {
  idStory: number;
  data: StorySystemDecks;
}) {
  const [data, setData] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [updating, setUpdating] = useState<{
    copy: Copy;
    designName: string;
  } | null>(null);
  const headingId = useId();

  async function reread() {
    try {
      const fresh = await sa_getStorySystemDecks(idStory);
      if (!fresh) throw new Error("no story");
      setData(fresh);
    } catch {
      setError("The decks could not be read again. Reload the page.");
    }
  }

  async function importDesign(idDeckStock: number, name: string) {
    setBusy(true);
    setError(null);
    try {
      const result = await sa_addDeck(idStory, idDeckStock);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      await reread();
    } catch {
      setError(`${name} could not be imported. Try again.`);
    } finally {
      setBusy(false);
    }
  }

  const { systemLabel, designs } = data;
  return (
    <Card.Root as="section" aria-labelledby={headingId}>
      <Card.Header>
        <Stack gap="1">
          <Heading id={headingId} size="md">
            {systemLabel === null
              ? "The system's decks"
              : `${systemLabel}'s decks`}
          </Heading>
          {designs.length > 0 && (
            <Text textStyle="sm" color="fg.muted">
              A new story of {systemLabel} gets a copy of each. Import adds
              another copy to this story; Update takes what a design changed
              since its copy was made.
            </Text>
          )}
        </Stack>
      </Card.Header>
      <Card.Body>
        <Stack gap="4">
          <FormError message={error} size="sm" />
          {systemLabel === null ? (
            <Text textStyle="sm" color="fg.muted">
              This story has no system.
            </Text>
          ) : designs.length === 0 ? (
            <Text textStyle="sm" color="fg.muted">
              {systemLabel} comes with no decks.
            </Text>
          ) : (
            designs.map((entry) => (
              <DesignRow
                key={entry.design.idDeckStock}
                entry={entry}
                busy={busy}
                onImport={() =>
                  void importDesign(entry.design.idDeckStock, entry.design.name)
                }
                onUpdate={(copy) =>
                  setUpdating({ copy, designName: entry.design.name })
                }
              />
            ))
          )}
        </Stack>
      </Card.Body>
      {updating && (
        <UpdateDeckDialog
          idDeck={updating.copy.idDeck}
          deckName={updating.copy.name}
          designName={updating.designName}
          onDone={(deck) => {
            setUpdating(null);
            if (deck) {
              setError(null);
              void reread();
            }
          }}
        />
      )}
    </Card.Root>
  );
}
