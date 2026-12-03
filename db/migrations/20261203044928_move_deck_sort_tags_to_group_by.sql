-- migrate:up
-- Tags stop ordering a deck's cards: the seeded spell designs (-1, -2, -3,
-- seed_deck_designs.sql) group by their cards' level property instead of
-- their level tags, a story copy of one of them whose storyteller never
-- changed its order takes the same, and every copy's source_snapshot is
-- rewritten from sort_by_tags and sort_tags to group_by, so Update offers
-- nothing for it. No deck's version or edited_at moves: the version triggers
-- are off while the rows are rewritten. drop_deck_sort_tags then drops the
-- old columns; once they are gone this does nothing.

-- The decks move over while the old columns are still there to read.
DO
$$
    BEGIN
        IF NOT _column_exists('deck_designs', 'sort_by_tags') THEN
            RAISE NOTICE 'deck_designs has no sort_by_tags left; the decks have moved over.';
            RETURN;
        END IF;

        -- Rewriting a deck's settings would raise its version, and a raised
        -- design version would show every copy an Update with nothing in it.
        ALTER TABLE deck_designs DISABLE TRIGGER tr_bu_deck_designs_version;
        ALTER TABLE decks DISABLE TRIGGER tr_bu_decks_version;

        -- The seeded spell designs (seed_deck_designs.sql).
        UPDATE deck_designs SET group_by = '{card_type,property:level}', sort_column = 'title'
        WHERE id_deck_design = -1;
        UPDATE deck_designs SET group_by = '{property:level}', sort_column = 'title'
        WHERE id_deck_design = -2;
        UPDATE deck_designs SET group_by = '{property:level,card_type}', sort_column = 'sort_order'
        WHERE id_deck_design = -3;

        -- A copy of one of them whose order is still what its design gave it
        -- takes the design's new order; one its storyteller changed keeps its
        -- own sort column and gets no groups (the column's default).
        UPDATE decks d
        SET group_by    = s.group_by,
            sort_column = s.sort_column
        FROM deck_designs s
        WHERE s.id_deck_design = d.id_deck_design
          AND s.id_deck_design IN (-1, -2, -3)
          AND d.source_snapshot IS NOT NULL
          AND (d.sort_by_tags, d.sort_tags, d.sort_column::text, d.sort_descending)
            IS NOT DISTINCT FROM
              ((d.source_snapshot ->> 'sort_by_tags')::boolean,
               ARRAY(SELECT jsonb_array_elements_text(
                                    COALESCE(d.source_snapshot -> 'sort_tags', '[]'::jsonb))),
               d.source_snapshot ->> 'sort_column',
               (d.source_snapshot ->> 'sort_descending')::boolean);

        -- Every copy's snapshot in the new keys: its design's groups (none
        -- when the design is gone) and, for the three designs whose sort
        -- column moved, that column, so a copy compares with its design as
        -- before.
        UPDATE decks d
        SET source_snapshot = (d.source_snapshot - 'sort_by_tags' - 'sort_tags')
                                  || jsonb_build_object('group_by', to_jsonb(COALESCE(s.group_by, '{}'::text[])))
                                  || CASE
                                         WHEN s.id_deck_design IN (-1, -2, -3)
                                             THEN jsonb_build_object('sort_column', s.sort_column)
                                         ELSE '{}'::jsonb
                                     END
        FROM decks c
                 LEFT JOIN deck_designs s ON s.id_deck_design = c.id_deck_design
        WHERE c.id_deck = d.id_deck
          AND d.source_snapshot IS NOT NULL;

        ALTER TABLE deck_designs ENABLE TRIGGER tr_bu_deck_designs_version;
        ALTER TABLE decks ENABLE TRIGGER tr_bu_decks_version;
    END
$$;

-- migrate:down

