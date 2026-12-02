    -- Seed data for `system_deck_stocks`: the systems' sets of deck designs,
    -- of which every new story of the system gets a copy.
    --
    -- Basic D&D (-122, see migrations/..._add_basic_dnd_system.sql): Basic
    -- D&D Spells (-1, seed_deck_stocks.sql), first in its set.
    INSERT INTO system_deck_stocks (id_system, id_deck_stock, sort_order)
    VALUES
        (-122, -1, 1);

    -- Palladium Fantasy 2e (-90, seed_systems.sql): Palladium Wizard Spells
    -- (-2), then Palladium Warlock Spells (-3).
    INSERT INTO system_deck_stocks (id_system, id_deck_stock, sort_order)
    VALUES
        (-90, -2, 1),
        (-90, -3, 2);
