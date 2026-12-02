-- Apply manually after review. No operational order or MODOROSO tables are changed.
USE hdwork2;

CREATE TABLE IF NOT EXISTS hd2_legacy_perf_source (
  command ENUM('order','mo','config_psb') NOT NULL PRIMARY KEY,
  sheet_id VARCHAR(128) NULL,
  tab_name VARCHAR(100) NULL,
  last_attempt_at DATETIME(3) NULL,
  last_success_at DATETIME(3) NULL,
  result JSON NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO hd2_legacy_perf_source(command) VALUES ('order'),('mo'),('config_psb');

CREATE TABLE IF NOT EXISTS hd2_legacy_perf_count (
  command ENUM('order','mo','config_psb') NOT NULL,
  business_day DATE NOT NULL,
  agent_name VARCHAR(160) COLLATE utf8mb4_0900_bin NOT NULL,
  completed INT UNSIGNED NOT NULL,
  PRIMARY KEY (command, business_day, agent_name),
  KEY legacy_perf_agent (agent_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS hd2_legacy_perf_mapping (
  agent_name VARCHAR(160) COLLATE utf8mb4_0900_bin NOT NULL PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
