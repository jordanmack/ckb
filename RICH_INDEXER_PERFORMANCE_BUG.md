# Rich Indexer Performance Bug Report

## Summary

Three RPC methods in the CKB Rich Indexer (`get_cells`, `get_transactions`, `get_cells_capacity`) exhibit severe performance degradation with high-cell-count addresses on PostgreSQL. For mainnet addresses with 1-8 million cells, these methods either timeout (>60s) or take tens of seconds per request — even when paginated with small page sizes.

These are pre-existing issues in the upstream Rich Indexer implementation, not introduced by any feature branch. All measurements were taken on a fully-synced mainnet node with PostgreSQL 16.

## Environment

- CKB Node: mainnet, fully synced to block ~19.6M
- Rich Indexer: PostgreSQL 16, port 5433
- RPC timeout: 60 seconds (`rpc/src/server.rs`)
- Database size: ~96M rows in `output` table, ~95M rows in `input` table
- Indexes present: `(lock_script_id, is_spent)`, `(lock_script_id, tx_id)`, `(tx_id, output_index)`, primary key `(id)`

## Affected Methods

### 1. `get_transactions` — UNION ALL prevents LIMIT pushdown

**Severity:** Timeout or near-timeout for addresses with >1M total cells.

**Description:** `get_transactions` builds a `UNION ALL` of two subqueries — one for output transactions, one for input transactions — then applies `ORDER BY tx_id` and `LIMIT` at the outer query level. PostgreSQL cannot push the LIMIT down through UNION ALL, so it materializes the entire result set (all output rows + all input rows for the address) on every request, regardless of page size.

This means requesting 100 results costs the same as requesting all results. Every page re-scans millions of rows.

**Measured times (LIMIT 100, first page):**

| Address | Total Cells | UNION Rows | ASC | DESC | Grouped |
|---------|------------|-----------|-----|------|---------|
| `0xfed559f2...` (miner) | 8,457,266 | ~16.9M | 38s | — | — |
| `0x8805eaf6...` | 1,796,705 | ~3.4M | 43s | 25s | 41s |

**Root cause in code:** `get_transactions.rs` line 186-217. The `build_tx_with_cell_union_sub_query()` returns a UNION ALL subquery, and the outer query applies ORDER BY and LIMIT on the combined result. PostgreSQL's optimizer cannot rewrite this into two sorted scans with a merge.

**EXPLAIN ANALYZE excerpt (1.8M cell address, LIMIT 100):**
```
Sort Method: quicksort  Memory: 62034kB    -- Sorts entire 3.4M row UNION in memory
Parallel Seq Scan on input  (actual time=0.315..14766.584 rows=19036430 loops=5)  -- Full input table scan
```

### 2. `get_cells` — ORDER BY primary key conflicts with filter index

**Severity:** Timeout for addresses with millions of cells and few live cells. Slow (25s) for addresses with many live cells.

**Description:** `get_cells` paginates by `ORDER BY output.id` (the primary key / cursor column) with a `WHERE lock_script_id = X AND is_spent = 0` filter. The useful index is `(lock_script_id, is_spent)`, but it doesn't include `id`. PostgreSQL's optimizer chooses to scan the `output_pkey` index in order and apply `lock_script_id` as a row filter — scanning tens of millions of unrelated rows to find matching ones.

**Measured times (LIMIT 100, first page):**

| Address | Total Cells | Live Cells | Time | Rows Scanned |
|---------|------------|-----------|------|-------------|
| `0xfed559f2...` (miner) | 8,457,266 | 28 | **80s** | 96,639,639 |
| `0x8805eaf6...` | 1,796,705 | 182,056 | **25s** | 12,576,778 per worker |

The miner address is the worst case: 96M rows scanned to find 28 live cells, taking 80 seconds for a LIMIT 100 query that returns 28 rows.

**Root cause in code:** `get_cells.rs` line ~138. The `ORDER BY output.id` clause forces PostgreSQL to use the primary key index rather than the compound `(lock_script_id, is_spent)` index. With a cursor (`output.id > $cursor`), mid-stream performance improves to ~3.5s but the first page has no cursor to constrain the scan.

**EXPLAIN ANALYZE excerpt (8.4M miner, 28 live cells):**
```
Index Scan using output_pkey on output  (actual time=8425.451..79812.971 rows=28 loops=1)
  Filter: ((lock_script_id = 6559146) AND (is_spent = 0))
  Rows Removed by Filter: 96639639    -- Scanned 96M rows to find 28
```

**Note:** With a cursor (`output.id > 50000000`), the 1.8M address drops to 3.5s because the scan starts partway through the table. The first page is the worst case.

### 3. `get_cells_capacity` — Full scan for high live cell counts

**Severity:** Slow (3s+) for addresses with >100K live cells. Not a timeout at current cell counts, but scales linearly and has no pagination.

**Description:** `get_cells_capacity` computes `SUM(capacity)` over all live cells matching the script. It has no pagination — it must scan every matching live cell in a single query. For addresses with few live cells this is fast (28 live = 0.2s), but scales linearly with live cell count.

