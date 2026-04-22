# Test Data for Archive Node

Comprehensive reference for archive node testing. For programmatic access to test data, see `test/archive-node/src/test-data.ts`.

## Well-Known Script Hashes (Mainnet)

Source: `@ckb-lumos/config-manager` and CKB Explorer.

### Lock Scripts

| Name | Code Hash | Hash Type |
|------|-----------|-----------|
| SECP256K1_BLAKE160 | `0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8` | type |
| SECP256K1_MULTISIG | `0x5c5069eb0857efc65e1bca0c07df34c31663b3622fd3876c876320fc9634e2a8` | type |
| Omnilock V2 | `0x9b819793a64463aed77c615d6cb226eea5487ccfc0783043a587254cda2b6f26` | type |
| Omnilock V1 | `0xa4398768d87bd17aea1361edc3accd6a0117774dc4ebc813bfa173e8ac0d086d` | type |
| AnyoneCanPay (ACP) | `0xd369597ff47f29fbc0d47d2e3775370d1250b85140c670e4718af712983a2354` | type |

### Type Scripts

| Name | Code Hash | Hash Type |
|------|-----------|-----------|
| NervosDAO | `0x82d76d1b75fe2fd9a27dfbaa65a039221a380d76c926f378d3f81cf3e7e13f2e` | type |
| xUDT | `0x50bd8d6680b8b9cf98b73f3c08faf8b2a21914311954118ad6609be6e78a1b95` | data1 |
| SUDT | `0x5e7a36a77e68eecc013dfa2fe6a23f3b6c344b04005808694ae6dd45eea4cfd5` | type |

## Test Addresses

All addresses below use SECP256K1_BLAKE160 lock script.

### Quick Reference

| Category | Args | Total Cells | Live | Consumed | Use For |
|----------|------|-------------|------|----------|---------|
| Small | `0x3f2a1048...` | 4,581 | 282 | 4,299 | Fast iteration |
| Balanced | `0x0728a7c0...` | 4,841 | 2,882 | 1,959 | Lifecycle testing |
| Medium | `0x513e2998...` | 95,470 | 2,598 | 92,872 | Performance testing |
| High Live | `0x8805eaf6...` | 1,796,705 | 182,056 | 1,614,649 | Live cell stress testing |
| Miner | `0xdde7801c...` | 4,727,763 | 0 | 4,727,763 | Stress testing |

### Small Address (4,581 cells)

Good for quick iteration and basic functionality testing. Exported as `TEST_ADDRESS_MIXED` in test-data.ts.

```json
{
  "script": {
    "code_hash": "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8",
    "hash_type": "type",
    "args": "0x3f2a10480bc2ad93987f1a84d2f25b6aad9a5e48"
  },
  "script_type": "lock"
}
```

- **Total cells:** 4,581
- **Live cells:** 282 (6%)
- **Consumed cells:** 4,299 (94%)
- **Consumed block range:** 13,371,612 - 18,156,269

### Balanced Address (4,841 cells)

Good mix of live and consumed cells for lifecycle testing. Not currently exported in test-data.ts.

```json
{
  "script": {
    "code_hash": "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8",
    "hash_type": "type",
    "args": "0x0728a7c0229d688ebe53a243bc21df9098bb170e"
  },
  "script_type": "lock"
}
```

- **Total cells:** 4,841
- **Live cells:** 2,882 (60%)
- **Consumed cells:** 1,959 (40%)

### Medium Address (95,470 cells)

Good for performance testing with realistic data volumes. Not currently exported in test-data.ts.

```json
{
  "script": {
    "code_hash": "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8",
    "hash_type": "type",
    "args": "0x513e2998d7e9b0ba888cbb988d672a54b322d694"
  },
  "script_type": "lock"
}
```

- **Total cells:** 95,470
- **Live cells:** 2,598 (3%)
- **Consumed cells:** 92,872 (97%)

### High Live Address (182K live cells)

Address with the most live cells on mainnet. Good for stress testing live cell queries. Not exported in test-data.ts.

