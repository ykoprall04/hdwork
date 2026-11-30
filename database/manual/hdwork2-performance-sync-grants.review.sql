-- Review identities and host bindings before running. Accounts must already exist.
GRANT SELECT ON hdwork2.hd2_ps_config TO 'hdwork_ops_read'@'localhost';
GRANT SELECT ON hdwork2.hd2_ps_run TO 'hdwork_ops_read'@'localhost';
GRANT SELECT ON hdwork2.hd2_ps_count TO 'hdwork_ops_read'@'localhost';
GRANT SELECT ON hdwork2.hd2_ps_pic TO 'hdwork_ops_read'@'localhost';
GRANT SELECT ON hdwork2.hd2_ps_weight TO 'hdwork_ops_read'@'localhost';

GRANT SELECT, UPDATE (active_id, auto_sync, first_hour, last_slot, pending_id, sheet_id, tab_name, version) ON hdwork2.hd2_ps_config TO 'hdwork_ops_write'@'localhost';
GRANT SELECT, INSERT, UPDATE (finished_at, state) ON hdwork2.hd2_ps_run TO 'hdwork_ops_write'@'localhost';
GRANT SELECT ON hdwork2.hd2_ps_count TO 'hdwork_ops_write'@'localhost';
GRANT SELECT, INSERT, UPDATE (user_id) ON hdwork2.hd2_ps_pic TO 'hdwork_ops_write'@'localhost';
GRANT SELECT, UPDATE (cancelled, completed) ON hdwork2.hd2_ps_weight TO 'hdwork_ops_write'@'localhost';

GRANT SELECT, UPDATE (active_id, last_slot, pending_id) ON hdwork2.hd2_ps_config TO 'hdwork_performance_sync'@'localhost';
GRANT SELECT, INSERT, DELETE, UPDATE (state, started_at, finished_at, checksum, old_count, new_count, counts, error_message) ON hdwork2.hd2_ps_run TO 'hdwork_performance_sync'@'localhost';
GRANT SELECT, INSERT, DELETE ON hdwork2.hd2_ps_detail TO 'hdwork_performance_sync'@'localhost';
GRANT SELECT, INSERT, DELETE ON hdwork2.hd2_ps_count TO 'hdwork_performance_sync'@'localhost';
GRANT SELECT, INSERT ON hdwork2.hd2_ps_pic TO 'hdwork_performance_sync'@'localhost';
