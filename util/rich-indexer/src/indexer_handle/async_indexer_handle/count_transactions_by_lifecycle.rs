//! Implementation of count_transactions_by_lifecycle for archive mode.
//!
//! This method counts transactions by their role (output vs input) for a script.
//! A transaction can be counted in both categories if it both creates and consumes
//! cells matching the script. The total_count is distinct (no double-counting).

use super::*;

use crate::store::SQLXPool;

use ckb_app_config::DBDriver;
use ckb_indexer_sync::Error;
use ckb_jsonrpc_types::{
	IndexerScriptType, IndexerSearchMode, LifecycleSearchKey, TransactionLifecycleCount,
};
use sql_builder::{name, name::SqlName, SqlBuilder};
use sqlx::Row;

impl AsyncRichIndexerHandle {
	/// Count transactions by lifecycle role.
	///
	/// Returns the count of transactions that created cells (output) and
	/// transactions that consumed cells (input) matching the query.
	/// The total_count is the distinct count of all transactions.
	pub async fn count_transactions_by_lifecycle(
		&self,
		search_key: LifecycleSearchKey,
	) -> Result<TransactionLifecycleCount, Error> {
		// Build the UNION subquery for tx_ids from outputs and inputs with io_type marker.
		let sql_union =
			build_tx_lifecycle_union_sub_query(self.store.db_driver, &search_key)?;

		// Wrap with conditional counts and join with block for filtering.
		let mut query_builder = SqlBuilder::select_from(format!("{} AS combined", sql_union));

		// Output transactions (io_type = 1).
		query_builder.field("COUNT(DISTINCT CASE WHEN combined.io_type = 1 THEN combined.tx_id END) AS output_tx_count");
		// Input transactions (io_type = 0).
		query_builder.field("COUNT(DISTINCT CASE WHEN combined.io_type = 0 THEN combined.tx_id END) AS input_tx_count");
		// Total distinct transactions.
		query_builder.field("COUNT(DISTINCT combined.tx_id) AS total_count");

		// Build SQL string.
		let sql = query_builder
			.sql()
			.map_err(|err| Error::DB(err.to_string()))?
			.trim_end_matches(';')
			.to_string();

		// Bind parameters (twice for output and input subqueries).
		let mut query = SQLXPool::new_query(&sql);
		for _ in 0..2 {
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
			if let Some(filter) = search_key.filter.as_ref() {
				if let Some(script) = filter.script.as_ref() {
					query = query
						.bind(script.code_hash.as_bytes())
						.bind(script.hash_type as i16);
					// Default prefix search.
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
		}

		let mut tx = self
			.store
			.transaction()
			.await
			.map_err(|err| Error::DB(err.to_string()))?;

		// Fetch counts.
		let row = query
			.fetch_one(&mut *tx)
			.await
			.map_err(|err| Error::DB(err.to_string()))?;

		let output_tx_count = row.get::<i64, _>("output_tx_count") as u64;
		let input_tx_count = row.get::<i64, _>("input_tx_count") as u64;
		let total_count = row.get::<i64, _>("total_count") as u64;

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

		Ok(TransactionLifecycleCount {
			output_tx_count: output_tx_count.into(),
			input_tx_count: input_tx_count.into(),
			total_count: total_count.into(),
			block_hash,
			block_number: block_number.into(),
		})
	}
}

/// Build a UNION subquery that returns tx_ids with io_type marker (1=output, 0=input).
/// Includes lifecycle filtering (created_block_range, consumed_block_range).
fn build_tx_lifecycle_union_sub_query(
	db_driver: DBDriver,
	search_key: &LifecycleSearchKey,
) -> Result<String, Error> {
	let filter = convert_tx_lifecycle_filter_max_values(&search_key.filter);
	let mut param_index = 1;

	// Query outputs: transactions that created cells matching the script.
	let mut query_output_builder = SqlBuilder::select_from("output");
	query_output_builder
		.field("output.tx_id AS tx_id")
		.field("1 AS io_type");
	query_output_builder.join(format!(
		"{} AS query_script",
		build_query_script_id_sql(db_driver, &search_key.script_search_mode, &mut param_index)?
	));
	match search_key.script_type {
		IndexerScriptType::Lock => {
			query_output_builder.on("output.lock_script_id = query_script.id");
		}
		IndexerScriptType::Type => {
			query_output_builder.on("output.type_script_id = query_script.id");
		}
	}

	// Join with transaction and block for created_block_range filter.
	query_output_builder
		.join("ckb_transaction")
		.on("output.tx_id = ckb_transaction.id")
		.join("block")
		.on("ckb_transaction.block_id = block.id");

	// Join with consumed block info for consumed_block_range filter on outputs.
	// This allows filtering output transactions to only those that created cells
	// which were later consumed in the specified block range.
	query_output_builder
		.left()
		.join("input")
		.on("input.output_id = output.id")
		.left()
		.join(name!("ckb_transaction";"consumed_tx"))
		.on("input.consumed_tx_id = consumed_tx.id")
		.left()
		.join(name!("block";"consumed_block"))
		.on("consumed_tx.block_id = consumed_block.id");

	// Join secondary script table if needed.
	if let Some(ref filter) = filter {
		if filter.script.is_some() || filter.script_len_range.is_some() {
			match search_key.script_type {
				IndexerScriptType::Lock => {
					query_output_builder
						.left()
						.join(name!("script";"type_script"))
						.on("output.type_script_id = type_script.id");
				}
				IndexerScriptType::Type => {
					query_output_builder
						.left()
						.join(name!("script";"lock_script"))
						.on("output.lock_script_id = lock_script.id");
				}
			}
		}
	}

	// Apply created_block_range filter to outputs.
	if let Some(ref filter) = filter {
		if let Some(ref created_range) = filter.created_block_range {
			query_output_builder.and_where_ge("block.block_number", created_range.start());
			query_output_builder.and_where_lt("block.block_number", created_range.end());
		}
	}

	// Apply consumed_block_range filter to outputs.
	// This filters output transactions to only those that created cells matching the
	// consumed_block_range criteria, consistent with count_cells_by_lifecycle behavior.
	if let Some(ref filter) = filter {
		if let Some(ref consumed_range) = filter.consumed_block_range {
			if consumed_range.is_never_consumed_only() {
				// Empty array []: only live cells (not consumed).
				query_output_builder.and_where("output.is_spent = 0");
			} else if consumed_range.includes_never_consumed() {
				// Single element [A]: consumed >= A OR never consumed.
				if let Some(lower) = consumed_range.lower_bound() {
					let lower_val: u64 = lower.into();
					query_output_builder.and_where(format!(
						"(output.is_spent = 0 OR consumed_block.block_number >= {})",
						lower_val as i64
					));
				}
			} else {
				// Two elements [A, B): only consumed cells in range.
				query_output_builder.and_where("output.is_spent = 1");
				if let Some(lower) = consumed_range.lower_bound() {
					let lower_val: u64 = lower.into();
					query_output_builder
						.and_where_ge("consumed_block.block_number", lower_val as i64);
				}
				if let Some(upper) = consumed_range.upper_bound() {
					let upper_val: u64 = upper.into();
					query_output_builder
						.and_where_lt("consumed_block.block_number", upper_val as i64);
				}
			}
		}
	}

	// Apply other lifecycle filters to outputs.
	build_tx_lifecycle_filter(db_driver, &mut query_output_builder, search_key, &mut param_index);

	// Query inputs: transactions that consumed cells matching the script.
	let mut query_input_builder = SqlBuilder::select_from("input");
	query_input_builder
		.field("input.consumed_tx_id AS tx_id")
		.field("0 AS io_type");
	query_input_builder
		.join("output")
		.on("output.id = input.output_id")
		.join(format!(
			"{} AS query_script",
			build_query_script_id_sql(db_driver, &search_key.script_search_mode, &mut param_index)?
		));
	match search_key.script_type {
		IndexerScriptType::Lock => {
			query_input_builder.on("output.lock_script_id = query_script.id");
		}
		IndexerScriptType::Type => {
			query_input_builder.on("output.type_script_id = query_script.id");
		}
	}

	// Join with consumed transaction and block for consumed_block_range filter.
	query_input_builder
		.join(name!("ckb_transaction";"consumed_tx"))
		.on("input.consumed_tx_id = consumed_tx.id")
		.join(name!("block";"consumed_block"))
		.on("consumed_tx.block_id = consumed_block.id");

	// Join with creation transaction and block for created_block_range filter.
	// This gets the block where the consumed cell was originally created.
	query_input_builder
		.join("ckb_transaction")
		.on("output.tx_id = ckb_transaction.id")
		.join("block")
		.on("ckb_transaction.block_id = block.id");

	// Join secondary script table if needed.
	if let Some(ref filter) = filter {
		if filter.script.is_some() || filter.script_len_range.is_some() {
			match search_key.script_type {
				IndexerScriptType::Lock => {
					query_input_builder
						.left()
						.join(name!("script";"type_script"))
						.on("output.type_script_id = type_script.id");
				}
				IndexerScriptType::Type => {
					query_input_builder
						.left()
						.join(name!("script";"lock_script"))
						.on("output.lock_script_id = lock_script.id");
				}
			}
		}
	}

	// Apply created_block_range filter to inputs.
	// This filters to only count transactions that consumed cells created within the range.
	if let Some(ref filter) = filter {
		if let Some(ref created_range) = filter.created_block_range {
			query_input_builder.and_where_ge("block.block_number", created_range.start());
			query_input_builder.and_where_lt("block.block_number", created_range.end());
		}
	}

	// Apply consumed_block_range filter to inputs.
	// Note: consumed_block_range is applied differently here than in cell lifecycle queries.
	// For transaction counts, we filter the consumed transactions directly.
	if let Some(ref filter) = filter {
		if let Some(ref consumed_range) = filter.consumed_block_range {
			// For transaction lifecycle counts, an empty array means "no consumed transactions".
			if consumed_range.is_never_consumed_only() {
				// Empty array []: exclude all consumed transactions.
				// This is handled by the WHERE FALSE clause, effectively returning no input rows.
				query_input_builder.and_where("1 = 0");
			} else if consumed_range.includes_never_consumed() {
				// Single element [A]: consumed >= A.
				// For transactions, we only count transactions that consumed cells.
				if let Some(lower) = consumed_range.lower_bound() {
					let lower_val: u64 = lower.into();
					query_input_builder
						.and_where_ge("consumed_block.block_number", lower_val as i64);
				}
			} else {
				// Two elements [A, B): consumed in range.
				if let Some(lower) = consumed_range.lower_bound() {
					let lower_val: u64 = lower.into();
					query_input_builder
						.and_where_ge("consumed_block.block_number", lower_val as i64);
				}
				if let Some(upper) = consumed_range.upper_bound() {
					let upper_val: u64 = upper.into();
					query_input_builder
						.and_where_lt("consumed_block.block_number", upper_val as i64);
				}
			}
		}
	}

	// Apply other lifecycle filters to inputs.
	build_tx_lifecycle_filter(db_driver, &mut query_input_builder, search_key, &mut param_index);

	let sql_query_input = query_input_builder
		.sql()
		.map_err(|err| Error::DB(err.to_string()))?
		.trim_end_matches(';')
		.to_string();

	let sql_union = query_output_builder
		.union_all(&sql_query_input)
		.subquery()
		.map_err(|err| Error::DB(err.to_string()))?
		.trim_end_matches(';')
		.to_string();

	Ok(sql_union)
}

/// Build filter conditions for transaction lifecycle queries.
/// Excludes created_block_range and consumed_block_range (applied at subquery level).
fn build_tx_lifecycle_filter(
	db_driver: DBDriver,
	query_builder: &mut SqlBuilder,
	search_key: &LifecycleSearchKey,
	param_index: &mut usize,
) {
	let filter = convert_tx_lifecycle_filter_max_values(&search_key.filter);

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
fn convert_tx_lifecycle_filter_max_values(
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
