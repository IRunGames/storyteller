-- migrate:up
-- Reshape s_hand_types into the lookup of hand layouts every hand picks from.
--
-- The legacy rows (positive ids) are replaced by the seed that follows
-- (seed_s_hand_types, negative ids). Nothing references them while hands is
-- empty; if hands holds rows this raises rather than guess. Every step is
-- guarded so the file can be run again with no effect.

DO
$$
    BEGIN
        IF to_regclass('s_hand_types') IS NULL THEN
            RAISE EXCEPTION 'Cannot reshape s_hand_types: it does not exist.';
        END IF;

        IF to_regclass('hands') IS NOT NULL AND EXISTS (SELECT 1 FROM hands) THEN
            RAISE EXCEPTION 'Cannot reshape s_hand_types: hands holds rows.';
        END IF;

        DELETE FROM s_hand_types WHERE id_hand_type > 0;

        IF EXISTS (SELECT 1
                   FROM pg_attribute
                   WHERE attrelid = 's_hand_types'::regclass
                     AND attname = 'tags'
                     AND NOT attisdropped) THEN
            ALTER TABLE s_hand_types DROP COLUMN tags;
        END IF;

        ALTER TABLE s_hand_types
            ALTER COLUMN type_title TYPE text,
            ALTER COLUMN type_title SET NOT NULL,
            ALTER COLUMN details TYPE text;

        IF NOT EXISTS (SELECT 1
                       FROM pg_constraint
                       WHERE conrelid = 's_hand_types'::regclass
                         AND conname = 's_hand_types_type_title_key') THEN
            ALTER TABLE s_hand_types
                ADD CONSTRAINT s_hand_types_type_title_key UNIQUE (type_title);
        END IF;

        IF EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conrelid = 's_hand_types'::regclass
                     AND conname = '_hand_types_pk') THEN
            ALTER TABLE s_hand_types
                RENAME CONSTRAINT _hand_types_pk TO s_hand_types_pk;
        END IF;

        IF to_regclass('_hand_types_id_hand_type_seq') IS NOT NULL THEN
            ALTER SEQUENCE _hand_types_id_hand_type_seq
                RENAME TO s_hand_types_id_hand_type_seq;
        END IF;
    END
$$;

-- migrate:down

