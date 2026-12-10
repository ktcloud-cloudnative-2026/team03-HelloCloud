ALTER TABLE notification_recipients
    ADD COLUMN email_status VARCHAR(12) NOT NULL DEFAULT 'PENDING',
    ADD COLUMN email_attempts INT NOT NULL DEFAULT 0,
    ADD COLUMN email_next_attempt_at DATETIME(6),
    ADD INDEX idx_email_due (email_status, email_next_attempt_at);
