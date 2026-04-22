use crate::context::get_query_height;
use crate::error::RPCError;
use async_trait::async_trait;
use ckb_jsonrpc_types::{
    IndexerCell, IndexerCellLite, IndexerCellsCapacity, IndexerCellsCapacityLite, IndexerCellsCount,
    IndexerOrder, IndexerPagination, IndexerSearchKey, IndexerSearchKeyLite, IndexerTip,
    IndexerTransactionsCount, IndexerTx, IndexerTxLite, JsonBytes, Uint32,
};
use ckb_rich_indexer::AsyncRichIndexerHandle;
use jsonrpc_core::Result;
use jsonrpc_utils::rpc;

/// RPC Module Rich Indexer.
#[rpc(openrpc)]
#[async_trait]
pub trait RichIndexerRpc {
    /// Returns the indexed tip.
    ///
    /// ## Returns
    ///   * block_hash - indexed tip block hash
    ///   * block_number - indexed tip block number
    ///
    /// ## Examples
    ///
    /// Same as CKB Indexer.
    #[rpc(name = "get_indexer_tip")]
    async fn get_indexer_tip(&self) -> Result<Option<IndexerTip>>;

    /// Returns the live cells collection by the lock or type script.
    ///
    /// The difference from the original CKB Indexer is that the `script_search_mode` parameter accepts the `partial` enumeration value. This implies that a partial search can be conducted on the `args` of the `script`.
    ///
    /// ## Params
    ///
    /// * search_key:
    ///     - script - Script, supports prefix search
    ///     - script_type - enum, lock | type
    ///     - script_search_mode - enum, prefix | exact | partial
    ///     - filter - filter cells by following conditions, all conditions are optional
    ///          - script: if search script type is lock, filter cells by type script prefix, and vice versa
    ///          - script_len_range: [u64; 2], filter cells by script len range, [inclusive, exclusive]
    ///          - output_data: filter cells by output data
    ///          - output_data_filter_mode: enum, prefix | exact | partial
    ///          - output_data_len_range: [u64; 2], filter cells by output data len range, [inclusive, exclusive]
    ///          - output_capacity_range: [u64; 2], filter cells by output capacity range, [inclusive, exclusive]
    ///          - block_range: [u64; 2], filter cells by block number range, [inclusive, exclusive]
    ///     - with_data - bool, optional default is `true`, if with_data is set to false, the field of returning cell.output_data is null in the result
    /// * order: enum, asc | desc
    /// * limit: result size limit
    /// * after: pagination parameter, optional
    ///
    /// ## Returns
    ///
    /// If the number of objects is less than the requested `limit`, it indicates that these are the last page of get_cells.
    ///
    /// * objects:
    ///     - output: the fields of an output cell
    ///     - output_data: the cell data
    ///     - out_point: reference to a cell via transaction hash and output index
    ///     - block_number: the number of the transaction committed in the block
    ///     - tx_index: the position index of the transaction committed in the block
    /// * last_cursor: pagination parameter
    ///
    /// ## Examples
    ///
    /// Same as CKB Indexer.
    #[rpc(name = "get_cells")]
    async fn get_cells(
        &self,
        search_key: IndexerSearchKey,
        order: IndexerOrder,
        limit: Uint32,
        after: Option<JsonBytes>,
    ) -> Result<IndexerPagination<IndexerCell>>;

