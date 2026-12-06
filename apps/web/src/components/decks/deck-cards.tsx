"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Button,
  chakra,
  Grid,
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
  Infinity as InfinityIcon,
  Pencil,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { FormError } from "@/components/forms/form-error";
import { useDebouncedSearch } from "@/hooks/use-debounced-search";
import { useLatest } from "@/hooks/use-latest";
import { CARD_KIND_LABELS, type DeckOwner } from "@/lib/deck-schemas";
import { cardTags, groupCards, hideValues, sameSortGroup, sortCards } from "@/lib/decks";
import { SEARCH_DELAY_MS } from "@/lib/search";
import {
  sa_cardsOutOfCard,
  sa_deleteCard,
  sa_getDeck,
  sa_moveCard,
  sa_searchCards,
  type Deck,
  type DeckCardData,
} from "./actions";
import { CardDialog } from "./card-dialog";
import { CardListControls } from "./card-list-controls";
import { CardPreviewButton } from "./card-preview-button";
import { DeckPilesBar } from "./deck-piles";
import { DeckSourceLine, DeckVersion, designMoved } from "./deck-version";
import { DeleteWithWarning } from "./delete-with-warning";
import { UpdateDeckDialog } from "./update-deck-dialog";
import { useDeckView } from "./use-deck-view";

/** A deck as sa_getDeck reads it: the deck, its cards in its order, and its card types. */
export type LoadedDeck = NonNullable<Awaited<ReturnType<typeof sa_getDeck>>>;

type Props = {
  /** Whose deck it is: the designs', or one story's. */
  owner: DeckOwner;
  /** The deck to show; null while none is chosen. */
  idDeck: number | null;
  /**
   * Raised by the page around this to have the deck read again: once the
   * deck's own settings or card types were saved, which its version, its
   * card order and its cards' type titles follow.
   */
  refresh?: number;
  /** Each reading of the deck that arrived, so the page around this can follow its name, version and tags. */
  onLoaded?: (loaded: LoadedDeck) => void;
  /** At the start of the toolbar's line, before the filters: a story's deck picker and its buttons. */
  toolbarStart?: ReactNode;
  /**
   * The line about the deck above its cards: its version, where a story's
   * copy came from (with Update) and the sets a design is in. Off where the
   * page shows them itself, by the deck's name (DeckSheet).
   */
  deckLines?: boolean;
  /** The deck's description above its cards: off where the page has it in an open details card (DeckSheet). */
  description?: boolean;
  /** Whether a story's deck's piles carry Reset deck: off where the page has it by the deck's name (DeckSheet). */
  pilesReset?: boolean;
  /** A design's lines: the labels of the systems whose sets hold it. */
  inSets?: string[];
  /** What shows while no deck is chosen. */
  empty?: ReactNode;
};

/**
 * One deck's cards, for both owners: a filter box, the deck's Filter and
 * Ungroup (CardListControls, for a deck with groupings), a tag filter and New
 * card at the end of a toolbar line, the deck's lines (its version, where a
 * story's copy came from with Update once its design has moved on, the sets
 * a design is in, its description), its piles for a story's deck, and its
 * cards as a table in the deck's own order, each group under a heading row
 * of its own (ungrouped, one list by the sort field alone). A card is added, changed,
 * deleted and, when the deck is in Manual order, moved up or down. The deck
 * is loaded here, since a deck in a list holds no cards, and read again
 * after a move, since the server renumbers, after a card is saved or
 * deleted, which raises the deck's version, after an update from its
 * design, and whenever `refresh` is raised, which reads the piles and asks
 * the filter box again too. A deck's sheet, a story's copy's or a design's,
 * shows this under its details card (DeckSheet), with the deck's lines by
 * its name instead.
 */
