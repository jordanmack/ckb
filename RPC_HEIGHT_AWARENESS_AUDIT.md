# RPC Method Height-Awareness Audit

This document evaluates every CKB RPC method for compatibility with the `set_block_height` batch mechanism. The audit determines whether each method should support historical queries via height context, or is not applicable.

## Methodology

The key distinction is between **mutable state** and **immutable facts**:

- **Mutable state** (cell liveness, transaction visibility, capacity sums) changes depending on which block height you query from. These methods benefit from `set_block_height`.
- **Immutable facts** (headers, proofs, filters, lifecycle metadata) are fixed once written. Height context adds no semantic value — the data is identical regardless of query height.

Archive mode enables **point-in-time cell state queries**, not general time-travel for all blockchain data.

## Legend

| Status | Meaning |
|--------|---------|
| SUPPORT | Should be height-aware (implemented or recommended) |
| N/A | Not applicable — fundamentally incompatible with historical queries |

## Evaluation

| Method | Current | Recommended | Justification |
|--------|---------|-------------|---------------|
| **Chain Module** ||||
| `get_block` | SUPPORT | SUPPORT | Block existence is height-dependent. Returns `None` for blocks after query height. Core archive functionality. |
| `get_block_by_number` | SUPPORT | SUPPORT | Block existence is height-dependent. Filters results by query height. Essential for historical block queries. |
| `get_transaction` | SUPPORT | SUPPORT | Transaction visibility depends on confirmation block. Returns `unknown` for transactions after query height. |
| `get_live_cell` | SUPPORT | SUPPORT | Cell liveness is fundamentally height-dependent. Uses `get_cell_at_height()` with lifecycle data. Primary archive use case. |
| `get_header` | N/A | N/A | Headers are immutable facts. Height context adds no semantic value — header for block N is identical regardless of query context. |
| `get_header_by_number` | N/A | N/A | Same as `get_header` — immutable data doesn't benefit from height context. |
| `get_block_hash` | N/A | N/A | Immutable mapping. Block hash at height N never changes. Marginal reorg audit value doesn't justify implementation. |
| `get_epoch_by_number` | N/A | N/A | Epoch data is immutable once the epoch completes. No point-in-time variation. |
| `get_block_economic_state` | N/A | SUPPORT | Economic state (miner rewards) is finalized after proposal window (~11 blocks). Clear use case for financial analysis: "what rewards were finalized at height H?" Implementation: return `None` if block + finalization_delay > query_height. |
| `get_block_filter` | N/A | N/A | BIP158 filters are immutable once generated. Query context adds no value — the filter for block 1000 is identical at any query height. |
| `get_block_median_time` | N/A | N/A | Median time for block N is calculated from blocks [N-36, N] and is immutable once those blocks exist. No point-in-time variation. |
| `get_transaction_proof` | N/A | N/A | Merkle proofs are immutable cryptographic facts about blocks. The proof for block 100 is valid forever regardless of query context. |
| `verify_transaction_proof` | N/A | N/A | Verification of immutable proofs doesn't benefit from height context. Proof validity is absolute, not relative to query height. |
| `get_transaction_and_witness_proof` | N/A | N/A | Same as `get_transaction_proof` — immutable cryptographic data. |
| `verify_transaction_and_witness_proof` | N/A | N/A | Same as `verify_transaction_proof` — verification is absolute. |
| `get_tip_header` | N/A | N/A | Returns current chain tip by definition. Users need actual current tip to validate historical queries. Height context is semantically contradictory. |
| `get_tip_block_number` | N/A | N/A | Returns current block number by definition. Must always return actual tip for client synchronization. |
| `get_current_epoch` | N/A | N/A | Returns current epoch by definition. Use `get_epoch_by_number` for specific epochs. |
| `get_fork_block` | N/A | N/A | Fork information is about current chain reorganization state. Historical fork data is not retained. |
| `get_consensus` | N/A | N/A | Consensus parameters are mostly static. Hardfork features vary by epoch but would need a separate `get_consensus_at_epoch` method — full height-awareness is over-engineering. |
| `estimate_cycles` | N/A | N/A | Semantically unclear for historical queries. Transaction references specific cells that may not exist at query height. What should happen if inputs don't exist? Undefined behavior creates confusion. |
| `get_fee_rate_statistics` | N/A | SUPPORT | Clear use case for historical fee analysis. Implementation: analyze blocks [H-N, H] instead of [tip-N, tip]. Returns fee rates at historical points — valuable for DApps analyzing fee trends. |
| **Rich Indexer Module** ||||
| `get_cells` | SUPPORT | SUPPORT | Cell existence changes with lifecycle. Uses `get_cells_at_height()` with LEFT JOIN for consumed cells. Already implemented. |
| `get_transactions` | SUPPORT | SUPPORT | Transaction visibility is height-dependent. Uses `get_transactions_at_height()` filtering by block number. Already implemented. |
| `get_cells_capacity` | SUPPORT | SUPPORT | Total capacity changes as cells are created/consumed. Uses `get_cells_capacity_at_height()`. Already implemented. |
| `get_cells_count` | SUPPORT | SUPPORT | Cell count changes with lifecycle events. Uses `get_cells_count_at_height()`. Already implemented. |
| `get_transactions_count` | SUPPORT | SUPPORT | Transaction count up to a height is meaningful. Uses `get_transactions_count_at_height()`. Already implemented. |
| `get_indexer_tip` | N/A | N/A | Returns current indexer sync progress. "Historical indexer tip" is non-deterministic (depends on when indexing occurred, not blockchain state). Not reproducible or verifiable. |
| **Indexer Module** ||||
| `get_cells` | SUPPORT | SUPPORT | Cell existence is height-dependent. Uses `apply_query_height()` to inject block_range filter. Already implemented. |
| `get_transactions` | SUPPORT | SUPPORT | Transaction visibility is height-dependent. Uses `apply_query_height()`. Already implemented. |
| `get_cells_capacity` | SUPPORT | SUPPORT | Capacity sum changes with cell lifecycle. Uses `apply_query_height()`. Already implemented. |
| `get_indexer_tip` | N/A | N/A | Same as Rich Indexer — returns current sync progress, not historical state. |
| **Archive Module** ||||
| `get_cell_lifecycle` | N/A | N/A | Returns immutable lifecycle metadata (created_block, consumed_block). These facts don't vary with query height — a cell created at block 100 always has created_block=100 regardless of context. |
| `get_cells_by_lifecycle` | N/A | N/A | Already has explicit `created_block_range` and `consumed_block_range` filters. Adding `set_block_height` creates API conflict — what if user provides both? The explicit filters are more precise and avoid ambiguity. |
| `count_cells_by_lifecycle` | N/A | N/A | Same reasoning — explicit block_range filters already support historical queries. `set_block_height` would conflict with or duplicate existing parameters. |
| `count_transactions_by_lifecycle` | N/A | N/A | Same reasoning — explicit filters exist. Pattern for "live at block H" is: `created_block_range: [null, H+1], consumed_block_range: [H+1]`. |
| **Stats Module** ||||
| `get_blockchain_info` | N/A | N/A | Mixed fields: `chain` is static, `median_time`/`epoch`/`difficulty` are immutable per block, `is_initial_block_download` is node state (not blockchain), `alerts` are wall-clock based. No clean historical semantics. Use specific methods instead. |
| `get_deployments_info` | N/A | SUPPORT | Deployment state (softfork activation) is consensus-critical and varies by epoch. Versionbits functions already accept header parameter. Strong use case: auditing which features were active at historical heights. |
| **Experiment Module** ||||
| `dry_run_transaction` | N/A | N/A | Would require TxVerifyEnv refactoring to support historical headers. Semantic ambiguity: if tx references cells that don't exist at query height, what should happen? High complexity, unclear use case. |
| `calculate_dao_maximum_withdraw` | N/A | N/A | Already height-explicit via deposit/withdrawing header hash parameters. Method takes explicit block references — `set_block_height` adds no value. Already fully capable of historical queries. |
| `estimate_fee_rate` | N/A | N/A | Fee estimation is predictive (future-facing), not historical. Uses live mempool which is ephemeral. No historical pool snapshots exist. Semantically incompatible with historical queries. |
| **Pool Module** ||||
| `send_transaction` | N/A | N/A | Write operation modifying current mempool. Cannot write to historical state. |
| `test_tx_pool_accept` | N/A | N/A | Tests against current pool and UTXO state. Historical pool snapshots not archived — mempool is ephemeral. |
| `remove_transaction` | N/A | N/A | Write operation removing from current mempool. |
| `tx_pool_info` | N/A | N/A | Returns current pool statistics. Mempool is ephemeral and not persisted historically. |
| `clear_tx_pool` | N/A | N/A | Destructive write operation. |
| `clear_tx_verify_queue` | N/A | N/A | Write operation on verification queue. |
| `get_raw_tx_pool` | N/A | N/A | Returns current pool contents. Historical pool state not archived. |
| `get_pool_tx_detail_info` | N/A | N/A | Returns current pool transaction details. Pool state not persisted. |
| `tx_pool_ready` | N/A | N/A | Service health check. Operational status, not blockchain data. |
| **Net Module** ||||
| `local_node_info` | N/A | N/A | Node infrastructure info (version, addresses). Not blockchain state. |
| `get_peers` | N/A | N/A | Current peer list. Network topology is ephemeral, not persisted. |
| `get_banned_addresses` | N/A | N/A | Current ban list. Network policy, not blockchain data. |
| `clear_banned_addresses` | N/A | N/A | Write operation. |
| `set_ban` | N/A | N/A | Write operation. |
| `sync_state` | N/A | N/A | Current sync progress. Operational metadata, not blockchain state. |
| `set_network_active` | N/A | N/A | Write operation. |
| `add_node` | N/A | N/A | Write operation. |
| `remove_node` | N/A | N/A | Write operation. |
| `ping_peers` | N/A | N/A | Network action. |
| **Miner Module** ||||
| `get_block_template` | N/A | N/A | Mining is forward-looking. Template depends on current tip, mempool, uncles. Historical templates are incoherent — would use current mempool with historical parent. |
| `submit_block` | N/A | N/A | Write operation submitting block to current chain. |
| **Alert Module** ||||
| `send_alert` | N/A | N/A | Write operation broadcasting network alert. Alerts are transient P2P messages. |
| **Subscription Module** ||||
| `subscribe` | N/A | N/A | Real-time event stream for future events. Cannot replay historical events. |
| `unsubscribe` | N/A | N/A | Connection management. Not a data query. |
| **Debug Module** ||||
| `jemalloc_profiling_dump` | N/A | N/A | Node diagnostics. Memory profiling is operational. |
| `update_main_logger` | N/A | N/A | Write operation modifying logger config. |
| `set_extra_logger` | N/A | N/A | Write operation. |
| **IntegrationTest Module** ||||
| `process_block_without_verify` | N/A | N/A | Write operation appending block. |
| `truncate` | N/A | N/A | Destructive write removing blocks. |
| `generate_block` | N/A | N/A | Write operation creating block at tip. |
| `generate_epochs` | N/A | N/A | Write operation generating multiple blocks. |
| `notify_transaction` | N/A | N/A | Write operation adding to mempool. |
| `generate_block_with_template` | N/A | N/A | Write operation creating block. |
| `calculate_dao_field` | N/A | N/A | Designed for block generation (proposed new blocks), not historical verification. Takes BlockTemplate (future block), not historical reference. Better served by `calculate_dao_maximum_withdraw` for historical DAO queries. |
| `send_test_transaction` | N/A | N/A | Write operation adding to mempool. |

## Summary

| Category | Count |
|----------|-------|
| SUPPORT (Implemented) | 14 |
| SUPPORT (Recommended) | 3 |
| N/A | 58 |
| **Total** | **75** |

### Recommended New Implementations

These three methods should be added to the height-aware whitelist:

1. **`get_block_economic_state`** — Return `None` if block + finalization_delay > query_height.
2. **`get_fee_rate_statistics`** — Analyze blocks [H-N, H] instead of [tip-N, tip].
3. **`get_deployments_info`** — Pass historical header to versionbits state machine instead of tip.
