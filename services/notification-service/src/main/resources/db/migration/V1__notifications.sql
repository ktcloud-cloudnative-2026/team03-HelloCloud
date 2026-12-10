CREATE TABLE notifications (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    org_id BIGINT NOT NULL,
    sender_id VARCHAR(64) NOT NULL,
    title VARCHAR(120) NOT NULL,
    body TEXT NOT NULL,
    scheduled_at DATETIME(6) NOT NULL,
    canceled_at DATETIME(6),
    INDEX idx_notifications_org_due (org_id, scheduled_at, id)
) CHARACTER SET utf8mb4;

CREATE TABLE notification_recipients (
    notification_id BIGINT NOT NULL,
    user_id VARCHAR(64) NOT NULL,
    read_at DATETIME(6),
    PRIMARY KEY (notification_id, user_id),
    INDEX idx_notification_recipient (user_id, notification_id),
    CONSTRAINT fk_notification_recipient FOREIGN KEY (notification_id) REFERENCES notifications(id)
) CHARACTER SET utf8mb4;

CREATE TABLE notification_settings (
    user_id VARCHAR(64) NOT NULL PRIMARY KEY,
    web_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    email_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    work_start TIME NOT NULL DEFAULT '09:00:00',
    work_end TIME NOT NULL DEFAULT '18:00:00',
    time_zone VARCHAR(64) NOT NULL DEFAULT 'Asia/Seoul'
) CHARACTER SET utf8mb4;
