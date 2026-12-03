"use client";

import { useMemo, useState } from "react";
import { Button, NativeSelect, Text } from "@chakra-ui/react";
import { Pencil, Plus } from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import type { DeckOwner } from "@/lib/deck-schemas";
import { propertyKeys } from "@/lib/decks";
import { sa_cardsOut, sa_deleteDeck, type Deck } from "./actions";
import { AddDeckDialog, type DeckChoices } from "./add-deck-dialog";
import { DeckCards, type LoadedDeck } from "./deck-cards";
import { DeckForm } from "./deck-form";
import { DeleteWithWarning } from "./delete-with-warning";

/** The decks as the picker lists them, by name, as the server reads them. */
const byName = (decks: Deck[]) =>
  [...decks].sort((a, b) => a.name.localeCompare(b.name) || a.idDeck - b.idDeck);

type Props = {
  /** Whose decks these are: the deck designs, or one story's own. */
  owner: DeckOwner;
  decks: Deck[];
  /** The deck to open first (a DeckCard's link); ignored unless it is one listed here. */
  initialDeckId?: number;
  /** A story's editor: what Add a deck offers (AddDeckDialog). */
  addDeck?: DeckChoices;
  /** The designs' editor: by design, the systems whose sets hold it, by label. */
  inSets?: Record<number, string[]>;
};

const NO_CHOICES: DeckChoices = {
  idSystem: null,
  systemLabel: null,
  designs: [],
};

/**
 * A whole shelf of decks on one page, as a story's Decks page keeps its
 * story's: a deck picker, with edit and delete beside it and Add a deck for
 * a story (New deck for the designs), at the start of the open deck's
 * toolbar, and the open deck's cards under it (DeckCards). The deck's own
 * settings and card types are kept in its form (DeckForm, a dialog here).
 * The picker follows each reading of the open deck, so a name changed in
 * the form or by an update from its design shows in it, and a deck Add a
 * deck made joins it once it has been read.
 */
export function DeckEditor({
  owner,
  decks: initialDecks,
  initialDeckId,
  addDeck = NO_CHOICES,
  inSets,
}: Props) {
  const idStory = "idStory" in owner ? owner.idStory : null;
  // The owner as a value that changes only with the story: a parent may
  // build the owner afresh on every render.
  const deckOwner = useMemo<DeckOwner>(
    () => (idStory === null ? { design: true } : { idStory }),
    [idStory],
  );
  const [decks, setDecks] = useState(initialDecks);
  // The deck the link named, else the first.
  const [openId, setOpenId] = useState<number | null>(
    () =>
      initialDecks.find((deck) => deck.idDeck === initialDeckId)?.idDeck ??
      initialDecks[0]?.idDeck ??
      null,
  );
  // The open deck as last read, for the property keys its form suggests.
  const [loaded, setLoaded] = useState<LoadedDeck | null>(null);
  // Raised to have the open deck read again (DeckCards).
  const [refresh, setRefresh] = useState(0);
  const [deckForm, setDeckForm] = useState<{ deck?: Deck } | null>(null);
  const [adding, setAdding] = useState(false);

  /** Puts a deck in the picker, or its new self in its place, keeping the order by name. */
  function listDeck(deck: Deck) {
    setDecks((all) => byName([...all.filter((one) => one.idDeck !== deck.idDeck), deck]));
  }

  function deckLoaded(result: LoadedDeck) {
    setLoaded(result);
    listDeck(result.deck);
  }

  function deckSaved(deck: Deck) {
    listDeck(deck);
    if (deck.idDeck === openId) setRefresh((n) => n + 1);
    else setOpenId(deck.idDeck);
  }

  /** Takes a deck off this page, opening the next one. */
  function deckDeleted(idDeck: number) {
    const rest = decks.filter((one) => one.idDeck !== idDeck);
    setDecks(rest);
    if (idDeck === openId) setOpenId(rest[0]?.idDeck ?? null);
  }

  const openDeck = decks.find((deck) => deck.idDeck === openId);

  return (
    <>
      <DeckCards
        owner={deckOwner}
        idDeck={openId}
        refresh={refresh}
        onLoaded={deckLoaded}
        inSets={openId === null ? undefined : inSets?.[openId]}
        empty={
          <Text color="fg.muted">
            {idStory !== null ? "Choose a deck, or add one." : "Choose a deck, or make a new one."}
          </Text>
        }
        toolbarStart={
          <>
            {decks.length > 0 ? (
              <NativeSelect.Root size="sm" w="auto" maxW="full">
                <NativeSelect.Field
                  aria-label="Deck"
                  value={openId ?? ""}
                  onChange={(event) => setOpenId(Number(event.target.value))}
                >
                  {openId === null && (
                    <option value="" disabled>
                      Choose a deck
                    </option>
                  )}
                  {decks.map((deck) => (
                    <option key={deck.idDeck} value={deck.idDeck}>
                      {deck.name}
                    </option>
                  ))}
                </NativeSelect.Field>
                <NativeSelect.Indicator />
              </NativeSelect.Root>
            ) : (
              <Text textStyle="sm" color="fg.muted">
                No decks yet.
              </Text>
            )}
            {openDeck?.canEdit && (
              <>
                <IconButtonWithTooltip
                  label={`Edit ${openDeck.name}`}
                  onClick={() => setDeckForm({ deck: openDeck })}
                >
                  <Pencil />
                </IconButtonWithTooltip>
                {/* Keyed by deck: its count of cards out is the open deck's. */}
                <DeleteWithWarning
                  key={openDeck.idDeck}
                  noun="deck"
                  thing={openDeck.name}
                  label={`Delete ${openDeck.name}`}
                  countOut={() => sa_cardsOut(deckOwner, openDeck.idDeck)}
                  onDelete={() => sa_deleteDeck(deckOwner, openDeck.idDeck)}
                  onDeleted={() => deckDeleted(openDeck.idDeck)}
                >
                  {idStory === null
                    ? `${openDeck.name} and all of its cards will be deleted. Stories that copied it keep their copies. This cannot be undone.`
                    : `${openDeck.name} and all of its cards will be deleted. This cannot be undone.`}
                </DeleteWithWarning>
              </>
            )}
            {/* A story's decks come from Add a deck, a blank one among them; a
                design is made from nothing in the deck form. */}
            {idStory !== null ? (
              <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>
                <Plus /> Add a deck
              </Button>
            ) : (
              <Button type="button" size="sm" variant="outline" onClick={() => setDeckForm({})}>
                <Plus /> New deck
              </Button>
            )}
          </>
        }
      />

      {deckForm && (
        <DeckForm
          key={deckForm.deck?.idDeck ?? "new"}
          owner={deckOwner}
          deck={deckForm.deck}
          propertyKeys={
            deckForm.deck && loaded?.deck.idDeck === deckForm.deck.idDeck
              ? propertyKeys(loaded.cards)
              : []
          }
          onSaved={deckSaved}
          onCardTypesChanged={() => setRefresh((n) => n + 1)}
          onClose={() => setDeckForm(null)}
        />
      )}
      {adding && idStory !== null && (
        <AddDeckDialog
          idStory={idStory}
          {...addDeck}
          onAdded={setOpenId}
          onClose={() => setAdding(false)}
        />
      )}
    </>
  );
}
