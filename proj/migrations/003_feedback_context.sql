-- Apply after 002_feedback.sql to the internal report database, not RAE_DB_*.
ALTER TABLE feedback_submissions
  ADD COLUMN report_id VARCHAR(120) NULL,
  ADD COLUMN rae_id VARCHAR(120) NULL,
  ADD COLUMN project_name VARCHAR(500) NULL,
  ADD COLUMN page_number INT UNSIGNED NULL;
