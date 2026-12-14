-- Apply to the internal report database configured by DB_* (not RAE_DB_*).
CREATE TABLE IF NOT EXISTS feedback_submissions (
  id CHAR(36) NOT NULL PRIMARY KEY,
  owner_id BIGINT NOT NULL,
  idempotency_key CHAR(36) NOT NULL,
  payload_hash CHAR(64) NOT NULL,
  user_name VARCHAR(255) NOT NULL,
  user_email VARCHAR(254) NOT NULL,
  category VARCHAR(32) NOT NULL,
  subject VARCHAR(160) NOT NULL,
  description TEXT NOT NULL,
  created_at DATETIME(6) NOT NULL,
  UNIQUE KEY feedback_owner_key (owner_id, idempotency_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS feedback_attachments (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  feedback_id CHAR(36) NOT NULL,
  filename VARCHAR(80) NOT NULL,
  mime VARCHAR(32) NOT NULL,
  byte_size INT NOT NULL,
  data MEDIUMBLOB NOT NULL,
  CONSTRAINT feedback_attachment_parent FOREIGN KEY (feedback_id) REFERENCES feedback_submissions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS feedback_notifications (
  feedback_id CHAR(36) NOT NULL PRIMARY KEY,
  attempts INT NOT NULL DEFAULT 0,
  next_attempt_at DATETIME(6) NOT NULL,
  lease_token CHAR(36) NULL,
  lease_until DATETIME(6) NULL,
  sent_at DATETIME(6) NULL,
  last_error VARCHAR(500) NULL,
  KEY feedback_notification_due (sent_at, next_attempt_at, lease_until),
  CONSTRAINT feedback_notification_parent FOREIGN KEY (feedback_id) REFERENCES feedback_submissions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
