-- Manual review after 012, 015 FIFO ACK, 016 FIFO release, and 017 administrative closure.
-- Apply only to the HD Work 2.0 database. No data migration or queue replay.
USE hdwork2;
ALTER TABLE hd2_courier_inbox ADD COLUMN administrative_closure JSON NULL;

-- The current OP_READ grant must be replaced with the expanded column list.
REVOKE SELECT (attempts, bot_id, created_at, delivered_at, due_ms, id, idem_key, last_error_code, lease_until_ms, state, telegram_message_id) ON hdwork2.hd2_courier_outbox FROM 'hdwork_ops_read'@'localhost';
REVOKE SELECT (attempts, created_at, state) ON hdwork2.hd2_courier_inbox FROM 'hdwork_ops_read'@'localhost';
GRANT SELECT (administrative_closure, attempts, bot_id, conversation_key, conversation_seq, created_at, delivered_at, due_ms, fifo_order_id, fifo_release, id, idem_key, last_error_code, lease_until_ms, payload, state, telegram_message_id)
 ON hdwork2.hd2_courier_outbox TO 'hdwork_ops_read'@'localhost';
GRANT SELECT (administrative_closure, attempts, bot_id, created_at, id, last_error_code, payload, state)
 ON hdwork2.hd2_courier_inbox TO 'hdwork_ops_read'@'localhost';

REVOKE UPDATE (id) ON hdwork2.hd2_courier_outbox FROM 'hdwork_ops_write'@'localhost';
GRANT UPDATE (administrative_closure, attempts, due_ms, fifo_release, id, lease_token, lease_until_ms, state)
 ON hdwork2.hd2_courier_outbox TO 'hdwork_ops_write'@'localhost';
GRANT SELECT, UPDATE (administrative_closure, state)
 ON hdwork2.hd2_courier_inbox TO 'hdwork_ops_write'@'localhost';
