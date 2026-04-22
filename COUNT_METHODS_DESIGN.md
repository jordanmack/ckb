# Count Methods Design Document

This document specifies the implementation of count methods for the Rich Indexer and Archive modules.

## Implementation Status

| Component | Status |
|-----------|--------|
| Response types (jsonrpc-types) | ✅ Complete |
| get_cells_count | ✅ Complete |
| get_transactions_count | ✅ Complete |
| count_cells_by_lifecycle | ✅ Complete |
| count_transactions_by_lifecycle | ✅ Complete |
| RPC trait/impl (RichIndexer) | ✅ Complete |
| RPC trait/impl (Archive) | ✅ Complete |
| height_aware.rs updates | ✅ Complete |
| Integration tests | ✅ Complete |
| TypeScript RPC client updates | ✅ Complete |

## Overview

Four new RPC methods provide efficient counting without pagination:

| Method | Module | Purpose |
|--------|--------|---------|
| `get_cells_count` | RichIndexer | Count live cells matching query |
| `get_transactions_count` | RichIndexer | Count distinct transactions touching script |
| `count_cells_by_lifecycle` | Archive | Live/consumed breakdown with capacity |
| `count_transactions_by_lifecycle` | Archive | Output/input transaction breakdown |

## Plan A: Rich Indexer Methods

### get_cells_count

**Signature:**
```
get_cells_count(search_key: IndexerSearchKey) -> IndexerCellsCount
```

**Behavior:**
- Counts cells matching `search_key` that are currently live (`is_spent = 0`).
- Supports `set_block_height` for historical queries.
- Returns `count: 0` when no matches (not null).
- No mempool filtering (counts confirmed state only).

**Historical Query Logic:**
When `set_block_height` is active, counts cells that were live at that height:
- Created at or before query height.
- Either still live OR consumed after query height.

**SQL Pattern (current state):**
```sql
SELECT COUNT(*) AS count
FROM output
JOIN (SELECT id FROM script WHERE code_hash = $1 AND hash_type = $2 AND args >= $3 AND args < $4) AS query_script
  ON output.lock_script_id = query_script.id
LEFT JOIN script AS type_script ON output.type_script_id = type_script.id
WHERE output.is_spent = 0
  -- Plus optional filters from search_key.filter
```

**SQL Pattern (historical):**
```sql
SELECT COUNT(*) AS count
FROM output
JOIN (SELECT id FROM script WHERE ...) AS query_script ON output.lock_script_id = query_script.id
JOIN ckb_transaction ON output.tx_id = ckb_transaction.id
JOIN block ON ckb_transaction.block_id = block.id
LEFT JOIN input ON input.output_id = output.id
LEFT JOIN ckb_transaction AS consumed_tx ON input.consumed_tx_id = consumed_tx.id
LEFT JOIN block AS consumed_block ON consumed_tx.block_id = consumed_block.id
WHERE block.block_number <= $query_height
  AND (output.is_spent = 0 OR consumed_block.block_number > $query_height)
```

**Response Type:**
```rust
pub struct IndexerCellsCount {
    pub count: Uint64,
    pub block_hash: H256,
    pub block_number: BlockNumber,
}
```

### get_transactions_count

**Signature:**
```
get_transactions_count(search_key: IndexerSearchKey) -> IndexerTransactionsCount
```

**Behavior:**
- Counts distinct transactions that created OR consumed cells matching `search_key`.
- Supports `set_block_height` for historical queries.
- Returns `count: 0` when no matches.
- No mempool filtering.

**SQL Pattern:**
```sql
SELECT COUNT(DISTINCT tx_id) AS count
FROM (
  SELECT output.tx_id
  FROM output
  JOIN (SELECT id FROM script WHERE ...) AS query_script ON output.lock_script_id = query_script.id

  UNION ALL

  SELECT input.consumed_tx_id AS tx_id
  FROM input
  JOIN output ON output.id = input.output_id
  JOIN (SELECT id FROM script WHERE ...) AS query_script ON output.lock_script_id = query_script.id
) AS combined
JOIN ckb_transaction ON combined.tx_id = ckb_transaction.id
JOIN block ON ckb_transaction.block_id = block.id
WHERE block.block_number <= $query_height  -- Only if historical
```

