ALTER TABLE team_cards
    MODIFY description VARCHAR(4000) NOT NULL,
    ADD COLUMN source_channel_id VARCHAR(64),
    ADD COLUMN source_message_id VARCHAR(64),
    ADD CONSTRAINT uq_team_cards_source UNIQUE (org_id, source_message_id);
