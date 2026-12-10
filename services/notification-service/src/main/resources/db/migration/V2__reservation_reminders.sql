ALTER TABLE notifications
    ADD COLUMN source_reservation_id BIGINT,
    ADD COLUMN source_reservation_starts_at DATETIME(6),
    ADD CONSTRAINT uq_notification_reservation UNIQUE (source_reservation_id, source_reservation_starts_at);
