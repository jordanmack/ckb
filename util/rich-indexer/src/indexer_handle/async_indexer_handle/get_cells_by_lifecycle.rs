//! Implementation of get_cells_by_lifecycle for archive mode.

use super::*;

use crate::indexer::to_fixed_array;
use crate::store::SQLXPool;

use ckb_indexer_sync::Error;
use ckb_jsonrpc_types::{
    BlockNumber, CellOutput, CellWithLifecycle, IndexerOrder, IndexerSearchMode, JsonBytes,
    LifecycleFilter, LifecyclePagination, LifecycleSearchKey, OutPoint, Uint32,
};
use ckb_types::H256;
use ckb_types::packed::{CellOutputBuilder, OutPointBuilder, ScriptBuilder};
use ckb_types::prelude::*;
use sql_builder::name::SqlName;
use sql_builder::{name, SqlBuilder};
use sqlx::{any::AnyRow, Row};

impl AsyncRichIndexerHandle {
    /// Get cells with lifecycle information.
    ///
    /// This method searches for cells matching script and lifecycle filters,
    /// returning both created and consumed block numbers for each cell.
    /// Unlike `get_cells`, this method can return consumed cells and filter
    /// by when cells were consumed.
    pub async fn get_cells_by_lifecycle(
        &self,
        search_key: LifecycleSearchKey,
        order: IndexerOrder,
        limit: Uint32,
        after: Option<JsonBytes>,
    ) -> Result<LifecyclePagination, Error> {
        let limit = limit.value();
        if limit == 0 {
            return Err(Error::invalid_params("limit should be greater than 0"));
        }
        if limit as usize > self.request_limit {
            return Err(Error::invalid_params(format!(
                "limit must be less than {}",
                self.request_limit,
            )));
        }

        let mut param_index = 1;

        // Sub query for script.
        let script_sub_query_sql = build_query_script_sql(
            self.store.db_driver,
            &search_key.script_search_mode,
            &mut param_index,
        )?;

        // Query output with lifecycle information.
        let mut query_builder = SqlBuilder::select_from("output");
        query_builder
            .field("output.id")
            .field("output.output_index")
            .field("output.capacity");

        match search_key.script_type {
            ckb_jsonrpc_types::IndexerScriptType::Lock => {
                query_builder
                    .field("query_script.code_hash AS lock_code_hash")
                    .field("query_script.hash_type AS lock_hash_type")
                    .field("query_script.args AS lock_args")
                    .field("type_script.code_hash AS type_code_hash")
                    .field("type_script.hash_type AS type_hash_type")
                    .field("type_script.args AS type_args");
            }
            ckb_jsonrpc_types::IndexerScriptType::Type => {
                query_builder
                    .field("lock_script.code_hash AS lock_code_hash")
                    .field("lock_script.hash_type AS lock_hash_type")
                    .field("lock_script.args AS lock_args")
                    .field("query_script.code_hash AS type_code_hash")
                    .field("query_script.hash_type AS type_hash_type")
                    .field("query_script.args AS type_args");
            }
        }

        query_builder
            .field("ckb_transaction.tx_index")
            .field("ckb_transaction.tx_hash")
            .field("block.block_number AS created_block_number")
            .field("consumed_block.block_number AS consumed_block_number")
            .field("consumed_tx.tx_hash AS consumed_by_tx");

        // Include output data if requested.
        match search_key.with_data {
            Some(true) => {
                query_builder.field("output.data as output_data");
            }
            Some(false) | None => {
                query_builder.field("NULL as output_data");
            }
        }

        // Join with query script.
        query_builder.join(format!("{} AS query_script", script_sub_query_sql));
        match search_key.script_type {
            ckb_jsonrpc_types::IndexerScriptType::Lock => {
                query_builder.on("output.lock_script_id = query_script.id");
            }
            ckb_jsonrpc_types::IndexerScriptType::Type => {
                query_builder.on("output.type_script_id = query_script.id");
            }
        }

        // Join with transaction and block for created_block_number.
        query_builder
            .join("ckb_transaction")
            .on("output.tx_id = ckb_transaction.id")
            .join("block")
            .on("ckb_transaction.block_id = block.id");

        // Join with secondary script (type if searching by lock, lock if searching by type).
        match search_key.script_type {
            ckb_jsonrpc_types::IndexerScriptType::Lock => query_builder
                .left()
                .join(name!("script";"type_script"))
                .on("output.type_script_id = type_script.id"),
            ckb_jsonrpc_types::IndexerScriptType::Type => query_builder
                .left()
                .join(name!("script";"lock_script"))
                .on("output.lock_script_id = lock_script.id"),
        };

        // Always join with consumed block info for lifecycle queries.
        // This derives consumed_block_number via: input -> consumed_tx -> consumed_block.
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
                    // Always filter by is_spent = 1 first to allow index usage before JOINs.
                    query_builder.and_where("output.is_spent = 1");
                    if let Some(lower) = consumed_range.lower_bound() {
                        let lower_val: u64 = lower.into();
                        query_builder
                            .and_where_ge("consumed_block.block_number", lower_val as i64);
                    }
                    if let Some(upper) = consumed_range.upper_bound() {
                        let upper_val: u64 = upper.into();
                        query_builder.and_where_lt("consumed_block.block_number", upper_val as i64);
                    }
                }
            }
        }

        // Pagination cursor.
        if let Some(after) = after {
            let after = decode_i64(after.as_bytes())?;
            match order {
                IndexerOrder::Asc => {
                    query_builder.and_where_gt("output.id", after)
                }
                IndexerOrder::Desc => query_builder.and_where_lt("output.id", after),
            };
        }

        // Apply lifecycle filter conditions.
        build_lifecycle_filter(
            self.store.db_driver,
            &mut query_builder,
            &search_key,
            &mut param_index,
        );

        // Order and limit.
        match order {
            IndexerOrder::Asc => {
                query_builder.order_by("output.id", false)
            }
            IndexerOrder::Desc => query_builder.order_by("output.id", true),
        };
        query_builder.limit(limit);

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

        // Execute query.
        let mut last_cursor = Vec::new();
        let cells = self
            .store
            .fetch_all(query)
            .await
            .map_err(|err| Error::DB(err.to_string()))?
            .iter()
            .map(|row| {
                last_cursor = row.get::<i64, _>("id").to_le_bytes().to_vec();
                build_cell_with_lifecycle(row)
            })
            .collect::<Vec<_>>();

        Ok(LifecyclePagination::new(
            cells,
            JsonBytes::from_vec(last_cursor),
        ))
    }
}

