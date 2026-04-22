-- 20260105_drop_old_script_indexes.sql

DROP INDEX IF EXISTS "idx_output_table_lock_script_id";
DROP INDEX IF EXISTS "idx_output_table_type_script_id";

CREATE INDEX IF NOT EXISTS "idx_output_table_lock_script_is_spent" ON "output" ("lock_script_id", "is_spent");
CREATE INDEX IF NOT EXISTS "idx_output_table_type_script_is_spent" ON "output" ("type_script_id", "is_spent");
