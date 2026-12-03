-- migrate:up
DO $migrate$
BEGIN
    RAISE NOTICE '[%] START CREATE OR REPLACE FUNCTION', clock_timestamp();

    DROP FUNCTION IF EXISTS immutable_jsonb_search_text;

    -- ------------------------------------------------------------
/*
Every value a jsonb document holds, as words for a search column: each
string, number and boolean at any depth, as text (a string without its
quotes), joined by spaces. Keys are left out, so searching a property's name
("level") does not find every card that has it; so are strings that are web
addresses (starting http://, https:// or www., in any case), whose fragments
would match every card linking the same site. NULL when nothing is left, so
immutable_concat_ws adds nothing for it, as for an empty text column.

_p_update_tables_search_fields builds a jsonb search field
(card_designs.properties, deck_cards.properties) on this. jsonb_path_query
is IMMUTABLE (its _tz form is not, and is not used), and a generated
column's expression must be. The generated columns depend on it, so the DROP
FUNCTION that `just function` writes would fail once they exist: for a later
change, make the migration with `just function` and take that DROP FUNCTION
line out of it, leaving the CREATE OR REPLACE.
*/
CREATE OR REPLACE FUNCTION immutable_jsonb_search_text(p_value jsonb) RETURNS text
    IMMUTABLE
    PARALLEL SAFE
    LANGUAGE sql
AS
$$
SELECT NULLIF(string_agg(item #>> '{}', ' '), '')
FROM jsonb_path_query(p_value, 'strict $.**') AS item
WHERE jsonb_typeof(item) IN ('string', 'number', 'boolean')
  AND NOT (jsonb_typeof(item) = 'string' AND (item #>> '{}') ~* '^(https?://|www\.)')
$$;
    -- ------------------------------------------------------------

    RAISE NOTICE '[%] DONE MAKE_FUNCTION.SH', clock_timestamp();
END $migrate$;

-- migrate:down