    /// Returns the transactions collection by the lock or type script.
    ///
    /// The difference from the original CKB Indexer is that both the `script_search_mode` and `output_data_filter_mode` in `filter` can accept the `partial` enumeration value. This implies that a partial search can be conducted on both the `args` of the `script` and the cell `output_data`.
    ///
    /// * search_key:
    ///     - script - Script, supports prefix search when group_by_transaction is false
    ///     - script_type - enum, lock | type
    ///     - script_search_mode - enum, prefix | exact | partial
    ///     - filter - filter cells by following conditions, all conditions are optional
    ///         - script: if search script type is lock, filter cells by type script, and vice versa
    ///         - script_len_range: [u64; 2], filter cells by script len range, [inclusive, exclusive]
    ///         - output_data: filter cells by output data
    ///         - output_data_filter_mode: enum, prefix | exact | partial
    ///         - output_data_len_range: [u64; 2], filter cells by output data len range, [inclusive, exclusive]
    ///         - output_capacity_range: [u64; 2], filter cells by output capacity range, [inclusive, exclusive]
    ///         - block_range: [u64; 2], filter cells by block number range, [inclusive, exclusive]
    ///     - group_by_transaction - bool, optional default is `false`, if group_by_transaction is set to true, the returning objects will be grouped by the tx hash
    /// * order: enum, asc | desc
    /// * limit: result size limit
    /// * after: pagination parameter, optional
    ///
    /// ## Returns
    ///
    /// If the number of objects is less than the requested `limit`, it indicates that these are the last page of get_transactions.
    ///
    ///  * objects - enum, ungrouped TxWithCell | grouped TxWithCells
    ///     - TxWithCell:
    ///         - tx_hash: transaction hash,
    ///         - block_number: the number of the transaction committed in the block
    ///         - tx_index: the position index of the transaction committed in the block
    ///         - io_type: enum, input | output
    ///         - io_index: the position index of the cell in the transaction inputs or outputs
    ///     - TxWithCells:
    ///         - tx_hash: transaction hash,
    ///         - block_number: the number of the transaction committed in the block
    ///         - tx_index: the position index of the transaction committed in the block
    ///         - cells: Array [[io_type, io_index]]
    ///  * last_cursor - pagination parameter
    ///
    /// ## Examples
    ///
    /// Same as CKB Indexer.
    #[rpc(name = "get_transactions")]
    async fn get_transactions(
        &self,
        search_key: IndexerSearchKey,
        order: IndexerOrder,
        limit: Uint32,
        after: Option<JsonBytes>,
    ) -> Result<IndexerPagination<IndexerTx>>;

    /// Returns the live cells capacity by the lock or type script.
    ///
    /// The difference from the original CKB Indexer is that the `script_search_mode` parameter accepts the `partial` enumeration value. This implies that a partial search can be conducted on the `args` of the `script`.
    ///
    /// ## Parameters
    ///
    /// * search_key:
    ///     - script - Script
    ///     - script_type - enum, lock | type
    ///     - script_search_mode - enum, prefix | exact | partial
    ///     - filter - filter cells by following conditions, all conditions are optional
    ///         - script: if search script type is lock, filter cells by type script prefix, and vice versa
    ///         - script_len_range: [u64; 2], filter cells by script len range, [inclusive, exclusive]
    ///         - output_data: filter cells by output data
    ///         - output_data_filter_mode: enum, prefix | exact | partial
    ///         - output_data_len_range: [u64; 2], filter cells by output data len range, [inclusive, exclusive]
    ///         - output_capacity_range: [u64; 2], filter cells by output capacity range, [inclusive, exclusive]
    ///         - block_range: [u64; 2], filter cells by block number range, [inclusive, exclusive]
    ///
    /// ## Returns
    ///
    ///  * capacity - total capacity
    ///  * block_hash - indexed tip block hash
    ///  * block_number - indexed tip block number
    ///
    /// ## Examples
    ///
    /// Same as CKB Indexer.
    #[rpc(name = "get_cells_capacity")]
    async fn get_cells_capacity(
        &self,
        search_key: IndexerSearchKey,
    ) -> Result<Option<IndexerCellsCapacity>>;

    /// Returns the count of live cells matching the search key.
    ///
    /// This method returns a single count without pagination, making it efficient
    /// for getting totals without iterating through pages.
    ///
    /// ## Parameters
    ///
    /// * search_key: Same as `get_cells`.
    ///
    /// ## Returns
    ///
    /// * count - total count of cells matching the query
    /// * block_hash - indexed tip block hash
    /// * block_number - indexed tip block number
    #[rpc(name = "get_cells_count")]
    async fn get_cells_count(&self, search_key: IndexerSearchKey) -> Result<IndexerCellsCount>;

