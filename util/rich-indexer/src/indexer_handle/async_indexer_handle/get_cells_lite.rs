use super::*;

use crate::store::SQLXPool;

use ckb_indexer_sync::Error;
use ckb_jsonrpc_types::{
	IndexerCellLite, IndexerPagination, IndexerSearchKeyLite, JsonBytes, OutPoint, Uint32,
};
use sqlx::Row;

impl AsyncRichIndexerHandle {
	/// Get live cells using a simplified, high-performance query.
	///
	/// Uses exact script matching and the compound `(script_id, is_spent)` index.
	/// Results are always ascending — no ORDER BY clause is used because it would
	/// force PostgreSQL to switch to a primary key scan (the original performance bug).
	/// PostgreSQL only.
	pub async fn get_cells_lite(
		&self,
		search_key: IndexerSearchKeyLite,
		limit: Uint32,
		after: Option<JsonBytes>,
	) -> Result<IndexerPagination<IndexerCellLite>, Error> {
		if self.store.db_driver == DBDriver::Sqlite {
			return Err(Error::Params(
				"get_cells_lite is only supported with PostgreSQL".to_string(),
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

		let cursor = if let Some(ref after) = after {
			Some(decode_i64(after.as_bytes())?)
		} else {
			None
		};

		let sql = if cursor.is_some() {
			format!(
				"SELECT o.id, ct.tx_hash, o.output_index, o.capacity \
				 FROM output o \
				 INNER JOIN ckb_transaction ct ON ct.id = o.tx_id \
				 WHERE o.{} = $1 AND o.is_spent = 0 AND o.id > $2 \
				 LIMIT $3",
				script_column
			)
		} else {
			format!(
				"SELECT o.id, ct.tx_hash, o.output_index, o.capacity \
				 FROM output o \
				 INNER JOIN ckb_transaction ct ON ct.id = o.tx_id \
				 WHERE o.{} = $1 AND o.is_spent = 0 \
				 LIMIT $2",
				script_column
			)
		};

		let mut query = SQLXPool::new_query(&sql).bind(script_id);
		if let Some(cursor_val) = cursor {
			query = query.bind(cursor_val);
		}
		query = query.bind(limit as i64);

		let rows = self
			.store
			.fetch_all(query)
			.await
			.map_err(|err| Error::DB(err.to_string()))?;

		let objects: Vec<IndexerCellLite> = rows
			.iter()
			.map(|row| {
				let tx_hash = bytes_to_h256(row.get("tx_hash"));
				let output_index = row.get::<i32, _>("output_index") as u32;
				let capacity = row.get::<i64, _>("capacity") as u64;

				IndexerCellLite {
					out_point: OutPoint {
						tx_hash,
						index: output_index.into(),
					},
					capacity: capacity.into(),
				}
			})
			.collect();

		let last_cursor = rows
			.last()
			.map(|row| JsonBytes::from_vec(row.get::<i64, _>("id").to_le_bytes().to_vec()))
			.unwrap_or_default();

		Ok(IndexerPagination {
			objects,
			last_cursor,
		})
	}
}
