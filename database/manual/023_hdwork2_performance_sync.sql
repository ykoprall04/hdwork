-- Apply manually to the approved HD Work schema.
CREATE TABLE hd2_ps_run (
 id CHAR(36) PRIMARY KEY,
 state VARCHAR(20) NOT NULL,
 actor BIGINT NULL,
 created_at DATETIME(3) NOT NULL DEFAULT (UTC_TIMESTAMP(3)),
 started_at DATETIME(3) NULL,
 finished_at DATETIME(3) NULL,
 checksum CHAR(64) NULL,
 old_count BIGINT NULL,
 new_count BIGINT NULL,
 counts JSON NULL,
 error_message VARCHAR(255) NULL,
 INDEX(state, created_at),
 INDEX(finished_at)
) ENGINE=InnoDB;

CREATE TABLE hd2_ps_config (
 id TINYINT PRIMARY KEY,
 sheet_id VARCHAR(200) NULL,
 tab_name VARCHAR(100) NULL,
 first_hour TINYINT NOT NULL DEFAULT 9,
 auto_sync BOOLEAN NOT NULL DEFAULT FALSE,
 last_slot BIGINT NULL,
 active_id CHAR(36) NULL,
 pending_id CHAR(36) NULL,
 version INT NOT NULL DEFAULT 0
) ENGINE=InnoDB;
INSERT INTO hd2_ps_config(id) VALUES (1);

CREATE TABLE hd2_ps_detail (
 snapshot_id CHAR(36) NOT NULL,
 row_index BIGINT NOT NULL,
 wonum MEDIUMTEXT NOT NULL,
 order_type VARCHAR(10) NOT NULL,
 datel MEDIUMTEXT NOT NULL,
 sto MEDIUMTEXT NOT NULL,
 order_status MEDIUMTEXT NOT NULL,
 pic MEDIUMTEXT NOT NULL,
 order_date DATE NOT NULL,
 PRIMARY KEY(snapshot_id,row_index)
) ENGINE=InnoDB;

CREATE TABLE hd2_ps_count (
 snapshot_id CHAR(36) NOT NULL,
 row_index BIGINT NOT NULL,
 order_date DATE NOT NULL,
 pic MEDIUMTEXT COLLATE utf8mb4_0900_bin NOT NULL,
 datel MEDIUMTEXT NOT NULL,
 sto MEDIUMTEXT NOT NULL,
 order_type VARCHAR(10) NOT NULL,
 order_status MEDIUMTEXT NOT NULL,
 quantity BIGINT NOT NULL,
 PRIMARY KEY(snapshot_id,row_index),
 INDEX(snapshot_id,order_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE hd2_ps_pic (
 pic_hash CHAR(64) PRIMARY KEY,
 pic MEDIUMTEXT COLLATE utf8mb4_0900_bin NOT NULL,
 user_id BIGINT NULL,
 INDEX(user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE hd2_ps_weight (
 order_type VARCHAR(10) PRIMARY KEY,
 completed DECIMAL(7,2) NOT NULL DEFAULT 1,
 cancelled DECIMAL(7,2) NOT NULL DEFAULT 1
) ENGINE=InnoDB;
INSERT INTO hd2_ps_weight(order_type) VALUES ('MODIFY'),('DISCONNECT');
