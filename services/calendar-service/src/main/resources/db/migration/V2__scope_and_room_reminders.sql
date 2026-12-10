ALTER TABLE team_calendar_entries
    ADD COLUMN personal BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN reminder_minutes_before INTEGER NOT NULL DEFAULT 0 CHECK (reminder_minutes_before >= 0),
    ADD COLUMN remind_at TIMESTAMP,
    ADD CONSTRAINT personal_entries_have_no_room CHECK (NOT personal OR room = '');

CREATE INDEX idx_calendar_pending_reminders
    ON team_calendar_entries (remind_at) WHERE remind_at IS NOT NULL;
