/**
 * Keeps the deck open in a sheet (DeckSheet) in the page's address, as
 * ?deck=<id>, so a reload or a copied link opens the same deck; null, for a
 * sheet closed or a new deck not yet saved, takes it off. The address is
 * replaced rather than added to the history, and the page is not read again:
 * its component already shows the deck. The page that opens with the
 * address reads ?deck= itself (its searchParams).
 */
export function showDeckInAddress(idDeck: number | null) {
  const url = new URL(window.location.href);
  if (idDeck === null) url.searchParams.delete("deck");
  else url.searchParams.set("deck", String(idDeck));
  const next = `${url.pathname}${url.search}${url.hash}`;
  const now = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next !== now) window.history.replaceState(window.history.state, "", next);
}
