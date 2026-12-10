CREATE TABLE google_connections (
    user_id VARCHAR(64) PRIMARY KEY,
    refresh_token TEXT NOT NULL
);
CREATE TABLE google_auth_states (
    nonce UUID PRIMARY KEY,
    user_id VARCHAR(64) NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE team_calendar_entries ADD COLUMN google_event_id UUID NOT NULL DEFAULT gen_random_uuid();
CREATE TABLE google_sync_jobs (
    event_id UUID PRIMARY KEY,
    user_id VARCHAR(64) NOT NULL REFERENCES google_connections(user_id) ON DELETE CASCADE,
    title VARCHAR(120),
    room VARCHAR(100),
    starts_at TIMESTAMP,
    ends_at TIMESTAMP,
    canceled BOOLEAN NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE FUNCTION stage_google_calendar_event() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
    item team_calendar_entries;
    canceled BOOLEAN;
BEGIN
    IF TG_OP = 'UPDATE' AND (NEW.title, NEW.room, NEW.starts_at, NEW.ends_at)
                            IS NOT DISTINCT FROM (OLD.title, OLD.room, OLD.starts_at, OLD.ends_at) THEN
        RETURN NULL;
    END IF;
    IF TG_OP = 'DELETE' THEN
        item := OLD;
        canceled := TRUE;
        IF item.room = '' THEN RETURN NULL; END IF;
    ELSE
        item := NEW;
        canceled := item.room = '';
        IF canceled AND (TG_OP = 'INSERT' OR OLD.room = '') THEN RETURN NULL; END IF;
    END IF;
    INSERT INTO google_sync_jobs (event_id, user_id, title, room, starts_at, ends_at, canceled)
    SELECT item.google_event_id, item.author_id, item.title, item.room, item.starts_at, item.ends_at, canceled
    FROM google_connections WHERE user_id = item.author_id
    ON CONFLICT (event_id) DO UPDATE SET title = EXCLUDED.title, room = EXCLUDED.room,
        starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at, canceled = EXCLUDED.canceled,
        attempts = 0, next_attempt_at = now();
    RETURN NULL;
END;
$$;

CREATE TRIGGER stage_google_calendar_changes
AFTER INSERT OR UPDATE OR DELETE ON team_calendar_entries
FOR EACH ROW EXECUTE FUNCTION stage_google_calendar_event();
