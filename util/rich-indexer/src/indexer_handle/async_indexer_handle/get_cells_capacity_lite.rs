use super::*;

use crate::store::SQLXPool;

use ckb_indexer_sync::Error;
use ckb_jsonrpc_types::{IndexerCellsCapacityLite, IndexerSearchKeyLite};
use sqlx::Row;

impl AsyncRichIndexerHandle {
	/// Get cells capacity using a simplified, high-performance query.
	///
	/// Uses exact script matching and the compound `(script_id, is_spent)` index.
	/// Avoids unnecessary JOINs to ckb_transaction and block tables.
	/// PostgreSQL only.
	pub async fn get_cells_capacity_lite(
		&self,
		search_key: IndexerSearchKeyLite,
	) -> Result<IndexerCellsCapacityLite, Error> {
		if self.store.db_driver == DBDriver::Sqlite {
			return Err(Error::Params(
				"get_cells_capacity_lite is only supported with PostgreSQL".to_string(),
			));
		}

		let script_id = match resolve_script_id(&self.store, &search_key.script).await? {
			Some(id) => id,
			None => {
				return self.empty_capacity_result().await;
			}
		};

		let script_column = script_column_name(&search_key.script_type);

		let sql = format!(
			"SELECT CAST(SUM(o.capacity) AS BIGINT) AS total_capacity, \
			        COUNT(*) AS cell_count \
			 FROM output o \
			 WHERE o.{} = $1 AND o.is_spent = 0",
			script_column
		);

		let mut tx = self
			.store
			.transaction()
			.await
			.map_err(|err| Error::DB(err.to_string()))?;

		let row = SQLXPool::new_query(&sql)
			.bind(script_id)
			.fetch_one(&mut *tx)
			.await
			.map_err(|err| Error::DB(err.to_string()))?;

		let total_capacity = row.try_get::<i64, _>("total_capacity").unwrap_or(0) as u64;
		let cell_count = row.get::<i64, _>("cell_count") as u64;

		let (block_hash, block_number) = SQLXPool::new_query(
			"SELECT block_hash, block_number FROM block ORDER BY id DESC LIMIT 1",
		)
		.fetch_optional(&mut *tx)
		.await
		.map(|res| {
			res.map(|row| {
				(
					bytes_to_h256(row.get("block_hash")),
					row.get::<i64, _>("block_number") as u64,
				)
			})
		})
		.map_err(|err| Error::DB(err.to_string()))?
		.unwrap_or_else(|| (H256::default(), 0));

		tx.commit()
			.await
			.map_err(|err| Error::DB(err.to_string()))?;

		Ok(IndexerCellsCapacityLite {
			capacity: total_capacity.into(),
			cells_count: cell_count.into(),
			block_hash,
			block_number: block_number.into(),
		})
	}

	/// Return a zero-capacity result with current tip block info.
	async fn empty_capacity_result(&self) -> Result<IndexerCellsCapacityLite, Error> {
		let tip = self.get_indexer_tip().await?;
		let (block_hash, block_number) = tip
			.map(|t| (t.block_hash, t.block_number))
			.unwrap_or_else(|| (H256::default(), 0u64.into()));

		Ok(IndexerCellsCapacityLite {
			capacity: 0u64.into(),
			cells_count: 0u64.into(),
			block_hash,
			block_number,
		})
	}
}
