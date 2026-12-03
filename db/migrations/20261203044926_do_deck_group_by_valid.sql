-- migrate:up
DO $migrate$
BEGIN
    RAISE NOTICE '[%] START CREATE OR REPLACE FUNCTION', clock_timestamp();

    DROP FUNCTION IF EXISTS deck_group_by_valid;

    -- ------------------------------------------------------------
/*
Whether a deck's group_by (deck_designs and decks) is a card order the app
can draw: at most three groupings, none twice, none NULL, each `card_type`,
`kind` or `property:<key>` with a key of 1 to 60 characters that neither
starts nor ends with a space. A CHECK cannot hold a subquery, so the CHECKs
deck_designs_group_by and decks_group_by call this. lib/deck-schemas.ts
(groupFieldSchema, MAX_GROUPINGS) holds the same rule for the forms.

IMMUTABLE: the answer depends on the array alone. The CHECKs depend on it,
so the DROP FUNCTION that `just function` writes would fail once they exist:
for a later change, make the migration with `just function` and take that
DROP FUNCTION line out of it, leaving the CREATE OR REPLACE.
*/
CREATE OR REPLACE FUNCTION deck_group_by_valid(p_group_by text[]) RETURNS boolean
    IMMUTABLE
    PARALLEL SAFE
    LANGUAGE sql
AS
$$
SELECT cardinality(p_group_by) <= 3
           AND array_position(p_group_by, NULL) IS NULL
           AND cardinality(p_group_by) = (SELECT count(DISTINCT g) FROM unnest(p_group_by) g)
           AND NOT EXISTS (SELECT 1
                           FROM unnest(p_group_by) g
                           WHERE g NOT IN ('card_type', 'kind')
                             AND g !~ '^property:\S(.{0,58}\S)?$')
$$;
    -- ------------------------------------------------------------

    RAISE NOTICE '[%] DONE MAKE_FUNCTION.SH', clock_timestamp();
END $migrate$;

-- migrate:down

