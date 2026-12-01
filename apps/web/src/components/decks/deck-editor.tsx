"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import {
  Box,
  Button,
  HStack,
  Input,
  InputGroup,
  NativeSelect,
  Stack,
  Table,
  Text,
} from "@chakra-ui/react";
import {
  ChevronDown,
  ChevronUp,
  Pencil,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { DeleteButton } from "@/components/confirm/delete-button";
import { FormError } from "@/components/forms/form-error";
import { useDebouncedSearch } from "@/hooks/use-debounced-search";
import { useLatest } from "@/hooks/use-latest";
import type { DeckOwner } from "@/lib/deck-schemas";
import { sameSortGroup, sortCards } from "@/lib/decks";
import { SEARCH_DELAY_MS } from "@/lib/search";
import {
  sa_cardsOut,
  sa_cardsOutOfCard,
  sa_deleteCard,
  sa_deleteDeck,
  sa_getDeck,
  sa_moveCard,
  sa_searchCards,
  type Deck,
  type DeckCardData,
  type DeckSource,
} from "./actions";
import { AddDeckDialog, type DeckChoices } from "./add-deck-dialog";
import { CardDialog } from "./card-dialog";
import { CardFace } from "./card-face";
import { DeckForm } from "./deck-form";
import { DeckPilesBar } from "./deck-piles";
import { DeckSourceLine, DeckVersion } from "./deck-version";
import { UpdateDeckDialog } from "./update-deck-dialog";

type Loaded = NonNullable<Awaited<ReturnType<typeof sa_getDeck>>>;

const KIND_LABELS = {
  STATIC: "Static",
  SPENDABLE: "Spendable",
  TAPPABLE: "Tappable",
} as const;

/**
 * The line the delete popover opens with when cards of a story's deck are
 * dealt; nothing when none are, as for a design, which is never dealt from.
 */
function outWarning(count: number, noun: "deck" | "card") {
  if (count <= 0) return undefined;
  const cards = count === 1 ? "card" : "cards";
  return `${count} ${cards} of this ${noun} ${count === 1 ? "is" : "are"} out in this story and will go back.`;
}

/** Whether a copy's design is still there and has been saved since the copy took from it. */
const moved = (source: DeckSource) =>
  source.currentVersion !== null &&
  source.currentVersion > source.copiedVersion;

/** The decks as the picker lists them, by name, as the server reads them. */
const byName = (decks: Deck[]) =>
  [...decks].sort(
    (a, b) => a.name.localeCompare(b.name) || a.idDeck - b.idDeck,
  );

/**
 * A DeleteButton that asks how many copies are dealt out each time the
 * pointer or focus reaches it, keeping the last answer until the new one
 * comes, so its warning is current by the time it is pressed, without one
 * question per row as the table draws.
 */
function DeleteWithWarning({
  countOut,
  noun,
  ...button
}: Omit<ComponentProps<typeof DeleteButton>, "warning"> & {
  countOut: () => Promise<number>;
  noun: "deck" | "card";
}) {
  const [out, setOut] = useState(0);
  // Only the latest answer counts, should one arrive after a newer question.
  const latest = useRef(0);

  function ask() {
    const mine = ++latest.current;
    countOut()
      .then((count) => {
        if (mine === latest.current) setOut(count);
      })
      .catch(() => {});
  }

  return (
    <Box display="inline-flex" onPointerEnter={ask} onFocus={ask}>
      <DeleteButton {...button} warning={outWarning(out, noun)} />
    </Box>
  );
}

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
 * Where decks and their cards are made, for both owners: the deck designs,
 * which the administrators keep under Admin → Decks, and a story's own
 * decks, which its storyteller keeps on its Decks page. A deck picker (with
 * edit and delete beside it, and New deck for a design or Add a deck for a
 * story) above the open deck's version, where a story's copy came from
 * (with Update once its design has moved on, UpdateDeckDialog), its piles
 * for a story's deck, and its cards, shown as a table in the deck's own
 * order with a tag filter. A card is added, changed, deleted and, when the
 * deck is in Manual order, moved up or down; the deck's card types are kept
 * in its form (DeckForm). A deck opens by loading it, since the list holds
 * no cards, and is read again after a move, since the server renumbers,
 * after a change to its card types, which its cards and version follow,
 * and after an update from its design.
 */
export function DeckEditor({
  owner,
  decks: initialDecks,
  initialDeckId,
  addDeck = NO_CHOICES,
  inSets,
}: Props) {
  const idStory = "idStory" in owner ? owner.idStory : null;
  // The owner as a value that changes only with the story, for the reads
  // below: a parent may build the owner afresh on every render.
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
  const [data, setData] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState("");
  const [query, setQuery] = useState("");
  // The latest answer to the filter box: which cards of which deck match what.
  const [found, setFound] = useState<{
    idDeck: number;
    ids: Set<number>;
  } | null>(null);
  // Bumped when a card is saved, so the filter asks again about its new text.
  const [cardsSaved, setCardsSaved] = useState(0);
  const [deckForm, setDeckForm] = useState<{ deck?: Deck } | null>(null);
  const [cardDialog, setCardDialog] = useState<{
    card?: DeckCardData;
  } | null>(null);
  const [adding, setAdding] = useState(false);
  // The copy whose Update dialog is open, by its id, name and design's name.
  const [updating, setUpdating] = useState<{
    idDeck: number;
    name: string;
    designName: string;
  } | null>(null);

  // Answers the deck, or the sentence for why not; it sets nothing itself so
  // the effect below can use it without setting state synchronously.
  const fetchDeck = useCallback(
    async (idDeck: number): Promise<Loaded | string> => {
      try {
        return (
          (await sa_getDeck(deckOwner, idDeck)) ??
          "That deck could not be opened."
        );
      } catch {
        return "That deck could not be opened. Try again.";
      }
    },
    [deckOwner],
  );

  function show(result: Loaded | string) {
    if (typeof result === "string") {
      setLoadError(result);
      return;
    }
    setLoadError(null);
    setData(result);
  }

  // Every edit of the open deck reads it again once it is saved, since the
  // server renumbers a move and raises the deck's version (its "v<n> ·
  // edited" line) on any save of the deck, its cards or its card types. An
  // answer is shown only while its deck is still the open one, so a late one
  // cannot replace a deck chosen since.
  const openNow = useLatest(openId);
  const reload = (idDeck: number) =>
    fetchDeck(idDeck).then((result) => {
      if (openNow.current === idDeck) show(result);
    });

  useEffect(() => {
    if (openId === null) return;
    let stale = false;
    void fetchDeck(openId).then((result) => {
      if (!stale) show(result);
    });
    return () => {
      stale = true;
    };
  }, [openId, fetchDeck]);

  // The deck on screen is the one the data is of; between choosing another
  // and its arrival the previous one's table must not pose as it.
  const current = data && data.deck.idDeck === openId ? data : null;
  const tags = useMemo(
    () =>
      [...new Set(current?.cards.flatMap((card) => card.tags) ?? [])].sort(),
    [current],
  );
  // A filter naming a tag no card carries any more (after an edit) is no filter.
  const activeFilter = tags.includes(tagFilter) ? tagFilter : "";

  // The filter box asks the database (the cards' search_text) once typing
  // pauses, as every search box does, and hides the cards it leaves out; the
  // deck itself stays whole, so moves and the tag list still see every card.
  // Until the first answer for this deck arrives, every card shows.
  const needle = query.trim();
  useDebouncedSearch(
    async () => {
      if (openId === null) return null;
      const idDeck = openId;
      const ids = await sa_searchCards(deckOwner, idDeck, needle);
      return ids && { idDeck, ids: new Set(ids) };
    },
    {
      key: `${openId}|${needle}|${cardsSaved}`,
      typed: needle,
      delay: SEARCH_DELAY_MS,
      enabled: openId !== null && needle !== "",
      onResult: (result) => result && setFound(result),
    },
  );
  const matching = needle !== "" && found?.idDeck === openId ? found.ids : null;

  const shown = current
    ? current.cards.filter(
        (card) =>
          (!activeFilter || card.tags.includes(activeFilter)) &&
          (!matching || matching.has(card.id)),
      )
    : [];

  function open(idDeck: number) {
    setTagFilter("");
    setQuery("");
    setFound(null);
    setMoveError(null);
    setOpenId(idDeck);
  }

  /** Puts a deck in the picker, or its new self in its place, keeping the order by name. */
  function listDeck(deck: Deck) {
    setDecks((all) =>
      byName([...all.filter((one) => one.idDeck !== deck.idDeck), deck]),
    );
  }

  function deckSaved(deck: Deck) {
    listDeck(deck);
    if (deck.idDeck === openId) void reload(deck.idDeck);
    else open(deck.idDeck);
  }

  /** A deck Add a deck made: listed, and opened from what was read of it. */
  async function deckAdded(idDeck: number) {
    const result = await fetchDeck(idDeck);
    if (typeof result === "string") {
      setLoadError(result);
      return;
    }
    listDeck(result.deck);
    open(idDeck);
    setData(result);
  }

  /**
   * The Update dialog is done: a deck it changed is listed under its name
   * now and read again, its cards, its version and where it came from with
   * it, and the filter asks again about the cards' new text.
   */
  function updated(deck: Deck | null) {
    setUpdating(null);
    if (!deck) return;
    listDeck(deck);
    setCardsSaved((n) => n + 1);
    if (deck.idDeck === openId) void reload(deck.idDeck);
  }

  /** Takes a deck off this page, opening the next one. */
  function deckDeleted(idDeck: number) {
    const rest = decks.filter((one) => one.idDeck !== idDeck);
    setDecks(rest);
    if (idDeck === openId) {
      setData(null);
      setOpenId(rest[0]?.idDeck ?? null);
    }
  }

  function cardSaved(card: DeckCardData) {
    setData((was) => {
      if (!was) return was;
      const cards = was.cards.some((one) => one.id === card.id)
        ? was.cards.map((one) => (one.id === card.id ? card : one))
        : [...was.cards, card];
      return { ...was, cards: sortCards(cards, was.deck.order) };
    });
    setCardsSaved((n) => n + 1);
    void reload(card.idDeck);
  }

  async function move(card: DeckCardData, direction: -1 | 1) {
    setMoveError(null);
    try {
      const result = await sa_moveCard(deckOwner, card.id, direction);
      if (!result.ok) {
        setMoveError(result.error);
        return;
      }
      await reload(card.idDeck);
    } catch {
      setMoveError("The card could not be moved. Try again.");
    }
  }

  const canEdit = current?.deck.canEdit ?? false;
  const isSupply = current?.deck.kind === "SUPPLY";
  const manual = canEdit && current?.deck.order.sortColumn === "sort_order";

  /**
   * What an up or down button needs: aria-disabled (not disabled, so the
   * tooltip saying why still opens) at either end of the deck and at the edge
   * of a tag group, where the server would swap numbers but the card would
   * stay in its group and nothing would move on screen. A press on a button in
   * that state does nothing, since aria-disabled stops no click by itself.
   */
  function moveProps(card: DeckCardData, direction: -1 | 1) {
    const cards = current?.cards ?? [];
    const neighbour = cards[cards.indexOf(card) + direction];
    const atGroupEdge =
      !!neighbour &&
      !!current &&
      !sameSortGroup(card, neighbour, current.deck.order);
    const stuck = !neighbour || atGroupEdge;
    return {
      "aria-disabled": stuck || undefined,
      tooltip: atGroupEdge
        ? `${card.title} is at the edge of its tag group.`
        : undefined,
      onClick: () => {
        if (!stuck) void move(card, direction);
      },
    };
  }

  const openDeck = decks.find((deck) => deck.idDeck === openId);

  return (
    <Stack gap="3">
      <HStack gap="2" wrap="wrap">
        {decks.length > 0 ? (
          <NativeSelect.Root size="sm" w="auto" maxW="full">
            <NativeSelect.Field
              aria-label="Deck"
              value={openId ?? ""}
              onChange={(event) => open(Number(event.target.value))}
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
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setAdding(true)}
          >
            <Plus /> Add a deck
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setDeckForm({})}
          >
            <Plus /> New deck
          </Button>
        )}
        {current && (
          <HStack gap="2" ms="auto" wrap="wrap">
            {current.cards.length > 0 && (
              <InputGroup startElement={<Search size={14} />} w="56">
                <Input
                  type="search"
                  size="sm"
                  aria-label="Filter cards"
                  placeholder="Filter cards"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    // A cleared box forgets the last answer, so the next
                    // word does not open on the old one's cards.
                    if (event.target.value.trim() === "") setFound(null);
                  }}
                />
              </InputGroup>
            )}
            {tags.length > 0 && (
              <NativeSelect.Root size="sm" w="auto">
                <NativeSelect.Field
                  aria-label="Filter by tag"
                  value={activeFilter}
                  onChange={(event) => setTagFilter(event.target.value)}
                >
                  <option value="">All tags</option>
                  {tags.map((tag) => (
                    <option key={tag} value={tag}>
                      {tag}
                    </option>
                  ))}
                </NativeSelect.Field>
                <NativeSelect.Indicator />
              </NativeSelect.Root>
            )}
            {canEdit && (
              <Button type="button" size="sm" onClick={() => setCardDialog({})}>
                <Plus /> New card
              </Button>
            )}
          </HStack>
        )}
      </HStack>

      <Stack gap="3">
        <FormError message={loadError ?? moveError} size="sm" />
        {current && (
          <>
            <HStack wrap="wrap" gap="3">
              <DeckVersion
                deck={current.deck}
                textStyle="sm"
                color="fg.muted"
              />
              {current.deck.source && (
                <DeckSourceLine
                  source={current.deck.source}
                  textStyle="sm"
                  color="fg.muted"
                >
                  {/* Update once the design has moved past the copy; a
                      deleted design's line has nothing to offer. */}
                  {moved(current.deck.source) && (
                    <Button
                      type="button"
                      size="2xs"
                      variant="outline"
                      ms="2"
                      aria-label={`Update ${current.deck.name}`}
                      onClick={() =>
                        setUpdating({
                          idDeck: current.deck.idDeck,
                          name: current.deck.name,
                          designName: current.deck.source?.name ?? "",
                        })
                      }
                    >
                      <RefreshCw /> Update
                    </Button>
                  )}
                </DeckSourceLine>
              )}
              {(inSets?.[current.deck.idDeck] ?? []).map((label) => (
                <Text key={label} textStyle="sm" color="fg.muted">
                  In {label}&apos;s set
                </Text>
              ))}
            </HStack>
            {idStory !== null && (
              <DeckPilesBar
                key={`${current.deck.idDeck}:${current.deck.version}`}
                idStory={idStory}
                idDeck={current.deck.idDeck}
              />
            )}
            {current.deck.description && (
              <Text textStyle="sm" color="fg.muted">
                {current.deck.description}
              </Text>
            )}
            <Table.ScrollArea>
              <Table.Root size="sm" aria-label="Cards">
                <Table.Header>
                  <Table.Row>
                    <Table.ColumnHeader>Title</Table.ColumnHeader>
                    <Table.ColumnHeader>Kind</Table.ColumnHeader>
                    <Table.ColumnHeader>Card type</Table.ColumnHeader>
                    <Table.ColumnHeader>Tags</Table.ColumnHeader>
                    {isSupply && (
                      <Table.ColumnHeader>Copies</Table.ColumnHeader>
                    )}
                    <Table.ColumnHeader>Counter max</Table.ColumnHeader>
                    <Table.ColumnHeader>Face</Table.ColumnHeader>
                    {canEdit && (
                      <Table.ColumnHeader>
                        <span className="sr-only">Actions</span>
                      </Table.ColumnHeader>
                    )}
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {shown.map((card) => {
                    return (
                      <Table.Row key={card.id}>
                        <Table.Cell>{card.title}</Table.Cell>
                        <Table.Cell>{KIND_LABELS[card.kind]}</Table.Cell>
                        <Table.Cell>{card.cardTypeTitle ?? ""}</Table.Cell>
                        <Table.Cell>{card.tags.join(", ")}</Table.Cell>
                        {isSupply && (
                          <Table.Cell>{card.copies ?? "Unlimited"}</Table.Cell>
                        )}
                        <Table.Cell>{card.counterMax ?? ""}</Table.Cell>
                        <Table.Cell>
                          <CardFace card={card} size="sm" />
                        </Table.Cell>
                        {canEdit && (
                          <Table.Cell>
                            <HStack gap="0">
                              {manual && (
                                <>
                                  <IconButtonWithTooltip
                                    label={`Move ${card.title} up`}
                                    {...moveProps(card, -1)}
                                  >
                                    <ChevronUp />
                                  </IconButtonWithTooltip>
                                  <IconButtonWithTooltip
                                    label={`Move ${card.title} down`}
                                    {...moveProps(card, 1)}
                                  >
                                    <ChevronDown />
                                  </IconButtonWithTooltip>
                                </>
                              )}
                              <IconButtonWithTooltip
                                label={`Edit ${card.title}`}
                                onClick={() => setCardDialog({ card })}
                              >
                                <Pencil />
                              </IconButtonWithTooltip>
                              <DeleteWithWarning
                                noun="card"
                                thing={card.title}
                                label={`Delete ${card.title}`}
                                countOut={() =>
                                  sa_cardsOutOfCard(deckOwner, card.id)
                                }
                                onDelete={() =>
                                  sa_deleteCard(deckOwner, card.id)
                                }
                                onDeleted={() => {
                                  setData((was) =>
                                    was
                                      ? {
                                          ...was,
                                          cards: was.cards.filter(
                                            (one) => one.id !== card.id,
                                          ),
                                        }
                                      : was,
                                  );
                                  void reload(card.idDeck);
                                }}
                              />
                            </HStack>
                          </Table.Cell>
                        )}
                      </Table.Row>
                    );
                  })}
                </Table.Body>
              </Table.Root>
            </Table.ScrollArea>
            {shown.length === 0 && (
              <Text textStyle="sm" color="fg.muted">
                {current.cards.length === 0
                  ? "This deck has no cards yet."
                  : "No card matches the filter."}
              </Text>
            )}
          </>
        )}
        {!current && openId === null && !loadError && (
          <Text color="fg.muted">
            {idStory !== null
              ? "Choose a deck, or add one."
              : "Choose a deck, or make a new one."}
          </Text>
        )}
      </Stack>

      {deckForm && (
        <DeckForm
          key={deckForm.deck?.idDeck ?? "new"}
          owner={deckOwner}
          deck={deckForm.deck}
          knownTags={
            deckForm.deck && current?.deck.idDeck === deckForm.deck.idDeck
              ? tags
              : []
          }
          onSaved={deckSaved}
          onCardTypesChanged={() => {
            if (openId !== null) void reload(openId);
          }}
          onClose={() => setDeckForm(null)}
        />
      )}
      {cardDialog && current && (
        <CardDialog
          key={cardDialog.card?.id ?? "new"}
          deck={current.deck}
          cardTypes={current.cardTypes}
          card={cardDialog.card}
          onSaved={cardSaved}
          onClose={() => setCardDialog(null)}
        />
      )}
      {updating && (
        <UpdateDeckDialog
          idDeck={updating.idDeck}
          deckName={updating.name}
          designName={updating.designName}
          onDone={updated}
        />
      )}
      {adding && idStory !== null && (
        <AddDeckDialog
          idStory={idStory}
          {...addDeck}
          onAdded={(idDeck) => void deckAdded(idDeck)}
          onClose={() => setAdding(false)}
        />
      )}
    </Stack>
  );
}
