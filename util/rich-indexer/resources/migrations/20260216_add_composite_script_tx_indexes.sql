CREATE INDEX IF NOT EXISTS "idx_output_lock_script_tx_id" ON "output" ("lock_script_id", "tx_id");
CREATE INDEX IF NOT EXISTS "idx_output_type_script_tx_id" ON "output" ("type_script_id", "tx_id");
