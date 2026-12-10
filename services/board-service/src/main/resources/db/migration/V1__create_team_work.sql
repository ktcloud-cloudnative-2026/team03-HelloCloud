CREATE TABLE team_cards (
    id          BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
    org_id      BIGINT       NOT NULL,
    title       VARCHAR(120) NOT NULL,
    description VARCHAR(2000) NOT NULL,
    stage       VARCHAR(16)  NOT NULL,
    assignee_id VARCHAR(64),
    INDEX idx_team_cards_org (org_id, id)
) CHARACTER SET utf8mb4;
