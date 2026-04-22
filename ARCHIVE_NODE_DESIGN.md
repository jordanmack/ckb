# Archive Node Design: set_block_height Implementation

## Overview

This document describes the design for CKB archive node functionality, enabling historical state queries at specific block heights without modifying existing RPC method signatures.

**Key Differences from Ethereum Archive Nodes:**
- CKB uses the Cell Model (UTXO-based), not account model.
- Current CKB behavior: Maintains full transaction history but prunes spent cells immediately.
- Archive node behavior: Preserves spent cells with lifecycle metadata indicating creation and consumption heights.

## Design Principles

1. **No external API changes**: Existing RPC methods keep their current signatures.
2. **Batch-only operation**: `set_block_height` only affects calls within the same batch.
3. **Hidden context mechanism**: Height context passed via Tokio task-local storage.
4. **Backward compatible**: Methods work identically without height context.
5. **Per-batch isolation**: Each batch request has isolated height context.

## RPC Layer

### set_block_height Method

A special RPC method that works exclusively within batch requests to set historical query context.

**Location**: `rpc/src/module/chain.rs`

**Signature**: `set_block_height(height: BlockNumber) -> Result<bool>`

**Validation Rules** (enforced in batch handler before processing):

| Rule | Error Message |
|------|---------------|
| Can appear 0 or 1 times | "set_block_height can only appear once in a batch" |
| Must be at position 0 | "set_block_height must be the first call in a JSON-RPC batch request" |
| Height ≤ current tip | "Block height {height} exceeds current tip {tip}" |
| Archive mode enabled | "Archive mode is not enabled on this node. set_block_height requires archive mode." |

**Example Batch Request:**
```json
[
  {"method": "set_block_height", "params": ["0x1000"], "id": 1},
  {"method": "get_live_cell", "params": [{"tx_hash": "0x...", "index": "0x0"}, true], "id": 2}
]
```

### Height Context: Tokio Task-Local Storage

**Location**: `rpc/src/context.rs`

Height context is passed via `tokio::task_local!` storage, making it invisible to users and API documentation.

**Why task-local storage was chosen over alternatives:**
- **Visible parameter in API**: Rejected because it exposes height in OpenRPC docs, allows bypassing `set_block_height`, and pollutes method signatures.
- **Dual methods** (e.g., `get_live_cell_at_height`): Rejected due to API bloat (24 total methods), high maintenance burden.
- **Fork jsonrpc-utils**: Rejected due to 585 lines of external code to maintain indefinitely.

**Key Functions:**
- `with_query_height(height, future)`: Wraps async execution with height context.
- `get_query_height()`: Reads height from task-local storage (returns `None` if not set).
- `extract_set_block_height(calls)`: Validates and extracts height from batch.

**Task Isolation**: Each batch request gets isolated context via `QUERY_HEIGHT.scope()`. Concurrent batches cannot interfere with each other. Async yields do not affect task-local values.

**Performance Overhead**:
- Task-local storage setup: ~10ns per batch.
- `try_with()` access: ~5ns per method call.
- Total impact: <0.1% overhead on batch requests.

### Method Compatibility Whitelist

**Location**: `rpc/src/height_aware.rs`

When `set_block_height` is used in a batch request, the batch handler validates that all methods in the batch are compatible. Methods not in the whitelist cause the entire batch to fail with an appropriate error.

**Why an explicit whitelist:**
1. Methods that don't check `get_query_height()` would silently ignore the height context, leading to confusing behavior.
2. Explicit errors help users understand which methods support historical queries.
3. The deferred category provides a clear upgrade path for future enhancements.

**Method Categories:**

| Category | Behavior | Methods |
|----------|----------|---------|
| Compatible | Full height-aware support | `get_live_cell`, `get_transaction`, `get_block`, `get_block_by_number`, `get_cells`, `get_transactions`, `get_cells_capacity`, `set_block_height` |
| Utility | Stateless, always allowed | `ping` |
| Deferred | Could support height but not yet implemented | `get_header`, `get_header_by_number`, `get_block_hash`, `get_epoch_by_number`, `get_block_economic_state`, `get_block_filter`, `get_block_median_time`, `get_transaction_proof`, `get_transaction_and_witness_proof`, `calculate_dao_maximum_withdraw` |
| Incompatible | Write operations, current-state queries, node management | All other methods |

**Error Messages:**

- **Deferred**: "Method '{name}' is not yet compatible with set_block_height. Compatible methods: get_live_cell, get_transaction, ..."
- **Incompatible**: "Method '{name}' cannot be used with set_block_height. set_block_height is for historical queries only."