```
ckb1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqvgqh40v2g5ps3rann79tvw9gq6ewrft7gp909qk
```

```json
{
  "script": {
    "code_hash": "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8",
    "hash_type": "type",
    "args": "0x8805eaf629140c223ece7e2ad8e2a01acb8695f9"
  },
  "script_type": "lock"
}
```

- **Total cells:** 1,796,705
- **Live cells:** 182,056 (10%)
- **Consumed cells:** 1,614,649 (90%)
- **Distinct transactions:** 1,796,706 output / 25,698 consumed
- **Use case:** Stress testing `get_cells` and `get_cells_count` for live cells

### Long Format Address (Full Address Example)

Example of a CKB full format address with extended args. Useful for testing address parsing with long args fields.

```
ckb1qqqqlpcx9gh7nw62dnz82gfw5ygpfwzdavewqd67u50xa39920sqjqgu5dwttldyh42zuuweffk47nqdy4wk6ma6w0zpeazay6f7txesw2ksqqqqzqqqqqpsqqqqqwqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq82qqqqq2qqqqqxsqqqqrfqqqqqugqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqp4qqqqqyqqqqqrqqqqqqcsqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqh6ry0r
```

### Miner Address (4.7M cells)

**WARNING:** Use only for stress testing. Queries can take 20+ seconds. Not exported in test-data.ts.

```json
{
  "script": {
    "code_hash": "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8",
    "hash_type": "type",
    "args": "0xdde7801c073dfb3464c7b1f05b806bb2bbb84e99"
  },
  "script_type": "lock"
}
```

- **Total cells:** 4,727,763
- **Live cells:** 0 (0%)
- **Consumed cells:** 4,727,763 (100%)
- **Consumed block range:** 510 - 12,166,699

## Extreme Addresses (Mainnet Records)

Addresses with the highest cell counts and transaction volumes on mainnet. Use for worst-case stress testing. Data queried 2026-04-14 from PostgreSQL Rich Indexer.

### Records Summary

| Record | Lock Type | Args | Value |
|--------|-----------|------|-------|
| Most total cells | SECP256K1 (miner) | `0xfed559f2...` | 8,457,266 |
| Most live cells | SECP256K1 | `0x8805eaf6...` | 182,056 |
| Most transactions | SECP256K1 (miner) | `0xdde7801c...` | 4,727,769 |
| Most cells (multisig) | MULTISIG | `0x645c249e...` | 1,485,926 |
| Most cells (Omnilock) | Omnilock V2 | `0x0430455c...` | 11,584 |
| Most cells (ACP) | AnyoneCanPay | `0xb0ab1031...` | 546 |

### Top 5 by Total Cells (SECP256K1)

All are miner addresses (cellbase reward recipients with output indexes 0-2).

| Rank | Args | Total | Live | Consumed | Distinct Txns |
|------|------|-------|------|----------|---------------|
| 1 | `0xfed559f2f93e5e7958d8a62b0b148cb18bc484bf` | 8,457,266 | 28 | 8,457,238 | 2,819,098 |
| 2 | `0x2228dae340f587647362d31e3f04d7a51f8168dc` | 8,447,033 | 37 | 8,446,996 | ~2,816K |
| 3 | `0xc45a83ea851eae30307ff47918ca3d2dabca7e52` | 8,442,497 | 29 | 8,442,468 | ~2,814K |
| 4 | `0xdde7801c073dfb3464c7b1f05b806bb2bbb84e99` | 4,727,763 | 0 | 4,727,763 | 4,727,769 |
| 5 | `0xeb0c00079f76e90b970d236bbf845d9a501de7d6` | 3,413,675 | 74,946 | 3,338,729 | ~3,414K |

**Note:** Ranks 1-3 are pure miner addresses (3 cellbase outputs per block, consumed in batches). Rank 4 (`dde7801c`) is also a miner but with a different output pattern (up to 1,724 outputs per tx). Rank 5 (`eb0c0007`) has 74,946 live cells — the second-highest live cell count on mainnet.

### Top 5 by Live Cells (SECP256K1)

