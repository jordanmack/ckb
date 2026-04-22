//! Archive RPC module for cell lifecycle queries.
//!
//! This module provides RPC methods exclusive to archive mode that enable
//! querying cell lifecycle information (when cells were created and consumed).

use async_trait::async_trait;
use ckb_jsonrpc_types::{
    CellLifecycleCount, CellWithLifecycle, IndexerOrder, JsonBytes, LifecyclePagination,
    LifecycleSearchKey, OutPoint, TransactionLifecycleCount, Uint32,
};
use ckb_rich_indexer::AsyncRichIndexerHandle;
use ckb_shared::shared::Shared;
use jsonrpc_core::Result;
use jsonrpc_utils::rpc;

use crate::error::RPCError;

/// RPC module for archive mode cell lifecycle queries.
///
/// These methods are only available when archive mode is enabled.
/// They provide information about when cells were created and consumed,
/// which is not available in standard (pruning) mode.
#[rpc(openrpc)]
#[async_trait]
pub trait ArchiveRpc {
    /// Returns lifecycle information for a specific cell.
    ///
    /// This method queries the lifecycle data for a cell identified by its OutPoint.
    /// It returns when the cell was created, when it was consumed (if ever), and
    /// which transaction consumed it.
    ///
    /// ## Params
    ///
    /// * `out_point` - Reference to the cell via transaction hash and output index.
    /// * `with_data` - Whether to include the cell's data in the response.
    ///
    /// ## Returns
    ///
    /// If the cell exists, returns `CellWithLifecycle` containing:
    /// * `out_point` - The cell identifier.
    /// * `output` - The cell's output (capacity, lock, type).
    /// * `output_data` - The cell's data (if `with_data` is true).
    /// * `created_block_number` - Block number where the cell was created.
    /// * `consumed_block_number` - Block number where the cell was consumed, or null if still live.
    /// * `consumed_by_tx` - Transaction hash that consumed this cell, or null if still live.
    ///
    /// Returns null if the cell is not found.
    #[rpc(name = "get_cell_lifecycle")] // noexample (archive mode only)
    async fn get_cell_lifecycle(
        &self,
        out_point: OutPoint,
        with_data: Option<bool>,
    ) -> Result<Option<CellWithLifecycle>>;

    /// Searches cells based on lifecycle criteria.
    ///
    /// This method searches for cells matching script and lifecycle filters.
    /// Unlike `get_cells`, this method can return consumed cells and filter
    /// by when cells were consumed.
    ///
    /// ## Params
    ///
    /// * `search_key` - Search criteria including script, filters, and options.
    /// * `order` - Sort order: "asc" or "desc". Default: "asc".
    /// * `limit` - Maximum number of results. Default: implementation-defined.
    /// * `after` - Pagination cursor from previous response.
    ///
    /// ## Returns
    ///
    /// `LifecyclePagination` containing:
    /// * `objects` - Array of `CellWithLifecycle` matching the query.
    /// * `last_cursor` - Cursor for fetching the next page.
    ///
    /// Results are sorted by creation order (block number, tx position, output position).
    #[rpc(name = "get_cells_by_lifecycle")] // noexample (archive mode only)
    async fn get_cells_by_lifecycle(
        &self,
        search_key: LifecycleSearchKey,
        order: Option<IndexerOrder>,
        limit: Option<Uint32>,
        after: Option<JsonBytes>,
    ) -> Result<LifecyclePagination>;

    /// Counts cells by lifecycle state (live vs consumed) with capacity totals.
    ///
    /// This method provides a breakdown of cells matching the query by their
    /// lifecycle state, including total capacity in each category.
    ///
    /// ## Params
    ///
    /// * `search_key` - Search criteria including script and lifecycle filters.
    ///
    /// ## Returns
    ///
    /// `CellLifecycleCount` containing:
    /// * `live_count` - Count of live cells (not consumed).
    /// * `consumed_count` - Count of consumed cells.
    /// * `total_created` - Total count of all matching cells.
    /// * `capacity_live` - Total capacity of live cells.
    /// * `capacity_consumed` - Total capacity of consumed cells.
    /// * `block_hash` - Indexed tip block hash.
    /// * `block_number` - Indexed tip block number.
    #[rpc(name = "count_cells_by_lifecycle")] // noexample (archive mode only)
    async fn count_cells_by_lifecycle(
        &self,
        search_key: LifecycleSearchKey,
    ) -> Result<CellLifecycleCount>;

    /// Counts transactions by their role (output vs input) for cells matching the query.
    ///
    /// A transaction can be counted in both categories if it both creates and
    /// consumes cells matching the script. The `total_count` is distinct.
    ///
    /// ## Params
    ///
    /// * `search_key` - Search criteria including script and lifecycle filters.
    ///
    /// ## Returns
    ///
    /// `TransactionLifecycleCount` containing:
    /// * `output_tx_count` - Count of transactions that created matching cells.
    /// * `input_tx_count` - Count of transactions that consumed matching cells.
    /// * `total_count` - Distinct count of all transactions.
    /// * `block_hash` - Indexed tip block hash.
    /// * `block_number` - Indexed tip block number.
    #[rpc(name = "count_transactions_by_lifecycle")] // noexample (archive mode only)
    async fn count_transactions_by_lifecycle(
        &self,
        search_key: LifecycleSearchKey,
    ) -> Result<TransactionLifecycleCount>;
}

#[derive(Clone)]
pub(crate) struct ArchiveRpcImpl {
    #[allow(dead_code)]
    pub shared: Shared,
    pub rich_indexer_handle: AsyncRichIndexerHandle,
}

#[async_trait]
impl ArchiveRpc for ArchiveRpcImpl {
    async fn get_cell_lifecycle(
        &self,
        out_point: OutPoint,
        with_data: Option<bool>,
    ) -> Result<Option<CellWithLifecycle>> {
        self.rich_indexer_handle
            .get_cell_lifecycle(out_point, with_data.unwrap_or(false))
            .await
            .map_err(|e| RPCError::custom(RPCError::Indexer, e))
    }

    async fn get_cells_by_lifecycle(
        &self,
        search_key: LifecycleSearchKey,
        order: Option<IndexerOrder>,
        limit: Option<Uint32>,
        after: Option<JsonBytes>,
    ) -> Result<LifecyclePagination> {
        let order = order.unwrap_or(IndexerOrder::Asc);
        let limit = limit.unwrap_or_else(|| Uint32::from(100u32));

        self.rich_indexer_handle
            .get_cells_by_lifecycle(search_key, order, limit, after)
            .await
            .map_err(|e| RPCError::custom(RPCError::Indexer, e))
    }

    async fn count_cells_by_lifecycle(
        &self,
        search_key: LifecycleSearchKey,
    ) -> Result<CellLifecycleCount> {
        self.rich_indexer_handle
            .count_cells_by_lifecycle(search_key)
            .await
            .map_err(|e| RPCError::custom(RPCError::Indexer, e))
    }

    async fn count_transactions_by_lifecycle(
        &self,
        search_key: LifecycleSearchKey,
    ) -> Result<TransactionLifecycleCount> {
        self.rich_indexer_handle
            .count_transactions_by_lifecycle(search_key)
            .await
            .map_err(|e| RPCError::custom(RPCError::Indexer, e))
    }
}
