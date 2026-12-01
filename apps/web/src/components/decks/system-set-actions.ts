"use server";

import { and, asc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { readDecks, type Deck } from "@/db/decks";
import { requireAdmin } from "@/lib/authorize";
import { pgErrorCode } from "@/lib/db-errors";
import { idSchema } from "@/lib/schemas";

const { deckStocks, systemDeckStocks } = schema;

// A system's set of deck designs (system_deck_stocks): a new story of the
// system gets a copy of each, in the set's order (sa_createStory). Designs
// and sets are the administrators' to keep, so every action here starts
// with requireAdmin(). Taking a design out of a set changes no story: the
// copies stories made of it are theirs.

export type { Deck } from "@/db/decks";

const NOT_THERE = "That system or that design is no longer there.";

/** The designs in a system's set, by the set's order and then by name, as the editors show a deck. */
export async function sa_listSystemSet(idSystem: number): Promise<Deck[]> {
  await requireAdmin();
  const id = idSchema.safeParse(idSystem);
  if (!id.success) return [];
  const set = await db
    .select({ idDeckStock: systemDeckStocks.idDeckStock })
    .from(systemDeckStocks)
    .innerJoin(deckStocks, eq(deckStocks.idDeckStock, systemDeckStocks.idDeckStock))
    .where(eq(systemDeckStocks.idSystem, id.data))
    .orderBy(
      asc(systemDeckStocks.sortOrder),
      asc(deckStocks.name),
      asc(deckStocks.idDeckStock),
    );
  const ids = set.map((row) => row.idDeckStock);
  const designs = new Map(
    (await readDecks({ design: true }, ids)).map((deck) => [deck.idDeck, deck]),
  );
  return ids.flatMap((idDeck) => designs.get(idDeck) ?? []);
}

/**
 * Puts a design in a system's set, after the designs already there. A design
 * already in the set stays where it is, and that is not an error.
 */
export async function sa_addToSystemSet(
  idSystem: number,
  idDeckStock: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = await requireAdmin();
  const system = idSchema.safeParse(idSystem);
  const design = idSchema.safeParse(idDeckStock);
  if (!system.success || !design.success) return { ok: false, error: NOT_THERE };
  try {
    await db
      .insert(systemDeckStocks)
      .values({
        idSystem: system.data,
        idDeckStock: design.data,
        sortOrder: sql`(select coalesce(max(sds.sort_order), 0) + 1
          from system_deck_stocks sds where sds.id_system = ${system.data})`,
        idCreatedByUser: admin.id,
        idUpdatedByUser: admin.id,
      })
      .onConflictDoNothing();
  } catch (error) {
    // The system or the design was deleted before the row could point at it.
    if (pgErrorCode(error) === "23503") return { ok: false, error: NOT_THERE };
    throw error;
  }
  return { ok: true };
}

/**
 * Takes a design out of a system's set. New stories of the system no longer
 * get it; the stories that copied it keep their copies, and the design
 * itself stays. A design not in the set is already out, which is not an error.
 */
export async function sa_removeFromSystemSet(
  idSystem: number,
  idDeckStock: number,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireAdmin();
  const system = idSchema.safeParse(idSystem);
  const design = idSchema.safeParse(idDeckStock);
  if (!system.success || !design.success) return { ok: false, error: NOT_THERE };
  await db
    .delete(systemDeckStocks)
    .where(
      and(
        eq(systemDeckStocks.idSystem, system.data),
        eq(systemDeckStocks.idDeckStock, design.data),
      ),
    );
  return { ok: true };
}
