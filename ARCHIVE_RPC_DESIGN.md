# Archive RPC Methods Design

This document specifies RPC methods exclusive to archive mode that provide cell lifecycle information.

## Overview

Archive mode stores `CellLifecycle` data for every cell, tracking when cells were created and consumed. These methods expose that data for historical analysis that is not possible with standard RPCs.

**Key Distinction from `set_block_height`:**
- `set_block_height` enables point-in-time queries ("what was live at block N?").
- Archive methods enable lifecycle queries ("when was this cell consumed?").

Both capabilities require archive mode but serve different use cases.

## Configuration

Enable the Archive module in `ckb.toml`:

```toml
[rpc]
modules = ["Net", "Pool", "Miner", "Chain", "Stats", "Subscription", "Experiment", "Debug", "Alert", "RichIndexer", "Archive"]

[store]
archive_enable = true
```

**Startup Validation:** The node will fail to start if:
- Archive module is enabled but `archive_enable = false`.
- Archive module is enabled but RichIndexer module is not enabled.

This prevents confusing errors at query time. The Archive module depends on RichIndexer for `get_cells_by_lifecycle` queries.

## Methods

### `get_cell_lifecycle`

Returns lifecycle information for a specific cell.

**Module:** Archive

**Parameters:**
| Name | Type | Required | Description |
|------|------|----------|-------------|
| `out_point` | `OutPoint` | Yes | The cell to query. |
| `with_data` | `boolean` | No | Include cell data in response. Default: `false`. |

**Returns:** `CellWithLifecycle | null`

Returns `null` if the cell never existed.

**Response Structure:**
```typescript
interface CellWithLifecycle {
    out_point: OutPoint;                   // Cell identifier.
    output: CellOutput;
    output_data: Bytes | null;             // Present only if with_data=true.
    created_block_number: Uint64;
    consumed_block_number: Uint64 | null;  // null if never consumed.
}
```

Note: `out_point` is included because the user already knows it for `get_cell_lifecycle` (they provided it), but it's essential for `get_cells_by_lifecycle` results to identify each cell. Transaction index fields are omitted because the creating transaction is already identified by `out_point.tx_hash`.

**Example:**
```json
{
    "id": 1,
    "jsonrpc": "2.0",
    "method": "get_cell_lifecycle",
    "params": [
        {"tx_hash": "0x...", "index": "0x0"},
        true
    ]
}
```

---

### `get_cells_by_lifecycle`

Searches cells based on lifecycle criteria.

**Module:** Archive

**Parameters:**
| Name | Type | Required | Description |
|------|------|----------|-------------|
| `search_key` | `LifecycleSearchKey` | Yes | Search criteria. |
| `order` | `"asc" \| "desc"` | No | Sort order. Default: `"asc"`. |
| `limit` | `Uint32` | No | Maximum results. Default: implementation-defined. |
| `after` | `Bytes` | No | Pagination cursor from previous response. |

**Sort Order:** Results are sorted by creation order: `(created_block_number, tx_position_in_block, output_position_in_tx)`. The `order` parameter controls ascending or descending.

**Returns:** `LifecycleSearchResult`

**Search Key Structure:**
```typescript
interface LifecycleSearchKey {
    script: Script;
    script_type: "lock" | "type";
    script_search_mode: "prefix" | "exact" | "partial";  // Optional, default: "prefix".
    filter: LifecycleFilter | null;
    with_data: boolean;  // Optional, default: false.
}

interface LifecycleFilter {
    script: Script | null;                     // Secondary script filter.
    script_len_range: [Uint64, Uint64] | null; // [min, max) byte length.
    output_data: Bytes | null;                 // Data prefix match.
    output_data_filter_mode: "prefix" | "exact" | "partial" | null;
    output_data_len_range: [Uint64, Uint64] | null;
    output_capacity_range: [Uint64, Uint64] | null;
    created_block_range: [Uint64, Uint64] | null;   // See range semantics below.
    consumed_block_range: [...] | null;             // See range semantics below.
}
```

**Response Structure:**
```typescript
interface LifecycleSearchResult {
    objects: CellWithLifecycle[];
    last_cursor: Bytes;
}
```

---

## Range Semantics

All range filters use **half-open intervals**: `[min, max)` where `min` is inclusive and `max` is exclusive.

| Range | Matches |
|-------|---------|
| `[0, 100]` | Values 0 through 99. |
| `[100, null]` | Values ≥ 100 (no upper bound). |
| `[null, 100]` | Values < 100 (no lower bound). |

This matches existing CKB RPC conventions (e.g., `block_range` in indexer methods).

---

## `consumed_block_range` Extended Semantics

The `consumed_block_range` filter uses array structure to express complex lifecycle queries.

| Value | Meaning | Use Case |
|-------|---------|----------|
| `null` | No filter on consumption. | All cells regardless of consumption status. |
| `[]` | Never consumed. | Currently live cells only. |
| `[A, B]` | Consumed in [A, B). | Cells consumed within a specific range. |
| `[A, null]` | Consumed at ≥ A. | Cells consumed from block A onward. |
| `[null, B]` | Consumed at < B. | Cells consumed before block B. |
| `[A]` | Consumed at ≥ A OR never consumed. | Cells not consumed before block A. |