**Response Type:**
```rust
pub struct IndexerTransactionsCount {
    pub count: Uint64,
    pub block_hash: H256,
    pub block_number: BlockNumber,
}
```

## Plan B: Archive Module Methods

### count_cells_by_lifecycle

**Signature:**
```
count_cells_by_lifecycle(search_key: LifecycleSearchKey) -> CellLifecycleCount
```

**Behavior:**
- Returns breakdown of live vs consumed cells with capacity totals.
- Supports all `LifecycleFilter` fields including `created_block_range` and `consumed_block_range`.
- Does NOT support `set_block_height` (provides aggregate history, not snapshot).
- Returns zeros when no matches.
- Archive-only (requires `archive_enable = true`).

**SQL Pattern:**
```sql
SELECT
    COUNT(CASE WHEN output.is_spent = 0 THEN 1 END) AS live_count,
    COUNT(CASE WHEN output.is_spent = 1 THEN 1 END) AS consumed_count,
    COUNT(*) AS total_created,
    CAST(COALESCE(SUM(CASE WHEN output.is_spent = 0 THEN output.capacity ELSE 0 END), 0) AS BIGINT) AS capacity_live,
    CAST(COALESCE(SUM(CASE WHEN output.is_spent = 1 THEN output.capacity ELSE 0 END), 0) AS BIGINT) AS capacity_consumed
FROM output
JOIN (SELECT id FROM script WHERE ...) AS query_script ON output.lock_script_id = query_script.id
JOIN ckb_transaction ON output.tx_id = ckb_transaction.id
JOIN block ON ckb_transaction.block_id = block.id
LEFT JOIN script AS type_script ON output.type_script_id = type_script.id
LEFT JOIN input ON input.output_id = output.id
LEFT JOIN ckb_transaction AS consumed_tx ON input.consumed_tx_id = consumed_tx.id
LEFT JOIN block AS consumed_block ON consumed_tx.block_id = consumed_block.id
WHERE /* lifecycle filters applied */
```

**Response Type:**
```rust
pub struct CellLifecycleCount {
    pub live_count: Uint64,
    pub consumed_count: Uint64,
    pub total_created: Uint64,
    pub capacity_live: Capacity,
    pub capacity_consumed: Capacity,
    pub block_hash: H256,
    pub block_number: BlockNumber,
}
```

### count_transactions_by_lifecycle

**Signature:**
```
count_transactions_by_lifecycle(search_key: LifecycleSearchKey) -> TransactionLifecycleCount
```

**Behavior:**
- Counts transactions by their role: output (created cells) vs input (consumed cells).
- A transaction can be counted in both if it both creates and consumes cells for the script.
- `total_count` is distinct (no double-counting).
- Supports all `LifecycleFilter` fields.
- Does NOT support `set_block_height`.
- Archive-only.

**Transaction Roles:**
- `output_tx_count`: Transactions that created cells matching the script.
- `input_tx_count`: Transactions that consumed cells matching the script.
- `total_count`: Distinct transactions (union of above).

