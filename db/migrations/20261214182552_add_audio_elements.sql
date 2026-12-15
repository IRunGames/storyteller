-- migrate:up

-- elements.audio_mode: how an AUDIO element plays, EFFECT (a pulse that saves
-- nothing but its settings) or BACKGROUND (playback state saved on the
-- scene link). Required for AUDIO and NULL for every other kind.
ALTER TABLE elements
    ADD COLUMN IF NOT EXISTS audio_mode varchar;

-- scene_elements.playback_info: one object, or NULL for a link never played:
-- see the spec's table of keys.
ALTER TABLE scene_elements
    ADD COLUMN IF NOT EXISTS playback_info jsonb;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'elements'::regclass
          AND conname = 'elements_audio_mode_check'
    ) THEN
        ALTER TABLE elements
            ADD CONSTRAINT elements_audio_mode_check
            CHECK ((kind = 'AUDIO') = (audio_mode IS NOT NULL)
                   AND (audio_mode IS NULL OR audio_mode IN ('EFFECT', 'BACKGROUND')));
    END IF;
END
$$;

COMMENT ON COLUMN elements.audio_mode IS
    'How an AUDIO element plays: EFFECT or BACKGROUND. NULL for every other kind, required for AUDIO.';
COMMENT ON COLUMN scene_elements.playback_info IS
    'The saved playback state of the element''s audio in this scene, one object; NULL for a link never played.';

-- At most one audio file per element, as at most one cover per holder.
CREATE UNIQUE INDEX IF NOT EXISTS attachment_uses_one_audio_idx
    ON attachment_uses (kind, external_id)
    WHERE tags @> ARRAY['audio'];

-- migrate:down
