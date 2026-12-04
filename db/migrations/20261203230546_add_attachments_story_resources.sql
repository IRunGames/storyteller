-- migrate:up
-- Story resources: the attachments a story's people keep at hand while they
-- play (rulebooks, handouts, maps), listed from a menu on the story's page,
-- its storyboard and its run and play tables.
--
-- story_resource marks a file as one. A PDF is made one as it is uploaded,
-- since that is all a PDF is for here; any other file is made one by its
-- storyteller from its card. shared_with_players says the players see it
-- too: off until the storyteller says so, so an adventure module uploaded
-- for the storyteller's own reading never reaches the table by itself. Only
-- a resource is shared (attachments_shared_is_resource), so taking a file
-- off the list takes it from the players as well.
--
-- preview_url is a picture of a PDF's first page, drawn in the uploader's
-- browser and stored beside it, so the menu and the card show what a file
-- is without anyone downloading it. Null for no preview.
ALTER TABLE attachments
    ADD COLUMN IF NOT EXISTS story_resource      boolean NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS shared_with_players boolean NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS preview_url         text;

DO
$$
    BEGIN
        IF NOT EXISTS (SELECT 1
                       FROM pg_constraint
                       WHERE conname = 'attachments_shared_is_resource') THEN
            ALTER TABLE attachments
                ADD CONSTRAINT attachments_shared_is_resource
                    CHECK (story_resource OR NOT shared_with_players);
        END IF;
    END
$$;

-- What the menu reads: one story's resources.
CREATE INDEX IF NOT EXISTS attachments_story_resource_idx
    ON attachments (id_story)
    WHERE story_resource;

-- migrate:down

