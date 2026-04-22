//! Archive RPC types for cell lifecycle queries.

use crate::{
    BlockNumber, Capacity, CellOutput, IndexerRange, IndexerScriptType, IndexerSearchMode,
    JsonBytes, OutPoint, Script, Uint64,
};
use ckb_types::H256;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Cell with lifecycle information.
///
/// Returned by archive mode methods that query cell lifecycle data.
#[derive(Serialize, JsonSchema)]
pub struct CellWithLifecycle {
    /// Reference to a cell via transaction hash and output index.
    pub out_point: OutPoint,
    /// The fields of an output cell.
    pub output: CellOutput,
    /// The cell data. Present only if with_data is true.
    pub output_data: Option<JsonBytes>,
    /// Block number where the cell was created.
    pub created_block_number: BlockNumber,
    /// Block number where the cell was consumed. Null if never consumed (still live).
    pub consumed_block_number: Option<BlockNumber>,
    /// Transaction hash that consumed this cell. Null if never consumed (still live).
    /// Only available when using the indexed version of this query.
    pub consumed_by_tx: Option<H256>,
}

/// Search key for lifecycle-aware cell queries.
#[derive(Clone, Deserialize, JsonSchema)]
pub struct LifecycleSearchKey {
    /// Script to search for.
    pub script: Script,
    /// Script type: lock or type.
    pub script_type: IndexerScriptType,
    /// Script search mode. Optional, default is prefix.
    pub script_search_mode: Option<IndexerSearchMode>,
    /// Filter cells by additional conditions.
    pub filter: Option<LifecycleFilter>,
    /// Include cell data in response. Optional, default is false.
    pub with_data: Option<bool>,
}

impl Default for LifecycleSearchKey {
    fn default() -> Self {
        Self {
            script: Script::default(),
            script_type: IndexerScriptType::Lock,
            script_search_mode: None,
            filter: None,
            with_data: None,
        }
    }
}

/// Filter for lifecycle-aware cell queries.
///
/// All fields are optional. Filters are combined with AND logic.
#[derive(Clone, Deserialize, Default, JsonSchema)]
pub struct LifecycleFilter {
    /// Secondary script filter. If search script type is lock, filter by type script, and vice versa.
    pub script: Option<Script>,
    /// Filter cells by script length range [min, max).
    pub script_len_range: Option<IndexerRange>,
    /// Filter cells by output data prefix.
    pub output_data: Option<JsonBytes>,
    /// Output data filter mode. Optional, default is prefix.
    pub output_data_filter_mode: Option<IndexerSearchMode>,
    /// Filter cells by output data length range [min, max).
    pub output_data_len_range: Option<IndexerRange>,
    /// Filter cells by output capacity range [min, max).
    pub output_capacity_range: Option<IndexerRange>,
    /// Filter cells by created block number range [min, max).
    pub created_block_range: Option<IndexerRange>,
    /// Filter cells by consumed block range. See ConsumedBlockRange for semantics.
    pub consumed_block_range: Option<ConsumedBlockRange>,
}

/// Consumed block range filter with extended semantics.
///
/// The array structure determines how never-consumed cells are handled:
///
/// | Value | Meaning |
/// |-------|---------|
/// | null | No filter on consumption. All cells regardless of status. |
/// | [] | Never consumed. Currently live cells only. |
/// | [A, B] | Consumed in [A, B). Only consumed cells. |
/// | [A, null] | Consumed at >= A. Only consumed cells. |
/// | [null, B] | Consumed at < B. Only consumed cells. |
/// | [A] | Consumed at >= A OR never consumed. |
#[derive(Clone, Deserialize, JsonSchema)]
#[serde(transparent)]
pub struct ConsumedBlockRange {
    inner: Vec<Option<BlockNumber>>,
}

impl ConsumedBlockRange {
    /// Returns true if this filter matches never-consumed (live) cells.
    pub fn includes_never_consumed(&self) -> bool {
        // Empty array or single-element array includes never-consumed.
        self.inner.is_empty() || self.inner.len() == 1
    }

    /// Returns true if this filter only matches never-consumed (live) cells.
    pub fn is_never_consumed_only(&self) -> bool {
        self.inner.is_empty()
    }

    /// Returns the lower bound (inclusive) if specified.
    pub fn lower_bound(&self) -> Option<BlockNumber> {
        self.inner.first().cloned().flatten()
    }

    /// Returns the upper bound (exclusive) if specified.
    pub fn upper_bound(&self) -> Option<BlockNumber> {
        if self.inner.len() >= 2 {
            self.inner.get(1).cloned().flatten()
        } else {
            None
        }
    }

    /// Returns true if this filter has any bounds on consumed cells.
    pub fn has_consumed_bounds(&self) -> bool {
        !self.inner.is_empty()
    }
}

/// Pagination result for lifecycle cell queries.
#[derive(Serialize, JsonSchema)]
pub struct LifecyclePagination {
    /// Cell objects matching the query.
    pub objects: Vec<CellWithLifecycle>,
    /// Pagination cursor for fetching the next page.
    pub last_cursor: JsonBytes,
}

impl LifecyclePagination {
    /// Construct a new LifecyclePagination.
    pub fn new(objects: Vec<CellWithLifecycle>, last_cursor: JsonBytes) -> Self {
        LifecyclePagination {
            objects,
            last_cursor,
        }
    }
}

/// Cell lifecycle count result.
///
/// Returns counts and capacity breakdown for cells matching a lifecycle query.
#[derive(Serialize, JsonSchema)]
pub struct CellLifecycleCount {
    /// Count of cells that are currently live (never consumed).
    pub live_count: Uint64,
    /// Count of cells that have been consumed.
    pub consumed_count: Uint64,
    /// Total count of cells ever created (live + consumed).
    pub total_created: Uint64,
    /// Total capacity of live cells.
    pub capacity_live: Capacity,
    /// Total capacity of consumed cells.
    pub capacity_consumed: Capacity,
    /// Indexed tip block hash.
    pub block_hash: H256,
    /// Indexed tip block number.
    pub block_number: BlockNumber,
}

/// Transaction lifecycle count result.
///
/// Returns counts of transactions by their role (creating vs consuming cells).
#[derive(Serialize, JsonSchema)]
pub struct TransactionLifecycleCount {
    /// Count of transactions that created cells matching the script.
    pub output_tx_count: Uint64,
    /// Count of transactions that consumed cells matching the script.
    pub input_tx_count: Uint64,
    /// Total count of distinct transactions (a transaction may be counted in both output and input).
    pub total_count: Uint64,
    /// Indexed tip block hash.
    pub block_hash: H256,
    /// Indexed tip block number.
    pub block_number: BlockNumber,
}
