    -- Seed data for `s_hand_types`: the eight layouts a hand can take.
    -- custom_properties carries the defaults a layout needs: the slot names
    -- of a character hand, the states of a stack.
    INSERT INTO s_hand_types (id_hand_type, type_title, details, custom_properties)
    VALUES
        (-1, 'grid',           'A wrapping grid of cards',                       NULL),
        (-2, 'block',          'One horizontal row that scrolls sideways',       NULL),
        (-3, 'block-vertical', 'One vertical column',                            NULL),
        (-4, 'character',      'Equipment slots, one card in each',              '{"slots": ["Head", "Body", "Main hand", "Off hand"]}'::jsonb),
        (-5, 'select',         'A dropdown of selectable cards; one is active',  NULL),
        (-6, 'track',          'A sequence with one card showing',               NULL),
        (-7, 'current',        'Current effects, toggled on and off',            NULL),
        (-8, 'stack',          'A pile that opens and closes',                   '{"states": ["open", "closed"]}'::jsonb);
