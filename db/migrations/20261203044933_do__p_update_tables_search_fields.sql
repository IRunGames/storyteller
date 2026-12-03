-- migrate:up
DO $migrate$
BEGIN
    RAISE NOTICE '[%] START CREATE OR REPLACE PROCEDURE', clock_timestamp();

    DROP PROCEDURE IF EXISTS _p_update_tables_search_fields;

    -- ------------------------------------------------------------
CREATE OR REPLACE PROCEDURE _p_update_tables_search_fields()
    LANGUAGE plpgsql
AS
$$
	/*
====================================================================
- Description -
This procedure will create the search fields for all tables in the current schema that
- have a `search_fields` column in the `_tables` table
- using the name specified in search_field_name, defaulting to `search_text`

If you want this routine to make a new search_text, or remake it, make sure
- the search column in quesion does not exist
TO RECREATE: DROP the search column, then call this routine.

NOTE: We accept text, varchar, text[] and jsonb columns for the search
fields. A text[] column (attachments.tags) is joined with spaces through
immutable_array_to_string, since array_to_string itself is STABLE and a
generated column needs IMMUTABLE. A jsonb column (card_designs.properties)
gives its values, not its keys, through immutable_jsonb_search_text, which
leaves out web addresses.

	 */
DECLARE
	-- Logging
	actionName      VARCHAR DEFAULT '_p_update_tables_search_fields';
	actionVersion   VARCHAR DEFAULT '2026-12-02';
	idLog           BIGINT := _action_log_start(
		actionName,
		actionVersion,
		'_tables',
		(SELECT COUNT(*)
		 FROM _tables)
	                          );

	-- Table-specific variables
	tbl             RECORD;
	search_col_name TEXT;
	col_names       TEXT;
	existing_col    INT;

	-- Results tracking
	processed_count BIGINT DEFAULT 0;
	affected_count  BIGINT DEFAULT 0;
BEGIN

	-- Loop through all tables in the current schema except `_tables`
	FOR tbl IN
		SELECT t.table_name, t.search_field_name, t.search_fields
		FROM _tables t
		WHERE t.search_fields IS NOT NULL
		ORDER BY t.table_name ASC
		LOOP
		  BEGIN
			-- Increment the processed count
			processed_count := processed_count + 1;


			-- Determine the search column name, defaulting to 'search_text'
			search_col_name := COALESCE(tbl.search_field_name, 'search_text');

			-- log working on this table
			PERFORM _action_log_step(idLog, CONCAT('Working on search text field for table: ', tbl.table_name, '.',
			                                       search_col_name),
			                         tbl.table_name::VARCHAR);


			-- Check if the search column already exists
			SELECT COUNT(*)
			INTO existing_col
			FROM information_schema.columns
			WHERE table_schema = current_schema()
				AND table_name = tbl.table_name
				AND column_name = search_col_name;

			-- If the search column does not exist, create it
			IF existing_col = 0 THEN
				-- Build the column list with casting for non-text columns
				SELECT STRING_AGG(
					       CASE
						       WHEN data_type IN ('text', 'character varying') THEN column_name
						       WHEN data_type = 'ARRAY' AND udt_name = '_text'
							       THEN 'immutable_array_to_string(' || column_name || ', '' '')'
						       WHEN data_type = 'jsonb'
							       THEN 'immutable_jsonb_search_text(' || column_name || ')'
						       ELSE 'CAST(' || column_name || ' AS TEXT)'
						       END, ', ' ORDER BY ordinal_position)
				INTO col_names
				FROM information_schema.columns
				WHERE table_schema = current_schema()
					AND table_name = tbl.table_name
					AND column_name = ANY (tbl.search_fields)
				-- casting dates is illegal, so skip anything that is not text,
				-- an array of it, or jsonb.
				AND (data_type IN ('text', 'character varying', 'jsonb')
				     OR (data_type = 'ARRAY' AND udt_name = '_text'));

				-- Execute the ALTER TABLE statement to add the generated column
				IF col_names IS NOT NULL THEN
					EXECUTE FORMAT(
						'ALTER TABLE %I ADD COLUMN %I TEXT GENERATED ALWAYS AS (immutable_concat_ws('' '', %s)) STORED',
						tbl.table_name, search_col_name, col_names
					        );

					-- Increment the affected count
					affected_count := affected_count + 1;

					-- log added search column
					PERFORM _action_log_step(idLog, CONCAT('Added search column: ', search_col_name, ' to ', tbl.table_name),
					                         tbl.table_name::VARCHAR, 1);

					-- Reached only when the column did not exist and was built.
					PERFORM _log_table_activity(tbl.table_name, 'success', 'create_column',
						jsonb_build_object('procedure', '_p_update_tables_search_fields',
						                   'feature', 'search_fields', 'target', search_col_name,
						                   'detail', col_names));
				ELSE
					-- Declared search_fields that match no text column at all.
					-- Nothing is built, and saying so is the only way the
					-- caller finds out the declaration was unusable.
					PERFORM _log_table_activity(tbl.table_name, 'error', 'configure_search_fields',
						jsonb_build_object('procedure', '_p_update_tables_search_fields',
						                   'feature', 'search_fields', 'target', search_col_name,
						                   'detail', 'no text columns matched search_fields: '
						                             || array_to_string(tbl.search_fields, ', ')));
				END IF;

			ELSE
				PERFORM _action_log_step(idLog, CONCAT(tbl.table_name, ' already has search column:  [', search_col_name,
				                                       '] ; skipping'), tbl.table_name::VARCHAR);

			END IF;

		  EXCEPTION WHEN OTHERS THEN
			RAISE NOTICE 'Failed to configure search_fields for table: %. Error: %', tbl.table_name, SQLERRM;
			PERFORM _log_table_activity(tbl.table_name, 'error', 'configure_search_fields',
				jsonb_build_object('procedure', '_p_update_tables_search_fields',
				                   'feature', 'search_fields', 'detail', SQLERRM));
		  END;
		END LOOP;

	-- End the action log
	PERFORM _action_log_end(idLog, processed_count, affected_count);
END
$$;
    -- ------------------------------------------------------------

    RAISE NOTICE '[%] DONE MAKE_PROCEDURE.SH', clock_timestamp();
END $migrate$;

-- migrate:down

