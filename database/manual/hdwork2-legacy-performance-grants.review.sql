-- Apply only after the compatible Web grant validator is installed and verified.
GRANT SELECT ON hdwork2.hd2_legacy_perf_source TO 'hdwork_ops_read'@'localhost';
GRANT SELECT ON hdwork2.hd2_legacy_perf_count TO 'hdwork_ops_read'@'localhost';
GRANT SELECT ON hdwork2.hd2_legacy_perf_mapping TO 'hdwork_ops_read'@'localhost';

GRANT SELECT, UPDATE (sheet_id, tab_name, last_attempt_at, last_success_at, result)
  ON hdwork2.hd2_legacy_perf_source TO 'hdwork_ops_write'@'localhost';
GRANT SELECT, INSERT, DELETE ON hdwork2.hd2_legacy_perf_count TO 'hdwork_ops_write'@'localhost';
GRANT SELECT, INSERT, DELETE, UPDATE (user_id) ON hdwork2.hd2_legacy_perf_mapping TO 'hdwork_ops_write'@'localhost';
