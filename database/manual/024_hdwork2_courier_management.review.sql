-- Review after 012, 014?017. Apply once, only if the nullable JSON column is absent.
-- INSTANT fails instead of falling back to a table rebuild.
SET SESSION lock_wait_timeout = 5;
ALTER TABLE hdwork2.hd2_courier_inbox ADD COLUMN administrative_closure JSON NULL, ALGORITHM=INSTANT;
