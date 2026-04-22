//! Implementation of get_transactions_count for counting distinct transactions.

use super::*;

use crate::store::SQLXPool;

use ckb_app_config::DBDriver;
use ckb_indexer_sync::Error;
use ckb_jsonrpc_types::{IndexerScriptType, IndexerSearchKey, IndexerSearchMode, IndexerTransactionsCount};
use ckb_types::core::BlockNumber;
use sql_builder::{name, name::SqlName, SqlBuilder};
use sqlx::Row;

impl AsyncRichIndexerHandle {
    /// Get transactions count by specified search_key.
    pub async fn get_transactions_count(
        &self,
        search_key: IndexerSearchKey,
    ) -> Result<IndexerTransactionsCount, Error> {
        self.get_transactions_count_internal(search_key, None).await
    }

    /// Get transactions count with optional historical query height for archive mode.
    ///
    /// When `query_height` is provided, only transactions up to that block height are counted.
    pub async fn get_transactions_count_at_height(
        &self,
        search_key: IndexerSearchKey,
        query_height: Option<BlockNumber>,
    ) -> Result<IndexerTransactionsCount, Error> {
        self.get_transactions_count_internal(search_key, query_height)
            .await
    }

    /// Internal implementation of get_transactions_count.
    async fn get_transactions_count_internal(
        &self,
        mut search_key: IndexerSearchKey,
        query_height: Option<BlockNumber>,
    ) -> Result<IndexerTransactionsCount, Error> {
        search_key.filter = convert_max_values_in_search_filter(&search_key.filter);

        // Build the UNION subquery for tx_ids from outputs and inputs.
        let sql_union = build_tx_id_union_sub_query(self.store.db_driver, &search_key)?;

        // Wrap with COUNT(DISTINCT tx_id).
        let mut query_builder = SqlBuilder::select_from(format!("{} AS combined", sql_union));
        query_builder.field("COUNT(DISTINCT combined.tx_id) AS count");

        // Only join ckb_transaction and block if needed for block_range or query_height filter.
        let needs_block_join = query_height.is_some()
            || search_key
                .filter
                .as_ref()
                .is_some_and(|f| f.block_range.is_some());

        if needs_block_join {
            query_builder
                .join("ckb_transaction")
                .on("combined.tx_id = ckb_transaction.id")
                .join("block")
                .on("ckb_transaction.block_id = block.id");
        }

        // Apply block_range filter if specified.
        if let Some(filter) = &search_key.filter {
            if let Some(block_range) = &filter.block_range {
                query_builder.and_where_ge("block.block_number", block_range.start());
                query_builder.and_where_lt("block.block_number", block_range.end());
            }
        }

        // Archive mode: only count transactions up to the query height.
        if let Some(height) = query_height {
            query_builder.and_where_le("block.block_number", height as i64);
        }

        // Build SQL string.
        let sql = query_builder
            .sql()
            .map_err(|err| Error::DB(err.to_string()))?
            .trim_end_matches(';')
            .to_string();

        // Bind for output and input.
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

        // Fetch count.
        let count = query
            .fetch_one(&mut *tx)
            .await
            .map_err(|err| Error::DB(err.to_string()))?
            .get::<i64, _>("count") as u64;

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

        Ok(IndexerTransactionsCount {
            count: count.into(),
            block_hash,
            block_number: block_number.into(),
        })
    }

}

/// Build a subquery returning tx_ids from outputs and inputs via UNION ALL.
fn build_tx_id_union_sub_query(
    db_driver: DBDriver,
    search_key: &IndexerSearchKey,
) -> Result<String, Error> {
    let mut param_index = 1;

    // Query outputs: transactions that created cells matching the script.
    let mut query_output_builder = SqlBuilder::select_from("output");
    query_output_builder.field("output.tx_id AS tx_id");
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
    if let Some(ref filter) = search_key.filter {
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
    build_tx_filter(db_driver, &mut query_output_builder, search_key, &mut param_index);

    // Query inputs: transactions that consumed cells matching the script.
    let mut query_input_builder = SqlBuilder::select_from("input");
    query_input_builder.field("input.consumed_tx_id AS tx_id");
    query_input_builder
        .join("output")
        .on("output.id = input.output_id")
        .join(format!(
            "{} AS query_script",
            build_query_script_id_sql(
                db_driver,
                &search_key.script_search_mode,
                &mut param_index,
            )?,
        ));
    match search_key.script_type {
        IndexerScriptType::Lock => {
            query_input_builder.on("output.lock_script_id = query_script.id");
        }
        IndexerScriptType::Type => {
            query_input_builder.on("output.type_script_id = query_script.id");
        }
    }
    if let Some(ref filter) = search_key.filter {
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
    build_tx_filter(db_driver, &mut query_input_builder, search_key, &mut param_index);

    // UNION ALL both legs.
    let sql_input = query_input_builder
        .sql()
        .map_err(|err| Error::DB(err.to_string()))?
        .trim_end_matches(';')
        .to_string();
    let sql = query_output_builder
        .union_all(&sql_input)
        .subquery()
        .map_err(|err| Error::DB(err.to_string()))?
        .trim_end_matches(';')
        .to_string();
    Ok(sql)
}

/// Build filter conditions for transaction count queries.
/// Similar to build_filter in get_transactions.rs but excludes block_range
/// (applied at the outer query level).
fn build_tx_filter(
    db_driver: DBDriver,
    query_builder: &mut SqlBuilder,
    search_key: &IndexerSearchKey,
    param_index: &mut usize,
) {
    if let Some(ref filter) = search_key.filter {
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
        if let Some(data_len_range) = &filter.output_data_len_range {
            query_builder.and_where_ge("LENGTH(output.data)", data_len_range.start());
            query_builder.and_where_lt("LENGTH(output.data)", data_len_range.end());
        }
        if let Some(capacity_range) = &filter.output_capacity_range {
            query_builder.and_where_ge("output.capacity", capacity_range.start());
            query_builder.and_where_lt("output.capacity", capacity_range.end());
        }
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