/// Build a CellWithLifecycle from a database row.
fn build_cell_with_lifecycle(row: &AnyRow) -> CellWithLifecycle {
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

/// Build filter conditions for lifecycle queries.
fn build_lifecycle_filter(
    db_driver: DBDriver,
    query_builder: &mut SqlBuilder,
    search_key: &LifecycleSearchKey,
    param_index: &mut usize,
) {
    let filter = convert_lifecycle_filter_max_values(&search_key.filter);

    if let Some(ref filter) = filter {
        // Secondary script filter.
        if filter.script.is_some() {
            match search_key.script_type {
                ckb_jsonrpc_types::IndexerScriptType::Lock => {
                    query_builder.and_where_eq("type_script.code_hash", format!("${}", param_index));
                    *param_index += 1;
                    query_builder.and_where_eq("type_script.hash_type", format!("${}", param_index));
                    *param_index += 1;
                    query_builder.and_where_ge("type_script.args", format!("${}", param_index));
                    *param_index += 1;
                    query_builder.and_where_lt("type_script.args", format!("${}", param_index));
                    *param_index += 1;
                }
                ckb_jsonrpc_types::IndexerScriptType::Type => {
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
                ckb_jsonrpc_types::IndexerScriptType::Lock => {
                    add_filter_script_len_range_conditions(query_builder, "type", script_len_range);
                }
                ckb_jsonrpc_types::IndexerScriptType::Type => {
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
fn convert_lifecycle_filter_max_values(filter: &Option<LifecycleFilter>) -> Option<LifecycleFilter> {
    filter.as_ref().map(|f| {
        let convert_range =
            |range: &Option<ckb_jsonrpc_types::IndexerRange>| -> Option<ckb_jsonrpc_types::IndexerRange> {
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

        LifecycleFilter {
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
