-- Additions to the existing chatRead / chatWriteFifo profiles only.
-- Apply after the bridge Web build is active and SQL 024 is verified.
GRANT SELECT (administrative_closure, conversation_key, conversation_seq, fifo_release, payload)
 ON hdwork2.hd2_courier_outbox TO 'hdwork_ops_read'@'localhost';
GRANT SELECT (administrative_closure, bot_id, id, last_error_code, payload)
 ON hdwork2.hd2_courier_inbox TO 'hdwork_ops_read'@'localhost';
GRANT UPDATE (administrative_closure, attempts, due_ms, fifo_release, lease_token, lease_until_ms, state)
 ON hdwork2.hd2_courier_outbox TO 'hdwork_ops_write'@'localhost';
GRANT SELECT (administrative_closure, attempts, bot_id, created_at, id, payload, state), UPDATE (administrative_closure, state)
 ON hdwork2.hd2_courier_inbox TO 'hdwork_ops_write'@'localhost';