| Rank | Args | Total | Live | Consumed | Consumed Txns |
|------|------|-------|------|----------|---------------|
| 1 | `0x8805eaf629140c223ece7e2ad8e2a01acb8695f9` | 1,796,705 | 182,056 | 1,614,649 | 25,698 |
| 2 | `0xeb0c00079f76e90b970d236bbf845d9a501de7d6` | 3,413,675 | 74,946 | 3,338,729 | 858 |
| 3 | `0x7164f48d7a5bf2298166f8d81b81ea4e908e16ad` | 959,385 | 28,508 | 930,877 | — |
| 4 | `0x549b4ac45a82fad1bd2a56afdf788e5c69690610` | 20,162 | 20,162 | 0 | 0 |
| 5 | `0x096d4b2d0e57af82a988a4f251a123d8a45b31cf` | 28,148 | 15,766 | 12,382 | — |

**Note:** Rank 4 (`549b4ac4`) is notable — 100% live, zero consumed. Rank 2 (`eb0c0007`) has only 858 consumed transactions despite 3.3M consumed cells, meaning cells are consumed in very large batches.

### Top Multisig Address

```json
{
  "script": {
    "code_hash": "0x5c5069eb0857efc65e1bca0c07df34c31663b3622fd3876c876320fc9634e2a8",
    "hash_type": "type",
    "args": "0x645c249ea7c62e83b07d9ff071bcc63befe02735"
  },
  "script_type": "lock"
}
```

- **Total cells:** 1,485,926
- **Live cells:** 7
- **Consumed cells:** 1,485,919
- **Distinct transactions:** 742,974 (output: 742,968 / consumed: 742,963)
- **Use case:** Stress testing `get_transactions` and `get_transactions_count`. The near-equal output/consumed transaction counts mean almost every transaction that created cells also consumed cells from this address.

## Individual Test Cells

These cells are exported in test-data.ts for use in lifecycle tests.

### Lock Script Only

| Name | Lock | Created | Consumed | Lifespan |
|------|------|---------|----------|----------|
| TEST_CELL_RECENT | Omnilock V1 | 18,013,850 | 18,013,852 | 2 blocks |
| TEST_CELL_OLDER | Non-standard | 9,999,990 | 10,000,000 | 10 blocks |
| TEST_CELL_MID | SECP256K1 | 4,999,996 | 5,000,000 | 4 blocks |
| TEST_CELL_SYSTEM | (genesis) | 0 | never | always live |

### With Type Scripts

| Name | Lock | Type | Created | Consumed |
|------|------|------|---------|----------|
| TEST_CELL_DAO_LIVE | SECP256K1 | NervosDAO | 64 | never |
| TEST_CELL_DAO_CONSUMED | SECP256K1 | NervosDAO | 558 | 11,174 |
| TEST_CELL_ICKB_LIVE | Omnilock V2 | xUDT (iCKB) | 14,740,003 | never |
| TEST_CELL_ICKB_CONSUMED | SECP256K1 | xUDT (iCKB) | 14,639,282 | 14,688,536 |

## Dangerous Query Patterns

These patterns will cause timeouts, SQLite locks, or return millions of cells:

1. **SECP256K1 with empty args + prefix search:**
   ```json
   { "code_hash": "0x9bd7e06f...", "args": "0x", "script_search_mode": "prefix" }
   ```
   Returns ALL secp256k1 cells (millions).

2. **Miner addresses without narrow filters:**
   Some addresses have 8.4M+ cells. Always use block range filters.

3. **Unbounded consumed_block_range:**
   Queries like `[0, null]` scan entire blockchain history.