    /// Returns the count of distinct transactions matching the search key.
    ///
    /// This method counts unique transactions that either created or consumed
    /// cells matching the search key. A transaction is counted once even if it
    /// both creates and consumes matching cells.
    ///
    /// ## Parameters
    ///
    /// * search_key: Same as `get_transactions`.
    ///
    /// ## Returns
    ///
    /// * count - total count of distinct transactions matching the query
    /// * block_hash - indexed tip block hash
    /// * block_number - indexed tip block number
    #[rpc(name = "get_transactions_count")]
    async fn get_transactions_count(
        &self,
        search_key: IndexerSearchKey,
    ) -> Result<IndexerTransactionsCount>;

    /// Returns live cells using a simplified, high-performance query.
    ///
    /// Uses exact script matching only and returns minimal cell data (out_point
    /// and capacity). Designed for addresses with millions of cells where
    /// `get_cells` would timeout.
    ///
    /// Results are always returned in ascending order. DESC is not supported
    /// because no efficient query plan exists for reverse-ordered live cell
    /// retrieval with the current index structure.
    ///
    /// ## Params
    ///
    /// * search_key:
    ///     - script - Script (exact match only)
    ///     - script_type - enum, lock | type
    /// * limit: result size limit
    /// * after: pagination parameter, optional
    ///
    /// ## Returns
    ///
    /// * objects: array of {out_point, capacity}
    /// * last_cursor: pagination parameter
    #[rpc(name = "get_cells_lite")]
    async fn get_cells_lite(
        &self,
        search_key: IndexerSearchKeyLite,
        limit: Uint32,
        after: Option<JsonBytes>,
    ) -> Result<IndexerPagination<IndexerCellLite>>;

    /// Returns transactions using a simplified, high-performance query.
    ///
    /// Uses exact script matching and returns deduplicated transaction hashes
    /// with block numbers. Avoids the UNION ALL pattern that causes timeouts
    /// in `get_transactions` for high-cell-count addresses.
    ///
    /// Results are ordered by cell creation tx_id. Consumption transactions
    /// appear at the position of the consumed cell, not at the consumption
    /// block. The caller receives block_number per tx_hash and can re-sort
    /// client-side if strict chronological order is needed.
    ///
    /// ## Params
    ///
    /// * search_key:
    ///     - script - Script (exact match only)
    ///     - script_type - enum, lock | type
    /// * order: enum, asc | desc
    /// * limit: result size limit
    /// * after: pagination parameter, optional
    ///
    /// ## Returns
    ///
    /// * objects: array of {tx_hash, block_number}
    /// * last_cursor: pagination parameter
    #[rpc(name = "get_transactions_lite")]
    async fn get_transactions_lite(
        &self,
        search_key: IndexerSearchKeyLite,
        order: IndexerOrder,
        limit: Uint32,
        after: Option<JsonBytes>,
    ) -> Result<IndexerPagination<IndexerTxLite>>;

    /// Returns the total capacity and cell count using a simplified,
    /// high-performance query.
    ///
    /// Uses exact script matching and avoids unnecessary JOINs.
    ///
    /// ## Params
    ///
    /// * search_key:
    ///     - script - Script (exact match only)
    ///     - script_type - enum, lock | type
    ///
    /// ## Returns
    ///
    /// * capacity - total capacity in shannons
    /// * cells_count - total count of live cells
    /// * block_hash - indexed tip block hash
    /// * block_number - indexed tip block number
    #[rpc(name = "get_cells_capacity_lite")]
    async fn get_cells_capacity_lite(
        &self,
        search_key: IndexerSearchKeyLite,
    ) -> Result<IndexerCellsCapacityLite>;
}