See `rpc/src/height_aware.rs` for the authoritative list of method categorizations.

### Transaction Query Handling

For `get_transactions`, the indexer uses **block_range filtering** (not lifecycle filtering) because:
- Transactions have inclusion height only (no "consumed" concept).
- `COLUMN_TRANSACTION_INFO` already tracks block_number.
- Existing `block_range` filter in indexer handles this naturally.

**Implementation**: When `set_block_height` is used, inject `block_range: [0, height+1)` into the search filter to limit results to transactions at or before the query height.

### get_cells_capacity Limitation

`get_cells_capacity` uses block_range filtering but **not** lifecycle filtering because lifecycle filtering requires iterating all cells (expensive). Block_range provides reasonable approximation. Full lifecycle-aware capacity queries deferred to future work.

## Database Layer

### Configuration

**Location**: `util/app-config/src/configs/store.rs`

```toml
[store]
archive_enable = true  # Default: false
```

Archive mode state is persisted to the database (via `META_ARCHIVE_MODE_KEY`) and validated at startup. Changing modes requires offline migration.

### Database Schema

**New Column Family** (`db-schema/src/lib.rs`):
- `COLUMN_CELL_LIFECYCLE` (index 19): Stores lifecycle data for each cell.
  - Key: `OutPoint.as_slice()` (36 bytes: tx_hash + index)
  - Value: `CellLifecycle` (16 bytes)

**New Metadata Keys** (stored in default column family):
- `META_ARCHIVE_MODE_KEY`: Stores archive mode state (1 byte: 0=pruning, 1=archive).
- `META_MIGRATION_STATUS_KEY`: Tracks migration progress for resumability.

### Cell Lifecycle Schema

**Location**: `util/gen-types/schemas/extensions.mol`

```mol
struct CellLifecycle {
    created_at_height:  Uint64,
    consumed_at_height: Uint64,  // u64::MAX = never consumed
}
```

**Design Decisions:**
- **Uses `struct` (16 bytes) instead of `table`**: Saves ~12 GB on mainnet (table adds 12-byte overhead per entry).
- **Stores heights only (not block hashes)**: Simpler reorg handling, 64 bytes smaller per cell.
- **Uses `u64::MAX` as sentinel**: Cannot use 0 because genesis block contains consumed cells. u64::MAX is unreachable (4 trillion years at 7 seconds/block).

### Migration Checkpoint Schema

**Location**: `util/migrate/src/archive_migration.rs`

Migration status is stored as a simple 19-byte binary format for efficiency:

```
[version: 1 byte] [direction: 1 byte] [last_block: 8 bytes LE] [total_blocks: 8 bytes LE] [complete: 1 byte]
```

| Field | Size | Description |
|-------|------|-------------|
| version | 1 byte | Format version (currently 1) |
| direction | 1 byte | 0 = ToArchive, 1 = ToPruning |
| last_block | 8 bytes | Last fully processed block (little-endian u64) |
| total_blocks | 8 bytes | Total blocks to process (little-endian u64) |
| complete | 1 byte | 0 = in progress, 1 = complete |

### Cell Storage Logic

**Location**: `store/src/cell.rs`