4. **High-volume multisig address (743K transactions, 1.5M cells):**
   ```
   ckb1qpw9q60tppt7l3j7r09qcp7lxnp3vcanvgha8pmvsa3jplykxn32sqtytsjfaf7x96pmqlvl7pcme33malszwdg5yy3tq
   ```
   ```json
   {
     "script": {
       "code_hash": "0x5c5069eb0857efc65e1bca0c07df34c31663b3622fd3876c876320fc9634e2a8",
       "hash_type": "type",
       "args": "0x645c249ea7c62e83b07d9ff071bcc63befe02735"
     },
     "script_type": "lock"
   }
   ```
   - **Lock type:** SECP256K1_MULTISIG
   - **Total cells:** 1,485,926
   - **Distinct transactions:** 742,974
   - **RPC timeout:** `get_transactions_count` ~22s on PostgreSQL, `count_cells_by_lifecycle` ~21s
   - **Archive mode:** `get_cells_count_at_height` will timeout for this address

**Always use specific args values or exact search mode for SECP256K1 queries.**

### Compound Index Improvement (January 2026)

Migration `20260105_drop_old_script_indexes.sql` adds compound indexes on `(lock_script_id, is_spent)` and `(type_script_id, is_spent)`. Initial testing shows significant improvement:

| Address | Cells | Before | After |
|---------|-------|--------|-------|
| Medium (95K cells) | 2,598 live | ~seconds | 14ms |
| Miner (4.7M cells) | 0 live | 20+ seconds | 9ms |

The miner address now returns instantly because the index can immediately determine there are no live cells without scanning all 4.7M rows.

**Status:** Needs more verification before removing the warnings above. Test with various query patterns and edge cases.

## RPC Timeout Analysis (PostgreSQL)

Measured 2026-04-14 against PostgreSQL Rich Indexer. The RPC server has a **60-second global timeout** (`rpc/src/server.rs:156`). All times measured with EXPLAIN ANALYZE on idle database — under concurrent load, times will be worse.

### All Problematic Endpoints

Every RPC method below has been measured and exhibits problematic behavior with extreme addresses. Organized by severity.

#### TIMEOUT: Will exceed 60s on mainnet addresses

| RPC Method | Paginated? | SQL Pattern | Worst Address | Time | Root Cause |
|------------|-----------|-------------|---------------|------|------------|
| `get_cells_at_height` | Yes (LIMIT 100) | ORDER BY id + 3 LEFT JOINs | `0xfed559f2...` (8.4M) | **921s** | Merge Left Join materializes entire `input` table (95M rows) to satisfy ORDER BY output.id |
| `get_cells_count_at_height` | No | COUNT + 3 LEFT JOINs | `0xfed559f2...` (8.4M) | **198s** | Scans all 8.4M cells, LEFT JOINs prevent early filtering |
| `get_transactions_at_height` | Yes (LIMIT 100) | UNION ALL + block filter | `0x8805eaf6...` (1.8M) | **99s** | UNION materialization + full ckb_transaction index scan for block filter |
| `count_cells_by_lifecycle` | No | 5 aggregates + 3 LEFT JOINs | `0xfed559f2...` (8.4M) | **80s** | Full table scan with conditional aggregates |
| `get_cells_by_lifecycle` | Yes (LIMIT 100) | ORDER BY id + 3 LEFT JOINs | `0x8805eaf6...` (1.8M) | **57s** | Same plan problem as `get_cells_at_height` — scans `output_pkey` with `input` merge join |
| `get_cells_capacity_at_height` | No | SUM + 3 LEFT JOINs | `0x8805eaf6...` (1.8M) | **66s** | Scans all 1.8M cells with LEFT JOIN chain |

#### RISKY: 25-50s, will timeout under load or with larger addresses