#[derive(Clone)]
pub(crate) struct RichIndexerRpcImpl {
    pub(crate) handle: AsyncRichIndexerHandle,
}

impl RichIndexerRpcImpl {
    pub fn new(handle: AsyncRichIndexerHandle) -> Self {
        RichIndexerRpcImpl { handle }
    }
}

#[async_trait]
impl RichIndexerRpc for RichIndexerRpcImpl {
    async fn get_indexer_tip(&self) -> Result<Option<IndexerTip>> {
        self.handle
            .get_indexer_tip()
            .await
            .map_err(|e| RPCError::custom(RPCError::Indexer, e))
    }

    async fn get_cells(
        &self,
        search_key: IndexerSearchKey,
        order: IndexerOrder,
        limit: Uint32,
        after: Option<JsonBytes>,
    ) -> Result<IndexerPagination<IndexerCell>> {
        // Use archive-aware query when set_block_height has been called.
        let query_height = get_query_height();
        self.handle
            .get_cells_at_height(search_key, order, limit, after, query_height)
            .await
            .map_err(|e| RPCError::custom(RPCError::Indexer, e))
    }

    async fn get_transactions(
        &self,
        search_key: IndexerSearchKey,
        order: IndexerOrder,
        limit: Uint32,
        after: Option<JsonBytes>,
    ) -> Result<IndexerPagination<IndexerTx>> {
        // Use archive-aware query when set_block_height has been called.
        let query_height = get_query_height();
        self.handle
            .get_transactions_at_height(search_key, order, limit, after, query_height)
            .await
            .map_err(|e| RPCError::custom(RPCError::Indexer, e))
    }

    async fn get_cells_capacity(
        &self,
        search_key: IndexerSearchKey,
    ) -> Result<Option<IndexerCellsCapacity>> {
        // Use archive-aware query when set_block_height has been called.
        let query_height = get_query_height();
        self.handle
            .get_cells_capacity_at_height(search_key, query_height)
            .await
            .map_err(|e| RPCError::custom(RPCError::Indexer, e))
    }

    async fn get_cells_count(&self, search_key: IndexerSearchKey) -> Result<IndexerCellsCount> {
        // Use archive-aware query when set_block_height has been called.
        let query_height = get_query_height();
        self.handle
            .get_cells_count_at_height(search_key, query_height)
            .await
            .map_err(|e| RPCError::custom(RPCError::Indexer, e))
    }

    async fn get_transactions_count(
        &self,
        search_key: IndexerSearchKey,
    ) -> Result<IndexerTransactionsCount> {
        // Use archive-aware query when set_block_height has been called.
        let query_height = get_query_height();
        self.handle
            .get_transactions_count_at_height(search_key, query_height)
            .await
            .map_err(|e| RPCError::custom(RPCError::Indexer, e))
    }

    async fn get_cells_lite(
        &self,
        search_key: IndexerSearchKeyLite,
        limit: Uint32,
        after: Option<JsonBytes>,
    ) -> Result<IndexerPagination<IndexerCellLite>> {
        self.handle
            .get_cells_lite(search_key, limit, after)
            .await
            .map_err(|e| RPCError::custom(RPCError::Indexer, e))
    }

    async fn get_transactions_lite(
        &self,
        search_key: IndexerSearchKeyLite,
        order: IndexerOrder,
        limit: Uint32,
        after: Option<JsonBytes>,
    ) -> Result<IndexerPagination<IndexerTxLite>> {
        self.handle
            .get_transactions_lite(search_key, order, limit, after)
            .await
            .map_err(|e| RPCError::custom(RPCError::Indexer, e))
    }

    async fn get_cells_capacity_lite(
        &self,
        search_key: IndexerSearchKeyLite,
    ) -> Result<IndexerCellsCapacityLite> {
        self.handle
            .get_cells_capacity_lite(search_key)
            .await
            .map_err(|e| RPCError::custom(RPCError::Indexer, e))
    }
}