**SQL Pattern:**
```sql
SELECT
    COUNT(DISTINCT CASE WHEN io_type = 1 THEN tx_id END) AS output_tx_count,
    COUNT(DISTINCT CASE WHEN io_type = 0 THEN tx_id END) AS input_tx_count,
    COUNT(DISTINCT tx_id) AS total_count
FROM (
  -- Output subquery: transactions that created cells matching lifecycle criteria.
  SELECT output.tx_id, 1 AS io_type
  FROM output
  JOIN (SELECT id FROM script WHERE ...) AS query_script ON output.lock_script_id = query_script.id
  JOIN ckb_transaction ON output.tx_id = ckb_transaction.id
  JOIN block ON ckb_transaction.block_id = block.id
  LEFT JOIN input ON input.output_id = output.id
  LEFT JOIN ckb_transaction AS consumed_tx ON input.consumed_tx_id = consumed_tx.id
  LEFT JOIN block AS consumed_block ON consumed_tx.block_id = consumed_block.id
  WHERE /* created_block_range filter */
    AND /* consumed_block_range filter (same logic as count_cells_by_lifecycle) */

  UNION ALL

  -- Input subquery: transactions that consumed cells matching lifecycle criteria.
  SELECT input.consumed_tx_id AS tx_id, 0 AS io_type
  FROM input
  JOIN output ON output.id = input.output_id
  JOIN (SELECT id FROM script WHERE ...) AS query_script ON output.lock_script_id = query_script.id
  JOIN ckb_transaction AS consumed_tx ON input.consumed_tx_id = consumed_tx.id
  JOIN block AS consumed_block ON consumed_tx.block_id = consumed_block.id
  JOIN ckb_transaction ON output.tx_id = ckb_transaction.id
  JOIN block ON ckb_transaction.block_id = block.id
  WHERE /* created_block_range filter */
    AND /* consumed_block_range filter */
) AS combined
```

**consumed_block_range Behavior:**
The `consumed_block_range` filter applies to both subqueries to maintain consistency with `count_cells_by_lifecycle`:
- `[]` (empty): Only live cells → output_tx_count = transactions that created live cells.
- `[A]` (single): Consumed >= A OR live → output_tx_count = transactions that created those cells.
- `[A, B)` (range): Only consumed in range → output_tx_count = transactions that created cells consumed in [A, B).

**Response Type:**
```rust
pub struct TransactionLifecycleCount {
    pub output_tx_count: Uint64,
    pub input_tx_count: Uint64,
    pub total_count: Uint64,
    pub block_hash: H256,
    pub block_number: BlockNumber,
}
```

## Filter Support

### IndexerSearchKey Filters (Plan A)

| Filter | get_cells_count | get_transactions_count |
|--------|-----------------|------------------------|
| script | Yes | Yes |
| script_type | Yes | Yes |
| script_search_mode | Yes | Yes |
| filter.script | Yes | Yes |
| filter.script_len_range | Yes | Yes |
| filter.output_data | Yes | Yes |
| filter.output_data_filter_mode | Yes | Yes |
| filter.output_data_len_range | Yes | Yes |
| filter.output_capacity_range | Yes | Yes |
| filter.block_range | Yes | Yes |

### LifecycleSearchKey Filters (Plan B)

| Filter | count_cells_by_lifecycle | count_transactions_by_lifecycle |
|--------|--------------------------|--------------------------------|
| script | Yes | Yes |
| script_type | Yes | Yes |
| script_search_mode | Yes | Yes |
| filter.script | Yes | Yes |
| filter.script_len_range | Yes | Yes |
| filter.output_data | Yes | Yes |
| filter.output_data_filter_mode | Yes | Yes |
| filter.output_data_len_range | Yes | Yes |
| filter.output_capacity_range | Yes | Yes |
| filter.created_block_range | Yes | Yes |
| filter.consumed_block_range | Yes | Yes |

## set_block_height Compatibility

| Method | Compatible | Reason |
|--------|------------|--------|
| get_cells_count | Yes | Snapshot query |
| get_transactions_count | Yes | Snapshot query |
| count_cells_by_lifecycle | No | Aggregate history |
| count_transactions_by_lifecycle | No | Aggregate history |

## File Changes

### New Files