export function DeckCards({
  owner,
  idDeck,
  refresh = 0,
  onLoaded,
  toolbarStart,
  deckLines = true,
  description = true,
  pilesReset = true,
  inSets = [],
  empty,
}: Props) {
  const idStory = "idStory" in owner ? owner.idStory : null;
  // The owner as a value that changes only with the story, for the reads
  // below: a parent may build the owner afresh on every render.
  const deckOwner = useMemo<DeckOwner>(
    () => (idStory === null ? { design: true } : { idStory }),
    [idStory],
  );
  // Ungrouped or not, and the values switched off: the person's view of the deck.
  const view = useDeckView(deckOwner, idDeck);
  const [data, setData] = useState<LoadedDeck | null>(null);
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
  const [cardDialog, setCardDialog] = useState<{
    card?: DeckCardData;
  } | null>(null);
  // The copy whose Update dialog is open, by its id, name and design's name.
  const [updating, setUpdating] = useState<{
    idDeck: number;
    name: string;
    designName: string;
  } | null>(null);

  // Another deck chosen starts with no filter and no leftover refusal, as
  // the one before it did. Set during render, so the new deck never draws
  // under the old deck's filter even for one frame.
  const [filtersOf, setFiltersOf] = useState(idDeck);
  if (filtersOf !== idDeck) {
    setFiltersOf(idDeck);
    setTagFilter("");
    setQuery("");
    setFound(null);
    setMoveError(null);
  }

  // Answers the deck, or the sentence for why not; it sets nothing itself so
  // the effect below can use it without setting state synchronously.
  const fetchDeck = useCallback(
    async (id: number): Promise<LoadedDeck | string> => {
      try {
        return (await sa_getDeck(deckOwner, id)) ?? "That deck could not be opened.";
      } catch {
        return "That deck could not be opened. Try again.";
      }
    },
    [deckOwner],
  );

  // The latest onLoaded, through a ref, so show() stays one function for
  // the effect below however often the page around this renders.
  const loadedNow = useLatest(onLoaded);
  const show = useCallback(
    (result: LoadedDeck | string) => {
      if (typeof result === "string") {
        setLoadError(result);
        return;
      }
      setLoadError(null);
      setData(result);
      loadedNow.current?.(result);
    },
    [loadedNow],
  );

  // Every edit of the open deck reads it again once it is saved, since the
  // server renumbers a move and raises the deck's version (its "v<n> ·
  // edited" line) on any save of the deck, its cards or its card types. An
  // answer is shown only while its deck is still the open one, so a late one
  // cannot replace a deck chosen since.
  const openNow = useLatest(idDeck);
  const reload = (id: number) =>
    fetchDeck(id).then((result) => {
      if (openNow.current === id) show(result);
    });

  useEffect(() => {
    if (idDeck === null) return;
    let stale = false;
    void fetchDeck(idDeck).then((result) => {
      if (!stale) show(result);
    });
    return () => {
      stale = true;
    };
    // refresh is not read inside: raising it is what asks for the read.
  }, [idDeck, fetchDeck, show, refresh]);

  // The deck on screen is the one the data is of; between choosing another
  // and its arrival the previous one's table must not pose as it.
  const current = data && data.deck.idDeck === idDeck ? data : null;
  const tags = useMemo(() => cardTags(current?.cards ?? []), [current]);
  // A filter naming a tag no card carries any more (after an edit) is no filter.
  const activeFilter = tags.includes(tagFilter) ? tagFilter : "";

  // The filter box asks the database (the cards' search_text) once typing
  // pauses, as every search box does, and hides the cards it leaves out; the
  // deck itself stays whole, so moves and the tag list still see every card.
  // Until the first answer for this deck arrives, every card shows.
  const needle = query.trim();
  useDebouncedSearch(
    async () => {
      if (idDeck === null) return null;
      const asked = idDeck;
      const ids = await sa_searchCards(deckOwner, asked, needle);
      return ids && { idDeck: asked, ids: new Set(ids) };
    },
    {
      key: `${idDeck}|${needle}|${cardsSaved}|${refresh}`,
      typed: needle,
      delay: SEARCH_DELAY_MS,
      enabled: idDeck !== null && needle !== "",
      onResult: (result) => result && setFound(result),
    },
  );
  const matching = needle !== "" && found?.idDeck === idDeck ? found.ids : null;

  // The deck's cards in the order on screen: the deck's own, grouped, or the
  // sort field alone once ungrouped. Moves find a card's neighbour here.
  const ordered = useMemo(
    () =>
      current ? sortCards(current.cards, current.deck.order, { grouped: !view.ungrouped }) : [],
    [current, view.ungrouped],
  );
  const shown = current
    ? hideValues(
        ordered.filter(
          (card) =>
            (!activeFilter || card.tags.includes(activeFilter)) &&
            (!matching || matching.has(card.id)),
        ),
        current.deck.order,
        view.hidden,
      )
    : [];
  const grouped = !!current && !view.ungrouped && current.deck.order.groupBy.length > 0;
  const groups = current && grouped ? groupCards(shown, current.deck.order) : [];

  /**
   * The Update dialog is done: a deck it changed is read again, its cards,
   * its version and where it came from with it (and the page around this
   * hears of its new name through onLoaded), and the filter asks again about
   * the cards' new text.
   */
  function updated(deck: Deck | null) {
    setUpdating(null);
    if (!deck) return;
    setCardsSaved((n) => n + 1);
    if (deck.idDeck === idDeck) void reload(deck.idDeck);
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
      const result = await sa_moveCard(deckOwner, card.id, direction, !view.ungrouped);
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
   * tooltip saying why still opens) at either end of the deck and, grouped,
   * at the edge of a group, where the server would swap numbers but the card
   * would stay in its group and nothing would move on screen. A press on a
   * button in that state does nothing, since aria-disabled stops no click by
   * itself.
   */
  function moveProps(card: DeckCardData, direction: -1 | 1) {
    const neighbour = ordered[ordered.indexOf(card) + direction];
    const atGroupEdge =
      !!neighbour &&
      !!current &&
      !view.ungrouped &&
      !sameSortGroup(card, neighbour, current.deck.order);
    const stuck = !neighbour || atGroupEdge;
    return {
      "aria-disabled": stuck || undefined,
      tooltip: atGroupEdge ? `${card.title} is at the edge of its group.` : undefined,
      onClick: () => {
        if (!stuck) void move(card, direction);
      },
    };
  }

  // One card's row of the table: its fields, its Preview for anyone, and for an editor the rest of its buttons.
  const cardRow = (card: DeckCardData) => (
    <Table.Row key={card.id}>
      <Table.Cell whiteSpace="normal">{card.title}</Table.Cell>
      <Table.Cell>{CARD_KIND_LABELS[card.kind]}</Table.Cell>
      <Table.Cell>{card.cardTypeTitle ?? ""}</Table.Cell>
      <Table.Cell>{card.tags.join(", ")}</Table.Cell>
      {isSupply && (
        <Table.Cell>
          {card.copies ?? (
            <chakra.span display="inline-flex" role="img" aria-label="Unlimited">
              <InfinityIcon size={16} />
            </chakra.span>
          )}
        </Table.Cell>
      )}
      <Table.Cell>{card.counterMax ?? ""}</Table.Cell>
      <Table.Cell whiteSpace="normal">{card.description ?? ""}</Table.Cell>
      <Table.Cell>
        {/* Three buttons to a row: Preview, Edit and Delete, and under them
            the moves when the order is by hand, so the column stays three wide. */}
        <Grid templateColumns="repeat(3, auto)" gap="0">
          <CardPreviewButton card={card} />
          {canEdit && (
            <>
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
                countOut={() => sa_cardsOutOfCard(deckOwner, card.id)}
                onDelete={() => sa_deleteCard(deckOwner, card.id)}
                onDeleted={() => {
                  setData((was) =>
                    was
                      ? {
                          ...was,
                          cards: was.cards.filter((one) => one.id !== card.id),
                        }
                      : was,
                  );
                  void reload(card.idDeck);
                }}
              />
            </>
          )}
          {manual && (
            <>
              <IconButtonWithTooltip label={`Move ${card.title} up`} {...moveProps(card, -1)}>
                <ChevronUp />
              </IconButtonWithTooltip>
              <IconButtonWithTooltip label={`Move ${card.title} down`} {...moveProps(card, 1)}>
                <ChevronDown />
              </IconButtonWithTooltip>
            </>
          )}
        </Grid>
      </Table.Cell>
    </Table.Row>
  );
  // The table's columns, for a group's heading row to span.
  const columns = 7 + (isSupply ? 1 : 0);

  return (
    <Stack gap="3">
      <HStack gap="2" wrap="wrap">
        {toolbarStart}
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
            <CardListControls order={current.deck.order} cards={current.cards} view={view} />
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
            {deckLines && (
              <HStack wrap="wrap" gap="3">
                <DeckVersion deck={current.deck} textStyle="sm" color="fg.muted" />
                {current.deck.source && (
                  <DeckSourceLine source={current.deck.source} textStyle="sm" color="fg.muted">
                    {/* Update once the design has moved past the copy; a
                        deleted design's line has nothing to offer. */}
                    {designMoved(current.deck.source) && (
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
                {inSets.map((label) => (
                  <Text key={label} textStyle="sm" color="fg.muted">
                    In {label}&apos;s set
                  </Text>
                ))}
              </HStack>
            )}
            {idStory !== null && (
              <DeckPilesBar
                key={`${current.deck.idDeck}:${current.deck.version}`}
                idStory={idStory}
                idDeck={current.deck.idDeck}
                reset={pilesReset}
                refresh={refresh}
              />
            )}
            {description && current.deck.description && (
              <Text textStyle="sm" color="fg.muted">
                {current.deck.description}
              </Text>
            )}
            <Table.ScrollArea>
              <Table.Root size="sm" aria-label="Cards">
                <Table.Header>
                  <Table.Row>
                    {/* Text is the one column without a width, so it takes the
                        table's spare width: Title has a set one its longest
                        titles wrap in, and the others (1%) are as wide as
                        their content, which does not wrap. */}
                    <Table.ColumnHeader w="40">Title</Table.ColumnHeader>
                    <Table.ColumnHeader w="1%">Kind</Table.ColumnHeader>
                    <Table.ColumnHeader w="1%">Card type</Table.ColumnHeader>
                    <Table.ColumnHeader w="1%">Tags</Table.ColumnHeader>
                    {isSupply && <Table.ColumnHeader w="1%">Copies</Table.ColumnHeader>}
                    <Table.ColumnHeader w="1%">Counter max</Table.ColumnHeader>
                    <Table.ColumnHeader>Text</Table.ColumnHeader>
                    <Table.ColumnHeader w="1%">
                      <chakra.span srOnly>Actions</chakra.span>
                    </Table.ColumnHeader>
                  </Table.Row>
                </Table.Header>
                {grouped ? (
                  groups.map((group) => (
                    <Table.Body key={group.key} aria-label={group.heading}>
                      <Table.Row>
                        <Table.ColumnHeader colSpan={columns} scope="colgroup" bg="bg.muted">
                          {group.heading}
                        </Table.ColumnHeader>
                      </Table.Row>
                      {group.cards.map(cardRow)}
                    </Table.Body>
                  ))
                ) : (
                  <Table.Body>{shown.map(cardRow)}</Table.Body>
                )}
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
        {!current && idDeck === null && !loadError && empty}
      </Stack>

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
    </Stack>
  );
}
