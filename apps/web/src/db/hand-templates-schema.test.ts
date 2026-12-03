// Integration test against the real database, skipped when DATABASE_URL is
// unset so `just test` stays green offline. The rules hand templates keep
// (db/custom/create_hand_templates_table.sql, functions/tr_hands_template_rules.sql
// and the migration that gave hands id_hand_template): a template belongs to
// one deck, a hand follows only a template of its own home deck and only on
// an element, once per element, and deleting the template or the deck lets
// the hand go with its cards.
import { after, before, it } from "node:test";
import { expect } from "expect";
import { eq, inArray, sql } from "drizzle-orm";

import { describeWithDb, makeStoryPair, removeStoryPair, type StoryPair } from "@/test/db-suite";

// Drizzle wraps a refused query in "Failed query: <sql>"; the database's own
// error, with its code and constraint, is the cause.
function refused(query: PromiseLike<unknown>): Promise<unknown> {
  return Promise.resolve(query).catch((error: Error) => {
    throw error.cause ?? error;
  });
}

describeWithDb(
  "hand templates schema",
  { email: "hand-templates-schema@example.test" },
  (suite) => {
    let pair: StoryPair | undefined;
    let idElement = 0;
    let idSceneElement = 0;
    const idsDesigns: number[] = [];

    before(async () => {
      const { db, tables } = suite;
      pair = await makeStoryPair(suite, {
        label: "Hand templates schema",
        otherEmail: "hand-templates-schema-other@example.test",
      });
      [{ id: idElement }] = await db
        .insert(tables.elements)
        .values({ idStory: pair.mine, kind: "PERSON", name: "Template holder" })
        .returning({ id: tables.elements.idElement });
      const [{ id: idStoryScene }] = await db
        .insert(tables.storyScenes)
        .values({ idStory: pair.mine, sceneTitle: "Template scene" })
        .returning({ id: tables.storyScenes.idStoryScene });
      [{ id: idSceneElement }] = await db
        .insert(tables.sceneElements)
        .values({ idStoryScene, idElement })
        .returning({ id: tables.sceneElements.idSceneElement });
    });

    after(async () => {
      // The pair's stories take their decks, their templates, hands and cards
      // with them; a design takes its templates.
      await removeStoryPair(suite, pair);
      if (idsDesigns.length)
        await suite.db
          .delete(suite.tables.deckDesigns)
          .where(inArray(suite.tables.deckDesigns.idDeckDesign, idsDesigns));
    });

    async function makeDesign() {
      const [{ id }] = await suite.db
        .insert(suite.tables.deckDesigns)
        .values({ name: "Template design" })
        .returning({ id: suite.tables.deckDesigns.idDeckDesign });
      idsDesigns.push(id);
      return id;
    }

    async function makeDeck(idStory = pair!.mine) {
      const [{ id }] = await suite.db
        .insert(suite.tables.decks)
        .values({ idStory, name: "Template deck" })
        .returning({ id: suite.tables.decks.idDeck });
      return id;
    }

    let named = 0;
    function insertTemplate(
      owner: { idDeckDesign?: number | null; idDeck?: number | null },
      extra: { name?: string; startingDraw?: number } = {},
    ) {
      return suite.db.execute<{ id: number }>(sql`
      INSERT INTO hand_templates (id_deck_design, id_deck, name, starting_draw)
      VALUES (${owner.idDeckDesign ?? null}, ${owner.idDeck ?? null},
              ${extra.name ?? `Template ${named++}`}, ${extra.startingDraw ?? 0})
      RETURNING id_hand_template AS id`);
    }

    async function makeTemplate(owner: { idDeckDesign?: number; idDeck?: number }, name?: string) {
      const { rows } = await insertTemplate(owner, { name });
      return rows[0].id;
    }

    function insertHand(values: {
      idDeck: number | null;
      idHandTemplate: number | null;
      idElement?: number | null;
      idSceneElement?: number | null;
    }) {
      return suite.db.execute<{ id: number }>(sql`
      INSERT INTO hands (id_story, name, id_element, id_scene_element, id_deck, id_hand_template)
      VALUES (${pair!.mine}, 'Template hand', ${values.idElement ?? null},
              ${values.idSceneElement ?? null}, ${values.idDeck}, ${values.idHandTemplate})
      RETURNING id_hand AS id`);
    }

    async function handRow(idHand: number) {
      const { rows } = await suite.db.execute<{
        id_deck: number | null;
        id_hand_template: number | null;
      }>(sql`SELECT id_deck, id_hand_template FROM hands WHERE id_hand = ${idHand}`);
      return rows[0];
    }

    it("a template belongs to exactly one deck", async () => {
      const design = await makeDesign();
      const deck = await makeDeck();
      await expect(
        refused(insertTemplate({ idDeckDesign: design, idDeck: deck })),
      ).rejects.toMatchObject({ constraint: "hand_templates_one_owner" });
      await expect(refused(insertTemplate({}))).rejects.toMatchObject({
        constraint: "hand_templates_one_owner",
      });
    });

    it("starting_draw is 0 to 20", async () => {
      const design = await makeDesign();
      for (const startingDraw of [21, -1]) {
        await expect(
          refused(insertTemplate({ idDeckDesign: design }, { startingDraw })),
        ).rejects.toMatchObject({ constraint: "hand_templates_starting_draw" });
      }
      await insertTemplate({ idDeckDesign: design }, { startingDraw: 20 });
    });

    it("a name is once per deck", async () => {
      const design = await makeDesign();
      const other = await makeDesign();
      await makeTemplate({ idDeckDesign: design }, "Spells");
      await expect(
        refused(insertTemplate({ idDeckDesign: design }, { name: "Spells" })),
      ).rejects.toMatchObject({ code: "23505" });
      await makeTemplate({ idDeckDesign: other }, "Spells");
      const deck = await makeDeck();
      await makeTemplate({ idDeck: deck }, "Spells");
    });

    it("a hand follows a template of its home deck", async () => {
      const deckA = await makeDeck();
      const deckB = await makeDeck();
      const design = await makeDesign();
      const ofA = await makeTemplate({ idDeck: deckA });
      const ofB = await makeTemplate({ idDeck: deckB });
      const ofDesign = await makeTemplate({ idDeckDesign: design });

      const { rows } = await insertHand({ idDeck: deckA, idHandTemplate: ofA, idElement });
      expect(await handRow(rows[0].id)).toEqual({ id_deck: deckA, id_hand_template: ofA });

      for (const idHandTemplate of [ofB, ofDesign]) {
        await expect(
          refused(insertHand({ idDeck: deckA, idHandTemplate, idElement })),
        ).rejects.toThrow("That hand template is not one of the hand's deck's.");
      }
    });

    it("a template-made hand belongs to an element", async () => {
      const deck = await makeDeck();
      const template = await makeTemplate({ idDeck: deck });
      await expect(
        refused(insertHand({ idDeck: deck, idHandTemplate: template, idSceneElement })),
      ).rejects.toMatchObject({ constraint: "hands_template_on_element" });
    });

    it("one hand per template per element", async () => {
      const deck = await makeDeck();
      const template = await makeTemplate({ idDeck: deck });
      await insertHand({ idDeck: deck, idHandTemplate: template, idElement });
      await expect(
        refused(insertHand({ idDeck: deck, idHandTemplate: template, idElement })),
      ).rejects.toMatchObject({ code: "23505" });
    });

    it("deleting the home deck lets the hand go", async () => {
      const { db, tables } = suite;
      const deck = await makeDeck();
      const template = await makeTemplate({ idDeck: deck });
      const {
        rows: [{ id: idHand }],
      } = await insertHand({ idDeck: deck, idHandTemplate: template, idElement });
      // A card from another deck, which stays with the hand.
      const elsewhere = await makeDeck();
      const [{ id: idDeckCard }] = await db
        .insert(tables.deckCards)
        .values({ idDeck: elsewhere, title: "Kept card" })
        .returning({ id: tables.deckCards.idDeckCard });
      await db.insert(tables.cards).values({ idDeckCard, idStory: pair!.mine, idHand });

      await db.delete(tables.decks).where(eq(tables.decks.idDeck, deck));

      expect(await handRow(idHand)).toEqual({ id_deck: null, id_hand_template: null });
      const held = await db.select().from(tables.cards).where(eq(tables.cards.idHand, idHand));
      expect(held).toHaveLength(1);
    });

    it("deleting a template lets its hands go", async () => {
      const deck = await makeDeck();
      const template = await makeTemplate({ idDeck: deck });
      const {
        rows: [{ id: idHand }],
      } = await insertHand({ idDeck: deck, idHandTemplate: template, idElement });

      await suite.db.execute(sql`DELETE FROM hand_templates WHERE id_hand_template = ${template}`);

      expect(await handRow(idHand)).toEqual({ id_deck: deck, id_hand_template: null });
    });
  },
);
