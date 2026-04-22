use super::*;

use crate::store::SQLXPool;

use ckb_indexer_sync::Error;
use ckb_jsonrpc_types::{IndexerCellsCapacity, IndexerSearchKey};
use ckb_jsonrpc_types::{IndexerScriptType, IndexerSearchMode};
use ckb_types::core::BlockNumber;
use sql_builder::{SqlBuilder, name, name::SqlName};
use sqlx::Row;

impl AsyncRichIndexerHandle {
    /// Get cells_capacity by specified search_key.
    pub async fn get_cells_capacity(
        &self,
        search_key: IndexerSearchKey,
    ) -> Result<Option<IndexerCellsCapacity>, Error> {
        self.get_cells_capacity_internal(search_key, None).await
    }

    /// Get cells_capacity with optional historical query height for archive mode.
    ///
    /// When `query_height` is provided and `archive_mode` is enabled, this method
    /// returns the total capacity of cells that were live at the specified block height,
    /// including cells that have since been consumed (as long as they were consumed after the query height).
    pub async fn get_cells_capacity_at_height(
        &self,
        search_key: IndexerSearchKey,
        query_height: Option<BlockNumber>,
    ) -> Result<Option<IndexerCellsCapacity>, Error> {
        self.get_cells_capacity_internal(search_key, query_height)
            .await
    }

    /// Internal implementation of get_cells_capacity with optional historical query.
    async fn get_cells_capacity_internal(
        &self,
        search_key: IndexerSearchKey,
        query_height: Option<BlockNumber>,
    ) -> Result<Option<IndexerCellsCapacity>, Error> {
        // sub query for script
        let mut param_index = 1;
        let script_sub_query_sql = build_query_script_id_sql(
            self.store.db_driver,
            &search_key.script_search_mode,
            &mut param_index,
        )?;

        // query output
        let mut query_builder = SqlBuilder::select_from("output");
        query_builder.field("CAST(SUM(output.capacity) AS BIGINT) AS total_capacity");
        query_builder.join(format!("{} AS query_script", script_sub_query_sql));
        match search_key.script_type {
            IndexerScriptType::Lock => {
                query_builder.on("output.lock_script_id = query_script.id");
            }
            IndexerScriptType::Type => {
                query_builder.on("output.type_script_id = query_script.id");
            }
        }
        // Always join ckb_transaction and block for archive mode or block_range filter.
        let needs_block_join =
            query_height.is_some() || search_key.filter.as_ref().is_some_and(|f| f.block_range.is_some());

        if needs_block_join {
            query_builder
                .join("ckb_transaction")
                .on("output.tx_id = ckb_transaction.id")
                .join("block")
                .on("ckb_transaction.block_id = block.id");
        } else if self.pool.is_some() {
            query_builder
                .join("ckb_transaction")
                .on("output.tx_id = ckb_transaction.id");
        }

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

        // Archive mode historical query: include consumed cells that were live at the query height.
        let archive_query_height = if let Some(height) = query_height {
            // Add LEFT JOINs to get the consumed block number.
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

            // Filter: cell was created at or before the query height (bound parameter).
            query_builder.and_where(format!("block.block_number <= ${}", param_index));
            param_index += 1;

            // Filter: cell is live OR was consumed after the query height (bound parameter).
            query_builder.and_where(format!(
                "(output.is_spent = 0 OR consumed_block.block_number > ${})",
                param_index
            ));
            param_index += 1;

            Some(height as i64)
        } else {
            // Standard query: only live cells.
            query_builder.and_where("output.is_spent = 0");
            None
        };

        // Filter cells in pool - only for current-state queries, not historical queries.
        // Historical queries should not be affected by current mempool state.
        let mut dead_cells = Vec::new();
        if query_height.is_none() {
            if let Some(pool) = self
                .pool
                .as_ref()
                .map(|pool| pool.read().expect("acquire lock"))
            {
                dead_cells = pool
                    .dead_cells()
                    .map(|out_point| {
                        let tx_hash: H256 = out_point.tx_hash().into();
                        (tx_hash.as_bytes().to_vec(), out_point.index().into())
                    })
                    .collect::<Vec<(_, u32)>>()
            }
        }
        if !dead_cells.is_empty() {
            let placeholders = dead_cells
                .iter()
                .map(|(_, output_index)| {
                    let placeholder = format!("(${}, {})", param_index, output_index);
                    param_index += 1;
                    placeholder
                })
                .collect::<Vec<_>>()
                .join(",");
            query_builder.and_where(format!(
                "(ckb_transaction.tx_hash, output_index) NOT IN ({})",
                placeholders
            ));
        }

        build_cell_filter(
            self.store.db_driver,
            &mut query_builder,
            &search_key,
            &mut param_index,
        );

        // sql string
        let sql = query_builder
            .sql()
            .map_err(|err| Error::DB(err.to_string()))?
            .trim_end_matches(';')
            .to_string();

        // bind
        let mut query = SQLXPool::new_query(&sql);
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
        // Bind archive mode height parameters (must match placeholder order after script params).
        if let Some(height) = archive_query_height {
            query = query.bind(height); // For block.block_number <= $N
            query = query.bind(height); // For consumed_block.block_number > $N
        }
        if !dead_cells.is_empty() {
            for (tx_hash, _) in dead_cells {
                query = query.bind(tx_hash)
            }
        }
        // Bind filter parameters (must come after archive and dead_cells bindings).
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

        let mut tx = self
            .store
            .transaction()
            .await
            .map_err(|err| Error::DB(err.to_string()))?;

        // fetch
        let capacity = query
            .fetch_optional(&mut *tx)
            .await
            .map_err(|err| Error::DB(err.to_string()))?
            .and_then(|row| row.try_get::<i64, _>("total_capacity").ok());
        let capacity = match capacity {
            Some(capacity) => capacity as u64,
            None => return Ok(None),
        };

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
        .unwrap();

        tx.commit()
            .await
            .map_err(|err| Error::DB(err.to_string()))?;

        Ok(Some(IndexerCellsCapacity {
            capacity: capacity.into(),
            block_hash,
            block_number: block_number.into(),
        }))
    }
}