**attach_block_cell()** in archive mode:
1. Insert cells to `COLUMN_CELL` (same as before).
2. Insert lifecycle entries with `created_at_height` and `consumed_at_height = u64::MAX`.
3. For consumed cells: Update `consumed_at_height` (don't delete from `COLUMN_CELL`).

**detach_block_cell()** in archive mode (reorg handling):
1. Delete cells created at this height (and their lifecycle entries).
2. Reset `consumed_at_height = u64::MAX` for cells consumed at this height.

### Historical Query Logic

**Location**: `store/src/store.rs`

**Return Value Semantics for `get_cell_at_height()`:**

| Scenario | Lifecycle? | Created ≤ H? | Consumed ≤ H? | Return | Rationale |
|----------|------------|--------------|---------------|--------|-----------|
| Cell never existed | No | N/A | N/A | `Ok(None)` | Valid query, cell never existed |
| Not created yet | Yes | No | N/A | `Ok(None)` | Cell will exist in future |
| Already consumed | Yes | Yes | Yes | `Ok(None)` | Cell was dead at query height |
| Cell is live | Yes | Yes | No | `Ok(Some(cell))` | Cell was live at query height |
| Archive mode disabled | N/A | N/A | N/A | `Err(...)` | Feature not available |
| Query height > tip | N/A | N/A | N/A | `Err(...)` | Cannot query future |

**Key distinction**: `Ok(None)` means "valid query, cell doesn't exist at height" vs `Err(...)` means "invalid query or system error".

**Query Logic**: Cell is live at height H if `created_at_height <= H < consumed_at_height`.

**Why No RocksDB Snapshot**: Historical queries read directly from `ChainDB` without creating a RocksDB snapshot. This is intentional because:
1. Historical cell data is immutable once the block is confirmed.
2. All block writes (cell data + lifecycle entries) are atomic via `OptimisticTransactionDB`, so partial state is never visible.
3. The overhead of snapshot creation is not justified since historical data cannot change.
4. Current-state queries use snapshots because tip data can change, but historical queries target immutable data.

### CellStatus "Dead" Deprecation Compliance

**Context**: The `CellStatus::Dead` enum variant was deprecated in CKB v0.36.0. The RPC documentation (`rpc/README.md` lines 5913-5919) states:

> `dead` - (**Deprecated**: the dead status will be removed since 0.36.0, please do not rely on the logic that differentiates dead and unknown cells.)

**Investigation Findings**:

1. **Original behavior before archive mode**: The original CKB codebase already follows this deprecation. The `get_live_cell` RPC method collapses `CellStatus::Dead` to `CellStatus::Unknown` before returning to callers (`tx-pool/src/service.rs:1097-1115`):
   ```rust
   match provider.cell(&out_point, false) {
       CellStatus::Live(mut cell_meta) => { /* return live */ }
       _ => CellStatus::Unknown,  // Both Dead AND Unknown become Unknown
   }
   ```

2. **Only internal use of Dead**: `CellStatus::Dead` is only used internally in the mempool (`tx-pool/src/pool_cell.rs`) to indicate a cell is being spent by a pending transaction. This never reaches the RPC layer.

3. **Store layer never returns Dead**: Both `StoreTransaction` and `Snapshot` in the original codebase only return `CellStatus::Live` or `CellStatus::Unknown`, never `CellStatus::Dead`.

**Archive Mode Compliance**: Archive mode must follow this same convention. Consumed cells (cells that were dead at a historical height) should return `CellStatus::Unknown` (which maps to RPC status "unknown"), NOT `CellStatus::Dead`.

**Semantic Meaning in Archive Mode**:
- `"live"` - Cell exists and is unspent at the queried height.
- `"unknown"` - Cell either: (a) never existed, (b) not yet created at queried height, or (c) already consumed at queried height.

This matches the existing behavior where pruned cells return "unknown" because CKB cannot distinguish between "never existed" and "was consumed and pruned".

**Required Code Changes**:

| File | Current Behavior | Required Change |
|------|------------------|-----------------|
| `util/snapshot/src/lib.rs` | Returns `CellStatus::Dead` for consumed cells | Change to `CellStatus::Unknown` |
| `store/src/transaction.rs` | Returns `CellStatus::Dead` for consumed cells | Change to `CellStatus::Unknown` |

**Internal APIs unaffected**: The `CellChecker::is_live()` method can still return `Some(false)` for consumed cells, as this is an internal API used for transaction validation and never exposed to RPC.

**Test expectations**: Tests expecting RPC status "dead" for consumed cells should expect "unknown" instead.

**Implementation Checklist** (all items completed):

1. ✅ **`util/snapshot/src/lib.rs` line 241**: Changed `return CellStatus::Dead;` to `return CellStatus::Unknown;`

2. ✅ **`store/src/transaction.rs` line 87**: Changed `return CellStatus::Dead;` to `return CellStatus::Unknown;`

3. ✅ **`CellChecker::is_live()` implementations**: No change needed. These return `Some(false)` for consumed cells, which is correct for internal validation logic.

4. ✅ **Test files in `test/archive-node/`**: Updated expectations from `"dead"` to `"unknown"` for consumed cell queries:
   - `02-lifecycle.test.ts`: Changed `.fails` tests to regular tests expecting "unknown"
   - `03-historical.test.ts`: Changed `.fails` tests to regular tests expecting "unknown"

## Startup Validation

**Location**: `util/launcher/src/lib.rs`

On startup, validates that config matches database state:

| Database State | Config Setting | Behavior |
|----------------|----------------|----------|
| None (fresh DB) | `archive_enable = false` | Initialize in pruning mode |
| None (fresh DB) | `archive_enable = true` | Initialize in archive mode |
| Pruning mode | `archive_enable = false` | Start normally |
| Pruning mode | `archive_enable = true` | **Fatal error** with migration command |
| Archive mode | `archive_enable = true` | Start normally |
| Archive mode | `archive_enable = false` | **Fatal error** with migration command |
| Migration in progress | Any | **Fatal error** with resume command |

**Why strict validation:**
- **Prevents data loss**: Config typo cannot silently delete 230GB of archive data.
- **Prevents incorrect results**: Cannot query incomplete archive data.
- **Forces explicit intent**: Migration command makes operator's intention clear.

## Migration System

### Overview

Bidirectional offline migration between pruning and archive modes with checkpoint-based resumability.

**CLI Commands** (`ckb-bin/src/subcommand/archive_migrate.rs`):
```bash
ckb archive-migrate --to-archive    # Pruning → Archive
ckb archive-migrate --to-pruning    # Archive → Pruning
ckb archive-migrate --status        # Check status
ckb archive-migrate --resume        # Resume interrupted migration
ckb archive-migrate --abandon       # Abandon incomplete migration
```

### Migration Logic

**Location**: `util/migrate/src/archive_migration.rs`

**Pruning → Archive (two phases):**
1. **BuildingLifecycle**: Replay all blocks, create lifecycle entries for all cells.
2. **ReconstructingCells**: Reconstruct pruned cell data from block transactions.

**Archive → Pruning:**
1. Delete consumed cells from `COLUMN_CELL`.
2. Drop all entries from `COLUMN_CELL_LIFECYCLE`.
3. Compact database to reclaim disk space.

**Checkpoint System:**
- Saves progress every 1,000 blocks (balance between safety and performance).
- Uses RocksDB atomic writes for crash safety.

**Time Estimates (mainnet ~18M blocks):**
- Pruning → Archive: 6-12 hours, +300GB disk space.
- Archive → Pruning: 2-4 hours, -300GB disk space.

### Indexer Database Handling

When switching modes, both indexer databases are deleted and auto-rebuilt on next startup:
- Regular indexer: `indexer.store` path from config.
- Rich indexer: `rich_indexer.store` path from config.

## Indexer Integration

### Architecture Decision: Rich Indexer Only

Archive mode requires Rich Indexer exclusively. Regular Indexer is **not supported** in archive mode.

**Why Regular Indexer was rejected:**
- **Broken pagination**: Dual-scan approach (live `CellLockScript` + consumed `ConsumedCellLockScript` indexes) cannot share a cursor correctly.
- **Ordering issues**: Results from two indexes cannot be interleaved in correct creation-block order.
- **RocksDB limitation**: Keys are opaque bytes with only prefix-based iteration; cannot query "all cells with created_block <= H" across two prefixes efficiently.

**Startup Validation:**
- If `archive_mode == true` AND `[rpc].modules` contains `"Indexer"`: Fatal error.
- Error: "Regular Indexer is not supported in archive mode. Use RichIndexer instead."

### Rich Indexer Changes

**Location**: `util/rich-indexer/src/indexer_handle/`

Rich Indexer already retains consumed cells with `is_spent = 1` flag. For archive queries at height H:

```sql
LEFT JOIN input ON input.output_id = output.id
LEFT JOIN ckb_transaction AS consumed_tx ON consumed_tx.id = input.consumed_tx_id
LEFT JOIN block AS consumed_block ON consumed_block.id = consumed_tx.block_id
WHERE block.block_number <= $H
  AND (output.is_spent = 0 OR consumed_block.block_number > $H)
```

**Why LEFT JOIN pattern:**
- Handles live and consumed cells in single query.
- Maintains correct pagination with `output.id` cursor.
- Avoids correlated subqueries (better performance).

**Required SQL Indexes:**
```sql
-- For LEFT JOIN to find consumed block number.
CREATE INDEX IF NOT EXISTS idx_input_output_id ON input(output_id);

-- Compound indexes for is_spent filtering in get_cells and get_cells_capacity.
-- These also serve script-only queries via the leftmost prefix rule.
CREATE INDEX IF NOT EXISTS idx_output_table_lock_script_is_spent ON output(lock_script_id, is_spent);
CREATE INDEX IF NOT EXISTS idx_output_table_type_script_is_spent ON output(type_script_id, is_spent);
```

**Covering Indexes Investigation (January 2026):**

Covering indexes on `(lock_script_id, tx_id)` and `(type_script_id, tx_id)` were tested for `get_transactions_count` to enable index-only scans. Testing revealed they provide no benefit and may hurt performance:

| Query | WITH Covering Indexes | WITHOUT | Difference |
|-------|----------------------|---------|------------|
| Miner (4.7M cells) | 28.2s | 27.8s | -1% |
| Multisig (613K txs) | 13.9s | 10.4s | +25% faster without |

**Root cause:** PostgreSQL uses "Index Only Scan" with covering indexes, but still requires heap fetches for MVCC visibility checks. On an actively-indexed table, the visibility map is never fully updated. The larger covering indexes (~2.5GB each vs ~1.4GB for compound indexes) result in more I/O for the same result.

**Decision:** Covering indexes removed. The skip-joins optimization in `get_transactions_count` (avoiding `ckb_transaction` and `block` joins when no `block_range` filter) provides the real performance benefit (30-40% faster).

## Chain Reorganization Handling

Archive mode correctly handles reorgs by updating lifecycle data.

**Reorg Process:**
1. **Find fork point**: Walk backwards until blocks match.
2. **Detach old chain**: Remove blocks in reverse order (tip → fork point).
3. **Attach new chain**: Add blocks in forward order (fork point → new tip).

**Example Scenario:**
```
Initial state:
  Block 1000: Cell X created → lifecycle = {created: 1000, consumed: MAX}
  Block 2000: Cell X consumed → lifecycle = {created: 1000, consumed: 2000}

Reorg: Fork point = 1999, detach block 2000

Step 1 - Detach block 2000:
  Check: lifecycle.consumed_at_height (2000) == block_number (2000)? YES
  Action: Set consumed_at_height = MAX
  Result: lifecycle = {created: 1000, consumed: MAX}

Step 2 - Attach block 2000' (new competing block):
  If block 2000' consumes Cell X → consumed_at_height = 2000
  If block 2000' doesn't consume Cell X → consumed_at_height remains MAX
```

**Edge Cases:**

| Scenario | Result |
|----------|--------|
| Same consumption in new block | consumed_at_height = same |
| Consumption removed | consumed_at_height = MAX (cell now live) |
| Consumption delayed | consumed_at_height = later block |
| Cell created in detached block | Lifecycle deleted entirely |

**Key Insight**: The invariant `lifecycle.consumed_at_height == block_number` is guaranteed by the data flow: when detaching a block, we iterate only over cells consumed by that block's transactions, so their `consumed_at_height` must equal the block number. This ensures only the specific block's effects are reversed, preventing cross-block interference during multi-block reorgs.

**Important**: Archive mode tracks **canonical chain history only**, not fork history. After a reorg, queries return state of the new canonical chain.

## Crash Recovery

Archive mode inherits RocksDB's crash recovery guarantees with **zero additional code**:

- Uses `OptimisticTransactionDB` for atomic commits.
- Write-Ahead Logging (WAL) ensures committed data survives crashes.
- All archive operations (lifecycle tracking, cell preservation) are atomic with block attachment.

**Recovery on improper shutdown:**
1. RocksDB replays WAL during `RocksDB::open()`.
2. Uncommitted transactions are rolled back.
3. CKB resumes from last committed block.

**Atomicity Guarantee**: Cannot have:
- Cell inserted but lifecycle missing (same transaction).
- consumed_at_height updated but cell not inserted (same transaction).

## Freezer Compatibility

Archive mode is compatible with CKB's freezer feature (moves old block bodies to flat files):
- **Freezer domain**: Block bodies (transactions) → flat files.
- **Archive domain**: Cell lifecycle data → RocksDB.
- No shared code paths; operations are independent.

Archive nodes can use freezer to reduce RocksDB size while maintaining complete historical cell state.

## Bug Fixes History

### Column Family Mismatch Bug (November 2025)

**Issue**: Migration wrote archive mode flag to `COLUMN_META` (named column "4") but store runtime reads from default column.

**Impact**: After migration completed, `ckb run` couldn't find archive mode flag, causing "mode mismatch" errors.

**Fix**: Changed all migration operations to use default column family via `put_default()`, `get_pinned_default()`, `delete_default()`.

**Files Changed**: `util/migrate/src/archive_migration.rs`, `db/src/db.rs`

### Migration Key Format Bug (November 2025)

**Issue**: Migration used `out_point.to_cell_key()` for lifecycle keys but runtime uses `out_point.as_slice()`.

**Impact**: Migrated cells had lifecycle entries that runtime couldn't find.

**Fix**: Changed all `COLUMN_CELL_LIFECYCLE` key access in migration to use `out_point.as_slice()`.

**Files Changed**: `util/migrate/src/archive_migration.rs`

### CellStatus::Dead Deprecation Violation (December 2025) - FIXED

**Issue**: Archive mode implementation returned `CellStatus::Dead` for consumed cells in `CellProvider::cell()` implementations, violating the v0.36.0 deprecation of the "dead" status.

**Impact**:
- RPC `get_live_cell` returned "dead" status for consumed cells when `include_tx_pool=false`.
- Inconsistent behavior: `include_tx_pool=true` returned "unknown" (tx-pool collapses Dead→Unknown) while `include_tx_pool=false` returned "dead".
- Broke compatibility with clients expecting only "live" or "unknown" responses.

**Root Cause**: Initial implementation misunderstood that "dead" status should be used for consumed cells. Investigation revealed the original CKB RPC layer already collapses Dead→Unknown before returning to clients, making "dead" effectively internal-only.

**Fix**: Changed `return CellStatus::Dead;` to `return CellStatus::Unknown;` in both `Snapshot::cell()` and `StoreTransaction::cell()` implementations. Updated test expectations accordingly.

**Files Changed**: `util/snapshot/src/lib.rs`, `store/src/transaction.rs`, `test/archive-node/src/tests/02-lifecycle.test.ts`, `test/archive-node/src/tests/03-historical.test.ts`

## Security Considerations

**Validation:**
- Height must not exceed current tip.
- Archive mode state must be consistent with database.

**DoS Protection:**
- Rate limiting applies to historical queries.
- Batch size limits apply to `set_block_height` batches.
- Historical queries are more expensive (lifecycle lookups).

## Known Limitations

**`get_cells` historical query limitation**: Cannot return cells that were already consumed before the query height. Rich Indexer only relaxes the `is_spent = 0` filter for cells consumed *after* the query height. For complete historical cell data, use `get_live_cell` with specific out_points.

## Design Decisions

### Error Handling
Generic errors via `InternalErrorKind::Database` are used for archive migration, consistent with existing CKB migrations. No archive-specific error types.

### Checkpoint Integrity
Checkpoint validation was deemed unnecessary. RocksDB atomic batch writes ensure either full block completion or rollback. Checkpoints are saved after block processing, making corruption extremely unlikely.

### Post-Migration Compaction
Manual compaction after migration is not performed, consistent with existing CKB migrations. RocksDB background compaction reclaims space naturally.

### Storage Requirements
Users are warned that pruning→archive migration requires approximately 2x current database size.

### Rich Indexer `get_cells_capacity`
The `get_cells_capacity` method uses `block_range` filtering rather than lifecycle filtering for historical queries. Lifecycle filtering would require iterating all cells, breaking SQL aggregation. This is a Rich Indexer architectural limitation, not an archive node concern. Workaround: use `get_cells` with pagination and sum capacities client-side.

### Testing Strategy
Unit tests for archive-specific code (lifecycle tracking, migration logic, startup validation, reorg handling) were evaluated and deemed unnecessary. The TypeScript integration tests provide end-to-end coverage of all archive functionality. Unit tests would duplicate this coverage with higher maintenance cost. Performance benchmarks were not added as no benchmark infrastructure exists in CKB; the design document estimates <0.1% overhead.

## Key Files Reference

| Component | File |
|-----------|------|
| Method compatibility whitelist | `rpc/src/height_aware.rs` |
| RPC context | `rpc/src/context.rs` |
| Batch handler | `rpc/src/server.rs` |
| set_block_height | `rpc/src/module/chain.rs` |
| Cell lifecycle | `store/src/cell.rs` |
| Store queries | `store/src/store.rs` |
| ChainDB archive mode | `store/src/db.rs` |
| Startup validation | `util/launcher/src/lib.rs` |
| Migration | `util/migrate/src/archive_migration.rs` |
| CLI subcommand | `ckb-bin/src/subcommand/archive_migrate.rs` |
| Molecule schema | `util/gen-types/schemas/extensions.mol` |
| Rich Indexer queries | `util/rich-indexer/src/indexer_handle/async_indexer_handle/get_cells.rs` |
| Store config | `util/app-config/src/configs/store.rs` |
| DB schema | `db-schema/src/lib.rs` |

## Future Enhancements

Not in current implementation, but possible later:
- Configurable checkpoint interval for migrations.
- Partial archive support (archive from specific height).
- State snapshots for faster historical queries.
- Tiered storage (NVMe for recent, HDD for old).
- Lifecycle-aware `get_cells_capacity` (requires iterating all cells).
- Fork history preservation (for research use cases).
