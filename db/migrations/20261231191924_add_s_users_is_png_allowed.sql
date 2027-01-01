-- migrate:up
-- Whether the user's PNG uploads are stored as they are. For everyone else the
-- browser converts a PNG to WebP before it uploads, since a PNG of a map or a
-- portrait is several times the size of the same picture as WebP, and the
-- upload route refuses a PNG outright. An administrator sets it for someone
-- who needs their PNGs kept byte for byte.
ALTER TABLE s_users ADD COLUMN IF NOT EXISTS is_png_allowed boolean NOT NULL DEFAULT false;

-- migrate:down
