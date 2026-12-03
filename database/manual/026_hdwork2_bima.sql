-- Review and apply manually after deploying the compatible grant validator.
CREATE TABLE hdwork2.hd2_bima_state (
  id TINYINT UNSIGNED PRIMARY KEY,
  settings JSON NOT NULL,
  completed_ms BIGINT UNSIGNED NULL,
  metrics JSON NULL,
  failure_code VARCHAR(40) CHARACTER SET ascii NULL,
  failure_ms BIGINT UNSIGNED NULL,
  retry_ms BIGINT UNSIGNED NOT NULL DEFAULT 0
) ENGINE=InnoDB;

INSERT INTO hdwork2.hd2_bima_state (id, settings)
VALUES (1, '{"enabled":false,"start":"07:30","stop":"22:00","interval":10}');

-- One row per covered key, including valid empty arrays. Each array contains
-- every distinct WO with its status and the source date string as received.
CREATE TABLE hdwork2.hd2_bima_snapshot (
  lookup_key VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  workorders JSON NOT NULL
) ENGINE=InnoDB;
