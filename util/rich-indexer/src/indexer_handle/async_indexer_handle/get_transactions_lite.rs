use super::*;

use crate::store::SQLXPool;

use ckb_indexer_sync::Error;
use ckb_jsonrpc_types::{
	IndexerOrder, IndexerPagination, IndexerSearchKeyLite, IndexerTxLite, JsonBytes, Uint32,
};
use sqlx::Row;

impl AsyncRichIndexerHandle {
	/// Get transactions using a simplified, high-performance query.
	///
	/// Uses the compound `(script_id, tx_id)` index for an index-only scan.
	/// Collects both creation and consumption tx_ids via a CTE with LEFT JOIN
	/// to input, deduplicates with UNION, then resolves tx_hashes in a second query.
	/// PostgreSQL only.
	pub async fn get_transactions_lite(
		&self,
		search_key: IndexerSearchKeyLite,
		order: IndexerOrder,
		limit: Uint32,
		after: Option<JsonBytes>,
	) -> Result<IndexerPagination<IndexerTxLite>, Error> {
		if self.store.db_driver == DBDriver::Sqlite {
			return Err(Error::Params(
				"get_transactions_lite is only supported with PostgreSQL".to_string(),
			));
		}

		let limit = limit.value() as usize;
		if limit == 0 || limit > self.request_limit {
			return Err(Error::Params(format!(
				"limit must be between 1 and {}",
				self.request_limit
			)));
		}

		let script_id = match resolve_script_id(&self.store, &search_key.script).await? {
			Some(id) => id,
			None => {
				return Ok(IndexerPagination {
					objects: vec![],
					last_cursor: JsonBytes::default(),
				});
			}
		};

		let script_column = script_column_name(&search_key.script_type);

		let (order_sql, cmp_op) = match order {
			IndexerOrder::Asc => ("ASC", ">"),
			IndexerOrder::Desc => ("DESC", "<"),
		};

		let cursor = if let Some(ref after) = after {
			Some(decode_i64(after.as_bytes())?)
		} else {
			None
		};

		// Oversample to compensate for UNION dedup reducing row count.
		let oversample = (limit * 2) as i64;

		// The cursor is applied both to the CTE (for efficient index scanning)
		// AND to the final all_txids result. The CTE cursor on o.tx_id skips
		// already-scanned outputs, while the final cursor filters out any
		// consumed_tx_ids that were already returned on a previous page.
		let cte_cursor_clause = if cursor.is_some() {
			format!("AND o.tx_id {} $2", cmp_op)
		} else {
			String::new()
		};

		let final_cursor_clause = if cursor.is_some() {
			format!("WHERE tx_id {} $4", cmp_op)
		} else {
			String::new()
		};

		// Step 1: CTE to collect and deduplicate tx_ids.
		let cte_sql = format!(
			"WITH cell_page AS ( \
				SELECT o.tx_id, i.consumed_tx_id \
				FROM output o \
				LEFT JOIN input i ON i.output_id = o.id \
				WHERE o.{script_column} = $1 {cte_cursor_clause} \
				ORDER BY o.tx_id {order_sql} \
				LIMIT ${oversample_param} \
			), \
			all_txids AS ( \
				SELECT tx_id FROM cell_page \
				UNION \
				SELECT consumed_tx_id FROM cell_page WHERE consumed_tx_id IS NOT NULL \
			) \
			SELECT tx_id FROM all_txids {final_cursor_clause} \
			ORDER BY tx_id {order_sql} LIMIT ${limit_param}",
			script_column = script_column,
			cte_cursor_clause = cte_cursor_clause,
			final_cursor_clause = final_cursor_clause,
			order_sql = order_sql,
			oversample_param = if cursor.is_some() { "3" } else { "2" },
			limit_param = if cursor.is_some() { "5" } else { "3" },
		);

		let mut tx = self
			.store
			.transaction()
			.await
			.map_err(|err| Error::DB(err.to_string()))?;

		let mut cte_query = SQLXPool::new_query(&cte_sql).bind(script_id);
		if let Some(cursor_val) = cursor {
			cte_query = cte_query.bind(cursor_val);
		}
		cte_query = cte_query.bind(oversample);
		if let Some(cursor_val) = cursor {
			cte_query = cte_query.bind(cursor_val);
		}
		cte_query = cte_query.bind(limit as i64);

		let tx_id_rows = cte_query
			.fetch_all(&mut *tx)
			.await
			.map_err(|err| Error::DB(err.to_string()))?;

		if tx_id_rows.is_empty() {
			tx.commit()
				.await
				.map_err(|err| Error::DB(err.to_string()))?;
			return Ok(IndexerPagination {
				objects: vec![],
				last_cursor: JsonBytes::default(),
			});
		}

		let tx_ids: Vec<i64> = tx_id_rows
			.iter()
			.map(|row| row.get::<i64, _>("tx_id"))
			.collect();

		// Step 2: Resolve tx_ids to tx_hashes with block_numbers.
		let placeholders: String = tx_ids
			.iter()
			.enumerate()
			.map(|(i, _)| format!("${}", i + 1))
			.collect::<Vec<_>>()
			.join(", ");

		let resolve_sql = format!(
			"SELECT ct.id, ct.tx_hash, b.block_number \
			 FROM ckb_transaction ct \
			 INNER JOIN block b ON b.id = ct.block_id \
			 WHERE ct.id IN ({}) \
			 ORDER BY ct.id {}",
			placeholders, order_sql
		);

		let mut resolve_query = SQLXPool::new_query(&resolve_sql);
		for id in &tx_ids {
			resolve_query = resolve_query.bind(*id);
		}

		let result_rows = resolve_query
			.fetch_all(&mut *tx)
			.await
			.map_err(|err| Error::DB(err.to_string()))?;

		tx.commit()
			.await
			.map_err(|err| Error::DB(err.to_string()))?;

		let objects: Vec<IndexerTxLite> = result_rows
			.iter()
			.map(|row| IndexerTxLite {
				tx_hash: bytes_to_h256(row.get("tx_hash")),
				block_number: (row.get::<i64, _>("block_number") as u64).into(),
			})
			.collect();

		let last_cursor = result_rows
			.last()
			.map(|row| JsonBytes::from_vec(row.get::<i64, _>("id").to_le_bytes().to_vec()))
			.unwrap_or_default();

		Ok(IndexerPagination {
			objects,
			last_cursor,
		})
	}
}
