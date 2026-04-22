//! Implementation of get_cell_lifecycle using Rich Indexer.
//!
//! This provides an indexed version of get_cell_lifecycle that includes
//! the consumed_by_tx field, which is not available in the RocksDB version.

use crate::indexer::to_fixed_array;
use crate::store::SQLXPool;

use ckb_indexer_sync::Error;
use ckb_jsonrpc_types::{BlockNumber, CellOutput, CellWithLifecycle, JsonBytes, OutPoint};
use ckb_types::packed::{CellOutputBuilder, OutPointBuilder, ScriptBuilder};
use ckb_types::prelude::*;
use ckb_types::H256;
use sqlx::{any::AnyRow, Row};

use super::AsyncRichIndexerHandle;

impl AsyncRichIndexerHandle {
    /// Get cell lifecycle information using the Rich Indexer.
    ///
    /// This is an indexed version of get_cell_lifecycle that queries the SQLite/Postgres
    /// database instead of RocksDB. It provides the same information plus the
    /// `consumed_by_tx` field which identifies which transaction consumed the cell.
    ///
    /// Returns None if the cell is not found in the indexer.
    pub async fn get_cell_lifecycle(
        &self,
        out_point: OutPoint,
        with_data: bool,
    ) -> Result<Option<CellWithLifecycle>, Error> {
        let tx_hash: H256 = out_point.tx_hash.clone();
        let output_index: u32 = out_point.index.into();

        // Build SQL query to get cell with lifecycle information.
        let data_field = if with_data {
            "output.data AS output_data"
        } else {
            "NULL AS output_data"
        };

        let sql = format!(
            r#"
            SELECT
                ckb_transaction.tx_hash,
                output.output_index,
                output.capacity,
                {data_field},
                lock_script.code_hash AS lock_code_hash,
                lock_script.hash_type AS lock_hash_type,
                lock_script.args AS lock_args,
                type_script.code_hash AS type_code_hash,
                type_script.hash_type AS type_hash_type,
                type_script.args AS type_args,
                block.block_number AS created_block_number,
                consumed_block.block_number AS consumed_block_number,
                consumed_tx.tx_hash AS consumed_by_tx
            FROM output
            JOIN ckb_transaction ON output.tx_id = ckb_transaction.id
            JOIN block ON ckb_transaction.block_id = block.id
            JOIN script AS lock_script ON output.lock_script_id = lock_script.id
            LEFT JOIN script AS type_script ON output.type_script_id = type_script.id
            LEFT JOIN input ON input.output_id = output.id
            LEFT JOIN ckb_transaction AS consumed_tx ON input.consumed_tx_id = consumed_tx.id
            LEFT JOIN block AS consumed_block ON consumed_tx.block_id = consumed_block.id
            WHERE ckb_transaction.tx_hash = $1 AND output.output_index = $2
            "#
        );

        let query = SQLXPool::new_query(&sql)
            .bind(tx_hash.as_bytes())
            .bind(output_index as i32);

        let rows = self
            .store
            .fetch_all(query)
            .await
            .map_err(|err| Error::DB(err.to_string()))?;

        if rows.is_empty() {
            return Ok(None);
        }

        let row = &rows[0];
        Ok(Some(build_cell_with_lifecycle_from_row(row)))
    }
}

/// Build a CellWithLifecycle from a database row.
fn build_cell_with_lifecycle_from_row(row: &AnyRow) -> CellWithLifecycle {
    let out_point = OutPointBuilder::default()
        .tx_hash(to_fixed_array::<32>(&row.get::<Vec<u8>, _>("tx_hash")))
        .index(row.get::<i32, _>("output_index") as u32)
        .build();

    let lock_script = ScriptBuilder::default()
        .code_hash(to_fixed_array::<32>(
            &row.get::<Vec<u8>, _>("lock_code_hash"),
        ))
        .hash_type(row.get::<i16, _>("lock_hash_type") as u8)
        .args(row.get::<Vec<u8>, _>("lock_args"))
        .build();

    let type_script = row
        .get::<Option<Vec<u8>>, _>("type_code_hash")
        .as_ref()
        .map(|value| {
            ScriptBuilder::default()
                .code_hash(to_fixed_array::<32>(value))
                .hash_type(row.get::<Option<i16>, _>("type_hash_type").unwrap() as u8)
                .args(row.get::<Option<Vec<u8>>, _>("type_args").unwrap())
                .build()
        });

    let output = CellOutputBuilder::default()
        .capacity(row.get::<i64, _>("capacity") as u64)
        .lock(lock_script)
        .type_(type_script)
        .build();

    let created_block_number = row.get::<i64, _>("created_block_number") as u64;
    let consumed_block_number = row
        .get::<Option<i64>, _>("consumed_block_number")
        .map(|n| n as u64);

    // Get consumed_by_tx hash if present.
    let consumed_by_tx = row
        .get::<Option<Vec<u8>>, _>("consumed_by_tx")
        .map(|bytes| H256::from_slice(&bytes).expect("consumed_by_tx should be 32 bytes"));

    CellWithLifecycle {
        out_point: OutPoint::from(out_point),
        output: CellOutput::from(output),
        output_data: row
            .get::<Option<Vec<u8>>, _>("output_data")
            .map(JsonBytes::from_vec),
        created_block_number: BlockNumber::from(created_block_number),
        consumed_block_number: consumed_block_number.map(BlockNumber::from),
        consumed_by_tx,
    }
}