**Measured times:**

| Address | Live Cells | Time |
|---------|-----------|------|
| `0xfed559f2...` (miner) | 28 | 0.2s |
| `0x8805eaf6...` | 182,056 | 3s |

**Root cause in code:** `get_cells_capacity.rs` line 51. `SUM(output.capacity)` with `WHERE is_spent = 0` has no LIMIT clause by design — it must aggregate all matching rows. This is inherent to the operation but will become a problem as addresses accumulate more live cells.

## Reproduction

These addresses exist on mainnet and can be queried directly. The `0xfed559f2...` miner address is the SECP256K1_BLAKE160 address with the most cells on mainnet.

### `get_transactions` timeout (miner address)

```bash
curl -s -X POST http://127.0.0.1:8114 -H 'Content-Type: application/json' -d '{
  "id": 1,
  "jsonrpc": "2.0",
  "method": "get_transactions",
  "params": [
    {
      "script": {
        "code_hash": "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8",
        "hash_type": "type",
        "args": "0xfed559f2f93e5e7958d8a62b0b148cb18bc484bf"
      },
      "script_type": "lock"
    },
    "asc",
    "0x64"
  ]
}'
# Expected: timeout after 60s
```

### `get_cells` slow first page (1.8M cell address)

```bash
curl -s -X POST http://127.0.0.1:8114 -H 'Content-Type: application/json' -d '{
  "id": 1,
  "jsonrpc": "2.0",
  "method": "get_cells",
  "params": [
    {
      "script": {
        "code_hash": "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8",
        "hash_type": "type",
        "args": "0x8805eaf629140c223ece7e2ad8e2a01acb8695f9"
      },
      "script_type": "lock"
    },
    "asc",
    "0x64"
  ]
}'
# Expected: ~25s response time
```

### `get_cells` timeout (miner address, 28 live cells)

```bash
curl -s -X POST http://127.0.0.1:8114 -H 'Content-Type: application/json' -d '{
  "id": 1,
  "jsonrpc": "2.0",
  "method": "get_cells",
  "params": [
    {
      "script": {
        "code_hash": "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8",
        "hash_type": "type",
        "args": "0xfed559f2f93e5e7958d8a62b0b148cb18bc484bf"
      },
      "script_type": "lock"
    },
    "asc",
    "0x64"
  ]
}'
# Expected: timeout after 60s (80s query time for 28 results)
```

## Inaccessible Data

For addresses with >3M total cells, the following data cannot be retrieved through the RPC at all:

| Data | Method | Status | Workaround |
|------|--------|--------|------------|
| Transaction list | `get_transactions` | Timeout | None — no other method lists transactions by script |
| Live cells (first page) | `get_cells` | Timeout (miner) or 25s | None for first page; subsequent pages faster with cursor |
| Total capacity | `get_cells_capacity` | Works (if few live) | Only fails when live count is very high |

For the top 3 miner addresses (8.4M cells each), **no transaction data is accessible** — you cannot retrieve a single page of transactions for these addresses.

## Impact

- **5 mainnet addresses** (8.4M, 8.4M, 8.4M, 4.7M, 3.4M cells) have `get_transactions` timeout on every request.
- **3 mainnet addresses** (8.4M cells each) have `get_cells` timeout even though they have only 28-37 live cells.
- As the blockchain grows, more addresses will cross these thresholds. Cell counts only increase over time.
- Applications that iterate transactions for an address (explorers, wallets, analytics) will fail silently or timeout for these addresses.

## Affected Code

| File | Method | Issue |
|------|--------|-------|
| `util/rich-indexer/src/indexer_handle/async_indexer_handle/get_transactions.rs:186` | `get_tx_with_cell()` | UNION ALL materialization |
| `util/rich-indexer/src/indexer_handle/async_indexer_handle/get_transactions.rs:309` | `get_tx_with_cells()` | Same (grouped variant) |
| `util/rich-indexer/src/indexer_handle/async_indexer_handle/get_transactions.rs:478` | `build_tx_with_cell_union_sub_query()` | Builds the UNION ALL without any LIMIT hints |
| `util/rich-indexer/src/indexer_handle/async_indexer_handle/get_cells.rs:~138` | `get_cells_internal()` | ORDER BY output.id with lock_script_id filter |
| `util/rich-indexer/src/indexer_handle/async_indexer_handle/get_cells_capacity.rs:51` | `get_cells_capacity_internal()` | Unbounded SUM aggregation |

## Database Schema Context

```
output table: ~96M rows
  PK: id (bigint)
  Indexes: (lock_script_id, is_spent), (lock_script_id, tx_id), (tx_id, output_index)

input table: ~95M rows
  PK: id (bigint)
  Indexes: (output_id), (consumed_tx_id)
```

The compound index `(lock_script_id, is_spent)` was added to improve filtering performance, but it does not help with ORDER BY output.id queries because `id` is not included in the index.
