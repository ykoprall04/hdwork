GRANT SELECT ON hdwork2.hd2_bima_state TO 'hdwork_ops_read'@'localhost';
GRANT SELECT ON hdwork2.hd2_bima_snapshot TO 'hdwork_ops_read'@'localhost';
GRANT SELECT, UPDATE (settings, completed_ms, metrics, failure_code, failure_ms, retry_ms)
  ON hdwork2.hd2_bima_state TO 'hdwork_ops_write'@'localhost';
GRANT INSERT, DELETE ON hdwork2.hd2_bima_snapshot TO 'hdwork_ops_write'@'localhost';