**Design Rationale:**
- Two-element arrays filter consumed cells only.
- Single-element array `[A]` includes never-consumed cells (useful for "live at block A" queries).
- Empty array `[]` means "never consumed" (currently live).
- `null` within bounds means "open-ended" (no limit in that direction).

**Sentinel Value Analysis:**

Alternative representations for "no bound" were considered:

| Value | Issue |
|-------|-------|
| `"tip"` | Moving target; chain tip changes constantly. Query results would be non-reproducible. Also a string in a numeric context. |
| `"max"` | String in numeric context. Ambiguous whether it means u64::MAX or "no upper bound." |
| `-1` | CKB RPC uses unsigned integers (Uint64). Negative values break type consistency. |
| `null` | Native JSON type with clear semantics. Already used in CKB RPC for optional fields. |

`null` was chosen for its type safety and consistency with existing CKB RPC patterns.

---

## Compatibility with `set_block_height`

Both Archive methods are **incompatible** with `set_block_height` batches.

**Reason:** These methods return lifecycle metadata that spans the entire chain history. Point-in-time context is meaningless for lifecycle queries.

When used in a batch with `set_block_height`, the request fails with:
```
Method 'get_cell_lifecycle' is incompatible with set_block_height.
Archive methods return lifecycle data spanning all block heights.
```

---

## Implementation

### `get_cell_lifecycle`

Uses core store only (no Rich Indexer):
1. Look up `CellEntry` by OutPoint for output data and created block info.
2. Look up `CellLifecycle` by OutPoint for lifecycle data.
3. Return combined response.

This is a simple key-value lookup with no SQL overhead.

### `get_cells_by_lifecycle`

Uses Rich Indexer with the existing JOIN pattern for deriving consumed block:

```
output → input (on output_id) → consumed_tx (on consumed_tx_id) → consumed_block (on block_id)
```

This pattern is already used by `get_cells` for `set_block_height` historical queries. The existing indexes (`idx_input_table_output_id`, `idx_input_table_consumed_tx_id`) make these JOINs efficient.

Changes from existing `get_cells`:
- Add `consumed_block.block_number` to SELECT clause for response.
- Replace point-in-time filter with `consumed_block_range` WHERE clauses.

No schema changes required.

---

## Deferred Methods

### `get_transaction_inputs`

**Original Proposal:** Return resolved inputs (cells) for a transaction.

**Status:** Under consideration.

**Reason for Deferral:** Cell data is stored in the transaction's `outputs_data` field, which is never pruned. This method is achievable with existing RPCs:
1. Call `get_transaction` to get input OutPoints.
2. Call `get_transaction` for each input's creating transaction.
3. Extract `outputs[index]` and `outputs_data[index]`.

While inconvenient, this provides no unique archive-mode value. May revisit if convenience becomes a priority.

---

## Query Cookbook

### Find when a specific cell was consumed
```json
{
    "method": "get_cell_lifecycle",
    "params": [{"tx_hash": "0x...", "index": "0x0"}, false]
}
```
Check `consumed_block_number` in response.

### List all consumed cells for a lock script
```json
{
    "method": "get_cells_by_lifecycle",
    "params": [{
        "script": {"code_hash": "0x...", "hash_type": "type", "args": "0x..."},
        "script_type": "lock",
        "filter": {
            "consumed_block_range": [null, null]
        }
    }]
}
```
Note: `[null, null]` means "consumed at any block" (excludes never-consumed).

### List cells consumed after block 1000000 (including live cells)
```json
{
    "method": "get_cells_by_lifecycle",
    "params": [{
        "script": {"code_hash": "0x...", "hash_type": "type", "args": "0x..."},
        "script_type": "lock",
        "filter": {
            "consumed_block_range": ["0xf4240"]
        }
    }]
}
```
Single-element array includes never-consumed cells.

### List currently live cells only
```json
{
    "method": "get_cells_by_lifecycle",
    "params": [{
        "script": {"code_hash": "0x...", "hash_type": "type", "args": "0x..."},
        "script_type": "lock",
        "filter": {
            "consumed_block_range": []
        }
    }]
}
```
Empty array = never consumed.

### Find cells created and consumed within a block range
```json
{
    "method": "get_cells_by_lifecycle",
    "params": [{
        "script": {"code_hash": "0x...", "hash_type": "type", "args": "0x..."},
        "script_type": "lock",
        "filter": {
            "created_block_range": ["0x0", "0x186a0"],
            "consumed_block_range": ["0x0", "0x186a0"]
        }
    }]
}
```
Both filters use `[min, max)` semantics.

### Find cells that were live at a specific block height
```json
{
    "method": "get_cells_by_lifecycle",
    "params": [{
        "script": {"code_hash": "0x...", "hash_type": "type", "args": "0x..."},
        "script_type": "lock",
        "filter": {
            "created_block_range": [null, "0xf4241"],
            "consumed_block_range": ["0xf4241"]
        }
    }]
}
```
To find cells live at block 1000000 (0xf4240):
- `created_block_range: [null, "0xf4241"]` ensures cell existed (created ≤ 1000000).
- `consumed_block_range: ["0xf4241"]` ensures cell wasn't yet spent (consumed > 1000000 OR never consumed).

Both filters are required. Note the value is block + 1 (0xf4241 = 1000001) due to half-open interval semantics.