| Path | Purpose |
|------|---------|
| `util/rich-indexer/src/indexer_handle/async_indexer_handle/get_cells_count.rs` | get_cells_count implementation |
| `util/rich-indexer/src/indexer_handle/async_indexer_handle/get_transactions_count.rs` | get_transactions_count implementation |
| `util/rich-indexer/src/indexer_handle/async_indexer_handle/count_cells_by_lifecycle.rs` | count_cells_by_lifecycle implementation |
| `util/rich-indexer/src/indexer_handle/async_indexer_handle/count_transactions_by_lifecycle.rs` | count_transactions_by_lifecycle implementation |
| `test/archive-node/src/tests/11-count-methods.test.ts` | Integration tests |

### Modified Files

| Path | Changes |
|------|---------|
| `util/jsonrpc-types/src/indexer.rs` | Add IndexerCellsCount, IndexerTransactionsCount |
| `util/jsonrpc-types/src/archive.rs` | Add CellLifecycleCount, TransactionLifecycleCount |
| `util/jsonrpc-types/src/lib.rs` | Export new types |
| `util/rich-indexer/src/indexer_handle/async_indexer_handle/mod.rs` | Add module declarations |
| `rpc/src/module/rich_indexer.rs` | Add get_cells_count, get_transactions_count |
| `rpc/src/module/archive.rs` | Add count_cells_by_lifecycle, count_transactions_by_lifecycle |
| `rpc/src/height_aware.rs` | Add Plan A methods to compatible list |
| `test/archive-node/src/rpc-client.ts` | Add TypeScript types and methods |

## Error Handling

- Invalid search_key: Return appropriate JSON-RPC error.
- Database errors: Propagate as RPC error.
- Empty results: Return count fields as `0` (not null/error).

## Performance Considerations

- COUNT queries use existing compound indexes on `(lock_script_id, is_spent)` and `(type_script_id, is_spent)`.
- No pagination overhead (single aggregate query).
- Historical queries require 3-way LEFT JOIN for consumed block lookup.
- Transaction counts require UNION which may be slower for scripts with many cells.

## Example Usage

### get_cells_count
```json
{
  "id": 1,
  "jsonrpc": "2.0",
  "method": "get_cells_count",
  "params": [{
    "script": {
      "code_hash": "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8",
      "hash_type": "type",
      "args": "0x3f2a10480bc2ad93987f1a84d2f25b6aad9a5e48"
    },
    "script_type": "lock"
  }]
}
```

Response:
```json
{
  "id": 1,
  "jsonrpc": "2.0",
  "result": {
    "count": "0x11a",
    "block_hash": "0x...",
    "block_number": "0x1234567"
  }
}
```

### count_cells_by_lifecycle
```json
{
  "id": 1,
  "jsonrpc": "2.0",
  "method": "count_cells_by_lifecycle",
  "params": [{
    "script": {
      "code_hash": "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8",
      "hash_type": "type",
      "args": "0x3f2a10480bc2ad93987f1a84d2f25b6aad9a5e48"
    },
    "script_type": "lock",
    "filter": {
      "consumed_block_range": []
    }
  }]
}
```

Response:
```json
{
  "id": 1,
  "jsonrpc": "2.0",
  "result": {
    "live_count": "0x11a",
    "consumed_count": "0x10cb",
    "total_created": "0x11e5",
    "capacity_live": "0x2540be400",
    "capacity_consumed": "0x1234567890",
    "block_hash": "0x...",
    "block_number": "0x1234567"
  }
}
```

### count_transactions_by_lifecycle
```json
{
  "id": 1,
  "jsonrpc": "2.0",
  "method": "count_transactions_by_lifecycle",
  "params": [{
    "script": {
      "code_hash": "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8",
      "hash_type": "type",
      "args": "0x3f2a10480bc2ad93987f1a84d2f25b6aad9a5e48"
    },
    "script_type": "lock"
  }]
}
```

Response:
```json
{
  "id": 1,
  "jsonrpc": "2.0",
  "result": {
    "output_tx_count": "0x32",
    "input_tx_count": "0x14",
    "total_count": "0x41",
    "block_hash": "0x...",
    "block_number": "0x1234567"
  }
}
```