| RPC Method | Paginated? | SQL Pattern | Worst Address | Time | Root Cause |
|------------|-----------|-------------|---------------|------|------------|
| `count_cells_by_lifecycle` | No | 5 aggregates + 3 LEFT JOINs | `0x8805eaf6...` (1.8M) | **50s** | Same as above but fewer rows |
| `get_transactions` | Yes (LIMIT 100) | UNION ALL + ORDER BY + LIMIT | `0x8805eaf6...` (1.8M) | **43s** | UNION ALL materialized in full before sort+limit |
| `get_transactions` | Yes (LIMIT 100) | UNION ALL + ORDER BY + LIMIT | `0xfed559f2...` (8.4M) | **38s** | Same — LIMIT cannot be pushed through UNION |
| `get_transactions` (grouped) | Yes (LIMIT 100) | UNION ALL + GROUP BY + LIMIT | `0x8805eaf6...` (1.8M) | **41s** | GROUP BY adds overhead on top of materialization |
| `get_transactions_count` | No | COUNT(DISTINCT) over UNION ALL | `0xfed559f2...` (8.4M) | **39s** | Full UNION materialization + DISTINCT |
| `get_transactions_count` | No | COUNT(DISTINCT) over UNION ALL | `0x8805eaf6...` (1.8M) | **26s** | Same |
| `get_transactions` (DESC) | Yes (LIMIT 100) | UNION ALL + ORDER BY DESC + LIMIT | `0x8805eaf6...` (1.8M) | **25s** | Slightly faster reverse merge but still materializes |
| `get_cells` | Yes (LIMIT 100) | ORDER BY id + is_spent filter | `0x8805eaf6...` (1.8M) | **25s** | PostgreSQL chooses `output_pkey` scan instead of `(lock_script_id, is_spent)` index |
| `count_transactions_by_lifecycle` | No | 3 DISTINCT counts over UNION ALL + LEFT JOINs | `0x645c249e...` (1.5M) | **~22s** | Full UNION + lifecycle JOINs |

#### SLOW: 3-15s, functional but poor UX

| RPC Method | Paginated? | SQL Pattern | Worst Address | Time | Root Cause |
|------------|-----------|-------------|---------------|------|------------|
| `get_cells_count` | No | COUNT(*) | `0xfed559f2...` (8.4M) | **13s** | Bitmap scan of 8.4M rows |
| `get_cells` (with cursor) | Yes (LIMIT 100) | id > cursor + is_spent filter | `0x8805eaf6...` (1.8M) | **3.5s** | Cursor helps but still scans millions of rows to filter |
| `get_cells_capacity` | No | SUM(capacity), live only | `0x8805eaf6...` (182K live) | **3s** | Scans 182K live cells for SUM |
| `get_cells` | Yes (LIMIT 100) | ORDER BY id + is_spent filter | `0xfed559f2...` (8.4M, 28 live) | **80s** | Full `output_pkey` scan filtering 96M rows to find 28 live |

#### OK: Sub-second

| RPC Method | Paginated? | Worst Address | Time | Why It Works |
|------------|-----------|---------------|------|-------------|
| `get_cells_capacity` (few live) | No | `0xfed559f2...` (28 live) | **0.2s** | Index finds 28 rows instantly |
| `get_live_cell` | N/A | Any | **<1ms** | Direct OutPoint lookup |
| `get_indexer_tip` | N/A | N/A | **<1ms** | Single row |
| `get_transaction` | N/A | Any | **<1ms** | Hash lookup |
| `get_block` / `get_header` | N/A | Any | **<1ms** | Hash or number lookup |

### Why Pagination Doesn't Help

Three distinct failure modes make paginated methods as slow as unpaginated ones:

**1. UNION ALL prevents LIMIT pushdown (`get_transactions`, `get_transactions_at_height`)**

The query builds `SELECT ... FROM output UNION ALL SELECT ... FROM input`, wraps it, then applies `ORDER BY tx_id LIMIT 100`. PostgreSQL materializes the full UNION (16.9M rows for 8.4M-cell address) before sorting. Every page re-materializes the entire UNION.

**2. ORDER BY output.id conflicts with filter indexes (`get_cells`, `get_cells_at_height`, `get_cells_by_lifecycle`)**

The query orders by `output.id` (the cursor column), but the useful index is `(lock_script_id, is_spent)` which has no `id` column. PostgreSQL chooses to scan `output_pkey` in order and apply lock_script_id as a filter — scanning tens of millions of rows to find matching ones. This is catastrophic for the miner address: scanning 96M rows to find 28 live cells takes **80 seconds**.

**3. LEFT JOINs force materialization (`*_at_height`, `*_by_lifecycle`)**

