//! Implementation of count_cells_by_lifecycle for archive mode.
//!
//! This method provides lifecycle-aware cell counting with capacity totals.
//! It counts live vs consumed cells matching the query, including capacity
//! breakdowns for each category.

use super::*;

use crate::store::SQLXPool;

use ckb_app_config::DBDriver;
use ckb_indexer_sync::Error;
use ckb_jsonrpc_types::{
	CellLifecycleCount, IndexerScriptType, IndexerSearchMode, LifecycleSearchKey,
};
use sql_builder::{name, name::SqlName, SqlBuilder};
use sqlx::Row;

impl AsyncRichIndexerHandle {
	/// Count cells by lifecycle with capacity totals.
	///
	/// Returns the count of live and consumed cells matching the query,
	/// along with the total capacity in each category. This method supports
	/// all LifecycleFilter fields including created_block_range and consumed_block_range.
	pub async fn count_cells_by_lifecycle(
		&self,
		search_key: LifecycleSearchKey,
	) -> Result<CellLifecycleCount, Error> {
		let mut param_index = 1;

		// Build script subquery.
		let script_sub_query_sql = build_query_script_id_sql(
			self.store.db_driver,
			&search_key.script_search_mode,
			&mut param_index,
		)?;

		// Build main query with conditional aggregates.
		let mut query_builder = SqlBuilder::select_from("output");

		// Count live cells (is_spent = 0).
		query_builder.field("COUNT(CASE WHEN output.is_spent = 0 THEN 1 END) AS live_count");
		// Count consumed cells (is_spent = 1).
		query_builder.field("COUNT(CASE WHEN output.is_spent = 1 THEN 1 END) AS consumed_count");
		// Total created = all matching cells.
		query_builder.field("COUNT(*) AS total_created");
		// Capacity of live cells.
		query_builder.field(
			"CAST(COALESCE(SUM(CASE WHEN output.is_spent = 0 THEN output.capacity ELSE 0 END), 0) AS BIGINT) AS capacity_live",
		);
		// Capacity of consumed cells.
		query_builder.field(
			"CAST(COALESCE(SUM(CASE WHEN output.is_spent = 1 THEN output.capacity ELSE 0 END), 0) AS BIGINT) AS capacity_consumed",
		);

		// Join with query script.
		query_builder.join(format!("{} AS query_script", script_sub_query_sql));
		match search_key.script_type {
			IndexerScriptType::Lock => {
				query_builder.on("output.lock_script_id = query_script.id");
			}
			IndexerScriptType::Type => {
				query_builder.on("output.type_script_id = query_script.id");
			}
		}

		// Join with transaction and block for created_block_range filter.
		query_builder
			.join("ckb_transaction")
			.on("output.tx_id = ckb_transaction.id")
			.join("block")
			.on("ckb_transaction.block_id = block.id");

		// Join with secondary script table if needed for filter.
		if let Some(ref filter) = search_key.filter {
			if filter.script.is_some() || filter.script_len_range.is_some() {
				match search_key.script_type {
					IndexerScriptType::Lock => {
						query_builder
							.left()
							.join(name!("script";"type_script"))
							.on("output.type_script_id = type_script.id");
					}
					IndexerScriptType::Type => {
						query_builder
							.left()
							.join(name!("script";"lock_script"))
							.on("output.lock_script_id = lock_script.id");
					}
				}
			}
		}

		// Always join with consumed block info for lifecycle queries.
		query_builder
			.left()
			.join("input")
			.on("input.output_id = output.id")
			.left()
			.join(name!("ckb_transaction";"consumed_tx"))
			.on("input.consumed_tx_id = consumed_tx.id")
			.left()
			.join(name!("block";"consumed_block"))
			.on("consumed_tx.block_id = consumed_block.id");

		// Apply consumed_block_range filter.
		if let Some(ref filter) = search_key.filter {
			if let Some(ref consumed_range) = filter.consumed_block_range {
				if consumed_range.is_never_consumed_only() {
					// Empty array []: only live cells.
					query_builder.and_where("output.is_spent = 0");
				} else if consumed_range.includes_never_consumed() {
					// Single element [A]: consumed >= A OR never consumed.
					if let Some(lower) = consumed_range.lower_bound() {
						let lower_val: u64 = lower.into();
						query_builder.and_where(format!(
							"(output.is_spent = 0 OR consumed_block.block_number >= {})",
							lower_val as i64
						));
					}
				} else {
					// Two elements: consumed cells only with range bounds.
					query_builder.and_where("output.is_spent = 1");
					if let Some(lower) = consumed_range.lower_bound() {
						let lower_val: u64 = lower.into();
						query_builder.and_where_ge("consumed_block.block_number", lower_val as i64);
					}
					if let Some(upper) = consumed_range.upper_bound() {
						let upper_val: u64 = upper.into();
						query_builder.and_where_lt("consumed_block.block_number", upper_val as i64);
					}
				}
			}
		}

		// Apply lifecycle filter conditions.
		build_lifecycle_count_filter(
			self.store.db_driver,
			&mut query_builder,
			&search_key,
			&mut param_index,
		);

		// Build SQL string.
		let sql = query_builder
			.sql()
			.map_err(|err| Error::DB(err.to_string()))?
			.trim_end_matches(';')
			.to_string();

		// Bind parameters.
		let mut query = SQLXPool::new_query(&sql);

		// Bind script search parameters.
		query = query
			.bind(search_key.script.code_hash.as_bytes())
			.bind(search_key.script.hash_type as i16);
		match &search_key.script_search_mode {
			Some(IndexerSearchMode::Prefix) | None => {
				query = query
					.bind(search_key.script.args.as_bytes())
					.bind(get_binary_upper_boundary(search_key.script.args.as_bytes()));
			}
			Some(IndexerSearchMode::Exact) => {
				query = query.bind(search_key.script.args.as_bytes());
			}
			Some(IndexerSearchMode::Partial) => match self.store.db_driver {
				DBDriver::Postgres => {
					let new_args = escape_and_wrap_for_postgres_like(&search_key.script.args);
					query = query.bind(new_args);
				}
				DBDriver::Sqlite => {
					query = query.bind(search_key.script.args.as_bytes());
				}
			},
		}

		// Bind filter parameters.
		if let Some(filter) = search_key.filter.as_ref() {
			if let Some(script) = filter.script.as_ref() {
				query = query
					.bind(script.code_hash.as_bytes())
					.bind(script.hash_type as i16);
				// Default prefix search for filter script.
				query = query
					.bind(script.args.as_bytes())
					.bind(get_binary_upper_boundary(script.args.as_bytes()))
			}
			if let Some(data) = &filter.output_data {
				match &filter.output_data_filter_mode {
					Some(IndexerSearchMode::Prefix) | None => {
						query = query
							.bind(data.as_bytes())
							.bind(get_binary_upper_boundary(data.as_bytes()));
					}
					Some(IndexerSearchMode::Exact) => {
						query = query.bind(data.as_bytes());
					}
					Some(IndexerSearchMode::Partial) => match self.store.db_driver {
						DBDriver::Postgres => {
							let new_data = escape_and_wrap_for_postgres_like(data);
							query = query.bind(new_data);
						}
						DBDriver::Sqlite => {
							query = query.bind(data.as_bytes());
						}
					},
				}
			}
		}

		let mut tx = self
			.store
			.transaction()
			.await
			.map_err(|err| Error::DB(err.to_string()))?;

		// Fetch counts and capacities.
		let row = query
			.fetch_one(&mut *tx)
			.await
			.map_err(|err| Error::DB(err.to_string()))?;

		let live_count = row.get::<i64, _>("live_count") as u64;
		let consumed_count = row.get::<i64, _>("consumed_count") as u64;
		let total_created = row.get::<i64, _>("total_created") as u64;
		let capacity_live = row.get::<i64, _>("capacity_live") as u64;
		let capacity_consumed = row.get::<i64, _>("capacity_consumed") as u64;

		// Fetch tip block info.
		let (block_hash, block_number) = SQLXPool::new_query(
			r#"
            SELECT block_hash, block_number FROM block
            ORDER BY id DESC
            LIMIT 1
            "#,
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
		.unwrap_or_else(|| (ckb_types::H256::default(), 0));

		tx.commit()
			.await
			.map_err(|err| Error::DB(err.to_string()))?;

		Ok(CellLifecycleCount {
			live_count: live_count.into(),
			consumed_count: consumed_count.into(),
			total_created: total_created.into(),
			capacity_live: capacity_live.into(),
			capacity_consumed: capacity_consumed.into(),
			block_hash,
			block_number: block_number.into(),
		})
	}
}

/// Build filter conditions for lifecycle count queries.
fn build_lifecycle_count_filter(
	db_driver: DBDriver,
	query_builder: &mut SqlBuilder,
	search_key: &LifecycleSearchKey,
	param_index: &mut usize,
) {
	let filter = convert_lifecycle_count_filter_max_values(&search_key.filter);

	if let Some(ref filter) = filter {
		// Secondary script filter.
		if filter.script.is_some() {
			match search_key.script_type {
				IndexerScriptType::Lock => {
					query_builder.and_where_eq("type_script.code_hash", format!("${}", param_index));
					*param_index += 1;
					query_builder.and_where_eq("type_script.hash_type", format!("${}", param_index));
					*param_index += 1;
					query_builder.and_where_ge("type_script.args", format!("${}", param_index));
					*param_index += 1;
					query_builder.and_where_lt("type_script.args", format!("${}", param_index));
					*param_index += 1;
				}
				IndexerScriptType::Type => {
					query_builder.and_where_eq("lock_script.code_hash", format!("${}", param_index));
					*param_index += 1;
					query_builder.and_where_eq("lock_script.hash_type", format!("${}", param_index));
					*param_index += 1;
					query_builder.and_where_ge("lock_script.args", format!("${}", param_index));
					*param_index += 1;
					query_builder.and_where_lt("lock_script.args", format!("${}", param_index));
					*param_index += 1;
				}
			}
		}

		// Script length range filter.
		if let Some(script_len_range) = &filter.script_len_range {
			match search_key.script_type {
				IndexerScriptType::Lock => {
					add_filter_script_len_range_conditions(query_builder, "type", script_len_range);
				}
				IndexerScriptType::Type => {
					add_filter_script_len_range_conditions(query_builder, "lock", script_len_range);
				}
			}
		}

		// Output data length range filter.
		if let Some(data_len_range) = &filter.output_data_len_range {
			query_builder.and_where_ge("LENGTH(output.data)", data_len_range.start());
			query_builder.and_where_lt("LENGTH(output.data)", data_len_range.end());
		}

		// Output capacity range filter.
		if let Some(capacity_range) = &filter.output_capacity_range {
			query_builder.and_where_ge("output.capacity", capacity_range.start());
			query_builder.and_where_lt("output.capacity", capacity_range.end());
		}

		// Created block range filter.
		if let Some(created_range) = &filter.created_block_range {
			query_builder.and_where_ge("block.block_number", created_range.start());
			query_builder.and_where_lt("block.block_number", created_range.end());
		}

		// Output data filter.
		if filter.output_data.is_some() {
			match filter.output_data_filter_mode {
				Some(IndexerSearchMode::Prefix) | None => {
					query_builder.and_where_ge("output.data", format!("${}", param_index));
					*param_index += 1;
					query_builder.and_where_lt("output.data", format!("${}", param_index));
					*param_index += 1;
				}
				Some(IndexerSearchMode::Exact) => {
					query_builder.and_where_eq("output.data", format!("${}", param_index));
					*param_index += 1;
				}
				Some(IndexerSearchMode::Partial) => {
					match db_driver {
						DBDriver::Postgres => {
							query_builder.and_where(format!("output.data LIKE ${}", param_index));
						}
						DBDriver::Sqlite => {
							query_builder
								.and_where(format!("instr(output.data, ${}) > 0", param_index));
						}
					}
					*param_index += 1;
				}
			}
		}
	}
}

/// Convert u64::MAX values to i64::MAX in lifecycle filter ranges.
fn convert_lifecycle_count_filter_max_values(
	filter: &Option<ckb_jsonrpc_types::LifecycleFilter>,
) -> Option<ckb_jsonrpc_types::LifecycleFilter> {
	filter.as_ref().map(|f| {
		let convert_range = |range: &Option<ckb_jsonrpc_types::IndexerRange>|
		 -> Option<ckb_jsonrpc_types::IndexerRange> {
			range.as_ref().map(|r| {
				let start = if (i64::MAX as u64) < u64::from(r.start()) {
					i64::MAX as u64
				} else {
					r.start().into()
				};
				let end = if (i64::MAX as u64) < u64::from(r.end()) {
					i64::MAX as u64
				} else {
					r.end().into()
				};
				ckb_jsonrpc_types::IndexerRange::new(start, end)
			})
		};

		ckb_jsonrpc_types::LifecycleFilter {
			script: f.script.clone(),
			script_len_range: convert_range(&f.script_len_range),
			output_data: f.output_data.clone(),
			output_data_filter_mode: f.output_data_filter_mode,
			output_data_len_range: convert_range(&f.output_data_len_range),
			output_capacity_range: convert_range(&f.output_capacity_range),
			created_block_range: convert_range(&f.created_block_range),
			consumed_block_range: f.consumed_block_range.clone(),
		}
	})
}
