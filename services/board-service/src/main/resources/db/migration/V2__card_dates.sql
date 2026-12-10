ALTER TABLE team_cards
    ADD COLUMN start_date DATE,
    ADD COLUMN due_date DATE,
    ADD CONSTRAINT team_card_date_order CHECK (start_date IS NULL OR due_date IS NULL OR start_date <= due_date);