Archive mode and lifecycle queries LEFT JOIN through `input → consumed_tx → consumed_block`. For `get_cells_at_height` with ORDER BY, PostgreSQL materializes the entire `input` table (95M rows) as a sorted merge join partner, even though LIMIT 100 only needs a few rows. Result: **921 seconds** to return 14 rows.

### Threshold Estimates

Approximate cell counts where methods hit the 60s timeout:

| RPC Method | Estimated Timeout Threshold |
|------------|---------------------------|
| `get_cells_at_height` (LIMIT 100) | Any address with >500K total cells |
| `get_cells_count_at_height` | ~2.5M total cells |
| `get_cells_by_lifecycle` (LIMIT 100) | ~2M total cells |
| `get_transactions` (any page) | ~3M total cells |
| `get_transactions_at_height` (any page) | ~1M total cells |
| `count_cells_by_lifecycle` | ~6M total cells |
| `get_cells_capacity_at_height` | ~1.5M total cells |
| `get_transactions_count` | ~12M total cells |
| `get_cells_count` (standard) | ~40M total cells |
| `get_cells` (standard, first page) | ~5M total cells (depends on live ratio) |

### Addresses That Break Specific Methods

| Address | Cells | Methods That Timeout |
|---------|-------|---------------------|
| `0xfed559f2...` (8.4M) | 8,457,266 | `get_cells_at_height` (921s), `get_cells_count_at_height`, `count_cells_by_lifecycle`, `get_transactions`, `get_cells` (80s for 28 live) |
| `0x2228dae3...` (8.4M) | 8,447,033 | Same as above |
| `0xc45a83ea...` (8.4M) | 8,442,497 | Same as above |
| `0xdde7801c...` (4.7M) | 4,727,763 | `get_cells_at_height`, `get_cells_count_at_height`, `get_transactions` (borderline) |
| `0xeb0c0007...` (3.4M) | 3,413,675 | `get_cells_at_height`, `get_cells_count_at_height`, `get_transactions` (borderline) |
| `0x8805eaf6...` (1.8M) | 1,796,705 | `get_cells_at_height` (66s+), `get_cells_by_lifecycle` (57s), `get_transactions` (25-43s), `get_transactions_at_height` (99s), `get_cells_capacity_at_height` (66s), borderline `count_cells_by_lifecycle` |
| `0x645c249e...` (1.5M multisig) | 1,485,926 | `get_transactions` (slow), `get_transactions_count`, lifecycle counts |

## Performance Benchmarks

Query times measured on SQLite database (node stopped).

### Small Address (4,581 cells)

| Query Type | LEFT JOIN | INNER JOIN | Difference |
|------------|-----------|------------|------------|
| Consumed with LIMIT 100 | 4ms | 6ms | None |
| All consumed (no limit) | 5.6s | 1.3s | 4x faster |

### Miner Address (4.7M cells)

| Query Type | LEFT JOIN | INNER JOIN | Difference |
|------------|-----------|------------|------------|
| Early match, LIMIT 100 | 279ms | 170ms | 1.6x faster |
| Late match, LIMIT 100 | 4.2s | 2.3s | 1.8x faster |
| No match (full scan) | 20.6s | 2.5s | 8x faster |

## Finding New Test Addresses

Query to find addresses with specific characteristics:

```sql
SELECT
    s.id,
    hex(s.args) as args,
    COUNT(*) as total_cells,
    SUM(CASE WHEN o.is_spent = 0 THEN 1 ELSE 0 END) as live_cells,
    SUM(CASE WHEN o.is_spent = 1 THEN 1 ELSE 0 END) as consumed_cells
FROM script s
JOIN output o ON o.lock_script_id = s.id
WHERE s.code_hash = x'9BD7E06F3ECF4BE0F2FCD2188B23F1B9FCC88E5D4B65A8637B17723BBDA3CCE8'
GROUP BY s.id
HAVING total_cells BETWEEN 100 AND 5000
   AND live_cells > 0
   AND consumed_cells > 0
ORDER BY total_cells DESC
LIMIT 20;
```
